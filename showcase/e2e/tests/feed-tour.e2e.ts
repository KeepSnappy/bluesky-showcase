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
  settleRect,
  swipes,
  touchBand,
} from './support/tour.ts'

// The run starts signed in on the Following feed, with the fixture reset once
// per session before the first run (showcase/e2e/prepare-session.sh). Nothing
// here resets data, signs in or relaunches the app.

// e2e has no step markers, so everything in a run is measured. Scroll spec v5
// (W095). Down: every list gets exactly 3 drags inside its touch band (below
// the bar over the list, above the bottom bar), then waits for idle. The
// spec's drag holds still before lifting; the pinned agent-device (0.21.22)
// can't hold at a point, so the drag is a slow pan: 0.85 -> 0.15 of the band
// over 1800 ms. Back to the top, exactly: the feed by a tap on the active Home
// tab (scroll to top + the same reload every run), profile Posts and Media by
// a tap on their active pager tab (scroll to top, no reload), the thread by 3
// mirrored drags. Each list's settled first-row y is logged for the run-to-run
// check. Journey v6 (SHOWCASE_LIKE=1) adds a like and an unlike of the
// thread's root post after thread.top.
const DRAG: Gesture = {from: 0.85, to: 0.15, ms: 1800}
const DRAGS = 3

// The profile header's back button (31 x 31 pt at x 12, y = the safe-area top,
// inside the banner) is hidden from the iOS accessibility tree by the tappable
// banner around it, so on iOS it is tapped at that point. The safe-area top of
// the iPhone 17 simulator.
const IOS_SAFE_TOP = 62
const BACK_BUTTON = {x: 12, size: 31}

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
  platform: string,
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

  // open-thread: the feed is back at its first row and idle, so the way to
  // the root post is the same every run. A tap while the row still moves
  // can miss it (the thread never opens), so the root's frame must be stable
  // before the tap.
  const root = feed.getByTestId(ids.rootPost).first()
  await settle(feed, 'feed')
  await feed.scrollUntilVisible(root, {direction: 'down', timeout: READY_MS})
  await settleRect(root, 'the root post')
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

  // Journey v6 (SHOWCASE_LIKE=1, for the mock server, whose writes are
  // stubs): like, unlike the root post. The button's accessibility label
  // carries the like count ("Like (0 likes)" / "Unlike (1 like)", in the
  // phone's language), which is the state check. The fixture root has no
  // likes; any like at the start means a run died between like and unlike.
  // Off (v5) on the fixture VM, where the like write doesn't land.
  if (process.env.SHOWCASE_LIKE === '1') {
    const like = anchor.getByTestId(ids.likeButton)
    const label = (await like.textContent()) ?? ''
    const before = Number(/\((\d+)/.exec(label)?.[1] ?? NaN)
    if (before !== 0) {
      throw new Error(`root already liked at start (likes: ${before})`)
    }
    // A like adds a "likes" row under the root and the layout moves: tap
    // only once the button's frame is stable, as for the root post.
    await settleRect(like, 'the like button')
    await like.tap()
    await expect(like).toHaveText(/\(1\D/, {timeout: READY_MS})
    await settleRect(like, 'the like button')
    await like.tap()
    await expect(like).toHaveText(/\(0\D/, {timeout: READY_MS})
  }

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
  const mediaTab = screen.getByTestId(ids.mediaTab)
  await settleRect(mediaTab, 'the Media tab')
  await mediaTab.tap()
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
  // Back from the profile, its header fully expanded after the Media top.
  if (platform === 'ios') {
    const banner = await screen.getByTestId(ids.profileBanner).boundingBox()
    if (!banner) throw new Error('the profile banner has no frame')
    const half = BACK_BUTTON.size / 2
    await screen.tapAt({
      x: banner.x + BACK_BUTTON.x + half,
      y: banner.y + IOS_SAFE_TOP + half,
    })
  } else {
    await screen.getByTestId(ids.profileBack).tap()
  }
  await expect(media).toBeHidden({timeout: READY_MS})
  await screen.getByTestId(ids.threadBack).tap()
  await expect(thread).toBeHidden({timeout: READY_MS})
}

test('feed-tour', async ({app, screen, platform}) => {
  await app.open()
  await assertCleanStart(screen)

  await walkLists(platform, screen, async ({name, list, band, first}) => {
    const start = (await first.boundingBox())?.y
    // <list>.scroll
    await swipes(screen, band, DRAG, 'end', DRAGS)
    await settle(list, name)
    // <list>.top
    if (name === 'feed') {
      await screen.getByTestId(ids.bottomBarHome).tap()
    } else if (name === 'profile' || name === 'media') {
      const activeTab = screen.getByTestId(
        name === 'profile' ? ids.profileTabs : ids.mediaTab,
      )
      // A moving pager header can attribute the same tap to a different
      // component path, even after the first visible list row has settled.
      await settleRect(activeTab, `the ${name} tab`)
      await activeTab.tap()
    } else {
      await swipes(screen, band, DRAG, 'top', DRAGS)
    }
    await settle(list, name)
    if (name === 'feed') {
      // The feed reloads after the Home tab tap: wait for its first row.
      await expect(first).toBeVisible({timeout: READY_MS})
    } else if (!(await first.isVisible())) {
      throw new Error(`${name}: the first row is not back at the top`)
    }
    const y = (await first.boundingBox())?.y
    console.log(`tour-top ${JSON.stringify({list: name, start, y})}`)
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
