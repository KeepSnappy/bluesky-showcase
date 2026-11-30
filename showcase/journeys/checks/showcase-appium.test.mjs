// pins: the rulebook's selector, lookup, gesture, reset and end-on-home rules

// Rulebook §2 allow-list: the only steps allowed above 3 lookups.
const LOOKUP_ALLOWANCES = [
  {
    name: 'scrollCycles/topMeasured Android top step: F7 soft check + list/row refinds (driver-internal)',
    applies: (platform, step) => platform === 'android' && step.endsWith('.top'),
    max: 5,
    approved: 'Agenci 2026-11-29',
    tracked: 'https://github.com/arekkubaczkowski/keepsnappy/issues/2641',
  },
]
const lookupCap = (platform, step) =>
  LOOKUP_ALLOWANCES.find(a => a.applies(platform, step))?.max ?? 3
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {fileURLToPath} from 'node:url'

import {
  journeyVersion,
  platformOf,
  TOP_STEP,
  WdError,
} from '@keepsnappy/appium-driver'

import {
  SHOWCASE_SIGN_IN_PATH,
  SHOWCASE_SIGN_OUT_PATH,
  showcaseAccountLink,
} from '../../../src/showcase/fixture.ts'
import journey, {assertNoModal, prepareReader} from '../showcase-appium.mjs'

const scheme = 'bluesky://'
const signInLink = scheme + SHOWCASE_SIGN_IN_PATH
const signOutLink = scheme + SHOWCASE_SIGN_OUT_PATH

const stepNames = [
  'feed.load',
  'feed.scroll',
  'feed.top',
  'open-thread',
  'thread.scroll',
  'thread.top',
  'open-profile',
  'profile.scroll',
  'profile.top',
  'tab-switch',
  'media.scroll',
  'media.top',
  'back-home',
  'open-search',
  'search.query',
  'open-result',
  'back-home-2',
]
const feed = 'followingFeedPage-feed-flatlist'
const thread = 'postThreadList'
const posts = 'profilePostsFeed-flatlist'
const media = 'profileMediaFeed-flatlist'
const oldestPost = 'feedPost-3lfiw3cp4c222'
const rootPost = 'feedPost-3lfiw4ubzk222'
const endpoints = {
  [feed]: ['feedPost-3lfiw5nzyq222', oldestPost],
  [thread]: [
    'postThreadItem-by-lumenfern-studio.test',
    'postThreadItem-by-quiet-orchard.test',
  ],
  [posts]: [rootPost, oldestPost],
  [media]: ['feedPost-3lfiw3n6si222', oldestPost],
}
const scrollLists = {
  feed,
  thread,
  profile: posts,
  media,
}
const rowScopes = {
  'feedPost-3lfiw5nzyq222': ['followingFeedPage-feed-flatlist'],
  'feedPost-3lfiw4ubzk222': [
    'followingFeedPage-feed-flatlist',
    'profilePostsFeed-flatlist',
  ],
  'feedPost-3lfiw3n6si222': ['profileMediaFeed-flatlist'],
  'feedPost-3lfiw3cp4c222': [
    'followingFeedPage-feed-flatlist',
    'profilePostsFeed-flatlist',
    'profileMediaFeed-flatlist',
  ],
  postThreadAuthorLink: ['postThreadList'],
  postText: [
    'followingFeedPage-feed-flatlist',
    'profilePostsFeed-flatlist',
    'profileMediaFeed-flatlist',
    'searchPosts-top',
  ],
}

// The guard's one dialog lookup: any test id ending in Dialog or Modal.
const anyDialogId = String.raw`[A-Za-z0-9]*(?:Dialog|Modal)`
// What is on screen when the run starts: a system alert (its text) or a sheet.
const clean = () => ({alert: null, dialog: false})

function traceSession(platform, firstShown, screen = clean()) {
  const steps = []
  const events = []
  const rect = {x: 0, y: 60, width: 400, height: 700}
  let now = 0
  let current
  let navigating = false
  let list = feed
  const offsets = {[feed]: 0, [thread]: 0, [posts]: 0, [media]: 0}

  function count(kind, n = 1) {
    if (current) {
      current.lookups += n
      current.lookupKinds.push(kind)
    }
  }

  function observe(selector, kind = 'selector') {
    assert.equal(typeof selector.id, 'string', 'all selectors use testIDs')
    assert.equal(selector.text, undefined, 'all Showcase selectors use testIDs')
    const scopes = selector.id.startsWith('postThreadItem-by-')
      ? ['postThreadList']
      : rowScopes[selector.id]
    if (scopes) assert.ok(scopes.includes(selector.childOf), selector.id)
    count(kind, selector.childOf ? 2 : 1)
  }

  function visible(id, scope) {
    if (!endpoints[scope]) return true
    const [first, last] = endpoints[scope]
    const exact = id.replaceAll('\\.', '.')
    if (exact === first) return offsets[scope] === 0
    if (exact === last) return offsets[scope] === 4
    if (scope === feed && id === rootPost) return offsets[scope] === 1
    return true
  }

  function swipe(toward) {
    assert.ok(current || navigating, 'gesture must be measured or in navigation')
    if (current) current.gestures++
    const delta = toward === 'end' ? 1 : firstShown && current ? -4 : -1
    offsets[list] = Math.max(0, Math.min(4, offsets[list] + delta))
  }

  const session = {
    defects: {navCatchUp: 0},
    get navigating() {
      return navigating
    },
    get stepDepth() {
      return current ? 1 : 0
    },
    driver: {
      platform: platformOf(platform),
      log: [],
      findShown: async selector => {
        observe(selector)
        return visible(selector.id, selector.childOf) ? 'row' : null
      },
      findAll: async () => {
        count('rows')
        return ['row']
      },
      find: async (_using, value, parent) => {
        assert.equal(parent, list, 'the row lookup is scoped under its list')
        const [first, last] = endpoints[list]
        const locator = value.replaceAll('\\', '')
        if (current?.name.endsWith('.top') && locator.includes(first)) {
          assert.equal(current.gestures, 1, 'the first gesture is blind')
          count('first-row')
          return offsets[list] === 0 ? 'first' : null
        }
        count('row')
        if (locator.includes(last) && offsets[list] !== 4) return null
        return 'row'
      },
      onScreen: async () => true,
      attribute: async () => 'row',
      cmd: async (method, path) => {
        assert.equal(method, 'GET')
        if (path === '/alert/text') {
          events.push('alert-lookup')
          assert.equal(steps.length, 0, 'the modal guard runs before the first step')
          if (screen.alert !== null) return screen.alert
          throw new WdError('no alert', 'no such alert')
        }
        if (path === '/source') return '<hierarchy/>'
        assert.equal(path, '/element/row/rect')
        return {x: 0, y: 100 + offsets[list] * 20, width: 300, height: 100}
      },
      sleep: async ms => {
        now += ms
      },
      safeBottomY: async () => 760,
      density: async () => 1,
      execute: async (command, options) => {
        if (command === 'mobile: performEditorAction') {
          events.push('submit-password')
          return
        }
        assert.equal(command, 'mobile: swipeGesture')
        swipe(options.direction === 'up' ? 'end' : 'top')
      },
      drag: async (from, to, duration) => {
        assert.equal(duration, 150)
        swipe(from.y > to.y ? 'end' : 'top')
      },
      stroke: async (from, moves) => {
        assert.ok(navigating && !current)
        swipe(from.y > moves.at(-1).y ? 'end' : 'top')
      },
    },
    now: () => now,
    ready: async () => {},
    frameOf: async (_selector, el) => ({el, rect}),
    navigation: async fn => {
      assert.equal(current, undefined, 'navigation must run outside a step')
      navigating = true
      try {
        await fn()
      } finally {
        navigating = false
      }
    },
    step: async (name, action, check) => {
      current = {
        name,
        lookups: 0,
        gestures: 0,
        checks: [],
        taps: [],
        lookupKinds: [],
      }
      steps.push(current)
      const [area, actionName] = name.split('.')
      if (actionName === 'scroll' || actionName === 'top') {
        list = scrollLists[area]
        assert.equal(offsets[list], actionName === 'scroll' ? 0 : 4, name)
      }
      await action()
      if (check) {
        await check()
        await check()
      }
      current = undefined
    },
    settledFrame: async (selector, timeout) => {
      assert.ok(Number.isFinite(timeout) && timeout > 0)
      observe(selector, 'list-frame')
      list = selector.id
      return {el: selector.id, rect}
    },
    stableCentres: async (selectors, timeout) => {
      assert.equal(current, undefined, 'resolve scoped rows before the marker')
      assert.ok(Number.isFinite(timeout) && timeout > 0)
      for (const selector of selectors) {
        observe(selector)
        assert.ok(visible(selector.id, selector.childOf), selector.id)
      }
      return selectors.map(selector => ({x: 100, y: 200, target: selector.id}))
    },
    isVisible: async selector => {
      observe(selector)
      if (selector.id === anyDialogId) {
        events.push('dialog-lookup')
        assert.equal(steps.length, 0, 'the modal guard runs before the first step')
        assert.equal(selector.childOf, undefined)
        return screen.dialog
      }
      return visible(selector.id, selector.childOf)
    },
    waitVisible: async (selector, timeout = 10_000) => {
      assert.ok(Number.isFinite(timeout) && timeout > 0)
      observe(selector, 'list')
      if (endpoints[selector.id]) list = selector.id
      assert.ok(visible(selector.id, selector.childOf), selector.id)
      return selector.id
    },
    waitAll: async (conditions, timeout) => {
      assert.equal(conditions.length, 1, 'one condition per check')
      assert.ok(Number.isFinite(timeout) && timeout > 0)
      const [condition] = conditions
      observe(condition.shown ?? condition.gone)
      if (condition.shown) {
        assert.ok(visible(condition.shown.id, condition.shown.childOf))
      }
      current?.checks.push(condition)
    },
    tap: async selector => {
      observe(selector)
      current?.taps.push(selector.id)
      events.push(selector.id)
    },
    tapAt: async point => {
      current.taps.push(point.target)
    },
    type: async selector => {
      observe(selector)
      events.push(selector.id)
    },
    openLink: async link => events.push(link),
    swipeFromUntilVisible: async (from, direction, target, times) => {
      assert.equal(direction, 'up')
      assert.ok(Number.isInteger(times) && times > 0)
      observe(from)
      observe(target)
    },
  }
  return {session, steps, events}
}

function endOnHome(steps) {
  const last = steps.at(-1)
  assert.equal(last?.name, 'back-home-2', 'no step may follow the Home return')
  assert.deepEqual(last.taps, ['bottomBarHomeBtn'])
  assert.deepEqual(last.checks, [{shown: journey.home}, {shown: journey.home}])
}

test('text-selector reasons and forbidden waits, raw gestures and relaunches', () => {
  const source = readFileSync(
    new URL('../showcase-appium.mjs', import.meta.url),
    'utf8',
  )
  const lines = source.split('\n')
  for (const [index, line] of lines.entries()) {
    if (/^\s*\/\//.test(line)) continue
    if (/\b(?:text|idText)\s*(?:\(|:)/.test(line)) {
      assert.match(lines[index - 1] ?? '', /^\s*\/\/ journey-text-selector: \S/)
    }
  }
  assert.doesNotMatch(
    source,
    /\b(?:setTimeout|sleep|pause|performActions|relaunch|beginRun|activateApp)\s*\(|\/actions\b|mobile:\s*(?:flingGesture|dragGesture|scrollGesture|swipe)|\.driver\.(?:stroke|drag)\(/,
  )
  assert.doesNotMatch(
    source,
    /\b(?:scrollList|flingUntilShown|scrollUntilShown|flingTimes|scrollToEnd|longScroll)\b/,
  )
  assert.doesNotMatch(
    source.split('async showcase(t) {')[1].split('export default')[0],
    /\b(?:for|while)\s*\(/,
  )
  assert.equal([...source.matchAll(/\bscrollCycles\(t, /g)].length, 4)
})

test('the driver content hash is declared for this version', () => {
  const modulePath = fileURLToPath(
    new URL('../showcase-appium.mjs', import.meta.url),
  )
  const declaration = readFileSync(
    new URL('../JOURNEY_RELEASES.md', import.meta.url),
    'utf8',
  )
  assert.ok(declaration.includes(`Version \`${journeyVersion(modulePath)}\``))
})

for (const [platform, firstShown] of [
  ['ios', false],
  ['android', false],
  ['ios', true],
  ['android', true],
]) {
  test(`${platform}, first row ${firstShown ? 'shown' : 'offscreen'} after first fling: lookup budget and Home last`, async t => {
    const {session, steps} = traceSession(platform, firstShown)
    await journey.journeys.showcase(session)
    endOnHome(steps)
    assert.throws(
      () => endOnHome([...steps, {name: 'extra.step'}]),
      /Home return/,
    )
    assert.deepEqual(
      steps.map(step => step.name),
      stepNames,
    )

    const trace = session.driver.log
    const softChecks = trace.filter(entry => entry.cmd === 'fling-to-top')
    assert.deepEqual(
      softChecks.map(entry => entry.looks),
      [1, 1, 1, 1],
    )
    assert.deepEqual(
      softChecks.map(entry => entry.relists),
      Array(4).fill(firstShown ? 0 : 1),
    )
    const approaches = trace.filter(
      entry => entry.cmd === 'nav' && entry.toward === 'end',
    )
    assert.equal(approaches.length, 5, 'the four list ends and the Following root')
    assert.ok(approaches.every(entry => entry.arrived && entry.strokes > 0))
    for (const {name, lookups, gestures, checks, taps, lookupKinds} of steps) {
      assert.ok(taps.length <= 1, name)
      if (name.endsWith('.scroll')) {
        assert.equal(gestures, 3, name)
        assert.equal(lookups, 2, name)
        assert.ok(lookupKinds.includes('list-frame'), name)
        assert.equal(checks.length, 0, name)
      } else if (name.endsWith('.top')) {
        assert.equal(gestures, firstShown ? 1 : TOP_STEP.gestures, name)
        assert.equal(lookups, (firstShown ? 1 : 3) + (platform === 'android' ? 2 : 0), name)
        assert.equal(
          lookupKinds.filter(kind => kind === 'first-row').length,
          firstShown ? 1 : 2,
          name,
        )
        assert.equal(
          lookupKinds.filter(kind => kind === 'list').length,
          firstShown ? 0 : 1,
          name,
        )
        assert.equal(checks.length, 0, name)
        assert.ok(lookups <= lookupCap(platform, name), `${name}: ${lookups} lookups over its §2 cap`)
      } else {
        assert.ok(lookups <= lookupCap(platform, name), `${name}: ${lookups} lookups`)
        assert.equal(gestures, 0, name)
        assert.equal(checks.length, name === 'feed.load' ? 1 : 2, name)
        assert.deepEqual(checks[0], checks.at(-1), name)
      }
    }
    const total = steps.reduce((sum, step) => sum + step.lookups, 0)
    assert.ok(total <= 51, `${total} lookups in the journey`)
    t.diagnostic(
      `${total} in-step lookups: ${steps.map(step => `${step.name}=${step.lookups}`).join(', ')}`,
    )
    t.diagnostic(
      `Measured scroll lookups: ${steps
        .filter(step => step.gestures)
        .map(step => `${step.name}=${step.lookupKinds.join('/')}`)
        .join(', ')}`,
    )
  })
}

test('beforeLaunch resets each iteration between sign-out and sign-in, and fails on reset errors', async () => {
  const {session, steps, events} = traceSession('android')
  const args = {'reset-url': 'http://fixture.invalid/reset'}
  await journey.setup(session)
  assert.deepEqual(events, [signInLink])
  for (const iteration of [1, 2]) {
    events.length = 0
    await journey.beforeLaunch(session, {
      args,
      iteration,
      fetch: async (url, options) => {
        assert.equal(url, args['reset-url'])
        assert.equal(options.method, 'POST')
        assert.equal(options.headers['X-Showcase-Reset'], '1')
        assert.equal(options.signal.aborted, false)
        events.push('reset')
        return {status: 204}
      },
    })
    // Drop the session, reset the PDS, then sign in. Links only: no form field.
    assert.deepEqual(events, [signOutLink, 'reset', signInLink])
  }
  events.length = 0
  await assert.rejects(
    journey.beforeLaunch(session, {args, fetch: async () => ({status: 503})}),
    /reset failed \(HTTP 503\)/,
  )
  assert.deepEqual(events, [signOutLink], 'no sign-in after a failed reset')
  assert.deepEqual(steps, [])
})

test('local preparation resets the fixture before signing in on a fresh install', async () => {
  const {session, events} = traceSession('android')
  const resetUrl = 'http://local-fixture.invalid/reset'
  await prepareReader(session, resetUrl, async (url, options) => {
    assert.equal(url, resetUrl)
    assert.equal(options.method, 'POST')
    events.push('reset')
    return {status: 204}
  })
  assert.deepEqual(events, ['reset', signInLink])
})

test('no run, prepare included, ever focuses or fills a login field', async () => {
  // iOS offers "Save Password?" after a password form submit; that sheet stopped
  // the first sim A/A. The reader signs in through the app's own link instead.
  const source = readFileSync(
    new URL('../showcase-appium.mjs', import.meta.url),
    'utf8',
  )
  assert.doesNotMatch(
    source,
    /loginPasswordInput|loginUsernameInput|loginForm|SHOWCASE_READER_PASSWORD|performEditorAction/,
  )
  assert.doesNotMatch(source, /\bt\.(?:type|tap)\(\s*(?:username|passwordInput)/)
  for (const platform of ['ios', 'android']) {
    const {session, events} = traceSession(platform)
    await journey.setup(session)
    await journey.beforeLaunch(session, {
      args: {},
      iteration: 1,
      fetch: async () => ({status: 204}),
    })
    await prepareReader(session, 'http://fixture.invalid/reset', async () => ({
      status: 204,
    }))
    assert.deepEqual(
      events.filter(event => /^login/.test(event)),
      [],
      `${platform}: a login field was used`,
    )
  }
})

test('the journey links are the ones the app listens for', () => {
  assert.equal(showcaseAccountLink(signInLink), 'signin')
  assert.equal(showcaseAccountLink(signOutLink), 'signout')
  assert.equal(showcaseAccountLink(scheme + 'settings'), null)
  const source = readFileSync(
    new URL('../showcase-appium.mjs', import.meta.url),
    'utf8',
  )
  assert.ok(source.includes(`app.scheme + '${SHOWCASE_SIGN_IN_PATH}'`))
  assert.ok(source.includes(`app.scheme + '${SHOWCASE_SIGN_OUT_PATH}'`))
  assert.match(SHOWCASE_SIGN_IN_PATH, /^intent\//, 'react-navigation ignores intent/ links')
  assert.match(SHOWCASE_SIGN_OUT_PATH, /^intent\//)
  // Every Showcase sheet carries a testID that the guard's regex matches.
  const dialog = readFileSync(
    new URL('../../../src/components/Dialog/index.tsx', import.meta.url),
    'utf8',
  )
  const marker = /IS_SHOWCASE \? '([A-Za-z0-9]+)' : undefined/.exec(dialog)?.[1]
  assert.ok(marker, 'Dialog.Outer marks every Showcase sheet')
  assert.match(marker, new RegExp(`^${anyDialogId}$`))
})

test('modal guard: a clean start passes with one alert read and one dialog lookup', async () => {
  const {session, events} = traceSession('ios')
  await assertNoModal(session)
  assert.deepEqual(events, ['alert-lookup', 'dialog-lookup'])
})

for (const [name, screen, message] of [
  ['a system alert', {alert: 'Save Password?', dialog: false}, /system alert.*Save Password\?/],
  ['the email sheet', {alert: null, dialog: true}, /sheet or modal is open/],
]) {
  for (const platform of ['ios', 'android']) {
    test(`modal guard: ${name} on ${platform} fails the run before its first step, untouched`, async () => {
      const {session, steps, events} = traceSession(platform, false, screen)
      await assert.rejects(journey.journeys.showcase(session), message)
      assert.deepEqual(steps, [], 'no step starts behind a modal')
      assert.equal(
        events.some(event => event !== 'alert-lookup' && event !== 'dialog-lookup'),
        false,
        'the guard never taps, types or opens anything',
      )
    })
  }
}

test('modal guard: any other driver error is not swallowed as "no alert"', async () => {
  const {session} = traceSession('ios')
  session.driver.cmd = async () => {
    throw new WdError('boom', 'unknown error')
  }
  await assert.rejects(assertNoModal(session), /boom/)
})

test('modal guard is the first thing the journey does', () => {
  const source = readFileSync(
    new URL('../showcase-appium.mjs', import.meta.url),
    'utf8',
  )
  const body = source.split('async showcase(t) {')[1]
  assert.match(
    body.trimStart(),
    /^await assertNoModal\(t\)\n\s*await t\.step\('feed\.load'/,
  )
})
