import fs from 'node:fs/promises'
import { constants } from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { LIMITS, outputName } from './core.mjs'

export class OutputChanged extends Error {}

const stats = { bigint: true }
const same = (a, b) => a.dev === b.dev && a.ino === b.ino
const unchanged = (a, b) => same(a, b) && a.size === b.size &&
  a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs

// Freeze every absence and error before mkdir, reservation, or image writes.
// Keep metadata only. Never reopen a missing input, even through a dangling link.
export async function preflight(files, format) {
  const plan = []
  for (const [i, file] of files.entries()) {
    const item = { file }
    try {
      item.name = outputName(file, i, format)
      item.source = await fs.stat(file, stats)
      if (!item.source.isFile() || item.source.size > LIMITS.fileBytes) item.errorCode = 'INPUT_UNREADABLE'
    } catch (err) {
      item.errorCode = !item.name ? 'OUTPUT_WRITE_FAILED'
        : err.code === 'ENOENT' ? 'INPUT_NOT_FOUND' : 'INPUT_UNREADABLE'
    }
    plan.push(item)
  }
  return plan
}

export async function readSource({ file, source }) {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NONBLOCK)
  try {
    if (!unchanged(source, await handle.stat(stats))) return null
    const bytes = Buffer.alloc(Number(source.size))
    let offset = 0
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset)
      if (!bytesRead) return null
      offset += bytesRead
    }
    if (!unchanged(source, await handle.stat(stats)) || !unchanged(source, await fs.stat(file, stats))) return null
    return bytes
  } finally {
    await handle.close()
  }
}

// Closing a directory is cleanup, independent of the manifest's write and sync.
export async function closeDirectory(handle, cleanup) {
  try {
    await handle.close()
  } catch {
    cleanup.cleanupWarning = {
      code: 'DIRECTORY_CLOSE_FAILED', message: 'Could not confirm directory handle cleanup. Inspect the destination.'
    }
  }
}

// Keep an open directory descriptor so the anchor cannot be recycled while in use.
// Never fall back to publishing via the caller's mutable path.
async function pin(directory, expected, cleanup) {
  const handle = await fs.open(directory, constants.O_DIRECTORY | constants.O_NOFOLLOW)
  try {
    const id = await handle.stat(stats)
    if (!same(id, expected)) throw Error('Directory changed')
    const anchor = process.platform === 'darwin' ? '/.vol/' + id.dev + '/' + id.ino
      : '/proc/self/fd/' + handle.fd
    if (!same(id, await fs.stat(anchor, stats))) throw Error('No directory anchor')
    return { handle, anchor }
  } catch (err) {
    await closeDirectory(handle, cleanup)
    throw err
  }
}

function checkDirectory(info, destination) {
  if (!info.isDirectory() || (destination && (info.uid !== BigInt(process.geteuid()) || (info.mode & 0o022n)))) {
    throw Error('Unsafe output directory')
  }
}

async function inspectSlot(anchor, item) {
  const file = path.join(anchor, item.name)
  try {
    return await fs.stat(file, stats)
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ELOOP') return
    item.errorCode ??= 'OUTPUT_WRITE_FAILED'
    // Even a failed slot can be another input. lstat can prove absence or
    // identify a hard link, but cannot establish a symlink target's identity.
    const slot = await fs.lstat(file, stats).catch(error => {
      if (error.code !== 'ENOENT') throw error
    })
    if (slot?.isSymbolicLink()) throw err
    return slot
  }
}

export async function openDestination(out, plan, cleanup = {}) {
  // Don't normalize away a link followed by "..". Allow leading relative parents.
  let seenName = false
  for (const part of out.split('/')) {
    if (!part || part === '.') continue
    if (part !== '..') seenName = true
    else if (seenName) throw Error('Ambiguous output path')
  }
  let directory = path.resolve(out)
  // macOS system temporary paths use these two root-owned aliases.
  if (process.platform === 'darwin' && /^\/(var|tmp)\//.test(directory)) {
    const root = '/' + directory.split('/')[1]
    if (await fs.realpath(root) !== '/private' + root) throw Error('Unexpected system alias')
    directory = '/private' + directory
  }
  const chain = []
  let current = path.parse(directory).root
  for (const part of directory.slice(current.length).split('/')) {
    if (!part) throw Error('Invalid output directory')
    const next = path.join(current, part)
    let info
    try {
      info = await fs.lstat(next, stats)
    } catch (err) {
      if (err.code !== 'ENOENT') throw err
      const parent = await pin(current, chain.at(-1)?.info ?? await fs.lstat(current, stats), cleanup)
      try {
        const child = path.join(parent.anchor, part)
        await fs.mkdir(child, { mode: 0o700 })
        info = await fs.lstat(child, stats)
      } finally {
        await closeDirectory(parent.handle, cleanup)
      }
    }
    checkDirectory(info, next === directory)
    chain.push({ next, info })
    current = next
  }
  const id = chain.at(-1).info
  const { handle, anchor } = await pin(directory, id, cleanup)
  const check = async () => {
    for (const { next, info } of chain) {
      const now = await fs.lstat(next, stats)
      checkDirectory(now, next === directory)
      if (!same(info, now)) throw Error('Output directory changed')
    }
    if (!same(id, await fs.stat(anchor, stats))) throw Error('Output anchor changed')
  }
  try {
    await check()
    // Existing output slots may also be inputs through alternate paths or hard links.
    for (const slot of plan) {
      if (!slot.name) continue
      const target = await inspectSlot(anchor, slot)
      if (target) for (const item of plan) {
        if (!item.errorCode && same(item.source, target)) item.errorCode = 'INPUT_OUTPUT_ALIAS'
      }
    }
    await check()
    return { handle, anchor, check }
  } catch (err) {
    await closeDirectory(handle, cleanup)
    throw err
  }
}

export async function verifyFile(file, id, size) {
  const now = await fs.lstat(file, stats).catch(() => null)
  if (!now?.isFile() || !same(now, id) || now.size !== BigInt(size) || now.nlink !== 1n) {
    throw new OutputChanged()
  }
}

// Only discard a provably incomplete reservation while its handle is still open.
// Leave uncertain or replaced files alone, including full-length writes on sync failure.
export async function discardPartialManifest(file, id, length) {
  const now = await fs.lstat(file, stats)
  if (same(id, now) && now.isFile() && now.nlink === 1n && now.size < length) await fs.unlink(file)
}

// Stage under an unpredictable private name. link publishes complete bytes only,
// and cannot replace even a dangling symlink at the requested name.
export async function publishCopy(dir, name, bytes, check) {
  const stage = path.join(dir.anchor, '.pw-' + randomUUID())
  const file = path.join(dir.anchor, name)
  let id, linked = false
  try {
    const handle = await fs.open(stage, 'wx', 0o600)
    try {
      id = await handle.stat(stats)
      await handle.writeFile(bytes)
      await handle.sync()
    } finally {
      await handle.close()
    }
    await check()
    await verifyFile(stage, id, bytes.length)
    await fs.link(stage, file)
    linked = true
  } finally {
    try {
      if (id && same(id, await fs.lstat(stage, stats))) await fs.unlink(stage)
      else if (linked) throw new OutputChanged()
    } catch (err) {
      // Once published, an unconfirmed cleanup cannot be reported as a missing copy.
      if (linked) throw new OutputChanged()
      throw err
    }
  }
  await check()
  await verifyFile(file, id, bytes.length)
  return { file, id, size: bytes.length }
}
