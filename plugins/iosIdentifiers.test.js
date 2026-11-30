// pins: iOS bundle ids, app group, keychain group, Android package and the App
// Clip's associated domains per build flavour: the upstream Bluesky values by
// default; under EXPO_PUBLIC_SHOWCASE=1 only com.keepsnappy.showcase, no
// extension, and none of the capabilities a wildcard development profile
// cannot carry (app group, push, associated domains, App Clip, memory limits).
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

function pluginName(plugin) {
  return Array.isArray(plugin) ? plugin[0] : plugin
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
    androidPackage: expo.android.package,
    clipAssociatedDomains:
      clip.entitlements['com.apple.developer.associated-domains'],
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
    androidPackage: 'xyz.blueskyweb.app',
    clipAssociatedDomains: [
      'applinks:bsky.app',
      'applinks:staging.bsky.app',
      'appclips:bsky.app',
      'appclips:go.bsky.app',
    ],
  })
  expect(ids.appGroupInfoPlist).toEqual({})
})

it('keeps every upstream extension, capability and plugin by default', () => {
  const {expo} = loadConfig(false)
  const names = expo.plugins.map(pluginName)
  expect(names).toEqual(
    expect.arrayContaining([
      './plugins/withTrendingWidget.js',
      'expo-widgets',
      './plugins/starterPackAppClipExtension/withStarterPackAppClip.js',
      './plugins/shareExtension/withShareExtensions.js',
      './plugins/notificationsExtension/withNotificationsExtension.js',
    ]),
  )
  expect(
    expo.extra.eas.build.experimental.ios.appExtensions.map(e => e.targetName),
  ).toEqual(['Share-with-Bluesky', 'BlueskyNSE', 'BlueskyClip'])
  expect(Object.keys(expo.ios.entitlements).sort()).toEqual([
    'com.apple.developer.declared-age-range',
    'com.apple.developer.kernel.extended-virtual-addressing',
    'com.apple.developer.kernel.increased-memory-limit',
    'com.apple.developer.usernotifications.communication',
    'com.apple.security.application-groups',
  ])
  expect(expo.ios.associatedDomains).toEqual([
    'applinks:bsky.app',
    'applinks:staging.bsky.app',
    'appclips:bsky.app',
    'appclips:go.bsky.app',
  ])
  // push stays on: expo-notifications gets no enableRemoteNotifications option
  const notifications = expo.plugins.find(
    p => pluginName(p) === 'expo-notifications',
  )
  expect(notifications[1]).not.toHaveProperty('enableRemoteNotifications')
})

it('builds no extension and carries no wildcard-incompatible capability under Showcase', () => {
  const {expo, ids} = loadConfig(true)
  const names = expo.plugins.map(pluginName)

  // one bundle id: the app itself, no widget, share, NSE or App Clip
  expect(expo.ios.bundleIdentifier).toBe('com.keepsnappy.showcase')
  expect(expo.android.package).toBe('com.keepsnappy.showcase')
  expect(expo.extra.eas.build.experimental.ios.appExtensions).toEqual([])
  for (const gone of [
    './plugins/withTrendingWidget.js',
    'expo-widgets',
    './plugins/starterPackAppClipExtension/withStarterPackAppClip.js',
    './plugins/shareExtension/withShareExtensions.js',
    './plugins/notificationsExtension/withNotificationsExtension.js',
  ]) {
    expect(names).not.toContain(gone)
  }

  // no app group, push, associated domains, App Clip link or memory limits:
  // a wildcard development profile cannot carry them
  expect(expo.ios.entitlements).toEqual({})
  expect(expo.ios).not.toHaveProperty('associatedDomains')
  const notifications = expo.plugins.find(
    p => pluginName(p) === 'expo-notifications',
  )
  expect(notifications[1].enableRemoteNotifications).toBe(false)

  // no app group at runtime: an empty key makes the Swift code use the app's
  // own standard UserDefaults
  expect(expo.ios.infoPlist.BlueskyAppGroup).toBe('')
  expect(ids.appGroupInfoPlist).toEqual({BlueskyAppGroup: ''})

  // the plugins that stay do not need a capability
  expect(names).toEqual(
    expect.arrayContaining(['expo-notifications', 'expo-font']),
  )
})

it('leaves no upstream iOS id, group or capability in a Showcase config', () => {
  const {expo} = loadConfig(true)
  const text = JSON.stringify(expo)
  expect(text).not.toMatch(/group\.app\.bsky/)
  expect(text).not.toMatch(/xyz\.blueskyweb\.app/)
  expect(text).not.toMatch(/group\.com\.keepsnappy\.showcase/)
  expect(text).not.toMatch(/application-groups/)
  expect(text).not.toMatch(/associated-domains/)
  expect(text).not.toMatch(/aps-environment/)
})
