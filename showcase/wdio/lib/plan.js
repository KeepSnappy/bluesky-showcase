export const BUNDLE = 'com.keepsnappy.showcase'
export const SCHEME = 'bluesky://'
export const READY_MS = 30_000
export const POLL_MS = 200
export const SWIPE = {ms: 200, from: 0.75, to: 0.25}
export const PRECISE = {from: 0.8, to: 0.2, moveMs: 600, holdMs: 150}
export const MIN_BAND = 200

// Awaiting calibrated counts from e2e PR #8 (W095 plan, B2).
export const COUNTS = {
  feed: {end: null, top: null},
  thread: {end: null, top: null},
  profile: {end: null, top: null},
  media: {end: null, top: null},
  root: {drags: null},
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
