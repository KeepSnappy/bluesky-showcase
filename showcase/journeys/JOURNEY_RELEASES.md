# Showcase journey releases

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
