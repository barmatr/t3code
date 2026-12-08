const { withEntitlementsPlist } = require("expo/config-plugins");

module.exports = function withoutIosPersonalTeamCapabilities(config, { keepPush = false } = {}) {
  return withEntitlementsPlist(config, (modConfig) => {
    if (!keepPush) delete modConfig.modResults["aps-environment"];
    delete modConfig.modResults["com.apple.developer.applesignin"];
    delete modConfig.modResults["com.apple.security.application-groups"];
    delete modConfig.modResults["com.apple.developer.associated-domains"];
    return modConfig;
  });
};
