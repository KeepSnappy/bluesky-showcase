const {withEntitlementsPlist} = require('expo/config-plugins')

const {APP_GROUP} = require('../iosIdentifiers')

const withAppEntitlements = config => {
  return withEntitlementsPlist(config, async config => {
    config.modResults['com.apple.security.application-groups'] = [APP_GROUP]
    return config
  })
}

module.exports = {withAppEntitlements}
