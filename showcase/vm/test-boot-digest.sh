#!/usr/bin/env bash
# catches: a preinstalled VM serving the previous release after metadata changes
set -euo pipefail
cd "$(dirname "$0")"
vm=${1:-.}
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
cp "$vm"/*.service "$vm"/showcase-reset.socket "$vm"/showcase-reset "$vm"/Caddyfile "$tmp/archive/showcase/vm/"
for file in showcase-ready showcase-check-digest startup.sh; do
  if [[ -f $vm/$file ]]; then cp "$vm/$file" "$tmp/archive/showcase/vm/"; fi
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
printf 'inactive\n' > "$tmp/installer"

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

# Record the queue separately from process starts. Run the stack's pre-start
# command on each simulated process start, including retries by systemd.
systemctl() {
  case "$*" in
    'is-active --quiet showcase-stack.service') [[ $(cat "$FIXTURE/stack") == active ]] ;;
    'show --property=ActiveState --value google-startup-scripts.service') cat "$FIXTURE/google" ;;
    'show --property=ActiveState --value showcase-install.service') cat "$FIXTURE/installer" ;;
    'stop showcase-stack.service')
      printf 'inactive\n' > "$FIXTURE/stack"
      printf 'stop %s\n' "$(readlink "$FIXTURE/opt/showcase/current")" >> "$FIXTURE/actions"
      ;;
    '--no-block start showcase-stack.service'|'--no-block restart showcase-stack.service')
      printf 'queue %s\n' "$(readlink "$FIXTURE/opt/showcase/current")" >> "$FIXTURE/actions"
      ;;
    'start showcase-stack.service'|'restart showcase-stack.service')
      printf 'start attempt\n' >> "$FIXTURE/actions"
      if [[ $(cat "$FIXTURE/google") == activating || $(cat "$FIXTURE/installer") == activating ]]; then
        echo 'FAIL: restart waited for pending reconciliation' >&2
        return 70
      fi
      if [[ $1 == restart ]]; then
        flock --nonblock "$FIXTURE/run/lock/showcase.lock" true || return 70
      fi
      printf 'inactive\n' > "$FIXTURE/stack"
      local prestart
      prestart=$(sed -n 's/^ExecStartPre=+//p' "$FIXTURE/etc/systemd/system/showcase-stack.service")
      if [[ -n $prestart ]]; then
        local -a argv
        read -r -a argv <<< "$prestart"
        "${argv[@]##*/}" || return 1
      fi
      printf 'active\n' > "$FIXTURE/stack"
      ;;
    'start showcase-check-digest.service')
      grep -q '^ExecStart=/usr/local/sbin/showcase-check-digest$' \
        "$FIXTURE/etc/systemd/system/showcase-check-digest.service" || return 1
      bash "$FIXTURE/check-digest"
      ;;
    *) : ;;
  esac
}
dpkg() { echo amd64; }
getent() { :; }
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
export -f systemctl dpkg getent runuser chown caddy visudo sha256sum mv
mkdir "$tmp/bin"
{
  printf '#!/usr/bin/env bash\n'
  declare -f systemctl
  printf 'systemctl "$@"\n'
} > "$tmp/bin/systemctl"
# macOS has no flock command. Preserve the executable boundary used by reset.
cat > "$tmp/bin/flock" <<'PY'
#!/usr/bin/env python3
import fcntl
import os
import sys

args = iter(sys.argv[1:])
nonblock, conflict = False, 1
for arg in args:
    if arg in ("-n", "--nonblock"):
        nonblock = True
    elif arg == "--conflict-exit-code":
        conflict = int(next(args))
    else:
        fd = int(arg) if arg.isdecimal() else os.open(arg, os.O_CREAT | os.O_WRONLY, 0o644)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | (fcntl.LOCK_NB if nonblock else 0))
        except BlockingIOError:
            sys.exit(conflict)
        command = list(args)
        if command:
            os.set_inheritable(fd, True)
            os.execvp(command[0], command)
        break
PY
chmod +x "$tmp/bin/"*
export PATH="$tmp/bin:$PATH"
redirect_paths "$vm/startup.sh" > "$tmp/startup"
redirect_paths "$vm/showcase-ready" > "$tmp/ready"
redirect_paths "$vm/showcase-reset" > "$tmp/reset"
if [[ -f $vm/showcase-check-digest ]]; then
  redirect_paths "$vm/showcase-check-digest" > "$tmp/check-digest"
fi
bash "$tmp/startup" </dev/null
[[ $(readlink "$root/current") == "$root/releases/$digest" ]]
[[ -d $root/releases/$digest/dev-env ]]
diff -u <(printf 'stop %s\nqueue %s\n' "$root/releases/$old" "$root/releases/$digest") "$tmp/actions"
grep -q '^After=.*showcase-install.service' "$vm/showcase-stack.service"
grep -q '^Requires=.*showcase-install.service' "$vm/showcase-stack.service"
grep -q '^After=.*google-startup-scripts.service' "$vm/showcase-install.service"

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

reset_conflict() {
  local before after rc=0
  before=$(cat "$tmp/actions")
  bash "$tmp/reset" || rc=$?
  after=$(cat "$tmp/actions")
  [[ $rc == 75 && $after == "$before" ]]
}
record 'reset refuses while reconciliation is queued, before the installer takes the lock' reset_conflict
printf 'inactive\n' > "$tmp/google"
printf 'activating\n' > "$tmp/installer"
record 'reset refuses while the independent installer is starting' reset_conflict
printf 'inactive\n' > "$tmp/installer"

# Boot again with a different archive that has never been installed and a
# terminal Google startup failure. Only the independent installer runs.
first_digest=$digest
printf 'second release\n' > "$tmp/archive/release-name"
tar -czf "$tmp/http/fixture/source.tar.gz" -C "$tmp/archive" .
digest=$(shasum -a 256 "$tmp/http/fixture/source.tar.gz" | cut -d ' ' -f1)
[[ $digest != "$first_digest" && ! -e $root/releases/$digest ]]
printf '%s' "$digest" > "$attrs/showcase-sha256"
printf 'failed\n' > "$tmp/google"
bash "$tmp/startup" --reconcile </dev/null
[[ $(readlink "$root/current") == "$root/releases/$digest" ]]
[[ $(cat "$root/current/release-name") == 'second release' ]]
if [[ -f $tmp/check-digest ]]; then
  [[ -x $tmp/usr/local/sbin/showcase-check-digest ]]
  cp "$tmp/check-digest" "$tmp/usr/local/sbin/showcase-check-digest"
fi
systemctl start showcase-stack.service
record 'ready accepts a fresh digest installed after Google startup failed' bash "$tmp/ready"

mv "$attrs/showcase-src" "$tmp/showcase-src"
bash "$tmp/startup" --reconcile </dev/null

reject_stack_start() {
  local rc=0
  systemctl restart showcase-stack.service || rc=$?
  [[ $rc == 1 && $(cat "$tmp/stack") == inactive ]]
}
printf 'inactive\n' > "$tmp/google"
printf '%s' "$old" > "$attrs/showcase-sha256"
record 'stack restart refuses a live digest mismatch' reject_stack_start
rm "$attrs/showcase-sha256"
record 'stack restart fails closed when the live metadata lookup fails' reject_stack_start
printf '%s' "$digest" > "$attrs/showcase-sha256"
systemctl start showcase-stack.service
record 'a healthy reset leaves the installer lock available for restart' bash "$tmp/reset"

reject_ready() {
  if bash "$tmp/ready" > "$tmp/ready-log" 2>&1; then
    echo "FAIL: ready accepted $1" >&2
    exit 1
  fi
  grep -Eq "$2" "$tmp/ready-log"
}
mv -Tf "$root/current" "$tmp/expected-current"
ln -s "$root/releases/$old" "$root/current"
reject_ready 'a healthy old PDS' 'does not match metadata'
mv -Tf "$tmp/expected-current" "$root/current"
printf 'activating\n' > "$tmp/google"
reject_ready 'Google startup still running' 'not inactive|still pending'
printf 'inactive\n' > "$tmp/google"
bash "$tmp/ready"
rm "$tmp/http/xrpc/com.atproto.server.describeServer"
reject_ready 'a missing loopback PDS response' 'describeServer'
if (( failures != 0 )); then exit 1; fi
printf 'PASS: metadata digest installed before stack start, and ready rejects pending, stale and unhealthy boots\n'
