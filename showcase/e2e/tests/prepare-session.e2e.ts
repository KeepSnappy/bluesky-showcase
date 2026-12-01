// pins: the once-per-session fixture reset for feed-tour: sign out by link,
// reset the fixture, sign in by link. It runs before the measured command,
// never inside it (the measured command leaves out the `prepare` tag).
import {test} from '@e2e-dev/mobile'
import {expect} from 'e2e'

const READY_MS = 30_000
const RESET_MS = 120_000

// The reader signs in and out through app links, never a login form: a form
// submit lets iOS offer "Save Password?", a system sheet that stops the run.
// The Showcase app (src/lib/hooks/useShowcaseSignIn.ts) handles these links.
const SIGN_OUT = 'bluesky://intent/showcase-signout'
const SIGN_IN = 'bluesky://intent/showcase-signin'

test('prepare-session', {tags: ['prepare']}, async ({device, screen}) => {
  // The reset replaces the PDS and invalidates its login tokens, so drop the
  // session first and sign in again after it.
  await device.openLink(SIGN_OUT)
  await expect(screen.getByTestId('signInButton')).toBeVisible({
    timeout: READY_MS,
  })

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

  await device.openLink(SIGN_IN)
  const feed = screen.getByTestId('followingFeedPage-feed-flatlist')
  await expect(feed.getByTestId('postText').first()).toBeVisible({
    timeout: READY_MS,
  })
})
