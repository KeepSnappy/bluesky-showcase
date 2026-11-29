#!/usr/bin/env bash
# catches: empty guest responses when the inner Caddy site rejects the public Host
set -euo pipefail

vm_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
caddy=${CADDY_BIN:-caddy}
public_port=${SHOWCASE_TEST_HTTP_PORT:-18391}
pds_port=${SHOWCASE_PDS_PORT:-3000}
appview_port=${SHOWCASE_APPVIEW_PORT:-3002}
proxy_port=${SHOWCASE_APPVIEW_PROXY_PORT:-3100}
public_host=showcase.test
public_url="http://$public_host:$public_port"
proxy_url="http://127.0.0.1:$proxy_port"

fail() {
  printf 'FAIL: %s\n' "$*" >&2
  exit 1
}

ports=
for port in "$public_port" "$pds_port" "$appview_port" "$proxy_port"; do
  if [[ ! $port =~ ^[1-9][0-9]{0,4}$ ]] || ((port > 65535)); then
    fail "invalid port $port"
  fi
  [[ ",$ports," != *",$port,"* ]] || fail "duplicate test port $port"
  ports="${ports:+$ports,}$port"
done
if command -v lsof >/dev/null && lsof -nP -iTCP:"$ports" -sTCP:LISTEN; then
  fail "a test port is in use; set SHOWCASE_TEST_HTTP_PORT, SHOWCASE_PDS_PORT, SHOWCASE_APPVIEW_PORT or SHOWCASE_APPVIEW_PROXY_PORT"
fi

tmp=$(mktemp -d)
backend_pid=
caddy_pid=
cleanup() {
  local pid
  for pid in "$caddy_pid" "$backend_pid"; do
    [[ -n $pid ]] || continue
    if kill "$pid" 2>/dev/null; then
      wait "$pid" 2>/dev/null || true
    fi
    printf 'Stopped test process %s\n' "$pid"
  done
  rm -r -- "$tmp"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

export SHOWCASE_HOST="$public_url"
export SHOWCASE_PDS_PORT="$pds_port" SHOWCASE_APPVIEW_PORT="$appview_port"
export SHOWCASE_APPVIEW_PROXY_PORT="$proxy_port"

# Adapt the real Caddyfile and restrict only the public test listener to loopback.
"$caddy" adapt --config "${1:-$vm_dir/Caddyfile}" --adapter caddyfile |
  jq --arg port "$public_port" '
    .apps.http.servers[].listen |= map(
      if . == (":" + $port) then "127.0.0.1:" + $port else . end
    )
  ' > "$tmp/caddy.json"

http=(curl -q --silent --show-error --noproxy '*' --max-time 2
  --resolve "$public_host:$public_port:127.0.0.1")

wait_for_http() {
  local pid=$1 log=$2 url=$3
  shift 3
  local attempt
  for ((attempt = 0; attempt < 50; attempt++)); do
    kill -0 "$pid" 2>/dev/null || break
    if "${http[@]}" "$@" --output /dev/null "$url" 2>/dev/null; then
      return
    fi
    sleep 0.1
  done
  cat "$log" >&2
  fail "process $pid did not become ready at $url"
}

node "$vm_dir/test-caddy-backends.mjs" "$pds_port" "$appview_port" > "$tmp/backends.log" 2>&1 &
backend_pid=$!
wait_for_http "$backend_pid" "$tmp/backends.log" "http://127.0.0.1:$pds_port/" --fail
wait_for_http "$backend_pid" "$tmp/backends.log" "http://127.0.0.1:$appview_port/" --fail

XDG_CONFIG_HOME="$tmp" XDG_DATA_HOME="$tmp" "$caddy" run --config "$tmp/caddy.json" > "$tmp/caddy.log" 2>&1 &
caddy_pid=$!
wait_for_http "$caddy_pid" "$tmp/caddy.log" "$public_url/"

check_route() {
  local method=$1 url=$2 expected_status=$3 backend=$4 override=$5
  local actual_status
  shift 5
  actual_status=$("${http[@]}" --request "$method" --output "$tmp/body" --write-out '%{http_code}' "$@" "$url")
  if [[ $actual_status == 200 && ! -s $tmp/body ]]; then
    fail "$method $url returned HTTP 200 with an empty body"
  fi
  [[ $actual_status == "$expected_status" ]] ||
    fail "$method $url returned HTTP $actual_status, expected $expected_status"
  if [[ $expected_status == 200 ]]; then
    jq -e --arg backend "$backend" --arg override "$override" '
      .backend == $backend and .searchOverride == ($override | if . == "" then null else . end)
    ' "$tmp/body" >/dev/null ||
      fail "$method $url expected backend=$backend override=${override:-none}, got $(cat "$tmp/body")"
  fi
}

# Keep these explicit so deleting a route from appview_reads fails the test.
for route in \
  'app.bsky.actor.searchActors?q=lumenfern' app.bsky.actor.searchActorsTypeahead \
  app.bsky.feed.getTimeline app.bsky.feed.getPostThread \
  app.bsky.unspecced.getPostThreadV2 app.bsky.unspecced.getPostThreadOtherV2 \
  app.bsky.actor.getProfile app.bsky.actor.getProfiles \
  app.bsky.feed.getAuthorFeed app.bsky.feed.getActorFeeds \
  app.bsky.feed.searchPosts app.bsky.feed.searchPostsV2; do
  override=
  if [[ $route == app.bsky.feed.searchPostsV2 ]]; then
    override=showcase-local-search
  fi
  check_route GET "$public_url/xrpc/$route" 200 appview "$override"
  check_route GET "$public_url/xrpc/$route" 200 pds '' --header 'Authorization: Bearer test-session'
  # The real PDS makes its signed upstream request using the loopback origin.
  check_route GET "$proxy_url/xrpc/$route" 200 appview "$override" --header 'Authorization: Bearer test-service'
done

for kind in avatar banner feed_thumbnail feed_fullsize; do
  check_route GET "$public_url/img/$kind/plain/did:plc:abcdefghijklmnopqrstuvwx/babc234@jpeg" 200 appview ''
done
for route in com.atproto.server.describeServer com.atproto.server.getSession \
  com.atproto.identity.resolveHandle app.bsky.actor.getPreferences; do
  check_route GET "$public_url/xrpc/$route" 200 pds ''
done
for route in createSession refreshSession deleteSession; do
  check_route POST "$public_url/xrpc/com.atproto.server.$route" 200 pds ''
done
for path in reset xrpc/com.atproto.server.createAccount xrpc/tools.ozone.server.getConfig; do
  check_route POST "$public_url/$path" 404 '' ''
done
check_route GET "$public_url/unknown" 404 '' ''
check_route GET "$proxy_url/unknown" 404 '' ''

printf 'PASS: Showcase Caddy routes\n'
