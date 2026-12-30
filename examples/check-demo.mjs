// Run only after a clean CLI exit or a successful finish_batch result.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'

const out = process.argv[2]
const demo = join(import.meta.dirname, '../public/demo')
const sha = async file => createHash('sha256').update(await readFile(file)).digest('hex')
const report = JSON.parse(await readFile(join(out, 'manifest.json'), 'utf8'))
const copies = ['001-scene-1.jpg', '002-scene-2.jpg']
assert.deepEqual((await readdir(out)).sort(), [...copies, 'manifest.json'])
assert.deepEqual([report.outcome, report.total, report.exported, report.failed], ['complete', 2, 2, 0])
assert.deepEqual(report.recipe, JSON.parse(await readFile(join(demo, 'recipe.json'), 'utf8')))
assert.equal(report.entries.length, 2)
for (const [i, name] of copies.entries()) {
  const source = `scene-${i + 1}.jpg`
  const entry = report.entries[i]
  assert.deepEqual([entry.status, entry.source, entry.name], ['exported', source, name])
  assert.equal(await sha(join(demo, source)), entry.originalSha256)
  assert.equal(await sha(join(out, name)), entry.outputSha256)
  console.log(source, entry.originalSha256)
  console.log(name, entry.outputSha256)
}
console.log('manifest.json verified: complete, total=2, exported=2, failed=0')
