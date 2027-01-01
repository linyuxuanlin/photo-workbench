// Run against the same production preview as tests/browser.mjs.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { makeBatch, sha, unchanged, verifyPackage } from './fixtures.mjs'

const { chromium } = await import(process.env.PW_PATH || 'playwright')
const base = new URL('/en/', process.env.TEST_URL || 'http://127.0.0.1:18769/')
const policy = (await fs.readFile('public/_headers', 'utf8')).match(/Content-Security-Policy: (.+)/)[1]
const out = process.env.SCREENSHOT_DIR || 'playwright-output/english'
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
})
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pw-english-'))
try {
  await fs.mkdir(out, { recursive:true })
  const fixtures = await makeBatch(dir)
  const batch = [fixtures[0], fixtures[1], fixtures[2], fixtures[18]]
  for (const width of [1440, 768, 390, 320]) {
    const context = await browser.newContext({
      viewport: {width, height:900}, acceptDownloads:true, locale:'zh-CN', hasTouch:width <= 390
    })
    const page = await context.newPage()
    const errors = [], requests = [], blockedAnalytics = []
    page.on('pageerror', err => errors.push(err.message))
    page.on('console', msg => {
      if (/Content Security Policy/i.test(msg.text())) {
        // Cloudflare may inject its shared beacon on a hosted page; strict CSP
        // must block this known script. Never allow a request to its origin.
        if (base.hostname === 'photo-workbench.wiki-power.com' && /Loading the script 'https:\/\/static[.]cloudflareinsights[.]com\/beacon[.]min[.]js[^']*' violates.*script-src 'self'.*action has been blocked/i.test(msg.text())) blockedAnalytics.push(msg.text())
        else errors.push(msg.text())
      }
    })
    // Vite preview does not serve Cloudflare's _headers. Exercise the deployed policy.
    await page.route('**/*', async route => {
      const {origin, protocol} = new URL(route.request().url())
      if (protocol === 'blob:' || protocol === 'data:') return route.continue()
      if (origin !== base.origin) {
        errors.push(route.request().url())
        return route.abort()
      }
      if (route.request().resourceType() !== 'document') return route.continue()
      const response = await route.fetch()
      await route.fulfill({response, headers:{...response.headers(), 'content-security-policy':policy}})
    })
    const byId = id => page.locator('#' + id)
    const button = name => page.getByRole('button', {name, exact:true})
    const waitFor = (id, text) => byId(id).filter({hasText:text}).waitFor()
    const ready = () => waitFor('preview-status', 'Preview updated')
    const download = async selector => {
      const event = page.waitForEvent('download')
      await selector.click()
      return (await event).path()
    }
    const generate = async () => {
      await byId('export').click()
      await byId('export').waitFor()
    }
    const checkPage = async () => {
      assert.equal(await page.locator('html').getAttribute('lang'), 'en')
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'overflow at ' + width)
      const text = await page.evaluate(() => {
        const nodes = [...document.querySelectorAll('body *:not([lang="zh-CN"])')]
        return nodes.flatMap(n => [n.title, n.getAttribute('aria-label'), n.getAttribute('alt'),
          ...[...n.childNodes].filter(c => c.nodeType === 3).map(c => c.textContent)]).join(' ')
      })
      assert.doesNotMatch(text, /\p{Script=Han}/u)
      assert.deepEqual(errors, [])
    }

    await page.goto(new URL('guide/', base).href)
    await checkPage()
    assert.equal(await page.locator('nav [hreflang]').getAttribute('href'), '/guide/')
    await page.goto(base.href)
    await checkPage()
    assert.equal(await page.locator('nav [hreflang]').getAttribute('href'), '/')
    assert.ok(await button('Export batch').isDisabled())
    await page.screenshot({path:path.join(out, 'en-home-' + width + '.png')})
    await button('Try demo').click()
    await ready()
    assert.equal(await byId('count').innerText(), '3 photos')
    assert.equal(await byId('demo-recipe').innerText(), 'Demo active')
    assert.equal(await byId('origin').innerText(), 'Synthetic demo')
    await checkPage()
    // Demo assets are same-origin static files. No requests during local work.
    page.on('request', req => { if (!req.url().startsWith('blob:')) requests.push(req.url()) })
    await byId('files').setInputFiles([
      {name:'bad.jpg', mimeType:'image/jpeg', buffer:Buffer.from('invalid')},
      {name:'raw.heic', mimeType:'image/heic', buffer:Buffer.from('invalid')},
      {name:'empty.png', mimeType:'image/png', buffer:Buffer.alloc(0)}
    ])
    await waitFor('file-status', 'empty.png')
    assert.match(await byId('file-status').innerText(), /header.*HEIC.*30 MB/)
    assert.equal(await page.locator('#filmstrip [data-skip=true]').count(), 0)
    await byId('files').setInputFiles(batch[0].path)
    await waitFor('selection', '3 demos excluded')
    await ready()
    assert.equal(await byId('exposure').inputValue(), '0.3')
    await button('Include demos').click()
    await waitFor('selection', '4 photos to export')
    await checkPage()
    await button('Clear session').click()
    assert.equal(await page.evaluate(() => document.activeElement.id), 'confirm-cancel')
    await page.keyboard.press('Escape')
    await byId('confirm-session').waitFor({state:'hidden'})
    assert.equal(await byId('count').innerText(), '4 photos')
    await button('Clear session').click()
    await byId('confirm-ok').click()
    await waitFor('count', '0 photos')

    const picker = page.waitForEvent('filechooser')
    await button('Import photos').press('Enter')
    await (await picker).setFiles(batch.map(f => f.path))
    await waitFor('count', '4 photos')
    await ready()
    assert.equal(await byId('origin').innerText(), 'Local')
    await button('Show contact sheet').click()
    assert.equal(await page.locator('#filmstrip.grid button').count(), 4)
    await button('Show filmstrip').click()
    if (width <= 960) {
      await byId('strip-toggle').click()
      assert.ok(await byId('filmstrip').isHidden())
      await byId('strip-toggle').click()
    }
    await button('Set reference').press('Space')
    await page.locator('#filmstrip button').first().press('ArrowRight')
    assert.equal(await byId('name').innerText(), batch[1].name)
    assert.equal(await page.locator('#filmstrip button:focus').getAttribute('aria-pressed'), 'true')
    await button('Skip').click()
    await button('Previous photo').click()
    await ready()
    await page.getByRole('slider', {name:'Before and after split position'}).press('ArrowRight')
    assert.equal(await byId('split-position').inputValue(), '51')
    assert.equal(await byId('name').innerText(), batch[0].name)
    await button('Expand viewer').press('Enter')
    assert.ok(await byId('recipe').evaluate(el => el.inert))
    await page.keyboard.press('Escape')
    assert.ok(await button('Expand viewer').isVisible())
    for (const [mode, label] of [['before','Before'], ['after','After'], ['pair','Side by side'], ['split','Split']]) {
      await button(label).click()
      assert.equal(await byId('comparison').getAttribute('data-view'), mode)
    }
    await byId('recipe-file').setInputFiles({name:'bad.json', mimeType:'application/json', buffer:Buffer.from('{"warmth":31}')})
    await waitFor('recipe-status', 'Could not load')
    assert.match(await byId('recipe-status').innerText(), /Warmth must be between -30 and 30/)
    assert.equal(await byId('warmth').inputValue(), '0')
    if (!await byId('scope').evaluate(el => el.open)) await page.locator('#scope summary').click()
    await page.locator('#scope summary').press('Tab')
    assert.equal(await page.evaluate(() => document.activeElement.id), 'exposure')
    await page.keyboard.press('ArrowRight')
    assert.equal(await byId('exposure').inputValue(), '0.05')
    for (const [id, value] of Object.entries({exposure:0.55, warmth:4, tint:-3, contrast:9, saturation:12})) {
      await byId(id).fill(String(value))
    }
    await page.locator('#output summary').click()
    await byId('quality').fill('0.85')
    await byId('rotate').selectOption('90')
    await byId('format').selectOption('png')
    await byId('crop').fill('10')
    await ready()
    assert.equal(await byId('comparison').getAttribute('data-view'), 'pair')
    assert.ok(await button('Split').isDisabled())
    assert.ok(await byId('quality-label').isHidden())
    assert.match(await byId('geometry-note').innerText(), /side by side/)
    assert.match(await byId('metrics').innerText(), /Near white/)
    assert.ok(await page.getByRole('img', {name:'Luma histogram'}).isVisible())
    const saved = await fs.readFile(await download(button('Save recipe')))
    const recipe = JSON.parse(saved)
    assert.equal(recipe.schema, 'photo-workbench/recipe-v1')
    assert.deepEqual(recipe.recipe, {exposure:0.55, warmth:4, tint:-3, contrast:9, saturation:12, rotate:90, crop:10, format:'png', quality:0.85})
    await button('Reset').click()
    await byId('recipe-file').setInputFiles({name:'saved.json', mimeType:'application/json', buffer:saved})
    await waitFor('recipe-status', 'Recipe loaded')
    await ready()
    await button('Set reference').click()
    await checkPage()
    await page.screenshot({path:path.join(out, 'en-batch-' + width + '.png'), fullPage:true})

    await generate()
    await waitFor('progress', 'Export complete 3/3')
    const json = await fs.readFile(await download(button('JSON manifest')))
    const csv = await fs.readFile(await download(button('CSV manifest')))
    await verifyPackage(await download(button('Download ZIP')), json, csv, batch)
    const report = JSON.parse(json)
    assert.equal(report.schema, 'photo-workbench/v1')
    assert.deepEqual(report.recipe, recipe.recipe)
    assert.equal(report.reference, batch[0].name)
    assert.equal(report.duplicates.length, 1)
    assert.deepEqual(report.entries.map(e => e.status), ['exported','skipped','exported','exported'])
    assert.doesNotMatch(json.toString() + csv.toString(), /\p{Script=Han}/u)
    const first = report.entries[0]
    assert.equal(sha(await fs.readFile(await download(button('Download ' + first.name)))), first.outputSha256)
    await page.locator('#report summary').first().click()
    if (width <= 960) {
      const size = page.locator('tbody td').nth(2)
      assert.equal(await size.getAttribute('data-label'), 'Output size')
      assert.notEqual(await size.evaluate(el => getComputedStyle(el, '::before').content), 'none')
    }
    await checkPage()
    await page.screenshot({path:path.join(out, 'en-export-' + width + '.png'), fullPage:true})
    await byId('warmth').fill('6')
    await ready()
    assert.ok(await byId('stale').isVisible())
    assert.deepEqual(await fs.readFile(await download(button('JSON manifest'))), json)

    // Fail only the first full export encode, after the preview has settled.
    await page.evaluate(() => {
      const encode = HTMLCanvasElement.prototype.toBlob
      HTMLCanvasElement.prototype.toBlob = function (cb) {
        HTMLCanvasElement.prototype.toBlob = encode
        cb(null)
      }
    })
    await generate()
    await waitFor('progress', 'Partial export 2/3')
    const partial = JSON.parse(await fs.readFile(await download(button('JSON manifest'))))
    assert.equal(partial.entries[0].errorCode, 'IMAGE_ENCODE_FAILED')
    assert.match(await byId('report').innerText(), /Could not encode/)
    await checkPage()
    // Hold one encode until the cancel button has been activated by keyboard.
    await page.evaluate(() => {
      const encode = HTMLCanvasElement.prototype.toBlob
      HTMLCanvasElement.prototype.toBlob = function (callback, ...args) {
        HTMLCanvasElement.prototype.toBlob = encode
        window.resumeEncode = () => encode.call(this, callback, ...args)
      }
    })
    await button('Export again').click()
    await page.waitForFunction(() => !!window.resumeEncode)
    await button('Cancel remaining photos').press('Enter')
    await waitFor('attempt', 'Stopping after the current photo')
    await page.evaluate(() => window.resumeEncode())
    await waitFor('progress', 'Partial export 1/3')
    const stopped = JSON.parse(await fs.readFile(await download(button('JSON manifest'))))
    assert.deepEqual(stopped.entries.map(e => e.status), ['exported', 'skipped', 'cancelled', 'cancelled'])
    await button('Discard export').click()
    await byId('confirm-ok').press('Enter')
    await waitFor('progress', 'No exports yet')
    assert.equal(await byId('warmth').inputValue(), '6')
    await button('Clear session').click()
    await byId('confirm-ok').click()
    await waitFor('count', '0 photos')
    await unchanged(batch)
    await checkPage()
    assert.deepEqual(requests, [])
    await context.close()
    console.log('PASS English browser', width, 'blocked host analytics notices:', blockedAnalytics.length)
  }
} finally {
  await browser.close()
  await fs.rm(dir, {recursive:true, force:true})
}
