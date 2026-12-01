// pins: the Showcase feed-tour journey, the same read-only path as
// showcase/journeys/showcase-appium.mjs, written for e2e.
import {expect, test} from 'e2e'
import type {Locator, Screen} from 'e2e'

import {
  assertCleanStart,
  type Band,
  type Gesture,
  ids,
  READY_MS,
  rowsOnScreen,
  swipes,
  touchBand,
} from './support/tour.ts'

// The run starts signed in on the Following feed, with the fixture reset once
// per session before the first run (showcase/e2e/prepare-session.sh). Nothing
// here resets data, signs in or relaunches the app.

// e2e has no step markers, so everything in a run is measured. Every scroll is
// a fixed number of identical swipes, never a search that swipes until a row
// shows. Each swipe stays inside the list's touch band (below the bar over the
// list's top, above the bottom bar) and moves the finger half the band.
const SWIPE_MS = 200
const SWIPE_FROM = 0.75
const SWIPE_TO = 0.25

// Swipes per list. An END count reaches the list's end with a margin (extra
// swipes at the end only bounce). A TOP count brings the first row back on
// screen without a swipe that starts at the top (that one would pull to
// refresh). The fixture's lists have fixed lengths. Calibrated on the iOS
// simulator with the `calibrate` test below.
const FEED_END_SWIPES = 0
const FEED_TOP_SWIPES = 0
const THREAD_END_SWIPES = 0
const THREAD_TOP_SWIPES = 0
const PROFILE_END_SWIPES = 0
const PROFILE_TOP_SWIPES = 0
const MEDIA_END_SWIPES = 0
const MEDIA_TOP_SWIPES = 0

const GESTURE: Gesture = {ms: SWIPE_MS, from: SWIPE_FROM, to: SWIPE_TO}

/** One list of the tour, on screen, with its band and its end rows. */
interface TourList {
  name: 'feed' | 'thread' | 'profile' | 'media'
  band: Band
  first: Locator
  last: Locator
}

/**
 * Walks the tour's four lists in order and hands each to `scroll`, then
 * returns to the Following feed through the same screens.
 */
async function walkLists(
  screen: Screen,
  scroll: (list: TourList) => Promise<void>,
) {
  const bottomBar = screen.getByTestId(ids.bottomBarHome)

  // feed.load
  const feed = screen.getByTestId(ids.feed)
  await expect(feed.getByTestId(ids.postText).first()).toBeVisible({
    timeout: READY_MS,
  })
  const feedFirst = feed.getByTestId(ids.feedFirst)
  await expect(feedFirst).toBeVisible({timeout: READY_MS})

  // feed.scroll, feed.top
  await scroll({
    name: 'feed',
    band: await touchBand(feed, screen.getByTestId(ids.feedTabs), bottomBar),
    first: feedFirst,
    last: feed.getByTestId(ids.oldestPost),
  })

  // open-thread: the feed is back at its first row, so the way to the root
  // post is the same every run.
  const root = feed.getByTestId(ids.rootPost).first()
  await feed.scrollUntilVisible(root, {direction: 'down', timeout: READY_MS})
  await root.tap()
  const thread = screen.getByTestId(ids.thread)
  const anchor = thread.getByTestId(ids.threadAnchor)
  await expect(anchor).toBeVisible({timeout: READY_MS})

  // thread.scroll, thread.top
  await scroll({
    name: 'thread',
    band: await touchBand(
      thread,
      screen.getByTestId(ids.threadBack),
      bottomBar,
    ),
    first: anchor,
    last: thread.getByTestId(ids.lastReply),
  })

  // open-profile
  await thread.getByTestId(ids.threadAuthor).first().tap()
  const posts = screen.getByTestId(ids.profilePosts)
  const firstPost = posts.getByTestId(ids.rootPost).first()
  await expect(firstPost).toBeVisible({timeout: READY_MS})

  // profile.scroll, profile.top
  const profileTabs = screen.getByTestId(ids.profileTabs)
  await scroll({
    name: 'profile',
    band: await touchBand(posts, profileTabs, bottomBar),
    first: firstPost,
    last: posts.getByTestId(ids.oldestPost),
  })

  // tab-switch
  await screen.getByTestId(ids.mediaTab).tap()
  const media = screen.getByTestId(ids.profileMedia)
  const firstMedia = media.getByTestId(ids.newestMediaPost).first()
  await expect(firstMedia).toBeVisible({timeout: READY_MS})

  // media.scroll, media.top
  await scroll({
    name: 'media',
    band: await touchBand(media, profileTabs, bottomBar),
    first: firstMedia,
    last: media.getByTestId(ids.oldestPost),
  })

  // back to the thread, then back-home
  await screen.getByTestId(ids.profileBack).tap()
  await expect(media).toBeHidden({timeout: READY_MS})
  await screen.getByTestId(ids.threadBack).tap()
  await expect(thread).toBeHidden({timeout: READY_MS})
}

const COUNTS = {
  feed: {end: FEED_END_SWIPES, top: FEED_TOP_SWIPES},
  thread: {end: THREAD_END_SWIPES, top: THREAD_TOP_SWIPES},
  profile: {end: PROFILE_END_SWIPES, top: PROFILE_TOP_SWIPES},
  media: {end: MEDIA_END_SWIPES, top: MEDIA_TOP_SWIPES},
} as const

test('feed-tour', async ({app, screen}) => {
  await app.open()
  await assertCleanStart(screen)

  await walkLists(screen, async ({name, band, first, last}) => {
    await swipes(screen, band, GESTURE, 'end', COUNTS[name].end)
    await expect(last).toBeVisible({timeout: READY_MS})
    await swipes(screen, band, GESTURE, 'top', COUNTS[name].top)
    await expect(first).toBeVisible({timeout: READY_MS})
  })

  // open-search
  await screen.getByTestId(ids.bottomBarSearch).tap()
  await expect(screen.getByTestId(ids.search)).toBeVisible({
    timeout: READY_MS,
  })
  await screen.getByTestId(ids.searchInput).fill('lumenfern')

  // search.query
  await screen.getByTestId(ids.searchSubmit).tap()
  const results = screen.getByTestId(ids.searchResults)
  await expect(results).toBeVisible({timeout: READY_MS})

  // open-result, then back to the results
  const thread = screen.getByTestId(ids.thread)
  await results.getByTestId(ids.postText).first().tap()
  await expect(thread.getByTestId(ids.threadAnchor)).toBeVisible({
    timeout: READY_MS,
  })
  await screen.getByTestId(ids.threadBack).tap()
  await expect(thread).toBeHidden({timeout: READY_MS})

  // back-home-2
  await screen.getByTestId(ids.bottomBarHome).tap()
  await expect(screen.getByTestId(ids.home)).toBeVisible({timeout: READY_MS})
})

// Never measured: the measured command leaves out the `calibrate` tag. It
// walks the same lists with the same gesture, one swipe at a time, and prints
// a `calibrate` line per swipe (the rows on screen) and a `calibrate-result`
// line per list: the first swipe that showed the last row, and the first
// swipe back that showed the first row.
const MAX_SWIPES = 40
const END_EXTRA = 2

test('calibrate', {tags: ['calibrate']}, async ({app, screen}) => {
  await app.open()
  await assertCleanStart(screen)

  await walkLists(screen, async ({name, band, first, last}) => {
    const log = (toward: string, n: number, hit: boolean, rows: string[]) =>
      console.log(
        `calibrate ${JSON.stringify({list: name, toward, n, hit, rows, band})}`,
      )
    let end = 0
    for (let n = 1; n <= MAX_SWIPES && (!end || n <= end + END_EXTRA); n++) {
      await swipes(screen, band, GESTURE, 'end', 1)
      const hit = await last.isVisible()
      log('end', n, hit, await rowsOnScreen(screen))
      if (hit && !end) end = n
    }
    if (!end) throw new Error(`${name}: no end after ${MAX_SWIPES} swipes`)
    for (let n = 1; n <= MAX_SWIPES; n++) {
      await swipes(screen, band, GESTURE, 'top', 1)
      const hit = await first.isVisible()
      log('top', n, hit, await rowsOnScreen(screen))
      if (hit) {
        console.log(`calibrate-result ${JSON.stringify({list: name, end, top: n})}`)
        return
      }
    }
    throw new Error(`${name}: first row not back after ${MAX_SWIPES} swipes`)
  })

  await screen.getByTestId(ids.bottomBarHome).tap()
  await expect(screen.getByTestId(ids.home)).toBeVisible({timeout: READY_MS})
})
