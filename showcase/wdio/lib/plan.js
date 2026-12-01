export const BUNDLE = 'com.keepsnappy.showcase'
export const SCHEME = 'bluesky://'
export const READY_MS = 30_000
export const POLL_MS = 200
// Scroll spec v4 (W095 FLING-SPEC.md): one scroll is a drag without momentum, from 0.85 to 0.15 of
// the touch band over 500 ms, a 150 ms hold, then lift. Up is the mirror.
export const DRAG = {from: 0.85, to: 0.15, moveMs: 500, holdMs: 150}
export const PRECISE = {from: 0.8, to: 0.2, moveMs: 600, holdMs: 150}
export const MIN_BAND = 200

export const SETTLE = {gapMs: 200, maxMs: 3000}
// Settle after the drags: the first shown row's rect equal in two reads, else "<list> did not settle".
export const IDLE = {gapMs: 200, maxMs: 5000}

// Every list: SCROLLS.down drags toward the end, a settle, SCROLLS.up drags back, a settle, then
// the first-row check. The same distance each way, so the list ends where it started.
export const SCROLLS = {down: 3, up: 3}
// Precise drags from the top of the feed to the root post, per platform.
// android: S23 (SM-S911B) 12-01, back to back from the top: the root post at y 997 of band 354-2055
// after 8 drags; after 7 it was still one row below the screen.
// ios: the S23 count (each drag is the same band fraction and the feed rows match); the sim smoke checks it.
export const ROOT_DRAGS = {ios: 8, android: 8}

export const STEPS = [
  'feed.load',
  'feed.scroll',
  'feed.top',
  'open-thread',
  'thread.scroll',
  'thread.top',
  'open-profile',
  'profile.scroll',
  'profile.top',
  'tab-switch',
  'media.scroll',
  'media.top',
  'back-home',
  'open-search',
  'search.query',
  'open-result',
  'back-home-2',
]
