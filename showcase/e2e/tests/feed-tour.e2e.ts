// pins: the Showcase feed-tour journey, the same read-only path as
// showcase/journeys/showcase-appium.mjs, written for e2e.
import {expect, test} from 'e2e'
import type {Locator, Screen} from 'e2e'

// The run starts signed in on the Following feed, with the fixture reset once
// per session before the first run (showcase/e2e/prepare-session.sh). Nothing
// here resets data, signs in or relaunches the app.

const READY_MS = 30_000

// Measured scrolls send a fixed number of swipes, each with the same length
// and duration, so every run does the same work wherever the list comes to
// rest. Each swipe stays inside the list's touch band: below the bar over the
// list's top and above the bottom bar.
const END_SWIPES = 3
const TOP_SWIPES = 2
const SWIPE_MS = 200
const SWIPE_FROM = 0.75
const SWIPE_TO = 0.25

const FEED = 'followingFeedPage-feed-flatlist'
const FEED_FIRST = 'feedPost-3lfiw5nzyq222'
const OLDEST_POST = 'feedPost-3lfiw3cp4c222'
const ROOT_POST = 'feedPost-3lfiw4ubzk222'
const THREAD = 'postThreadList'
const THREAD_ANCHOR = 'postThreadItem-by-lumenfern-studio.test'
const LAST_REPLY = 'postThreadItem-by-quiet-orchard.test'
const PROFILE_POSTS = 'profilePostsFeed-flatlist'
const PROFILE_MEDIA = 'profileMediaFeed-flatlist'
const NEWEST_MEDIA_POST = 'feedPost-3lfiw3n6si222'
const SEARCH_RESULTS = 'searchPosts-top'

// Every sheet in the Showcase build has a test id ending in "Dialog"
// (src/components/Dialog/index.tsx); older prompts end in "Modal".
const ANY_DIALOG = /(Dialog|Modal)$/

interface Band {
  x: number
  top: number
  bottom: number
}

async function box(locator: Locator, what: string) {
  const rect = await locator.boundingBox()
  if (!rect) throw new Error(`${what} has no frame on screen`)
  return rect
}

/** Reads the list's touch band once, before its measured steps. */
async function touchBand(
  list: Locator,
  above: Locator,
  below: Locator,
): Promise<Band> {
  const rect = await box(list, 'the list')
  const bar = await box(above, 'the bar over the list')
  const bottomBar = await below.boundingBox()
  const top = Math.max(rect.y, bar.y + bar.height)
  const bottom = Math.min(rect.y + rect.height, bottomBar?.y ?? Infinity)
  if (bottom - top < 200) {
    throw new Error(`the list's touch band is only ${bottom - top} pt tall`)
  }
  return {x: rect.x + rect.width / 2, top, bottom}
}

async function swipes(
  screen: Screen,
  band: Band,
  toward: 'end' | 'top',
  count: number,
) {
  const at = (share: number) => band.top + (band.bottom - band.top) * share
  const [from, to] =
    toward === 'end' ? [SWIPE_FROM, SWIPE_TO] : [SWIPE_TO, SWIPE_FROM]
  for (let i = 0; i < count; i++) {
    await screen.swipe({
      from: {x: band.x, y: at(from)},
      to: {x: band.x, y: at(to)},
      duration: SWIPE_MS,
    })
  }
}

/**
 * One list's measured pair: END_SWIPES toward the end, then TOP_SWIPES back.
 * Outside the swipes, navigation finishes each way by condition: to the last
 * row after the end swipes, to the first row after the top swipes.
 */
async function scrollCycle(
  screen: Screen,
  list: Locator,
  band: Band,
  first: Locator,
  last: Locator,
) {
  await swipes(screen, band, 'end', END_SWIPES)
  await list.scrollUntilVisible(last, {direction: 'down', timeout: READY_MS})
  await swipes(screen, band, 'top', TOP_SWIPES)
  await list.scrollUntilVisible(first, {direction: 'up', timeout: READY_MS})
}

/** Fails the run if it does not start on a clean Following feed. */
async function assertCleanStart(screen: Screen) {
  await expect(screen.getByTestId('HomeScreen')).toBeVisible({
    timeout: READY_MS,
  })
  await expect(screen.getByTestId(FEED)).toBeVisible({timeout: READY_MS})
  const open = await screen.getByTestId(ANY_DIALOG, {visible: true}).count()
  if (open > 0) {
    const names = (await screen.tree())
      .split('\n')
      .map(line => /#(\S+)/.exec(line.trim())?.[1])
      .filter((id): id is string => !!id && ANY_DIALOG.test(id))
    throw new Error(
      `A sheet or modal is open at the start of the run: ${names.join(', ')}`,
    )
  }
}

test('feed-tour', async ({app, screen}) => {
  await app.open()
  await assertCleanStart(screen)

  const bottomBar = screen.getByTestId('bottomBarHomeBtn')

  // feed.load
  const feed = screen.getByTestId(FEED)
  await expect(feed.getByTestId('postText').first()).toBeVisible({
    timeout: READY_MS,
  })
  const feedFirst = feed.getByTestId(FEED_FIRST)
  await expect(feedFirst).toBeVisible({timeout: READY_MS})

  // feed.scroll, feed.top
  const feedBand = await touchBand(
    feed,
    screen.getByTestId('homeScreenFeedTabs'),
    bottomBar,
  )
  await scrollCycle(
    screen,
    feed,
    feedBand,
    feedFirst,
    feed.getByTestId(OLDEST_POST),
  )

  // open-thread
  const root = feed.getByTestId(ROOT_POST).first()
  await feed.scrollUntilVisible(root, {direction: 'down', timeout: READY_MS})
  await root.tap()
  const thread = screen.getByTestId(THREAD)
  const anchor = thread.getByTestId(THREAD_ANCHOR)
  await expect(anchor).toBeVisible({timeout: READY_MS})

  // thread.scroll, thread.top
  const threadBand = await touchBand(
    thread,
    screen.getByTestId('postThreadBackBtn'),
    bottomBar,
  )
  await scrollCycle(
    screen,
    thread,
    threadBand,
    anchor,
    thread.getByTestId(LAST_REPLY),
  )

  // open-profile
  await thread.getByTestId('postThreadAuthorLink').first().tap()
  const posts = screen.getByTestId(PROFILE_POSTS)
  const firstPost = posts.getByTestId(ROOT_POST).first()
  await expect(firstPost).toBeVisible({timeout: READY_MS})

  // profile.scroll, profile.top
  const profileTabs = screen.getByTestId('profilePager-selector-0')
  const postsBand = await touchBand(posts, profileTabs, bottomBar)
  await scrollCycle(
    screen,
    posts,
    postsBand,
    firstPost,
    posts.getByTestId(OLDEST_POST),
  )

  // tab-switch
  await screen.getByTestId('profilePager-selector-2').tap()
  const media = screen.getByTestId(PROFILE_MEDIA)
  const firstMedia = media.getByTestId(NEWEST_MEDIA_POST).first()
  await expect(firstMedia).toBeVisible({timeout: READY_MS})

  // media.scroll, media.top
  const mediaBand = await touchBand(media, profileTabs, bottomBar)
  await scrollCycle(
    screen,
    media,
    mediaBand,
    firstMedia,
    media.getByTestId(OLDEST_POST),
  )

  // back to the thread, then back-home
  await screen.getByTestId('profileCompactBackBtn').tap()
  await expect(media).toBeHidden({timeout: READY_MS})
  await screen.getByTestId('postThreadBackBtn').tap()
  await expect(thread).toBeHidden({timeout: READY_MS})

  // open-search
  await screen.getByTestId('bottomBarSearchBtn').tap()
  await expect(screen.getByTestId('searchScreen')).toBeVisible({
    timeout: READY_MS,
  })
  await screen.getByTestId('searchScreenInput').fill('lumenfern')

  // search.query
  await screen.getByTestId('searchAutocompleteSubmit').tap()
  const results = screen.getByTestId(SEARCH_RESULTS)
  await expect(results).toBeVisible({timeout: READY_MS})

  // open-result, then back to the results
  await results.getByTestId('postText').first().tap()
  await expect(thread.getByTestId(THREAD_ANCHOR)).toBeVisible({
    timeout: READY_MS,
  })
  await screen.getByTestId('postThreadBackBtn').tap()
  await expect(thread).toBeHidden({timeout: READY_MS})

  // back-home-2
  await bottomBar.tap()
  await expect(screen.getByTestId('HomeScreen')).toBeVisible({
    timeout: READY_MS,
  })
})
