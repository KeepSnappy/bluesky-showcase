#!/usr/bin/env bash
set -euo pipefail

if (( EUID != 0 )); then
  echo "Run with sudo on the Showcase VM." >&2
  exit 1
fi

exec 8>/run/lock/showcase-operation.lock
flock -n 8 || { echo 'FAIL: another Showcase operation holds the lock' >&2; exit 75; }
exec 9>/run/lock/showcase.lock
flock -n 9 || { echo 'FAIL: another Showcase operation holds the lock' >&2; exit 75; }
restore_stack() {
  local status=$?
  trap - EXIT
  systemctl stop showcase-verify.service || status=1
  # Stack start can pull in the installer. Keep resets out with fd 8 alone.
  exec 9>&-
  systemctl start showcase-stack.service || status=1
  if (( status == 0 )); then
    echo 'PASS: both normalized snapshots match for the four journeys'
  else
    echo 'FAIL: see the verification output and service journals' >&2
  fi
  exit "$status"
}
trap restore_stack EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

echo 'Normalized timestamps: indexedAt (indexing time), fixture actor createdAt (signup time)'
printf 'VM CPU cores: %s\n' "$(nproc)"
free -m
systemctl stop showcase-stack.service
verify_failed=0
if ! systemctl start showcase-verify.service; then
  verify_failed=1
fi
invocation=$(systemctl show --property=InvocationID --value showcase-verify.service)
if [[ -z $invocation || $invocation == 00000000000000000000000000000000 ]]; then
  journalctl -u showcase-verify.service -n 50 --no-pager
  exit 1
fi
journalctl --sync
log=$(journalctl "_SYSTEMD_INVOCATION_ID=$invocation" --no-pager --output=cat)
printf '%s\n' "$log"
evidence=$(sed -n 's/^Snapshots in \(\/var\/lib\/showcase-evidence\/run-[[:alnum:]]*\)\. Raw equality: .*/\1/p' <<<"$log")
if [[ -n $evidence ]]; then
  diff -u "$evidence/reset-1.normalized.json" "$evidence/reset-2.normalized.json"
fi
[[ -n $evidence && $verify_failed == 0 ]]
