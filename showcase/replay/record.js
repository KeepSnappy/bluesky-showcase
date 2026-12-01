import {createHash} from 'node:crypto'
import {appendFileSync, mkdirSync, writeFileSync} from 'node:fs'
import {createServer, request as httpRequest} from 'node:http'
import {request as httpsRequest} from 'node:https'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {parseArgs} from 'node:util'
import {canonicalKey, json, readRequestBody, replaceOrigin, send} from './server.js'

export const VM_ORIGIN = 'https://showcase.keepsnappy.com'
export const LOCAL_ORIGIN = 'http://127.0.0.1:8787'
const TYPEAHEAD = '/xrpc/app.bsky.actor.searchActorsTypeahead'
const SEARCH_POSTS = '/xrpc/app.bsky.feed.searchPostsV2'
const SEARCH_PEOPLE = '/xrpc/app.bsky.actor.searchActors'
const SESSION_ISSUERS = new Set([
  '/xrpc/com.atproto.server.createSession', '/xrpc/com.atproto.server.refreshSession',
])
const HEALTH = '/xrpc/_health'
const HOP_HEADERS = new Set([
  'connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'te', 'trailer',
])
const PRIVATE_CAPTURE_HEADERS = new Set(['set-cookie', 'date', 'etag', 'atproto-repo-rev'])

export function requestFromKey(key) {
  const match = /^(GET|POST) (\/.*) (auth|anon) (.*)$/.exec(key)
  if (!match) throw new Error('Invalid capture key')
  const [, method, pathname, auth, query] = match
  const path = pathname.split('/').map(encodeURIComponent).join('/')
  return {method, pathname, path, auth: auth === 'auth', query}
}

function endToEndHeaders(headers) {
  const connectionHeaders = new Set((headers.connection ?? '').toLowerCase().split(',').map(name => name.trim()))
  return Object.fromEntries(Object.entries(headers).filter(([name]) =>
    !HOP_HEADERS.has(name) && !connectionHeaders.has(name) && !name.startsWith('proxy-'),
  ))
}

function fetchUpstream(upstream, path, method, headers, body) {
  const request = upstream.protocol === 'https:' ? httpsRequest : httpRequest
  return new Promise((resolve, reject) => {
    const req = request(upstream, {
      method, path, headers, signal: AbortSignal.timeout(30_000),
    }, async res => {
      try {
        const chunks = []
        for await (const chunk of res) chunks.push(chunk)
        resolve({status: res.statusCode, headers: res.headers, bytes: Buffer.concat(chunks)})
      } catch (error) {
        reject(error)
      }
    })
    req.on('error', reject)
    req.end(body)
  })
}

function extraRequests(captures) {
  const extras = new Map()
  let longest = ''
  function add(path, params, auth) {
    const target = params.size ? `${path}?${params}` : path
    const key = canonicalKey('GET', target, auth ? {authorization: 'present'} : {})
    extras.set(key, {target, auth})
  }
  for (const capture of captures) {
    if (capture.method !== 'GET') continue
    const {pathname, path, query, auth} = requestFromKey(capture.key)
    const params = new URLSearchParams(query)
    if (pathname === TYPEAHEAD) {
      const q = params.get('q') ?? ''
      if ([...q].length > [...longest].length) longest = q
      const letters = [...q]
      for (let length = 1; length < letters.length; length++) {
        const prefix = new URLSearchParams(params)
        prefix.set('q', letters.slice(0, length).join(''))
        add(path, prefix, auth)
      }
    }
    if (pathname === SEARCH_POSTS && params.get('sort') === 'top') {
      params.set('sort', 'recent')
      add(path, params, auth)
    }
  }
  if (longest) add(SEARCH_PEOPLE, new URLSearchParams({q: longest, limit: '25'}), true)
  add(HEALTH, new URLSearchParams(), false)
  return [...extras.values()]
}

function tokenId(token) {
  return createHash('sha256').update(token).digest('hex')
}

function issuedSession(pathname, {status, bytes}) {
  if (!SESSION_ISSUERS.has(pathname) || status < 200 || status >= 300) return {}
  return JSON.parse(bytes)
}

function start(upstream, out, port) {
  mkdirSync(out, {mode: 0o700})
  mkdirSync(join(out, 'raw'), {mode: 0o700})
  mkdirSync(join(out, 'sent'), {mode: 0o700})
  const manifest = join(out, 'capture.jsonl')
  writeFileSync(manifest, '', {mode: 0o600, flag: 'wx'})

  let tag = ''
  let seq = 0
  let extraAuthorization
  let runningExtras = false
  let local
  const captures = []

  function record(captureTag, method, key, answer, sent, latencyMs, tokens) {
    const id = ++seq
    const headers = Object.fromEntries(Object.entries(answer.headers).filter(([name]) => !PRIVATE_CAPTURE_HEADERS.has(name)))
    const raw = `raw/${id}.bin`
    const sentPath = `sent/${id}.bin`
    writeFileSync(join(out, raw), answer.bytes, {mode: 0o600, flag: 'wx'})
    writeFileSync(join(out, sentPath), sent, {mode: 0o600, flag: 'wx'})
    const capture = {seq: id, tag: captureTag, method, key, status: answer.status, headers, raw, sent: sentPath, latencyMs, ...tokens}
    appendFileSync(manifest, JSON.stringify(capture) + '\n')
    captures.push({method, key})
  }

  async function extras() {
    const requests = extraRequests(captures)
    const authHeader = extraAuthorization
    let failed = 0
    let sent = 0
    for (const {target, auth} of requests) {
      if (auth && !authHeader) {
        failed++
        console.error('RECORD ERROR GET /__record/extras missing Authorization for a signed-in extra')
        continue
      }
      sent++
      const response = await fetch(local + target, {
        headers: auth ? {authorization: authHeader} : {},
        redirect: 'manual',
        signal: AbortSignal.timeout(35_000),
      })
      await response.arrayBuffer()
      // The VM's Caddy allow-list answers 404 for this probe. That is a valid capture.
      if (!response.ok && !(target === HEALTH && response.status === 404)) failed++
    }
    return {sent, failed}
  }

  async function handle(req, res) {
    if (!req.url.startsWith('/') || req.url.startsWith('//')) return send(res, 400)
    const url = new URL(req.url, LOCAL_ORIGIN)
    const {pathname} = url
    let key
    try {
      key = canonicalKey(req.method, url, req.headers)
    } catch (error) {
      if (error instanceof URIError) return send(res, 400)
      throw error
    }
    if (!key) return send(res, 405)
    const captureTag = tag
    const body = await readRequestBody(req)
    if (!body) return send(res, 413)
    if (pathname === '/__record/ready' && req.method === 'GET') {
      return send(res, 200, {'content-type': 'text/plain'}, Buffer.from('ok'))
    }
    if (pathname === '/__record/tag' && req.method === 'POST') {
      tag = url.searchParams.get('name') ?? ''
      if (tag === 'extras-prepare') extraAuthorization = undefined
      return send(res, 204)
    }
    if (pathname === '/__record/extras' && req.method === 'POST') {
      if (runningExtras) return send(res, 409)
      runningExtras = true
      try {
        return json(res, 200, await extras())
      } finally {
        runningExtras = false
      }
    }
    if (pathname === '/__record/stop' && req.method === 'POST') {
      if (runningExtras) return send(res, 409)
      send(res, 204)
      return server.close(() => process.exit(0))
    }

    const headers = endToEndHeaders(req.headers)
    headers.host = upstream.host
    headers['accept-encoding'] = 'identity'
    // The destination is fixed by the allow-list, even for an unusual request target.
    const requestPath = req.url
    const startTime = performance.now()
    const answer = await fetchUpstream(upstream, requestPath, req.method, headers, body.bytes)
    const latencyMs = performance.now() - startTime
    const sent = replaceOrigin(answer.bytes, answer.headers, upstream.origin, local)
    const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1]
    const {accessJwt, refreshJwt} = issuedSession(pathname, answer)
    const issuedTokenIds = [accessJwt, refreshJwt]
      .filter(value => typeof value === 'string' && value).map(tokenId)
    if (captureTag === 'extras-prepare' && pathname === '/xrpc/com.atproto.server.createSession' && accessJwt) {
      extraAuthorization = `Bearer ${accessJwt}`
    }
    record(captureTag, req.method, key, answer, sent, latencyMs, {
      requestTokenId: token && tokenId(token),
      issuedTokenIds: issuedTokenIds.length ? issuedTokenIds : undefined,
    })
    const outgoing = endToEndHeaders(answer.headers)
    delete outgoing['content-length']
    if (req.method === 'HEAD') {
      const length = answer.headers['content-length']
      if (length !== undefined) outgoing['content-length'] = length
      res.writeHead(answer.status, outgoing)
      return res.end()
    }
    send(res, answer.status, outgoing, sent)
  }

  const server = createServer((req, res) => {
    handle(req, res).catch(error => {
      const path = req.url.split('?')[0]
      const reason = error.code ?? error.name
      console.error(`RECORD ERROR ${req.method} ${JSON.stringify(path)} ${reason}`)
      if (!res.headersSent) send(res, 502)
      else res.destroy()
    })
  })
  server.on('error', error => {
    console.error(`RECORD ERROR listen ${error.code ?? error.name}`)
    process.exitCode = 1
  })
  server.listen(port, '127.0.0.1', () => {
    local = `http://127.0.0.1:${server.address().port}`
    console.log(`showcase-record listening on ${local}`)
  })
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => server.close(() => process.exit(0)))
  }
}

function main() {
  const {values} = parseArgs({options: {
    upstream: {type: 'string'},
    listen: {type: 'string', default: '127.0.0.1:8787'},
    out: {type: 'string'},
    'allow-test-upstream': {type: 'boolean'},
  }})
  const {upstream, listen, out, 'allow-test-upstream': allowTest} = values
  const testUpstream = allowTest && /^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(upstream)
  if (upstream !== VM_ORIGIN && !testUpstream) {
    console.error(`refusing upstream ${upstream}: only the Showcase VM may be recorded`)
    return 2
  }
  const port = /^127\.0\.0\.1:([0-9]{1,5})$/.exec(listen)?.[1]
  if (!out || port === undefined || Number(port) > 65535 || (Number(port) === 0 && !testUpstream)) {
    console.error('Expected --out <new pass directory> and --listen 127.0.0.1:<port>')
    return 2
  }
  start(new URL(upstream), out, Number(port))
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main()
  } catch (error) {
    console.error(`RECORD ERROR startup ${error.code ?? error.name}`)
    process.exitCode = 1
  }
}
