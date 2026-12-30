import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { sha } from './fixtures.mjs'
import { batch, batchFailure } from '../bin/cli.mjs'
import { processNode } from '../src/node.mjs'
import { recipe, recipeDocument } from '../src/core.mjs'

const secret = 'synthetic-private-parent'
const preset = { rotate: 90, crop: 10, exposure: .25, format: 'png' }

function checkSafe(text) {
  assert.ok(!text.includes(secret))
  assert.doesNotMatch(text, /ENOENT|EEXIST|ENOTDIR|EACCES|no such file|unsupported image format|node:fs/i)
}

for (const tool of ['cli', 'mcp']) {
  test(tool + ' reports real disk outcomes, protects paths and retains successful bytes', async t => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), secret))
    t.after(() => fs.rm(dir, { recursive: true, force: true }))
    const good = path.join(dir, 'frame.jpg'), missing = path.join(dir, 'missing.jpg')
    const corrupt = path.join(dir, 'bad.png'), rc = path.join(dir, 'recipe.json')
    const original = await sharp({ create: { width: 80, height: 60, channels: 3, background: '#526b7d' } })
      .jpeg().withMetadata().toBuffer()
    await fs.writeFile(good, original)
    await fs.writeFile(corrupt, 'broken')
    await fs.writeFile(rc, JSON.stringify({ recipe: preset, reference: good }))

    async function run(files, out, outcome, exported, setup = false) {
      const request = {
        jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'finish_batch', arguments: {
          files, outputDirectory: out, recipe: preset, reference: 'C:\\' + secret + '\\frame.jpg'
        } }
      }
      const args = tool === 'cli' ? ['bin/cli.mjs', 'batch', out, rc, ...files] : ['bin/mcp.mjs']
      const p = spawnSync(process.execPath, args, { input: JSON.stringify(request) + '\n', encoding: 'utf8' })
      checkSafe(p.stdout + p.stderr)
      let report
      if (tool === 'cli') {
        assert.equal(p.status, setup ? 1 : outcome === 'complete' ? 0 : 2)
        assert.equal(setup ? p.stdout : p.stderr, '')
        report = JSON.parse(setup ? p.stderr : p.stdout)
      } else {
        assert.equal(p.status, 0)
        assert.equal(p.stderr, '')
        const response = JSON.parse(p.stdout)
        assert.equal(response.id, 7)
        assert.equal(response.error, undefined)
        assert.equal(response.result.isError, outcome !== 'complete')
        report = response.result.structuredContent
        assert.deepEqual(JSON.parse(response.result.content[0].text), report)
      }
      assert.deepEqual([report.outcome, report.total, report.exported, report.failed],
        [outcome, files.length, exported, files.length - exported])
      if (setup) {
        assert.ok(report.error)
        return report
      }
      const json = await fs.readFile(path.join(out, 'manifest.json'), 'utf8')
      checkSafe(json)
      assert.deepEqual(JSON.parse(json), report)
      assert.equal(report.reference, 'frame.jpg')
      assert.deepEqual(report.entries.map(e => e.source), files.map(f => path.basename(f)))
      for (const entry of report.entries) {
        if (entry.status === 'exported') {
          assert.equal(entry.originalSha256, sha(original))
          assert.equal(entry.outputSha256, sha(await fs.readFile(path.join(out, entry.name))))
        } else {
          assert.equal(entry.status, 'error')
          assert.ok(entry.error && entry.errorCode)
          assert.equal(entry.name, undefined)
        }
      }
      return report
    }

    const valid = path.join(dir, 'valid')
    const all = await run([good, good], valid, 'complete', 2)
    assert.deepEqual(all.duplicates[0].files, ['frame.jpg', 'frame.jpg'])
    const bytes = await fs.readFile(path.join(valid, '001-frame.png'))
    assert.equal((await sharp(bytes).metadata()).exif, undefined)
    // None of the later inputs existed when the batch started.
    const future = path.join(dir, 'future')
    const target = path.join(future, '001-frame.png')
    const dangling = path.join(dir, 'dangling.png')
    await fs.symlink(target, dangling)
    const absent = await run([good, target, dangling, path.join(future, 'manifest.json')], future, 'partial', 1)
    assert.deepEqual(absent.entries.slice(1).map(e => e.errorCode), Array(3).fill('INPUT_NOT_FOUND'))
    assert.deepEqual(await fs.readFile(target), bytes)
    assert.deepEqual((await fs.readdir(future)).sort(), ['001-frame.png', 'manifest.json'])
    assert.deepEqual(bytes, (await processNode(good, preset)).buffer)

    const mixed = path.join(dir, 'mixed')
    const partial = await run([missing, good], mixed, 'partial', 1)
    assert.equal(partial.entries[0].errorCode, 'INPUT_NOT_FOUND')
    const copy = path.join(mixed, '002-frame.png')
    assert.deepEqual(await fs.readFile(copy), bytes)
    const failed = await run([missing], path.join(dir, 'missing'), 'failed', 0)
    assert.equal(failed.entries[0].errorCode, 'INPUT_NOT_FOUND')
    const broken = await run([corrupt], path.join(dir, 'broken'), 'failed', 0)
    assert.equal(broken.entries[0].errorCode, 'IMAGE_PROCESSING_FAILED')

    const collision = path.join(dir, 'collision')
    await fs.mkdir(collision)
    const existing = path.join(collision, '002-frame.png')
    await fs.writeFile(existing, 'keep me')
    const conflict = await run([good, good], collision, 'partial', 1)
    assert.equal(conflict.entries[1].errorCode, 'OUTPUT_EXISTS')
    assert.equal(await fs.readFile(existing, 'utf8'), 'keep me')
    assert.deepEqual(await fs.readFile(path.join(collision, '001-frame.png')), bytes)
    assert.equal((await fs.readdir(collision)).length, 3)

    const manifest = path.join(mixed, 'manifest.json')
    const before = await fs.readFile(manifest)
    assert.equal((await run([good], mixed, 'failed', 0, true)).errorCode, 'MANIFEST_EXISTS')
    assert.deepEqual(await fs.readFile(manifest), before)
    assert.deepEqual(await fs.readFile(copy), bytes)
    assert.equal((await fs.readdir(mixed)).length, 2)
    assert.equal((await run([good], good, 'failed', 0, true)).errorCode, 'OUTPUT_UNAVAILABLE')
    assert.deepEqual(await fs.readFile(good), original)
    assert.equal(await fs.readFile(corrupt, 'utf8'), 'broken')
  })
}

test('bad CLI recipe and malformed MCP JSON never echo diagnostic input', () => {
  const p = spawnSync(process.execPath, ['bin/cli.mjs', 'batch', secret, secret + '/missing.json', 'frame.jpg'], { encoding: 'utf8' })
  assert.equal(p.status, 1)
  checkSafe(p.stderr + p.stdout)
  assert.equal(JSON.parse(p.stderr).errorCode, 'RECIPE_READ_FAILED')
  const m = spawnSync(process.execPath, ['bin/mcp.mjs'], { input: secret + '\n', encoding: 'utf8' })
  checkSafe(m.stdout + m.stderr)
  assert.ok(JSON.parse(m.stdout).error)
})

test('MCP continues after a setup error without generating a default batch or retrying', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), secret))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const outputDirectory = path.join(dir, 'delivery')
  const missing = path.join(dir, 'missing.png')
  const calls = [
    { files: [missing], outputDirectory, recipe: { exposure: secret } },
    { files: [missing], outputDirectory, recipe: { exposure: 0, typo: secret } },
    { files: [missing], outputDirectory },
    { files: [missing], outputDirectory }
  ].map((args, id) => JSON.stringify({
    jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'finish_batch', arguments: args }
  }))
  const p = spawnSync(process.execPath, ['bin/mcp.mjs'], { input: calls.join('\n') + '\n', encoding: 'utf8' })
  assert.equal(p.status, 0)
  checkSafe(p.stdout + p.stderr)
  const results = p.stdout.trim().split('\n').map(line => JSON.parse(line).result)
  assert.ok(results.every(r => r.isError && r.structuredContent.outcome === 'failed'))
  const [invalid, unknown, failed, blocked] = results.map(r => r.structuredContent)
  assert.equal(invalid.errorCode, 'INVALID_RECIPE')
  assert.equal(unknown.errorCode, 'INVALID_RECIPE')
  assert.equal(failed.entries[0].errorCode, 'INPUT_NOT_FOUND')
  assert.equal(blocked.errorCode, 'MANIFEST_EXISTS')
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(outputDirectory, 'manifest.json'))), failed)
})

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), secret))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const a = path.join(dir, 'a.jpg'), out = path.join(dir, 'out')
  await sharp({ create: { width: 42, height: 25, channels: 3, background: '#92587d' } }).jpeg().toFile(a)
  return { dir, a, out }
}

function afterOpen(t, match, action) {
  const open = fs.open
  t.mock.method(fs, 'open', async (file, ...args) => {
    const handle = await open(file, ...args)
    if (match(path.basename(file))) await action(handle, file)
    return handle
  })
}
const manifestFile = name => name === 'manifest.json'

test('preflight before mkdir freezes missing JPEG and dangling link, preserves valid bytes', async t => {
  const { dir, a, out } = await fixture(t)
  const future = path.join(out, '001-a.jpg')
  const link = path.join(dir, 'link.jpg')
  await fs.symlink(future, link)
  const mkdir = fs.mkdir
  const early = path.join(dir, 'appeared.jpg')
  t.mock.method(fs, 'mkdir', async (...args) => {
    await fs.copyFile(a, early)
    return mkdir(...args)
  })
  const result = await batch([a, future, link, early], out)
  assert.equal(result.outcome, 'partial')
  assert.deepEqual(result.entries.slice(1).map(e => e.errorCode), Array(3).fill('INPUT_NOT_FOUND'))
  assert.deepEqual(await fs.readFile(future), (await processNode(a, {})).buffer)
  assert.equal((await fs.stat(out)).mode & 0o777, 0o700)
  assert.equal((await fs.stat(future)).mode & 0o777, 0o600)
  assert.deepEqual((await fs.readdir(out)).sort(), ['001-a.jpg', 'manifest.json'])
})

test('pre-existing output aliases by name, symlink and inode are never inputs', async t => {
  const { dir, a, out } = await fixture(t)
  await fs.mkdir(out)
  const target = path.join(out, '001-a.jpg')
  const soft = path.join(dir, 'soft.jpg'), hard = path.join(dir, 'hard.jpg')
  await fs.copyFile(a, target)
  await fs.symlink(target, soft)
  await fs.link(target, hard)
  const result = await batch([a, target, soft, hard], out)
  assert.equal(result.outcome, 'failed')
  assert.deepEqual(result.entries.map(e => e.errorCode), ['OUTPUT_EXISTS', ...Array(3).fill('INPUT_OUTPUT_ALIAS')])
  assert.deepEqual(await fs.readFile(target), await fs.readFile(a))
  assert.equal((await fs.readdir(out)).length, 2)
})

test('substituting the first generated copy for an existing input fails its identity check', async t => {
  const { dir, a, out } = await fixture(t)
  const b = path.join(dir, 'b.jpg')
  await fs.copyFile(a, b)
  const link = fs.link
  t.mock.method(fs, 'link', async (from, to) => {
    await link(from, to)
    if (path.basename(to) === '001-a.jpg') {
      await fs.rename(b, b + '.saved')
      await fs.symlink(path.join(out, '001-a.jpg'), b)
    }
  })
  const report = await batch([a, b], out)
  assert.equal(report.outcome, 'partial')
  assert.equal(report.entries[1].errorCode, 'INPUT_CHANGED')
  assert.deepEqual((await fs.readdir(out)).sort(), ['001-a.jpg', 'manifest.json'])
})

test('linked ancestor, linked output and shared writable destination are rejected before reservation', async t => {
  const { dir, a, out } = await fixture(t)
  const other = path.join(dir, 'other')
  await fs.mkdir(other)
  await fs.symlink(other, out)
  for (const dest of [out, path.join(out, 'sub'), out + '/../new']) {
    await assert.rejects(batch([a], dest), { code: 'OUTPUT_UNAVAILABLE' })
  }
  await fs.chmod(other, 0o777)
  await assert.rejects(batch([a], other), { code: 'OUTPUT_UNAVAILABLE' })
  assert.deepEqual(await fs.readdir(other), [])
})

for (const when of ['reservation', 'publication']) {
  test('directory swap at ' + when + ' fails closed and cannot redirect writes', async t => {
    const { dir, a, out } = await fixture(t)
    const moved = path.join(dir, 'moved'), other = path.join(dir, 'other')
    await fs.mkdir(other)
    const swap = async () => {
      await fs.rename(out, moved)
      await fs.symlink(other, out)
    }
    if (when === 'reservation') afterOpen(t, manifestFile, swap)
    else {
      const link = fs.link
      t.mock.method(fs, 'link', async (...args) => {
        await swap()
        await link(...args)
      })
    }
    await assert.rejects(batch([a], out), { code: 'OUTPUT_CHANGED' })
    assert.deepEqual(await fs.readdir(other), [])
    assert.equal((await fs.stat(path.join(moved, 'manifest.json'))).size, 0)
    assert.equal((await fs.readdir(moved)).length, when === 'reservation' ? 1 : 2)
  })
}

test('manifest replacement is never written or removed', async t => {
  const { a, out } = await fixture(t)
  afterOpen(t, manifestFile, async (_, file) => {
    await fs.rename(file, file + '.old')
    await fs.writeFile(file, 'keep', { flag: 'wx' })
  })
  await assert.rejects(batch([a], out), { code: 'OUTPUT_CHANGED' })
  assert.equal(await fs.readFile(path.join(out, 'manifest.json'), 'utf8'), 'keep')
})

for (const replaced of [false, true]) {
  test('interrupted image write cleans only its own stage, replaced=' + replaced, async t => {
    const { a, out } = await fixture(t)
    let stage
    afterOpen(t, name => name.startsWith('.pw-'), async (handle, file) => {
      stage = path.basename(file)
      handle.writeFile = async () => {
        await handle.write('partial')
        if (replaced) {
          await fs.unlink(file)
          await fs.writeFile(file, 'keep', { flag: 'wx' })
        }
        throw Error(secret)
      }
    })
    const result = await batch([a], out)
    checkSafe(JSON.stringify(result))
    assert.equal(result.outcome, 'failed')
    assert.equal(result.entries[0].errorCode, 'OUTPUT_WRITE_FAILED')
    assert.deepEqual((await fs.readdir(out)).sort(), replaced ? [stage, 'manifest.json'] : ['manifest.json'])
    if (replaced) assert.equal(await fs.readFile(path.join(out, stage), 'utf8'), 'keep')
  })
}

test('manifest sync failure after a full write cannot return success or remove copies', async t => {
  const { a, out } = await fixture(t)
  afterOpen(t, manifestFile, async handle => { handle.sync = async () => { throw Error(secret) } })
  const result = await batch([a], out).catch(err => batchFailure(err, [a]))
  checkSafe(JSON.stringify(result))
  assert.equal(result.outcome, 'failed')
  assert.equal(result.errorCode, 'MANIFEST_WRITE_FAILED')
  assert.equal(result.exported, 1)
  assert.equal(JSON.parse(await fs.readFile(path.join(out, 'manifest.json'))).outcome, 'complete')
  assert.equal(sha(await fs.readFile(path.join(out, '001-a.jpg'))), result.entries[0].outputSha256)
})

test('symlinked CLI validates flat and saved recipes without silent defaults', async t => {
  const { dir, a, out } = await fixture(t)
  const cli = path.join(dir, 'photo cli.mjs'), rc = path.join(dir, 'recipe.json')
  await fs.symlink(path.resolve('bin/cli.mjs'), cli)
  const run = async value => {
    await fs.writeFile(rc, JSON.stringify(value))
    return spawnSync(process.execPath, [cli, 'batch', out, rc, a], { encoding: 'utf8' })
  }
  for (const invalid of [{ exposur: 1 }, { recipe: { ...preset, bad: true } }, { recipe: null },
    { recipe: preset, rotate: 180 }, { schema: 'bad', recipe: preset }, { reference: [] }, JSON.parse('{"__proto__":1}')]) {
    const p = await run(invalid)
    assert.equal(p.status, 1)
    assert.equal(JSON.parse(p.stderr).errorCode, 'INVALID_RECIPE')
    await assert.rejects(fs.stat(out), { code: 'ENOENT' })
  }
  const p = await run({ schema: 'photo-workbench/recipe-v1', reference: a, recipe: preset })
  assert.equal(p.status, 0)
  const report = JSON.parse(p.stdout)
  assert.equal(report.outcome, 'complete')
  assert.deepEqual(report.recipe, recipe(preset))
  assert.deepEqual(recipeDocument(report).recipe, recipe(preset))
  assert.equal(recipeDocument({ exposure: .5, reference: a }).reference, a)
})

for (const replaced of [false, true]) {
  test('short manifest write reports uncertainty and respects replacement, replaced=' + replaced, async t => {
    const { a, out } = await fixture(t)
    afterOpen(t, manifestFile, async (handle, file) => {
      handle.writeFile = async () => {
        await handle.write('{')
        if (replaced) {
          await fs.unlink(file)
          await fs.writeFile(file, 'keep', { flag: 'wx' })
        }
        throw Error(secret)
      }
    })
    const result = await batch([a], out).catch(err => batchFailure(err, [a]))
    checkSafe(JSON.stringify(result))
    assert.equal(result.outcome, 'failed')
    assert.equal(result.errorCode, 'MANIFEST_WRITE_FAILED')
    assert.equal(result.manifestState, 'uncertain')
    const manifest = path.join(out, 'manifest.json')
    if (replaced) assert.equal(await fs.readFile(manifest, 'utf8'), 'keep')
    else await assert.rejects(fs.stat(manifest), { code: 'ENOENT' })
    assert.equal(sha(await fs.readFile(path.join(out, '001-a.jpg'))), result.entries[0].outputSha256)
  })
}

test('a competing file created at publication wins without being deleted or overwritten', async t => {
  const { a, out } = await fixture(t)
  const link = fs.link
  t.mock.method(fs, 'link', async (from, to) => {
    await fs.writeFile(to, 'keep', { flag: 'wx' })
    await link(from, to)
  })
  const report = await batch([a], out)
  assert.equal(report.outcome, 'failed')
  assert.equal(report.entries[0].errorCode, 'OUTPUT_EXISTS')
  assert.equal(await fs.readFile(path.join(out, '001-a.jpg'), 'utf8'), 'keep')
  assert.deepEqual((await fs.readdir(out)).sort(), ['001-a.jpg', 'manifest.json'])
})

test('last identity check catches a same-size copy replacement during manifest sync', async t => {
  const { a, out } = await fixture(t)
  const target = path.join(out, '001-a.jpg')
  afterOpen(t, manifestFile, async handle => {
    const sync = handle.sync.bind(handle)
    handle.sync = async () => {
      await sync()
      await fs.rename(target, target + '.saved')
      await fs.copyFile(target + '.saved', target)
    }
  })
  const failure = await batch([a], out).catch(err => batchFailure(err, [a]))
  assert.equal(failure.outcome, 'failed')
  assert.equal(failure.errorCode, 'OUTPUT_CHANGED')
  assert.equal(failure.manifestState, 'uncertain')
  assert.deepEqual(await fs.readFile(target), await fs.readFile(target + '.saved'))
})

test('UTF-8 output names fit 255 bytes and retain the index, whole code points and extension', async t => {
  const { dir, a, out } = await fixture(t)
  const han = '画'.repeat(83)
  const astral = '𐐀'.repeat(61)
  const names = [han, han, astral + '界𐐀', astral + '𐐀', 'a']
  const files = names.map(stem => path.join(dir, stem + '.jpg'))
  for (const file of new Set(files)) if (file !== a) await fs.copyFile(a, file)
  const report = await batch(files, out)
  assert.equal(report.outcome, 'complete')
  assert.deepEqual(report.entries.map(e => e.name), [
    '001-' + han.slice(1) + '.jpg', '002-' + han.slice(1) + '.jpg',
    '003-' + astral + '界.jpg', '004-' + astral + '.jpg', '005-a.jpg'
  ])
  assert.equal(Buffer.byteLength(report.entries[2].name), 255)
  for (const e of report.entries) {
    assert.ok(Buffer.byteLength(e.name) <= 255)
    assert.equal(sha(await fs.readFile(path.join(out, e.name))), e.outputSha256)
  }
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(out, 'manifest.json'))), report)
})

test('an exceptional slot lookup is isolated while missing inputs and hard link aliases stay protected', async t => {
  const { dir, a, out } = await fixture(t)
  await fs.mkdir(out)
  const hard = path.join(dir, 'hard.jpg')
  const target = path.join(out, '002-missing.jpg')
  await fs.copyFile(a, target)
  await fs.link(target, hard)
  const stat = fs.stat
  t.mock.method(fs, 'stat', async (file, ...args) => {
    if (path.basename(file) === '001-a.jpg') throw Object.assign(Error(secret), { code: 'ENAMETOOLONG' })
    if (path.basename(file) === '002-missing.jpg') throw Object.assign(Error(secret), { code: 'EIO' })
    return stat(file, ...args)
  })
  const report = await batch([a, path.join(dir, 'missing.jpg'), hard, a], out)
  checkSafe(JSON.stringify(report))
  assert.equal(report.outcome, 'partial')
  assert.deepEqual(report.entries.map(e => e.errorCode ?? e.name),
    ['OUTPUT_WRITE_FAILED', 'INPUT_NOT_FOUND', 'INPUT_OUTPUT_ALIAS', '004-a.jpg'])
  assert.deepEqual(await fs.readFile(target), await fs.readFile(a))
  assert.deepEqual((await fs.readdir(out)).sort(), ['002-missing.jpg', '004-a.jpg', 'manifest.json'])
})

test('an unverified output symlink cannot bypass input alias protection', async t => {
  const { a, out } = await fixture(t)
  await fs.mkdir(out)
  await fs.symlink(a, path.join(out, '001-a.jpg'))
  const stat = fs.stat
  t.mock.method(fs, 'stat', async (file, ...args) => {
    if (path.basename(file) === '001-a.jpg') throw Object.assign(Error(secret), { code: 'EIO' })
    return stat(file, ...args)
  })
  await assert.rejects(batch([a, a], out), { code: 'OUTPUT_UNAVAILABLE' })
  assert.deepEqual(await fs.readdir(out), ['001-a.jpg'])
})

function failClose(handle) {
  const close = handle.close.bind(handle)
  handle.close = async () => {
    await close()
    throw Object.assign(Error(secret), { code: 'EIO' })
  }
}

test('directory close failure preserves a partial result and a later reservation error', async t => {
  const { dir, a, out } = await fixture(t)
  afterOpen(t, name => name === path.basename(dir) || name === 'out', failClose)
  const report = await batch([a, path.join(dir, 'missing.jpg')], out)
  const { cleanupWarning, ...confirmed } = report
  assert.equal(cleanupWarning.code, 'DIRECTORY_CLOSE_FAILED')
  assert.equal(confirmed.outcome, 'partial')
  assert.equal(confirmed.exported, 1)
  assert.deepEqual(confirmed, JSON.parse(await fs.readFile(path.join(out, 'manifest.json'))))
  const blocked = await batch([a], out).catch(err => batchFailure(err, [a]))
  assert.equal(blocked.errorCode, 'MANIFEST_EXISTS')
  assert.deepEqual(blocked.cleanupWarning, cleanupWarning)
  assert.equal(blocked.manifestState, undefined)
  checkSafe(JSON.stringify([report, blocked]))
})

for (const failure of ['MANIFEST_WRITE_FAILED', 'OUTPUT_CHANGED']) {
  test('directory close EIO preserves ' + failure + ' and manifest uncertainty', async t => {
    const { a, out } = await fixture(t)
    afterOpen(t, name => name === 'out' || manifestFile(name), (handle, file) => {
      if (!manifestFile(path.basename(file)) || failure === 'MANIFEST_WRITE_FAILED') return failClose(handle)
      const sync = handle.sync.bind(handle)
      handle.sync = async () => {
        await sync()
        await fs.rename(file, file + '.saved')
      }
    })
    const report = await batch([a], out).catch(err => batchFailure(err, [a]))
    checkSafe(JSON.stringify(report))
    assert.equal(report.errorCode, failure)
    assert.equal(report.manifestState, 'uncertain')
    assert.equal(report.cleanupWarning.code, 'DIRECTORY_CLOSE_FAILED')
    assert.equal(report.exported, 1)
    assert.equal(sha(await fs.readFile(path.join(out, '001-a.jpg'))), report.entries[0].outputSha256)
  })
}

test('CLI and MCP signal directory close EIO separately from a confirmed complete manifest', async t => {
  const { dir, a, out } = await fixture(t)
  const rc = path.join(dir, 'recipe.json'), hook = path.join(dir, 'close.mjs')
  await fs.writeFile(rc, '{}')
  await fs.writeFile(hook, `
    import fs from 'node:fs/promises'
    import { constants } from 'node:fs'
    const open = fs.open
    const secret = '${secret}'
    ${failClose}
    fs.open = async (file, flags, ...args) => {
      const handle = await open(file, flags, ...args)
      if (flags & constants.O_DIRECTORY) failClose(handle)
      return handle
    }
  `)
  for (const tool of ['cli', 'mcp']) {
    const outputDirectory = out + tool
    const args = tool === 'cli' ? ['bin/cli.mjs', 'batch', outputDirectory, rc, a] : ['bin/mcp.mjs']
    const input = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'finish_batch', arguments: { files: [a], outputDirectory } } }) + '\n'
    const p = spawnSync(process.execPath, ['--import', hook, ...args], { input, encoding: 'utf8' })
    assert.equal(p.status, tool === 'cli' ? 2 : 0, p.stderr)
    assert.equal(p.stderr, '')
    checkSafe(p.stdout)
    const response = JSON.parse(p.stdout)
    if (tool === 'mcp') assert.equal(response.result.isError, true)
    const { cleanupWarning, ...report } = tool === 'cli' ? response : response.result.structuredContent
    assert.equal(cleanupWarning.code, 'DIRECTORY_CLOSE_FAILED')
    assert.equal(report.outcome, 'complete')
    assert.deepEqual(report, JSON.parse(await fs.readFile(path.join(outputDirectory, 'manifest.json'))))
    assert.equal(sha(await fs.readFile(path.join(outputDirectory, report.entries[0].name))), report.entries[0].outputSha256)
  }
})

test('MCP rejects unknown outer keys before disk access and advertises closed argument schemas', async t => {
  const { a, out } = await fixture(t)
  const bad = [{ recpie: preset }, { exposure: 1 }, { recipe: preset, typo: secret },
    { reference: null }, { constructor: secret }, JSON.parse('{"__proto__":1}')]
  const calls = [
    { method: 'tools/list' },
    { method: 'tools/call', params: { name: 'get_recipe_limits', arguments: { exposure: 1 } } },
    ...[...bad, { recipe: preset }].map(extra => ({ method: 'tools/call', params: {
      name: 'finish_batch', arguments: { files: [a], outputDirectory: out, ...extra }
    } }))
  ]
  const input = calls.map((call, id) => JSON.stringify({ jsonrpc: '2.0', id, ...call })).join('\n') + '\n'
  const p = spawnSync(process.execPath, ['bin/mcp.mjs'], { input, encoding: 'utf8' })
  assert.equal(p.status, 0)
  checkSafe(p.stdout + p.stderr)
  const [list, limits, ...responses] = p.stdout.trim().split('\n').map(line => JSON.parse(line))
  for (const tool of list.result.tools) assert.equal(tool.inputSchema.additionalProperties, false)
  const schema = list.result.tools.find(tool => tool.name === 'finish_batch').inputSchema
  assert.equal(schema.properties.recipe.additionalProperties, false)
  assert.deepEqual(Object.keys(schema.properties).sort(), ['files', 'outputDirectory', 'recipe', 'reference'])
  assert.equal(limits.error.code, -32602)
  const valid = responses.pop().result
  assert.equal(responses.length, bad.length)
  for (const { result } of responses) {
    assert.equal(result.isError, true)
    assert.equal(result.structuredContent.errorCode, 'INVALID_ARGUMENTS')
    assert.deepEqual(result.structuredContent.entries, [])
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent)
  }
  assert.equal(valid.isError, false)
  assert.deepEqual(valid.structuredContent.recipe, recipe(preset))
  assert.deepEqual((await fs.readdir(out)).sort(), ['001-a.png', 'manifest.json'])
})
