// pins: the once-per-session fixture reset for feed-tour: sign out by link,
// reset the fixture, sign in by link. It runs before the measured command,
// never inside it (the measured command leaves out the `prepare` tag).
import {test} from '@e2e-dev/mobile'
import type {Device} from '@e2e-dev/mobile'
import {expect} from 'e2e'
import type {Locator, Screen} from 'e2e'

const READY_MS = 30_000
const RESET_MS = 120_000

// The reader signs in and out through app links, never a login form: a form
// submit lets iOS offer "Save Password?", a system sheet that stops the run.
// The Showcase app (src/lib/hooks/useShowcaseSignIn.ts) handles these links.
const SIGN_OUT = 'bluesky://intent/showcase-signout'
const SIGN_IN = 'bluesky://intent/showcase-signin'

/**
 * Opens an app link and waits for `landed`. On iOS a link from outside the
 * app can raise "Open in …?"; this unmeasured step answers it with Open.
 */
async function openLink(
  device: Device,
  screen: Screen,
  url: string,
  landed: Locator,
) {
  await device.openLink(url)
  // The prompt can come up a few seconds after openLink returns, and the
  // mobile engine has no locator.or(): read the screen until it lands,
  // accepting the prompt whenever it shows.
  const prompt = screen.getByText(/^Open in /)
  const deadline = Date.now() + READY_MS
  while (!(await landed.isVisible())) {
    if (Date.now() > deadline) break
    if (await prompt.isVisible()) await device.alert('accept')
  }
  await expect(landed).toBeVisible({timeout: READY_MS})
}

test('prepare-session', {tags: ['prepare']}, async ({device, screen}) => {
  const feed = screen.getByTestId('followingFeedPage-feed-flatlist')
  const signedIn = feed.getByTestId('postText').first()
  // SHOWCASE_RESET=0: sign in only, no reset (read-only journey proofs that
  // share one fixture server with other devices).
  if (process.env.SHOWCASE_RESET === '0') {
    await openLink(device, screen, SIGN_IN, signedIn)
    return
  }
  // The reset replaces the PDS and invalidates its login tokens, so drop the
  // session first and sign in again after it.
  await openLink(device, screen, SIGN_OUT, screen.getByTestId('signInButton'))

  const url = process.env.SHOWCASE_RESET_URL ?? 'http://127.0.0.1:1987/reset'
  const response = await fetch(url, {
    method: 'POST',
    headers: {'X-Showcase-Reset': '1'},
    redirect: 'error',
    signal: AbortSignal.timeout(RESET_MS),
  })
  if (response.status !== 204) {
    throw new Error(`Showcase fixture reset failed (HTTP ${response.status})`)
  }

  await openLink(device, screen, SIGN_IN, signedIn)
})
