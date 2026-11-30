#!/usr/bin/env bash
# catches: `bootstrap-gcloud.sh activate` failing on a fresh private CLOUDSDK_CONFIG
# ("Cannot set property in configuration [default], it does not exist")
# Runs against a stub gcloud that records its calls. It never runs real gcloud
# and never reads the key path it is given.
set -euo pipefail
cd "$(dirname "$0")"
script=$PWD/bootstrap-gcloud.sh
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT

tools="$tmp/tools"
mkdir -p "$tools/google-cloud-sdk/bin"
export CALLS="$tmp/calls"
export SHOWCASE_TOOLS_DIR="$tools"
export EXPECT_CONFIG="$tools/gcloud-config-farm"
printf '#!/bin/sh\nexit 0\n' > "$tmp/python"
chmod +x "$tmp/python"
export CLOUDSDK_PYTHON="$tmp/python"

# A fresh CLOUDSDK_CONFIG has no configuration named default. gcloud refuses to
# set a property (auth activate-service-account sets core/account) in a
# configuration that does not exist, and --configuration=default cannot create it.
cat > "$tools/google-cloud-sdk/bin/gcloud" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$CALLS"
[[ ${CLOUDSDK_CONFIG:-} == "$EXPECT_CONFIG" ]] || { echo "stub: wrong CLOUDSDK_CONFIG" >&2; exit 3; }
conf="$CLOUDSDK_CONFIG/configurations/config_default"
case " $* " in
  *' config configurations create default '*)
    if [[ -e $conf ]]; then
      echo 'ERROR: (gcloud.config.configurations.create) Cannot create configuration [default], it already exists.' >&2
      exit 1
    fi
    mkdir -p "${conf%/*}"
    : > "$conf"
    ;;
  *--configuration=default*)
    if [[ ! -e $conf ]]; then
      echo 'ERROR: (gcloud.auth.activate-service-account) Cannot set property in configuration [default], it does not exist.' >&2
      exit 1
    fi
    ;;
esac
STUB
chmod +x "$tools/google-cloud-sdk/bin/gcloud"

key="$tmp/never-read/key.json"
account=showcase-farm@keepsnappy-showcase.iam.gserviceaccount.com

fresh_activate() {
  bash "$script" activate "$key" || return 1
  [[ $(grep -c 'config configurations create default' "$CALLS") == 1 ]] || { echo 'expected one create call' >&2; return 1; }
  # The default configuration is created before the first call that needs it.
  [[ $(grep -n 'config configurations create default' "$CALLS" | head -1 | cut -d: -f1) == 1 ]] || { echo 'create must come first' >&2; return 1; }
  grep -q "auth activate-service-account $account --key-file=$key" "$CALLS" || { echo 'no activate call' >&2; return 1; }
  [[ -f $EXPECT_CONFIG/configurations/config_default ]]
}
repeat_activate() {
  : > "$CALLS"
  bash "$script" activate "$key" || return 1
  ! grep -q 'config configurations create' "$CALLS" &&
    grep -q 'auth activate-service-account' "$CALLS"
}
private_dir() { [[ $(stat -f '%Lp' "$EXPECT_CONFIG" 2>/dev/null || stat -c '%a' "$EXPECT_CONFIG") == 700 ]]; }

failures=0
record() {
  local name=$1
  shift
  if "$@"; then
    printf 'PASS: %s\n' "$name"
  else
    printf 'FAIL: %s\n' "$name" >&2
    failures=$((failures + 1))
  fi
}
record 'activate on a fresh private config creates the default configuration first' fresh_activate
record 'a second activate does not recreate the default configuration' repeat_activate
record 'the private config directory stays mode 0700' private_dir
if (( failures != 0 )); then exit 1; fi
printf 'PASS: bootstrap-gcloud activate works on a fresh and an existing config (stub gcloud)\n'
