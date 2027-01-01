import { localizeReport } from './locale.mjs'
import { LIMITS, basename, manifest, outputName, recipe } from './core.mjs'
import { zip } from './zip.mjs'

// Only an accepted local photo can transition a sample set to a mixed batch.
// Subsequent imports respect the user's explicit choices.
export function appendPhoto(items, photo) {
  if (!photo.synthetic && items.every(it => it.synthetic)) {
    for (const it of items) it.skip = true
  }
  items.push(photo)
}

export function signature(items, reference, preset) {
  // Identity survives navigation and distinguishes different files with identical names.
  return JSON.stringify([items.map(it => [it.id, it.skip]), reference?.id, recipe(preset)])
}

function csv(report) {
  // Quoting alone does not stop spreadsheet apps from evaluating a cell.
  const dangerous = /^[\s\p{Cc}\p{Cf}]*[=+@\t\r\n-]/u
  const quote = value => {
    const text = String(value ?? '')
    return '"' + (dangerous.test(text) ? "'" : '') + text.replace(/"/g, '""') + '"'
  }
  const rows = report.entries.map(e => [
    e.source, e.status, e.name, e.output?.width, e.output?.height,
    e.originalSha256, e.outputSha256, e.error || e.warnings?.join(';')
  ].map(quote).join(','))
  return ['source,status,output,width,height,original_sha256,output_sha256,warning', ...rows].join('\n')
}

function artifacts(entries, reference, preset, copies, locale) {
  // Translate before serializing so both manifests and the ZIP budget agree.
  const report = localizeReport(manifest(entries, reference, preset), locale)
  const json = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' })
  const sheet = new Blob([csv(report)], { type: 'text/csv' })
  const files = [...copies, { name: 'manifest.json', blob: json }, { name: 'delivery.csv', blob: sheet }]
  // STORE archive: EOCD plus local and central headers, each with a UTF-8 name.
  const bytes = files.reduce((n, f) => n + f.blob.size + 76 + new TextEncoder().encode(f.name).length * 2, 22)
  return { report, json, sheet, files, bytes, copies, archive: () => zip(files) }
}

export async function deliver(items, reference, input, {
  process, locale = 'zh-CN', stopped = () => false, progress = () => {}, limit = LIMITS.outputBytes, previousBytes = 0
}) {
  const available = limit - previousBytes
  const queue = items.map(({ file, skip, synthetic }) => ({ file, skip, synthetic }))
  const preset = recipe(input)
  const entries = [], copies = []
  let total = 0, over = false
  for (const [i, item] of queue.entries()) {
    const { file } = item
    const base = { source: basename(file.name), synthetic: !!item.synthetic }
    if (item.skip) {
      // Preserve exact duplicate reporting without decoding or encoding a skipped frame.
      try {
        const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
        base.originalSha256 = Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, '0')).join('')
      } catch {
        base.errorCode = 'HASH_FAILED'
      }
      entries.push({ ...base, status: 'skipped' })
    } else if (over || stopped()) {
      entries.push({ ...base, status: 'cancelled' })
    } else {
      await progress(i, base.source)
      try {
        const { blob, report } = await process(file, preset)
        if (total + blob.size > available) {
          over = true
          entries.push({ ...base, status: 'error', errorCode: previousBytes ? 'COMBINED_LIMIT' : 'OUTPUT_LIMIT' })
          continue
        }
        const name = outputName(file.name, i, preset.format)
        total += blob.size
        copies.push({ name, blob })
        entries.push({ ...report, ...base, name, status: 'exported' })
      } catch (err) {
        const errorCode = err?.message === 'Image encode failed' ? 'IMAGE_ENCODE_FAILED' : 'IMAGE_PROCESSING_FAILED'
        entries.push({ ...base, status: 'error', errorCode })
      }
    }
  }
  // A failed replacement exposes diagnostics only. Never trim a replacement
  // to the remaining budget and publish it as a successful smaller batch.
  if (previousBytes && (over || !copies.length)) {
    return { retained: over ? 'capacity' : 'empty', entries: localizeReport(manifest(entries, reference, preset), locale).entries }
  }
  let result = artifacts(entries, reference, preset, copies, locale)
  if (previousBytes && result.bytes > available) return { retained: 'capacity', entries: result.report.entries }
  while (result.bytes > limit && copies.length) {
    const last = entries.findLastIndex(e => e.status === 'exported')
    const { source, originalSha256, synthetic } = entries[last]
    entries[last] = { source, originalSha256, synthetic, status: 'error', errorCode: 'OUTPUT_LIMIT' }
    copies.pop()
    result = artifacts(entries, reference, preset, copies, locale)
  }
  return result
}
