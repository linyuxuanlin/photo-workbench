import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { processNode } from '../src/node.mjs'
import { appendPhoto, deliver, signature } from '../src/delivery.mjs'
import { LIMITS, recipe } from '../src/core.mjs'
import { makeBatch, sha, unchanged, verifyPackage } from './fixtures.mjs'

const process = async (file, input) => {
  const { buffer, report } = await processNode(file.path, input)
  return { blob: new Blob([buffer]), report }
}
async function verify(result, dir, batch) {
  const archive = path.join(dir, 'delivery.zip')
  const bytes = await result.archive()
  assert.equal(bytes.size, result.bytes)
  assert.ok(bytes.size <= LIMITS.outputBytes)
  await fs.writeFile(archive, Buffer.from(await bytes.arrayBuffer()))
  await verifyPackage(archive, Buffer.from(await result.json.arrayBuffer()), Buffer.from(await result.sheet.arrayBuffer()), batch)
}
test('sample-only export, automatic sample exclusion and explicit restoration preserve exact ZIP contents', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'workbench-demo-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const batch = [], queue = []
  async function add(n, name, synthetic) {
    const path = 'public/demo/scene-' + n + '.jpg'
    const bytes = await fs.readFile(path)
    const file = new File([bytes], name, { type: 'image/jpeg' })
    file.path = path
    batch.push({ name, path, hash: sha(bytes) })
    appendPhoto(queue, { file, synthetic, skip: false })
  }
  for (const n of [1, 2, 3]) await add(n, 'SYNTHETIC-scene-' + n + '.jpg', true)
  const preset = recipe({ exposure: .3, warmth: 8, contrast: 7 })
  const demo = await deliver(queue, batch[0].name, preset, { process })
  assert.equal(demo.copies.length, 3)
  await verify(demo, dir, batch)
  await add(1, 'a.jpg', false)
  const mixed = await deliver(queue, batch[0].name, preset, { process, previousBytes: demo.bytes })
  assert.deepEqual([mixed.report.outcome, mixed.report.total, mixed.report.exported, mixed.report.skipped],
    ['complete', 1, 1, 3])
  assert.deepEqual(mixed.report.entries.map(e => e.synthetic), [true, true, true, false])
  assert.deepEqual(mixed.report.entries.map(e => e.status), ['skipped', 'skipped', 'skipped', 'exported'])
  assert.deepEqual(mixed.files.map(f => f.name), ['004-a.jpg', 'manifest.json', 'delivery.csv'])
  assert.deepEqual(mixed.report.recipe, preset)
  await verify(mixed, dir, batch)
  for (const photo of queue) if (photo.synthetic) photo.skip = false
  const restored = await deliver(queue, batch[0].name, preset, { process, previousBytes: mixed.bytes })
  assert.equal(restored.copies.length, 4)
  assert.equal(restored.report.entries[3].outputSha256, mixed.report.entries[3].outputSha256)
  await verify(restored, dir, batch)
  await add(2, 'b.jpg', false)
  assert.ok(queue.every(it => !it.skip))
})

test('20 synthetic JPEG/PNG/WebP sources, shortlist, immutable snapshot, cancellation and full ZIP', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'workbench-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const batch = await makeBatch(dir)
  const queue = await Promise.all(batch.map(async (it, id) => {
    const file = new File([await fs.readFile(it.path)], it.name, { type: it.type })
    file.path = it.path
    return { id, file, skip: [1, 8, 18].includes(id) }
  }))
  const ref = queue[0], preset = recipe({ exposure: .35, rotate: 90, crop: 10, format: 'png' })
  const key = signature(queue, ref, preset)
  const first = await deliver(queue, ref.file.name, preset, { process })
  assert.equal(first.report.schema, 'photo-workbench/v1')
  assert.equal(first.report.reference, batch[0].name)
  assert.equal(first.copies.length, 17)
  assert.equal(first.files.length, 19)
  assert.deepEqual(first.report.entries.filter(e => e.status === 'skipped').map(e => e.source),
    [batch[1].name, batch[8].name, batch[18].name])
  assert.deepEqual(first.report.duplicates, [{ sha256: batch[0].hash, files: [batch[0].name, batch[18].name] }])
  assert.notEqual(key, signature(queue, queue[1], preset))
  assert.notEqual(key, signature(queue.slice(1), ref, preset))
  assert.notEqual(key, signature([{ ...ref, id: 100 }, ...queue.slice(1)], ref, preset))
  preset.exposure = -.65
  assert.notEqual(key, signature(queue, ref, preset))
  assert.equal(first.report.recipe.exposure, .35)
  preset.exposure = .35
  assert.equal(key, signature(queue, ref, preset))
  queue.forEach(it => { it.skip = false })
  assert.notEqual(key, signature(queue, ref, preset))
  await verify(first, dir, batch)
  const all = await deliver(queue, null, { format: 'jpeg' }, { process })
  assert.equal(all.copies.length, 20)
  assert.equal(all.files.length, 22)
  await verify(all, dir, batch)
  queue[18].skip = true
  let started = 0
  const partial = await deliver(queue, null, {}, { process, progress: () => started++, stopped: () => started === 2 })
  assert.equal(partial.copies.length, 2)
  assert.deepEqual([partial.report.outcome, partial.report.total, partial.report.failed, partial.report.cancelled],
    ['partial', 19, 0, 17])
  assert.equal(partial.report.entries.filter(e => e.status === 'cancelled').length, 17)
  assert.equal(partial.report.entries[18].status, 'skipped')
  await verify(partial, dir, batch)
  const capped = await deliver(queue, null, {}, { process, limit: all.copies[0].blob.size + 1 })
  assert.equal(capped.copies.length, 0)
  assert.equal(capped.report.outcome, 'failed')
  assert.equal(capped.report.entries[0].errorCode, 'OUTPUT_LIMIT')
  assert.match(capped.report.entries[0].error, /200 MB/)
  assert.equal(capped.report.entries[18].status, 'skipped')
  await unchanged(batch)
})

test('a corrupt JPEG keeps its own error and later entries still export', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'workbench-corrupt-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const bad = path.join(dir, '=broken.jpg')
  await fs.writeFile(bad, 'broken')
  const result = await deliver([
    { file: { name: '=broken.jpg', path: bad } },
    { file: { name: 'scene-1.jpg', path: 'public/demo/scene-1.jpg' } }
  ], null, {}, { process })
  assert.deepEqual(result.report.entries.map(e => e.status), ['error','exported'])
  assert.deepEqual([result.report.outcome, result.report.total, result.report.exported, result.report.failed],
    ['partial', 2, 1, 1])
  assert.ok(result.report.entries[0].error)
  assert.match(await result.sheet.text(), /"'=broken.jpg","error"/)
  assert.equal(await fs.readFile(bad, 'utf8'), 'broken')
})

test('browser input limits reject unsupported, corrupt and oversized sources before decode', async () => {
  const { decode } = await import('../src/browser.mjs')
  const { default: sharp } = await import('sharp')
  const png = await sharp({ create: { width: 5000, height: 4001, channels: 3, background: '#43404a' } }).png().toBuffer()
  await assert.rejects(() => decode(new File([png], 'large.png', { type: 'image/png' })), /20 megapixels/)
  await assert.rejects(() => decode(new File(['bad'], 'bad.jpg', { type: 'image/jpeg' })), /corrupt image header/)
  await assert.rejects(() => decode(new File(['heic'], 'test.heic', { type: 'image/heic' })), /JPEG\/PNG\/WebP/)
  await assert.rejects(() => decode(new File([new Uint8Array(30*1024*1024+1)], 'test.jpg', { type: 'image/jpeg' })), /30 MB/)
  assert.deepEqual(LIMITS, { files: 60, pixels: 20_000_000, fileBytes: 30*1024*1024, outputBytes: 200*1024*1024 })
})

test('CSV guards formulas behind whitespace or controls and shared reports omit raw diagnostics', async () => {
  const unsafe = ['=1', '  +1', '\0\x1f-1', '\u00a0\ufeff@SUM(1)', '\u200b=1', '\ttext', '\ntext', ' \rtext']
  const names = [...unsafe, '  plain', 'a"b,c.jpg']
  const diagnostic = ' \t=unexpected("x")'
  const result = await deliver(names.map(name => ({ file: { name } })), null, {}, {
    process: async () => { throw Error(diagnostic) }
  })
  const csv = await result.sheet.text()
  for (const name of unsafe) assert.ok(csv.includes('"' + "'" + name + '","error"'))
  assert.ok(csv.includes('"  plain","error"'))
  assert.ok(csv.includes('"a""b,c.jpg","error"'))
  assert.doesNotMatch(csv, /unexpected/)
  const report = JSON.parse(await result.json.text())
  assert.equal(report.outcome, 'failed')
  assert.equal(report.failed, names.length)
  assert.deepEqual(report.entries.map(e => e.source), names)
  assert.ok(report.entries.every(e => e.errorCode === 'IMAGE_PROCESSING_FAILED' && e.error))
  assert.doesNotMatch(await result.json.text(), /unexpected/)
})

test('source, reference, copied names and skipped hash errors stay path-free in the ZIP and manifests', async () => {
  const secret = 'synthetic-private-parent'
  const fail = async () => { throw Error('ENOENT: /' + secret + '/missing.png') }
  const result = await deliver([
    { file: { name: '/' + secret + '/ok.png' } },
    { file: { name: 'C:\\' + secret + '\\skip.png', arrayBuffer: fail }, skip: true },
    { file: { name: '/' + secret + '/missing.png' } }
  ], '/' + secret + '/ref.png', {}, {
    process: async file => file.name.endsWith('ok.png') ? { blob: new Blob(['ok']), report: {} } : fail()
  })
  assert.equal(result.report.reference, 'ref.png')
  assert.equal(result.copies[0].name, '001-ok.jpg')
  assert.deepEqual(result.report.entries.map(e => e.source), ['ok.png', 'skip.png', 'missing.png'])
  assert.equal(result.report.entries[1].errorCode, 'HASH_FAILED')
  for (const blob of [result.json, result.sheet, await result.archive()]) {
    assert.doesNotMatch(await blob.text(), /synthetic-private-parent|ENOENT/)
  }
})

test('a replacement fits only when both archives fit, including headers and both manifests', async () => {
  const queue = ['first.jpg', 'second.jpg'].map(name => ({ file: { name } }))
  const encode = async () => ({ blob: new Blob(['x'.repeat(4096)]), report: {} })
  const first = await deliver(queue, null, {}, { process: encode })
  const previousBytes = first.bytes
  const oldBytes = await (await first.archive()).arrayBuffer()
  for (const available of [0, 4096, previousBytes - 1]) {
    const result = await deliver(queue, null, {}, { process: encode, previousBytes, limit: previousBytes + available })
    assert.equal(result.retained, 'capacity')
    assert.equal(result.copies, undefined)
    assert.equal(result.entries.length, 2)
  }
  const exact = await deliver(queue, null, {}, { process: encode, previousBytes, limit: 2 * previousBytes })
  assert.equal(exact.copies.length, 2)
  assert.equal((await exact.archive()).size, previousBytes)
  const failed = await deliver(queue, null, {}, { process: async () => { throw Error('encoder diagnostic') }, previousBytes })
  assert.equal(failed.retained, 'empty')
  assert.ok(failed.entries.every(e => e.errorCode === 'IMAGE_PROCESSING_FAILED' && e.error !== 'encoder diagnostic'))
  const cancelled = await deliver(queue, null, {}, { process: encode, previousBytes, stopped: () => true })
  assert.equal(cancelled.retained, 'empty')
  assert.deepEqual(cancelled.entries.map(e => e.status), ['cancelled', 'cancelled'])
  let stop = false
  const partial = await deliver(queue, null, {}, { process: encode, previousBytes, progress: () => { stop = true }, stopped: () => stop })
  assert.equal(partial.copies.length, 1)
  assert.deepEqual(partial.report.entries.map(e => e.status), ['exported', 'cancelled'])
  await assert.rejects(deliver(queue, null, {}, { process: encode, previousBytes, progress: () => { throw Error('interrupted') } }), /interrupted/)
  assert.deepEqual(await (await first.archive()).arrayBuffer(), oldBytes)
})

test('browser error messages translate exact known errors only', async () => {
  const { errorText } = await import('../src/browser.mjs')
  assert.equal(errorText('Unsupported/corrupt image header'), '图片头损坏或格式不受支持')
  assert.equal(errorText('Image encode failed'), '图片编码失败')
  const diagnostic = 'Image encode failed (custom error 73)'
  assert.equal(errorText(diagnostic), diagnostic)
})

test('100-code-point stem agrees in JSON, CSV and both ZIP headers at a surrogate boundary', async () => {
  const stem = 'a'.repeat(99) + '𐐀'
  const name = stem + 'extra.png'
  const result = await deliver([{ file: { name } }], null, {}, {
    process: async () => ({ blob: new Blob(['ok']), report: {} })
  })
  const expected = '001-' + stem + '.jpg'
  assert.equal(JSON.parse(await result.json.text()).entries[0].name, expected)
  assert.ok((await result.sheet.text()).includes('"' + expected + '"'))
  const archive = Buffer.from(await (await result.archive()).arrayBuffer())
  const central = archive.readUInt32LE(archive.length - 6)
  assert.equal(archive.readUInt32LE(central), 0x02014b50)
  assert.equal(archive.toString('utf8', 30, 30 + archive.readUInt16LE(26)), expected)
  assert.equal(archive.toString('utf8', central + 46, central + 46 + archive.readUInt16LE(central + 28)), expected)
})
