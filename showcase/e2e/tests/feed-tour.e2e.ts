// pins: the Showcase feed-tour journey, the same read-only path as
// showcase/journeys/showcase-appium.mjs, written for e2e.
import {expect, test} from 'e2e'
import type {App, Locator, Screen} from 'e2e'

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

// e2e has no step markers, so everything in a run is measured. Scroll spec v4
// (W095): every list scrolls with exactly 3 drags down and 3 mirrored drags
// up, inside its touch band (below the bar over the list, above the bottom
// bar), waiting for idle after each set. The spec's drag holds still before
// lifting so the list doesn't coast; the pinned agent-device (0.21.22) can't
// hold at a point, so the drag is a slow pan instead (lead 12-01): 0.85 ->
// 0.15 of the band over 1800 ms. The first row's settled y is logged per list,
// and must match across runs.
const DRAG: Gesture = {from: 0.85, to: 0.15, ms: 1800}
const DRAGS = 3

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
  app: App,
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
  // The profile's back button sits inside the tappable banner, which hides it
  // from the iOS accessibility tree: go back the platform's way instead.
  await app.back()
  await expect(media).toBeHidden({timeout: READY_MS})
  await screen.getByTestId(ids.threadBack).tap()
  await expect(thread).toBeHidden({timeout: READY_MS})
}

test('feed-tour', async ({app, screen}) => {
  await app.open()
  await assertCleanStart(screen)

  await walkLists(app, screen, async ({name, list, band, first}) => {
    // <list>.scroll
    await swipes(screen, band, DRAG, 'end', DRAGS)
    await settle(list, name)
    // <list>.top
    await swipes(screen, band, DRAG, 'top', DRAGS)
    const y = await settle(list, name)
    if (!(await first.isVisible())) {
      throw new Error(`${name}: the first row is not back at the top`)
    }
    console.log(`tour-top ${JSON.stringify({list: name, y})}`)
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
