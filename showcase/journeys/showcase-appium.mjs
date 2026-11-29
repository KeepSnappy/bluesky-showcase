import process from 'node:process'
import {parseArgs} from 'node:util'

import {
  childOf,
  defineJourney,
  Driver,
  id,
  idText,
  platformOf,
  Session,
} from '@keepsnappy/appium-driver'

const app = {bundleId: 'xyz.blueskyweb.app', scheme: 'bluesky://'}
const readyMs = 30_000
const home = id('HomeScreen')
const feed = 'followingFeedPage-feed'
const feedPost = childOf(id('postText'), feed)
const root = childOf(
  idText(
    'postText',
    String.raw`The lumenfern field notebook is open\. What did you see on the trail\?`,
  ),
  feed,
)
const threadList = id('postThreadList')
const threadBack = id('postThreadBackBtn')
const threadAnchor = id('postThreadItem-by-lumenfern-studio.test')
const threadAuthor = id('postThreadAuthorLink')
const reply = id(
  String.raw`postThreadItem-by-(cinder|drift|glass|moss|paper|quiet|saffron)-.*\.test`,
)
const profilePosts = 'profilePostsFeed'
const profileMedia = 'profileMediaFeed'
const search = id('searchScreenInput')
const searchPost = childOf(id('postText'), 'searchPosts-top')
const query = 'lumenfern'
const defaultResetUrl = 'http://127.0.0.1:1987/reset'

/** @param {Session} t
 * @param {import('@keepsnappy/appium-driver').Selector} input
 * @param {string} value
 * @param {'search' | 'done'} action
 */
async function submit(t, input, value, action) {
  await t.tap(input)
  if (t.driver.platform.name === 'ios') {
    await t.type(input, `${value}\n`)
  } else {
    await t.type(input, value)
    await t.driver.execute('mobile: performEditorAction', {action})
  }
}

// Reset invalidates PDS sessions, so reset once before signing in on a fresh
// installation. The measured repetitions all retain that reader session.
/** @param {Session} t
 * @param {string | boolean | undefined} resetArg
 * @param {import('@keepsnappy/appium-driver').FetchLike} fetchImpl
 */
async function prepareReader(t, resetArg, fetchImpl) {
  const resetUrl =
    typeof resetArg === 'string'
      ? resetArg
      : (process.env.SHOWCASE_RESET_URL ?? defaultResetUrl)
  const password = process.env.SHOWCASE_READER_PASSWORD
  if (!password)
    throw new Error('Set SHOWCASE_READER_PASSWORD for reader setup')
  const response = await fetchImpl(resetUrl, {
    method: 'POST',
    headers: {'X-Showcase-Reset': '1'},
    redirect: 'error',
    signal: AbortSignal.timeout(120_000),
  })
  if (response.status !== 204) {
    throw new Error(`Showcase fixture reset failed (HTTP ${response.status})`)
  }
  await t.tap(id('signInButton'), readyMs)
  const username = id('loginUsernameInput')
  await t.tap(username)
  await t.type(username, 'showcase-reader@example.invalid')
  await submit(t, id('loginPasswordInput'), password, 'done')
  await t.waitVisible(feedPost, readyMs)
}

// Read the list frame once. Holding the finger at its destination keeps
// consecutive strokes from depending on momentum or backend lookup latency.
/** @param {Session} t
 * @param {import('@keepsnappy/appium-driver').Selector} list
 * @param {number} count
 */
async function scroll(t, list, count, {from = 0.78, to = 0.24} = {}) {
  const {rect} = await t.settledFrame(list, readyMs)
  const safeBottom = await t.driver.safeBottomY()
  const x = Math.round(rect.x + rect.width / 2)
  const y = (/** @type {number} */ fraction) =>
    Math.min(safeBottom, Math.round(rect.y + rect.height * fraction))
  const start = {x, y: y(from)}
  const end = {x, y: y(to)}
  for (let stroke = 0; stroke < count; stroke++) {
    await t.driver.stroke(start, [
      {...end, ms: 500},
      {...end, ms: 150},
    ])
  }
}

/** @param {Session} t */
async function showcase(t) {
  await t.step('feed.load', () => t.waitVisible(feedPost, readyMs))
  await t.step('feed.scroll', async () => {
    await scroll(t, id(`${feed}-flatlist`), 9)
    await t.waitVisible(root, readyMs)
  })
  await t.step('open-thread', async () => {
    await t.tap(root)
    await t.waitVisible(threadAnchor, readyMs)
  })
  await t.step('thread.scroll', async () => {
    await scroll(t, threadList, 7, {from: 0.75, to: 0.29})
    await t.waitGone(threadAuthor, readyMs)
    await t.waitVisible(reply, readyMs)
    // Bring the root author back into view for the next tap.
    await scroll(t, threadList, 8, {from: 0.29, to: 0.75})
    await t.waitVisible(threadAuthor, readyMs)
  })
  await t.step('open-profile', async () => {
    await t.tap(threadAuthor)
    await t.waitVisible(childOf(id('postText'), profilePosts), readyMs)
  })
  await t.step('profile.scroll', () =>
    scroll(t, id(`${profilePosts}-flatlist`), 3),
  )
  await t.step('tab-switch', async () => {
    await t.tap(id('profilePager-selector-2'))
    await t.waitVisible(childOf(id('postText'), profileMedia), readyMs)
  })
  await t.step('media.scroll', () =>
    scroll(t, id(`${profileMedia}-flatlist`), 3),
  )
  await t.step('back-home', async () => {
    await t.tap(id('profileCompactBackBtn'))
    await t.tap(threadBack)
    await t.waitVisible(feedPost, readyMs)
  })
  await t.step('open-search', async () => {
    await t.tap(id('bottomBarSearchBtn'))
    await t.waitVisible(search, readyMs)
  })
  await t.step('search.query', async () => {
    await submit(t, search, query, 'search')
    await t.waitVisible(searchPost, readyMs)
  })
  await t.step('open-result', async () => {
    await t.tap(searchPost)
    await t.waitVisible(threadAnchor, readyMs)
  })
  await t.step('back-home-2', async () => {
    await t.tap(threadBack)
    await t.tap(id('bottomBarHomeBtn'))
    await t.waitVisible(feedPost, readyMs)
  })
}

export default defineJourney({
  app,
  home,
  sessionName: 'Showcase (Appium)',
  options: {'reset-url': {type: 'string'}},
  // The farm driver owns activation, the measured launch and flush for each run.
  setup: (t, ctx) => prepareReader(t, ctx.args['reset-url'], ctx.fetch),
  journeys: {showcase},
})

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
      await showcase(t)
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
