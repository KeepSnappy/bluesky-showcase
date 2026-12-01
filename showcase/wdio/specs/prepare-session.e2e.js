import {activate, applySettings, resetFixture, signIn, signOut, terminate} from '../lib/session.js'

describe('prepare-session', () => {
  before(applySettings)

  it('prepare', async () => {
    await activate()
    await signOut()
    await resetFixture()
    await signIn()
    await terminate()
  })
})
