import {defineFeedTour} from '../lib/journey.js'
import {beginRun, endRun, readTokens} from '../lib/keepsnappy-farm.js'
import {activate, applySettings, signIn} from '../lib/session.js'

const {tokens, linkArgs} = readTokens()
const runs = tokens['feed-tour-wdio'] ?? []
if (runs.length === 0) throw new Error('No tokens for feed-tour-wdio')

describe('feed-tour-wdio', () => {
  before(applySettings)
  it('nav: sign in', async () => {
    await activate()
    await signIn()
  })
  for (const [index, token] of runs.entries()) {
    describe('run ' + (index + 1), () => {
      before(() => beginRun(token, linkArgs))
      defineFeedTour({farm: true})
      // A failed run is not flushed, so it shows as no data at farm close
      // instead of a shorter run that looks normal.
      after(async function () {
        if (this.test.parent.tests.every(test => test.state === 'passed')) await endRun()
      })
    })
  }
})
