import {ios, rect, settled, waitGone, waitShown} from './find.js'
import {IDLE, LIKE, THREAD_OUTBOUND_DRAG, TOP_TAP} from './plan.js'
import {approachRoot, band, idle, recordY, scrollEnd, scrollTop} from './scroll.js'
import {defineLike} from './like.js'
import {activate, noAlert, noDialog, platform} from './session.js'

const FEED = 'followingFeedPage-feed-flatlist'
const THREAD = 'postThreadList'
const PROFILE = 'profilePostsFeed-flatlist'
const MEDIA = 'profileMediaFeed-flatlist'
const SEARCH_RESULTS = 'searchPosts-top'
const ROOT = 'feedPost-3lfiw4ubzk222'
const PROFILE_TABS = TOP_TAP.profile
const THREAD_BACK = 'postThreadBackBtn'

// The iPhone 17 simulator's safe-area top and the profile back button (e2e PR #8 IOS_SAFE_TOP, BACK_BUTTON).
const IOS_SAFE_TOP = 62
const BACK_BUTTON = {x: 12, size: 31}

async function tapAt(banner) {
  const half = BACK_BUTTON.size / 2
  await browser.action('pointer', {parameters: {pointerType: 'touch'}})
    .move({duration: 0, x: Math.round(banner.x + BACK_BUTTON.x + half), y: Math.round(banner.y + IOS_SAFE_TOP + half)})
    .down({button: 0}).pause(100).up({button: 0}).perform(true)
}

async function click(id, list) {
  const element = await waitShown({id, in: list})
  await element.click()
}

export function defineFeedTour({farm}) {
  const feedFirst = {id: 'feedPost-3lfiw5nzyq222', in: FEED}
  const threadFirst = {id: 'postThreadItem-by-lumenfern-studio.test', in: THREAD}
  const profileFirst = {id: ROOT, in: PROFILE}
  const mediaFirst = {id: 'feedPost-3lfiw3n6si222', in: MEDIA}
  const rows = list => ({re: (list === THREAD ? 'postThreadItem' : 'feedPost') + '-.*', in: list})
  let feedBand
  let threadBand
  let profileBand
  let mediaBand

  it('nav: clean start', async () => {
    if (!farm) await activate()
    await waitShown({id: 'HomeScreen'})
    await noAlert()
    await noDialog()
  })

  it('feed.load', async () => {
    await waitShown({id: 'postText', in: FEED})
  })

  it('nav: feed first row', async () => {
    await waitShown(feedFirst)
    feedBand = await band(FEED, 'homeScreenFeedTabs')
    recordY('feed', 'start', await rect(await waitShown(feedFirst)))
  })

  it('feed.scroll', async () => {
    await scrollEnd(feedBand, rows(FEED))
  })

  it('feed.top', async () => {
    await scrollTop('feed', feedBand, rows(FEED), feedFirst)
  })

  it('nav: approach root post', async () => {
    await idle(rows(FEED))
    await approachRoot(feedBand, {id: ROOT, in: FEED})
  })

  it('open-thread', async () => {
    await click(ROOT, FEED)
    await waitShown({id: THREAD})
  })

  it('nav: thread anchor', async () => {
    await waitShown(threadFirst)
    threadBand = await band(THREAD, THREAD_BACK)
    recordY('thread', 'start', await rect(await waitShown(threadFirst)))
  })

  it('thread.scroll', async () => {
    await scrollEnd(threadBand, rows(THREAD), THREAD_OUTBOUND_DRAG[platform()])
  })

  const settleThread = () => settled({id: THREAD}, IDLE.maxMs, threadFirst)

  it('thread.top', async () => {
    await scrollTop('thread', threadBand, rows(THREAD), threadFirst)
    await settleThread()
  })

  if (LIKE) defineLike()

  it('open-profile', async () => {
    await settleThread()
    await click('postThreadAuthorLink', THREAD)
    await waitShown({id: PROFILE})
  })

  it('nav: profile first post', async () => {
    await waitShown(profileFirst)
    profileBand = await band(PROFILE, PROFILE_TABS)
    recordY('profile', 'start', await rect(await waitShown(profileFirst)))
  })

  it('profile.scroll', async () => {
    await scrollEnd(profileBand, rows(PROFILE))
  })

  it('profile.top', async () => {
    await scrollTop('profile', profileBand, rows(PROFILE), profileFirst)
  })

  it('tab-switch', async () => {
    await settled({id: TOP_TAP.media}, IDLE.maxMs)
    await click(TOP_TAP.media)
    await waitShown({id: MEDIA})
  })

  it('nav: media first post', async () => {
    await waitShown(mediaFirst)
    mediaBand = await band(MEDIA, PROFILE_TABS)
    recordY('media', 'start', await rect(await waitShown(mediaFirst)))
  })

  it('media.scroll', async () => {
    await scrollEnd(mediaBand, rows(MEDIA))
  })

  it('media.top', async () => {
    await scrollTop('media', mediaBand, rows(MEDIA), mediaFirst)
  })

  it('nav: back to thread', async () => {
    // Media is exactly back at its top (its tab tap), so the profile header is fully open: its own
    // back button, never the compact header's (which shows only once the header collapses). On iOS
    // the tappable banner hides that button from the accessibility tree, so it is tapped at its
    // place in the banner (31 x 31 pt at x 12, y = the safe-area top), as e2e PR #8 does.
    if (ios()) await tapAt(await rect(await waitShown({re: 'userBanner(Image|Fallback)'})))
    else await click('profileHeaderBackBtn')
    await waitGone({id: MEDIA})
  })

  it('back-home', async () => {
    await click(THREAD_BACK)
    await waitGone({id: THREAD})
  })

  it('open-search', async () => {
    await click('bottomBarSearchBtn')
    await waitShown({id: 'searchScreen'})
  })

  it('nav: type query', async () => {
    const input = await waitShown({id: 'searchScreenInput'})
    await input.click()
    await input.addValue('lumenfern')
    const value = await input.getText()
    if (value !== 'lumenfern') throw new Error('search field reads ' + value)
  })

  it('search.query', async () => {
    await click('searchAutocompleteSubmit')
    await waitShown({id: SEARCH_RESULTS})
  })

  it('open-result', async () => {
    await click('postText', SEARCH_RESULTS)
    await waitShown({id: THREAD})
  })

  it('nav: back from result', async () => {
    await waitShown(threadFirst)
    await click(THREAD_BACK)
    await waitGone({id: THREAD})
  })

  it('back-home-2', async () => {
    await click('bottomBarHomeBtn')
    await waitShown({id: 'HomeScreen'})
  })
}
