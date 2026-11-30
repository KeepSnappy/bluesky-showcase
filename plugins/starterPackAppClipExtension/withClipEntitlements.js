const {withInfoPlist} = require('expo/config-plugins')
const plist = require('@expo/plist')
const path = require('path')
const fs = require('fs')

const {APP_GROUP} = require('../iosIdentifiers')

const withClipEntitlements = (config, {targetName}) => {
  return withInfoPlist(config, config => {
    const entitlementsPath = path.join(
      config.modRequest.platformProjectRoot,
      targetName,
      `${targetName}.entitlements`,
    )

    const appClipEntitlements = {
      'com.apple.security.application-groups': [APP_GROUP],
      'com.apple.developer.parent-application-identifiers': [
        `$(AppIdentifierPrefix)${config.ios.bundleIdentifier}`,
      ],
      // Omitted when there are none (Showcase), so the Clip does not claim
      // domains the signing team cannot provision.
      ...(config.ios.associatedDomains?.length
        ? {
            'com.apple.developer.associated-domains':
              config.ios.associatedDomains,
          }
        : {}),
    }

    fs.mkdirSync(path.dirname(entitlementsPath), {
      recursive: true,
    })
    fs.writeFileSync(entitlementsPath, plist.default.build(appClipEntitlements))

    return config
  })
}

module.exports = {withClipEntitlements}
