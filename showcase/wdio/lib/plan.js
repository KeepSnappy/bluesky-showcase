export const BUNDLE = 'com.keepsnappy.showcase'
export const SCHEME = 'bluesky://'
export const READY_MS = 30_000
export const POLL_MS = 200
// Scroll spec v4/v5 (W095 FLING-SPEC.md): one scroll is a drag without momentum, from 0.85 to 0.15 of
// the touch band over 500 ms, a 150 ms hold, then lift. Up is the mirror.
export const DRAG = {from: 0.85, to: 0.15, moveMs: 500, holdMs: 150}
// Match the e2e pan on Android so three return drags still reach the thread root.
export const THREAD_OUTBOUND_DRAG = {ios: DRAG, android: {...DRAG, moveMs: 1800, holdMs: 0}}
export const PRECISE = {from: 0.8, to: 0.2, moveMs: 600, holdMs: 150}
export const MIN_BAND = 200

export const SETTLE = {gapMs: 200, maxMs: 3000}
// Settle after the drags: the first shown row's rect equal in two reads, else "<list> did not settle".
export const IDLE = {gapMs: 200, maxMs: 5000}

// Scroll spec v5: every list gets SCROLLS.down drags toward the end and a settle. Back to the top
// exactly, with the app's own control where there is one: the active Home tab (scrolls to the top
// and reloads the feed), the active profile pager tab (scrollSectionToTop, no reload). The thread
// has none and takes SCROLLS.up drags back. Then a settle and the first-row check.
export const SCROLLS = {down: 3, up: 3}
export const TOP_TAP = {
  feed: 'bottomBarHomeBtn',
  profile: 'profilePager-selector-0',
  media: 'profilePager-selector-2',
}
// The root approach drags one precise stroke at a time until the root post is whole in the band.
export const ROOT_MAX_DRAGS = 15

// SHOWCASE_LIKE=1: journey v6, with like and unlike after thread.top (lib/like.js).
export const LIKE = process.env.SHOWCASE_LIKE === '1'

export const STEPS_V5 = [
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

export const STEPS_V6 = [
  ...STEPS_V5.slice(0, STEPS_V5.indexOf('thread.top') + 1),
  'like',
  'unlike',
  ...STEPS_V5.slice(STEPS_V5.indexOf('thread.top') + 1),
]
export const STEPS = LIKE ? STEPS_V6 : STEPS_V5
