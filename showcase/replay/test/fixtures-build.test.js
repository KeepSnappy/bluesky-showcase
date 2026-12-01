// pins: fixture publication scrubs secrets and compares both passes deterministically
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test} from 'node:test'
import {fileURLToPath} from 'node:url'

const replayDir = fileURLToPath(new URL('..', import.meta.url))
const run = (script, ...args) => spawnSync(process.execPath, [join(replayDir, script), ...args], {encoding: 'utf8'})
const vm = 'https://showcase.keepsnappy.com'
const local = 'http://127.0.0.1:8787'
const SESSION = 'POST /xrpc/com.atproto.server.createSession anon '
const jwt = suffix => 'eyJraWQiOiJ0ZXN0In0.eyJzdWIiOiJ0ZXN0In0.' + suffix

function session(version) {
  return `{ "did": "did:plc:reader", "accessJwt": "${jwt('access' + version)}", "refreshJwt": "${jwt('refresh' + version)}", "didDoc": {"publicKeyMultibase":"key${version}","service":[{"serviceEndpoint":"${vm}"}]} }`
}

function setup(t, {conflict = false, leak = false, extra = []} = {}) {
  const root = mkdtempSync(join(tmpdir(), 'replay-build-'))
  t.after(() => rmSync(root, {recursive: true, force: true}))
  const passes = []
  for (let pass = 1; pass <= 2; pass++) {
    const dir = join(root, 'pass' + pass)
    passes.push(dir)
    mkdirSync(join(dir, 'raw'), {recursive: true})
    mkdirSync(join(dir, 'sent'))
    const samples = [
      {method: 'GET', key: 'GET /z anon ', status: 404, headers: {}, bytes: '', latencyMs: pass === 1 ? 60 : 90},
      {method: 'POST', key: SESSION, status: 200, headers: {'content-type': 'application/json'},
        bytes: session(pass), latencyMs: pass === 1 ? 20 : 37},
      {method: 'GET', key: 'GET /img/fake anon ', status: 200, headers: {'content-type': 'image/png'},
        bytes: Buffer.from([0, 0xff, 0x7f]), latencyMs: 2},
      {method: 'HEAD', key: 'GET /img/fake anon ', status: 200, headers: {'content-type': 'image/png'},
        bytes: '', latencyMs: 2},
      {method: 'GET', key: 'GET /a auth q=a%20b', status: 200,
        headers: {'content-type': 'application/json', 'cache-control': 'max-age=60', date: String(pass)},
        bytes: leak ? JSON.stringify({value: jwt('unexpected')}) : JSON.stringify({image: vm, stable: !conflict || pass === 1}),
        latencyMs: 10},
    ]
    if (pass === 2) samples.push({
      method: 'GET', key: 'GET /only-in-pass2 anon ', status: 200, headers: {'content-type': 'application/json'},
      bytes: '{}', latencyMs: 0,
    })
    if (pass === 2) samples.push(...extra)
    const captures = samples.map(({bytes, ...sample}, i) => {
      const seq = i + 1
      const raw = `raw/${seq}.bin`
      const sent = `sent/${seq}.bin`
      writeFileSync(join(dir, raw), bytes)
      writeFileSync(join(dir, sent), typeof bytes === 'string' ? bytes.replaceAll(vm, local) : bytes)
      return {seq, tag: 'test', ...sample, raw, sent}
    })
    writeFileSync(join(dir, 'capture.jsonl'), captures.map(capture => JSON.stringify(capture)).join('\n') + '\n')
  }
  const passArgs = passes.flatMap(dir => ['--pass', dir])
  return {
    args: passArgs,
    build(name) {
      const out = join(root, name)
      const report = out + '.md'
      return {out, report, result: run('fixtures-build.js', ...passArgs, '--out', out, '--report', report)}
    },
  }
}

function unpack(jwt) {
  return JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url'))
}

test('builds byte-stable scrubbed fixtures and passes the offline acceptance commands', t => {
  const captures = setup(t)
  const first = captures.build('fixtures-a')
  const second = captures.build('fixtures-b')
  for (const {result} of [first, second]) assert.equal(result.status, 0, result.stderr)
  const index = readFileSync(join(first.out, 'index.json'))
  assert.deepEqual(index, readFileSync(join(second.out, 'index.json')))
  const {version, entries} = JSON.parse(index)
  assert.equal(version, 1)
  assert.deepEqual(entries.map(entry => entry.key), entries.map(entry => entry.key).sort())
  for (const file of readdirSync(join(first.out, 'bodies'))) {
    assert.deepEqual(readFileSync(join(first.out, 'bodies', file)), readFileSync(join(second.out, 'bodies', file)))
  }
  const login = entries.find(entry => entry.key === SESSION)
  const bytes = readFileSync(join(first.out, login.body), 'utf8')
  const account = JSON.parse(bytes)
  assert.equal(login.latencyMs, 30)
  assert.equal(account.didDoc.publicKeyMultibase, 'key1')
  assert.equal(account.didDoc.service[0].serviceEndpoint, '__REPLAY_ORIGIN__')
  assert.deepEqual(unpack(account.accessJwt), {
    scope: 'com.atproto.access', sub: 'did:plc:reader', aud: 'did:web:showcase-replay.invalid',
    iat: 1735689600, exp: 4102444800,
  })
  assert.equal(unpack(account.refreshJwt).jti, 'showcase-replay-refresh')
  assert.match(bytes, /^\{ "did":/)
  assert.match(readFileSync(first.report, 'utf8'), /GET \/only-in-pass2 anon /)
  assert.deepEqual(readFileSync(join(first.out, entries.find(entry => entry.key.includes('/img/')).body)),
    Buffer.from([0, 0xff, 0x7f]))

  for (const args of [
    ['scan', first.out], ['against-raw', '--fixtures', first.out, ...captures.args],
    ['replay', '--fixtures', first.out], ['latency', '--fixtures', first.out],
  ]) {
    const result = run('check.js', ...args)
    assert.equal(result.status, 0, result.stderr)
  }
  writeFileSync(join(first.out, 'leak.bin'), jwt('unexpected'))
  const scan = run('check.js', 'scan', first.out)
  assert.equal(scan.status, 1)
  assert.match(scan.stderr, /JWT/)
})

test('fails on divergent answers before writing a fixture', t => {
  const {out, result} = setup(t, {conflict: true}).build('fixtures')
  assert.equal(result.status, 1)
  assert.match(result.stderr, /GET \/a auth q=a%20b/)
  assert.equal(existsSync(out), false)
})

test('fails on a leftover JWT before writing a fixture without printing the token', t => {
  const {out, result} = setup(t, {leak: true}).build('fixtures')
  assert.equal(result.status, 1)
  assert.match(result.stderr, /JWT/)
  assert.doesNotMatch(result.stderr, /eyJraWQi/)
  assert.equal(existsSync(out), false)
})

const refreshError = {method: 'POST', key: 'POST /xrpc/com.atproto.server.refreshSession auth ',
  status: 403, headers: {}, bytes: '', latencyMs: 1}

test('flags errors and omits session errors from the replay index', t => {
  const {out, report, result} = setup(t, {extra: [refreshError, {
    method: 'GET', key: 'GET /error anon ', status: 429, headers: {}, bytes: '', latencyMs: 1,
  }]}).build('fixtures')
  assert.equal(result.status, 0, result.stderr)
  const {entries} = JSON.parse(readFileSync(join(out, 'index.json')))
  assert.ok(!entries.some(entry => entry.key === refreshError.key))
  assert.ok(entries.some(entry => entry.status === 429))
  const text = readFileSync(report, 'utf8')
  assert.match(text, /HTTP 403.*refreshSession.*session fixture omitted/)
  assert.match(text, /HTTP 429.*GET \/error/)
  assert.doesNotMatch(text, /HTTP 404/)
})

test('reports server errors and invalid sessions before writing fixtures', t => {
  const sources = setup(t, {extra: [{...refreshError, status: 401}, {
    method: 'GET', key: 'GET /error anon ', status: 502, headers: {}, bytes: '', latencyMs: 1,
  }]})
  const {out, report, result} = sources.build('fixtures')
  assert.equal(result.status, 1)
  assert.match(result.stderr, /blocked by upstream errors/)
  assert.equal(existsSync(out), false)
  const text = readFileSync(report, 'utf8')
  assert.match(text, /HTTP 401.*refreshSession.*build blocked/)
  assert.match(text, /HTTP 502.*GET \/error.*build blocked/)
})

test('reports HEAD-only keys without creating GET fixtures', t => {
  const key = 'GET /head-only anon '
  const sources = setup(t, {extra: [{method: 'HEAD', key, status: 200, headers: {}, bytes: '', latencyMs: 1}]})
  const {out, report, result} = sources.build('fixtures')
  assert.equal(result.status, 0, result.stderr)
  const {entries} = JSON.parse(readFileSync(join(out, 'index.json')))
  assert.ok(!entries.some(entry => entry.key === key))
  assert.match(readFileSync(report, 'utf8'), /HEAD-only keys omitted\s+- "GET \/head-only anon "/)
  const comparison = run('check.js', 'against-raw', '--fixtures', out, ...sources.args)
  assert.equal(comparison.status, 0, comparison.stderr)
  assert.match(comparison.stdout, /1 omitted/)
})
