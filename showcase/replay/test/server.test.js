// pins: replay serves recorded bytes, session fallbacks, write stubs, and controls
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {request} from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {performance} from 'node:perf_hooks'
import {test} from 'node:test'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'
import {createReplayServer, ORIGIN_PLACEHOLDER} from '../server.js'

const run = promisify(execFile)
const checkScript = fileURLToPath(new URL('../check.js', import.meta.url))
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const session = {did: 'did:plc:reader', accessJwt: 'access', refreshJwt: 'refresh',
  didDoc: {service: [{serviceEndpoint: ORIGIN_PLACEHOLDER}]}}

function fixture(t, {recordHealth = false, corrupt = false, refreshError = false, fixtureLatency = 65} = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'replay-server-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  mkdirSync(join(dir, 'bodies'))
  const bytes = JSON.stringify(session)
  const body = `bodies/${sha(bytes)}.json`
  const headers = {'content-type': 'application/json', 'cache-control': 'max-age=123'}
  writeFileSync(join(dir, body), corrupt ? 'wrong hash' : bytes)
  const entries = [
    {key: 'GET /fixture anon ', status: 200, headers, body, latencyMs: fixtureLatency},
    {key: 'POST /xrpc/com.atproto.server.createSession anon ', status: 200, headers, body, latencyMs: 0},
  ]
  if (recordHealth) entries.push({key: 'GET /xrpc/_health anon ', status: 404, headers: {}, body: null, latencyMs: 0})
  if (refreshError) entries.push({
    key: 'POST /xrpc/com.atproto.server.refreshSession auth ',
    status: 403, headers: {}, body: null, latencyMs: 0,
  })
  entries.push({key: 'GET /binary anon ', status: 200,
    headers: {'content-type': 'application/octet-stream'}, body, latencyMs: 0})
  const index = JSON.stringify({version: 1, entries})
  writeFileSync(join(dir, 'index.json'), index)
  return {dir, digest: sha(index), entries}
}

async function setup(t, options = {}) {
  const {dir, digest, entries} = fixture(t, options)
  const logs = []
  const server = createReplayServer({fixtures: dir, latency: 'off', log: line => logs.push(line), ...options})
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => server.close(resolve)))
  function call(path, {method = 'GET', headers = {}, body} = {}) {
    return new Promise((resolve, reject) => {
      const req = request({hostname: '127.0.0.1', port: server.address().port, path, method, headers}, res => {
        const chunks = []
        res.on('data', chunk => chunks.push(chunk))
        res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString()}))
      })
      req.on('error', reject)
      req.end(body)
    })
  }
  return {call, logs, digest, entries, base: `http://127.0.0.1:${server.address().port}`}
}

test('replays exact JSON with the request origin, stable headers, and HEAD', async t => {
  const {call, digest, entries} = await setup(t)
  const headers = {host: 'example.test:123', 'x-forwarded-proto': 'https'}
  const response = await call('/fixture', {headers})
  const expected = JSON.stringify(session).replace(ORIGIN_PLACEHOLDER, 'https://example.test:123')
  assert.equal(response.status, 200)
  assert.equal(response.body, expected)
  assert.equal(response.headers['cache-control'], 'max-age=123')
  assert.equal(response.headers['content-type'], 'application/json')
  assert.equal(response.headers['content-length'], String(Buffer.byteLength(expected)))
  assert.equal(response.headers.date, undefined)
  assert.deepEqual(await call('/fixture', {headers}), response)
  assert.deepEqual(await call('/fixture', {headers, method: 'HEAD'}), {...response, body: ''})
  const version = JSON.parse((await call('/__replay/version')).body)
  assert.deepEqual(version, {fixtures: digest, entries: entries.length, latency: 'off', misses: 0})
})

test('public origin wins and bad Host is rejected', async t => {
  const {call} = await setup(t, {publicOrigin: 'https://public.test'})
  const hit = await call('/fixture', {headers: {host: 'internal.test', 'x-forwarded-proto': 'http'}})
  assert.match(hit.body, /https:\/\/public\.test/)
  assert.equal((await call('/fixture', {headers: {host: 'bad/path'}})).status, 400)
})

test('recorded 404 wins over health and does not count as a miss', async t => {
  const {call, logs} = await setup(t, {recordHealth: true})
  const hit = await call('/xrpc/_health')
  assert.equal(hit.status, 404)
  assert.equal(hit.body, '')
  assert.deepEqual(logs, [])
})

test('serves health and session built-ins even with a recorded session error', async t => {
  const {call} = await setup(t, {refreshError: true})
  assert.deepEqual(JSON.parse((await call('/xrpc/_health')).body), {version: 'showcase-replay'})
  const headers = {authorization: 'Bearer fixture', host: 'local.test'}
  const refresh = JSON.parse((await call('/xrpc/com.atproto.server.refreshSession', {method: 'POST', headers})).body)
  assert.deepEqual(refresh, {...session, didDoc: {service: [{serviceEndpoint: 'http://local.test'}]}})
  const {accessJwt, refreshJwt, ...publicSession} = refresh
  assert.deepEqual(JSON.parse((await call('/xrpc/com.atproto.server.getSession', {headers})).body), publicSession)
  const deleted = await call('/xrpc/com.atproto.server.deleteSession', {method: 'POST', headers})
  assert.equal(deleted.status, 200)
  assert.equal(deleted.body, '')
})

test('reset needs the marker header and an empty body', async t => {
  const {call} = await setup(t)
  const headers = {'x-showcase-reset': '1'}
  assert.equal((await call('/reset', {method: 'POST', headers})).status, 204)
  assert.equal((await call('/reset', {method: 'POST'})).status, 403)
  assert.equal((await call('/reset', {method: 'POST', headers: {...headers, 'content-length': '1'}, body: 'x'})).status, 400)
})

test('write stubs return a valid result and share the miss counter', async t => {
  const {call, logs} = await setup(t)
  for (const [endpoint, rkey] of [['createRecord', undefined], ['putRecord', 'custom']]) {
    const body = JSON.stringify({repo: 'did:plc:reader', collection: 'app.bsky.feed.like', rkey})
    const response = await call(`/xrpc/com.atproto.repo.${endpoint}`, {
      method: 'POST', body, headers: {'content-length': Buffer.byteLength(body)},
    })
    assert.equal(response.status, 200)
    const result = JSON.parse(response.body)
    assert.equal(result.uri, `at://did:plc:reader/app.bsky.feed.like/${rkey ?? '3jzfcijpj2z2a'}`)
    assert.equal(result.cid.length, 59)
    assert.match(result.cid, /^bafyrei[a-z2-7]+$/)
  }
  assert.equal((await call('/other-write', {method: 'POST'})).body, '{}')
  const {count, items} = JSON.parse((await call('/__replay/misses')).body)
  assert.equal(count, 3)
  assert.deepEqual(items.map(item => item.kind), ['stub', 'stub', 'stub'])
  assert.ok(logs.every(line => line.startsWith('REPLAY STUB ')))
})

test('misses answer 404 and are observable by the operator', async t => {
  const {call, logs, base} = await setup(t)
  const response = await call('/unknown')
  assert.equal(response.status, 404)
  assert.deepEqual(JSON.parse(response.body), {error: 'MethodNotImplemented', message: 'Not in the Showcase recording'})
  const {count, items: [item]} = JSON.parse((await call('/__replay/misses')).body)
  assert.equal(count, 1)
  assert.equal(JSON.parse((await call('/__replay/version')).body).misses, 1)
  const {stdout} = await run(process.execPath, [checkScript, 'misses', '--base', base, '--expect-count', '1'])
  assert.match(stdout, /Misses and stubs: 1/)
  await assert.rejects(run(process.execPath, [checkScript, 'misses', '--base', base, '--expect-count', '0']),
    {code: 1, stderr: /Expected 0 misses and stubs, got 1/})
  assert.equal(item.seq, 1)
  assert.equal(item.kind, 'miss')
  assert.equal(item.key, 'GET /unknown anon ')
  assert.equal(logs[0], 'REPLAY MISS {"method":"GET","key":"GET /unknown anon "}')
  assert.equal((await call('/unknown', {method: 'DELETE'})).status, 405)
})

test('oversized request bodies get rejected before recording a stub', async t => {
  const {call, logs} = await setup(t)
  const body = Buffer.alloc(1024 * 1024 + 1)
  assert.equal((await call('/other-write', {
    method: 'POST', body, headers: {'content-length': body.length},
  })).status, 413)
  assert.deepEqual(logs, [])
})

for (const [mode, wait] of [['off', 0], ['recorded', 65], ['80', 80]]) {
  test(`replays with latency mode ${mode}`, async t => {
    const {call} = await setup(t, {latency: mode, fixtureLatency: mode === 'recorded' ? 65 : 600})
    await call('/__replay/version')
    const start = performance.now()
    const hit = await call('/fixture')
    const elapsed = performance.now() - start
    assert.equal(hit.status, 200)
    assert.ok(elapsed >= wait, `${elapsed} ms below ${wait} ms`)
    assert.ok(elapsed < wait + 250, `${elapsed} ms exceeded budget`)
  })
}

test('rejects fixture bodies that fail their SHA-256 check', t => {
  const {dir} = fixture(t, {corrupt: true})
  assert.throws(() => createReplayServer({fixtures: dir}), /SHA-256/)
})

test('replays the same POST fixture for two different bodies and queries', async t => {
  const {call} = await setup(t)
  const path = '/xrpc/com.atproto.server.createSession'
  const first = await call(path + '?a=1', {method: 'POST', body: '{"handle":"first"}'})
  const second = await call(path + '?b=2', {method: 'POST', body: '{"handle":"second"}'})
  assert.equal(first.status, 200)
  assert.equal(JSON.parse(first.body).did, session.did)
  assert.deepEqual(second, first)
})

test('keeps the origin placeholder unchanged in a binary body', async t => {
  const {call} = await setup(t)
  const response = await call('/binary', {headers: {host: 'other.test'}})
  assert.equal(response.body, JSON.stringify(session))
})

test('waits for two recorded replies in parallel', async t => {
  const {call} = await setup(t, {latency: 'recorded', fixtureLatency: 700})
  await call('/__replay/version')
  const start = performance.now()
  const replies = await Promise.all([call('/fixture'), call('/fixture')])
  const elapsed = performance.now() - start
  assert.ok(replies.every(reply => reply.status === 200))
  assert.ok(elapsed >= 700 && elapsed < 1150, `Parallel replies took ${elapsed} ms`)
})

test('validates recorded latency when loading fixtures', t => {
  for (const fixtureLatency of ['65', -1, null, 2_147_483_648]) {
    const {dir} = fixture(t, {fixtureLatency})
    assert.throws(() => createReplayServer({fixtures: dir}), /Invalid fixture latencyMs/)
  }
})
