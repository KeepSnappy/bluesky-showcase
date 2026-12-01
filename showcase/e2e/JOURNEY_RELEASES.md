# feed-tour (e2e) journey versions

A new version changes what a run measures, so no session from an older version is compared with a newer one. Scroll specs: `giga2-scratch/work/W095/FLING-SPEC.md` (W095, #2548).

## v7 (12-01 22:2x)
v5 plus one change before `open-thread`: wait for the feed to be idle (its first visible row's frame equal in two reads 200 ms apart, at most 5 s), approach the root post as before, then wait until the root post's own frame is stable the same way before tapping it. Why: on the iOS simulator, a tap while the row was still moving missed it and the thread never opened (5 of 6 runs with an unsettled start failed in the overhead worker's sessions 5b2c91dd and 4c4963f2; settled starts passed). v6's like/unlike (`SHOWCASE_LIKE=1`) is unchanged and still off by default.

## v6 (12-01 20:55)
v5 plus `like` and `unlike` of the thread's root post after `thread.top`, only with `SHOWCASE_LIKE=1` (the mock server, whose writes are stubs). A like at the start fails the run: "root already liked at start".

## v5 (12-01 20:37)
Each list: 3 slow pans down (0.85 → 0.15 of the touch band, 1800 ms; agent-device 0.21.22 can't hold before lifting), idle, then an exact return to the top: the feed by the active Home tab, profile Posts and Media by their active pager tab, the thread by 3 mirrored pans. Back from the profile by `profileHeaderBackBtn` (Android) or its fixed place (iOS, where the banner hides it). VM proofs: sim run set 59f7ed1c, S23 run set edd43076, both CONSISTENT.

## v1–v4 (12-01, superseded the same evening)
Fixed short swipes to the end (v1), long flings (v2, v3), slow drags with a drag-back to the top (v4). Their sessions are proofs only.
