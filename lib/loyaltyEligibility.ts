import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { getAvailablePurchases } from 'expo-iap';
import Purchases from 'react-native-purchases';
import { usePremiumStore } from '@/stores/premiumStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { ALL_SKUS } from './premium';
import { retryRead } from './offerRetry';
import { AGE_MS, oldEnough } from './loyalty';

const FIRST_OPEN = '852hz.firstOpen.v1';

export async function rememberFirstOpen() {
  if (Platform.OS === 'android' && !(await AsyncStorage.getItem(FIRST_OPEN))) {
    await AsyncStorage.setItem(FIRST_OPEN, String(Date.now()));
  }
}

export async function inspectEligibility(cancelled = () => false, timeout = 4000, agePassed?: () => void) {
  if (Platform.OS !== 'android') return 'unsupported';
  const local = Number(await AsyncStorage.getItem(FIRST_OPEN).catch(() => null));
  const info = await retryRead(() => Purchases.getCustomerInfo(), timeout, cancelled).catch(() => null);
  if (!info) return 'rc_error';
  if (info.activeSubscriptions.length || Object.keys(info.entitlements.active).length)
    return 'active_access';
  const remote = Date.parse(info.firstSeen);
  const now = Date.now();
  if (!(oldEnough(now, local) || oldEnough(now, remote))) {
    const start = Math.min(...[local, remote].filter(t => t > 0 && t <= now));
    if (!Number.isFinite(start)) return 'missing_age';
    return { waitMs: start + AGE_MS - now };
  }
  if (!cancelled()) agePassed?.();
  const purchases = await retryRead(() => getAvailablePurchases(), timeout, cancelled).catch(() => null);
  if (!purchases) return 'ownership_error';
  const premium = usePremiumStore.getState();
  const settings = useSettingsStore.getState();
  if (!premium.connected) return 'play_offline';
  if (!premium.hasHydrated || !settings.hasHydrated) return 'not_ready';
  if (settings.legacyPremium) return 'legacy_access';
  if (premium.owned) return 'owned_access';
  const owned = purchases.find(p => ALL_SKUS.includes(p.productId));
  if (owned) return owned.purchaseState === 'pending' ? 'pending_payment' : 'store_access';
  return 'eligible';
}

export async function eligibleForOffer(cancelled = () => false, timeout = 4000) {
  try {
    return (await inspectEligibility(cancelled, timeout)) === 'eligible';
  } catch {
    return false;
  }
}
