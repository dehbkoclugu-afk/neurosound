import AsyncStorage from '@react-native-async-storage/async-storage';
import { uuid } from 'expo-modules-core';
import { Platform } from 'react-native';
import type { Purchase } from 'expo-iap';
import { OFFER_ID } from './loyalty';
import { PREMIUM_SKUS } from './premium';

const prefix = '852hz.metrics.' + OFFER_ID + '.';
const intent = prefix + 'intent';
const database = 'projects/cey-studios-traffic/databases/(default)/documents';
const diagnostics = [

  'billing_network', 'billing_service', 'billing_unavailable', 'billing_disconnected',
  'billing_timeout', 'billing_unsupported', 'billing_developer', 'billing_error',
  'billing_cancelled', 'billing_item', 'billing_owned', 'billing_not_owned',
  'billing_other', 'billing_unknown',
  'paywall_wait', 'paywall_products_error', 'paywall_products_empty', 'play_retry_tap',
  'play_retry_ok', 'play_retry_failed', 'play_retry_timeout', 'play_retry_prices',
  'offer_checked', 'age_passed', 'eligible', 'play_offer', 'price_valid', 'popup_seen',
  'under_72h', 'missing_age', 'owned_access', 'legacy_access', 'active_access', 'store_access', 'pending_payment',
  'play_offline', 'rc_error', 'ownership_error', 'product_error', 'not_ready', 'check_error',
  'missing_yearly', 'missing_offer', 'missing_base', 'bad_token', 'bad_phases', 'bad_recurrence', 'bad_renewal', 'bad_currency', 'bad_price',
] as const;
const events = [...diagnostics, 'home_seen', 'home_click', 'home_purchase', 'popup_purchase', 'other_purchase'] as const;
type Metric = typeof events[number];
const sending = new Set<Metric>();
let queue = Promise.resolve();
function serialize(task: () => Promise<void>) {
  queue = queue.then(task).catch(() => {});
  return queue;
}

// Independent random document per step. Retries cannot overwrite or double-count.
async function deliver(event: Metric, id: string) {
  if (sending.has(event)) return;
  sending.add(event);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const result = await fetch('https://firestore.googleapis.com/v1/' + database + ':commit', {
      method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ writes: [{
        update: { name: database + '/offers852/' + id, fields: { event: { stringValue: event } } },
        updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }],
        currentDocument: { exists: false },
      }] }),
    });
    if (result.ok || (result.status === 409 && (await result.json()).error?.status === 'ALREADY_EXISTS')) {
      await AsyncStorage.setItem(prefix + event, 'done');
    }
  } catch { /* Retry on foreground. */ }
  finally { clearTimeout(timeout); sending.delete(event); }
}

async function record(event: Metric, retryOnly = false) {
  let id = await AsyncStorage.getItem(prefix + event);
  if (id === 'done') return;
  if (!id) {
    if (retryOnly) return;
    id = uuid.v4().replace(/-/g, '');
    await AsyncStorage.setItem(prefix + event, id);
  }
  void deliver(event, id);
}

export function flushOffers() {
  if (Platform.OS !== 'android') return;
  return serialize(async () => { for (const event of events) await record(event, true); });
}

export function trackOffer(event: typeof diagnostics[number]) {
  return serialize(() => record(event));
}

export function homeOffer(clicked = false) {
  return serialize(async () => {
    await record('home_seen');
    if (clicked) await record('home_click');
  });
}

export function offerCheckout(origin?: string) {
  return serialize(async () => {
    if (!origin) return AsyncStorage.removeItem(intent);
    const source = origin === 'home' || origin === 'popup' ? origin : 'other';
    await AsyncStorage.setItem(intent, JSON.stringify({ source, start: Date.now() }));
  });
}

export function offerPurchased(purchase: Purchase) {
  if (purchase.purchaseState !== 'purchased' || purchase.productId !== PREMIUM_SKUS.yearly) return;
  return serialize(async () => {
    const saved = await AsyncStorage.getItem(intent);
    if (!saved) return;
    const { source, start } = JSON.parse(saved);
    const elapsed = purchase.transactionDate - start;
    if (!(elapsed >= 0 && elapsed <= 72 * 3600000)) return;
    await record(source === 'home' ? 'home_purchase' : source === 'popup' ? 'popup_purchase' : 'other_purchase');
    await AsyncStorage.removeItem(intent);
  });
}
