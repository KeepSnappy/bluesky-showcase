#!/usr/bin/env bash
set -Eeuo pipefail
umask 022
trap 'echo "Showcase bootstrap failed at line $LINENO" >&2' ERR

root=/opt/showcase
node_version=24.22.1
pnpm_version=11.28.5
postgres_unit=postgresql@14-main.service
export DEBIAN_FRONTEND=noninteractive
mode=${1:-bootstrap}
case "$mode" in
  bootstrap|--reconcile) ;;
  *) echo "Unknown Showcase bootstrap mode: $mode" >&2; exit 2 ;;
esac

exec 9>/run/lock/showcase.lock
flock 9

if ! command -v curl >/dev/null; then
  apt-get -q update
  apt-get -qy install ca-certificates curl
fi

metadata() {
  curl --fail --silent --show-error --retry 4 --connect-timeout 5 --max-time 20 --noproxy '*' \
    -H 'Metadata-Flavor: Google' "http://169.254.169.254/computeMetadata/v1/$1"
}

digest=$(metadata instance/attributes/showcase-sha256)
if [[ ! $digest =~ ^[a-f0-9]{64}$ ]]; then
  echo 'Invalid showcase-sha256 metadata' >&2
  exit 1
fi
release="$root/releases/$digest"
current=$(readlink "$root/current" || true)
if [[ $current == "$release" && -d $release && $mode == --reconcile ]]; then
  echo "Showcase boot digest already installed: $digest"
  exit 0
fi
# During an in-place update, stop the old server before installing. At boot
# the stack waits for this installer, so it cannot start on the old release.
if [[ $current != "$release" ]] && systemctl is-active --quiet showcase-stack.service; then
  systemctl stop showcase-stack.service
fi

src=$(metadata instance/attributes/showcase-src)
export SHOWCASE_HOST
SHOWCASE_HOST=$(metadata instance/attributes/showcase-host)
digest=$(metadata instance/attributes/showcase-sha256)
if [[ ! $src =~ ^gs://[a-z0-9][a-z0-9._-]+/[a-zA-Z0-9._/-]+\.tar\.gz$ ||
      ! $SHOWCASE_HOST =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$ ]]; then
  echo 'Invalid showcase-src or showcase-host metadata' >&2
  exit 1
fi
if [[ $release != "$root/releases/$digest" ]]; then
  echo 'Showcase metadata changed during startup' >&2
  exit 1
fi

stage=$(mktemp -d /opt/showcase-bootstrap.XXXXXXXX)
trap 'rm -rf -- "$stage"' EXIT

# shellcheck disable=SC1091
. /etc/os-release
if [[ $ID != ubuntu || $VERSION_CODENAME != noble || $(dpkg --print-architecture) != amd64 ]]; then
  echo 'Use the Ubuntu 24.04 LTS amd64 image from the runbook' >&2
  exit 1
fi

install -d -m 0755 "$root/releases" /etc/showcase
if [[ ! -e $root/packages-noble ]]; then
  apt-get -q update
  apt-get -qy install ca-certificates curl
  curl -fsSLo "$stage/postgresql.asc" https://www.postgresql.org/media/keys/ACCC4CF8.asc
  install -m 0644 "$stage/postgresql.asc" /usr/share/keyrings/showcase-postgresql.asc
  echo 'deb [signed-by=/usr/share/keyrings/showcase-postgresql.asc] https://apt.postgresql.org/pub/repos/apt noble-pgdg main' \
    > /etc/apt/sources.list.d/showcase-postgresql.list
  apt-get -q update
  apt-get -qy install postgresql-14 redis-server caddy python3 jq build-essential xz-utils
  touch "$root/packages-noble"
fi
getent passwd showcase >/dev/null ||
  useradd --system --user-group --create-home --home-dir /var/lib/showcase --shell /usr/sbin/nologin showcase
getent group showcase-reset >/dev/null || groupadd --system showcase-reset

if [[ ! -x $root/node/bin/node || $($root/node/bin/node --version) != "v$node_version" ]]; then
  node_archive="node-v$node_version-linux-x64.tar.xz"
  node_url="https://nodejs.org/dist/v$node_version"
  curl -fsSLo "$stage/$node_archive" "$node_url/$node_archive"
  curl -fsSLo "$stage/SHASUMS256.txt" "$node_url/SHASUMS256.txt"
  (cd "$stage" && awk -v file="$node_archive" '$2 == file { print }' SHASUMS256.txt | sha256sum --check --strict)
  install -d -m 0755 "$root/node-$node_version"
  tar -xJf "$stage/$node_archive" --strip-components=1 -C "$root/node-$node_version"
  ln -s "$root/node-$node_version" "$stage/node"
  mv -Tf "$stage/node" "$root/node"
fi
export PATH="$root/node/bin:$root/pnpm-$pnpm_version/bin:$PATH"
if [[ ! -x $root/pnpm-$pnpm_version/bin/pnpm ]]; then
  npm install --global --ignore-scripts --prefix "$root/pnpm-$pnpm_version" "pnpm@$pnpm_version"
fi
[[ $(pnpm --version) == "$pnpm_version" ]]

if [[ ! -d $release ]]; then
  token=$(metadata instance/service-accounts/default/token | jq -er .access_token)
  curl --fail --silent --show-error --retry 4 --connect-timeout 10 --max-time 300 \
    --config - --output "$stage/source.tar.gz" "https://storage.googleapis.com/${src#gs://}" <<CURL
header = "Authorization: Bearer $token"
CURL
  unset token
  printf '%s  %s\n' "$digest" "$stage/source.tar.gz" | sha256sum --check --status
  staged_release=$(mktemp -d "$root/releases/.stage.XXXXXXXX")
  trap 'rm -rf -- "$stage" "$staged_release"' EXIT
  tar -xzf "$stage/source.tar.gz" --no-same-owner -C "$staged_release"
  jq -e --arg node "^$node_version" --arg pnpm "$pnpm_version" \
    '.devEngines.runtime.version == $node and .devEngines.packageManager.version == $pnpm' \
    "$staged_release/package.json" >/dev/null
  jq -e --arg pnpm "$pnpm_version" '.devEngines.packageManager.version == $pnpm' \
    "$staged_release/dev-env/package.json" >/dev/null
  chown -R showcase:showcase "$staged_release"
  (
    cd "$staged_release/dev-env"
    runuser -u showcase -- env HOME=/var/lib/showcase PATH="$PATH" \
      pnpm install --frozen-lockfile
    runuser -u showcase -- env PATH="$PATH" node --input-type=commonjs -e '
      const Database = require("./node_modules/.pnpm/node_modules/better-sqlite3");
      const db = new Database(":memory:");
      db.prepare("SELECT 1").get();
      db.close();
      const sharp = require("./node_modules/.pnpm/node_modules/sharp");
      sharp({create: {width: 1, height: 1, channels: 3, background: "black"}})
        .png().toBuffer().catch(error => { console.error(error); process.exitCode = 1; });
    '
  )
  chown -R root:root "$staged_release"
  chmod 0755 "$staged_release"
  mv -T "$staged_release" "$release"
fi

install_if_changed() {
  local source=$1 target=$2 mode=$3
  if cmp -s "$source" "$target"; then return 1; fi
  install -m "$mode" "$source" "$target" || exit 1
}

if [[ ! -f /etc/postgresql/14/main/postgresql.conf ]]; then
  pg_createcluster 14 main
fi
install -d -m 0755 /etc/postgresql/14/main/conf.d
cat > "$stage/postgres.conf" <<'PG'
listen_addresses = '127.0.0.1'
port = 5433
PG
if install_if_changed "$stage/postgres.conf" /etc/postgresql/14/main/conf.d/showcase.conf 0644; then
  systemctl restart "$postgres_unit"
fi
systemctl enable --now "$postgres_unit"
runuser -u postgres -- psql --no-psqlrc -v ON_ERROR_STOP=1 --port 5433 --dbname postgres <<'SQL'
SELECT 'CREATE ROLE pg LOGIN PASSWORD ''password'''
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pg') \gexec
SELECT 'CREATE DATABASE showcase_s1 OWNER pg'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'showcase_s1') \gexec
SQL

install -d -m 0755 /etc/systemd/system/redis-server.service.d /etc/systemd/system/caddy.service.d
cat > "$stage/redis.conf" <<'REDIS'
[Service]
ExecStart=
ExecStart=/usr/bin/redis-server /etc/redis/redis.conf --supervised systemd --daemonize no --bind 127.0.0.1 --port 6380 --save "" --appendonly no
REDIS
redis_changed=
if install_if_changed "$stage/redis.conf" /etc/systemd/system/redis-server.service.d/showcase.conf 0644; then
  redis_changed=1
fi

printf 'SHOWCASE_HOST=%s\nSHOWCASE_ORIGIN=https://%s\n' "$SHOWCASE_HOST" "$SHOWCASE_HOST" > "$stage/vm.conf"
host_changed=
if install_if_changed "$stage/vm.conf" /etc/showcase/vm.conf 0600; then host_changed=1; fi
cat > "$stage/caddy.conf" <<'CADDY'
[Service]
EnvironmentFile=/etc/showcase/vm.conf
CADDY
caddy_changed=
caddy validate --config "$release/showcase/vm/Caddyfile" --adapter caddyfile
if install_if_changed "$stage/caddy.conf" /etc/systemd/system/caddy.service.d/showcase.conf 0644; then
  caddy_changed=1
fi
if install_if_changed "$release/showcase/vm/Caddyfile" /etc/caddy/Caddyfile 0644; then
  caddy_changed=1
fi
for unit in showcase-stack.service showcase-install.service showcase-check-digest.service showcase-verify.service showcase-reset.socket showcase-reset@.service; do
  install -m 0644 "$release/showcase/vm/$unit" "/etc/systemd/system/$unit"
done
install -m 0755 "$release/showcase/vm/showcase-reset" /usr/local/sbin/showcase-reset
install -m 0755 "$release/showcase/vm/showcase-ready" /usr/local/sbin/showcase-ready
install -m 0755 "$release/showcase/vm/showcase-check-digest" /usr/local/sbin/showcase-check-digest
install -m 0755 "$release/showcase/vm/startup.sh" /usr/local/sbin/showcase-install

# Some guest-agent versions stay active (exited) after a successful run.
# Let the readiness check distinguish a finished startup from a pending job.
install -d -m 0755 /etc/systemd/system/google-startup-scripts.service.d
printf '[Service]\nRemainAfterExit=no\n' > "$stage/google-startup.conf"
install -m 0644 "$stage/google-startup.conf" /etc/systemd/system/google-startup-scripts.service.d/showcase.conf

# Regular OS Login users in the reset group can invoke only this check as root.
printf '%%showcase-reset ALL=(root) NOPASSWD: /usr/local/sbin/showcase-ready ""\n' > "$stage/showcase-ready-sudoers"
chmod 0440 "$stage/showcase-ready-sudoers"
visudo -cf "$stage/showcase-ready-sudoers"
install -m 0440 "$stage/showcase-ready-sudoers" /etc/sudoers.d/showcase-ready

systemctl daemon-reload
if [[ $redis_changed ]]; then systemctl restart redis-server.service; fi
if [[ $caddy_changed || $host_changed ]]; then systemctl restart caddy.service; fi
systemctl enable --now redis-server.service caddy.service showcase-reset.socket
# Every unit the boot needs is enabled here. The reconciler runs from
# multi-user.target on its own, so a boot where Google's startup runner never
# runs still installs the metadata digest before the stack starts.
systemctl enable showcase-install.service showcase-stack.service

if [[ $(metadata instance/attributes/showcase-sha256) != "$digest" ]]; then
  echo 'Showcase metadata changed during install' >&2
  exit 1
fi
if [[ $(readlink "$root/current" || true) != "$release" ]]; then
  ln -s "$release" "$stage/current"
  mv -Tf "$stage/current" "$root/current"
fi

# The boot reconciler is itself a stack dependency. The metadata entry point
# queues the stack and exits so systemd can finish the Google startup job.
if [[ $mode == bootstrap ]]; then
  if [[ $host_changed || $redis_changed || $caddy_changed ]]; then
    systemctl --no-block restart showcase-stack.service
  else
    systemctl --no-block start showcase-stack.service
  fi
fi
echo "Showcase source $digest installed for https://$SHOWCASE_HOST"
