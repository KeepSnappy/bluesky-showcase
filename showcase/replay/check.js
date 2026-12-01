import {createHash} from 'node:crypto'
import {parseArgs} from 'node:util'
import {captureBody, firstPublicKey, readCaptures, scanDirectory, scrubCapturedBody} from './fixtures-build.js'
import {LOCAL_ORIGIN, requestFromKey} from './record.js'
import {createReplayServer, isSessionError, loadFixtures, ORIGIN_PLACEHOLDER, replaceOrigin, STORED_HEADERS} from './server.js'

async function withReplay(fixtures, latency, operation, publicOrigin = LOCAL_ORIGIN) {
  const server = createReplayServer({fixtures, latency, publicOrigin})
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const base = `http://127.0.0.1:${server.address().port}`
  try {
    return await operation(base)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
}

async function request(base, target, options) {
  const start = performance.now()
  const response = await fetch(base + target, {
    ...options,
    redirect: 'manual',
    signal: AbortSignal.timeout(30_000),
  })
  const bytes = Buffer.from(await response.arrayBuffer())
  return {status: response.status, headers: response.headers, bytes, elapsed: performance.now() - start}
}

function replayRequest(base, key, method) {
  const parsed = requestFromKey(key)
  const path = parsed.query ? `${parsed.path}?${parsed.query}` : parsed.path
  return request(base, path, {
    method: method ?? parsed.method,
    headers: parsed.auth ? {authorization: 'replay-check'} : {},
  })
}

function compare(entry, answer, expectedBytes) {
  if (answer.status !== entry.status) throw new Error(`Status mismatch for ${entry.key}: ${answer.status} != ${entry.status}`)
  if (!answer.bytes.equals(expectedBytes)) throw new Error(`Body mismatch for ${entry.key}`)
}

async function verifyIndex(base, origin, index) {
  const hash = createHash('sha256')
  for (const entry of index.values()) {
    const answer = await replayRequest(base, entry.key)
    const expected = replaceOrigin(entry.bytes, entry.headers, ORIGIN_PLACEHOLDER, origin)
    compare(entry, answer, expected)
    const headers = {}
    for (const name of STORED_HEADERS) {
      const expected = entry.headers[name]
      if (expected !== undefined) {
        const actual = answer.headers.get(name)
        if (actual !== expected) throw new Error(`Header ${name} mismatch for ${entry.key}`)
        headers[name] = actual
      }
    }
    hash.update(JSON.stringify([entry.key, answer.status, headers, answer.bytes.length])).update(answer.bytes)
  }
  return hash.digest('hex')
}

async function checkReplay(fixtures, base) {
  const {index} = loadFixtures(fixtures)
  if (base) {
    const digest = await verifyIndex(base, base, index)
    console.log(`Matched ${index.size} remote replies, sha256 ${digest}`)
    return
  }
  const run = () => withReplay(fixtures, 'off', endpoint => verifyIndex(endpoint, LOCAL_ORIGIN, index))
  const first = await run()
  const second = await run()
  if (first !== second) throw new Error('Replay bytes changed across restarts')
  console.log(`Matched ${index.size} replies across two starts, sha256 ${first}`)
}

async function checkRaw(fixtures, dirs) {
  const captures = readCaptures(dirs)
  const publicKey = firstPublicKey(captures)
  const eligible = captures.filter(({request, status}) => !isSessionError(request.pathname, status))
  const capturedBodies = new Set(eligible.filter(({method}) => method !== 'HEAD').map(({key}) => key))
  const comparable = eligible.filter(({key}) => capturedBodies.has(key))
  await withReplay(fixtures, 'off', async base => {
    for (const capture of comparable) {
      const answer = await replayRequest(base, capture.key, capture.method)
      const sent = scrubCapturedBody(captureBody(capture, 'sent'), capture, publicKey)
      const bytes = scrubCapturedBody(answer.bytes, capture, publicKey)
      compare(capture, {...answer, bytes}, sent)
    }
  })
  console.log(`Matched ${comparable.length} captured replies (${captures.length - comparable.length} omitted)`)
}

async function checkLatency(fixtures) {
  const {index} = loadFixtures(fixtures)
  const entries = [...index.values()].sort((a, b) => b.latencyMs - a.latencyMs).slice(0, 10)
  for (const mode of ['recorded', 'off']) {
    await withReplay(fixtures, mode, async base => {
      await request(base, '/__replay/version')
      for (const entry of entries) {
        const {elapsed, status} = await replayRequest(base, entry.key)
        if (status !== entry.status) throw new Error(`Status mismatch for ${entry.key}`)
        const minimum = mode === 'recorded' ? entry.latencyMs : 0
        if (elapsed < minimum || elapsed >= minimum + 250) {
          throw new Error(`${mode} latency for ${entry.key}: ${elapsed.toFixed(1)} ms outside [${minimum}, ${minimum + 250})`)
        }
      }
    })
  }
  console.log(`Matched latency bounds for ${entries.length} replies in recorded and off modes`)
}

async function checkMisses(base, expected) {
  if (!/^\d+$/.test(expected)) throw new Error('--expect-count must be a nonnegative integer')
  const {status, bytes} = await request(base, '/__replay/misses')
  if (status !== 200) throw new Error(`Miss counter returned HTTP ${status}`)
  const {count, items} = JSON.parse(bytes)
  if (count !== Number(expected)) {
    console.error(JSON.stringify(items, null, 2))
    throw new Error(`Expected ${expected} misses and stubs, got ${count}`)
  }
  console.log(`Misses and stubs: ${count}`)
}

async function main() {
  const {values, positionals} = parseArgs({allowPositionals: true, options: {
    fixtures: {type: 'string'},
    pass: {type: 'string', multiple: true, default: []},
    base: {type: 'string'},
    'expect-count': {type: 'string', default: '0'},
  }})
  const [command, dir] = positionals
  const fixtures = values.fixtures
  const base = values.base && new URL(values.base)
  if (base && (!['http:', 'https:'].includes(base.protocol) ||
      base.username || base.password || base.pathname !== '/' || base.search || base.hash)) {
    throw new Error('--base must be an HTTP(S) origin')
  }

  if (command === 'scan' && dir && positionals.length === 2) return console.log(`Scanned ${scanDirectory(dir)} fixture files`)
  if (positionals.length === 1) {
    if (command === 'replay' && fixtures) return checkReplay(fixtures, base?.origin)
    if (command === 'against-raw' && fixtures) return checkRaw(fixtures, values.pass)
    if (command === 'latency' && fixtures) return checkLatency(fixtures)
    if (command === 'misses' && base) return checkMisses(base.origin, values['expect-count'])
  }
  throw new Error('Use scan <dir>, replay --fixtures <dir> [--base <origin>], against-raw --fixtures <dir> --pass <p1> --pass <p2>, latency --fixtures <dir>, or misses --base <origin> [--expect-count <n>]')
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
