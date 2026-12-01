export const BUNDLE = 'com.keepsnappy.showcase'
export const SCHEME = 'bluesky://'
export const READY_MS = 30_000
export const POLL_MS = 200
// One long fling across most of the touch band, released while moving so the list coasts.
export const FLING = {from: 0.85, to: 0.15, ms: 120}
export const PRECISE = {from: 0.8, to: 0.2, moveMs: 600, holdMs: 150}
export const MIN_BAND = 200

export const SETTLE = {gapMs: 200, maxMs: 3000}
// Settle after flings: the first shown row's rect equal in two reads, else "<list> did not settle".
export const IDLE = {gapMs: 200, maxMs: 5000}

// Scroll spec v3 (W095 FLING-SPEC.md): every <list>.scroll is FLINGS.down flings toward the end,
// then a settle; no end check. Back to the top: the feed taps the active Home tab (the app scrolls
// to the top and reloads the feed); thread, profile and media use TOP_METHOD: 'flings' is FLINGS.up
// flings toward the top (a pull-to-refresh is accepted), 'statusBar' is one tap on the iOS status
// bar. Then a settle and the first-row check.
export const FLINGS = {down: 3, up: 3}
export const TOP_METHOD = {
  ios: {thread: 'statusBar', profile: 'statusBar', media: 'statusBar'},
  android: {thread: 'flings', profile: 'flings', media: 'flings'},
}
// Precise drags from the top of the feed to the root post, per platform.
// android: S23 (SM-S911B) 12-01, back to back from the top: the root post at y 997 of band 354-2055
// after 8 drags; after 7 it was still one row below the screen.
export const ROOT_DRAGS = {ios: null, android: 8}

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
