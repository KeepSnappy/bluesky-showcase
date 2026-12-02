import {readFileSync} from 'node:fs'

import {STEPS} from '../lib/plan.js'

try {
  const [, , path, ...extra] = process.argv
  if (!path || extra.length) throw new Error('Usage: node tools/check-run-steps.mjs <file>')

  let count = 0
  const lines = readFileSync(path, 'utf8').split('\n')
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue
    let row
    try {
      row = JSON.parse(line)
    } catch {
      throw new Error('Line ' + (index + 1) + ': invalid JSON')
    }
    const {title, passed} = row ?? {}
    if (typeof title !== 'string') throw new Error('Line ' + (index + 1) + ': missing title')
    if (title.startsWith('nav:') || title === 'prepare') continue
    const expected = STEPS[count % STEPS.length]
    if (title !== expected) {
      throw new Error('Line ' + (index + 1) + ': expected ' + expected + ', found ' + title)
    }
    if (passed !== true) throw new Error('Line ' + (index + 1) + ': ' + title + ' did not pass')
    count++
  }

  if (count === 0) throw new Error('No measured steps')
  if (count % STEPS.length !== 0) {
    throw new Error('Missing step ' + STEPS[count % STEPS.length] + ' after ' + count + ' measured steps')
  }
  console.log('run steps OK (' + (count / STEPS.length) + ' × ' + STEPS.length + ')')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
