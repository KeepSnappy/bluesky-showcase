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
  settle,
  swipes,
  touchBand,
} from './support/tour.ts'

// The run starts signed in on the Following feed, with the fixture reset once
// per session before the first run (showcase/e2e/prepare-session.sh). Nothing
// here resets data, signs in or relaunches the app.

// e2e has no step markers, so everything in a run is measured. Every scroll is
// a fixed number of identical long flings (W095 scroll spec v2), never a
// search that swipes until a row shows. Each fling stays inside the list's
// touch band (below the bar over the list's top, above the bottom bar).
const FLING: Gesture = {from: 0.85, to: 0.15, ms: 120}
const FLINGS = {end: 3, top: 3}

// Up-flings per list and platform: FLINGS.top unless calibration showed the
// list back at its top before the last one, which would then start at the top
// and pull to refresh. Calibrated with the `calibrate` test below, 3 passes
// per list. Android, Samsung S23 (SM-S911B), 12-01: the top came after up-fling
// feed 2/2/2, thread 1/1/1, profile 3/3/2, media 2/2/3; with 2 up-flings the
// profile and media first rows are shown in 3/3 passes. iOS: not calibrated
// yet, so the default.
const IOS_TOP_FLINGS = {feed: 3, thread: 3, profile: 3, media: 3}
const ANDROID_TOP_FLINGS = {feed: 2, thread: 1, profile: 2, media: 2}

/** One list of the tour, on screen, with its touch band and first row. */
interface TourList {
  name: 'feed' | 'thread' | 'profile' | 'media'
  list: Locator
  band: Band
  first: Locator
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
    list: feed,
    band: await touchBand(feed, screen.getByTestId(ids.feedTabs), bottomBar),
    first: feedFirst,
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
    list: thread,
    band: await touchBand(
      thread,
      screen.getByTestId(ids.threadBack),
      bottomBar,
    ),
    first: anchor,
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
    list: posts,
    band: await touchBand(posts, profileTabs, bottomBar),
    first: firstPost,
  })

  // tab-switch
  await screen.getByTestId(ids.mediaTab).tap()
  const media = screen.getByTestId(ids.profileMedia)
  const firstMedia = media.getByTestId(ids.newestMediaPost).first()
  await expect(firstMedia).toBeVisible({timeout: READY_MS})

  // media.scroll, media.top
  await scroll({
    name: 'media',
    list: media,
    band: await touchBand(media, profileTabs, bottomBar),
    first: firstMedia,
  })

  // back to the thread, then back-home
  await screen.getByTestId(ids.profileBack, {visible: true}).first().tap()
  await expect(media).toBeHidden({timeout: READY_MS})
  await screen.getByTestId(ids.threadBack).tap()
  await expect(thread).toBeHidden({timeout: READY_MS})
}

function topFlingsFor(platform: string) {
  if (platform === 'ios') return IOS_TOP_FLINGS
  if (platform === 'android') return ANDROID_TOP_FLINGS
  throw new Error(`no fling counts for platform ${platform}`)
}

test('feed-tour', async ({app, screen, platform}) => {
  const topFlings = topFlingsFor(platform)
  await app.open()
  await assertCleanStart(screen)

  // <list>.scroll: flings to the end, settle; <list>.top: flings back,
  // settle, then the first row must be on screen.
  await walkLists(screen, async ({name, list, band, first}) => {
    await swipes(screen, band, FLING, 'end', FLINGS.end)
    await settle(list, name)
    await swipes(screen, band, FLING, 'top', topFlings[name])
    await settle(list, name)
    if (!(await first.isVisible())) {
      throw new Error(`${name}: the first row is not back after the top flings`)
    }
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
// walks the same lists with the same flings, 3 passes per list: the end
// flings back to back, a settle, then the up-flings one at a time, each
// followed by a settle. It prints a `calibrate` line per up-fling: whether the
// first row is shown and whether it sits where it sat at the top on arrival
// (at rest within 2 pt). A list back at its top before its last up-fling
// would pull to refresh on that fling: give it fewer up-flings.
const PASSES = 3

test('calibrate', {tags: ['calibrate']}, async ({app, screen}) => {
  await app.open()
  await assertCleanStart(screen)

  await walkLists(screen, async ({name, list, band, first}) => {
    const home = await first.boundingBox()
    if (!home) throw new Error(`${name}: the first row has no frame on arrival`)
    const reached: number[] = []
    for (let pass = 1; pass <= PASSES; pass++) {
      await swipes(screen, band, FLING, 'end', FLINGS.end)
      await settle(list, name)
      let at = 0
      for (let k = 1; k <= FLINGS.top; k++) {
        await swipes(screen, band, FLING, 'top', 1)
        await settle(list, name)
        const shown = await first.isVisible()
        const rect = shown ? await first.boundingBox() : null
        const atTop = shown && !!rect && Math.abs(rect.y - home.y) <= 2
        const rows = await rowsOnScreen(screen)
        console.log(
          `calibrate ${JSON.stringify({list: name, pass, upFling: k, shown, atTop, y: rect?.y, homeY: home.y, rows})}`,
        )
        if (atTop) {
          at = k
          break
        }
      }
      reached.push(at)
      if (!at) {
        // Not back at the top: finish the way unmeasured for the next pass.
        await list.scrollUntilVisible(first, {direction: 'up', timeout: READY_MS})
        await settle(list, name)
      }
    }
    console.log(
      `calibrate-result ${JSON.stringify({list: name, topReachedAtUpFling: reached, band})}`,
    )
  })

  await screen.getByTestId(ids.bottomBarHome).tap()
  await expect(screen.getByTestId(ids.home)).toBeVisible({timeout: READY_MS})
})
