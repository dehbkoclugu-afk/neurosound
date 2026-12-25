const { withAppBuildGradle } = require('expo/config-plugins');
/* global __dirname */
const fs = require('node:fs');
const path = require('node:path');

module.exports = config => withAppBuildGradle(config, result => {
  const mod = result.modResults;
  if (mod.language !== 'groovy') throw new Error('Expected the Expo Groovy Android template');
  if (!mod.contents.includes('class SetupResultVisitor')) {
    mod.contents += '\n' + fs.readFileSync(path.join(__dirname, 'playDiagnostics.gradle'), 'utf8');
  }
  return result;
});
