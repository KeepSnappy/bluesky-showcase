import {readFileSync} from 'node:fs'

import {STEPS} from '../lib/plan.js'

function read(path) {
  return readFileSync(new URL(path, import.meta.url), 'utf8')
}

// The 17 measured names of the driver journey (showcase-appium.mjs at
// 51038abc5), frozen here so this check outlives that journey.
const FROZEN = [
  'feed.load', 'feed.scroll', 'feed.top', 'open-thread', 'thread.scroll',
  'thread.top', 'open-profile', 'profile.scroll', 'profile.top', 'tab-switch',
  'media.scroll', 'media.top', 'back-home', 'open-search', 'search.query',
  'open-result', 'back-home-2',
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
  if (STEPS.length !== 17) throw new Error('Expected 17 STEPS, found ' + STEPS.length)
  check('Frozen list', FROZEN)
  check('WebdriverIO', tests)
  console.log('steps OK (' + STEPS.length + ')')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
