// Preserve the numeric Android setup result across the Expo promise boundary.
// Fail the build on incompatible SDK updates instead of silently losing data.
/* global __dirname */
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..', 'node_modules', 'expo-iap');
if (require(path.join(root, 'package.json')).version !== '3.4.13' ||
    require(path.join(root, 'openiap-versions.json')).google !== '1.3.28') {
  throw Error('Review billing setup callback and expo-iap bridge before upgrading');
}
const file = path.join(root,'android/src/main/java/expo/modules/iap/ExpoIapModule.kt');
let text = fs.readFileSync(file,'utf8');
function insert(before, after) {
  if (text.includes(after)) return;
  if (text.split(before).length !== 2) throw Error('Unexpected Expo billing source: '+before);
  text = text.replace(before, () => after);
}
insert('const val TAG = "ExpoIapModule"',`const val TAG = "ExpoIapModule"
        private val setupResult = java.util.concurrent.atomic.AtomicReference<Int?>(null)
        @JvmStatic fun recordPlaySetupCode(code: Int) { setupResult.set(code) }
        private fun setupFailure(): String {
            val code = setupResult.getAndSet(null)
            return if (code == null || code == 0) "PLAY_SETUP_UNKNOWN" else "PLAY_SETUP_CODE=$code"
        }`);
insert('val ok = openIap.initConnection.invoke(parsedConfig)',`setupResult.set(null)
                            val ok = openIap.initConnection.invoke(parsedConfig)`);
insert('promise.reject(OpenIapError.InitConnection.CODE, "Failed to initialize connection", null)',
       'promise.reject(OpenIapError.InitConnection.CODE, setupFailure(), null)');
insert('promise.reject(OpenIapError.InitConnection.CODE, e.message, e)',
       'promise.reject(OpenIapError.InitConnection.CODE, setupFailure(), e)');
fs.writeFileSync(file,text);
