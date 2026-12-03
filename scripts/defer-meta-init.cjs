const fs = require('node:fs');
const path = require.resolve('react-native-fbsdk-next/expo-module.config.json');
const config = JSON.parse(fs.readFileSync(path, 'utf8'));
// The Expo adapter eagerly initializes Facebook on launch. This app initializes
// the React Native bridge explicitly after checking consent on each launch.
config.ios.appDelegateSubscribers = config.ios.appDelegateSubscribers.filter(
  name => name !== 'FacebookAppDelegate'
);
fs.writeFileSync(path, JSON.stringify(config, null, 2) + '\n');
