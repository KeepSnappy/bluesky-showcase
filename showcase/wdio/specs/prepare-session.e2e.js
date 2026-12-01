import {activate, applySettings, resetFixture, signIn, signOut, terminate} from '../lib/session.js'

describe('prepare-session', () => {
  before(applySettings)

  // SHOWCASE_RESET=0: the sign-in link only (read-only journey proofs that share one fixture,
  // so no reset that would sign out another device mid-run).
  it('prepare', async () => {
    await activate()
    if (process.env.SHOWCASE_RESET !== '0') {
      await signOut()
      await resetFixture()
    }
    await signIn()
    await terminate()
  })
})
