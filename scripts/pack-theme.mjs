#!/usr/bin/env node
/**
 * QingZhou Theme Packager (zero-dependency Node.js CLI)
 *
 * Packs a built static frontend directory (`dist/`) and `theme.json` into a
 * versioned QingZhou theme ZIP archive and prints its SHA-256 digest.
 *
 * Usage:
 *   node scripts/pack-theme.mjs --dist ../qingzhou_heroui/dist --manifest ./theme.json --out ./official-react-1.0.0.zip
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

// CRC-32 table (IEEE 802.3 polynomial)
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
  const opts = { dist: '', manifest: '', preview: '', out: '', json: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--dist') opts.dist = argv[++i] || ''
    else if (a === '--manifest') opts.manifest = argv[++i] || ''
    else if (a === '--preview') opts.preview = argv[++i] || ''
    else if (a === '--out') opts.out = argv[++i] || ''
    else if (a === '--json') opts.json = true
    else if (a === '-h' || a === '--help') {
      console.log(`Usage: node scripts/pack-theme.mjs --dist <dir> [--manifest <theme.json>] [--preview <imgFile>] [--out <file.zip>] [--json]`)
      process.exit(0)
    } else {
      throw new Error(`Unknown argument: ${a}`)
    }
  }
  if (!opts.dist) {
    throw new Error('Missing required flag: --dist <build-dir>')
  }
  return opts
}

function normalizeRelPath(rel) {
  if (!rel || typeof rel !== 'string') throw new Error('Relative path must be a non-empty string')
  if (rel.includes('\\') || rel.startsWith('/')) throw new Error(`Path must be relative POSIX: ${rel}`)
  const clean = path.posix.normalize(rel)
  if (clean === '.' || clean === '..' || clean.startsWith('../') || clean.startsWith('/')) {
    throw new Error(`Path escapes archive root: ${rel}`)
  }
  return clean
}

function validateManifest(m) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) throw new Error('theme.json must be a JSON object')
  if (typeof m.manifestVersion !== 'number' || !Number.isInteger(m.manifestVersion) || m.manifestVersion !== 1) {
    throw new Error(`manifestVersion must be integer 1 (got ${JSON.stringify(m.manifestVersion)})`)
  }
  if (typeof m.apiContract !== 'number' || !Number.isInteger(m.apiContract) || m.apiContract !== 1) {
    throw new Error(`apiContract must be integer 1 (got ${JSON.stringify(m.apiContract)})`)
  }
  if (typeof m.id !== 'string' || !ID_RE.test(m.id) || RESERVED_IDS.has(m.id)) {
    throw new Error(`Invalid theme id: ${JSON.stringify(m.id)}`)
  }
  if (typeof m.version !== 'string' || !VERSION_RE.test(m.version) || m.version.includes('..')) {
    throw new Error(`Invalid theme version: ${JSON.stringify(m.version)}`)
  }
  if (typeof m.name !== 'string') throw new Error('name must be a string')
  const name = m.name.trim()
  if (!name || [...name].length > 64) throw new Error('name must be non-empty and <= 64 characters')

  for (const capField of ['capabilities', 'requiresCapabilities']) {
    const value = m[capField]
    if (value === undefined) continue
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error(`${capField} must be an object of capability name to integer`)
    }
    for (const [key, version] of Object.entries(value)) {
      if (!Number.isInteger(version)) throw new Error(`${capField}.${key} must be an integer`)
      if (key !== 'routing_rules') console.warn(`${capField} names an unknown capability: ${key}`)
    }
  }

  for (const optField of ['author', 'description', 'entry', 'preview', 'minQingzhou']) {
    if (m[optField] !== undefined && typeof m[optField] !== 'string') {
      throw new Error(`${optField} must be a string`)
    }
  }

  const rawEntry = (m.entry ?? '').trim() || 'index.html'
  const entry = normalizeRelPath(rawEntry)
  if (!entry.toLowerCase().endsWith('.html')) throw new Error(`entry must end with .html: "${entry}"`)

  let preview = m.preview
  if (preview) preview = normalizeRelPath(preview)

  if (!Array.isArray(m.pages)) throw new Error('pages must be an array of strings')
  const validPages = new Set(['public', 'user', 'admin'])
  const seen = new Set()
  for (const p of m.pages) {
    if (typeof p !== 'string') throw new Error('pages must contain only strings')
    const norm = p.trim().toLowerCase()
    if (!validPages.has(norm)) throw new Error(`Unknown page area in pages: "${p}"`)
    seen.add(norm)
  }
  for (const req of ['public', 'user', 'admin']) {
    if (!seen.has(req)) {
      throw new Error(`pages must include public, user, and admin (missing "${req}")`)
    }
  }

  const out = {
    ...m,
    name,
    author: (m.author || '').trim() || '未知作者',
    entry,
    pages: ['public', 'user', 'admin'],
  }
  if (preview !== undefined) out.preview = preview
  return out
}

function walkFiles(rootDir, curDir = rootDir, out = []) {
  const entries = fs.readdirSync(curDir, { withFileTypes: true })
  entries.sort((a, b) => a.name.localeCompare(b.name))
  for (const ent of entries) {
    if (ent.name === '.DS_Store' || ent.name === 'Thumbs.db' || ent.name === '.gitkeep') continue
    const full = path.join(curDir, ent.name)
    const stat = fs.lstatSync(full)
    if (stat.isSymbolicLink()) {
      throw new Error(`Symlinks are forbidden inside theme bundles: ${full}`)
    }
    if (stat.isDirectory()) {
      walkFiles(rootDir, full, out)
    } else if (stat.isFile()) {
      const rel = path.relative(rootDir, full).split(path.sep).join('/')
      out.push({ rel: normalizeRelPath(rel), data: fs.readFileSync(full) })
    }
  }
  return out
}

function toDosTimeDate(date) {
  const year = Math.max(1980, date.getFullYear())
  const dosTime =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((date.getSeconds() >> 1) & 0x1f)
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f)
  return { dosTime, dosDate }
}

function buildZipBuffer(entries) {
  const now = new Date()
  const { dosTime, dosDate } = toDosTimeDate(now)
  const localParts = []
  const centralParts = []
  let offset = 0

  for (const item of entries) {
    const nameBuf = Buffer.from(item.rel, 'utf8')
    const raw = item.data
    const crc = crc32(raw)
    const deflated = zlib.deflateRawSync(raw, { level: 9 })
    const useDeflate = deflated.length < raw.length
    const method = useDeflate ? 8 : 0
    const body = useDeflate ? deflated : raw
    const flags = 0x0800 // UTF-8 filename

    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034b50, 0)
    localHeader.writeUInt16LE(20, 4) // version needed 2.0
    localHeader.writeUInt16LE(flags, 6)
    localHeader.writeUInt16LE(method, 8)
    localHeader.writeUInt16LE(dosTime, 10)
    localHeader.writeUInt16LE(dosDate, 12)
    localHeader.writeUInt32LE(crc, 14)
    localHeader.writeUInt32LE(body.length, 18)
    localHeader.writeUInt32LE(raw.length, 22)
    localHeader.writeUInt16LE(nameBuf.length, 26)
    localHeader.writeUInt16LE(0, 28)

    localParts.push(localHeader, nameBuf, body)

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(0x02014b50, 0)
    centralHeader.writeUInt16LE((3 << 8) | 20, 4) // Unix + PKZIP 2.0
    centralHeader.writeUInt16LE(20, 6)
    centralHeader.writeUInt16LE(flags, 8)
    centralHeader.writeUInt16LE(method, 10)
    centralHeader.writeUInt16LE(dosTime, 12)
    centralHeader.writeUInt16LE(dosDate, 14)
    centralHeader.writeUInt32LE(crc, 16)
    centralHeader.writeUInt32LE(body.length, 20)
    centralHeader.writeUInt32LE(raw.length, 24)
    centralHeader.writeUInt16LE(nameBuf.length, 28)
    centralHeader.writeUInt16LE(0, 30)
    centralHeader.writeUInt16LE(0, 32)
    centralHeader.writeUInt16LE(0, 34)
    centralHeader.writeUInt16LE(0, 36)
    centralHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38) // regular file 0644
    centralHeader.writeUInt32LE(offset >>> 0, 42)

    centralParts.push(centralHeader, nameBuf)
    offset += localHeader.length + nameBuf.length + body.length
  }

  const centralDir = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralDir.length, 12)
  eocd.writeUInt32LE(offset >>> 0, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, centralDir, eocd])
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  const distDir = path.resolve(opts.dist)
  if (!fs.existsSync(distDir) || !fs.statSync(distDir).isDirectory()) {
    throw new Error(`Dist directory not found: ${distDir}`)
  }

  const manifestPath = opts.manifest ? path.resolve(opts.manifest) : path.join(distDir, 'theme.json')
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Manifest file not found: ${manifestPath}`)
  }
  const manifestRaw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  const manifest = validateManifest(manifestRaw)

  const fileMap = new Map()
  for (const f of walkFiles(distDir)) {
    if (f.rel === 'theme.json' || f.rel === '.qz-meta.json') continue
    fileMap.set(f.rel, f.data)
  }

  if (opts.preview) {
    const previewFile = path.resolve(opts.preview)
    if (!fs.existsSync(previewFile)) throw new Error(`Preview file not found: ${previewFile}`)
    const previewRel = manifest.preview ? normalizeRelPath(manifest.preview) : `preview${path.extname(previewFile)}`
    manifest.preview = previewRel
    fileMap.set(previewRel, fs.readFileSync(previewFile))
  }

  const manifestBuf = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8')
  fileMap.set('theme.json', manifestBuf)

  if (!fileMap.has(manifest.entry)) {
    throw new Error(`Entry HTML "${manifest.entry}" not found inside ${distDir}`)
  }
  if (fileMap.get(manifest.entry).length === 0) {
    throw new Error(`Entry HTML "${manifest.entry}" must not be empty`)
  }
  if (manifest.preview && !fileMap.has(manifest.preview)) {
    throw new Error(`Declared preview "${manifest.preview}" not found inside bundle`)
  }

  const entries = [...fileMap.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([rel, data]) => ({ rel, data }))

  if (entries.length > MAX_FILES) {
    throw new Error(`File count ${entries.length} exceeds limit ${MAX_FILES}`)
  }
  let totalBytes = 0
  for (const e of entries) {
    if (e.data.length > MAX_SINGLE_FILE_BYTES) {
      throw new Error(`File "${e.rel}" (${e.data.length} B) exceeds single-file limit ${MAX_SINGLE_FILE_BYTES} B`)
    }
    totalBytes += e.data.length
  }
  if (totalBytes > MAX_UNCOMPRESSED_BYTES) {
    throw new Error(`Total uncompressed size ${totalBytes} B exceeds limit ${MAX_UNCOMPRESSED_BYTES} B`)
  }

  const zipBuf = buildZipBuffer(entries)
  if (zipBuf.length > MAX_ZIP_BYTES) {
    throw new Error(`ZIP size ${zipBuf.length} B exceeds limit ${MAX_ZIP_BYTES} B`)
  }

  const outPath = path.resolve(opts.out || `${manifest.id}-${manifest.version}.zip`)
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(outPath, zipBuf)

  const sha256 = crypto.createHash('sha256').update(zipBuf).digest('hex')
  const summary = {
    out: outPath,
    id: manifest.id,
    version: manifest.version,
    name: manifest.name,
    apiContract: manifest.apiContract,
    fileCount: entries.length,
    uncompressedBytes: totalBytes,
    sizeBytes: zipBuf.length,
    sha256,
  }

  if (opts.json) {
    console.log(JSON.stringify(summary, null, 2))
  } else {
    console.log(`Packed theme ${manifest.id}@${manifest.version}`)
    console.log(`  Output:       ${outPath}`)
    console.log(`  Files:        ${entries.length}`)
    console.log(`  Uncompressed: ${(totalBytes / 1024 / 1024).toFixed(2)} MiB (${totalBytes} B)`)
    console.log(`  ZIP size:     ${(zipBuf.length / 1024 / 1024).toFixed(2)} MiB (${zipBuf.length} B)`)
    console.log(`  SHA-256:      ${sha256}`)
  }
}

try {
  main()
} catch (err) {
  console.error(`pack-theme error: ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
}
