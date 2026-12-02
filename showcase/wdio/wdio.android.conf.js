import {SevereServiceError} from 'webdriverio'

import {shared} from './wdio.shared.conf.js'

const serial = process.env.ANDROID_SERIAL
const spec = process.env.WDIO_SPEC ?? './specs/feed-tour.e2e.js'

export const config = {
  ...shared,
  hostname: '127.0.0.1',
  port: Number(process.env.APPIUM_PORT ?? 4767),
  path: '/',
  specs: [spec],
  capabilities: [{
    platformName: 'Android',
    'appium:automationName': 'UiAutomator2',
    'appium:udid': serial,
    'appium:appPackage': 'com.keepsnappy.showcase',
    'appium:appActivity': '.MainActivity',
    'appium:autoLaunch': false,
    'appium:noReset': true,
    'appium:shouldTerminateApp': false,
    'appium:newCommandTimeout': 120,
  }],
  onPrepare() {
    // Only a SevereServiceError stops the launcher before a session starts.
    if (!serial) throw new SevereServiceError('Set ANDROID_SERIAL')
  },
}
