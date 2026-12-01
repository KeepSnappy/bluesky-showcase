// catches: a recording window can start the VM without the lead's GO
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test} from 'node:test'
import {fileURLToPath} from 'node:url'

import {assertCoverage} from '../window-captures.js'

const windowScript = fileURLToPath(new URL('../record-window.sh', import.meta.url))

test('rejects a missing or malformed GO before calling the farm', t => {
  const root = mkdtempSync(join(tmpdir(), 'replay-window-'))
  t.after(() => rmSync(root, {recursive: true, force: true}))
  const marker = join(root, 'farm-called')
  const farm = join(root, 'bootstrap-gcloud.sh')
  writeFileSync(farm, 'printf "%s\\n" "$*" >>"$FARM_MARKER"\n')

  for (const flags of [[], ['--go'], ['--go', 'wrong']]) {
    const result = spawnSync('bash', ['-c', `
      source "$1"
      farm=$2
      shift 2
      # Record entry into the VM path without running lockf or any devices.
      exec() { bash "$farm" start; }
      main "$@"
    `, 'test', windowScript, farm, ...flags, join(root, 'out')], {
      encoding: 'utf8', env: {...process.env, FARM_MARKER: marker},
    })
    assert.equal(result.status, 2, result.stderr)
    assert.match(result.stderr, /--go W095-REPLAY-GO/)
    assert.equal(existsSync(marker), false)
  }
})

test('rejects a build with the VM host even when the recorder host is also present', t => {
  const root = mkdtempSync(join(tmpdir(), 'replay-window-'))
  t.after(() => rmSync(root, {recursive: true, force: true}))
  const app = join(root, 'Showcase.app')
  const apk = join(root, 'showcase.apk')
  mkdirSync(app)
  mkdirSync(join(root, 'assets'))
  writeFileSync(join(app, 'main.jsbundle'), 'http://127.0.0.1:8787')
  const androidBundle = join(root, 'assets/index.android.bundle')
  const run = text => {
    writeFileSync(androidBundle, text)
    rmSync(apk, {force: true})
    const zip = spawnSync('zip', ['-q', apk, 'assets/index.android.bundle'], {cwd: root})
    assert.equal(zip.status, 0)
    return spawnSync('bash', ['-c', 'source "$1"; APP_IOS=$2 APP_ANDROID=$3 check_recording_bundles',
      'test', windowScript, app, apk], {encoding: 'utf8'})
  }

  const good = run('http://127.0.0.1:8787')
  assert.equal(good.status, 0, good.stderr)
  const bad = run('http://127.0.0.1:8787 https://showcase.keepsnappy.com')
  assert.equal(bad.status, 1)
  assert.match(bad.stderr, /Android must bake the recorder host/)
})

test('requires 50 distinct keys and successful captures of the main routes', () => {
  const entries = Array.from({length: 47}, (_, i) => ({key: `GET /img/${i} anon `, status: 200}))
  entries.push(
    {key: 'POST /xrpc/com.atproto.server.createSession anon ', status: 200},
    {key: 'GET /xrpc/app.bsky.feed.getTimeline auth limit=8', status: 200},
    {key: 'GET /xrpc/app.bsky.actor.searchActorsTypeahead auth q=a', status: 200},
  )
  assert.throws(() => assertCoverage([...entries.slice(1), entries[1]]), /49 distinct keys/)
  assert.throws(() => assertCoverage([...entries.slice(0, -1), {...entries.at(-1), status: 500}]), /no successful.*searchActorsTypeahead/)
  assert.doesNotThrow(() => assertCoverage(entries))
})

test('checks for TERMINATED and reports failure after at most three stop attempts', t => {
  const root = mkdtempSync(join(tmpdir(), 'replay-window-'))
  t.after(() => rmSync(root, {recursive: true, force: true}))
  const farm = join(root, 'bootstrap-gcloud.sh')
  const marker = join(root, 'farm-called')
  writeFileSync(farm, `
    printf '%s\\n' "$1" >>"$FARM_MARKER"
    if [[ "$1" == status ]]; then printf '%s\\n' "$FAKE_STATE"; fi
  `)
  const run = state => {
    rmSync(marker, {force: true})
    const result = spawnSync('bash', ['-c', `
      source "$1"
      farm=$2
      sleep() { SECONDS=$((SECONDS + 90)); }
      stop_vm
    `, 'test', windowScript, farm], {
      encoding: 'utf8', env: {...process.env, FARM_MARKER: marker, FAKE_STATE: state},
    })
    return {result, calls: readFileSync(marker, 'utf8').trim().split('\n')}
  }

  const stopped = run('TERMINATED')
  assert.equal(stopped.result.status, 0)
  assert.deepEqual(stopped.calls, ['stop', 'status'])
  const running = run('RUNNING')
  assert.equal(running.result.status, 3)
  assert.match(running.result.stderr, /VM NOT STOPPED/)
  assert.equal(running.calls.filter(call => call === 'stop').length, 3)
})

test('rejects a CI lock that became held after a successful check', t => {
  const root = mkdtempSync(join(tmpdir(), 'replay-window-'))
  t.after(() => rmSync(root, {recursive: true, force: true}))
  const result = spawnSync('bash', ['-c', `
    source "$1"
    ci_lock="$2/ci.lock"
    uptime() { printf '%s\\n' '20:00 load averages: 1.00 2.00 3.00'; }
    lockf() { return 1; }
    check_ci_idle
    touch "$ci_lock"
    check_ci_idle
    printf '%s\\n' 'journey would continue'
  `, 'test', windowScript, root], {encoding: 'utf8'})
  assert.equal(result.status, 1)
  assert.match(result.stderr, /CI lock is held/)
  assert.doesNotMatch(result.stdout, /journey would continue/)
})
