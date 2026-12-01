import {readFileSync} from 'node:fs'

import {STEPS} from '../lib/plan.js'

function read(path) {
  return readFileSync(new URL(path, import.meta.url), 'utf8')
}

function titles(text) {
  return Array.from(text.matchAll(/'([^']+)'/g), match => match[1])
}

function check(source, actual) {
  for (let i = 0; i < Math.max(STEPS.length, actual.length); i++) {
    if (STEPS[i] !== actual[i]) {
      throw new Error(source + ' step ' + (i + 1) + ': expected ' +
        (STEPS[i] ?? '<end>') + ', found ' + (actual[i] ?? '<end>'))
    }
  }
}

try {
  const driver = read('../../journeys/checks/showcase-appium.test.mjs')
  const stepNames = driver.match(/\bconst stepNames = \[([^\]]*)\]/)
  if (!stepNames) throw new Error('Cannot find driver stepNames')
  const journey = read('../lib/journey.js')
  const tests = Array.from(journey.matchAll(/\bit\('([^']+)'/g), match => match[1])
    .filter(title => !title.startsWith('nav:'))
  if (STEPS.length !== 17) throw new Error('Expected 17 STEPS, found ' + STEPS.length)
  check('Driver', titles(stepNames[1]))
  check('WebdriverIO', tests)
  console.log('steps OK (' + STEPS.length + ')')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
