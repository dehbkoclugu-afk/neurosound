import { homeOffer } from '@/lib/offerMetrics';
import { useEffect, useState } from 'react';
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
  const [active, setActive] = useState(AppState.currentState === 'active');
  const [offer, setOffer] = useState<ReturnType<typeof halfPrice>>();
  const enabled = Platform.OS === 'android' && active && focused && ready && connected;
  useEffect(() => {
    const listener = AppState.addEventListener('change', state => setActive(state === 'active'));
    return () => listener.remove();
  }, []);

  useEffect(() => {
    if (!enabled) { setOffer(undefined); return; }
    let cancelled = false;
    const check = async () => {
      if (!(await eligibleForOffer()) || cancelled) return;
      const products = await fetchProducts({ skus: [PREMIUM_SKUS.yearly], type: 'subs' });
      if (!cancelled) setOffer(products?.map(halfPrice).find(Boolean));
    };
    void check().catch(() => {});
    return () => { cancelled = true; };
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !offer || playing || shown) return;
    let cancelled = false;
    const prompt = async () => {
      if (await AsyncStorage.getItem(promptKey) || cancelled || shown || AppState.currentState !== 'active') return;
      shown = true;
      Alert.alert(
        '852Hz Premium · ' + t('paywall.offerTitle'),
        t('paywall.offerTerms', { first: offer.price, renewal: offer.renewal }),
        [
          { text: t('common.close'), style: 'cancel' },
          { text: t('paywall.cta'), onPress: () => {
            if (!cancelled) router.push({ pathname: '/paywall', params: { offer: '1', origin: 'popup' } });
          } },
        ], { cancelable: true },
      );
      await AsyncStorage.setItem(promptKey, '1');
    };
    const timer = setTimeout(() => { void prompt().catch(() => {}); }, 3500);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [enabled, offer, playing, router, t]);

  if (!enabled || !offer) return;
  return {
    ...offer,
    onLayout: () => { void homeOffer(); },
    onPress: () => {
      shown = true;
      void AsyncStorage.setItem(promptKey, '1').catch(() => {});
      void homeOffer(true);
      router.push({ pathname: '/paywall', params: { offer: '1', origin: 'home' } });
    },
  };
}
