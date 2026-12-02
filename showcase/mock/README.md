# Showcase mock server

Run the Showcase journeys with the fixed field-notebook seed. The server
provides the session, Following timeline, thread, profile, search, and images
used by the app. It needs Node.js 22+ and has no runtime dependencies.

## Run locally

From the repository root:

```sh
node showcase/mock/server.js
curl -fsS http://127.0.0.1:8787/__replay/version
```

Open a **replay-local** Showcase build. Both
`EXPO_PUBLIC_SHOWCASE_PDS` and `EXPO_PUBLIC_SHOWCASE_APPVIEW` in that build
point to `http://127.0.0.1:8787`. The chat and signed-in AppView requests
arrive at the PDS origin with their proxy headers. Search V2 uses the
public AppView origin directly. Chat calls receive the old VM's empty
HTTP 404 from its public route allowlist. This expected response leaves
the miss and reject counters untouched.

On the Samsung S23, connect it via USB with Android debugging enabled and
forward the phone's loopback port to the development machine:

```sh
adb reverse tcp:8787 tcp:8787
```

Use `adb -s <serial> reverse tcp:8787 tcp:8787` if several Android devices
are connected.

| Option | Default | Effect |
| --- | --- | --- |
| `--volume N` | `0` | Adds `N` deterministic Following posts to the 600 seeded posts and replies. The default Following feed has 80 posts. |
| `--reset-port PORT` | Disabled | Starts a separate loopback listener for `POST /reset`. |
| `--latency MS` | 60 ms XRPC, 30 ms images | Uses the same fixed delay for XRPC and images. Pass `--latency 0` for immediate responses. |
| `MOCK_HOST` | `127.0.0.1` | Sets the bind address. |
| `PORT` | `8787` | Sets the HTTP port. The app's baked-in origin must use the same port. |
| `MOCK_PUBLIC_ORIGIN` | `http://127.0.0.1:8787` | Sets the fixed origin for the session's DID document and image URLs. |

```sh
node showcase/mock/server.js --volume 400 --latency 0
```

## Prepare a journey session

Set `SHOWCASE_RESET_URL=http://127.0.0.1:8787/reset` in the shell that runs
the prepare command. For example, from the checkout containing the e2e journey:

```sh
SHOWCASE_RESET_URL=http://127.0.0.1:8787/reset showcase/e2e/prepare-session.sh ios
```

For WebdriverIO, run its prepare spec from `showcase/wdio`:

```sh
SHOWCASE_RESET_URL=http://127.0.0.1:8787/reset WDIO_SPEC=./specs/prepare-session.e2e.js \
  node_modules/.bin/wdio run wdio.ios.conf.js
```

The Appium journey's `--prepare` mode reads the same environment variable.
To use the prepare scripts' default reset URL, start the mock with
`node showcase/mock/server.js --reset-port 1987`. The extra listener binds
to `127.0.0.1` and serves only `POST /reset`.

## Check requests

`GET /__replay/version` reports the seed size, volume, delays, and separate
`misses` and `rejects` counters. An unknown route returns HTTP 404 and logs
`MOCK MISS <method> <path>`. A failed request validation logs
`MOCK REJECT <status> <method> <path> <reason>`.
Check `GET /__replay/misses` before and after each journey. It combines both
counters in `count` and lists the last 1,000 failures. A clean run adds zero
misses and zero rejects. `POST /reset` returns 204 without clearing counters.

## Fixture images

The mock serves committed renditions at the same blob URLs regardless of
format. The four AppView presets use its WebP default and also accept the
`@jpeg` and `@webp` suffixes. The old VM had no `avatar_thumbnail` route.
The mock supplies a 128 × 128 JPEG there for the app's small-avatar rewrite.

| Preset | Dimensions | Resize mode |
| --- | --- | --- |
| `avatar` | 1000 × 1000 | Cover |
| `avatar_thumbnail` | 128 × 128 | Cover |
| `banner` | 3000 × 1000 | Cover |
| `feed_thumbnail` | 2000 × 1432 | Fit inside 2000 × 2000 |
| `feed_fullsize` | 1000 × 716 | Fit inside 1000 × 1000 |

The renditions were generated from `images/avatar.png` and
`images/landscape.jpg` using the `@atproto/bsky` 0.1.4 image processor
and Sharp 0.33.5 at quality 100. The originals provide the seed blob CIDs.

## Cloud Run for BrowserStack

Deploy this directory as its own service. Use your Google Cloud project and
region. The Dockerfile listens on the port Cloud Run supplies.

```sh
gcloud run deploy showcase-mock \
  --source=showcase/mock --region=europe-west1 \
  --no-invoker-iam-check --min-instances=0
```

Set `MOCK_PUBLIC_ORIGIN` on the service to its public HTTPS origin. Use that
same origin for both Showcase origins in the **replay-cloud** app build and
use `did:web:showcase-replay.invalid` for
`EXPO_PUBLIC_BLUESKY_PROXY_DID`. The BrowserStack prepare hook can warm a
scaled-to-zero service with `POST /reset` before the measured journey.

## Verify

```sh
npm ci --prefix showcase/mock --ignore-scripts
node --test --test-concurrency=1 showcase/mock/test/mock.test.js
```

The tests use the fork's lexicons and loopback HTTP. They exercise the
mapped routes at both the original size and `--volume 400`.
