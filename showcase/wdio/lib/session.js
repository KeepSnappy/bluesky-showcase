import {findShown, ios, waitShown} from './find.js'
import {BUNDLE, SCHEME} from './plan.js'

export const platform = () => (ios() ? 'ios' : 'android')

export async function applySettings() {
  await browser.updateSettings(platform() === 'ios'
    ? {
      animationCoolOffTimeout: 0,
      waitForIdleTimeout: 0,
      shouldUseCompactResponses: true,
      snapshotMaxDepth: 62,
    }
    : {
      waitForIdleTimeout: 0,
      actionAcknowledgmentTimeout: 0,
      waitForSelectorTimeout: 0,
      enableMultiWindows: true,
      // SHOWCASE_FULL_TREE=1 (BrowserStack's Pixel, 12-01): the compressed tree there left out the
      // home pager's page, so no feed row could be found although the feed was on screen.
      ignoreUnimportantViews: process.env.SHOWCASE_FULL_TREE !== '1',
    })
}

const app = () => (ios() ? {bundleId: BUNDLE} : {appId: BUNDLE})

// `mobile: activateApp` / `terminateApp`; an older UiAutomator2 (BrowserStack's Pixel 9 Pro, 12-01)
// answers "Unknown mobile command", and then the Appium protocol commands are used instead.
async function appCommand(name) {
  try {
    return await browser.execute('mobile: ' + name, app())
  } catch (error) {
    if (!/Unknown mobile command/i.test(String(error?.message))) throw error
    return browser[name](BUNDLE)
  }
}
export const activate = () => appCommand('activateApp')
export const terminate = () => appCommand('terminateApp')

export async function deepLink(url) {
  if (ios()) {
    try {
      await browser.execute('mobile: deepLink', {url, bundleId: BUNDLE})
    } catch (error) {
      // An older XCUITest (BrowserStack's iPhone 15 Pro, 12-01) has no mobile: deepLink; the
      // WebDriver URL command opens the link there.
      if (!/Unknown mobile command/i.test(String(error?.message))) throw error
      await browser.url(url)
    }
    let buttons
    try {
      buttons = await browser.execute('mobile: alert', {action: 'getButtons'})
    } catch (error) {
      if (!isMissingAlert(error)) throw error
    }
    if (Array.isArray(buttons) && buttons.includes('Open')) {
      await browser.execute('mobile: alert', {action: 'accept', buttonLabel: 'Open'})
    }
  } else {
    await browser.execute('mobile: deepLink', {url, package: BUNDLE})
  }
}

function isMissingAlert(error) {
  return /no such alert/i.test([error?.name, error?.message].join(' '))
}

export async function alertText() {
  try {
    return await browser.getAlertText()
  } catch (error) {
    if (isMissingAlert(error)) return null
    throw error
  }
}

export async function noAlert() {
  const text = await alertText()
  if (text !== null) {
    throw new Error('A system alert is on screen at the start of the run: "' + text + '"')
  }
}

export async function noDialog() {
  const modal = await findShown({re: '[A-Za-z0-9]*(?:Dialog|Modal)'})
  if (modal) {
    const id = await modal.getAttribute(ios() ? 'name' : 'resource-id')
    throw new Error('A sheet or modal is open at the start of the run (' + id + ')')
  }
}

export async function resetFixture() {
  const url = process.env.SHOWCASE_RESET_URL ?? 'http://127.0.0.1:1987/reset'
  const response = await fetch(url, {
    method: 'POST',
    headers: {'X-Showcase-Reset': '1'},
    redirect: 'error',
    signal: AbortSignal.timeout(120_000),
  })
  if (response.status !== 204) {
    throw new Error('Showcase fixture reset failed (HTTP ' + response.status + ')')
  }
}

export const SIGN_IN = SCHEME + 'intent/showcase-signin'
export const SIGN_OUT = SCHEME + 'intent/showcase-signout'

// The app must be up (its sign-in screen or Home) before the link: on a fresh install a link sent
// right after the launch was lost and the app stayed on its sign-in screen (S23, 12-01).
export async function signIn() {
  await waitShown({re: 'signInButton|HomeScreen'})
  await deepLink(SIGN_IN)
  await waitShown({id: 'postText', in: 'followingFeedPage-feed-flatlist'})
}

export async function signOut() {
  await deepLink(SIGN_OUT)
  await waitShown({id: 'signInButton'})
}
