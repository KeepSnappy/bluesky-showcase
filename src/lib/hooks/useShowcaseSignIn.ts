import {useEffect} from 'react'
import * as Linking from 'expo-linking'

import {DEFAULT_SERVICE} from '#/lib/constants'
import {logger} from '#/logger'
import {useSessionApi} from '#/state/session'
import {IS_SHOWCASE} from '#/env'
import {
  SHOWCASE_FIXTURE_PASSWORD,
  SHOWCASE_READER_HANDLE,
  showcaseAccountLink,
} from '#/showcase/fixture'

/**
 * Showcase builds only. Signs the fixture reader in or out from a link, with no
 * login form, so iOS never sees a password field submit (its "Save Password?"
 * sheet would stop a measured run) and sign-in time stays out of the
 * measurement. The journey opens `bluesky://intent/showcase-signout` and
 * `bluesky://intent/showcase-signin` outside the measured run, around each
 * fixture reset, which invalidates the old tokens. Other builds never listen.
 */
export function useShowcaseSignIn() {
  const {login, logoutEveryAccount} = useSessionApi()

  useEffect(() => {
    if (!IS_SHOWCASE) return
    let busy = false
    const subscription = Linking.addEventListener('url', ({url}) => {
      const action = showcaseAccountLink(url)
      if (!action) return
      if (action === 'signin' && busy) return
      logoutEveryAccount('Settings')
      if (action === 'signout') return
      busy = true
      login(
        {
          service: DEFAULT_SERVICE,
          identifier: SHOWCASE_READER_HANDLE,
          password: SHOWCASE_FIXTURE_PASSWORD,
        },
        'LoginForm',
      )
        .catch(error => {
          logger.warn('Showcase sign-in failed', {message: error})
        })
        .finally(() => {
          busy = false
        })
    })
    return () => subscription.remove()
  }, [login, logoutEveryAccount])
}
