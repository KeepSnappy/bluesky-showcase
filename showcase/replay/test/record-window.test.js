// catches: a recording window can start the VM without the lead's GO
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {existsSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test} from 'node:test'
import {fileURLToPath} from 'node:url'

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
