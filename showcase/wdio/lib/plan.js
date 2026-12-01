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

// Scroll spec v2 (W095 FLING-SPEC.md), the same values as e2e PR #8: per list, FLINGS.end
// flings toward the end (the list need not reach it), settle, FLINGS.top flings back, settle,
// first-row check. TOP_FLINGS lowers the up-fling count for a list where calibration saw a
// pull-to-refresh. ROOT_DRAGS: precise drags from the settled top of the feed to the root post.
// Calibrated per platform, unmeasured (W095). Never edited by hand.
export const FLINGS = {end: 3, top: 3}
// Copied from e2e PR #8 head 34ee1965ac4d6b83145daedab2a9a673a1d2b6f6 (IOS_TOP_FLINGS, ANDROID_TOP_FLINGS).
export const TOP_FLINGS = {
  ios: {feed: 3, thread: 3, profile: 3, media: 3},
  android: {feed: 2, thread: 1, profile: 2, media: 2},
}
export const ROOT_DRAGS = {ios: null, android: null}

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
