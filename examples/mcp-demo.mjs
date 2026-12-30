// Minimal local stdio client for the two CC0 scenes. No client settings are written.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { createInterface } from 'node:readline'

const root = join(import.meta.dirname, '..')
const demo = join(root, 'public/demo')
const outputDirectory = process.argv[2]
assert.ok(outputDirectory && isAbsolute(outputDirectory), 'Pass a fresh absolute output directory')
const { mcp } = JSON.parse(await readFile(join(root, 'public/ai-tool.json'), 'utf8'))
const args = mcp.args.map(arg => arg.replace('/absolute/path/to/photo-workbench', () => root))
assert.equal(mcp.command, 'node')
assert.deepEqual(args, [join(root, 'bin/mcp.mjs')])
const server = spawn(mcp.command, args, { stdio: ['pipe', 'pipe', 'inherit'] })
const lines = createInterface({ input: server.stdout })[Symbol.asyncIterator]()
const send = message => server.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
async function request(id, method, params = {}) {
  send({ id, method, params })
  const reply = JSON.parse((await lines.next()).value)
  assert.equal(reply.id, id)
  assert.equal(reply.error, undefined)
  return reply.result
}

try {
  const { serverInfo } = await request(1, 'initialize', {
    protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'demo', version: '1' }
  })
  assert.equal(serverInfo.name, 'photo-workbench')
  send({ method: 'notifications/initialized' })
  const { tools } = await request(2, 'tools/list')
  const names = tools.map(tool => tool.name)
  assert.deepEqual(names.sort(), ['finish_batch', 'get_recipe_limits'])
  console.log(serverInfo, names)

  const limits = await request(3, 'tools/call', { name: 'get_recipe_limits', arguments: {} })
  assert.ok(!limits.isError)
  const { defaults, ranges } = JSON.parse(limits.content[0].text)
  console.log('get_recipe_limits', { defaults, ranges })
  const recipe = JSON.parse(await readFile(join(demo, 'recipe.json'), 'utf8'))
  for (const [key, [min, max]] of Object.entries(ranges)) {
    assert.ok(recipe[key] >= min && recipe[key] <= max, key)
  }
  const files = ['scene-1.jpg', 'scene-2.jpg'].map(name => join(demo, name))
  const result = await request(4, 'tools/call', {
    name: 'finish_batch', arguments: { files, outputDirectory, recipe }
  })
  const report = result.structuredContent
  console.log('finish_batch isError=%s', result.isError)
  console.log(JSON.stringify(report, null, 2))
  assert.deepEqual(JSON.parse(result.content[0].text), report)
  if (result.isError !== false || report.outcome !== 'complete' || report.cleanupWarning) process.exitCode = 1
} finally {
  server.stdin.end()
}
