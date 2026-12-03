const { AndroidConfig, withAppBuildGradle } = require('expo/config-plugins');

const withReleaseMinification = AndroidConfig.BuildProperties.createBuildGradlePropsConfigPlugin([
  {
    propName: 'android.enableMinifyInReleaseBuilds',
    propValueGetter: () => 'true',
  },
]);

module.exports = function withAndroidReleaseMinification(config) {
  return withAppBuildGradle(withReleaseMinification(config), (config) => {
    // Expo SDK 54's legacy preset disables R8 optimization passes.
    config.modResults.contents = config.modResults.contents.replace(
      /getDefaultProguardFile\((['"])proguard-android\.txt\1\)/,
      'getDefaultProguardFile("proguard-android-optimize.txt")',
    );
    return config;
  });
};
