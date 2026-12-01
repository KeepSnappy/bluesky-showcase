import {expect} from 'e2e'
import type {Locator, Screen} from 'e2e'

export const READY_MS = 30_000

/** One fling toward a list's end: from and to are shares of the touch band. */
export interface Gesture {
  ms: number
  from: number
  to: number
}

export const ids = {
  home: 'HomeScreen',
  feed: 'followingFeedPage-feed-flatlist',
  feedTabs: 'homeScreenFeedTabs',
  feedFirst: 'feedPost-3lfiw5nzyq222',
  oldestPost: 'feedPost-3lfiw3cp4c222',
  rootPost: 'feedPost-3lfiw4ubzk222',
  thread: 'postThreadList',
  threadBack: 'postThreadBackBtn',
  threadAnchor: 'postThreadItem-by-lumenfern-studio.test',
  threadAuthor: 'postThreadAuthorLink',
  lastReply: 'postThreadItem-by-quiet-orchard.test',
  profilePosts: 'profilePostsFeed-flatlist',
  profileMedia: 'profileMediaFeed-flatlist',
  profileTabs: 'profilePager-selector-0',
  mediaTab: 'profilePager-selector-2',
  // The full header's back button shows with the list at its top, the
  // compact header's once it is scrolled.
  profileBack: /^profile(Header|Compact)BackBtn$/,
  newestMediaPost: 'feedPost-3lfiw3n6si222',
  bottomBarHome: 'bottomBarHomeBtn',
  bottomBarSearch: 'bottomBarSearchBtn',
  search: 'searchScreen',
  searchInput: 'searchScreenInput',
  searchSubmit: 'searchAutocompleteSubmit',
  searchResults: 'searchPosts-top',
  postText: 'postText',
} as const

export interface Band {
  x: number
  top: number
  bottom: number
}

async function box(locator: Locator, what: string) {
  const rect = await locator.boundingBox()
  if (!rect) throw new Error(`${what} has no frame on screen`)
  return rect
}

/** Reads the list's touch band once, before its swipes. */
export async function touchBand(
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

/**
 * Sends `count` identical swipes toward the list's end or its top, inside the
 * touch band. A swipe toward the top is the same gesture reversed.
 */
export async function swipes(
  screen: Screen,
  band: Band,
  gesture: Gesture,
  toward: 'end' | 'top',
  count: number,
) {
  const at = (share: number) => band.top + (band.bottom - band.top) * share
  const [from, to] =
    toward === 'end'
      ? [gesture.from, gesture.to]
      : [gesture.to, gesture.from]
  for (let i = 0; i < count; i++) {
    await screen.swipe({
      from: {x: band.x, y: at(from)},
      to: {x: band.x, y: at(to)},
      duration: gesture.ms,
    })
  }
}

const ROW_ID = /^(feedPost-|postThreadItem-by-)/
const SETTLE_POLL_MS = 200
const SETTLE_MAX_MS = 5_000

/**
 * Not a measured gesture: reads the list's first visible row frame every
 * 200 ms until two reads match, at most 5 s, then fails "<list> did not
 * settle". Returns the settled frame's top.
 */
export async function settle(list: Locator, name: string): Promise<number> {
  const row = list.getByTestId(ROW_ID, {visible: true}).first()
  const deadline = Date.now() + SETTLE_MAX_MS
  let before = JSON.stringify(await row.boundingBox())
  for (;;) {
    await new Promise(resolve => setTimeout(resolve, SETTLE_POLL_MS))
    const rect = await row.boundingBox()
    const now = JSON.stringify(rect)
    if (rect && now === before) return rect.y
    if (Date.now() > deadline) throw new Error(`${name} did not settle`)
    before = now
  }
}

/** The ids of the post and reply rows on screen now, top to bottom. */
export async function rowsOnScreen(screen: Screen) {
  return (await screen.tree())
    .split('\n')
    .map(
      line =>
        /(?:#|testid=")((?:feedPost-|postThreadItem-by-)[^\s"]+)/.exec(
          line.trim(),
        )?.[1],
    )
    .filter((id): id is string => !!id)
}

/** Fails the run if it does not start on a clean Following feed. */
export async function assertCleanStart(screen: Screen) {
  const anyDialog = /(Dialog|Modal)$/
  await expect(screen.getByTestId(ids.home)).toBeVisible({timeout: READY_MS})
  await expect(screen.getByTestId(ids.feed)).toBeVisible({timeout: READY_MS})
  const open = await screen.getByTestId(anyDialog, {visible: true}).count()
  if (open > 0) {
    const names = (await screen.tree())
      .split('\n')
      .map(line => /#(\S+)/.exec(line.trim())?.[1])
      .filter((id): id is string => !!id && anyDialog.test(id))
    throw new Error(
      `A sheet or modal is open at the start of the run: ${names.join(', ')}`,
    )
  }
}
