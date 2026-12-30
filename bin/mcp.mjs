#!/usr/bin/env node
import readline from 'node:readline'
import { batch, batchFailure, BatchError } from './cli.mjs'
import { DEFAULT, RANGES, LIMITS } from '../src/core.mjs'

const recipeSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    ...Object.fromEntries(Object.entries(RANGES).map(([key, [minimum, maximum]]) =>
      [key, { type: 'number', minimum, maximum }])),
    rotate: { type: 'integer', enum: [0, 90, 180, 270] },
    format: { type: 'string', enum: ['jpeg', 'png'] }
  }
}

const limitsSchema = { type: 'object', properties: {}, additionalProperties: false }
const batchSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    files: { type: 'array', minItems: 1, maxItems: LIMITS.files, items: { type: 'string', minLength: 1 } },
    outputDirectory: { type: 'string', minLength: 1 }, recipe: recipeSchema, reference: { type: 'string' }
  },
  required: ['files', 'outputDirectory']
}

function knownArguments(args, schema) {
  return args !== null && typeof args === 'object' && !Array.isArray(args) &&
    Object.keys(args).every(key => Object.hasOwn(schema.properties, key))
}

const tools = [
  {
    name: 'get_recipe_limits',
    description: 'Traditional global photo adjustments, defaults and safe numeric ranges.',
    inputSchema: limitsSchema
  },
  {
    name: 'finish_batch',
    description: 'Write new local JPEG/PNG copies and a manifest from JPEG/PNG/WebP inputs. Check outcome, total, exported and failed. Partial batches, failures and cleanupWarning set isError. Keep successful copies. No overwrite or retry.',
    inputSchema: batchSchema
  }
]

function content(value) {
  return [{ type: 'text', text: JSON.stringify(value, null, 2) }]
}

async function finishBatch(args) {
  let report
  try {
    if (!knownArguments(args, batchSchema) || (Object.hasOwn(args, 'reference') && typeof args.reference !== 'string')) {
      throw new BatchError('INVALID_ARGUMENTS', 'Check finish_batch arguments. Put adjustments inside recipe.')
    }
    report = await batch(args.files, args.outputDirectory, args.recipe, args.reference)
  } catch (err) {
    report = batchFailure(err, args?.files)
  }
  return { isError: report.outcome !== 'complete' || !!report.cleanupWarning, structuredContent: report, content: content(report) }
}

const rl = readline.createInterface({ input: process.stdin })
for await (const line of rl) {
  let q
  try {
    q = JSON.parse(line)
    if (q.id === undefined) continue
    let result
    if (q.method === 'initialize') {
      result = {
        protocolVersion: q.params?.protocolVersion || '2024-11-05',
        capabilities: { tools: {} }, serverInfo: { name: 'photo-workbench', version: '0.1.0' }
      }
    } else if (q.method === 'tools/list') result = { tools }
    else if (q.method === 'ping') result = {}
    else if (q.method === 'tools/call' && q.params?.name === 'get_recipe_limits') {
      if (q.params.arguments !== undefined && !knownArguments(q.params.arguments, limitsSchema)) throw Error('Invalid arguments')
      result = { content: content({ defaults: DEFAULT, ranges: RANGES }) }
    } else if (q.method === 'tools/call' && q.params?.name === 'finish_batch') {
      result = await finishBatch(q.params.arguments)
    } else throw Error('Unknown request')
    console.log(JSON.stringify({ jsonrpc: '2.0', id: q.id, result }))
  } catch {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: q?.id ?? null, error: { code: -32602, message: 'Invalid request or unknown method or tool.' } }))
  }
}
