import {SevereServiceError} from 'webdriverio'

import {shared} from './wdio.shared.conf.js'

const udid = process.env.SIMULATOR_UDID
const spec = process.env.WDIO_SPEC ?? './specs/feed-tour.e2e.js'

export const config = {
  ...shared,
  hostname: '127.0.0.1',
  port: Number(process.env.APPIUM_PORT ?? 4767),
  path: '/',
  specs: [spec],
  capabilities: [{
    platformName: 'iOS',
    'appium:automationName': 'XCUITest',
    'appium:udid': udid,
    'appium:bundleId': 'com.keepsnappy.showcase',
    'appium:autoLaunch': false,
    'appium:noReset': true,
    'appium:shouldTerminateApp': false,
    'appium:newCommandTimeout': 120,
    'appium:connectHardwareKeyboard': false,
  }],
  onPrepare() {
    // Only a SevereServiceError stops the launcher before a session starts.
    if (!udid) throw new SevereServiceError('Set SIMULATOR_UDID')
  },
}
