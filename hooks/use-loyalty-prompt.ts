import { useEffect } from 'react';
import { Alert, AppState, Platform } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';
import { fetchProducts } from 'expo-iap';
import { useTranslation } from 'react-i18next';
import { usePremiumStore } from '@/stores/premiumStore';
import { useAudioStore } from '@/stores/audioStore';
import { PREMIUM_SKUS } from '@/lib/premium';
import { OFFER_ID, halfPrice } from '@/lib/loyalty';
import { eligibleForOffer } from '@/lib/loyaltyEligibility';

const promptKey = '852hz.prompt.' + OFFER_ID;
let shown = false;

export function useLoyaltyPrompt(ready: boolean) {
  const focused = useIsFocused();
  const connected = usePremiumStore(s => s.connected);
  const playing = useAudioStore(s => s.isPlaying || s.isMixerPlaying);
  const router = useRouter();
  const { t } = useTranslation();
  useEffect(() => {
    if (Platform.OS !== 'android' || shown || !ready || !focused || !connected || playing) return;
    let cancelled = false;
    const check = async () => {
      if (await AsyncStorage.getItem(promptKey) || !(await eligibleForOffer())) return;
      const products = await fetchProducts({ skus: [PREMIUM_SKUS.yearly], type: 'subs' });
      const offer = products?.map(halfPrice).find(Boolean);
      if (!offer || cancelled || shown || AppState.currentState !== 'active') return;
      shown = true;
      Alert.alert(
        '852Hz Premium · ' + t('paywall.offerTitle'),
        t('paywall.offerTerms', { first: offer.price, renewal: offer.renewal }),
        [
          { text: t('common.close'), style: 'cancel' },
          { text: t('paywall.cta'), onPress: () => {
            if (!cancelled) router.push({ pathname: '/paywall', params: { offer: '1' } });
          } },
        ], { cancelable: true },
      );
      await AsyncStorage.setItem(promptKey, '1');
    };
    const timer = setTimeout(() => { void check().catch(() => {}); }, 3500);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [ready, focused, connected, playing, router, t]);
}
