import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { getAvailablePurchases } from 'expo-iap';
import Purchases from 'react-native-purchases';
import { usePremiumStore } from '@/stores/premiumStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { ALL_SKUS } from './premium';
import { oldEnough } from './loyalty';

const FIRST_OPEN = '852hz.firstOpen.v1';

export async function rememberFirstOpen() {
  if (Platform.OS === 'android' && !(await AsyncStorage.getItem(FIRST_OPEN))) {
    await AsyncStorage.setItem(FIRST_OPEN, String(Date.now()));
  }
}

export async function eligibleForOffer() {
  if (Platform.OS !== 'android') return false;
  try {
    const local = Number(await AsyncStorage.getItem(FIRST_OPEN));
    const info = await Purchases.getCustomerInfo();
    if (info.activeSubscriptions.length || Object.keys(info.entitlements.active).length ||
        !(oldEnough(Date.now(), local) || oldEnough(Date.now(), Date.parse(info.firstSeen)))) {
      return false;
    }
    const purchases = await getAvailablePurchases();
    const premium = usePremiumStore.getState();
    const settings = useSettingsStore.getState();
    return premium.connected && premium.hasHydrated && settings.hasHydrated &&
      !premium.owned && !settings.legacyPremium &&
      !purchases.some(p => ALL_SKUS.includes(p.productId));
  } catch {
    return false;
  }
}
