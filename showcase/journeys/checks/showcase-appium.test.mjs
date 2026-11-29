// pins: the rulebook's selector, lookup, gesture, reset and end-on-home rules
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {fileURLToPath} from 'node:url'

import {journeyVersion} from '@keepsnappy/appium-driver'

import journey from '../showcase-appium.mjs'

const stepNames = [
  'feed.load',
  'feed.scroll',
  'open-thread',
  'thread.scroll',
  'open-profile',
  'profile.scroll',
  'tab-switch',
  'media.scroll',
  'back-home',
  'open-search',
  'search.query',
  'open-result',
  'back-home-2',
]
const expectedGestures = new Map([
  ['feed.scroll', 9],
  ['thread.scroll', 7],
  ['profile.scroll', 3],
  ['media.scroll', 3],
])
const journeyLookupBudget = 23
const rowScopes = {
  'feedPost-3lfiw4ubzk222': ['followingFeedPage-feed-flatlist'],
  'feedPost-3lfiw3cp4c222': [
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

function traceSession(platform) {
  const steps = []
  const events = []
  const rect = {x: 0, y: 60, width: 400, height: 700}
  let now = 0
  let current

  function observe(selector) {
    assert.equal(typeof selector.id, 'string', 'all selectors use testIDs')
    assert.equal(selector.text, undefined, 'all Showcase selectors use testIDs')
    const scopes = selector.id.startsWith('postThreadItem-by-')
      ? ['postThreadList']
      : rowScopes[selector.id]
    if (scopes) assert.ok(scopes.includes(selector.childOf), selector.id)
    if (current) current.lookups += selector.childOf ? 2 : 1
  }

  function swipe() {
    assert.ok(current, 'the fake has already arrived at all navigation targets')
    current.gestures++
  }

  const session = {
    driver: {
      platform: {name: platform},
      log: [],
      findShown: async selector => {
        observe(selector)
        return 'row'
      },
      cmd: async (method, path) => {
        assert.equal(
          current,
          undefined,
          'no driver reads during measured scrolls',
        )
        assert.equal(method, 'GET')
        if (path === '/source') return '<hierarchy/>'
        assert.equal(path, '/element/row/rect')
        return rect
      },
      sleep: async ms => {
        assert.equal(current, undefined, 'no fixed waits inside steps')
        now += ms
      },
      safeBottomY: async () => 760,
      density: async () => 1,
      execute: async command => {
        if (command === 'mobile: performEditorAction') {
          events.push('submit-password')
          return
        }
        assert.equal(command, 'mobile: swipeGesture')
        swipe()
      },
      drag: async (_from, _to, duration) => {
        assert.equal(duration, 150)
        swipe()
      },
    },
    now: () => now,
    ready: async () => {},
    navigation: async fn => {
      assert.equal(current, undefined, 'navigation must run outside a step')
      await fn()
    },
    step: async (name, action, check) => {
      current = {name, lookups: 0, gestures: 0, checks: [], taps: []}
      steps.push(current)
      await action()
      if (check) {
        await check()
        await check()
      }
      current = undefined
    },
    settledFrame: async (selector, timeout) => {
      assert.equal(
        current,
        undefined,
        'resolve list geometry before the marker',
      )
      assert.ok(Number.isFinite(timeout) && timeout > 0)
      observe(selector)
      return {el: selector.id, rect}
    },
    stableCentres: async (selectors, timeout) => {
      assert.equal(current, undefined, 'resolve scoped rows before the marker')
      assert.ok(Number.isFinite(timeout) && timeout > 0)
      for (const selector of selectors) observe(selector)
      return selectors.map(selector => ({x: 100, y: 200, target: selector.id}))
    },
    isVisible: async selector => {
      observe(selector)
      return true
    },
    waitVisible: async (selector, timeout) => {
      assert.equal(current, undefined, 'use a bounded check inside a step')
      assert.ok(Number.isFinite(timeout) && timeout > 0)
      observe(selector)
    },
    waitAll: async (conditions, timeout) => {
      assert.equal(conditions.length, 1, 'one condition per check')
      assert.ok(Number.isFinite(timeout) && timeout > 0)
      const [condition] = conditions
      observe(condition.shown ?? condition.gone)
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

for (const platform of ['ios', 'android']) {
  test(`${platform}: one condition, ≤ 3 lookups per step, ≤ 23 total, fixed gestures, Home last`, async t => {
    const {session, steps} = traceSession(platform)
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

    for (const {name, lookups, gestures, checks, taps} of steps) {
      assert.ok(lookups <= 3, `${name}: ${lookups} lookups`)
      assert.equal(gestures, expectedGestures.get(name) ?? 0, name)
      assert.ok(taps.length <= 1, name)
      if (expectedGestures.has(name)) {
        assert.equal(lookups, 0, name)
        assert.equal(checks.length, 0, name)
      } else {
        assert.equal(checks.length, name === 'feed.load' ? 1 : 2, name)
        assert.deepEqual(checks[0], checks.at(-1), name)
      }
    }
    const total = steps.reduce((sum, step) => sum + step.lookups, 0)
    assert.ok(total <= journeyLookupBudget, `${total} lookups in the journey`)
    t.diagnostic(
      `${total} lookups: ${steps.map(step => `${step.name}=${step.lookups}`).join(', ')}`,
    )
  })
}

test('beforeLaunch resets each iteration between sign-out and sign-in, and fails on reset errors', async () => {
  const {session, steps, events} = traceSession('android')
  process.env.SHOWCASE_READER_PASSWORD = 'synthetic-test-password'
  const args = {'reset-url': 'http://fixture.invalid/reset'}
  await journey.setup(session)
  assert.ok(events.includes('loginPasswordInput'))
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
    assert.deepEqual(
      events.filter(event =>
        ['confirmBtn', 'reset', 'signInButton'].includes(event),
      ),
      ['confirmBtn', 'reset', 'signInButton'],
    )
  }
  events.length = 0
  await assert.rejects(
    journey.beforeLaunch(session, {args, fetch: async () => ({status: 503})}),
    /reset failed \(HTTP 503\)/,
  )
  assert.equal(events.includes('loginPasswordInput'), false)
  assert.deepEqual(steps, [])
})
