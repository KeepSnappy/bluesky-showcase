import {createHash} from 'node:crypto'
import {existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {parseArgs} from 'node:util'
import {VM_ORIGIN, requestFromKey} from './record.js'
import {ORIGIN_PLACEHOLDER, hasTextBody, headerSubset, isSessionError, SESSION_ROUTES} from './server.js'

const VM_HOST = new URL(VM_ORIGIN).host
const PUBLIC_KEY = /("publicKeyMultibase"\s*:\s*)("(?:[^"\\]|\\.)*")/g
const TOKEN_FIELD = /("(accessJwt|refreshJwt)"\s*:\s*)"(?:[^"\\]|\\.)*"/g
const JWT = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g
const BANNED = [
  ['fixture password', 'showcase-local-fixture-2025'],
  ['VM host', VM_HOST],
  ['PEM marker', '-----BEGIN'],
  ['password field', '"password"'],
  ['private key field', 'privateKey'],
  ['bearer marker', 'Bearer '],
]
const EXTENSIONS = new Map([
  ['application/json', 'json'],
  ['image/jpeg', 'jpeg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
])
const b64u = value => Buffer.from(value).toString('base64url')
const STUB_SIGNATURE = b64u('showcase-replay-not-signed')

function syntheticToken(did, refresh) {
  const typ = refresh ? 'refresh+jwt' : 'at+jwt'
  const scope = refresh ? 'com.atproto.refresh' : 'com.atproto.access'
  const payload = {scope, sub: did, aud: 'did:web:showcase-replay.invalid'}
  if (refresh) payload.jti = 'showcase-replay-refresh'
  payload.iat = 1735689600
  payload.exp = 4102444800
  return `${b64u(JSON.stringify({alg: 'HS256', typ}))}.${b64u(JSON.stringify(payload))}.${STUB_SIGNATURE}`
}

function isSynthetic(token) {
  const [, encoded, signature] = token.split('.')
  if (signature !== STUB_SIGNATURE) return false
  try {
    const {scope, sub} = JSON.parse(Buffer.from(encoded, 'base64url'))
    return typeof sub === 'string' && /^did:[a-z0-9]+:[A-Za-z0-9._:%-]+$/.test(sub) &&
      token === syntheticToken(sub, scope === 'com.atproto.refresh')
  } catch {
    return false
  }
}

export function scanBytes(bytes, label) {
  const text = bytes.toString('utf8')
  for (const [description, needle] of BANNED) {
    if (text.includes(needle)) throw new Error(`${label}: found ${description}`)
  }
  for (const [token] of text.matchAll(JWT)) {
    if (!isSynthetic(token)) throw new Error(`${label}: found non-synthetic JWT`)
  }
}

export function scanDirectory(dir) {
  let scanned = 0
  for (const entry of readdirSync(dir, {withFileTypes: true})) {
    const file = join(dir, entry.name)
    if (entry.isDirectory()) scanned += scanDirectory(file)
    else if (entry.isFile()) {
      scanBytes(readFileSync(file), file)
      scanned++
    } else throw new Error(`${file}: expected a regular file or directory`)
  }
  return scanned
}

function loadPass(dir, number) {
  const lines = readFileSync(join(dir, 'capture.jsonl'), 'utf8').trimEnd().split('\n')
  return lines.map((line, i) => {
    let capture
    try {
      capture = JSON.parse(line)
      const seq = i + 1
      const {method, key, status, latencyMs, raw, sent} = capture
      const request = requestFromKey(key)
      if (capture.seq !== seq || raw !== `raw/${seq}.bin` || sent !== `sent/${seq}.bin` ||
          (method !== request.method && !(method === 'HEAD' && request.method === 'GET')) ||
          !Number.isInteger(status) || status < 200 || status > 599 ||
          !Number.isFinite(latencyMs) || latencyMs < 0 ||
          !capture.headers || typeof capture.headers !== 'object') throw new Error()
      return {...capture, pass: number, dir, request}
    } catch {
      throw new Error(`Invalid capture line ${i + 1} in pass ${number}`)
    }
  })
}

export function readCaptures(dirs) {
  if (dirs.length !== 2) throw new Error('Exactly two --pass directories are required')
  if (resolve(dirs[0]) === resolve(dirs[1])) throw new Error('Use two distinct capture passes')
  return dirs.flatMap((dir, i) => loadPass(dir, i + 1))
}

export function captureBody(capture, kind) {
  return readFileSync(join(capture.dir, capture[kind]))
}

export function firstPublicKey(captures) {
  for (const capture of captures) {
    if (capture.pass !== 1 || !hasTextBody(capture.headers)) continue
    const text = captureBody(capture, 'raw').toString('utf8')
    const match = PUBLIC_KEY.exec(text)
    PUBLIC_KEY.lastIndex = 0
    if (match) return JSON.stringify(JSON.parse(match[2]))
  }
}

function scrubSession(text, capture) {
  if (!SESSION_ROUTES.has(capture.request.pathname) || !text.match(TOKEN_FIELD)) return text
  let did
  try {
    did = JSON.parse(text).did
  } catch {
    throw new Error(`Invalid session JSON for ${capture.key}`)
  }
  if (typeof did !== 'string' || !did.startsWith('did:')) {
    throw new Error(`Missing DID for ${capture.key}`)
  }
  return text.replace(TOKEN_FIELD, (_, field, name) =>
    field + JSON.stringify(syntheticToken(did, name === 'refreshJwt')))
}

export function scrubCapturedBody(bytes, capture, publicKey, fixture = false) {
  if (!hasTextBody(capture.headers)) return bytes
  if (!fixture && !SESSION_ROUTES.has(capture.request.pathname)) return bytes

  let text = scrubSession(bytes.toString('utf8'), capture)
  if (publicKey) text = text.replace(PUBLIC_KEY, (_, field) => field + publicKey)
  if (fixture) {
    text = text.replaceAll(VM_ORIGIN, ORIGIN_PLACEHOLDER).replaceAll(VM_HOST, 'showcase-replay.invalid')
  }
  return Buffer.from(text)
}

function medianLatency(times) {
  times.sort((a, b) => a - b)
  const middle = Math.floor(times.length / 2)
  const median = times.length % 2 ? times[middle] : (times[middle - 1] + times[middle]) / 2
  return Math.round(median / 5) * 5
}

function captureErrors(captures) {
  const flagged = []
  let fatal = false
  for (const capture of captures) {
    const {status, key, pass, seq, request} = capture
    if (status >= 200 && status < 300) continue
    const skip = isSessionError(request.pathname, status)
    const raw = captureBody(capture, 'raw')
    if (status === 404 && raw.length === 0 && !skip) continue
    const invalidToken = (status === 400 || status === 401) &&
      /"error"\s*:\s*"(?:InvalidToken|ExpiredToken)"/.test(raw.toString('utf8'))
    const rejected = status >= 500 || invalidToken || (skip && (status === 400 || status === 401))
    fatal ||= rejected
    flagged.push(`- HTTP ${status}, pass ${pass} capture ${seq}: ${JSON.stringify(key)}` +
      (rejected ? ' (build blocked)' : skip ? ' (session fixture omitted)' : ''))
  }
  return {flagged, fatal}
}

function writeReport(report, totals, flagged, onePass = [], headOnly = []) {
  writeFileSync(report, [
    '# Showcase replay fixture build', '', totals, '', '## Flagged HTTP responses', '',
    ...(flagged.length ? flagged : ['None.']), '', '## Keys seen in one pass', '',
    ...(onePass.length ? onePass : ['None.']), '', '## HEAD-only keys omitted', '',
    ...(headOnly.length ? headOnly : ['None.']), '',
  ].join('\n'))
}

function build(dirs, out, report) {
  if (existsSync(out)) throw new Error(`Fixture output already exists: ${out}`)
  const captures = readCaptures(dirs)
  const {flagged, fatal} = captureErrors(captures)
  if (fatal) {
    writeReport(report, 'Fixture build blocked by upstream errors.', flagged)
    throw new Error(`Fixture build blocked by upstream errors. See ${report}`)
  }
  const publicKey = firstPublicKey(captures)
  const groups = new Map()
  for (const capture of captures) {
    const {key, pass, method, status, latencyMs} = capture
    if (isSessionError(capture.request.pathname, status)) continue
    const headers = headerSubset(capture.headers)
    const bytes = scrubCapturedBody(captureBody(capture, 'raw'), capture, publicKey, true)
    scanBytes(bytes, `Pass ${pass} capture ${capture.seq}`)
    if (!groups.has(key)) groups.set(key, {status, headers, bytes: null, times: [], passes: new Set()})
    const group = groups.get(key)
    // A HEAD capture corroborates status and headers. Its empty body cannot replace GET bytes.
    if (group.status !== status || JSON.stringify(group.headers) !== JSON.stringify(headers) ||
        (method !== 'HEAD' && group.bytes && !group.bytes.equals(bytes))) {
      throw new Error(`Recorded answers differ for ${key}`)
    }
    if (method !== 'HEAD') group.bytes = bytes
    group.times.push(latencyMs)
    group.passes.add(pass)
  }

  const bodies = new Map()
  const entries = []
  const onePass = []
  const headOnly = []
  for (const key of [...groups.keys()].sort()) {
    const {status, headers, bytes, times, passes} = groups.get(key)
    if (bytes === null) {
      headOnly.push(`- ${JSON.stringify(key)}`)
      continue
    }
    let body = null
    if (bytes.length) {
      const type = headers['content-type']?.split(';')[0].trim().toLowerCase()
      const extension = EXTENSIONS.get(type) ?? 'bin'
      const hash = createHash('sha256').update(bytes).digest('hex')
      body = `bodies/${hash}.${extension}`
      bodies.set(body, bytes)
    }
    entries.push({key, status, headers, body, latencyMs: medianLatency(times)})
    if (passes.size === 1) onePass.push(`- Pass ${[...passes][0]}: ${JSON.stringify(key)}`)
  }

  const index = Buffer.from(JSON.stringify({version: 1, entries}, null, 2) + '\n')
  scanBytes(index, 'index.json')
  const totalBytes = [...bodies.values()].reduce((total, bytes) => total + bytes.length, index.length)
  const totals = `${captures.length} captures, ${entries.length} keys, ${bodies.size} unique bodies, ${totalBytes} bytes, ${onePass.length} one-pass keys`
  mkdirSync(out)
  mkdirSync(join(out, 'bodies'))
  for (const [file, bytes] of bodies) writeFileSync(join(out, file), bytes)
  writeFileSync(join(out, 'index.json'), index)
  writeReport(report, totals, flagged, onePass, headOnly)
  console.log(totals)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const {values} = parseArgs({options: {
      pass: {type: 'string', multiple: true, default: []},
      out: {type: 'string'},
      report: {type: 'string'},
    }})
    if (!values.out || !values.report) throw new Error('Use --pass <pass1> --pass <pass2> --out <dir> --report <file>')
    build(values.pass, values.out, values.report)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
