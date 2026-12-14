#!/usr/bin/env node
/**
 * QingZhou Theme Package Verifier (zero-dependency Node.js CLI)
 *
 * Inspects a theme ZIP archive against the same security, size, manifest, and
 * asset-path rules enforced by the Go backend (`internal/themes`).
 *
 * Usage:
 *   node scripts/verify-theme.mjs ./official-react-1.0.0.zip [--strict] [--json]
 */

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import zlib from 'node:zlib'

const MAX_ZIP_BYTES = 32 * 1024 * 1024
const MAX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024
const MAX_SINGLE_FILE_BYTES = 20 * 1024 * 1024
const MAX_FILES = 512

const ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/
const VERSION_RE = /^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$/
const RESERVED_IDS = new Set(['builtin', 'builtin-vue', 'default', 'vue', 'recovery'])

// CRC-32 table (IEEE 802.3 polynomial) matching ZIP standard and Go archive/zip.
const CRC_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
  let c = i
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
  }
  CRC_TABLE[i] = c >>> 0
}

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function parseArgs(argv) {
  const opts = { file: '', strict: false, json: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--strict') opts.strict = true
    else if (a === '--json') opts.json = true
    else if (a === '-h' || a === '--help') {
      console.log('Usage: node scripts/verify-theme.mjs <theme.zip> [--strict] [--json]')
      process.exit(0)
    } else if (!opts.file) {
      opts.file = a
    } else {
      throw new Error(`Unknown argument: ${a}`)
    }
  }
  if (!opts.file) throw new Error('Missing path to theme .zip file')
  return opts
}

function readArchive(zipPath) {
  const fd = fs.openSync(zipPath, 'r')
  try {
    const stat = fs.fstatSync(fd)
    if (!stat.isFile()) throw new Error('Expected a regular ZIP file')
    if (stat.size > MAX_ZIP_BYTES) throw new Error(`ZIP size ${stat.size} B exceeds 32 MiB limit`)
    const buf = Buffer.alloc(stat.size)
    for (let offset = 0; offset < buf.length;) {
      const n = fs.readSync(fd, buf, offset, buf.length - offset, null)
      if (!n) throw new Error('ZIP file changed while reading')
      offset += n
    }
    if (fs.fstatSync(fd).size !== buf.length) throw new Error('ZIP file changed while reading')
    return buf
  } finally {
    fs.closeSync(fd)
  }
}

function findEOCD(buf) {
  const minOffset = Math.max(0, buf.length - 65557)
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      const commentLen = buf.readUInt16LE(i + 20)
      if (i + 22 + commentLen === buf.length) return i
    }
  }
  throw new Error('Invalid ZIP archive: End of Central Directory record not found')
}

function readZipEntries(buf) {
  const eocdOffset = findEOCD(buf)
  const totalEntries = buf.readUInt16LE(eocdOffset + 10)
  const cdSize = buf.readUInt32LE(eocdOffset + 12)
  const cdOffset = buf.readUInt32LE(eocdOffset + 16)
  if (cdOffset + cdSize > buf.length) {
    throw new Error('Corrupted ZIP: central directory extends beyond EOF')
  }

  const entries = []
  let ptr = cdOffset
  for (let i = 0; i < totalEntries; i++) {
    if (ptr + 46 > buf.length || buf.readUInt32LE(ptr) !== 0x02014b50) {
      throw new Error(`Corrupted ZIP central directory entry at index ${i}`)
    }
    const versionMadeBy = buf.readUInt16LE(ptr + 4)
    const method = buf.readUInt16LE(ptr + 10)
    const crc = buf.readUInt32LE(ptr + 16)
    const compSize = buf.readUInt32LE(ptr + 20)
    const uncompSize = buf.readUInt32LE(ptr + 24)
    const nameLen = buf.readUInt16LE(ptr + 28)
    const extraLen = buf.readUInt16LE(ptr + 30)
    const commentLen = buf.readUInt16LE(ptr + 32)
    const externalAttr = buf.readUInt32LE(ptr + 38)
    const localHeaderOffset = buf.readUInt32LE(ptr + 42)
    const rawName = buf.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf8')

    const unixMode = (externalAttr >>> 16) & 0xffff
    const isUnix = (versionMadeBy >>> 8) === 3
    const isSymlink = isUnix && (unixMode & 0o170000) === 0o120000
    const isDir = rawName.endsWith('/') || (isUnix && (unixMode & 0o170000) === 0o040000)

    entries.push({
      rawName,
      method,
      crc,
      compSize,
      uncompSize,
      isSymlink,
      isDir,
      localHeaderOffset,
    })

    ptr += 46 + nameLen + extraLen + commentLen
  }
  return entries
}

function inflateEntry(buf, entry) {
  const lh = entry.localHeaderOffset
  if (lh + 30 > buf.length || buf.readUInt32LE(lh) !== 0x04034b50) {
    throw new Error(`Invalid local header for "${entry.rawName}"`)
  }
  const nameLen = buf.readUInt16LE(lh + 26)
  const extraLen = buf.readUInt16LE(lh + 28)
  const dataStart = lh + 30 + nameLen + extraLen
  const dataEnd = dataStart + entry.compSize
  if (dataEnd > buf.length) {
    throw new Error(`Truncated payload for "${entry.rawName}"`)
  }
  const payload = buf.subarray(dataStart, dataEnd)
  // The directory's per-file and total sizes were checked before extraction.
  // Enforce the declared size on the actual bytes too, including stored entries.
  let output = payload
  if (entry.method === 8) {
    output = zlib.inflateRawSync(payload, { maxOutputLength: Math.max(1, entry.uncompSize) })
  } else if (entry.method !== 0) {
    throw new Error(`Unsupported ZIP compression method ${entry.method} for "${entry.rawName}"`)
  }
  if (output.length !== entry.uncompSize) throw new Error(`Uncompressed size mismatch for "${entry.rawName}"`)
  const actualCRC = crc32(output)
  if (actualCRC !== entry.crc) {
    throw new Error(
      `CRC-32 checksum mismatch for "${entry.rawName}" (expected ${entry.crc.toString(16).padStart(8, '0')}, got ${actualCRC.toString(16).padStart(8, '0')})`
    )
  }
  return output
}

function normalizeRelPath(rel) {
  if (!rel || rel.includes('\\') || rel.startsWith('/')) {
    throw new Error(`Unsafe archive path: "${rel}"`)
  }
  const clean = path.posix.normalize(rel)
  if (clean === '.' || clean === '..' || clean.startsWith('../') || clean.startsWith('/')) {
    throw new Error(`ZipSlip path traversal detected: "${rel}"`)
  }
  return clean
}

function detectSingleRootPrefix(entries) {
  let root = ''
  for (const e of entries) {
    const clean = e.rawName.replace(/^\/+/, '')
    if (!clean || clean.startsWith('__MACOSX/')) continue
    if (clean === 'theme.json') return ''
    const slash = clean.indexOf('/')
    if (slash < 0) return ''
    const first = clean.slice(0, slash + 1)
    if (!root) root = first
    else if (root !== first) return ''
  }
  return root
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  const zipPath = path.resolve(opts.file)
  const buf = readArchive(zipPath)
  const errors = []
  const warnings = []

  const sha256 = crypto.createHash('sha256').update(buf).digest('hex')

  const rawEntries = readZipEntries(buf)
  const stripPrefix = detectSingleRootPrefix(rawEntries)
  const files = new Map()
  let totalUncompressed = 0

  for (const e of rawEntries) {
    if (e.rawName.startsWith('__MACOSX/')) continue
    if (e.isSymlink) {
      errors.push(`Symlink forbidden: "${e.rawName}"`)
      continue
    }
    let rel = e.rawName
    if (stripPrefix) {
      if (!rel.startsWith(stripPrefix)) continue
      rel = rel.slice(stripPrefix.length)
    }
    if (!rel || e.isDir) continue
    let clean
    try {
      clean = normalizeRelPath(rel)
    } catch (err) {
      errors.push(err.message)
      continue
    }
    if (clean === '.qz-meta.json') {
      errors.push('Reserved metadata file ".qz-meta.json" must not exist in ZIP')
      continue
    }
    if (files.has(clean)) {
      errors.push(`Duplicate path in archive: "${clean}"`)
      continue
    }
    if (e.uncompSize > MAX_SINGLE_FILE_BYTES) {
      throw new Error(`File "${clean}" (${e.uncompSize} B) exceeds 20 MiB single-file limit`)
    }
    totalUncompressed += e.uncompSize
    if (totalUncompressed > MAX_UNCOMPRESSED_BYTES) {
      throw new Error(`Total uncompressed size ${totalUncompressed} B exceeds 50 MiB limit`)
    }
    files.set(clean, e)
  }

  if (files.size === 0) errors.push('Archive contains no files')
  if (files.size > MAX_FILES) errors.push(`File count ${files.size} exceeds 512 limit`)

  // Verify payload decompression, exact length, and CRC-32 for every bundled file
  // so corrupted assets cannot pass verification and later fail Go archive/zip extraction.
  const verifiedBodies = new Map()
  for (const [clean, entry] of files.entries()) {
    try {
      const data = inflateEntry(buf, entry)
      if (clean === 'theme.json' || clean.toLowerCase().endsWith('.html')) {
        verifiedBodies.set(clean, data)
      }
    } catch (err) {
      errors.push(`Corrupted entry "${clean}": ${err.message}`)
    }
  }

  let manifest = null
  const manifestBody = verifiedBodies.get('theme.json')
  if (!files.has('theme.json')) {
    errors.push('Missing required root manifest "theme.json"')
  } else if (manifestBody) {
    try {
      const parsed = JSON.parse(manifestBody.toString('utf8'))
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        errors.push('theme.json must be a JSON object')
      } else {
        manifest = parsed
      }
    } catch (err) {
      errors.push(`Failed to parse theme.json: ${err.message}`)
    }
  }

  if (manifest) {
    if (typeof manifest.manifestVersion !== 'number' || !Number.isInteger(manifest.manifestVersion) || manifest.manifestVersion !== 1) {
      errors.push(`manifestVersion must be integer 1 (got ${JSON.stringify(manifest.manifestVersion)})`)
    }
    if (typeof manifest.apiContract !== 'number' || !Number.isInteger(manifest.apiContract) || manifest.apiContract !== 1) {
      errors.push(`apiContract must be integer 1 (got ${JSON.stringify(manifest.apiContract)})`)
    }
    if (typeof manifest.id !== 'string' || !ID_RE.test(manifest.id) || RESERVED_IDS.has(manifest.id)) {
      errors.push(`Invalid theme id ${JSON.stringify(manifest.id)}`)
    }
    if (typeof manifest.version !== 'string' || !VERSION_RE.test(manifest.version) || manifest.version.includes('..')) {
      errors.push(`Invalid theme version ${JSON.stringify(manifest.version)}`)
    }
    if (typeof manifest.name !== 'string') {
      errors.push('name must be a string')
    } else {
      const name = manifest.name.trim()
      if (!name || [...name].length > 64) errors.push('name must be non-empty and <= 64 characters')
    }

    for (const capField of ['capabilities', 'requiresCapabilities']) {
      const value = manifest[capField]
      if (value === undefined) continue
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        errors.push(`${capField} must be an object of capability name to integer`)
        continue
      }
      for (const [key, version] of Object.entries(value)) {
        if (!Number.isInteger(version)) errors.push(`${capField}.${key} must be an integer`)
        if (key !== 'routing_rules') warnings.push(`${capField} names an unknown capability: ${key}`)
      }
    }

    for (const optField of ['author', 'description', 'entry', 'preview', 'minQingzhou']) {
      if (manifest[optField] !== undefined && typeof manifest[optField] !== 'string') {
        errors.push(`${optField} must be a string`)
      }
    }

    if (!Array.isArray(manifest.pages)) {
      errors.push('pages must be an array of strings')
    } else {
      const validPages = new Set(['public', 'user', 'admin'])
      const seen = new Set()
      for (const p of manifest.pages) {
        if (typeof p !== 'string') {
          errors.push('pages must contain only strings')
          continue
        }
        const norm = p.trim().toLowerCase()
        if (!validPages.has(norm)) {
          errors.push(`Unknown page area "${p}" in pages`)
          continue
        }
        seen.add(norm)
      }
      for (const req of ['public', 'user', 'admin']) {
        if (!seen.has(req)) errors.push(`pages missing required area "${req}"`)
      }
    }

    if (manifest.entry === undefined || typeof manifest.entry === 'string') {
      const rawEntry = (manifest.entry ?? '').trim() || 'index.html'
      let entryPath = ''
      try {
        entryPath = normalizeRelPath(rawEntry)
      } catch (err) {
        errors.push(`Invalid entry path: ${err.message}`)
      }
      if (entryPath) {
        if (!entryPath.toLowerCase().endsWith('.html')) {
          errors.push(`entry must be an .html file (got "${entryPath}")`)
        } else if (!files.has(entryPath)) {
          errors.push(`Declared entry "${entryPath}" not found in archive`)
        } else if (verifiedBodies.has(entryPath)) {
          const entryBuf = verifiedBodies.get(entryPath)
          if (entryBuf.length === 0) {
            errors.push(`Declared entry "${entryPath}" must not be empty`)
          } else {
            const html = entryBuf.toString('utf8')
            if (/(?:src|href)=["']\/assets\//.test(html)) {
              const msg = `${entryPath} contains root-absolute "/assets/" references; set Vite base: './' for clean versioned isolation`
              if (opts.strict) errors.push(msg)
              else warnings.push(msg)
            }
            const refRegex = /(?:src|href)=["'](?:\.\/)?(assets\/[^"'?#]+)["']/g
            let m
            while ((m = refRegex.exec(html)) !== null) {
              const refPath = normalizeRelPath(m[1])
              if (!files.has(refPath)) {
                errors.push(`Referenced asset "${refPath}" in ${entryPath} not found in archive`)
              }
            }
          }
        }
      }
    }

    if (typeof manifest.preview === 'string' && manifest.preview !== '') {
      let prevPath = ''
      try {
        prevPath = normalizeRelPath(manifest.preview)
      } catch (err) {
        errors.push(`Invalid preview path: ${err.message}`)
      }
      if (prevPath && !files.has(prevPath)) {
        errors.push(`Declared preview "${prevPath}" not found in archive`)
      }
    }
  }

  const ok = errors.length === 0
  const result = {
    ok,
    file: zipPath,
    sha256,
    sizeBytes: buf.length,
    uncompressedBytes: totalUncompressed,
    fileCount: files.size,
    stripPrefix: stripPrefix || null,
    manifest: manifest ? {
      id: manifest.id,
      version: manifest.version,
      name: manifest.name,
      author: manifest.author,
      apiContract: manifest.apiContract,
      entry: manifest.entry || 'index.html',
      pages: manifest.pages,
    } : null,
    warnings,
    errors,
  }

  if (opts.json) {
    console.log(JSON.stringify(result, null, 2))
  } else {
    console.log(ok ? 'PASS: theme archive is valid' : 'FAIL: theme archive validation failed')
    console.log(`  File:         ${zipPath}`)
    if (manifest) console.log(`  Theme:        ${manifest.id}@${manifest.version} (${manifest.name})`)
    console.log(`  Files:        ${files.size}`)
    console.log(`  ZIP size:     ${(buf.length / 1024 / 1024).toFixed(2)} MiB (${buf.length} B)`)
    console.log(`  Uncompressed: ${(totalUncompressed / 1024 / 1024).toFixed(2)} MiB (${totalUncompressed} B)`)
    console.log(`  SHA-256:      ${sha256}`)
    for (const w of warnings) console.log(`  WARN:  ${w}`)
    for (const e of errors) console.error(`  ERROR: ${e}`)
  }

  process.exit(ok ? 0 : 1)
}

try {
  main()
} catch (err) {
  const message = err instanceof Error ? err.message : String(err)
  if (process.argv.slice(2).includes('--json')) {
    console.log(JSON.stringify({ ok: false, errors: [message] }, null, 2))
  } else {
    console.error(`verify-theme error: ${message}`)
  }
  process.exit(1)
}
