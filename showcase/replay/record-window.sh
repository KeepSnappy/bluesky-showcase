#!/usr/bin/env bash
# Run only during the approved Showcase recording window.
set -euo pipefail

replay_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
repo=$(cd "$replay_dir/../.." && pwd -P)
showcase=/Volumes/FleetData/showcase
farm="$showcase/social-app/showcase/farm/bootstrap-gcloud.sh"
e2e_dir="$showcase/wt-e2e/showcase/e2e"
wdio_dir="$showcase/wt-wdio/showcase/wdio"
ci_lock=/tmp/keepsnappy-ci-local.lock
fixture_lock="$showcase/fixture.lock"
record_base=http://127.0.0.1:8787
reset_base=http://127.0.0.1:1987
bundle_id=com.keepsnappy.showcase

require_go() {
  if [[ ! "$1" =~ ^W095-REPLAY-GO-[0-9]{8}-[0-9]{4}$ ]]; then
    printf '%s\n' 'Missing or invalid --go W095-REPLAY-GO-<yyyymmdd-hhmm> from the lead' >&2
    exit 2
  fi
}

die() { printf '%s\n' "$*" >&2; exit 1; }

loopback() {
  curl --noproxy 127.0.0.1 --silent --show-error --max-time 40 "$@"
}

port_listens() {
  lsof -nP -iTCP:"$1" -sTCP:LISTEN -t | grep -q .
}

local_preflight() {
  local out=$1 load
  load=$(LC_ALL=C uptime | awk -F 'load averages?: ' '{split($2, fields, /[ ,]+/); print fields[1]}')
  awk -v load="$load" 'BEGIN {exit !(load ~ /^[0-9]+([.][0-9]+)?$/ && load <= 20)}' ||
    die "Expected 1-minute load at most 20, got ${load:-unknown}"
  command -v lsof >/dev/null || die 'lsof is required to check port 8787'
  if port_listens 8787; then die 'Port 8787 is already in use'; fi
  if [[ -e "$ci_lock" ]]; then
    lockf -kn -t 0 "$ci_lock" true || die "CI lock is held: $ci_lock"
  fi
  [[ ! -e "$out" && ! -L "$out" ]] || die "Output already exists: $out"
  (cd "$repo" && nice -n 15 node --test --test-concurrency=2 showcase/replay/test/*.test.js)
}

# PR #8 has shared down-flings and separate per-platform up-flings.
# A zero in either count selects calibration for that platform.
journey_for() {
  node --input-type=module - "$e2e_dir/tests/feed-tour.e2e.ts" "$1" <<'JS'
import {readFileSync} from 'node:fs'

const [, , file, platform] = process.argv
const text = readFileSync(file, 'utf8')
function counts(name, fields) {
  const block = new RegExp(`^const ${name} = \\{([^}]+)\\}`, 'm').exec(text)?.[1] ?? ''
  return fields.map(field => {
    const value = new RegExp(`\\b${field}\\s*:\\s*(\\d+)\\s*(?:,|$)`).exec(block)?.[1]
    if (value === undefined) throw new Error(`Missing ${name}.${field} in ${file}`)
    return Number(value)
  })
}
const swipes = [...counts('FLINGS', ['end', 'top']),
  ...counts(platform.toUpperCase() + '_TOP_FLINGS', ['feed', 'thread', 'profile', 'media'])]
console.log(swipes.includes(0) ? 'calibrate' : 'feed-tour')
JS
}

e2e_run() {
  local target=$1 output=$2
  shift 2
  (cd "$e2e_dir" && E2E_TELEMETRY_DISABLED=1 nice -n 15 node_modules/.bin/e2e run \
    --config "$e2e_dir/e2e.config.ts" --target "$target" --retries 0 --output "$output" "$@")
}

e2e_journey() {
  local target=$1 name=$2 output=$3
  if [[ "$name" == calibrate ]]; then
    e2e_run "$target" "$output" --tag calibrate
  else
    e2e_run "$target" "$output" --strict-cache --exclude-tag prepare,calibrate
  fi
}

wdio_run() {
  local spec=$1 output=$2
  (cd "$wdio_dir" && WDIO_SPEC="$spec" WDIO_STEPS_OUT="$output" nice -n 15 \
    node_modules/.bin/wdio run wdio.ios.conf.js)
}

control() {
  local route=$1
  shift
  loopback --fail -X POST "$record_base/__record/$route" "$@"
}

wait_for_recorder() {
  local ready attempt
  for ((attempt = 0; attempt < 30; attempt++)); do
    kill -0 "$recorder_pid" 2>/dev/null || die 'Recorder exited before it became ready'
    if ready=$(loopback --fail --max-time 1 "$record_base/__record/ready" 2>/dev/null) &&
        [[ "$ready" == ok ]]; then return; fi
    sleep 1
  done
  die 'Recorder did not become ready'
}

wait_for_tunnel() {
  local attempt
  for ((attempt = 0; attempt < 30; attempt++)); do
    kill -0 "$tunnel_pid" 2>/dev/null || die 'Reset tunnel exited before it became ready'
    if port_listens 1987; then return; fi
    sleep 1
  done
  die 'Reset tunnel did not become ready'
}

reset_vm() {
  local status
  status=$(loopback --max-time 120 --output /dev/null --write-out '%{http_code}' \
    -X POST -H 'X-Showcase-Reset: 1' "$reset_base/reset")
  [[ "$status" == 204 ]] || die "VM reset returned HTTP $status"
}

cleanup() {
  local result=$?
  trap - EXIT INT TERM
  if [[ -n "$recorder_pid" ]]; then
    control stop >/dev/null 2>&1 || kill "$recorder_pid" 2>/dev/null || true
    wait "$recorder_pid" || true
  fi
  if [[ -n "$tunnel_pid" ]]; then
    # The tunnel was launched as its own job so its SSH child closes too.
    kill -TERM -- "-$tunnel_pid" 2>/dev/null || true
    wait "$tunnel_pid" 2>/dev/null || true
  fi
  if [[ "$vm_start_attempted" == yes ]] && ! bash "$farm" stop; then
    printf '%s\n' 'Failed to stop the Showcase VM' >&2
    result=1
  fi
  exit "$result"
}

run_window() {
  local out=$1 ios_journey android_journey pass pass_dir log booted e2e_head wdio_head
  local go=${2:-}
  require_go "$go"
  # The EXIT trap also runs after this function returns.
  recorder_pid='' tunnel_pid='' vm_start_attempted=no
  local_preflight "$out"
  : "${SIMULATOR_UDID:?Set SIMULATOR_UDID}" "${SIMLOCK_IOS_DEVICE_SET:?Set SIMLOCK_IOS_DEVICE_SET}"
  : "${ANDROID_SERIAL:?Set ANDROID_SERIAL}" "${APP_IOS:?Set APP_IOS}" "${APP_ANDROID:?Set APP_ANDROID}"
  [[ -d "$SIMLOCK_IOS_DEVICE_SET" && -d "$APP_IOS" && -f "$APP_ANDROID" ]] ||
    die 'Expected an existing iOS device set, simulator .app, and Android APK'
  [[ -x "$e2e_dir/node_modules/.bin/e2e" && -x "$wdio_dir/node_modules/.bin/wdio" ]] ||
    die 'The PR #8 and #9 journey checkouts must have their tools installed'
  ios_journey=$(journey_for ios)
  android_journey=$(journey_for android)
  e2e_head=$(git -C "$e2e_dir" rev-parse --verify HEAD)
  wdio_head=$(git -C "$wdio_dir" rev-parse --verify HEAD)
  booted=$(xcrun simctl --set "$SIMLOCK_IOS_DEVICE_SET" list devices booted -j |
    jq -r --arg udid "$SIMULATOR_UDID" '.devices[][] | select(.udid == $udid) | .udid')
  [[ "$booted" == "$SIMULATOR_UDID" ]] || die 'The leased simulator is not booted'
  loopback --fail "http://127.0.0.1:${APPIUM_PORT:-4767}/status" |
    jq -e '.value.ready == true' >/dev/null || die 'Appium is not ready'
  adb -s "$ANDROID_SERIAL" reverse tcp:8787 tcp:8787
  adb -s "$ANDROID_SERIAL" install -r "$APP_ANDROID"

  export SIMULATOR_UDID SIMLOCK_IOS_DEVICE_SET ANDROID_SERIAL
  export E2E_IOS_DEVICE="$SIMULATOR_UDID" E2E_ANDROID_SERIAL="$ANDROID_SERIAL"
  export SHOWCASE_RESET_URL="$reset_base/reset"
  umask 077
  mkdir "$out"
  {
    printf 'go   %s\n' "$go"
    printf 'e2e  %s\n' "$e2e_head"
    printf 'wdio %s\n' "$wdio_head"
  } > "$out/heads.txt"

  trap cleanup EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  vm_start_attempted=yes
  bash "$farm" start
  bash "$farm" ready
  if ! port_listens 1987; then
    set -m
    bash "$farm" tunnel >"$out/tunnel.log" 2>&1 &
    tunnel_pid=$!
    set +m
    wait_for_tunnel
  fi

  for pass in 1 2; do
    pass_dir="$out/pass$pass"
    log="$out/pass$pass.recorder.log"
    reset_vm
    nice -n 15 node "$replay_dir/record.js" --upstream https://showcase.keepsnappy.com \
      --listen 127.0.0.1:8787 --out "$pass_dir" >"$log" 2>&1 &
    recorder_pid=$!
    wait_for_recorder

    control 'tag?name=ios-fresh'
    if xcrun simctl --set "$SIMLOCK_IOS_DEVICE_SET" get_app_container "$SIMULATOR_UDID" "$bundle_id" >/dev/null 2>&1; then
      xcrun simctl --set "$SIMLOCK_IOS_DEVICE_SET" uninstall "$SIMULATOR_UDID" "$bundle_id"
    fi
    xcrun simctl --set "$SIMLOCK_IOS_DEVICE_SET" install "$SIMULATOR_UDID" "$APP_IOS"
    xcrun simctl --set "$SIMLOCK_IOS_DEVICE_SET" launch "$SIMULATOR_UDID" "$bundle_id"
    sleep 20

    # Same prepare command as PR #8's wrapper, with output directed outside its checkout.
    control 'tag?name=ios-prepare'
    e2e_run ios "$pass_dir/ios-prepare" --tag prepare
    control 'tag?name=ios-e2e'
    e2e_journey ios "$ios_journey" "$pass_dir/ios-e2e"
    control 'tag?name=ios-wdio'
    wdio_run ./specs/prepare-session.e2e.js "$pass_dir/ios-wdio-prepare.jsonl"
    wdio_run ./specs/feed-tour.e2e.js "$pass_dir/ios-wdio.jsonl"

    control 'tag?name=android-prepare'
    e2e_run android "$pass_dir/android-prepare" --tag prepare
    control 'tag?name=android-e2e'
    e2e_journey android "$android_journey" "$pass_dir/android-e2e"

    control 'tag?name=extras'
    control extras --max-time 300 | jq -e '.failed == 0' >/dev/null || die "A recorder extra failed. See $log"
    control stop
    wait "$recorder_pid"
    recorder_pid=''
    if grep -q '^RECORD ERROR ' "$log"; then die "Recorder errors. See $log"; fi
  done
}

main() {
  local check_only=no out parent go=''
  if [[ "${1:-}" == --check-only ]]; then
    check_only=yes
    shift
  fi
  if [[ "$check_only" == no ]]; then
    if [[ "${1:-}" == --go ]]; then
      go=${2:-}
      require_go "$go"
      shift 2
    else
      require_go ''
    fi
  fi
  [[ $# == 1 ]] || die "Usage: $0 [--check-only | --go <lead-token>] <outDir>"
  [[ -n "$1" && "${1%/}" != '' ]] || die 'Expected a new output directory'
  out=${1%/}
  if [[ "$out" != /* ]]; then out="$PWD/$out"; fi
  if [[ "$check_only" == yes ]]; then
    local_preflight "$out"
    printf '%s\n' 'Recording local preflight passed'
    return
  fi
  parent=$(cd "$(dirname "$out")" && pwd -P) || die 'Output parent must exist'
  out="$parent/$(basename "$out")"
  if git -C "$parent" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    die 'Put the private capture outside Git checkouts'
  fi
  # The positional parameters belong to the child shell.
  # shellcheck disable=SC2016
  exec lockf -k -t 0 "$fixture_lock" bash -c 'source "$1"; run_window "$2" "$3"' \
    bash "$replay_dir/record-window.sh" "$out" "$go"
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then main "$@"; fi
