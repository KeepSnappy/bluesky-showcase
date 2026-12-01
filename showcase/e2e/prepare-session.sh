#!/usr/bin/env bash
# Resets the Showcase fixture once per session, before `keepsnappy run`, never
# inside the measured command: signs the reader out by app link, POSTs the
# reset (SHOWCASE_RESET_URL, default http://127.0.0.1:1987/reset, expects 204),
# then signs the reader in by app link and waits for the Following feed.
#
# It drives the device through the same e2e config as the journey, so it picks
# the same device: E2E_IOS_DEVICE (plus SIMLOCK_IOS_DEVICE_SET for a Simlock
# lease) on iOS, E2E_ANDROID_SERIAL on Android. e2e's openLink also answers the
# iOS "Open in …?" prompt that a bare `simctl openurl` leaves on screen.
#
# SHOWCASE_RESET=0 signs in only: no sign-out, no reset.
#
# Usage: showcase/e2e/prepare-session.sh [ios|android]
set -euo pipefail

target=${1:-ios}
case $target in
  ios | android) ;;
  *) printf 'Usage: %s [ios|android]\n' "$0" >&2; exit 2 ;;
esac

here=$(cd "$(dirname "$0")" && pwd)
export E2E_TELEMETRY_DISABLED=1

exec npx --prefix "$here" e2e run \
  --config "$here/e2e.config.ts" \
  --target "$target" \
  --tag prepare \
  --retries 0 \
  --output .e2e-prepare
