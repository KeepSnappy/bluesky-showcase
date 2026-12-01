# Showcase WebdriverIO journey releases

## Version `13990f02e504`

First WebdriverIO version. It mirrors driver journey `426d8656f185` and
[Showcase e2e PR #8](https://github.com/KeepSnappy/bluesky-showcase/pull/8).
This draft version records the journey with its scroll counts pending.

## Version `babc53032821`

Scroll spec v5 (W095 FLING-SPEC.md, 12-01): 17 measured steps by default. Every list scrolls
with 3 drags without momentum (0.85 to 0.15 of the touch band, 500 ms, 150 ms hold) and returns
to the top exactly: the active Home tab for the feed, the active profile pager tab for Posts and
Media, 3 drags up for the thread. The root post is reached with precise drags until it is whole
in the band. Prepare can skip the fixture reset (`SHOWCASE_RESET=0`). With `SHOWCASE_LIKE=1`
(journey v6, 19 steps) `like` and `unlike` toggle the like on the thread's root post after
`thread.top`; the fixture VM does not register that write, so v6 is for a server that does.
Not comparable with `13990f02e504`.
