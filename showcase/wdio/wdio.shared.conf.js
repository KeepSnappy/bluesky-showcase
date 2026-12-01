import {appendFileSync, mkdirSync} from 'node:fs'
import {dirname} from 'node:path'

export const shared = {
  runner: 'local',
  maxInstances: 1,
  specFileRetries: 0,
  connectionRetryCount: 0,
  logLevel: 'warn',
  waitforTimeout: 30_000,
  waitforInterval: 200,
  framework: 'mocha',
  mochaOpts: {ui: 'bdd', timeout: 900_000, retries: 0, bail: true},
  reporters: ['spec'],
  afterTest(test, _ctx, {passed}) {
    const out = process.env.WDIO_STEPS_OUT
    if (!out) return
    mkdirSync(dirname(out), {recursive: true})
    appendFileSync(out, JSON.stringify({title: test.title, passed}) + '\n')
  },
}
