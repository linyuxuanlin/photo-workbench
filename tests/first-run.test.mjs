import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DEFAULT, RANGES, recipe } from '../src/core.mjs'
import { sha } from './fixtures.mjs'

const root = path.resolve(import.meta.dirname, '..')
const placeholder = '/absolute/path/to/photo-workbench'
const read = file => fs.readFile(path.resolve(root, file), 'utf8')
const descriptor = JSON.parse(await read('public/ai-tool.json'))
const { demo, mcp } = descriptor
const preset = JSON.parse(await read(demo.recipe))
const inputs = demo.files.map(file => path.join(root, file))
const digest = async file => sha(await fs.readFile(file))
const readme = await read('README.md')
const guide = await read('guide/index.html')
const llms = await read('public/llms.txt')

async function caller(t) {
  const cwd = await fs.mkdtemp(path.join(tmpdir(), 'pw unrelated cwd '))
  t.after(() => fs.rm(cwd, { recursive: true, force: true }))
  await fs.mkdir(path.join(cwd, 'bin'))
  await fs.writeFile(path.join(cwd, 'bin/mcp.mjs'), 'throw Error("wrong server")')
  return { cwd, env: { ...process.env, HOME: cwd }, encoding: 'utf8', timeout: 20000 }
}

test('public launch templates reference checked-in sources and the synthetic recipe', async () => {
  assert.equal(mcp.transport, 'stdio')
  assert.equal(mcp.command, 'node')
  assert.deepEqual(mcp.args, [placeholder + '/bin/mcp.mjs'])
  assert.deepEqual(mcp.firstCall, { name: 'get_recipe_limits', arguments: {} })
  assert.deepEqual(demo.files, ['public/demo/scene-1.jpg', 'public/demo/scene-2.jpg'])
  assert.deepEqual(preset, recipe({ exposure: 0.3, warmth: 8, contrast: 7 }))
  assert.deepEqual(demo.expected, ['001-scene-1.jpg', '002-scene-2.jpg', 'manifest.json'])
  for (const file of ['bin/cli.mjs', 'bin/mcp.mjs', 'examples/mcp-demo.mjs', 'examples/check-demo.mjs',
    demo.recipe, ...demo.files]) {
    assert.ok((await fs.stat(path.join(root, file))).isFile(), file)
  }
  for (const text of [readme, guide, llms, JSON.stringify(descriptor)]) {
    assert.ok(text.includes(mcp.args[0]))
    assert.ok(text.includes('cleanupWarning'))
    assert.ok(!text.includes(root))
    assert.doesNotMatch(text, /\/(Users|home)\/|image1\.jpg|image2\.png/)
  }
  assert.ok(llms.includes(descriptor.cli))
  assert.ok(llms.includes(demo.check))
  assert.ok(llms.includes(mcp.demo))
  assert.ok(readme.includes(demo.makeOutput))
})

test('absolute descriptor launches Photo Workbench from a cwd with a competing bin/mcp.mjs', async t => {
  const options = await caller(t)
  const args = mcp.args.map(arg => arg.replace(placeholder, () => root))
  assert.deepEqual(args, [path.join(root, 'bin/mcp.mjs')])
  const calls = [
    { id: 1, method: 'initialize', params: {} },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/list' },
    { id: 3, method: 'tools/call', params: mcp.firstCall }
  ]
  const input = calls.map(call => JSON.stringify({ jsonrpc: '2.0', ...call }) + '\n').join('')
  const p = spawnSync(mcp.command, args, { ...options, input })
  assert.equal(p.status, 0, p.stderr)
  const replies = p.stdout.trim().split('\n').map(JSON.parse)
  assert.deepEqual(replies.map(r => r.id), [1, 2, 3])
  const [init, list, limits] = replies.map(r => r.result)
  assert.deepEqual(init.serverInfo, { name: 'photo-workbench', version: descriptor.version })
  assert.deepEqual(list.tools.map(tool => tool.name), mcp.tools)
  assert.deepEqual(mcp.tools, ['get_recipe_limits', 'finish_batch'])
  assert.deepEqual(JSON.parse(limits.content[0].text), { defaults: DEFAULT, ranges: RANGES })
})

test('README and static guide shell examples verify both originals and exact private outputs', async t => {
  const options = await caller(t)
  const before = await Promise.all(inputs.map(digest))
  const blocks = [...readme.matchAll(/```sh\n(\(\n[\s\S]*?\n\))\n```/g)].map(m => m[1])
  assert.equal(blocks.length, 2)
  const dirs = []
  for (const [i, block] of blocks.entries()) {
    assert.ok(guide.includes('<pre>' + block + '</pre>'))
    const script = block.replace("'" + placeholder + "'", '"$CHECKOUT"')
    const p = spawnSync('/bin/sh', ['-c', script], {
      ...options, env: { ...options.env, CHECKOUT: root }
    })
    assert.equal(p.status, 0, p.stderr)
    assert.ok(p.stdout.includes(i ? 'MCP demo exit 0' : 'CLI exit 0'))
    if (i) assert.match(p.stdout, /photo-workbench[\s\S]*get_recipe_limits[\s\S]*finish_batch isError=false/)
    assert.match(p.stdout, /manifest.json verified: complete, total=2, exported=2, failed=0/)
    const out = p.stdout.match(/^Output: (.+)$/m)[1]
    assert.equal(path.dirname(out), options.cwd)
    assert.equal((await fs.stat(out)).mode & 0o777, 0o700)
    assert.deepEqual((await fs.readdir(out)).sort(), demo.expected)
    const report = JSON.parse(await read(path.join(out, 'manifest.json')))
    assert.deepEqual(report.recipe, preset)
    for (const [j, name] of demo.expected.slice(0, 2).entries()) {
      const copy = path.join(out, name)
      assert.equal((await fs.stat(copy)).mode & 0o777, 0o600)
      assert.equal(report.entries[j].originalSha256, before[j])
      assert.equal(report.entries[j].outputSha256, await digest(copy))
      if (i) assert.equal(await digest(copy), await digest(path.join(dirs[0], name)))
    }
    dirs.push(out)
  }
  assert.notEqual(dirs[0], dirs[1])
  assert.deepEqual(await Promise.all(inputs.map(digest)), before)
})

test('descriptor CLI preserves successful demo bytes on missing inputs and repeated destinations', async t => {
  const options = await caller(t)
  const out = await fs.mkdtemp(path.join(options.cwd, 'output '))
  const env = { ...options.env, OUT: out, CHECKOUT: root }
  const run = command => spawnSync('/bin/sh', ['-c', command.replaceAll(placeholder, '$CHECKOUT')], { ...options, env })
  const bad = run(descriptor.cli.replace(demo.recipe, 'public/demo/missing.json'))
  assert.equal(bad.status, 1)
  assert.equal(JSON.parse(bad.stderr).errorCode, 'RECIPE_READ_FAILED')
  assert.deepEqual(await fs.readdir(out), [])
  const mixed = run(descriptor.cli.replace(demo.files[1], 'public/demo/missing.jpg'))
  assert.equal(mixed.status, 2)
  const report = JSON.parse(mixed.stdout)
  assert.deepEqual([report.outcome, report.exported, report.failed], ['partial', 1, 1])
  assert.equal(report.entries[1].errorCode, 'INPUT_NOT_FOUND')
  const snapshot = async () => Promise.all((await fs.readdir(out)).sort().map(name => digest(path.join(out, name))))
  assert.deepEqual((await fs.readdir(out)).sort(), ['001-scene-1.jpg', 'manifest.json'])
  const bytes = await snapshot()
  const duplicate = run(descriptor.cli)
  assert.equal(duplicate.status, 1)
  assert.equal(JSON.parse(duplicate.stderr).errorCode, 'MANIFEST_EXISTS')
  assert.deepEqual(await snapshot(), bytes)
})
