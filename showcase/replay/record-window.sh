#!/usr/bin/env bash
# Run only during the approved Showcase recording window.
set -euo pipefail

replay_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
repo=$(cd "$replay_dir/../.." && pwd -P)
showcase=/Volumes/FleetData/showcase
farm="$repo/showcase/farm/bootstrap-gcloud.sh"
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

check_ci_idle() {
  local load
  load=$(LC_ALL=C uptime | awk -F 'load averages?: ' '{split($2, fields, /[ ,]+/); print fields[1]}')
  awk -v load="$load" 'BEGIN {exit !(load ~ /^[0-9]+([.][0-9]+)?$/ && load <= 20)}' ||
    die "Expected 1-minute load at most 20, got ${load:-unknown}"
  if [[ -e "$ci_lock" ]]; then
    lockf -kn -t 0 "$ci_lock" true || die "CI lock is held: $ci_lock"
  fi
}

local_preflight() {
  local out=$1
  check_ci_idle
  command -v lsof >/dev/null || die 'lsof is required to check port 8787'
  if port_listens 8787; then die 'Port 8787 is already in use'; fi
  [[ ! -e "$out" && ! -L "$out" ]] || die "Output already exists: $out"
  (cd "$repo" && nice -n 15 node --test --test-concurrency=2 showcase/replay/test/*.test.js)
}

check_bundle_host() {
  local bundle=$1 label=$2 recording upstream
  recording=$(LC_ALL=C grep -aFc '127.0.0.1:8787' "$bundle") || [[ $? == 1 ]] || return 1
  upstream=$(LC_ALL=C grep -aFc 'showcase.keepsnappy.com' "$bundle") || [[ $? == 1 ]] || return 1
  printf '%s bundle host counts (recorder %s, VM %s)\n' "$label" "$recording" "$upstream"
  [[ "$recording" -gt 0 && "$upstream" == 0 ]] ||
    die "$label must bake the recorder host 127.0.0.1:8787 and contain no VM host"
}

check_recording_bundles() (
  local tmp
  check_bundle_host "$APP_IOS/main.jsbundle" iOS
  tmp=$(mktemp -d "${TMPDIR:-/tmp}/showcase-recording-bundle.XXXXXXXX")
  trap 'rm -f -- "$tmp/bundle"; rmdir -- "$tmp"' EXIT
  unzip -p "$APP_ANDROID" assets/index.android.bundle >"$tmp/bundle"
  check_bundle_host "$tmp/bundle" Android
)

require_head() {
  local dir=$1 expected=$2 actual
  actual=$(git -C "$dir" rev-parse --verify HEAD)
  [[ "$actual" == "$expected" ]] || die "$dir HEAD is $actual, expected $expected"
  git -C "$dir" diff --quiet HEAD -- || die "Tracked files differ from HEAD in $dir"
}

journey_preflight() {
  require_head "$showcase/wt-e2e" "$1"
  require_head "$showcase/wt-wdio" "$2"
  [[ -x "$e2e_dir/node_modules/.bin/e2e" && -x "$wdio_dir/node_modules/.bin/wdio" ]] ||
    die 'The PR #8 and #9 journey checkouts must have their tools installed'
  [[ -f "$wdio_dir/wdio.ios.conf.js" && -f "$wdio_dir/wdio.android.conf.js" ]] ||
    die 'Expected both local WDIO configs'
  node "$replay_dir/e2e-journey.js" "$showcase/wt-e2e" --check-only
}

e2e_run() {
  local target=$1 output=$2
  shift 2
  (cd "$e2e_dir" && E2E_TELEMETRY_DISABLED=1 nice -n 15 node_modules/.bin/e2e run \
    --config "$e2e_dir/e2e.config.ts" --target "$target" --retries 0 --output "$output" "$@")
}

e2e_journey() {
  nice -n 15 node "$replay_dir/e2e-journey.js" "$showcase/wt-e2e" "$1" "$2"
}

wdio_run() {
  local target=$1 spec=$2 output=$3
  (cd "$wdio_dir" && WDIO_SPEC="$spec" WDIO_STEPS_OUT="$output" nice -n 15 \
    node_modules/.bin/wdio run "wdio.$target.conf.js")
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

ios_sim() {
  xcrun simctl --set "$SIMLOCK_IOS_DEVICE_SET" "$@"
}

terminate_ios() {
  local error
  if ! error=$(ios_sim terminate "$SIMULATOR_UDID" "$bundle_id" 2>&1) &&
      [[ "$error" != *'found nothing to terminate'* ]]; then
    die "Cannot terminate iOS Showcase: $error"
  fi
}

fresh_android() {
  local installed
  installed=$(adb -s "$ANDROID_SERIAL" shell pm list packages "$bundle_id")
  if printf '%s\n' "$installed" | tr -d '\r' | grep -Fxq "package:$bundle_id"; then
    adb -s "$ANDROID_SERIAL" uninstall "$bundle_id"
  fi
  adb -s "$ANDROID_SERIAL" install "$APP_ANDROID"
}

wait_bounded() {
  local pid=$1 deadline=$((SECONDS + $2))
  while kill -0 "$pid" 2>/dev/null; do
    if (( SECONDS >= deadline )); then
      kill -KILL "$pid" 2>/dev/null || true
      wait "$pid" 2>/dev/null || true
      return 124
    fi
    sleep 1
  done
  wait "$pid"
}

stop_recorder() {
  local pid=$recorder_pid result=0
  control stop --max-time 2 >/dev/null 2>&1 || kill -TERM "$pid" 2>/dev/null || true
  wait_bounded "$pid" 60 || result=$?
  recorder_pid=''
  return "$result"
}

stop_vm() {
  local attempt=0 state=unknown remaining timeout
  local deadline=$((SECONDS + 300)) next_stop=$SECONDS
  while (( (remaining = deadline - SECONDS) > 1 )); do
    if (( attempt < 3 && SECONDS >= next_stop )); then
      attempt=$((attempt + 1))
      next_stop=$((SECONDS + 90))
      timeout=$((remaining < 30 ? remaining - 1 : 29))
      /usr/bin/timeout -k 1 "$timeout" bash "$farm" stop ||
        printf 'Showcase VM stop attempt %d did not complete successfully\n' "$attempt" >&2
      continue
    fi

    timeout=$((remaining < 11 ? remaining - 1 : 10))
    if state=$(/usr/bin/timeout -k 1 "$timeout" bash "$farm" status) &&
        [[ "$state" == TERMINATED ]]; then
      printf '%s\n' 'Showcase VM state: TERMINATED'
      return 0
    fi
    remaining=$((deadline - SECONDS))
    if (( remaining > 0 )); then sleep "$((remaining < 5 ? remaining : 5))"; fi
  done
  printf '%s\n' 'VM NOT STOPPED: could not confirm TERMINATED within 5 minutes' >&2
  return 3
}

cleanup() {
  local result=$?
  trap - EXIT
  trap '' HUP INT TERM
  if [[ -n "$recorder_pid" ]] && ! stop_recorder; then
    printf '%s\n' 'Recorder did not stop cleanly' >&2
    if [[ "$result" == 0 ]]; then result=1; fi
  fi
  if [[ -n "$tunnel_pid" ]]; then
    # The tunnel was launched as its own job so its SSH child closes too.
    kill -TERM -- "-$tunnel_pid" 2>/dev/null || true
    wait_bounded "$tunnel_pid" 5 2>/dev/null || true
  fi
  if [[ "$vm_start_attempted" == yes ]] && ! stop_vm; then
    result=3
  fi
  exit "$result"
}

run_window() {
  local out=$1 go=${2:-} e2e_head=$3 wdio_head=$4 pass pass_dir log booted
  require_go "$go"
  # The EXIT trap also runs after this function returns.
  recorder_pid='' tunnel_pid='' vm_start_attempted=no
  journey_preflight "$e2e_head" "$wdio_head"
  local_preflight "$out"
  : "${SIMULATOR_UDID:?Set SIMULATOR_UDID}" "${SIMLOCK_IOS_DEVICE_SET:?Set SIMLOCK_IOS_DEVICE_SET}"
  : "${ANDROID_SERIAL:?Set ANDROID_SERIAL}" "${APP_IOS:?Set APP_IOS}" "${APP_ANDROID:?Set APP_ANDROID}"
  [[ -d "$SIMLOCK_IOS_DEVICE_SET" && -d "$APP_IOS" && -f "$APP_ANDROID" ]] ||
    die 'Expected an existing iOS device set, simulator .app, and Android APK'
  check_recording_bundles
  booted=$(xcrun simctl --set "$SIMLOCK_IOS_DEVICE_SET" list devices booted -j |
    jq -r --arg udid "$SIMULATOR_UDID" '.devices[][] | select(.udid == $udid) | .udid')
  [[ "$booted" == "$SIMULATOR_UDID" ]] || die 'The leased simulator is not booted'
  loopback --fail "http://127.0.0.1:${APPIUM_PORT:-4767}/status" |
    jq -e '.value.ready == true' >/dev/null || die 'Appium is not ready'
  adb -s "$ANDROID_SERIAL" reverse tcp:8787 tcp:8787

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
  trap 'exit 129' HUP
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
    check_ci_idle
    pass_dir="$out/pass$pass"
    log="$out/pass$pass.recorder.log"
    if ios_sim get_app_container "$SIMULATOR_UDID" "$bundle_id" >/dev/null 2>&1; then
      ios_sim uninstall "$SIMULATOR_UDID" "$bundle_id"
    fi
    fresh_android
    reset_vm
    nice -n 15 node "$replay_dir/record.js" --upstream https://showcase.keepsnappy.com \
      --listen 127.0.0.1:8787 --out "$pass_dir" >"$log" 2>&1 &
    recorder_pid=$!
    wait_for_recorder

    control 'tag?name=ios-fresh'
    ios_sim install "$SIMULATOR_UDID" "$APP_IOS"
    ios_sim launch "$SIMULATOR_UDID" "$bundle_id"
    sleep 20

    # Same prepare command as PR #8's wrapper, with output directed outside its checkout.
    control 'tag?name=ios-prepare'
    e2e_run ios "$pass_dir/ios-prepare" --tag prepare
    control 'tag?name=ios-e2e'
    e2e_journey ios "$pass_dir/ios-e2e"
    control 'tag?name=ios-wdio'
    wdio_run ios ./specs/prepare-session.e2e.js "$pass_dir/ios-wdio-prepare.jsonl"
    wdio_run ios ./specs/feed-tour.e2e.js "$pass_dir/ios-wdio.jsonl"

    terminate_ios
    control 'tag?name=android-prepare'
    e2e_run android "$pass_dir/android-prepare" --tag prepare
    control 'tag?name=android-e2e'
    e2e_journey android "$pass_dir/android-e2e"

    # Prepare signs out, resets the VM, then signs in. Only the access token
    # from that sign-in can be used by the extras.
    control 'tag?name=extras-prepare'
    e2e_run android "$pass_dir/extras-prepare" --tag prepare
    terminate_ios
    adb -s "$ANDROID_SERIAL" shell am force-stop "$bundle_id"
    check_ci_idle
    control 'tag?name=extras'
    control extras --max-time 300 | jq -e '.failed == 0' >/dev/null || die "A recorder extra failed. See $log"
    stop_recorder || die "Recorder did not stop cleanly. See $log"
    if grep -q '^RECORD ERROR ' "$log"; then die "Recorder errors. See $log"; fi
    if [[ "$pass" == 1 ]]; then
      node "$replay_dir/window-captures.js" coverage "$pass_dir"
    fi
  done
  node "$replay_dir/window-captures.js" no-stale-tokens "$out/pass1" "$out/pass2"
}

main() {
  local check_only=no out parent go='' e2e_head='' wdio_head=''
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --check-only) check_only=yes; shift ;;
      --go) require_go "${2:-}"; go=$2; shift 2 ;;
      --e2e-head) e2e_head=${2:?Missing --e2e-head SHA}; shift 2 ;;
      --wdio-head) wdio_head=${2:?Missing --wdio-head SHA}; shift 2 ;;
      --*) die "Unknown option: $1" ;;
      *) break ;;
    esac
  done
  if [[ "$check_only" == no ]]; then require_go "$go"; fi
  [[ "$e2e_head" =~ ^[0-9a-f]{40}$ && "$wdio_head" =~ ^[0-9a-f]{40}$ ]] ||
    die 'Pass full commit SHAs with --e2e-head and --wdio-head'
  if [[ "$check_only" == yes && $# == 0 ]]; then
    set -- "${TMPDIR:-/tmp}/keepsnappy-replay-check-$$"
  fi
  [[ $# == 1 ]] || die "Usage: $0 [--check-only | --go <lead-token>] --e2e-head <sha> --wdio-head <sha> <outDir>"
  [[ -n "$1" && "${1%/}" != '' ]] || die 'Expected a new output directory'
  out=${1%/}
  if [[ "$out" != /* ]]; then out="$PWD/$out"; fi
  parent=$(cd "$(dirname "$out")" && pwd -P) || die 'Output parent must exist'
  out="$parent/$(basename "$out")"
  if git -C "$parent" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    die 'Put the private capture outside Git checkouts'
  fi
  if [[ "$check_only" == yes ]]; then
    journey_preflight "$e2e_head" "$wdio_head"
    local_preflight "$out"
    printf 'Recording local preflight passed (e2e %s, wdio %s)\n' "$e2e_head" "$wdio_head"
    return
  fi
  # The positional parameters belong to the child shell.
  # shellcheck disable=SC2016
  exec lockf -k -t 0 "$fixture_lock" bash -c 'source "$1"; run_window "$2" "$3" "$4" "$5"' \
    bash "$replay_dir/record-window.sh" "$out" "$go" "$e2e_head" "$wdio_head"
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then main "$@"; fi
