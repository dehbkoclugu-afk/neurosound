import { homeOffer, trackOffer } from '@/lib/offerMetrics';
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
import { useSettingsStore } from '@/stores/settingsStore';
import { retryRead } from '@/lib/offerRetry';
import { OFFER_ID, halfPrice, inspectPrice } from '@/lib/loyalty';
import { inspectEligibility } from '@/lib/loyaltyEligibility';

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
  const legacy = useSettingsStore(s => s.legacyPremium);
  const owned = usePremiumStore(s => s.owned);
  const visible = Platform.OS === 'android' && active && focused && ready;
  const enabled = visible && !legacy && !owned && connected;
  useEffect(() => {
    const listener = AppState.addEventListener('change', state => setActive(state === 'active'));
    return () => listener.remove();
  }, []);

  useEffect(() => {
    setOffer(undefined);
    if (!visible) return;
    void trackOffer('offer_checked');
    if (legacy || owned) {
      void trackOffer(legacy ? 'legacy_access' : 'owned_access');
      return;
    }
    if (!connected) {
      const timer = setTimeout(() => { void trackOffer('play_offline'); }, 15000);
      return () => clearTimeout(timer);
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      const status = await inspectEligibility(() => cancelled, 4000, () => { void trackOffer('age_passed'); });
      if (cancelled || status === 'unsupported') return;
      if (typeof status === 'object') {
        void trackOffer('under_72h');
        timer = setTimeout(run, status.waitMs + 50);
        return;
      }
      if (status !== 'eligible') {
        void trackOffer(status);
        return;
      }
      void trackOffer('eligible');
      const price = await retryRead(async () => {
        const products = await fetchProducts({ skus: [PREMIUM_SKUS.yearly], type: 'subs' });
        return inspectPrice(products?.find(p => p.id === PREMIUM_SKUS.yearly));
      }, 4000, () => cancelled, result =>
        result === 'missing_yearly' || result === 'missing_offer' || result === 'missing_base'
      ).catch(() => 'product_error' as const);
      if (cancelled) return;
      if (price !== 'missing_yearly' && price !== 'missing_offer' && price !== 'product_error')
        void trackOffer('play_offer');
      if (typeof price === 'string') {
        void trackOffer(price);
        return;
      }
      void trackOffer('price_valid');
      setOffer(price);
    };
    const run = () => { void check().catch(() => { if (!cancelled) void trackOffer('check_error'); }); };
    run();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [visible, legacy, owned, connected]);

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
      void trackOffer('popup_seen');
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
