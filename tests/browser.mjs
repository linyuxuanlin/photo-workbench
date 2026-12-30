const { chromium } = await import(process.env.PW_PATH || 'playwright')
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import os from 'node:os'
import { makeBatch, sha, verifyPackage } from './fixtures.mjs'
const base = process.env.TEST_URL || 'http://127.0.0.1:18769/',
  out = process.env.SCREENSHOT_DIR || 'playwright-output/redesign'
fs.mkdirSync(out, { recursive: true })
const b = await chromium.launch({
  headless: true,
  executablePath:
    process.env.CHROME_PATH ||
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
try {
  for (const w of [1440, 768, 390, 320]) {
    let c = await b.newContext({
        viewport: { width: w, height: 900 },
        acceptDownloads: true,
      }),
      p = await c.newPage(),
      errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    await p.goto(base)
    assert.equal(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    )
    await p.screenshot({ path: path.join(out, `home-${w}.png`) })
    if (w <= 960) {
      assert.ok(await p.locator('#filmstrip').isHidden())
      assert.ok((await p.locator('#exposure').boundingBox()).height >= 40)
      await p.locator('#scope summary').focus()
      await p.keyboard.press('Tab')
      assert.equal(await p.evaluate(() => document.activeElement.id), 'exposure')
      await p.evaluate(() => window.scrollTo(0, 0))
    }
    await p.locator('#demo').click()
    await p.waitForFunction(() =>
      document
        .querySelector('#preview-status')
        .textContent.includes('预览已更新'),
    )
    assert.match(await p.locator('#count').innerText(), /3/)
    const fits = async () => assert.equal(
      await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await fits()
    assert.equal(await p.locator('#filmstrip button').count(), 3)
    assert.equal(await p.locator('#origin').innerText(), '合成样片')
    assert.equal(await p.locator('#comparison').getAttribute('data-view'), 'split')
    assert.ok((await p.locator('#pair').boundingBox()).width > w * .35)
    assert.equal(await p.locator('.before figcaption').innerText(), '原图')
    assert.equal(await p.locator('.after figcaption').innerText(), '调整后预览')
    await p.screenshot({ path: path.join(out, `demo-${w}.png`) })
    if (w <= 960) {
      await p.locator('#strip-toggle').click()
      assert.ok(await p.locator('#filmstrip').isHidden())
      await p.locator('#strip-toggle').click()
      assert.ok(await p.locator('#filmstrip').isVisible())
    }
    await p.locator('#split-position').fill('30')
    assert.equal(await p.locator('#pair').evaluate(el => el.style.getPropertyValue('--pos')), '30%')
    await p.locator('#split-position').fill('50')
    await p.locator('#focus').click()
    await p.keyboard.press('Escape')
    await p.locator('[data-mode=pair]').click()
    assert.equal(await p.locator('#comparison').getAttribute('data-view'), 'pair')
    const before = await p.locator('#original').boundingBox()
    const after = await p.locator('#edited').boundingBox()
    assert.ok(before.width > 0 && before.x + before.width <= after.x)
    await p.locator('[data-mode=split]').click()
    let requests = []
    p.on('request', (r) => requests.push(r.url()))
    const dl = async (id) => {
      const d = p.waitForEvent('download')
      await p.locator(id).click()
      return await (await d).path()
    }
    // Chromium throttles the 21st download from a single page in this rapid QA
    // sequence. For duplicate snapshot assertions only, capture the exact Blob
    // produced by the real clicked download control. First-time packages still
    // use real browser download events and full ZIP/hash checks.
    const inspectPayload = async (id) => {
      await p.evaluate(() => {
        const create = URL.createObjectURL, click = HTMLAnchorElement.prototype.click
        const objects = new Map(), state = { result: null, restore() {
          URL.createObjectURL = create; HTMLAnchorElement.prototype.click = click
        }}
        window.__pwCapture = state
        URL.createObjectURL = function(blob) { const url = create.call(URL, blob); objects.set(url, blob); return url }
        HTMLAnchorElement.prototype.click = function() {
          if (this.download && objects.has(this.href)) { state.result = {name:this.download,blob:objects.get(this.href)}; return }
          return click.call(this)
        }
      })
      try {
        await p.locator(id).click()
        await p.waitForFunction(() => !!window.__pwCapture.result)
        const value = await p.evaluate(async () => ({ name:window.__pwCapture.result.name, bytes:Array.from(new Uint8Array(await window.__pwCapture.result.blob.arrayBuffer())) }))
        assert.ok(value.name && value.bytes.length)
        return Buffer.from(value.bytes)
      } finally {
        await p.evaluate(() => { window.__pwCapture.restore(); delete window.__pwCapture })
      }
    }
    const generate = async () => {
      await p.locator('#export').click()
      await p.locator('#export').waitFor({ state: 'visible' })
    }
    const confirmAction = async (id, accept) => {
      await p.locator(id).click()
      await p.locator('#confirm-session').waitFor({state: 'visible'})
      const message = await p.locator('#confirm-message').innerText()
      assert.match(message, /原文件.*不受影响/)
      await p.locator(accept ? '#confirm-ok' : '#confirm-cancel').click()
      await p.locator('#confirm-session').waitFor({state: 'hidden'})
      return message
    }
    const demo = [1, 2, 3].map(i => {
      const file = 'public/demo/scene-' + i + '.jpg'
      return { name: 'SYNTHETIC-scene-' + i + '.jpg', path: file, hash: sha(fs.readFileSync(file)) }
    })
    const mixed = [...demo, { ...demo[0], name: 'a.jpg' }]
    const checkDelivery = async (batch, repeat = false) => {
      if (!repeat) {
        const json = fs.readFileSync(await dl('#download-manifest'))
        const csv = fs.readFileSync(await dl('#download-csv'))
        const zip = await dl('#download-zip')
        await verifyPackage(zip, json, csv, batch)
        return JSON.parse(json)
      }
      const json = await inspectPayload('#download-manifest'), csv = await inspectPayload('#download-csv')
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-repeat-'))
      try {
        const zip = path.join(dir, 'delivery.zip'); fs.writeFileSync(zip, await inspectPayload('#download-zip'))
        await verifyPackage(zip, json, csv, batch)
        return JSON.parse(json)
      } finally { fs.rmSync(dir, {recursive:true,force:true}) }
    }
    const broken = { name: 'broken.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('broken') }
    await p.locator('#files').setInputFiles([broken])
    await p.waitForFunction(() => document.querySelector('#file-status').textContent.includes('图片头损坏'))
    assert.equal(await p.locator('#filmstrip [data-skip=true]').count(), 0)
    await generate()
    const samples = await checkDelivery(demo)
    assert.deepEqual([samples.outcome, samples.total, samples.exported, samples.failed], ['complete', 3, 3, 0])
    assert.deepEqual(samples.entries.map(e => e.status), Array(3).fill('exported'))
    assert.ok(samples.entries.every(e => e.synthetic))
    assert.equal(samples.recipe.exposure, .3)
    assert.match(await p.locator('#progress').innerText(), /3\/3/)
    await p.locator('#recipe-file').setInputFiles({
      name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('{"exposure":1,"warmht":7}')
    })
    await p.waitForFunction(() => document.querySelector('#recipe-status').textContent.includes('无法读取配方'))
    assert.equal(await p.locator('#exposure').inputValue(), '0.3')
    await p.evaluate(() => {
      const read = Blob.prototype.arrayBuffer
      Blob.prototype.arrayBuffer = function () {
        Blob.prototype.arrayBuffer = read
        return Promise.reject(Error('synthetic ZIP failure'))
      }
    })
    await p.locator('#download-zip').click()
    await p.waitForFunction(() => document.querySelector('#zip-status').textContent.includes('打包失败'))
    await p.locator('#files').setInputFiles([
      {
        name: 'a.jpg',
        mimeType: 'image/jpeg',
        buffer: fs.readFileSync('public/demo/scene-1.jpg'),
      },
      broken,
    ])
    await p.waitForFunction(() =>
      document.querySelector('#count').textContent.includes('4'),
    )
    await p.waitForFunction(() =>
      document.querySelector('#file-status').textContent.includes('broken.jpg'),
    )
    assert.equal(await p.locator('#filmstrip [data-skip=true]').count(), 3)
    assert.match(await p.locator('#selection').innerText(), /交付 1 张.*排除 3 张合成样片/)
    assert.ok(await p.locator('#demo-recipe').isVisible())
    assert.match(await p.locator('#demo-recipe').innerText(), /演示配方生效中/)
    assert.ok(await p.locator('#stale').isVisible())
    await p.locator('#exposure').fill('0.55')
    await p.waitForFunction(() =>
      document
        .querySelector('#preview-status')
        .textContent.includes('预览已更新'),
    )
    await generate()
    assert.equal(await p.locator('#zip-status').textContent(), '')
    const safe = await checkDelivery(mixed)
    assert.deepEqual(safe.entries.map(e => e.synthetic), [true, true, true, false])
    assert.deepEqual(safe.entries.map(e => e.status), ['skipped', 'skipped', 'skipped', 'exported'])
    assert.deepEqual(safe.entries.map(e => e.name), [undefined, undefined, undefined, '004-a.jpg'])
    assert.equal(safe.duplicates.length, 1)
    assert.equal(safe.recipe.warmth, 8)
    assert.equal(safe.recipe.contrast, 7)
    assert.equal(safe.recipe.exposure, .55)
    assert.match(await p.locator('#progress').innerText(), /1\/1.*跳过 3 张.*3 个文件/)
    assert.match(await p.locator('#report tbody tr').last().locator('td').nth(3).innerText(), /\d+\.\d{2}% → \d+\.\d{2}%/)
    assert.ok(await p.locator('#report-note').isVisible())
    await fits()
    await p.evaluate(() => window.scrollTo(0, 0))
    await p.screenshot({ path: path.join(out, `mixed-default-${w}.png`), fullPage: true })
    await p.locator('#include-demo').click()
    assert.equal(await p.locator('#filmstrip [data-skip=true]').count(), 0)
    assert.ok(await p.locator('#stale').isVisible())
    await generate()
    assert.match(await p.locator('#progress').innerText(), /4\/4/)
    assert.match(await p.locator('#progress').innerText(), /6 个文件/)
    await fits()
    const j = await checkDelivery(mixed)
    assert.ok(j.entries.every(e => e.status === 'exported'))
    assert.equal(j.entries[3].outputSha256, safe.entries[3].outputSha256)
    assert.equal(j.entries.length, 4)
    assert.equal(j.duplicates.length, 1)
    assert.equal(j.recipe.exposure, 0.55)
    assert.deepEqual(j.entries.map(e => e.synthetic), [true, true, true, false])
    assert.equal(
      j.entries[0].originalSha256,
      crypto
        .createHash('sha256')
        .update(fs.readFileSync('public/demo/scene-1.jpg'))
        .digest('hex'),
    )
    let z = await dl('#download-zip'),
      ziptest = spawnSync('unzip', ['-t', z], { encoding: 'utf8' })
    assert.equal(ziptest.status, 0, ziptest.stdout)
    let encoded = spawnSync('unzip', ['-p', z, j.entries[0].name]).stdout
    assert.equal(
      crypto.createHash('sha256').update(encoded).digest('hex'),
      j.entries[0].outputSha256,
    )
    await p.evaluate(() => window.scrollTo(0, 0))
    await p.screenshot({
      path: path.join(out, `delivery-${w}.png`),
      fullPage: true,
    })
    assert.equal(requests.filter((x) => !x.startsWith('blob:')).length, 0)
    await p.locator('#exposure').fill('0.2')
    assert.ok(await p.locator('#stale').isVisible())
    assert.deepEqual(JSON.parse(await inspectPayload('#download-manifest')), j)
    assert.equal(JSON.parse(fs.readFileSync(await dl('#save-recipe'))).recipe.exposure, .2)
    await p.locator('#exposure').fill('0.55')
    assert.ok(await p.locator('#stale').isHidden())
    const priorCsv = await inspectPayload('#download-csv')
    const priorJson = await inspectPayload('#download-manifest')
    // Pause the first full-size encode so real clicks never race a tiny fixture.
    await p.evaluate(() => {
      const encode = HTMLCanvasElement.prototype.toBlob
      HTMLCanvasElement.prototype.toBlob = function (callback, ...args) {
        if (this.width <= 1000) return encode.call(this, callback, ...args)
        HTMLCanvasElement.prototype.toBlob = encode
        window.finishPhoto = () => encode.call(this, callback, ...args)
      }
    })
    await p.locator('#export').click()
    await p.waitForFunction(() => !!window.finishPhoto)
    assert.match(await p.locator('#attempt').textContent(), /正在处理.*上次导出/)
    assert.match(await p.locator('#progress').innerText(), /4\/4/)
    assert.ok(await p.locator('#release').isDisabled())
    // Hold only the old ZIP's first read until the replacement is ready.
    await p.evaluate(() => {
      const read = Blob.prototype.arrayBuffer
      Blob.prototype.arrayBuffer = function () {
        Blob.prototype.arrayBuffer = read
        return new Promise(resolve => { window.finishZip = () => resolve(read.call(this)) })
      }
    })
    await p.locator('#download-zip').click()
    await p.locator('#cancel').click()
    assert.match(await p.locator('#attempt').textContent(), /已请求取消/)
    await p.evaluate(() => window.finishPhoto())
    await p.waitForFunction(() => document.querySelector('#attempt').textContent.includes('等待上次 ZIP'))
    assert.deepEqual(await inspectPayload('#download-manifest'), priorJson)
    const priorDownload = p.waitForEvent('download')
    await p.evaluate(() => window.finishZip())
    await p.locator('#export').waitFor({ state: 'visible' })
    assert.deepEqual(fs.readFileSync(await (await priorDownload).path()), fs.readFileSync(z))
    await verifyPackage(z, priorJson, priorCsv, mixed)
    let stop = await checkDelivery(mixed)
    assert.deepEqual([stop.outcome, stop.total, stop.exported, stop.failed, stop.cancelled], ['partial', 4, 1, 0, 3])
    assert.ok(stop.entries.some((e) => e.status === 'cancelled'))
    assert.ok(stop.entries.some((e) => e.status === 'exported'))
    assert.deepEqual(stop.entries.map(e => e.status), ['exported', 'cancelled', 'cancelled', 'cancelled'])
    assert.match(await p.locator('#progress').innerText(), /部分成功 1\/4.*已取消 3 张/)
    assert.deepEqual(await checkDelivery(mixed, true), stop)
    const beforeClear = await p.locator('#snapshot').innerText()
    assert.match(await confirmAction('#reset', false), /4 张.*配方.*上次导出/)
    assert.equal(await p.locator('#count').innerText(), '4 张')
    assert.equal(await p.locator('#name').innerText(), 'a.jpg')
    assert.equal(await p.locator('#exposure').inputValue(), '0.55')
    assert.equal(await p.locator('#snapshot').innerText(), beforeClear)
    assert.ok(await p.locator('#stale').isHidden())
    assert.deepEqual(JSON.parse(await inspectPayload('#download-manifest')), stop)
    await p.locator('#remove-demo').click()
    assert.equal(await p.locator('#count').innerText(), '1 张')
    assert.equal(await p.locator('#name').innerText(), 'a.jpg')
    assert.ok(await p.locator('#stale').isVisible())
    await p.locator('#skip').click()
    assert.ok(await p.locator('#export').isDisabled())
    await p.locator('#skip').click()
    assert.ok(await p.locator('#export').isEnabled())
    // Simulate a full budget without allocating a 200 MB test image.
    await p.evaluate(() => {
      const encode = HTMLCanvasElement.prototype.toBlob
      HTMLCanvasElement.prototype.toBlob = function (callback, ...args) {
        if (this.width <= 1000) return encode.call(this, callback, ...args)
        HTMLCanvasElement.prototype.toBlob = encode
        encode.call(this, blob => callback(Object.defineProperty(blob, 'size', { value: 200 * 1024 * 1024 })), ...args)
      }
    })
    await generate()
    assert.match(await p.locator('#attempt').textContent(), /200 MB.*释放上次导出.*保留上次导出/)
    assert.deepEqual(await checkDelivery(mixed, true), stop)
    // A failed replacement cannot displace a usable, even partial, download.
    await p.evaluate(() => {
      const encode = HTMLCanvasElement.prototype.toBlob
      HTMLCanvasElement.prototype.toBlob = function (callback, ...args) {
        if (this.width <= 1000) return encode.call(this, callback, ...args)
        HTMLCanvasElement.prototype.toBlob = encode
        callback(null)
      }
    })
    await generate()
    assert.match(await p.locator('#attempt').textContent(), /保留上次导出.*图片编码失败/)
    assert.deepEqual(await checkDelivery(mixed, true), stop)
    await confirmAction('#release', false)
    assert.deepEqual(JSON.parse(await inspectPayload('#download-manifest')), stop)
    await confirmAction('#release', true)
    await p.locator('#download-zip').waitFor({state:'hidden'})
    assert.ok(await p.locator('#download-zip').isHidden())
    assert.equal(await p.locator('#count').innerText(), '1 张')
    assert.equal(await p.locator('#exposure').inputValue(), '0.55')
    await p.evaluate(() => {
      const encode = HTMLCanvasElement.prototype.toBlob
      HTMLCanvasElement.prototype.toBlob = function (callback, ...args) {
        if (this.width <= 1000) return encode.call(this, callback, ...args)
        HTMLCanvasElement.prototype.toBlob = encode
        callback(null)
      }
    })
    await generate()
    const failed = JSON.parse(await inspectPayload('#download-manifest'))
    assert.deepEqual([failed.outcome, failed.total, failed.failed, failed.exported], ['failed', 1, 1, 0])
    assert.equal(failed.entries[0].errorCode, 'IMAGE_ENCODE_FAILED')
    assert.ok(await p.locator('#download-zip').isDisabled())
    assert.match(await p.locator('#progress').innerText(), /未生成副本 0\/1/)
    await generate()
    assert.match(await p.locator('#progress').innerText(), /1\/1/)
    await confirmAction('#reset', true)
    await p.waitForFunction(() => document.querySelector('#count').textContent === '0 张')
    assert.match(await p.locator('#count').innerText(), /0/)
    assert.ok(await p.locator('#download-manifest').isHidden())
    assert.ok(await p.locator('#demo-recipe').isHidden())
    assert.equal(await p.locator('#exposure').inputValue(), '0')
    if (w === 1440 || w === 320) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-browser-'))
      try {
        const batch = await makeBatch(dir)
        await p.locator('#files').setInputFiles(batch.map(it => it.path))
        await p.waitForFunction(() => document.querySelector('#count').textContent === '20 张')
        await p.locator('#grid-toggle').click()
        await fits()
        assert.equal(await p.locator('#filmstrip.grid button').count(), 20)
        await p.locator('#grid-toggle').click()
        await p.locator('#reference').click()
        await p.locator('#next').click()
        await p.locator('#skip').click()
        await p.locator('#filmstrip button').nth(18).click()
        await p.locator('#skip').click()
        await p.locator('#output summary').click()
        await p.locator('#rotate').selectOption('90')
        await p.locator('#format').selectOption('png')
        await p.locator('#crop').fill('10')
        await p.waitForFunction(() => document.querySelector('#preview-status').textContent.includes('预览已更新'))
        assert.equal(await p.locator('#comparison').getAttribute('data-view'), 'pair')
        assert.ok(await p.locator('[data-mode=split]').isDisabled())
        assert.match(await p.locator('#geometry-note').innerText(), /构图已改变.*并排/)
        await p.locator('#export').click()
        await p.waitForFunction(() => !document.querySelector('#download-zip').disabled)
        const json = fs.readFileSync(await dl('#download-manifest'))
        const csv = fs.readFileSync(await dl('#download-csv'))
        const report = JSON.parse(json)
        assert.equal(report.reference, batch[0].name)
        assert.equal(report.duplicates.length, 1)
        assert.equal(report.entries.filter(e => e.status === 'exported').length, 18)
        assert.deepEqual(report.entries.filter(e => e.status === 'skipped').map(e => e.source), [batch[1].name, batch[18].name])
        await verifyPackage(await dl('#download-zip'), json, csv, batch)
        await fits()
        await p.locator('#prev').click()
        assert.ok(await p.locator('#stale').isHidden())
        await p.locator('#reference').click()
        assert.ok(await p.locator('#stale').isVisible())
        await p.locator('#skip').click()
        assert.deepEqual(await inspectPayload('#download-csv'), csv)
        assert.deepEqual(await inspectPayload('#download-manifest'), json)
        await p.locator('#skip').click()
        await p.locator('#next').click()
        await p.locator('#skip').click()
        await p.locator('#filmstrip button').nth(1).click()
        await p.locator('#skip').click()
        await generate()
        const all = await checkDelivery(batch)
        assert.equal(all.entries.filter(e => e.status === 'exported').length, 20)
        assert.match(await p.locator('#progress').innerText(), /20\/20.*22 个文件/)
        await fits()
      } finally {
        fs.rmSync(dir, {recursive:true, force:true})
      }
    }
    assert.deepEqual(requests.filter(url => !url.startsWith('blob:')), [])
    assert.deepEqual(errors, [])
    console.log('PASS browser', w)
    await c.close()
  }
} finally {
  await b.close()
}
