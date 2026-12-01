import {readFileSync} from 'node:fs'

import {STEPS} from '../lib/plan.js'

function read(path) {
  return readFileSync(new URL(path, import.meta.url), 'utf8')
}

// The measured names of journey v6: the driver journey's 17 (showcase-appium.mjs at
// 51038abc5) plus like and unlike after thread.top (W095 FLING-SPEC.md v6), frozen here.
const FROZEN = [
  'feed.load', 'feed.scroll', 'feed.top', 'open-thread', 'thread.scroll',
  'thread.top', 'like', 'unlike', 'open-profile', 'profile.scroll', 'profile.top',
  'tab-switch', 'media.scroll', 'media.top', 'back-home', 'open-search',
  'search.query', 'open-result', 'back-home-2',
]

function check(source, actual) {
  for (let i = 0; i < Math.max(STEPS.length, actual.length); i++) {
    if (STEPS[i] !== actual[i]) {
      throw new Error(source + ' step ' + (i + 1) + ': expected ' +
        (STEPS[i] ?? '<end>') + ', found ' + (actual[i] ?? '<end>'))
    }
  }
}

try {
  const journey = read('../lib/journey.js')
  const tests = Array.from(journey.matchAll(/\bit\('([^']+)'/g), match => match[1])
    .filter(title => !title.startsWith('nav:'))
  if (STEPS.length !== FROZEN.length) throw new Error('Expected ' + FROZEN.length + ' STEPS, found ' + STEPS.length)
  check('Frozen list', FROZEN)
  check('WebdriverIO', tests)
  console.log('steps OK (' + STEPS.length + ')')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
