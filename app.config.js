const { withAndroidManifest } = require('@expo/config-plugins');

module.exports = ({ config }) => {
  if (process.env.SILLAGE_ALLOW_LOCAL_HTTP !== '1') return config;

  return withAndroidManifest(config, (modConfig) => {
    const application = modConfig.modResults.manifest.application?.[0];
    if (!application) {
      throw new Error('Could not find the Android application manifest entry.');
    }
    application.$['android:usesCleartextTraffic'] = 'true';
    return modConfig;
  });
};
