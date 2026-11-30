// @ts-check
import process from 'node:process'
import {parseArgs} from 'node:util'

import {
  childOf,
  defineJourney,
  Driver,
  id,
  navigate,
  platformOf,
  scrollCycles,
  Session,
} from '@keepsnappy/appium-driver'

const app = {bundleId: 'com.keepsnappy.showcase', scheme: 'bluesky://'}
const readyMs = 30_000
const home = id('HomeScreen')
const feed = 'followingFeedPage-feed-flatlist'
const feedPost = childOf(id('postText'), feed)
const feedFirst = childOf(id('feedPost-3lfiw5nzyq222'), feed)
const oldestPost = id('feedPost-3lfiw3cp4c222')
const rootPost = id('feedPost-3lfiw4ubzk222')
const root = childOf(rootPost, feed)
const thread = 'postThreadList'
const threadList = id(thread)
const threadBack = id('postThreadBackBtn')
const threadAnchor = childOf(
  id('postThreadItem-by-lumenfern-studio.test'),
  thread,
)
const threadAuthor = childOf(id('postThreadAuthorLink'), thread)
const threadRow = childOf(id('postThreadItem-by-.+'), thread)
const lastReply = childOf(
  id(String.raw`postThreadItem-by-quiet-orchard\.test`),
  thread,
)
const profilePosts = 'profilePostsFeed-flatlist'
const profileMedia = 'profileMediaFeed-flatlist'
const newestMediaPost = id('feedPost-3lfiw3n6si222')
const search = id('searchScreenInput')
const searchResults = 'searchPosts-top'
const searchPost = childOf(id('postText'), searchResults)
const defaultResetUrl = 'http://127.0.0.1:1987/reset'

// The release declaration uses the driver's content hash for this module.
// See JOURNEY_RELEASES.md for the affected steps on iOS and Android.

/** @typedef {import('@keepsnappy/appium-driver').JourneyContext} JourneyContext */
/** @typedef {import('@keepsnappy/appium-driver').Selector} Selector */

/** @param {Session} t */
async function signInReader(t) {
  const password = process.env.SHOWCASE_READER_PASSWORD
  if (!password)
    throw new Error('Set SHOWCASE_READER_PASSWORD for reader setup')

  await t.tap(id('signInButton'), readyMs)
  const username = id('loginUsernameInput')
  const passwordInput = id('loginPasswordInput')
  const otherAccount = id('chooseAddAccountBtn')
  await t.waitVisible(id('(?:chooseAddAccountBtn|loginUsernameInput)'), readyMs)
  if (await t.isVisible(otherAccount)) await t.tap(otherAccount)
  await t.tap(username)
  await t.type(username, 'showcase-reader@example.invalid')
  await t.tap(passwordInput)
  if (t.driver.platform.name === 'ios') {
    await t.type(passwordInput, `${password}\n`)
  } else {
    await t.type(passwordInput, password)
    await t.driver.execute('mobile: performEditorAction', {action: 'done'})
  }
  await t.waitVisible(feedPost, readyMs)
}

/** @param {Session} t @param {JourneyContext} ctx */
async function resetReader(t, ctx) {
  // The reset replaces the PDS and invalidates its login tokens.
  await t.openLink(app.scheme + 'settings')
  const settings = 'settingsContent'
  const signOut = childOf(id('settingsSignOut'), settings)
  await t.swipeFromUntilVisible(id(settings), 'up', signOut, 8)
  await t.tap(signOut)
  await t.tap(childOf(id('confirmBtn'), 'confirmModal'))
  await t.waitVisible(id('signInButton'), readyMs)
  await prepareReader(t, ctx.args['reset-url'], ctx.fetch)
}

/** @param {Session} t
 * @param {JourneyContext['args'][string]} resetArg
 * @param {JourneyContext['fetch']} fetchImpl
 */
export async function prepareReader(t, resetArg, fetchImpl) {
  if (!process.env.SHOWCASE_READER_PASSWORD)
    throw new Error('Set SHOWCASE_READER_PASSWORD for reader setup')
  const resetUrl =
    typeof resetArg === 'string'
      ? resetArg
      : (process.env.SHOWCASE_RESET_URL ?? defaultResetUrl)
  const response = await fetchImpl(resetUrl, {
    method: 'POST',
    headers: {'X-Showcase-Reset': '1'},
    redirect: 'error',
    signal: AbortSignal.timeout(120_000),
  })
  if (response.status !== 204) {
    throw new Error(
      'Showcase fixture reset failed (HTTP ' + response.status + ')',
    )
  }
  await signInReader(t)
}

/**
 * @param {Session} t
 * @param {Selector} list
 * @param {Selector} row
 * @param {Selector} target
 */
async function navigateToRow(t, list, row, target) {
  await navigate(t, list, 'end', {
    row,
    until: async () => Boolean(await t.driver.findShown(target, true)),
    turnRound: true,
    maxMs: readyMs,
    label: target.id,
  })
}

/**
 * Resolve a scoped row once, before the measured tap. Scoping would otherwise
 * add a parent lookup to the tap, in addition to the step's two check polls.
 * @param {Session} t
 * @param {string} name
 * @param {Selector} row
 * @param {Selector} destination
 */
async function tapRow(t, name, row, destination) {
  const [point] = await t.stableCentres([row], readyMs)
  await t.step(
    name,
    () => t.tapAt(point),
    () => t.waitAll([{shown: destination}], readyMs),
  )
}

const journey = defineJourney({
  app,
  home,
  sessionName: 'Showcase (Appium)',
  options: {'reset-url': {type: 'string'}},
  setup: signInReader,
  beforeLaunch: resetReader,
  journeys: {
    async showcase(t) {
      await t.step('feed.load', () => t.waitAll([{shown: feedPost}], readyMs))
      await t.waitVisible(feedFirst, readyMs)
      await scrollCycles(t, {
        list: id(feed),
        first: feedFirst,
        lastPage: childOf(oldestPost, feed),
        any: feedPost,
        pages: [],
        cycles: 1,
        stepName: toward => (toward === 'end' ? 'feed.scroll' : 'feed.top'),
      })
      await navigateToRow(t, id(feed), feedPost, root)
      await tapRow(t, 'open-thread', root, threadList)
      await t.waitVisible(threadAnchor, readyMs)
      await scrollCycles(t, {
        list: threadList,
        first: threadAnchor,
        lastPage: lastReply,
        any: threadRow,
        pages: [],
        cycles: 1,
        stepName: toward => (toward === 'end' ? 'thread.scroll' : 'thread.top'),
      })
      await tapRow(t, 'open-profile', threadAuthor, id(profilePosts))
      const firstPost = childOf(rootPost, profilePosts)
      await t.waitVisible(firstPost, readyMs)
      await scrollCycles(t, {
        list: id(profilePosts),
        first: firstPost,
        lastPage: childOf(oldestPost, profilePosts),
        any: childOf(id('postText'), profilePosts),
        pages: [],
        cycles: 1,
        stepName: toward => (toward === 'end' ? 'profile.scroll' : 'profile.top'),
      })
      await t.step(
        'tab-switch',
        () => t.tap(id('profilePager-selector-2')),
        () => t.waitAll([{shown: id(profileMedia)}], readyMs),
      )
      const firstMedia = childOf(newestMediaPost, profileMedia)
      await t.waitVisible(firstMedia, readyMs)
      await scrollCycles(t, {
        list: id(profileMedia),
        first: firstMedia,
        lastPage: childOf(oldestPost, profileMedia),
        any: childOf(id('postText'), profileMedia),
        pages: [],
        cycles: 1,
        stepName: toward => (toward === 'end' ? 'media.scroll' : 'media.top'),
      })
      await t.navigation(async () => {
        await t.tap(id('profileCompactBackBtn'))
        await t.waitAll([{gone: id(profileMedia)}], readyMs)
      })
      await t.step(
        'back-home',
        () => t.tap(threadBack),
        () => t.waitAll([{gone: threadList}], readyMs),
      )
      await t.step(
        'open-search',
        () => t.tap(id('bottomBarSearchBtn')),
        () => t.waitAll([{shown: id('searchScreen')}], readyMs),
      )
      await t.navigation(async () => {
        await t.tap(search)
        await t.type(search, 'lumenfern')
      })
      await t.step(
        'search.query',
        () => t.tap(id('searchAutocompleteSubmit')),
        () => t.waitAll([{shown: id(searchResults)}], readyMs),
      )
      await tapRow(t, 'open-result', searchPost, threadList)
      await t.navigation(async () => {
        await t.waitVisible(threadAnchor, readyMs)
        await t.tap(threadBack)
        await t.waitAll([{gone: threadList}], readyMs)
      })
      await t.step(
        'back-home-2',
        () => t.tap(id('bottomBarHomeBtn')),
        () => t.waitAll([{shown: home}], readyMs),
      )
    },
  },
})

export default journey

// The local KeepSnappy command runner owns activation and flush. Forward the
// same Session.step timestamps to its marker server after the journey ends.
/** @param {Session['markers']} markers */
async function sendLocalMarkers(markers) {
  const {KEEPSNAPPY_MARKER_URL: url, KEEPSNAPPY_RUN_ID: run} = process.env
  if (!url || !run) return
  for (const {step, phase, t_host} of markers) {
    const response = await fetch(new URL('/marker', url), {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({run, step, phase, t_host}),
      signal: AbortSignal.timeout(5_000),
    })
    if (!response.ok)
      throw new Error(`KeepSnappy marker rejected (HTTP ${response.status})`)
  }
}

async function runLocal() {
  const {values} = parseArgs({
    options: /** @type {const} */ ({
      platform: {type: 'string'},
      udid: {type: 'string'},
      hub: {type: 'string'},
      prepare: {type: 'boolean'},
      'reset-url': {type: 'string'},
    }),
  })
  const platform = platformOf(
    values.platform ??
      process.env.SHOWCASE_PLATFORM ??
      (process.env.ANDROID_SERIAL ? 'android' : 'ios'),
  )
  const udid =
    values.udid ??
    (platform.name === 'ios'
      ? process.env.SIMULATOR_UDID
      : process.env.ANDROID_SERIAL)
  if (!udid) throw new Error('Pass --udid, SIMULATOR_UDID, or ANDROID_SERIAL')
  const hub = values.hub ?? process.env.APPIUM_URL ?? 'http://127.0.0.1:4723'
  const driver = new Driver({hub, bundleId: app.bundleId, platform, log: []})
  const t = new Session({driver, scheme: app.scheme})
  const target =
    platform.name === 'ios'
      ? {
          platformName: 'iOS',
          'appium:automationName': 'XCUITest',
          'appium:bundleId': app.bundleId,
          'appium:connectHardwareKeyboard': false,
        }
      : {
          platformName: 'Android',
          'appium:automationName': 'UiAutomator2',
          'appium:appPackage': app.bundleId,
          'appium:appActivity': '.MainActivity',
        }
  try {
    await driver.start({
      ...target,
      'appium:udid': udid,
      'appium:autoLaunch': false,
      'appium:noReset': true,
      'appium:shouldTerminateApp': false,
      'appium:newCommandTimeout': 120,
    })
    await driver.cmd('POST', '/appium/settings', {settings: platform.settings})
    await driver.readNavBar()
    await driver.readGeometry()
    await t.activate()
    if (values.prepare) {
      await prepareReader(t, values['reset-url'], fetch)
    } else {
      await journey.journeys.showcase(t, {
        args: {},
        fetch,
        journeys: ['showcase'],
        repeat: 1,
        tokens: {},
      })
      t.marker('run:complete', 'end')
      await sendLocalMarkers(t.markers)
    }
  } finally {
    await driver.end()
  }
}

if (import.meta.main) {
  await runLocal().catch(error => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
