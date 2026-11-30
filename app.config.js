// @ts-check
const pkg = require('./package.json')
const ids = require('./plugins/iosIdentifiers')

/**
 * @param {import('@expo/config-types').ExpoConfig} _config
 * @returns {{ expo: import('@expo/config-types').ExpoConfig }}
 */
module.exports = function (_config) {
  /**
   * App version number. Should be incremented as part of a release cycle.
   */
  const VERSION = pkg.version

  /**
   * Uses built-in Expo env vars
   *
   * @see https://docs.expo.dev/build-reference/variables/#built-in-environment-variables
   */
  const PLATFORM = process.env.EAS_BUILD_PLATFORM ?? 'web'

  const IS_TESTFLIGHT = process.env.EXPO_PUBLIC_ENV === 'testflight'
  const IS_PRODUCTION = process.env.EXPO_PUBLIC_ENV === 'production'
  const IS_E2E = process.env.EXPO_PUBLIC_ENV === 'e2e'
  const IS_SHOWCASE = process.env.EXPO_PUBLIC_SHOWCASE === '1'
  const IS_DEV = !IS_TESTFLIGHT && !IS_PRODUCTION
  let showcaseUsesHttp = false
  if (IS_SHOWCASE) {
    for (const name of [
      'EXPO_PUBLIC_SHOWCASE_PDS',
      'EXPO_PUBLIC_SHOWCASE_APPVIEW',
    ]) {
      const value = process.env[name]
      if (!value || !/^https?:\/\//.test(value)) {
        throw new Error(`${name} must be an HTTP(S) URL for a Showcase build`)
      }
      showcaseUsesHttp ||= new URL(value).protocol === 'http:'
    }
    if (!process.env.EXPO_PUBLIC_BLUESKY_PROXY_DID?.startsWith('did:')) {
      throw new Error(
        'Set EXPO_PUBLIC_BLUESKY_PROXY_DID to the fixture AppView DID',
      )
    }
  }

  const ASSOCIATED_DOMAINS = [
    'applinks:bsky.app',
    'applinks:staging.bsky.app',
    'appclips:bsky.app',
    'appclips:go.bsky.app', // Allows App Clip to work when scanning QR codes
    // When testing local services, enter an ngrok (et al) domain here. It must use a standard HTTP/HTTPS port.
    ...(IS_DEV || IS_TESTFLIGHT ? [] : []),
  ]

  /*
   * EXPO_PUBLIC_ENV is also an EAS environment secret, which wins over a build
   * profile's env, so profiles opt out of OTA updates with their own flag. A
   * dev client with updates on rejects unsigned manifests from a local Metro.
   */
  const UPDATES_ENABLED =
    (IS_TESTFLIGHT || IS_PRODUCTION) &&
    !process.env.DISABLE_UPDATES &&
    !IS_SHOWCASE

  const USE_SENTRY = !IS_SHOWCASE && Boolean(process.env.SENTRY_AUTH_TOKEN)

  /**
   * Showcase iOS builds are signed with a wildcard development profile, which
   * cannot carry app groups, push, associated domains, App Clips or extension
   * bundle ids. So Showcase builds no extension at all: no widget, share
   * extension, notification service extension or App Clip.
   *
   * @template T
   * @param {T[]} plugins
   * @returns {T[]}
   */
  const omitShowcaseExtensions = plugins =>
    IS_SHOWCASE
      ? plugins.filter(
          plugin =>
            ![
              './plugins/withTrendingWidget.js',
              'expo-widgets',
              './plugins/starterPackAppClipExtension/withStarterPackAppClip.js',
              './plugins/shareExtension/withShareExtensions.js',
              './plugins/notificationsExtension/withNotificationsExtension.js',
            ].includes(Array.isArray(plugin) ? plugin[0] : String(plugin)),
        )
      : plugins

  const IOS_ICON_FILE =
    PLATFORM === 'web' // web build doesn't like .icon files
      ? './assets/app-icons/ios_icon_default_next.png'
      : IS_TESTFLIGHT
        ? './assets/app-icons/ios_icon_testflight.icon'
        : './assets/app-icons/ios_icon_default.icon'

  return {
    expo: {
      version: VERSION,
      name: IS_SHOWCASE ? 'Showcase (social-app fork)' : 'Bluesky',
      slug: 'bluesky',
      scheme: 'bluesky',
      owner: 'blueskysocial',
      runtimeVersion: {
        policy: 'appVersion',
      },
      icon: './assets/app-icons/ios_icon_default_next.png',
      userInterfaceStyle: 'automatic',
      primaryColor: '#006AFF',
      ios: {
        supportsTablet: true,
        bundleIdentifier: ids.BUNDLE_ID,
        appleTeamId: process.env.EXPO_APPLE_TEAM_ID,
        config: {
          usesNonExemptEncryption: false,
        },
        icon: IOS_ICON_FILE,
        infoPlist: {
          ...(showcaseUsesHttp
            ? {NSAppTransportSecurity: {NSAllowsArbitraryLoads: true}}
            : {}),
          // Showcase only: the app group the native code reads at runtime.
          ...ids.appGroupInfoPlist,
          UISupportedInterfaceOrientations: ['UIInterfaceOrientationPortrait'],
          'UISupportedInterfaceOrientations~ipad': [
            'UIInterfaceOrientationPortrait',
            'UIInterfaceOrientationPortraitUpsideDown',
            'UIInterfaceOrientationLandscapeLeft',
            'UIInterfaceOrientationLandscapeRight',
          ],
          CADisableMinimumFrameDurationOnPhone: true,
          UIBackgroundModes: ['remote-notification'],
          NSUserActivityTypes: ['INSendMessageIntent'],
          NSCameraUsageDescription:
            'Used for profile pictures, posts, and other kinds of content.',
          NSPhotoLibraryAddUsageDescription:
            'Used to save images to your library.',
          NSPhotoLibraryUsageDescription:
            'Used for profile pictures, posts, and other kinds of content',
          CFBundleSpokenName: 'Blue Sky',
          CFBundleLocalizations: [
            'en',
            'an',
            'ast',
            'ca',
            'cs',
            'cy',
            'da',
            'de',
            'el',
            'eo',
            'es',
            'eu',
            'fi',
            'fr',
            'fy',
            'ga',
            'gd',
            'gl',
            'hi',
            'hu',
            'ia',
            'id',
            'it',
            'ja',
            'km',
            'ko',
            'ne',
            'nl',
            'pl',
            'pt-BR',
            'pt-PT',
            'ro',
            'ru',
            'sv',
            'th',
            'tr',
            'uk',
            'vi',
            'yue',
            'zh-Hans',
            'zh-Hant',
          ],
        },
        // Showcase: a wildcard development profile carries none of these
        // capabilities, and even an empty associatedDomains writes the key.
        ...(IS_SHOWCASE ? {} : {associatedDomains: ASSOCIATED_DOMAINS}),
        entitlements: IS_SHOWCASE
          ? {}
          : {
              'com.apple.developer.kernel.increased-memory-limit': true,
              'com.apple.developer.kernel.extended-virtual-addressing': true,
              'com.apple.security.application-groups': [ids.APP_GROUP],
              'com.apple.developer.usernotifications.communication': true,
              // 'com.apple.developer.device-information.user-assigned-device-name': true,
              'com.apple.developer.declared-age-range': true,
            },
        privacyManifests: {
          NSPrivacyCollectedDataTypes: [
            {
              NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypeCrashData',
              NSPrivacyCollectedDataTypeLinked: false,
              NSPrivacyCollectedDataTypeTracking: false,
              NSPrivacyCollectedDataTypePurposes: [
                'NSPrivacyCollectedDataTypePurposeAppFunctionality',
              ],
            },
            {
              NSPrivacyCollectedDataType:
                'NSPrivacyCollectedDataTypePerformanceData',
              NSPrivacyCollectedDataTypeLinked: false,
              NSPrivacyCollectedDataTypeTracking: false,
              NSPrivacyCollectedDataTypePurposes: [
                'NSPrivacyCollectedDataTypePurposeAppFunctionality',
              ],
            },
            {
              NSPrivacyCollectedDataType:
                'NSPrivacyCollectedDataTypeOtherDiagnosticData',
              NSPrivacyCollectedDataTypeLinked: false,
              NSPrivacyCollectedDataTypeTracking: false,
              NSPrivacyCollectedDataTypePurposes: [
                'NSPrivacyCollectedDataTypePurposeAppFunctionality',
              ],
            },
          ],
          NSPrivacyAccessedAPITypes: [
            {
              NSPrivacyAccessedAPIType:
                'NSPrivacyAccessedAPICategoryFileTimestamp',
              NSPrivacyAccessedAPITypeReasons: ['C617.1', '3B52.1', '0A2A.1'],
            },
            {
              NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryDiskSpace',
              NSPrivacyAccessedAPITypeReasons: ['E174.1', '85F4.1'],
            },
            {
              NSPrivacyAccessedAPIType:
                'NSPrivacyAccessedAPICategorySystemBootTime',
              NSPrivacyAccessedAPITypeReasons: ['35F9.1'],
            },
            {
              NSPrivacyAccessedAPIType:
                'NSPrivacyAccessedAPICategoryUserDefaults',
              NSPrivacyAccessedAPITypeReasons: ['CA92.1', '1C8F.1'],
            },
          ],
        },
      },
      android: {
        icon: './assets/app-icons/android_icon_default_next.png',
        adaptiveIcon: {
          foregroundImage: './assets/icon-android-foreground.png',
          monochromeImage: './assets/icon-android-monochrome.png',
          backgroundColor: '#006AFF',
        },
        // Showcase: no Firebase (push is off), so no google-services.json for its package.
        ...(IS_SHOWCASE ? {} : {googleServicesFile: './google-services.json'}),
        package: ids.ANDROID_PACKAGE,
        blockedPermissions: ['android.permission.ACCESS_FINE_LOCATION'],
        intentFilters: IS_SHOWCASE
          ? []
          : [
              {
                action: 'VIEW',
                autoVerify: true,
                data: [
                  {
                    scheme: 'https',
                    host: 'bsky.app',
                  },
                  ...(IS_DEV
                    ? [
                        {
                          scheme: 'http',
                          host: 'localhost:19006',
                        },
                      ]
                    : []),
                ],
                category: ['BROWSABLE', 'DEFAULT'],
              },
            ],
      },
      web: {
        bundler: 'metro',
        favicon: './assets/favicon.png',
      },
      updates: {
        url: 'https://updates.bsky.app/manifest',
        enabled: UPDATES_ENABLED,
        fallbackToCacheTimeout: 30000,
        codeSigningCertificate: UPDATES_ENABLED
          ? './code-signing/certificate.pem'
          : undefined,
        codeSigningMetadata: UPDATES_ENABLED
          ? {
              keyid: 'main',
              alg: 'rsa-v1_5-sha256',
            }
          : undefined,
        checkAutomatically: 'NEVER',
      },
      plugins: omitShowcaseExtensions([
        [
          '@keepsnappy/react-native',
          {
            measureFromLaunch: true,
            renderTimes: true,
            waitForActivation: IS_SHOWCASE,
          },
        ],
        [
          'expo-dev-client',
          {
            toolsButton: false,
            ...(IS_E2E || IS_SHOWCASE
              ? {
                  launchMode: 'most-recent',
                  skipOnboarding: true,
                  showMenuAtLaunch: false,
                  ios: {
                    defaultLaunchURL: 'http://localhost:8081',
                  },
                  android: {
                    defaultLaunchURL: 'http://10.0.2.2:8081',
                  },
                }
              : {}),
          },
        ],
        'expo-asset',
        'expo-sharing',
        'expo-video',
        [
          'expo-camera',
          {
            microphonePermission: false,
            recordAudioAndroid: false,
          },
        ],
        [
          'expo-image-picker',
          {
            microphonePermission: false,
          },
        ],
        [
          'expo-localization',
          {
            /*
             * React Native 0.88 fixed Android RTL detection, which until then
             * always reported LTR. Opt out so Android keeps rendering LTR like
             * iOS, until RTL layouts get a proper QA pass.
             */
            supportsRTL: false,
          },
        ],
        'expo-web-browser',
        'expo-background-task',
        // edits expo-widgets' output, and mods run in reverse order
        './plugins/withTrendingWidget.js',
        [
          'expo-widgets',
          {
            bundleIdentifier: ids.WIDGET_BUNDLE_ID,
            groupIdentifier: ids.APP_GROUP,
            enableAndroid: true,
            widgets: [
              {
                name: 'TrendingTopicsWidget',
                displayName: 'Trending Topics',
                description: 'See what people are talking about on Bluesky.',
                ios: {
                  contentMarginsDisabled: true,
                  supportedFamilies: [
                    'systemSmall',
                    'systemMedium',
                    'systemLarge',
                  ],
                  // lets the widget render before the app is first opened
                  initialLayout:
                    'src/features/trendingWidget/TrendingTopicsWidget.ios.tsx',
                },
                android: {
                  // 4x3 cells, or 250x180dp on Android 11 and lower
                  minWidth: 250,
                  minHeight: 180,
                  targetCellWidth: 4,
                  targetCellHeight: 3,
                  // lets the widget render before the app is first opened
                  initialLayout:
                    'src/features/trendingWidget/TrendingTopicsWidget.android.tsx',
                },
              },
            ],
          },
        ],
        [
          'react-native-nano-icons',
          {
            /*
             * One font per codegen directory under `assets/icons/`, see
             * `scripts/icons/README.md`.
             */
            iconSets: ['ui', 'brands', 'community'].map(lane => ({
              inputDir: `./assets/icons/${lane}`,
              outputDir: './assets/nano-icons/nanoicons',
              fontFamily: `icons-${lane}`,
            })),
          },
        ],
        [
          'react-native-edge-to-edge',
          {android: {enforceNavigationBarContrast: false}},
        ],
        /*
         * Expo runs Gradle mods in reverse registration order. Keep Bitdrift
         * before Sentry so its plugins block is prepended after Sentry's apply
         * statement and remains at the top, as required by Gradle.
         */
        ...(!IS_SHOWCASE
          ? [
              /** @type {[string, any]} */ ([
                '@bitdrift/react-native',
                {networkInstrumentation: true},
              ]),
            ]
          : []),
        ...(USE_SENTRY
          ? [
              /** @type {[string, any]} */ ([
                '@sentry/react-native/expo',
                {
                  organization: 'blueskyweb',
                  project: 'app',
                  url: 'https://sentry.io',
                  experimental_android: {
                    enableAndroidGradlePlugin: true,
                  },
                },
              ]),
            ]
          : []),
        [
          'expo-build-properties',
          {
            ios: {
              deploymentTarget: '16.4',
              buildReactNativeFromSource: true,
              ccacheEnabled: IS_DEV,
              cxxLanguageStandard: 'c++23',
              extraPods: [
                {
                  name: 'MCEmojiPicker',
                  git: 'https://github.com/bluesky-social/MCEmojiPicker.git',
                  branch: 'main',
                },
              ],
            },
            android: {
              ...(showcaseUsesHttp ? {usesCleartextTraffic: true} : {}),
              compileSdkVersion: 37,
              targetSdkVersion: 36,
              buildToolsVersion: '37.0.0',
              buildReactNativeFromSource: true,
              enableMinifyInReleaseBuilds: true,
            },
          },
        ],
        [
          'expo-notifications',
          {
            icon: './assets/icon-android-notification.png',
            color: '#1185fe',
            sounds: PLATFORM === 'ios' ? ['assets/dm.aiff'] : ['assets/dm.mp3'],
            // Showcase: no push, so no aps-environment entitlement.
            ...(IS_SHOWCASE ? {enableRemoteNotifications: false} : {}),
          },
        ],
        './plugins/starterPackAppClipExtension/withStarterPackAppClip.js',
        './plugins/withGradleJVMHeapSizeIncrease.js',
        './plugins/withAndroidManifestLargeHeapPlugin.js',
        './plugins/withAndroidManifestFCMIconPlugin.js',
        './plugins/withAndroidManifestIntentQueriesPlugin.js',
        './plugins/withAndroidManifestOptionalCameraPlugin.js',
        './plugins/withAndroidStylesAccentColorPlugin.js',
        './plugins/withAndroidNoJitpackPlugin.js',
        './plugins/withAndroidPreparedTextLayoutPlugin.js',
        './plugins/withAndroidComposeVersion.js',
        './plugins/withIOSWindowingControlStyle.js',
        './plugins/shareExtension/withShareExtensions.js',
        './plugins/notificationsExtension/withNotificationsExtension.js',
        [
          'expo-font',
          {
            ios: {
              /*
               * Uncompressed TTF rather than WOFF2: iOS decompresses WOFF2
               * fonts on every launch, which took ~200 ms of the startup
               * critical path. These are the same Inter 4.001 fonts as the
               * WOFF2 files used on web.
               */
              fonts: [
                './assets/fonts/inter/InterVariable.ttf',
                './assets/fonts/inter/InterVariable-Italic.ttf',
              ],
            },
            android: {
              fonts: [
                './assets/fonts/inter/InterVariable.woff2',
                './assets/fonts/inter/InterVariable-Italic.woff2',
                './assets/fonts/inter/Inter-Regular.otf',
                './assets/fonts/inter/Inter-Italic.otf',
                './assets/fonts/inter/Inter-Medium.otf',
                './assets/fonts/inter/Inter-MediumItalic.otf',
                './assets/fonts/inter/Inter-SemiBold.otf',
                './assets/fonts/inter/Inter-SemiBoldItalic.otf',
                './assets/fonts/inter/Inter-Bold.otf',
                './assets/fonts/inter/Inter-BoldItalic.otf',
              ],
            },
          },
        ],
        [
          'expo-splash-screen',
          {
            ios: {
              enableFullScreenImage_legacy: true, // iOS only
              backgroundColor: '#006AFF', // primary_500
              image: './assets/splash/splash.png',
              resizeMode: 'cover',
              dark: {
                enableFullScreenImage_legacy: true, // iOS only
                backgroundColor: '#002861', // primary_900
                image: './assets/splash/splash-dark.png',
                resizeMode: 'cover',
              },
            },
            android: {
              backgroundColor: '#006AFF', // primary_500
              image: './assets/splash/android-splash-logo-white.png',
              imageWidth: 102, // even division of 306px
              dark: {
                backgroundColor: '#002861', // primary_900
                image: './assets/splash/android-splash-logo-white.png',
                imageWidth: 102,
              },
            },
          },
        ],
        [
          '@bsky.app/expo-dynamic-app-icon',
          {
            /**
             * Default set
             */
            default_light: {
              ios: './assets/app-icons/ios_icon_legacy_light.png',
              android: './assets/app-icons/android_icon_legacy_light.png',
              prerendered: true,
            },
            default_dark: {
              ios: './assets/app-icons/ios_icon_legacy_dark.png',
              android: './assets/app-icons/android_icon_legacy_dark.png',
              prerendered: true,
            },

            /**
             * Bluesky+ core set
             */
            core_aurora: {
              ios: './assets/app-icons/ios_icon_core_aurora.png',
              android: './assets/app-icons/android_icon_core_aurora.png',
              prerendered: true,
            },
            core_bonfire: {
              ios: './assets/app-icons/ios_icon_core_bonfire.png',
              android: './assets/app-icons/android_icon_core_bonfire.png',
              prerendered: true,
            },
            core_sunrise: {
              ios: './assets/app-icons/ios_icon_core_sunrise.png',
              android: './assets/app-icons/android_icon_core_sunrise.png',
              prerendered: true,
            },
            core_sunset: {
              ios: './assets/app-icons/ios_icon_core_sunset.png',
              android: './assets/app-icons/android_icon_core_sunset.png',
              prerendered: true,
            },
            core_midnight: {
              ios: './assets/app-icons/ios_icon_core_midnight.png',
              android: './assets/app-icons/android_icon_core_midnight.png',
              prerendered: true,
            },
            core_flat_blue: {
              ios: './assets/app-icons/ios_icon_core_flat_blue.png',
              android: './assets/app-icons/android_icon_core_flat_blue.png',
              prerendered: true,
            },
            core_flat_white: {
              ios: './assets/app-icons/ios_icon_core_flat_white.png',
              android: './assets/app-icons/android_icon_core_flat_white.png',
              prerendered: true,
            },
            core_flat_black: {
              ios: './assets/app-icons/ios_icon_core_flat_black.png',
              android: './assets/app-icons/android_icon_core_flat_black.png',
              prerendered: true,
            },
            core_classic: {
              ios: './assets/app-icons/ios_icon_core_classic.png',
              android: './assets/app-icons/android_icon_core_classic.png',
              prerendered: true,
            },
          },
        ],
        ['expo-screen-orientation'],
        [
          'expo-location',
          {
            locationWhenInUsePermission:
              'Bluesky uses your approximate location via GPS to determine the content and features available in your region.',
            locationAlwaysAndWhenInUsePermission: false,
            locationAlwaysPermission: false,
            motionUsagePermission: false,
            locationFullAccuracyPermission: false,
            isIosReducedAccuracyByDefault: true,
          },
        ],
        [
          'expo-contacts',
          {
            contactsPermission:
              'I agree to allow Bluesky to use my contacts for friend discovery until I opt out.',
          },
        ],
      ]),
      extra: {
        eas: {
          build: {
            experimental: {
              ios: {
                appExtensions: [
                  {
                    targetName: 'Share-with-Bluesky',
                    bundleIdentifier: ids.SHARE_EXTENSION_BUNDLE_ID,
                    entitlements: {
                      'com.apple.security.application-groups': [ids.APP_GROUP],
                    },
                  },
                  {
                    targetName: 'BlueskyNSE',
                    bundleIdentifier: ids.NOTIFICATION_EXTENSION_BUNDLE_ID,
                    entitlements: {
                      'com.apple.security.application-groups': [ids.APP_GROUP],
                    },
                  },
                  {
                    targetName: 'BlueskyClip',
                    bundleIdentifier: ids.APP_CLIP_BUNDLE_ID,
                    parentBundleIdentifier: ids.BUNDLE_ID,
                    entitlements: {
                      'com.apple.security.application-groups': [ids.APP_GROUP],
                      'com.apple.developer.parent-application-identifiers': [
                        ids.PARENT_APPLICATION_IDENTIFIER,
                      ],
                      // Showcase does not own these domains, and its signing
                      // team cannot provision them.
                      ...(IS_SHOWCASE
                        ? {}
                        : {
                            'com.apple.developer.associated-domains':
                              ASSOCIATED_DOMAINS,
                          }),
                    },
                  },
                ].filter(() => !IS_SHOWCASE),
              },
            },
          },
          projectId: '55bd077a-d905-4184-9c7f-94789ba0f302',
        },
      },
      experiments: {
        baseUrl: '/static',
        buildCacheProvider: 'eas',
      },
    },
  }
}
