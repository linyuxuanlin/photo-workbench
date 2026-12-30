#!/usr/bin/env node
import fs from 'node:fs/promises'
import path from 'node:path'
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { recipe, recipeDocument, manifest, LIMITS } from '../src/core.mjs'
import { processBytes } from '../src/node.mjs'
import {
  preflight, readSource, openDestination, closeDirectory, publishCopy, verifyFile, discardPartialManifest, OutputChanged
} from '../src/batch-files.mjs'

export class BatchError extends Error {
  constructor(code, message, report) {
    super(message)
    this.code = code
    this.report = report
  }
}

// Only fixed BatchError messages can cross the CLI/stdio boundary.
export function batchFailure(err, files) {
  const total = Array.isArray(files) ? files.length : 0
  const safe = err instanceof BatchError ? err : new BatchError('BATCH_FAILED', 'Could not finish batch.')
  return {
    ...(safe.report ?? { total, exported: 0, failed: total, entries: [] }),
    ...(safe.cleanupWarning && { cleanupWarning: safe.cleanupWarning }),
    ...(['OUTPUT_CHANGED', 'MANIFEST_WRITE_FAILED'].includes(safe.code) ? { manifestState: 'uncertain' } : {}),
    outcome: 'failed', errorCode: safe.code, error: safe.message
  }
}

async function exportFile(item, preset, dir, check, copies) {
  const { file, name, errorCode } = item
  const failed = code => ({ source: file, status: 'error', errorCode: code })
  if (errorCode) return failed(errorCode)
  let original, image
  try {
    original = await readSource(item)
    if (!original) return failed('INPUT_CHANGED')
  } catch (err) {
    return failed(err.code === 'ENOENT' ? 'INPUT_CHANGED' : 'INPUT_UNREADABLE')
  }
  try {
    image = await processBytes(file, preset, original)
  } catch {
    return failed('IMAGE_PROCESSING_FAILED')
  }
  await check()
  try {
    copies.push(await publishCopy(dir, name, image.buffer, check))
  } catch (err) {
    if (err instanceof OutputChanged) throw err
    return failed(err.code === 'EEXIST' ? 'OUTPUT_EXISTS' : 'OUTPUT_WRITE_FAILED')
  }
  return { ...image.report, name, status: 'exported' }
}

async function runBatch(plan, dir, preset, reference) {
  const file = path.join(dir.anchor, 'manifest.json')
  let handle
  try {
    handle = await fs.open(file, 'wx', 0o600)
  } catch (err) {
    if (err.code === 'EEXIST') {
      throw new BatchError('MANIFEST_EXISTS', 'Manifest already exists. Choose a new output directory.')
    }
    throw new BatchError('OUTPUT_UNAVAILABLE', 'Could not reserve the manifest.')
  }

  const entries = [], copies = []
  let report, id, size = 0
  async function check() {
    try {
      await dir.check()
      await verifyFile(file, id, size)
    } catch {
      throw new OutputChanged()
    }
  }
  try {
    try {
      id = await handle.stat({ bigint: true })
      await check()
      for (const item of plan) entries.push(await exportFile(item, preset, dir, check, copies))
      report = manifest(entries, reference, preset)
      const data = Buffer.from(JSON.stringify(report, null, 2))
      for (const copy of copies) await verifyFile(copy.file, copy.id, copy.size)
      await check()
      try {
        await handle.writeFile(data)
        size = data.length
        if ((await handle.stat({ bigint: true })).size !== BigInt(size)) throw Error('Short write')
        await handle.sync()
      } catch (err) {
        await discardPartialManifest(file, id, data.length).catch(() => {})
        throw err
      }
    } finally {
      await handle.close()
    }
    for (const copy of copies) await verifyFile(copy.file, copy.id, copy.size)
    await check()
    return report
  } catch (err) {
    if (err instanceof OutputChanged) {
      throw new BatchError('OUTPUT_CHANGED', 'Output or manifest changed. Inspect the directory and any copies.', report)
    }
    throw new BatchError('MANIFEST_WRITE_FAILED', 'Could not confirm the manifest. Inspect it and any copies.', report)
  }
}

export async function batch(files, out, params = {}, reference = null) {
  if (!Array.isArray(files) || !files.length || files.length > LIMITS.files ||
      files.some(file => typeof file !== 'string' || !file)) {
    throw new BatchError('INVALID_INPUTS', 'Provide 1 to 60 input filenames.')
  }
  if (typeof out !== 'string' || !out) throw new BatchError('INVALID_OUTPUT', 'Provide an output directory.')
  let preset
  try {
    if (reference !== null && typeof reference !== 'string') throw Error('Invalid reference')
    preset = recipe(params)
  } catch {
    throw new BatchError('INVALID_RECIPE', 'Check recipe values against the supported ranges and formats.')
  }

  const plan = await preflight(files, preset.format)
  const cleanup = {}
  let dir, report
  try {
    dir = await openDestination(out, plan, cleanup)
    try {
      report = await runBatch(plan, dir, preset, reference)
    } finally {
      await closeDirectory(dir.handle, cleanup)
    }
    return { ...report, ...cleanup }
  } catch (err) {
    const failure = !dir ? new BatchError('OUTPUT_UNAVAILABLE', 'Choose a stable, private local output directory without links.')
      : err instanceof BatchError ? err : new BatchError('BATCH_FAILED', 'Could not finish batch.')
    throw Object.assign(failure, cleanup)
  }
}

async function readRecipe(file) {
  let value
  try {
    value = JSON.parse(await fs.readFile(file, 'utf8'))
  } catch {
    throw new BatchError('RECIPE_READ_FAILED', 'Could not read recipe JSON.')
  }
  try {
    return recipeDocument(value)
  } catch {
    throw new BatchError('INVALID_RECIPE', 'Check recipe keys, values and format.')
  }
}

function isMain() {
  if (import.meta.main !== undefined) return import.meta.main
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isMain()) {
  const [, , cmd, out, recipeFile, ...files] = process.argv
  try {
    if (cmd !== 'batch' || !out || !recipeFile || !files.length) {
      throw new BatchError('USAGE', 'Usage: node bin/cli.mjs batch OUTPUT_DIR RECIPE.json image1.jpg image2.png ...')
    }
    const input = await readRecipe(recipeFile)
    const report = await batch(files, out, input.recipe, input.reference)
    console.log(JSON.stringify(report, null, 2))
    if (report.outcome !== 'complete' || report.cleanupWarning) process.exitCode = 2
  } catch (err) {
    console.error(JSON.stringify(batchFailure(err, files)))
    process.exitCode = 1
  }
}
