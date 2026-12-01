import {mkdirSync, writeFileSync} from 'node:fs'

import {SevereServiceError} from 'webdriverio'

import {shared} from './wdio.shared.conf.js'
import {resetFixture} from './lib/session.js'

const platform = process.env.SHOWCASE_PLATFORM
const caps = {
  ios: {
    platformName: 'iOS',
    'appium:automationName': 'XCUITest',
    'appium:deviceName': 'iPhone 15 Pro',
    'appium:platformVersion': '17',
    'appium:autoAcceptAlerts': true,
  },
  android: {
    platformName: 'Android',
    'appium:automationName': 'UiAutomator2',
    // SHOWCASE_BS_DEVICE / SHOWCASE_BS_OS pick another Android phone (the Pixel 9 Pro image never
    // exposed the home pager's page to UiAutomator2, 12-01).
    'appium:deviceName': process.env.SHOWCASE_BS_DEVICE ?? 'Google Pixel 9 Pro',
    'appium:platformVersion': process.env.SHOWCASE_BS_OS ?? '15.0',
    'appium:autoGrantPermissions': true,
  },
}

export const config = {
  ...shared,
  user: process.env.BROWSERSTACK_USERNAME,
  key: process.env.BROWSERSTACK_ACCESS_KEY,
  specs: ['./specs/feed-tour.farm.e2e.js'],
  services: [['browserstack', {
    app: process.env.SHOWCASE_BS_APP,
    browserstackLocal: false,
    testObservability: false,
    accessibility: false,
    percy: false,
  }]],
  capabilities: [{
    ...caps[platform],
    'appium:newCommandTimeout': 300,
    'bstack:options': {
      projectName: 'KeepSnappy Showcase',
      buildName: process.env.SHOWCASE_BS_BUILD,
      sessionName: 'feed-tour-wdio',
      idleTimeout: 300,
      // The Pixel came up in landscape once (the tablet layout has no bottom bar).
      deviceOrientation: 'portrait',
      // SHOWCASE_BS_APPIUM pins BrowserStack's Appium (the local runs use 2.19.0).
      ...(process.env.SHOWCASE_BS_APPIUM ? {appiumVersion: process.env.SHOWCASE_BS_APPIUM} : {}),
    },
  }],
  // WDIO_FAIL_DIR: a screenshot and the page source of every failed test (a farm device can't be
  // looked at afterwards).
  async afterTest(test, context, result) {
    shared.afterTest(test, context, result)
    const dir = process.env.WDIO_FAIL_DIR
    if (result.passed || !dir) return
    mkdirSync(dir, {recursive: true})
    const name = dir + '/' + test.title.replace(/[^A-Za-z0-9.-]+/g, '_')
    await browser.saveScreenshot(name + '.png').catch(() => {})
    writeFileSync(name + '.xml', await browser.getPageSource().catch(error => String(error)))
  },
  async onPrepare() {
    // The launcher only logs a failed onPrepare and goes on to open a session,
    // unless the error is a SevereServiceError.
    try {
      for (const key of [
        'SHOWCASE_PLATFORM',
        'BROWSERSTACK_USERNAME',
        'BROWSERSTACK_ACCESS_KEY',
        'SHOWCASE_BS_APP',
        'SHOWCASE_BS_BUILD',
        'KEEPSNAPPY_TOKENS_JS',
      ]) {
        if (!process.env[key]) throw new Error('Set ' + key)
      }
      if (platform !== 'ios' && platform !== 'android') {
        throw new Error('Set SHOWCASE_PLATFORM to ios or android')
      }
      // SHOWCASE_RESET=0: read-only journey proofs on a shared fixture skip the reset.
      if (process.env.SHOWCASE_RESET !== '0') await resetFixture()
    } catch (error) {
      throw new SevereServiceError(error.message)
    }
  },
}
