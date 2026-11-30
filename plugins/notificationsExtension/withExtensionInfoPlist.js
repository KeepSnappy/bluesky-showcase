const {withInfoPlist} = require('expo/config-plugins')
const plist = require('@expo/plist')
const path = require('path')
const fs = require('fs')

const {appGroupInfoPlist} = require('../iosIdentifiers')

const withExtensionInfoPlist = (config, {extensionName}) => {
  return withInfoPlist(config, config => {
    const plistPath = path.join(
      config.modRequest.projectRoot,
      'modules',
      extensionName,
      'Info.plist',
    )
    const targetPath = path.join(
      config.modRequest.platformProjectRoot,
      extensionName,
      'Info.plist',
    )

    const extPlist = plist.default.parse(fs.readFileSync(plistPath).toString())

    extPlist.MainAppScheme = config.scheme
    extPlist.CFBundleName = '$(PRODUCT_NAME)'
    extPlist.CFBundleDisplayName = 'Bluesky Notifications'
    extPlist.CFBundleIdentifier = '$(PRODUCT_BUNDLE_IDENTIFIER)'
    extPlist.CFBundleVersion = '$(CURRENT_PROJECT_VERSION)'
    extPlist.CFBundleExecutable = '$(EXECUTABLE_NAME)'
    extPlist.CFBundlePackageType = '$(PRODUCT_BUNDLE_PACKAGE_TYPE)'
    extPlist.CFBundleShortVersionString = '$(MARKETING_VERSION)'
    // Showcase only: tells NotificationService.swift which app group to use.
    Object.assign(extPlist, appGroupInfoPlist)

    fs.mkdirSync(path.dirname(targetPath), {recursive: true})
    fs.writeFileSync(targetPath, plist.default.build(extPlist))

    return config
  })
}

module.exports = {withExtensionInfoPlist}
