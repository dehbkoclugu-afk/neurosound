import AsyncStorage from '@react-native-async-storage/async-storage';
import { Alert, AppState, Platform } from 'react-native';
import { getTrackingPermissionsAsync, requestTrackingPermissionsAsync } from 'expo-tracking-transparency';
import i18n from '@/i18n';

const key = '852hz.meta-measurement.v1';
let started = false;
let pending = false;

type PurchaseIntent = { variant?: 'standard' | 'offer'; discounted?: boolean; sku: string; trial: boolean; amount?: number; currency?: string };
let intent: PurchaseIntent | null = null;

/** Paywall calls this right before asking the store, so the purchase listener
 *  knows whether the plan the user picked started a free trial. */
export function setPurchaseIntent(next: PurchaseIntent) {
  intent = next;
}

/** Tells Meta about a purchase the user just made on the paywall: `StartTrial`
 *  for a free trial (what trial campaigns optimise for), `Purchase` otherwise.
 *  Only after the user allowed measurement; restores never get here. */
export function logPurchaseEvent(productId: string) {
  const bought = intent;
  if (!started || bought?.sku !== productId) return;
  intent = null;
  try {
    const { AppEventsLogger } = require('react-native-fbsdk-next') as typeof import('react-native-fbsdk-next');
    const params = { paywall: bought.variant ?? 'standard', discounted: bought.discounted ? 'yes' : 'no', fb_content_id: productId, fb_currency: bought.currency ?? 'USD' };
    if (bought.trial) AppEventsLogger.logEvent('StartTrial', 0, params);
    else if (bought.amount && bought.currency) AppEventsLogger.logPurchase(bought.amount, bought.currency, params);
  } catch {
    // Measurement must never break a purchase.
  }
}

export async function configureMeasurement(fromSettings = false) {
  if (pending || Platform.OS === 'web' || AppState.currentState !== 'active') return;
  pending = true;
  try {
    const turkish = i18n.language.startsWith('tr');
    let choice = await AsyncStorage.getItem(key);
    if (!choice || fromSettings) {
      const allowed = await new Promise<boolean | undefined>(resolve => Alert.alert(
        turkish ? 'Meta reklam ölçümü' : 'Meta ad measurement',
        turkish ? 'Hangi reklamların yüklemeye yol açtığını ölçmek için uygulama açılışlarını, deneme ve satın almaları ve cihaz bilgilerini Meta ile paylaşmaya izin veriyor musun? Tercihini Gizlilik bölümünden değiştirebilirsin.' : 'Allow 852Hz to share app opens, trial starts, purchases and device information with Meta to measure which ads led to installs? You can change this in Privacy.',
        [
          { text: turkish ? 'İzin verme' : 'Decline', onPress: () => resolve(false) },
          { text: turkish ? 'İzin ver' : 'Allow', onPress: () => resolve(true) },
        ],
        { cancelable: true, onDismiss: () => resolve(undefined) }
      ));
      if (allowed === undefined) return;
      choice = allowed ? 'yes' : 'no';
      await AsyncStorage.setItem(key, choice);
    }
    if (choice !== 'yes') return;
    if (Platform.OS === 'ios') {
      let permission = await getTrackingPermissionsAsync();
      if (permission.status === 'undetermined') permission = await requestTrackingPermissionsAsync();
      if (!permission.granted) return;
    }
    if (started) return;
    const { Settings, AppEventsLogger } = require('react-native-fbsdk-next') as typeof import('react-native-fbsdk-next');
    Settings.initializeSDK();
    AppEventsLogger.logEvent('app_open');
    started = true;
  } finally {
    pending = false;
  }
}
