import {readFileSync} from 'node:fs'

import {LIKE, STEPS, STEPS_V5, STEPS_V6} from '../lib/plan.js'

function read(path) {
  return readFileSync(new URL(path, import.meta.url), 'utf8')
}

// The measured names: v5 is the driver journey's 17 (showcase-appium.mjs at 51038abc5); v6 adds
// like and unlike after thread.top (W095 FLING-SPEC.md v6, lib/like.js).
// v7 changes the waits, so it uses these same names with or without likes.
const FROZEN_V5 = [
  'feed.load', 'feed.scroll', 'feed.top', 'open-thread', 'thread.scroll',
  'thread.top', 'open-profile', 'profile.scroll', 'profile.top', 'tab-switch',
  'media.scroll', 'media.top', 'back-home', 'open-search', 'search.query',
  'open-result', 'back-home-2',
]
const FROZEN_V6 = [...FROZEN_V5.slice(0, 6), 'like', 'unlike', ...FROZEN_V5.slice(6)]

function check(source, expected, actual) {
  for (let i = 0; i < Math.max(expected.length, actual.length); i++) {
    if (expected[i] !== actual[i]) {
      throw new Error(source + ' step ' + (i + 1) + ': expected ' +
        (expected[i] ?? '<end>') + ', found ' + (actual[i] ?? '<end>'))
    }
  }
}

const titles = text => Array.from(text.matchAll(/\bit\('([^']+)'/g), match => match[1])
  .filter(title => !title.startsWith('nav:'))

try {
  const journey = titles(read('../lib/journey.js'))
  const like = titles(read('../lib/like.js'))
  const at = journey.indexOf('thread.top') + 1
  check('v5 STEPS', FROZEN_V5, STEPS_V5)
  check('v5 WebdriverIO', FROZEN_V5, journey)
  check('v6 STEPS', FROZEN_V6, STEPS_V6)
  check('v6 WebdriverIO', FROZEN_V6, [...journey.slice(0, at), ...like, ...journey.slice(at)])
  check('active STEPS', LIKE ? FROZEN_V6 : FROZEN_V5, STEPS)
  console.log('steps OK (v7 ' + STEPS.length + ' active; 17 without likes, 19 with likes)')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
