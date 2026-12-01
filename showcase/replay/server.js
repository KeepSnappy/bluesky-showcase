import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath, pathToFileURL} from 'node:url'

export const ORIGIN_PLACEHOLDER = '__REPLAY_ORIGIN__'
const DEFAULT_ORIGIN = 'http://127.0.0.1:8787'
const SESSION = '/xrpc/com.atproto.server.'
export const SESSION_ROUTES = new Set(
  ['createSession', 'getSession', 'refreshSession', 'deleteSession'].map(name => SESSION + name),
)

export function isSessionError(path, status) {
  return status >= 400 && SESSION_ROUTES.has(path)
}

const RECORD_WRITES = new Set(['/xrpc/com.atproto.repo.createRecord', '/xrpc/com.atproto.repo.putRecord'])
const MAX_BODY_BYTES = 1024 * 1024
const MAX_MISS_ITEMS = 1000
const MAX_JSON_ORIGINS = 16
const HOST_PATTERN = /^[A-Za-z0-9.-]+(:[0-9]{1,5})?$/
const BODY_PATH = /^bodies\/([a-f0-9]{64})\.(json|jpeg|png|webp|bin)$/
export const STORED_HEADERS = ['content-type', 'cache-control', 'atproto-content-labelers']

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function base32(bytes) {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567'
  let value = 0
  let bits = 0
  let encoded = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      bits -= 5
      encoded += alphabet[(value >>> bits) & 31]
    }
  }
  if (bits) encoded += alphabet[(value << (5 - bits)) & 31]
  return encoded
}

const STUB_CID = 'b' + base32(Buffer.concat([
  Buffer.from([0x01, 0x71, 0x12, 0x20]),
  Buffer.from(sha256('showcase-replay-stub'), 'hex'),
]))

export function canonicalKey(method, url, headers = {}) {
  const normalized = method === 'HEAD' ? 'GET' : method
  if (normalized !== 'GET' && normalized !== 'POST') return null

  const target = new URL(url, DEFAULT_ORIGIN)
  const path = decodeURIComponent(target.pathname)
  const auth = !path.startsWith('/img/') && Object.entries(headers).some(
    ([name, value]) => name.toLowerCase() === 'authorization' && Boolean(value),
  )
  const query = target.searchParams
  query.sort()
  const encoded = normalized === 'GET'
    ? [...query].map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`).join('&')
    : ''
  return `${normalized} ${path} ${auth ? 'auth' : 'anon'} ${encoded}`
}

export function headerSubset(headers) {
  return Object.fromEntries(STORED_HEADERS.filter(name => headers[name] !== undefined).map(name => [name, headers[name]]))
}

export function hasTextBody(headers) {
  const contentType = (headers['content-type'] ?? '').toLowerCase()
  return contentType.includes('json') || contentType.startsWith('text/')
}

export function replaceOrigin(bytes, headers, from, to) {
  if (!hasTextBody(headers) || !bytes.includes(from)) return bytes
  return Buffer.from(bytes.toString('utf8').replaceAll(from, () => to))
}

export function loadFixtures(dir) {
  const indexBytes = readFileSync(join(dir, 'index.json'))
  const {version, entries} = JSON.parse(indexBytes)
  if (version !== 1 || !Array.isArray(entries)) throw new Error('Unsupported fixture index')
  const bodies = new Map()
  const index = new Map()
  for (const entry of entries) {
    if (!Number.isFinite(entry.latencyMs) || entry.latencyMs < 0 || entry.latencyMs > 2_147_483_647) {
      throw new Error(`Invalid fixture latencyMs for ${entry.key}`)
    }
    if (index.has(entry.key)) throw new Error(`Duplicate fixture key: ${entry.key}`)
    let bytes = Buffer.alloc(0)
    if (entry.body !== null) {
      const match = BODY_PATH.exec(entry.body)
      if (!match) throw new Error(`Invalid fixture body path: ${entry.body}`)
      if (!bodies.has(entry.body)) {
        const file = readFileSync(join(dir, entry.body))
        if (sha256(file) !== match[1]) throw new Error(`Fixture SHA-256 mismatch: ${entry.body}`)
        bodies.set(entry.body, file)
      }
      bytes = bodies.get(entry.body)
    }
    index.set(entry.key, {...entry, headers: headerSubset(entry.headers), bytes})
  }
  return {index, digest: sha256(indexBytes)}
}

export async function readRequestBody(req, {retain = true} = {}) {
  const chunks = []
  let length = 0
  // Leave the socket open on a rejected body so the caller can send its 413.
  for await (const chunk of req.iterator({destroyOnReturn: false})) {
    length += chunk.length
    if (length > MAX_BODY_BYTES) {
      req.resume()
      return null
    }
    if (retain) chunks.push(chunk)
  }
  return {length, bytes: retain ? Buffer.concat(chunks, length) : null}
}

export function send(res, status, headers = {}, bytes = Buffer.alloc(0)) {
  const lengths = status === 204 || status === 304 ? {} : {'content-length': bytes.length}
  res.writeHead(status, {...headers, ...lengths})
  res.end(bytes)
}

export function json(res, status, value) {
  send(res, status, {'content-type': 'application/json'}, Buffer.from(JSON.stringify(value)))
}

export function createReplayServer({
  fixtures = process.env.REPLAY_FIXTURES ?? fileURLToPath(new URL('./fixtures', import.meta.url)),
  latency = process.env.REPLAY_LATENCY ?? 'recorded',
  publicOrigin = process.env.REPLAY_PUBLIC_ORIGIN,
  log = console.error,
} = {}) {
  const mode = String(latency)
  if (!['off', 'recorded'].includes(mode) && (!/^\d+$/.test(mode) || Number(mode) > 2_147_483_647)) {
    throw new Error('REPLAY_LATENCY must be recorded, off, or a whole number of milliseconds')
  }
  const {index, digest} = loadFixtures(fixtures)
  const fixtureInfo = {fixtures: digest, entries: index.size, latency: mode}
  const cache = new Map()
  const items = []
  let count = 0

  function track(kind, method, key) {
    items.push({seq: ++count, kind, key, at: new Date().toISOString()})
    if (items.length > MAX_MISS_ITEMS) items.shift()
    log(`REPLAY ${kind.toUpperCase()} ${JSON.stringify({method, key})}`)
  }

  function responseBytes(entry, origin) {
    if (!cache.has(origin)) {
      if (cache.size === MAX_JSON_ORIGINS) cache.delete(cache.keys().next().value)
      cache.set(origin, new Map())
    }
    const byEntry = cache.get(origin)
    if (!byEntry.has(entry.bytes)) {
      byEntry.set(entry.bytes, replaceOrigin(entry.bytes, entry.headers, ORIGIN_PLACEHOLDER, origin))
    }
    return byEntry.get(entry.bytes)
  }

  async function handle(req, res) {
    const {host, 'x-forwarded-proto': forwardedProto} = req.headers
    if (host !== undefined && !HOST_PATTERN.test(host)) return send(res, 400)
    const proto = forwardedProto === 'https' ? 'https' : 'http'
    const origin = publicOrigin || (host ? `${proto}://${host}` : DEFAULT_ORIGIN)
    const method = req.method
    if (!['GET', 'HEAD', 'POST'].includes(method)) return send(res, 405)

    let path
    let key
    try {
      if (!req.url.startsWith('/') || req.url.startsWith('//')) return send(res, 400)
      path = decodeURIComponent(new URL(req.url, DEFAULT_ORIGIN).pathname)
      key = canonicalKey(method, req.url, req.headers)
    } catch (error) {
      if (error instanceof URIError || error instanceof TypeError) return send(res, 400)
      throw error
    }
    const recorded = index.get(key)
    const entry = isSessionError(path, recorded?.status) ? undefined : recorded
    const stub = method === 'POST' && !entry && RECORD_WRITES.has(path)
    const body = await readRequestBody(req, {retain: stub})
    if (!body) return send(res, 413)

    if ((method === 'GET' || method === 'HEAD') && path === '/__replay/version') {
      return json(res, 200, {...fixtureInfo, misses: count})
    }
    if (method === 'GET' && path === '/__replay/misses') return json(res, 200, {count, items})
    if (method === 'POST' && path === '/reset') {
      if (req.headers['x-showcase-reset'] !== '1') return send(res, 403)
      return send(res, body.length ? 400 : 204)
    }

    if (entry) {
      const wait = mode === 'recorded' ? entry.latencyMs : mode === 'off' ? 0 : Number(mode)
      if (wait > 0) {
        const deadline = performance.now() + wait
        do {
          await delay(Math.ceil(deadline - performance.now()))
        } while (performance.now() < deadline)
      }
      return send(res, entry.status, entry.headers, responseBytes(entry, origin))
    }

    if (method !== 'POST' && path === '/xrpc/_health') return json(res, 200, {version: 'showcase-replay'})
    const login = index.get(`POST ${SESSION}createSession anon `)
    const createSession = login?.status >= 200 && login.status < 300 ? login : undefined
    if (method === 'POST' && path === SESSION + 'deleteSession') return send(res, 200)
    if (method === 'POST' && path === SESSION + 'refreshSession' && createSession) {
      return send(res, createSession.status, createSession.headers, responseBytes(createSession, origin))
    }
    if (method !== 'POST' && path === SESSION + 'getSession' && createSession) {
      const {accessJwt, refreshJwt, ...session} = JSON.parse(responseBytes(createSession, origin))
      return json(res, createSession.status, session)
    }
    if (method === 'POST' && path !== SESSION + 'refreshSession') {
      if (!stub) {
        track('stub', method, key)
        return json(res, 200, {})
      }
      let fields
      try {
        fields = JSON.parse(body.bytes)
      } catch {
        return send(res, 400)
      }
      const {repo, collection, rkey = '3jzfcijpj2z2a'} = fields ?? {}
      if (![repo, collection, rkey].every(value => typeof value === 'string' && value.length)) return send(res, 400)
      track('stub', method, key)
      return json(res, 200, {uri: `at://${repo}/${collection}/${rkey}`, cid: STUB_CID})
    }

    track('miss', method, key)
    json(res, 404, {error: 'MethodNotImplemented', message: 'Not in the Showcase recording'})
  }

  const server = createServer((req, res) => {
    res.sendDate = false
    handle(req, res).catch(() => {
      log(`REPLAY ERROR ${req.method}: request handler failed`)
      if (!res.headersSent) send(res, 500)
      else res.destroy()
    })
  })
  server.fixtureInfo = fixtureInfo
  return server
}

function main() {
  const host = process.env.REPLAY_HOST ?? '127.0.0.1'
  const port = Number(process.env.PORT ?? 8787)
  const server = createReplayServer()
  server.listen(port, host, () => {
    const {fixtures, entries, latency} = server.fixtureInfo
    console.log(`showcase-replay listening on http://${host}:${server.address().port} fixtures=${fixtures} entries=${entries} latency=${latency}`)
  })
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      server.close(() => process.exit(0))
    })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
