import sharp from 'sharp'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'

export const sha = bytes => createHash('sha256').update(bytes).digest('hex')

// Twenty files, one exact duplicate pair, odd dimensions, landscape and portrait.
export async function makeBatch(dir) {
  const batch = []
  for (let i = 0; i < 20; i++) {
    const format = ['jpeg', 'png', 'webp'][i % 3]
    const name = 'frame-' + String(i + 1).padStart(2, '0') + '.' + (format === 'jpeg' ? 'jpg' : format)
    const file = path.join(dir, name)
    if (i === 18) await fs.copyFile(batch[0].path, file)
    else {
      const image = sharp('public/demo/scene-' + (1 + i % 3) + '.jpg')
        .resize(i % 2 ? 320 + i : 520 + i, i % 2 ? 460 : 340)
      await image.toFormat(format).toFile(file)
    }
    batch.push({ name, path: file, type: 'image/' + format, hash: sha(await fs.readFile(file)) })
  }
  return batch
}
export async function unchanged(batch) {
  for (const it of batch) assert.equal(sha(await fs.readFile(it.path)), it.hash, it.name)
}
function unzip(...args) {
  const res = spawnSync('unzip', args, { maxBuffer: 16 * 1024 * 1024 })
  assert.equal(res.status, 0, res.stderr?.toString() || res.stdout?.toString())
  return res.stdout
}
export async function verifyPackage(archive, json, sheet, batch) {
  const report = JSON.parse(json)
  const ok = report.entries.filter(e => e.status === 'exported')
  unzip('-t', archive)
  assert.deepEqual(unzip('-Z1', archive).toString().trimEnd().split('\n'), [
    ...ok.map(e => e.name), 'manifest.json', 'delivery.csv'
  ])
  assert.deepEqual(unzip('-p', archive, 'manifest.json'), json)
  assert.deepEqual(unzip('-p', archive, 'delivery.csv'), sheet)
  const lines = sheet.toString().trimEnd().split('\n')
  assert.equal(lines.length, batch.length + 1)
  assert.equal(report.entries.length, batch.length)
  for (const [i, entry] of report.entries.entries()) {
    assert.equal(entry.source, batch[i].name)
    assert.ok(lines[i + 1].startsWith('"' + entry.source + '","' + entry.status + '",'))
    if (entry.status === 'cancelled') continue
    assert.equal(entry.originalSha256, batch[i].hash)
    assert.ok(lines[i + 1].includes(entry.originalSha256))
    if (entry.status === 'skipped') {
      assert.equal(entry.name, undefined)
      assert.equal(entry.outputSha256, undefined)
      assert.equal(entry.output, undefined)
      continue
    }
    const content = unzip('-p', archive, entry.name)
    assert.equal(sha(content), entry.outputSha256)
    assert.ok(lines[i + 1].includes(entry.outputSha256))
    assert.equal(content.length, entry.output.bytes)
    const meta = await sharp(content).metadata()
    assert.equal(meta.format, report.recipe.format)
    assert.equal(meta.width, entry.output.width)
    assert.equal(meta.height, entry.output.height)
    assert.equal(meta.width * meta.height, entry.after.pixels)
  }
  await unchanged(batch)
}
