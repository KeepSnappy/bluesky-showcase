// pins: recorder rewrites fixture URLs, keeps raw response bytes, and derives extras
import assert from 'node:assert/strict'
import {spawn, spawnSync} from 'node:child_process'
import {mkdtempSync, readFileSync, readdirSync, rmSync, statSync} from 'node:fs'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {once} from 'node:events'
import {test} from 'node:test'
import {fileURLToPath} from 'node:url'
import {assertNoStaleTokens} from '../window-captures.js'

const script = fileURLToPath(new URL('../record.js', import.meta.url))

test('rejects any upstream other than the Showcase VM or explicit loopback test server', () => {
  for (const upstream of ['https://example.test', 'http://127.0.0.1:123', 'http://127.0.0.1.example.test:123']) {
    const result = spawnSync(process.execPath, [script, '--upstream', upstream, '--out', '/unused'], {encoding: 'utf8'})
    assert.equal(result.status, 2)
    assert.match(result.stderr, /only the Showcase VM may be recorded/)
  }
})

async function startRecorder(t, upstream) {
  const root = mkdtempSync(join(tmpdir(), 'replay-record-'))
  const out = join(root, 'pass')
  t.after(() => rmSync(root, {recursive: true, force: true}))
  const child = spawn(process.execPath, [script, '--upstream', upstream, '--allow-test-upstream',
    '--out', out, '--listen', '127.0.0.1:0'], {stdio: ['ignore', 'pipe', 'pipe']})
  const closed = once(child, 'close')
  let errors = ''
  child.stderr.setEncoding('utf8').on('data', chunk => { errors += chunk })
  t.after(async () => {
    if (child.exitCode === null) child.kill()
    await closed
  })
  const base = await new Promise((resolve, reject) => {
    let line = ''
    child.stdout.setEncoding('utf8').on('data', chunk => {
      line += chunk
      const match = /listening on (http:\/\/127\.0\.0\.1:[0-9]+)/.exec(line)
      if (match) resolve(match[1])
    })
    closed.then(([code]) => reject(new Error(`Recorder exited ${code}: ${errors}`)))
  })
  return {base, out, closed, stderr: () => errors}
}

test('records responses and derives E1–E4 without storing request secrets', {timeout: 10000}, async t => {
  const calls = []
  let upstream
  const vm = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    calls.push({path: req.url, auth: req.headers.authorization, encoding: req.headers['accept-encoding'], body: Buffer.concat(chunks).toString()})
    if (req.url === '/xrpc/_health') {
      res.writeHead(404)
      res.end()
      return
    }
    res.writeHead(200, {
      'content-type': 'application/json', 'set-cookie': 'upstream-cookie=secret',
      etag: '"dynamic"', 'atproto-repo-rev': 'dynamic',
    })
    const session = req.url === '/xrpc/com.atproto.server.createSession'
      ? {accessJwt: 'test-fresh-auth', refreshJwt: 'test-fresh-refresh'}
      : {}
    res.end(JSON.stringify({origin: upstream, image: upstream + '/img/example', ...session}))
  })
  vm.listen(0, '127.0.0.1')
  await once(vm, 'listening')
  upstream = `http://127.0.0.1:${vm.address().port}`
  t.after(() => new Promise(resolve => vm.close(resolve)))

  const {base, out, closed, stderr} = await startRecorder(t, upstream)
  assert.equal(await (await fetch(base + '/__record/ready')).text(), 'ok')
  assert.equal((await fetch(base + '/__record/tag?name=ios', {method: 'POST'})).status, 204)
  const headers = {authorization: 'Bearer test-request-auth'}
  const login = await fetch(base + '/xrpc/login', {method: 'POST', headers, body: 'test-request-body'})
  assert.deepEqual(await login.json(), {origin: base, image: base + '/img/example'})

  const typeahead = '/xrpc/app.bsky.actor.searchActorsTypeahead'
  const posts = '/xrpc/app.bsky.feed.searchPostsV2'
  await (await fetch(`${base}${typeahead}?q=abc&limit=8`, {headers})).text()
  await (await fetch(`${base}${posts}?q=abc&sort=top`)).text()
  await fetch(base + '/__record/tag?name=extras-prepare', {method: 'POST'})
  await (await fetch(base + '/xrpc/com.atproto.server.createSession', {method: 'POST'})).text()
  await fetch(base + '/__record/tag?name=extras', {method: 'POST'})
  const result = await fetch(base + '/__record/extras', {method: 'POST'})
  assert.deepEqual(await result.json(), {sent: 5, failed: 0})
  assert.equal((await fetch(base + '/__record/stop', {method: 'POST'})).status, 204)
  assert.deepEqual(await closed, [0, null], stderr())

  assert.deepEqual(calls.slice(4).map(({path, auth}) => [path, auth]), [
    [`${typeahead}?limit=8&q=a`, 'Bearer test-fresh-auth'],
    [`${typeahead}?limit=8&q=ab`, 'Bearer test-fresh-auth'],
    [`${posts}?q=abc&sort=recent`, undefined],
    ['/xrpc/app.bsky.actor.searchActors?q=abc&limit=25', 'Bearer test-fresh-auth'],
    ['/xrpc/_health', undefined],
  ])
  assert.equal(calls[0].body, 'test-request-body')
  assert.ok(calls.every(call => call.encoding === 'identity'))
  assert.equal(statSync(out).mode & 0o777, 0o700)
  assert.deepEqual(readdirSync(out).sort(), ['capture.jsonl', 'raw', 'sent'])
  const manifest = readFileSync(join(out, 'capture.jsonl'), 'utf8')
  const captures = manifest.trimEnd().split('\n').map(line => JSON.parse(line))
  assert.equal(captures.length, calls.length)
  assert.equal(captures[0].key, 'POST /xrpc/login auth ')
  assert.equal(captures[0].tag, 'ios')
  assert.equal(captures[4].tag, 'extras')
  assert.equal(captures[8].status, 404)
  assert.match(captures[0].requestTokenId, /^[0-9a-f]{64}$/)
  assert.equal(captures[3].issuedTokenIds.length, 2)
  assert.equal(captures[4].requestTokenId, captures[3].issuedTokenIds[0])
  assert.doesNotMatch(manifest, /test-(request|fresh)-/)
  assert.throws(() => assertNoStaleTokens(captures.slice(0, 4), captures.slice(4)), /STALE SESSION.*capture 5/)
  assert.doesNotThrow(() => assertNoStaleTokens(captures.slice(0, 3), captures.slice(4)))
  assert.ok(captures.every(capture => capture.latencyMs >= 0))
  assert.equal(JSON.parse(readFileSync(join(out, captures[0].raw))).origin, upstream)
  assert.equal(JSON.parse(readFileSync(join(out, captures[0].sent))).origin, base)
  const saved = [manifest, ...captures.flatMap(capture =>
    [capture.raw, capture.sent].map(file => readFileSync(join(out, file), 'utf8')))].join('')
  assert.doesNotMatch(saved, /test-request-(body|auth)|upstream-cookie|atproto-repo-rev|"etag"|"date"/)
})

test('answers 502 and logs RECORD ERROR when the upstream socket fails', {timeout: 10000}, async t => {
  const upstream = createServer(req => req.socket.destroy())
  upstream.listen(0, '127.0.0.1')
  await once(upstream, 'listening')
  t.after(() => new Promise(resolve => upstream.close(resolve)))

  const {base, out, closed, stderr} = await startRecorder(t, `http://127.0.0.1:${upstream.address().port}`)
  assert.equal((await fetch(base + '/broken?private=hidden')).status, 502)
  assert.equal((await fetch(base + '/__record/stop', {method: 'POST'})).status, 204)
  assert.deepEqual(await closed, [0, null])
  assert.match(stderr(), /RECORD ERROR GET "\/broken" ECONNRESET/)
  assert.doesNotMatch(stderr(), /private|hidden/)
  assert.equal(readFileSync(join(out, 'capture.jsonl'), 'utf8'), '')
})

test('fails signed-in extras without a fresh session', {timeout: 10000}, async t => {
  const calls = []
  const upstream = createServer((req, res) => {
    calls.push(req.url)
    res.end('{}')
  })
  upstream.listen(0, '127.0.0.1')
  await once(upstream, 'listening')
  t.after(() => new Promise(resolve => upstream.close(resolve)))

  const {base, closed, stderr} = await startRecorder(t, `http://127.0.0.1:${upstream.address().port}`)
  const typeahead = '/xrpc/app.bsky.actor.searchActorsTypeahead?q=abc&limit=8'
  await (await fetch(base + typeahead, {headers: {authorization: 'Bearer old'}})).text()
  const extras = await fetch(base + '/__record/extras', {method: 'POST'})
  assert.deepEqual(await extras.json(), {sent: 1, failed: 3})
  assert.deepEqual(calls, [typeahead, '/xrpc/_health'])
  await fetch(base + '/__record/stop', {method: 'POST'})
  await closed
  assert.match(stderr(), /RECORD ERROR.*missing Authorization/)
})
