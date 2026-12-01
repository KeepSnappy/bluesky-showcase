export const BUNDLE = 'com.keepsnappy.showcase'
export const SCHEME = 'bluesky://'
export const READY_MS = 30_000
export const POLL_MS = 200
export const SWIPE = {ms: 200, from: 0.75, to: 0.25}
export const PRECISE = {from: 0.8, to: 0.2, moveMs: 600, holdMs: 150}
export const MIN_BAND = 200

export const SETTLE = {gapMs: 200, maxMs: 3000}

// Swipe counts per platform. iOS: copied from e2e PR #8 (W095 plan, B2).
// Android: calibrated on the S23 (W095 brief rule). Never edited by hand.
const NOT_SET = () => ({
  feed: {end: null, top: null},
  thread: {end: null, top: null},
  profile: {end: null, top: null},
  media: {end: null, top: null},
  root: {drags: null},
})
export const COUNTS = {
  ios: NOT_SET(),
  android: NOT_SET(),
}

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
