const { withAndroidManifest } = require('@expo/config-plugins');

module.exports = ({ config }) => {
  const apiBaseUrl = process.env.EXPO_PUBLIC_API_URL || process.env.VIA_API_URL || '';
  const apiToken = process.env.EXPO_PUBLIC_API_TOKEN || process.env.VIA_API_TOKEN || '';

  const configured = {
    ...config,
    extra: {
      ...config.extra,
      apiBaseUrl,
      apiToken,
    },
  };

  if (process.env.SILLAGE_ALLOW_LOCAL_HTTP !== '1') return configured;

  return withAndroidManifest(configured, (modConfig) => {
    const application = modConfig.modResults.manifest.application?.[0];
    if (!application) {
      throw new Error('Could not find the Android application manifest entry.');
    }
    // HTTP is enabled only for explicitly opted-in local/preview builds.
    application.$['android:usesCleartextTraffic'] = 'true';
    return modConfig;
  });
};
