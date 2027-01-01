import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { messages, localizeReport, warningLabel } from '../src/locale.mjs'
import { errorText } from '../src/browser.mjs'
import { warnings, recipeDocument, recipe, manifest } from '../src/core.mjs'
import { processNode } from '../src/node.mjs'
import { deliver } from '../src/delivery.mjs'
import { makeBatch, verifyPackage } from './fixtures.mjs'

const read = file => fs.readFile(file, 'utf8')
const han = /\p{Script=Han}/u
const site = 'https://photo-workbench.wiki-power.com'

test('routes have reciprocal language links, self canonicals and matching workspace controls', async () => {
  const sitemap = await read('public/sitemap.xml')
  const llms = await read('public/llms.txt')
  for (const suffix of ['/', '/guide/']) {
    const zh = await read('.' + suffix + 'index.html')
    const en = await read('en' + suffix + 'index.html')
    for (const [html, prefix, language] of [[zh, '', 'zh-CN'], [en, '/en', 'en']]) {
      const url = site + prefix + suffix
      assert.ok(html.includes('<html lang="' + language + '">'))
      assert.ok(html.includes('rel="canonical" href="' + url + '"'))
      for (const page of [en, zh]) assert.ok(page.includes('rel="alternate" hreflang="' + language + '" href="' + url + '"'))
      assert.ok(html.includes('hreflang="x-default" href="' + site + '/en' + suffix + '"'))
      assert.ok(html.includes('hreflang="' + (prefix ? 'zh-CN' : 'en') + '" href="' + (prefix ? '' : '/en') + suffix + '"'))
      assert.ok(sitemap.includes('<loc>' + url + '</loc>'))
      assert.ok(llms.includes('](' + url + ')'))
    }
    assert.doesNotMatch(en.replace('>中文<', '><'), han)
    assert.match(en, /href="https:\/\/github.com\/linyuxuanlin\/photo-workbench"/)
    if (suffix === '/') {
      const attributes = page => page.match(/\b(?:id|data-mode|role|accept|min|max|step|value|src)="[^"]*"/g)
      assert.deepEqual(attributes(en), attributes(zh))
      assert.ok(en.includes('href="/en/guide/#formats"'))
      assert.equal(JSON.parse(en.match(/application\/ld\+json">(.+?)<\/script>/)[1]).url, site + '/en/')
    } else {
      const examples = page => page.match(/<pre>[\s\S]*?<\/pre>/g)
      assert.deepEqual(examples(en), examples(zh))
      assert.ok(en.includes('id="formats"'))
    }
  }
})

test('dynamic messages include English counts, controls, diagnostics and recovery actions', async () => {
  const en = messages('en'), zh = messages('zh-CN')
  assert.deepEqual(Object.keys(en), Object.keys(zh))
  for (const [key, value] of Object.entries(en)) {
    assert.equal(typeof value, typeof zh[key], key)
    if (typeof value !== 'function') assert.doesNotMatch(JSON.stringify(value), han)
  }
  for (const n of [0, 1, 2, 60]) {
    for (const key of ['count','selection','excluded','skippedLocal','demoCount','clearMessage','discardMessage','zip','duplicates','noCopies']) {
      assert.doesNotMatch(en[key](n, n), han)
    }
  }
  assert.equal(en.selection(1, 1), '1 photo to export (including 1 demo)')
  assert.equal(zh.selection(2, 0), '交付 2 张')
  for (const file of ['src/viewer.mjs', 'src/app.mjs']) {
    const source = await read(file)
    assert.doesNotMatch(source, han)
    for (const [, key] of source.matchAll(/\bui\.(\w+)/g)) assert.ok(Object.hasOwn(en, key), key)
  }
  assert.equal(errorText('Invalid warmth: -30 to 30', 'zh-CN'), '冷暖必须在 -30 至 30 之间。')
  for (const message of ['Invalid recipe','Image encode failed','Unsupported/corrupt image header',
    'Animated WebP unsupported','Animated PNG unsupported','Image exceeds 20 megapixels or is invalid',
    'JPEG/PNG/WebP, max 30 MB per file.']) {
    assert.doesNotMatch(errorText(message, 'en'), han)
    assert.match(errorText(message, 'zh-CN'), han)
  }
})

test('English report localizes all warning thresholds and limit reasons without changing filenames or codes', async () => {
  const diagnostics = warnings({
    before: { whitePct: 0, blackPct: 0, channelHighPct: 0 },
    after: { whitePct: 2, blackPct: 2, channelHighPct: 4 },
    output: { width: 300, height: 200 }
  })
  assert.equal(diagnostics.length, 4)
  const source = '文件名.jpg'
  const result = localizeReport(manifest([{source, status:'skipped', warnings:diagnostics}], source, {}), 'en')
  assert.equal(result.reference, source)
  assert.equal(result.entries[0].source, source)
  for (const warning of result.entries[0].warnings) {
    assert.doesNotMatch(warning, han)
    assert.doesNotMatch(warningLabel(warning, 'en'), han)
    assert.match(warningLabel(warning, 'zh-CN'), han)
  }
  const queue = [{file: {name: source}}]
  const process = async () => ({blob: new Blob(['oversize'])})
  for (const previousBytes of [0, 1]) {
    const delivery = await deliver(queue, source, {}, {locale:'en', limit:4, process, previousBytes})
    const [row] = (delivery.report ?? delivery).entries
    assert.equal(row.errorCode, previousBytes ? 'COMBINED_LIMIT' : 'OUTPUT_LIMIT')
    assert.match(row.error, /200 MB/)
    assert.doesNotMatch(row.error, han)
  }
})

test('same synthetic batch yields identical image bytes, names, hashes and recipe in both languages', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pw-locale-'))
  t.after(() => fs.rm(dir, { recursive:true, force:true }))
  const files = (await makeBatch(dir)).slice(0, 4)
  const queue = files.map((file, i) => ({file: {...file, arrayBuffer: () => fs.readFile(file.path)}, skip:i === 3}))
  const preset = recipe({ rotate:90, crop:10, exposure:.55, contrast:7, format:'png' })
  const process = async (file, input) => {
    const { buffer, report } = await processNode(file.path, input)
    return {blob:new Blob([buffer]), report}
  }
  const run = locale => deliver(queue, files[0].name, preset, {process, locale})
  const zh = await run('zh-CN'), en = await run('en')
  assert.match(await zh.sheet.text(), han)
  assert.doesNotMatch(await en.sheet.text(), han)
  assert.doesNotMatch(await en.json.text(), han)
  assert.equal(en.report.schema, 'photo-workbench/v1')
  assert.deepEqual(recipeDocument(en.report), {recipe:preset, reference:files[0].name})
  const stable = ({generatedAt, entries, ...report}) => ({...report, entries:entries.map(({warnings, ...row}) => row)})
  assert.deepEqual(stable(en.report), stable(zh.report))
  const zip = await en.archive()
  assert.equal(zip.size, en.bytes)
  const archive = path.join(dir, 'english.zip')
  await fs.writeFile(archive, Buffer.from(await zip.arrayBuffer()))
  await verifyPackage(archive, Buffer.from(await en.json.arrayBuffer()), Buffer.from(await en.sheet.arrayBuffer()), files)
  const retained = await deliver(queue, files[0].name, preset, {process, locale:'en', limit:en.bytes + 99, previousBytes:100})
  assert.equal(retained.retained, 'capacity')
})
