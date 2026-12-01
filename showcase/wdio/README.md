# Showcase feed tour with WebdriverIO and Appium

This JavaScript suite runs the 17-step Showcase feed tour with WebdriverIO
and Appium. It starts on the signed-in Following feed, visits a thread and
the author's Posts and Media tabs, then searches for the author and returns
home. The app's KeepSnappy SDK records places from screen changes and taps.

Each list gets three long flings toward its end (0.85 to 0.15 of the list's
touch band in 120 ms), a settle, then three flings back to the top, a settle,
and a first-row check. The list does not have to reach its end. The values
match [Showcase e2e PR #8](https://github.com/KeepSnappy/bluesky-showcase/pull/8).
A list whose up-flings pulled to refresh during calibration gets two up-flings
(`TOP_FLINGS`). The feed's root post is reached with a calibrated number of
precise drags (`ROOT_DRAGS`); a tour refuses to start until its platform's
count is set.

## Install and check

Run the following from this directory with Node 22.23.4. The lockfile pins
WebdriverIO and its services. Run Appium and its platform driver separately.

```sh
npm ci --ignore-scripts
node tools/check-steps.mjs
for f in lib/*.js specs/*.js tools/*.mjs wdio.*.conf.js; do
  node --check "$f" || exit 1
done
```

## Local simulator or Android device

Install a Showcase measuring build with bundle ID `com.keepsnappy.showcase`.
The fixture reset must be reachable from the host that runs WebdriverIO. Open
the fixture tunnel to `http://127.0.0.1:1987/reset` or set `SHOWCASE_RESET_URL`
to another reachable reset endpoint. The public fixture site does not serve
the reset route.

Start the Appium server with the appropriate platform driver and set
`APPIUM_PORT` if it differs from 4767. On the Showcase Mini the prebuilt
WebDriverAgent pairs with Appium 2.19.0 and XCUITest 9.9.6. Android uses
Appium 2.19.0 and UiAutomator2 4.2.9.

Select the platform and device in your shell.

```sh
# iOS simulator
export SIMULATOR_UDID='<simulator udid>'
conf=wdio.ios.conf.js
platform=ios-sim
device="$SIMULATOR_UDID"

# Android device (use these settings for Android instead)
# export ANDROID_SERIAL='<device serial>'
# conf=wdio.android.conf.js
# platform=android-device
# device="$ANDROID_SERIAL"
```

Prepare once per session. The preparation spec signs out, resets the fixture,
signs in, and terminates the app.

```sh
WDIO_SPEC=./specs/prepare-session.e2e.js node_modules/.bin/wdio run "$conf"
```

For a smoke run, start with a new JSONL output file.

```sh
WDIO_STEPS_OUT=out/smoke-steps.jsonl node_modules/.bin/wdio run "$conf"
node tools/check-run-steps.mjs out/smoke-steps.jsonl
```

For a measured session, make `KEEPSNAPPY_KEY` available to the KeepSnappy CLI.
Use a fresh output directory for each session since the step log is append-only.

```sh
WDIO_STEPS_OUT=out/local-steps.jsonl \
  keepsnappy run --config keepsnappy.yml \
  --platform "$platform" --device "$device" \
  --repeat 3 --scenario feed-tour-wdio --upload --wait --wait-timeout 20 --no-notify \
  --commit 51038abc5b160638e36ec792a7451b54be80def7 --branch showcase-wdio-journey \
  --out out/local -- node_modules/.bin/wdio run "$conf"
node tools/check-run-steps.mjs out/local-steps.jsonl
```

With a custom iOS simulator device set, also pass `--device-set`
to `keepsnappy run`. Local runs leave automatic alert acceptance and
permission grants off. Each tour fails if it starts with a visible system
alert or app modal.

## BrowserStack

After both local devices pass acceptance, use Android first (Google Pixel 9 Pro,
Android 15.0), then iPhone 15 Pro with iOS 17. Use the same host-side fixture
tunnel. The WebdriverIO process resets the fixture before creating the session,
and the launcher stops without opening a session if the reset fails.

Set `KEEPSNAPPY_KEY`, `BROWSERSTACK_USERNAME`, `BROWSERSTACK_ACCESS_KEY`, and
`SHOWCASE_BS_APP` in the environment. The app value is the path to the
Showcase measuring APK or IPA, or a BrowserStack `bs://` app ID. Use a fresh
output directory for every farm run. This example uses Android.

```sh
(
  set -e
  mkdir -p out
  JV=$(node tools/journey-version.mjs)
  export SHOWCASE_PLATFORM=android
  export SHOWCASE_BS_BUILD="w095-wdio-android-$(date +%m%d-%H%M)"
  export KEEPSNAPPY_TOKENS_JS=out/keepsnappy-tokens.js
  export WDIO_STEPS_OUT=out/farm-steps.jsonl

  keepsnappy farm open --config keepsnappy.yml --platform android \
    --device-provider browserstack --device-model 'Google Pixel 9 Pro' --device-os 15.0 \
    --journeys feed-tour-wdio --repeat 1 --driver appium \
    --driver-version webdriverio@10.2.0 --journey-version "$JV" \
    --tokens-js "$KEEPSNAPPY_TOKENS_JS" --state out/farm-state.json \
    --branch showcase-wdio-journey --commit 51038abc5b160638e36ec792a7451b54be80def7 \
    --no-notify
  trap 'keepsnappy farm close --state out/farm-state.json --wait --out out' EXIT

  node_modules/.bin/wdio run wdio.browserstack.conf.js
  node tools/check-run-steps.mjs "$WDIO_STEPS_OUT"
)
```

For iOS, use `ios` in `SHOWCASE_PLATFORM` and `--platform`, set the build name
for iOS, and pass `--device-model 'iPhone 15 Pro' --device-os 17`. BrowserStack
automatically accepts alerts on iOS and grants permissions on Android. The
farm token file holds live tokens. Keep it out of logs and Git. `farm close`
scrubs it and reports whether each activated run uploaded data.

## Measurement details

- Mocha records the 17 measured step names in order with retries disabled.
  KeepSnappy results are per place because the suite sends no step markers.
- A farm run carries the journey hash from `tools/journey-version.mjs` and
  `webdriverio@10.2.0` as its driver version. The local KeepSnappy command
  records no journey hash and neither path supplies per-step fingerprints.
- BrowserStack chooses Appium and driver versions. Capture the effective
  versions during acceptance. Farm metadata does not record host load.
- The farm spec opens an activation link for each token, then flushes the SDK
  at the end of the run. Check the `farm close` output for data from every run.
