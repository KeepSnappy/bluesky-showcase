# Showcase replay

The replay serves the Showcase feed tour from recorded XRPC responses and
images. The app needs a replay-local build and this checkout needs the recorded
`showcase/replay/fixtures/` directory.

## Start a local Showcase

Use Node 22 or newer and a prebuilt replay-local `Showcase.app` or
`showcase.apk` supplied by the Showcase lead.

```sh
git clone https://github.com/KeepSnappy/bluesky-showcase
cd bluesky-showcase
node showcase/replay/server.js
```

With the server running, use either a booted iOS simulator or an Android
emulator or phone.

```sh
# iOS simulator
xcrun simctl install booted Showcase.app
xcrun simctl openurl booted bluesky://intent/showcase-signin

# Android emulator or phone
adb reverse tcp:8787 tcp:8787
adb install showcase.apk
adb shell am start -a android.intent.action.VIEW -d bluesky://intent/showcase-signin
```

Both apps connect to `http://127.0.0.1:8787`. The iOS simulator shares the
Mac's loopback and Android uses the reverse port. Use the Cloud Run build for
a BrowserStack iPhone. The server serves only recorded reads. Unknown reads
return 404 and are logged. Write stubs return success without changing the
fixture. The prepare steps still sign out and back in. Their marked
`POST /reset` returns 204 without changing the fixture.

## Build settings

| Setting | Replay-local | Replay-cloud |
| --- | --- | --- |
| `EXPO_PUBLIC_SHOWCASE` | `1` | `1` |
| `EXPO_PUBLIC_SHOWCASE_PDS` | `http://127.0.0.1:8787` | `https://<service URL>` |
| `EXPO_PUBLIC_SHOWCASE_APPVIEW` | Same as PDS | Same as PDS |
| `EXPO_PUBLIC_BLUESKY_PROXY_DID` | `did:web:showcase-replay.invalid` | Same |

Use Fleet with the reference Showcase recipe's KeepSnappy SDK and ingest
settings. Before any journey, check that the iOS `main.jsbundle` or the APK's
`assets/index.android.bundle` contains the expected replay host and zero
occurrences of `showcase.keepsnappy.com`.

## Shared Mini server

Set `MERGED_SHA` to the merged commit and create a detached serving checkout.

```sh
git -C /Volumes/FleetData/showcase/social-app worktree add --detach \
  /Volumes/FleetData/showcase/replay-serve "$MERGED_SHA"
```

Reuse the listener on 8787 if its version matches S4. If the port is free,
start the shared server and record its PID.

```sh
cd /Volumes/FleetData/showcase/replay-serve
nohup nice -n 15 node showcase/replay/server.js \
  >> /Volumes/FleetData/showcase/replay.log 2>&1 &
echo "$!" > /Volumes/FleetData/showcase/replay.pid
```

Report the port and PID in handoffs. Only the operator who started the server
stops it. `PORT` defaults to 8787, `REPLAY_HOST` to `127.0.0.1`, and
`REPLAY_FIXTURES` to `fixtures/` beside the server. `REPLAY_LATENCY` defaults
to `recorded` and also accepts `off` or a fixed whole number of milliseconds.
The server derives its origin from Host and forwarded protocol unless the
operator sets `REPLAY_PUBLIC_ORIGIN`.

## Switch-over rules

- **S1.** Merge into the Showcase fork's `main` after both Opus reviews and
  acceptance checks A1–A10 in the W095 replay plan.
- **S2.** Use replay-local for the history and every plant. Use replay-cloud
  for BrowserStack. Bake the replay host into every new build.
- **S3.** Serve from `/Volumes/FleetData/showcase/replay-serve` at the merged
  commit.
- **S4.** Use `EXPECT_REPLAY` in place of `EXPECT_DIGEST`. Set it to the SHA-256
  of the committed `fixtures/index.json` and run the version check before each
  local session.

  ```sh
  curl -fsS http://127.0.0.1:8787/__replay/version |
    jq -e --arg s "$EXPECT_REPLAY" '.fixtures == $s and .latency == "recorded"'
  ```

  For BrowserStack, check the Cloud Run URL for the same SHA and
  `latency == "off"`.
- **S5.** Read `count` from `/__replay/misses` before and after each session.
  If it moves, void the session and post a `BLOCKER` with the new items.
- **S6.** Set `SHOWCASE_RESET_URL=http://127.0.0.1:8787/reset` locally and
  `https://<service URL>/reset` on BrowserStack. Replay sessions run without
  the fixture lock.
- **S7.** VM journey proofs upload on `showcase-proof-vm`. The controller
  excludes any earlier VM sessions on `main` from the baseline. Start the
  replay-era `main` history with the three-session A10 A/A.
- **S8.** Record the main history and PR plants only on the replay. VM sessions
  are journey proofs. End VM use at the close of the recording window.

## Recording and fixture checks

The Showcase lead approves and schedules one VM window. Use the lead's
full PR #8 and #9 checkout SHAs as `E2E_HEAD` and `WDIO_HEAD`. Use running Appium, a leased iOS simulator and a
leased Android emulator or the approved S23. Set `SIMULATOR_UDID`,
`SIMLOCK_IOS_DEVICE_SET`, `ANDROID_SERIAL`, `APP_IOS`, and `APP_ANDROID`.
Set `APPIUM_PORT` when it differs from 4767. Use the base replay-local builds.
Latest and People search coverage comes from the recorder's derived extras.
Before granting GO, manually confirm in Compute Engine that the
`showcase-autostop` schedule is still attached to the `showcase` instance.
The window checks the final VM state using the farm's existing instance-read permission.

```sh
out="/Volumes/FleetData/showcase/replay-rec/$(date +%Y%m%d-%H%M)"
bash showcase/replay/record-window.sh --check-only \
  --e2e-head "$E2E_HEAD" --wdio-head "$WDIO_HEAD" "$out"
# Set GO_TOKEN to the exact W095-REPLAY-GO-<yyyymmdd-hhmm> on the lead's GO line.
bash showcase/replay/record-window.sh --go "$GO_TOKEN" \
  --e2e-head "$E2E_HEAD" --wdio-head "$WDIO_HEAD" "$out"
```

Pick a new output directory with an existing parent outside Git.
`--check-only` runs the unit tests and checks load, port 8787, the CI lock and
the checkout heads, the e2e journey command, the local WDIO configs and the
output path. It exits before the VM or device steps. The full
window holds the fixture lock, records two passes and stops the VM on exit.
If a pass fails, keep the output for diagnosis and wait for the lead's GO
before rerunning. The output is private and can contain VM session tokens.
Keep raw captures outside Git and retain them until A1–A10 pass.

From the replay checkout, build and verify the fixtures offline:

```sh
fixtures=showcase/replay/fixtures
nice -n 15 node showcase/replay/fixtures-build.js \
  --pass "$out/pass1" --pass "$out/pass2" --out "$fixtures" --report "$out/build-report.md"
nice -n 15 node showcase/replay/check.js scan "$fixtures"
du -sk "$fixtures"
find "$fixtures" -type f -size +5M
nice -n 15 node showcase/replay/check.js against-raw --fixtures "$fixtures" \
  --pass "$out/pass1" --pass "$out/pass2"
nice -n 15 node showcase/replay/check.js replay --fixtures "$fixtures"
nice -n 15 node showcase/replay/check.js latency --fixtures "$fixtures"
```

Use a new fixture output path. The builder requires both passes to agree on
repeated keys after scrubbing and reports keys seen in only one pass. Check
that the total is at most 20,480 KiB and no single file exceeds 5 MiB. Commit
only the scrubbed fixture directory after acceptance.

To enforce a miss count before and after a journey:

```sh
nice -n 15 node showcase/replay/check.js misses \
  --base http://127.0.0.1:8787 --expect-count 0
```

## Cloud Run for BrowserStack

The controller deploys from the merged fork after approval. The image
contains the server and scrubbed fixtures. Cloud Run sets `PORT`, uses the
service host as the public origin, and keeps artificial latency off.

```sh
gcloud --project=keepsnappy-showcase services enable \
  run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com
gcloud --project=keepsnappy-showcase run deploy showcase-replay \
  --source=showcase/replay --region=europe-west1 \
  --allow-unauthenticated --min-instances=0 --max-instances=2 \
  --concurrency=80 --cpu=1 --memory=256Mi --timeout=30 --cpu-boost \
  --set-env-vars=REPLAY_LATENCY=off
```

If organization policy blocks `allUsers`, get approval before changing the
invoker configuration. Keep the Cloud Run service, the
`cloud-run-source-deploy` image repository and the Cloud Build bucket when
the VM stack is retired. The BrowserStack prepare hook posts the no-op reset
to warm the service before opening a device session. Verify the deployed
responses before using the service URL in replay-cloud builds.

```sh
nice -n 15 node showcase/replay/check.js replay \
  --fixtures showcase/replay/fixtures --base "$SERVICE_URL"
curl -fsS "$SERVICE_URL/__replay/version"
```
