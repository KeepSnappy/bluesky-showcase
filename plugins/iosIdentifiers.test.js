// pins: iOS bundle ids, app group and keychain group per build flavour: the
// upstream Bluesky ids by default, only com.keepsnappy.showcase* under
// EXPO_PUBLIC_SHOWCASE=1, and no upstream id leaking into a Showcase config.
const ENV_KEYS = [
  'EXPO_PUBLIC_SHOWCASE',
  'EXPO_PUBLIC_SHOWCASE_PDS',
  'EXPO_PUBLIC_SHOWCASE_APPVIEW',
  'EXPO_PUBLIC_BLUESKY_PROXY_DID',
]
const originalEnv = Object.fromEntries(ENV_KEYS.map(k => [k, process.env[k]]))

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (originalEnv[key] === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = originalEnv[key]
    }
  }
  jest.resetModules()
})

/** Builds the app config as the given flavour (iosIdentifiers reads env at load). */
function loadConfig(showcase) {
  jest.resetModules()
  for (const key of ENV_KEYS) delete process.env[key]
  if (showcase) {
    process.env.EXPO_PUBLIC_SHOWCASE = '1'
    process.env.EXPO_PUBLIC_SHOWCASE_PDS = 'https://pds.example.test'
    process.env.EXPO_PUBLIC_SHOWCASE_APPVIEW = 'https://appview.example.test'
    process.env.EXPO_PUBLIC_BLUESKY_PROXY_DID = 'did:web:appview.example.test'
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const config = require('../app.config')({name: 'Bluesky', slug: 'bluesky'})
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ids = require('./iosIdentifiers')
  return {expo: config.expo, ids}
}

function iosIdsOf(expo) {
  const widget = expo.plugins.find(
    p => Array.isArray(p) && p[0] === 'expo-widgets',
  )[1]
  const [share, nse, clip] = expo.extra.eas.build.experimental.ios.appExtensions
  return {
    app: expo.ios.bundleIdentifier,
    widget: widget.bundleIdentifier,
    share: share.bundleIdentifier,
    nse: nse.bundleIdentifier,
    clip: clip.bundleIdentifier,
    clipParent: clip.parentBundleIdentifier,
    keychainParent:
      clip.entitlements['com.apple.developer.parent-application-identifiers'],
    groups: {
      app: expo.ios.entitlements['com.apple.security.application-groups'],
      widget: [widget.groupIdentifier],
      share: share.entitlements['com.apple.security.application-groups'],
      nse: nse.entitlements['com.apple.security.application-groups'],
      clip: clip.entitlements['com.apple.security.application-groups'],
    },
    infoPlistGroup: expo.ios.infoPlist.BlueskyAppGroup,
  }
}

it('keeps the upstream Bluesky ids and sets no runtime group key by default', () => {
  const {expo, ids} = loadConfig(false)
  expect(iosIdsOf(expo)).toEqual({
    app: 'xyz.blueskyweb.app',
    widget: 'xyz.blueskyweb.app.BlueskyWidgets',
    share: 'xyz.blueskyweb.app.Share-with-Bluesky',
    nse: 'xyz.blueskyweb.app.BlueskyNSE',
    clip: 'xyz.blueskyweb.app.AppClip',
    clipParent: 'xyz.blueskyweb.app',
    keychainParent: ['$(AppIdentifierPrefix)xyz.blueskyweb.app'],
    groups: {
      app: ['group.app.bsky'],
      widget: ['group.app.bsky'],
      share: ['group.app.bsky'],
      nse: ['group.app.bsky'],
      clip: ['group.app.bsky'],
    },
    infoPlistGroup: undefined,
  })
  expect(ids.appGroupInfoPlist).toEqual({})
})

it('moves every iOS id, app group and keychain group to com.keepsnappy.showcase under Showcase', () => {
  const {expo, ids} = loadConfig(true)
  expect(iosIdsOf(expo)).toEqual({
    app: 'com.keepsnappy.showcase',
    widget: 'com.keepsnappy.showcase.BlueskyWidgets',
    share: 'com.keepsnappy.showcase.Share-with-Bluesky',
    nse: 'com.keepsnappy.showcase.BlueskyNSE',
    clip: 'com.keepsnappy.showcase.AppClip',
    clipParent: 'com.keepsnappy.showcase',
    keychainParent: ['$(AppIdentifierPrefix)com.keepsnappy.showcase'],
    groups: {
      app: ['group.com.keepsnappy.showcase'],
      widget: ['group.com.keepsnappy.showcase'],
      share: ['group.com.keepsnappy.showcase'],
      nse: ['group.com.keepsnappy.showcase'],
      clip: ['group.com.keepsnappy.showcase'],
    },
    infoPlistGroup: 'group.com.keepsnappy.showcase',
  })
  expect(ids.appGroupInfoPlist).toEqual({
    BlueskyAppGroup: 'group.com.keepsnappy.showcase',
  })
})

it('leaves no upstream iOS id or group in a Showcase config', () => {
  const {expo} = loadConfig(true)
  // The Android package stays upstream (not part of the iOS id move).
  const {android, ...rest} = expo
  const text = JSON.stringify(rest)
  expect(android.package).toBe('xyz.blueskyweb.app')
  expect(text).not.toMatch(/group\.app\.bsky/)
  expect(text).not.toMatch(/xyz\.blueskyweb\.app/)
})
