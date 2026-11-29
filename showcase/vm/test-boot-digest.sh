#!/usr/bin/env bash
# catches: a preinstalled VM serving the previous release after metadata changes
set -euo pipefail
cd "$(dirname "$0")"
startup=${1:-startup.sh}
tmp=$(mktemp -d)
server_pid=
cleanup() {
  if [[ -n $server_pid ]]; then
    kill "$server_pid" 2>/dev/null || true
    wait "$server_pid" 2>/dev/null || true
    printf 'Stopped fake metadata/PDS server PID %s\n' "$server_pid"
  fi
  rm -rf -- "$tmp"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
export FIXTURE="$tmp"
root="$tmp/opt/showcase"
old=$(printf '0%.0s' {1..64})
mkdir -p "$root/releases/$old" "$root/node/bin" "$root/pnpm-11.28.5/bin" \
  "$tmp"/{run/lock,usr/local/sbin,etc/caddy,etc/sudoers.d,etc/systemd/system,etc/postgresql/14/main} \
  "$tmp"/{archive/dev-env,archive/showcase/vm,http/fixture}
ln -s "$root/releases/$old" "$root/current"
touch "$root/packages-noble" "$tmp/etc/postgresql/14/main/postgresql.conf"
printf '%s\n' 'ID=ubuntu' 'VERSION_CODENAME=noble' > "$tmp/etc/os-release"
printf '#!/bin/sh\necho v24.22.1\n' > "$root/node/bin/node"
printf '#!/bin/sh\necho 11.28.5\n' > "$root/pnpm-11.28.5/bin/pnpm"
chmod +x "$root/node/bin/node" "$root/pnpm-11.28.5/bin/pnpm"
printf '%s\n' '{"devEngines":{"runtime":{"version":"^24.22.1"},"packageManager":{"version":"11.28.5"}}}' > "$tmp/archive/package.json"
cp "$tmp/archive/package.json" "$tmp/archive/dev-env/package.json"
cp ./*.service ./showcase-reset.socket ./showcase-reset ./Caddyfile "$tmp/archive/showcase/vm/"
for file in showcase-ready startup.sh; do
  cp "./$file" "$tmp/archive/showcase/vm/" 2>/dev/null || :
done
tar -czf "$tmp/http/fixture/source.tar.gz" -C "$tmp/archive" .
digest=$(shasum -a 256 "$tmp/http/fixture/source.tar.gz" | cut -d ' ' -f1)
attrs="$tmp/http/computeMetadata/v1/instance/attributes"
mkdir -p "$attrs" "$tmp/http/computeMetadata/v1/instance/service-accounts/default" "$tmp/http/xrpc"
printf '%s' 'gs://fixture/source.tar.gz' > "$attrs/showcase-src"
printf '%s' 'showcase.example.test' > "$attrs/showcase-host"
printf '%s' "$digest" > "$attrs/showcase-sha256"
printf '%s' '{"access_token":"fake-token"}' > "$tmp/http/computeMetadata/v1/instance/service-accounts/default/token"
printf '{}\n' > "$tmp/http/xrpc/com.atproto.server.describeServer"

python3 - "$tmp" <<'PY' &
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import sys

class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.path.startswith("/computeMetadata/") and self.headers.get("Metadata-Flavor") != "Google":
            self.send_error(403)
            return
        super().do_GET()

root = Path(sys.argv[1])
with ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=root / "http")) as server:
    (root / "port").write_text(str(server.server_port))
    server.serve_forever()
PY
server_pid=$!
printf 'Started fake metadata/PDS server PID %s\n' "$server_pid"
for _ in {1..30}; do
  [[ ! -s $tmp/port ]] || break
  sleep 0.1
done
port=$(cat "$tmp/port")
printf 'active\n' > "$tmp/stack"
printf 'activating\n' > "$tmp/google"

# Redirect fixed machine paths to the disposable fixture. The installer, its
# digest and archive handling, and both HTTP probes run in the test.
redirect_paths() {
  sed -e "s|/opt/|$tmp/opt/|g" -e "s|/etc/|$tmp/etc/|g" \
    -e "s|/run/lock/|$tmp/run/lock/|g" -e "s|/usr/local/sbin/|$tmp/usr/local/sbin/|g" \
    -e "s|http://169.254.169.254|http://127.0.0.1:$port|g" \
    -e "s|https://storage.googleapis.com/|http://127.0.0.1:$port/|g" \
    -e "s|http://127.0.0.1:3000|http://127.0.0.1:$port|g" \
    -e 's/EUID != 0/0 != 0/' "$@"
}

# The fake systemd rejects a synchronous stack start during the startup
# service. It records when the old stack was stopped relative to activation.
systemctl() {
  case "$*" in
    'is-active --quiet showcase-stack.service') [[ $(cat "$FIXTURE/stack") == active ]] ;;
    'show --property=ActiveState --value google-startup-scripts.service') cat "$FIXTURE/google" ;;
    'stop showcase-stack.service')
      printf 'inactive\n' > "$FIXTURE/stack"
      printf 'stop %s\n' "$(readlink "$FIXTURE/opt/showcase/current")" >> "$FIXTURE/actions"
      ;;
    '--no-block start showcase-stack.service'|'--no-block restart showcase-stack.service')
      printf 'queue %s\n' "$(readlink "$FIXTURE/opt/showcase/current")" >> "$FIXTURE/actions"
      ;;
    'start showcase-stack.service'|'restart showcase-stack.service')
      if [[ $(cat "$FIXTURE/google") == activating ]]; then
        echo 'FAIL: synchronous stack start while Google startup is running' >&2
        return 1
      fi
      printf 'active\n' > "$FIXTURE/stack"
      ;;
    *) : ;;
  esac
}
dpkg() { echo amd64; }
getent() { :; }
flock() { :; }
runuser() { cat >/dev/null; }
chown() { :; }
caddy() { :; }
visudo() { :; }
sha256sum() { shasum -a 256 "$@"; }
mv() {
  if [[ $1 == -T || $1 == -Tf ]]; then
    # Match GNU mv -T without dereferencing the target symlink on macOS.
    python3 -c 'import os,sys; os.replace(sys.argv[1],sys.argv[2])' "$2" "$3"
  else
    command mv "$@"
  fi
}
export -f systemctl dpkg getent flock runuser chown caddy visudo sha256sum mv
redirect_paths "$startup" > "$tmp/startup"
bash "$tmp/startup" </dev/null
[[ $(readlink "$root/current") == "$root/releases/$digest" ]]
[[ -d $root/releases/$digest/dev-env ]]
diff -u <(printf 'stop %s\nqueue %s\n' "$root/releases/$old" "$root/releases/$digest") "$tmp/actions"
grep -q '^After=.*showcase-install.service' showcase-stack.service
grep -q '^Requires=.*showcase-install.service' showcase-stack.service
grep -q '^After=.*google-startup-scripts.service' showcase-install.service

# Emulate a boot on which Google returned without running the metadata script.
ln -s "$root/releases/$old" "$tmp/old-current"
mv -Tf "$tmp/old-current" "$root/current"
printf 'inactive\n' > "$tmp/google"
bash "$tmp/startup" --reconcile </dev/null
[[ $(readlink "$root/current") == "$root/releases/$digest" ]]
mv "$attrs/showcase-src" "$tmp/showcase-src"
bash "$tmp/startup" --reconcile </dev/null
mv -Tf "$root/current" "$tmp/expected-current"
ln -s "$root/releases/$old" "$root/current"

redirect_paths showcase-ready > "$tmp/ready"
printf 'active\n' > "$tmp/stack"
reject_ready() {
  if bash "$tmp/ready" > "$tmp/ready-log" 2>&1; then
    echo "FAIL: ready accepted $1" >&2
    exit 1
  fi
  grep -q "$2" "$tmp/ready-log"
}
reject_ready 'a healthy old PDS' 'does not match metadata'
mv -Tf "$tmp/expected-current" "$root/current"
printf 'activating\n' > "$tmp/google"
reject_ready 'Google startup still running' 'not inactive'
printf 'inactive\n' > "$tmp/google"
bash "$tmp/ready"
rm "$tmp/http/xrpc/com.atproto.server.describeServer"
reject_ready 'a missing loopback PDS response' 'describeServer'
printf 'PASS: metadata digest installed before stack start, and ready rejects pending, stale and unhealthy boots\n'
