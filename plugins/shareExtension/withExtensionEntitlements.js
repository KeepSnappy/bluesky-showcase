const {withInfoPlist} = require('expo/config-plugins')
const plist = require('@expo/plist')
const path = require('path')
const fs = require('fs')

const {APP_GROUP} = require('../iosIdentifiers')

const withExtensionEntitlements = (config, {extensionName}) => {
  return withInfoPlist(config, config => {
    const extensionEntitlementsPath = path.join(
      config.modRequest.platformProjectRoot,
      extensionName,
      `${extensionName}.entitlements`,
    )

    const shareExtensionEntitlements = {
      'com.apple.security.application-groups': [APP_GROUP],
    }

    fs.mkdirSync(path.dirname(extensionEntitlementsPath), {
      recursive: true,
    })
    fs.writeFileSync(
      extensionEntitlementsPath,
      plist.default.build(shareExtensionEntitlements),
    )

    return config
  })
}

module.exports = {withExtensionEntitlements}
