# Showcase journey releases

## Version `426d8656f185`

Previous version `71c402bea488`. W095 modals fix
([#2548](https://github.com/arekkubaczkowski/keepsnappy/issues/2548)). No
measured step changes: the 17 step names, gestures, selectors, checks and
windows are the same on iOS and Android.

What changes, all outside the measured steps:

- **Start guard.** Before `feed.load` the journey calls `assertNoModal`. It
  reads the system alert endpoint once (`GET /alert/text`) and looks once for
  any test id ending in `Dialog` or `Modal`. If either finds something, the run
  fails with an error that says what was on screen. It never waits for, answers
  or taps a modal. These two lookups sit outside any step, so no step's lookup
  budget moves.
- **No login form.** `setup` and `beforeLaunch` no longer open the Sign in form,
  type a password, or use the sign-out button and confirm sheet. They open app
  links instead: `intent/showcase-signout`, then the fixture reset, then
  `intent/showcase-signin`. The measured iterations still start signed in on the
  Following feed. The reset and sign-in stay inside `beforeLaunch`, so their
  time is outside the measured launch. The `SHOWCASE_READER_PASSWORD` variable
  is no longer read.

The app, seed and journey change together (a new Showcase build is needed), so
the series restarts with that build and nothing compares across it.

## Version `71c402bea488`

Previous version `1c84c6758342`. The only change is the app id the journey
launches: `app.bundleId` is now `com.keepsnappy.showcase` (was
`xyz.blueskyweb.app`) on iOS and Android, because the Showcase build moved to
that id (iOS signing uses another Apple team; Android follows so the driver
keeps one id for both platforms). Step names, gestures, selectors and measured
windows are unchanged. The content hash changes because the id is part of the
journey source; it applies only to builds with the new id, so there is no
same-series comparison with builds that carry the old one.

## Version `1c84c6758342`

Previous version `dcf207eb06de`. On iOS and Android, `feed.scroll`,
`thread.scroll`, `profile.scroll`, and `media.scroll` measure three
controlled flings toward the end. The new `feed.top`, `thread.top`,
`profile.top`, and `media.top` steps measure the returns. Each list uses
one driver `scrollCycles` cycle with its seeded first and last rows. The
fixture sorts replies oldest first so Quiet Orchard is the final reply.

Navigation finishes each leg outside its measurement window. The return
keeps Agenci's F7 allowance (rulebook §2 allow-list entry "scrollCycles/topMeasured Android top step:
F7 soft check + list/row refinds (driver-internal)", up to 5 lookups, approved by Agenci 2026-11-29,
tracked in [#2641](https://github.com/arekkubaczkowski/keepsnappy/issues/2641); drop the entry when #2641 lands).
Same-series A/A and app-owner sign-off are pending the first measuring
build and are required before pinning.

## Version `dcf207eb06de`

Previous version `ef967fe8526a`. The measured windows for `feed.scroll`,
`thread.scroll`, `profile.scroll`, and `media.scroll` change on iOS and Android.
The step names are unchanged. Each step now uses the driver's `topMeasured`
helper for the return from a seeded target toward the first row. The helper
plans two controlled gestures and can stop after the first when the first
row is already shown (F7). Approaches to the seeded targets and completion
of the return are navigation passes outside the measured steps.

This follows Agenci's 2026-11-29 18:35 ruling in
`giga2-scratch/inbox/showcase.md` ([#2621](https://github.com/arekkubaczkowski/keepsnappy/issues/2621)).
The direction, gesture counts and start states change. Get app-owner review
and the same-series device proof before pinning this instrument bundle.

## Version `ef967fe8526a`

Previous version `0155c67ac3ad`. Source `showcase-appium.mjs`, W095 S3c
([#2621](https://github.com/arekkubaczkowski/keepsnappy/issues/2621)).
Both versions use the Appium driver's 12-character content hash.

Declare changed measurement windows on iOS and Android for all 13 steps:

- `feed.load` waits for a scoped Following row.
- `feed.scroll`, `thread.scroll`, `profile.scroll`, and `media.scroll`
  use controlled FLING gestures. List positioning and the return to the thread
  anchor run in navigation passes.
- `open-thread`, `open-profile`, and `open-result` resolve scoped target rows
  before the measured tap, then check the destination screen or list.
- `tab-switch`, `back-home`, `open-search`, `search.query`, and
  `back-home-2` each use one action and one condition. Intermediate backs and
  typing the search term run in navigation passes. Search submission uses the
  native autocomplete action on both platforms.

The farm also refreshes the fixture and the reader session before each measured
launch, so launch and whole-run measurements can move. Include this declaration
in the next instrument bundle after the app owner reviews the measured windows
and the same-series device proof is available.
