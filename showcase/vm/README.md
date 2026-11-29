# Showcase VM runbook

For ctl. Run these steps from a clean checkout of Showcase `main` at the commit
to deploy. Run the Google Cloud commands from ctl's authenticated workstation.

## 1. Create the project and upload the source

Use the approved billing account, a DNS hostname you control, and a globally
unique private bucket name. Create the project under the approved organization
or folder when applicable. The VM needs a dedicated project and network.

~~~bash
project=keepsnappy-showcase
region=europe-west1
zone=europe-west1-b
vm=showcase
network=showcase-vpc
subnet=showcase-subnet
host='<public DNS hostname>'
bucket='<globally unique private bucket>'
billing='<approved billing account ID>'
ctl_member='user:<operator email>'
farm_member='user:<farm OS Login identity email>'

gcloud projects create "$project" --name='KeepSnappy Showcase'
gcloud billing projects link "$project" --billing-account="$billing"
gcp() { gcloud --project="$project" "$@"; }
gcp services enable compute.googleapis.com iap.googleapis.com \
  oslogin.googleapis.com storage.googleapis.com

gcp iam service-accounts create showcase-source --display-name='Showcase source reader'
sa="showcase-source@$project.iam.gserviceaccount.com"
gcp storage buckets create "gs://$bucket" --location="$region" \
  --uniform-bucket-level-access --public-access-prevention
gcp storage buckets add-iam-policy-binding "gs://$bucket" \
  --member="serviceAccount:$sa" --role=roles/storage.objectViewer

sha=$(git rev-parse HEAD)
archive="${TMPDIR:-/tmp}/showcase-$sha.tar.gz"
bash showcase/vm/make-src-tarball.sh "$archive"
digest=$(shasum -a 256 "$archive" | awk '{print $1}')
src="gs://$bucket/releases/$sha-$digest.tar.gz"
gcp storage cp "$archive" "$src"
~~~

The tarball contains tracked files at HEAD and excludes Git metadata,
dependency directories, .env files and PEM files. The startup script checks
the SHA-256 from instance metadata before extracting it. The VM reads the
private object using its bucket-scoped service account. The VM requires zero
GitHub credentials.

## 2. Create the network, DNS record and VM

~~~bash
gcp compute networks create "$network" --subnet-mode=custom
gcp compute networks subnets create "$subnet" --network="$network" \
  --region="$region" --range=10.87.0.0/24
gcp compute firewall-rules create showcase-ssh-iap --network="$network" \
  --direction=INGRESS --allow=tcp:22 --source-ranges=35.235.240.0/20 \
  --target-tags=showcase-vm
gcp compute addresses create showcase-ip --region="$region"
ip=$(gcp compute addresses describe showcase-ip --region="$region" --format='value(address)')
printf 'Set DNS A record %s to %s\n' "$host" "$ip"
~~~

Set the A record now with the domain's DNS provider. Use only the reserved IPv4
for this hostname and let Caddy terminate TLS. Check the A record before
opening the web firewall.

~~~bash
gcp compute instances create "$vm" --zone="$zone" --machine-type=e2-standard-2 \
  --image-project=ubuntu-os-cloud --image-family=ubuntu-2404-lts-amd64 \
  --boot-disk-size=30GB --boot-disk-type=pd-balanced --address="$ip" \
  --subnet="$subnet" --tags=showcase-vm --service-account="$sa" \
  --scopes=https://www.googleapis.com/auth/devstorage.read_only \
  --metadata="enable-oslogin=TRUE,showcase-src=$src,showcase-host=$host,showcase-sha256=$digest" \
  --metadata-from-file=startup-script=showcase/vm/startup.sh
~~~

If the project grants these permissions through existing groups, use those
grants. Otherwise give the named identities IAP tunnel access and the
Compute read permissions needed by `gcloud compute ssh`. The operator needs OS
Admin Login. The farm needs regular OS Login and socket group membership.
For a service account identity, use the serviceAccount: IAM member prefix.
[IAP permissions](https://docs.cloud.google.com/iap/docs/using-tcp-forwarding)

~~~bash
for member in "$ctl_member" "$farm_member"; do
  gcp projects add-iam-policy-binding "$project" \
    --member="$member" --role=roles/iap.tunnelResourceAccessor
  gcp projects add-iam-policy-binding "$project" \
    --member="$member" --role=roles/compute.viewer
  gcp iam service-accounts add-iam-policy-binding "$sa" \
    --member="$member" --role=roles/iam.serviceAccountUser
done
gcp projects add-iam-policy-binding "$project" \
  --member="$ctl_member" --role=roles/compute.osAdminLogin
gcp projects add-iam-policy-binding "$project" \
  --member="$farm_member" --role=roles/compute.osLogin
gcp compute ssh "$vm" --zone="$zone" --tunnel-through-iap
~~~

On the VM, check startup and the listeners before opening HTTPS. The pinned
Node and pnpm install uses the dev-env lockfile and checks that `better-sqlite3` and
`sharp` load and can do work. No root app dependency installation is needed.
The runner logs its AppView DID on the Ready line.

~~~bash
sudo journalctl -b -u google-startup-scripts.service -e
sudo systemctl is-active showcase-stack.service caddy.service showcase-reset.socket
sudo journalctl -b -u showcase-stack.service -n 80 --no-pager
sudo ss -lntup
sudo ss -lx | grep showcase-reset
~~~

Confirm ports 3000 (PDS), 3001 (PLC), 3002 (AppView), 3100 (AppView proxy),
5433 (PostgreSQL 14), 6380 (Redis 7) and all ephemeral dev-env listeners bind
to 127.0.0.1. TCP 22 is reachable only through IAP by the VPC firewall.
The public stack ports are TCP 443 and TCP 80 for ACME and HTTPS redirects.
Back on ctl's workstation, open those two ports.

~~~bash
gcp compute firewall-rules create showcase-web --network="$network" \
  --direction=INGRESS --allow=tcp:80,tcp:443 --source-ranges=0.0.0.0/0 \
  --target-tags=showcase-vm
curl --fail --show-error --silent "https://$host/xrpc/com.atproto.server.describeServer" >/dev/null
curl --fail --show-error --silent \
  "https://$host/xrpc/app.bsky.actor.searchActors?q=lumenfern" | jq -e '.actors | length == 1'
for path in reset xrpc/com.atproto.server.createAccount xrpc/tools.ozone.server.getConfig; do
  test "$(curl --silent --output /dev/null --write-out '%{http_code}' \
    -X POST "https://$host/$path")" = 404 || exit 1
done
~~~

If certificate issuance is still pending after the firewall opens, check
`sudo journalctl -b -u caddy.service` and confirm DNS and firewall reachability. TLS issuance and
renewal happen only while the VM runs; Caddy renews on start when the certificate is within 30 days of expiry, so allow for it in the first session after a long stop.

### Public route list

All reads below allow GET and HEAD. The Caddyfile matches each XRPC method by
its full path. Signed-in AppView reads go through the fixture PDS, which
issues service auth. Guest reads go directly to the private AppView proxy.
AppView routing is fixed at the proxy and ignores client-supplied proxy and
labeler headers.

| Backend | Exact XRPC names or image paths | Use |
|---|---|---|
| PDS POST | com.atproto.server.createSession, com.atproto.server.refreshSession, com.atproto.server.deleteSession | Sign in, renew or discard a fixture session. |
| PDS GET | com.atproto.server.describeServer, com.atproto.server.getSession, com.atproto.identity.resolveHandle, app.bsky.actor.getPreferences | Connect to the custom PDS, restore the session, resolve fixture handles and read the pinned Following preference. |
| AppView | app.bsky.feed.getTimeline | Following pages. |
| AppView | app.bsky.feed.getPostThread, app.bsky.unspecced.getPostThreadV2, app.bsky.unspecced.getPostThreadOtherV2 | Thread load and additional replies with the legacy and current clients. |
| AppView | app.bsky.actor.getProfile, app.bsky.actor.getProfiles, app.bsky.feed.getAuthorFeed, app.bsky.feed.getActorFeeds | Profile header, Posts and Media, plus profile tab discovery. |
| AppView | app.bsky.feed.searchPosts, app.bsky.feed.searchPostsV2, app.bsky.actor.searchActors, app.bsky.actor.searchActorsTypeahead | Post and people results and typeahead. The loopback AppView proxy enables fixture Search V2 on that exact route. |
| AppView | /img/{avatar,banner,feed_thumbnail,feed_fullsize}/plain/<fixture DID>/<CID> with optional @jpeg or @webp | Profile and feed images. |

PLC resolution stays inside dev-env. Every other application URL returns
404, including Ozone, Bsync, dataplane, account creation, content writes,
admin and reset. There is no public firehose. The stack units also restrict
traffic to loopback with systemd's IP address filter.

## 3. Prove determinism and test the reset tunnel

Run on the VM when the farm is idle. The script stops the serving stack,
runs the offline seed check and two reset-and-capture passes, prints VM RAM and CPU and
per-seed duration, RSS and CPU time, diffs the normalized files, and restores
the serving stack. The service journal and mode-0700 evidence directory
retain the output. PASS requires byte equality of the normalized snapshots
and successful restoration. Each reset waits for the seeded records in
AppView, then aligns their index and sort timestamps with the record dates
before the stack is ready. Profile records carry fixed 2025 creation dates.
The verifier checks that every captured post's `indexedAt` equals its
`record.createdAt`. Normalization sorts object keys and preserves every
field and array order. Raw equality is reported separately.

~~~bash
sudo /opt/showcase/current/showcase/vm/verify-on-vm.sh
sudo journalctl -b -u showcase-verify.service -u showcase-stack.service --no-pager
sudo ls -lt /var/lib/showcase-evidence
~~~

From the checkout root, run the seed check without PostgreSQL or Redis after
installing the dev-env dependencies. It builds each seed record twice and
checks its DAG-CBOR CID, rkey and sort timestamp. It also checks that
normalization preserves journey fields and that the snapshot check rejects
a reply with a reset-time index date.

~~~bash
node --experimental-strip-types showcase/seed/check-seed.ts
~~~

Run `sudo showcase-reset` for a local reset. The same command backs HTTP POST /reset
through the permissioned Unix socket /run/showcase-reset.sock. There is
no VM TCP port for reset. Grant socket access to the farm OS Login user
only. Use the actual POSIX username from the farm's first IAP SSH session.

~~~bash
sudo gpasswd -a '<farm POSIX username>' showcase-reset
~~~

Reconnect after granting membership and run the following as the farm
identity on the farm host. Use a dedicated foreground SSH process for that
worker. It binds TCP 1987 to the farm host's loopback and forwards it to the
VM Unix socket. Cancel the tunnel when the session ends.

~~~bash
gcloud --project="$project" compute ssh "$vm" --zone="$zone" --tunnel-through-iap \
  -- -N -o ExitOnForwardFailure=yes \
  -L 127.0.0.1:1987:/run/showcase-reset.sock
~~~

From the farm runner, before each session, wait for HTTP 204 and then log in
fresh as `showcase-reader.test` with the fixture password from [`seed.ts`](../seed/seed.ts).
The reset returns 409 while another reset, verification or bootstrap holds
the lock, or 503 if the restart fails. The reset header prevents simple
browser form posts against the local tunnel. SSH and socket group membership
provide access control.

~~~bash
test "$(curl --silent --show-error --max-time 710 --output /dev/null \
  --write-out '%{http_code}' -X POST -H 'X-Showcase-Reset: 1' \
  http://127.0.0.1:1987/reset)" = 204
~~~

The app smoke must log in at `https://$host`, exercise one signed-in query for
each journey including Search V2, and load a returned profile image from
that hostname. Use the Ready line's AppView DID as
EXPO_PUBLIC_BLUESKY_PROXY_DID when configuring the measuring build. S1's
runtime outbound-host audit still needs the measuring app and device.

## 4. On-demand start and stop

The VM is stopped by default (ruling 11-29: no idle instance). The farm runner
starts it before a Showcase session block and stops it afterwards. The only
schedule is `showcase-autostop`, a daily 09:00 Europe/Warsaw stop that catches
a runner that died before its own stop.

Runner flow, as the farm identity:

~~~bash
gcp compute instances start "$vm" --zone="$zone"
# Boot takes about 2.5 min: the startup script reuses the installed release
# when the source digest matches. Wait for the PDS before the first reset.
deadline=$((SECONDS + 360))
until curl -fsS -o /dev/null "https://$host/xrpc/com.atproto.server.describeServer"; do
  (( SECONDS < deadline )) || { echo 'VM not ready in 6 min'; exit 1; }
  sleep 10
done
# Open the reset tunnel (section 3), reset, run the session block, close the tunnel.
gcp compute instances stop "$vm" --zone="$zone"   # also from an EXIT trap
~~~

Safety-net schedule (ctl already attached it):

~~~bash
gcp compute resource-policies create instance-schedule showcase-autostop \
  --region="$region" --timezone=Europe/Warsaw --vm-stop-schedule='0 9 * * *'
gcp compute instances add-resource-policies "$vm" --zone="$zone" \
  --resource-policies=showcase-autostop
~~~

Cost, europe-west1, before tax and traffic:

| Item | Estimate |
|---|---|
| Idle floor: 30 GiB balanced disk | about $3 per month |
| Idle floor: static IPv4 while the VM is stopped | 720 h × $0.01/h ≈ $7.30 per month |
| Running: e2-standard-2 | about $0.074 per hour; ~80 h for the whole history and PR set ≈ $6 |

Releasing the static IP saves about $7 a month but gives the VM a new address
on every start. Each start would then need a DNS update (a Vercel token on the
farm host) and a wait for the record to propagate. That is not worth it while
W095 is active. Release the IP when W095 ends, and keep only the disk or a
snapshot.

Confirm regional rates against the billing account.
[Compute pricing](https://cloud.google.com/products/compute/pricing/general-purpose)
[Disk pricing](https://cloud.google.com/compute/disks-image-pricing)
[IPv4 pricing](https://cloud.google.com/vpc/network-pricing#ipaddress)

## Updating or diagnosing the VM

For another release, upload a fresh tarball and update both metadata values
in one command. On the VM, run `sudo google_metadata_script_runner startup`. The script reuses the installed
release when the digest matches. For new digests it resolves dependencies and
checks native modules before changing the active symlink.

~~~bash
gcp compute instances add-metadata "$vm" --zone="$zone" \
  --metadata="showcase-src=$src,showcase-sha256=$digest" \
  --metadata-from-file=startup-script=showcase/vm/startup.sh
~~~

| Symptom | VM command |
|---|---|
| Bootstrap or source download | sudo journalctl -b -u google-startup-scripts.service |
| Seed or runner | sudo journalctl -b -u showcase-stack.service |
| Invalid TLS or upstream failures | sudo journalctl -b -u caddy.service |
| Reset request | sudo journalctl -b -u 'showcase-reset@*.service' |
| Compare seeds | sudo journalctl -b -u showcase-verify.service |
