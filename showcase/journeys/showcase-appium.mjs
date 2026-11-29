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
  scrollList,
  Session,
} from '@keepsnappy/appium-driver'

const app = {bundleId: 'xyz.blueskyweb.app', scheme: 'bluesky://'}
const readyMs = 30_000
const home = id('HomeScreen')
const feed = 'followingFeedPage-feed-flatlist'
const feedPost = childOf(id('postText'), feed)
const root = childOf(id('feedPost-3lfiw4ubzk222'), feed)
const thread = 'postThreadList'
const threadList = id(thread)
const threadBack = id('postThreadBackBtn')
const threadAnchor = childOf(
  id('postThreadItem-by-lumenfern-studio.test'),
  thread,
)
const threadAuthor = childOf(id('postThreadAuthorLink'), thread)
const threadRow = childOf(id('postThreadItem-by-.+'), thread)
const reply = childOf(
  id(
    String.raw`postThreadItem-by-(cinder|drift|glass|moss|paper|quiet|saffron)-.*\.test`,
  ),
  thread,
)
const profilePosts = 'profilePostsFeed-flatlist'
const profileMedia = 'profileMediaFeed-flatlist'
const oldestMediaPost = id('feedPost-3lfiw3cp4c222')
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

  const resetArg = ctx.args['reset-url']
  const resetUrl =
    typeof resetArg === 'string'
      ? resetArg
      : (process.env.SHOWCASE_RESET_URL ?? defaultResetUrl)
  const response = await ctx.fetch(resetUrl, {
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
 * The compound helpers in alpha.28 find list or row handles inside their steps.
 * Use the same FLING primitive with a held frame, then navigate after the step.
 * @param {Session} t
 * @param {string} name
 * @param {Selector} list
 * @param {number} gestures
 * @param {Selector} row
 * @param {Selector} target
 * @param {'end' | 'top'} [approach]
 */
async function scrollMeasured(
  t,
  name,
  list,
  gestures,
  row,
  target,
  approach = 'end',
) {
  const {rect} = await t.settledFrame(list, readyMs)
  await t.step(name, async () => {
    for (let gesture = 0; gesture < gestures; gesture++) {
      await scrollList(t, {}, 'end', {at: rect})
    }
  })
  await navigate(t, list, approach, {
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
      // The root sits mid-list, so look back from where the fixed flings end.
      await scrollMeasured(t, 'feed.scroll', id(feed), 9, feedPost, root, 'top')
      await tapRow(t, 'open-thread', root, threadList)
      await t.waitVisible(threadAnchor, readyMs)
      await scrollMeasured(t, 'thread.scroll', threadList, 7, threadRow, reply)
      await navigate(t, threadList, 'top', {
        row: threadRow,
        until: () => t.isVisible(threadAnchor),
        maxMs: readyMs,
      })
      await tapRow(t, 'open-profile', threadAuthor, id(profilePosts))
      await t.waitVisible(childOf(id('postText'), profilePosts), readyMs)
      await scrollMeasured(
        t,
        'profile.scroll',
        id(profilePosts),
        3,
        childOf(id('postText'), profilePosts),
        childOf(oldestMediaPost, profilePosts),
      )
      await t.step(
        'tab-switch',
        () => t.tap(id('profilePager-selector-2')),
        () => t.waitAll([{shown: id(profileMedia)}], readyMs),
      )
      await t.waitVisible(childOf(id('postText'), profileMedia), readyMs)
      await scrollMeasured(
        t,
        'media.scroll',
        id(profileMedia),
        3,
        childOf(id('postText'), profileMedia),
        childOf(oldestMediaPost, profileMedia),
      )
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
      await signInReader(t)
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
