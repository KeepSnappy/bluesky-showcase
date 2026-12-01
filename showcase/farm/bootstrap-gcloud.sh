#!/usr/bin/env bash
set -euo pipefail
umask 077

# SHOWCASE_TOOLS_DIR is the test hook for the stub-gcloud test. Production leaves it unset.
tools_dir=${SHOWCASE_TOOLS_DIR:-/Volumes/FleetData/showcase/tools}
sdk_dir="$tools_dir/google-cloud-sdk"
config_dir="$tools_dir/gcloud-config-farm"
version=594.0.1
# SHA-256 of the versioned macOS arm64 archive from Google's two official hosts.
sha256=2e51f02d41d0d5f405e64f4db55f75dbc71de0c92ee4172c67a3d418427775a1
project=keepsnappy-showcase
zone=europe-west1-b
vm=showcase
account="showcase-farm@$project.iam.gserviceaccount.com"
os_user=sa_109445156451712156966

die() { printf '%s\n' "$*" >&2; exit 1; }
usage() {
  printf 'Usage: %s install | activate KEY_PATH | first-login | tunnel | start | ready | stop | status\n' "$0" >&2
  exit 2
}

install_sdk() (
  [[ $(uname -s) == Darwin && $(uname -m) == arm64 ]] || die 'Use the Apple silicon Mac runner.'
  mkdir -p "$tools_dir"
  lock="$tools_dir/.google-cloud-sdk-install"
  mkdir "$lock" || die "Another SDK installation owns $lock."
  trap 'rm -rf -- "$lock"' EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM

  if [[ -e $sdk_dir || -L $sdk_dir ]]; then
    [[ -x $sdk_dir/bin/gcloud && -f $sdk_dir/.showcase-archive-sha256 &&
      $(cat "$sdk_dir/.showcase-archive-sha256") == "$sha256" ]] ||
      die "Expected the pinned SDK at $sdk_dir. Move the existing installation aside and rerun install."
    printf 'Google Cloud CLI %s already installed at %s\n' "$version" "$sdk_dir"
    exit 0
  fi

  archive="google-cloud-cli-$version-darwin-arm.tar.gz"
  cd "$lock"
  curl --fail --silent --show-error --location --retry 3 --connect-timeout 10 --max-time 180 \
    --output "$archive" "https://storage.googleapis.com/cloud-sdk-release/$archive"
  printf '%s  %s\n' "$sha256" "$archive" | shasum -a 256 --check
  tar -xzf "$archive"
  [[ -x google-cloud-sdk/bin/gcloud ]] || die 'The verified archive lacks bin/gcloud.'
  printf '%s\n' "$sha256" > google-cloud-sdk/.showcase-archive-sha256
  mv google-cloud-sdk "$sdk_dir"
  printf 'Installed Google Cloud CLI %s at %s\n' "$version" "$sdk_dir"
)

private_config() {
  [[ ! -L $config_dir ]] || die "Expected a private directory at $config_dir."
  mkdir -p "$config_dir"
  chmod 0700 "$config_dir"
  export CLOUDSDK_CONFIG="$config_dir"
  unset CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE CLOUDSDK_AUTH_ACCESS_TOKEN \
    CLOUDSDK_AUTH_ACCESS_TOKEN_FILE CLOUDSDK_AUTH_IMPERSONATE_SERVICE_ACCOUNT
}

select_python() {
  local python=${CLOUDSDK_PYTHON:-}
  if [[ -z $python ]]; then
    python=$(command -v python3.14 || true)
    if [[ -z $python ]] && command -v uv >/dev/null; then
      python=$(uv --no-config python find --no-project --managed-python 3.14 2>/dev/null || true)
    fi
    python=${python:-python3}
  fi
  "$python" -c 'import sys; sys.exit(not ((3, 10) <= sys.version_info[:2] <= (3, 15)))' ||
    die 'Set CLOUDSDK_PYTHON to a local Python 3.10 through 3.15 interpreter.'
  export CLOUDSDK_PYTHON="$python"
}

wait_ready() {
  local remaining last='IAP SSH has not answered'
  local deadline=$((SECONDS + 360))
  while (( (remaining = deadline - SECONDS) > 1 )); do
    if last=$(/usr/bin/timeout -k 1 "$((remaining - 1))" "${cloud[@]}" "${ssh[@]}" \
      --command='sudo -n /usr/local/sbin/showcase-ready' 2>&1); then
      printf '%s\n' "$last"
      return 0
    fi
    remaining=$((deadline - SECONDS))
    (( remaining > 0 )) || break
    sleep "$((remaining < 10 ? remaining : 10))"
  done
  die "Showcase did not become ready in six minutes. Last probe: $last"
}

op=${1:-}
case "$op" in
  install) (( $# == 1 )) || usage; install_sdk; exit ;;
  activate) (( $# == 2 )) || usage ;;
  first-login|tunnel|start|ready|stop|status) (( $# == 1 )) || usage ;;
  *) usage ;;
esac

[[ -x $sdk_dir/bin/gcloud ]] || die "Run $0 install first."
select_python
private_config
cloud=("$sdk_dir/bin/gcloud" --quiet --configuration=default --project="$project")
if [[ $op == activate ]]; then
  # A fresh private CLOUDSDK_CONFIG has no configuration named default, and
  # gcloud will not set core/account in one that does not exist. Create it once;
  # the file test keeps a repeat activate (key rotation) from failing on create.
  # Not run through "${cloud[@]}": --configuration=default needs it to exist.
  if [[ ! -f $config_dir/configurations/config_default ]]; then
    "$sdk_dir/bin/gcloud" --quiet config configurations create default
  fi
  exec "${cloud[@]}" auth activate-service-account "$account" --key-file="$2"
fi
cloud+=(--account="$account")
ssh=(compute ssh "$vm" --zone="$zone" --tunnel-through-iap
  --ssh-key-file="$config_dir/showcase-oslogin" --ssh-flag='-oBatchMode=yes'
  --ssh-flag='-oConnectTimeout=10')

case "$op" in
  first-login)
    "${cloud[@]}" "${ssh[@]}" --command="test \"\$(id -un)\" = '$os_user'"
    printf 'sudo gpasswd -a %s showcase-reset\n' "$os_user"
    ;;
  tunnel)
    exec "${cloud[@]}" "${ssh[@]}" -- -N -o ExitOnForwardFailure=yes \
      -L 127.0.0.1:1987:/run/showcase-reset.sock
    ;;
  start|stop)
    exec "${cloud[@]}" compute instances "$op" "$vm" --zone="$zone"
    ;;
  status)
    exec "${cloud[@]}" compute instances describe "$vm" --zone="$zone" --format='value(status)'
    ;;
  ready)
    wait_ready
    ;;
esac
