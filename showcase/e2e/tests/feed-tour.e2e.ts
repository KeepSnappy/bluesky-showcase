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
  settle,
  swipes,
  touchBand,
} from './support/tour.ts'

// The run starts signed in on the Following feed, with the fixture reset once
// per session before the first run (showcase/e2e/prepare-session.sh). Nothing
// here resets data, signs in or relaunches the app.

// e2e has no step markers, so everything in a run is measured. Scroll spec v3
// (W095): every list scrolls down with exactly 3 long flings, back to back,
// inside its touch band (below the bar over the list, above the bottom bar),
// then waits for idle. The list doesn't have to reach its end.
const FLING: Gesture = {from: 0.85, to: 0.15, ms: 120}
const DOWN_FLINGS = 3
const UP_FLINGS = 3

// Back to the top. The Home feed: a tap on the active Home tab (the app
// scrolls to the top and reloads the feed). The pushed lists: one status-bar
// tap on iOS, or UP_FLINGS mirrored flings (a pull to refresh at the top is
// accepted). Decided per list in the one smoke run (SHOWCASE_TOUR_DECIDE=1),
// then fixed for every measured run.
type TopMethod = 'statusBar' | 'flings'
// iOS smoke 12-01 20:00 (iPhone 17 sim): one status-bar tap didn't bring the
// first row back on any pushed list; 3 up-flings did, so iOS uses flings too.
const IOS_TOP = {thread: 'flings', profile: 'flings', media: 'flings'} as const
const ANDROID_TOP = {thread: 'flings', profile: 'flings', media: 'flings'} as const
// A point in the status bar, the top centre of the screen.
const STATUS_BAR_Y = 20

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

function topMethods(platform: string): Record<'thread' | 'profile' | 'media', TopMethod> {
  if (platform === 'ios') return IOS_TOP
  if (platform === 'android') return ANDROID_TOP
  throw new Error(`no top method for platform ${platform}`)
}

async function backToTop(screen: Screen, method: TopMethod, band: Band) {
  if (method === 'statusBar') {
    await screen.tapAt({x: band.x, y: STATUS_BAR_Y})
  } else {
    await swipes(screen, band, FLING, 'top', UP_FLINGS)
  }
}

test('feed-tour', async ({app, screen, platform}) => {
  const methods = topMethods(platform)
  const decide = process.env.SHOWCASE_TOUR_DECIDE === '1'
  await app.open()
  await assertCleanStart(screen)

  await walkLists(screen, async ({name, list, band, first}) => {
    // <list>.scroll
    await swipes(screen, band, FLING, 'end', DOWN_FLINGS)
    await settle(list, name)
    // <list>.top
    if (name === 'feed') {
      // The reload replaces the rows: wait for the first one by condition.
      await screen.getByTestId(ids.bottomBarHome).tap()
      await settle(list, name)
      await expect(first).toBeVisible({timeout: READY_MS})
      if (decide) console.log('tour-top feed: homeTab ok')
      return
    }
    await backToTop(screen, methods[name], band)
    await settle(list, name)
    if (await first.isVisible()) {
      if (decide) console.log(`tour-top ${name}: ${methods[name]} ok`)
      return
    }
    if (decide && methods[name] === 'statusBar') {
      console.log(`tour-top ${name}: statusBar did not bring the first row; trying flings`)
      await backToTop(screen, 'flings', band)
      await settle(list, name)
      if (await first.isVisible()) {
        console.log(`tour-top ${name}: flings ok`)
        return
      }
    }
    throw new Error(`${name}: the first row is not back at the top`)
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
