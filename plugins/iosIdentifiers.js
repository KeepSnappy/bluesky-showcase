/**
 * Every iOS bundle id, app group and keychain group, plus the Android package,
 * in one place.
 *
 * Upstream Bluesky ids are the default. The Showcase build
 * (`EXPO_PUBLIC_SHOWCASE=1`) is signed with a different Apple team, so it must
 * not use `xyz.blueskyweb.app*` or `group.app.bsky`; it moves all of them to
 * the `com.keepsnappy.showcase` namespace. The Android package moves with the
 * iOS id so the Appium driver can use one app id on both platforms. Non-Showcase
 * builds get exactly the upstream values.
 *
 * Showcase also builds no extension (widget, share, notification service, App
 * Clip) and carries no app group, push or associated-domains entitlement, so
 * it can be signed with a wildcard development profile. The extension ids and
 * `APP_GROUP` below are then unused under Showcase; app.config.js drops every
 * place that would use them.
 *
 * Extension bundle ids are derived from the main one by the plugins
 * (`<bundleIdentifier>.<extensionName>`); they are listed here only for the
 * `eas.build.experimental.ios.appExtensions` block in app.config.js.
 *
 * The app group is also read at runtime by Swift code in the app and its
 * extensions, through the `BlueskyAppGroup` Info.plist key (see
 * `appGroupInfoPlist` below); without the key the code falls back to the
 * upstream group, so non-Showcase builds do not change.
 */
const IS_SHOWCASE = process.env.EXPO_PUBLIC_SHOWCASE === '1'

const BUNDLE_ID = IS_SHOWCASE ? 'com.keepsnappy.showcase' : 'xyz.blueskyweb.app'
const APP_GROUP = IS_SHOWCASE
  ? 'group.com.keepsnappy.showcase'
  : 'group.app.bsky'

/** Info.plist key the Swift code reads the app group from. Showcase only. */
const APP_GROUP_INFO_PLIST_KEY = 'BlueskyAppGroup'

/**
 * Info.plist entries that tell the native code which app group to use.
 * Empty for non-Showcase so their generated plists stay identical (the Swift
 * code then uses the upstream group).
 *
 * Showcase is signed with a wildcard development profile, which cannot carry
 * an app group, and it builds no extension to share with. An empty value tells
 * the Swift code to use the app's own standard UserDefaults instead of an
 * app-group suite.
 */
const appGroupInfoPlist = IS_SHOWCASE ? {[APP_GROUP_INFO_PLIST_KEY]: ''} : {}

module.exports = {
  IS_SHOWCASE,
  APP_GROUP,
  APP_GROUP_INFO_PLIST_KEY,
  appGroupInfoPlist,
  BUNDLE_ID,
  /** Same string as the iOS bundle id on purpose (one app id per flavour). */
  ANDROID_PACKAGE: BUNDLE_ID,
  WIDGET_BUNDLE_ID: `${BUNDLE_ID}.BlueskyWidgets`,
  SHARE_EXTENSION_BUNDLE_ID: `${BUNDLE_ID}.Share-with-Bluesky`,
  NOTIFICATION_EXTENSION_BUNDLE_ID: `${BUNDLE_ID}.BlueskyNSE`,
  APP_CLIP_BUNDLE_ID: `${BUNDLE_ID}.AppClip`,
  /** The App Clip's `parent-application-identifiers` entry. */
  PARENT_APPLICATION_IDENTIFIER: `$(AppIdentifierPrefix)${BUNDLE_ID}`,
}
