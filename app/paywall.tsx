/**
 * Premium paywall: yearly (with 7-day free trial when available), monthly, and
 * one-time lifetime unlock. Prices come directly from StoreKit / Google Play
 * Billing with zero manual currency symbols, rendered in Nunito Sans so U+20BA
 * (₺) and international currency glyphs never hit Schibsted Grotesk's broken
 * Lira glyph.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  Platform,
  Linking,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { fetchProducts, requestPurchase, ErrorCode } from 'expo-iap';
import Animated, { FadeIn, ZoomOut } from 'react-native-reanimated';

import { halfPrice, normalOffer } from '@/lib/loyalty';
import { retryRead } from '@/lib/offerRetry';
import { eligibleForOffer } from '@/lib/loyaltyEligibility';
import { useThemeColors } from '@/hooks/use-theme-colors';
import { useArtwork } from '@/hooks/use-artwork';
import {
  Spacing,
  Typography,
  FontFamily,
  Radius,
  AccessibilitySize,
  withAlpha,
} from '@/constants/theme';
import { contentColumn } from '@/constants/layout';
import { Button } from '@/components/ui/Button';
import { ArtBackground } from '@/components/ui/ArtBackground';
import { EqualizerBars } from '@/components/ui/EqualizerBars';
import { restorePremium } from '@/components/PremiumSync';
import {
  LOCKED_PREVIEW_MS,
  PREMIUM_SKUS,
  SUBSCRIPTION_SKUS,
  isLockedPreset,
} from '@/lib/premium';
import { allPresets, getPresetById, FrequencyPreset } from '@/lib/frequencies';
import { presetArt } from '@/lib/artAssets';
import { upper, formatPercent } from '@/lib/upper';
import { useIsPremium, usePremiumStore } from '@/stores/premiumStore';
import { useToastStore } from '@/stores/toastStore';
import * as haptics from '@/lib/haptics';
import { retryPlayConnection } from '@/lib/playConnection';
import { offerCheckout, trackOffer } from '@/lib/offerMetrics';
import { setPurchaseIntent } from '@/lib/meta-measurement';
import * as playerController from '@/lib/audio/playerController';
import { useAudioStore } from '@/stores/audioStore';
import { useSettingsStore } from '@/stores/settingsStore';

type PlanKey = keyof typeof PREMIUM_SKUS;

interface Plan {
  key: PlanKey;
  sku: string;
  price: string;
  offerToken?: string;
  renewal?: string;
  hasTrial: boolean;
  /** Numeric recurring price in the store's currency, when the store gives one. */
  amount?: number;
  currency?: string;
}

const PLAN_ORDER: PlanKey[] = ['yearly', 'monthly', 'lifetime'];
const BENEFITS = ['benefitLibrary', 'benefitMix', 'benefitOffline'] as const;
const PREVIEW_IDS = [
  'noise-forest',
  'noise-fire',
  'binaural-gamma',
  'binaural-delta',
  'solfeggio-639',
  'solfeggio-963',
];

const UNLOCK_STEP_MS = 170;
const UNLOCK_HOLD_MS = 900;
const ONBOARDING_CLOSE_DELAY_MS = 2400;

type StoreProduct = {
  id: string;
  displayPrice: string;
  subscriptionOfferDetailsAndroid?: unknown;
  introductoryPricePaymentModeIOS?: string;
  price?: number;
  currency?: string;
};

const APPLE_EULA = 'https://www.apple.com/legal/internet-services/itunes/dev/stdeula/';
const ANDROID_TERMS_URL = 'https://dehbkoclugu-afk.github.io/neurosound/terms.html';

export function toPlan(product: StoreProduct): Plan | null {
  const key = PLAN_ORDER.find((k) => PREMIUM_SKUS[k] === product.id);
  if (!key) return null;
  if (Platform.OS === 'ios' || key === 'lifetime') {
    return {
      key,
      sku: product.id,
      price: product.displayPrice,
      hasTrial: key !== 'lifetime' && product.introductoryPricePaymentModeIOS === 'free-trial',
      amount: product.price,
      currency: product.currency,
    };
  }
  const offer = normalOffer(
    (product.subscriptionOfferDetailsAndroid ?? []) as Parameters<typeof normalOffer>[0],
    key === 'yearly' ? 'P1Y' : 'P1M',
  );
  if (!offer) return null;
  const phases = offer.pricingPhases.pricingPhaseList;
  const recurring = phases[phases.length - 1];
  return {
    key, sku: product.id, price: recurring.formattedPrice, offerToken: offer.offerToken,
    hasTrial: phases.length === 2, amount: Number(recurring.priceAmountMicros) / 1e6,
    currency: recurring.priceCurrencyCode,
  };
}

export default function PaywallScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const navigation = useNavigation();
  const params = useLocalSearchParams<{ onboarding?: string; offer?: string; origin?: string }>();
  const isOnboarding = params.onboarding === '1';
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  const artwork = useArtwork();
  const isPremium = useIsPremium();
  const iapConnected = usePremiumStore((s) => s.connected);
  const showToast = useToastStore((s) => s.show);
  const reduceMotion = useSettingsStore((s) => s.reduceMotion);

  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [selected, setSelected] = useState<PlanKey | 'offer'>('yearly');
  const [discount, setDiscount] = useState<Plan | null>(null);
  const [page, setPage] = useState(0);
  const [width, setWidth] = useState(0);
  const [busy, setBusy] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const manualRetry = useRef(false);
  const retryPlans = async () => {
    if (Platform.OS === 'android') {
      if (retrying || busy) return;
      manualRetry.current = true;
      setRetrying(true);
      setPlans(null);
      const ok = await retryPlayConnection();
      setRetrying(false);
      if (!ok && !usePremiumStore.getState().connected) {
        setPlans([]);
        return;
      }
    }
    setRetryTick(n => n + 1);
  };
  const [closeVisible, setCloseVisible] = useState(!isOnboarding || reduceMotion);
  const purchaseInitiated = useRef(false);

  // Day-0 onboarding reveals the close button after ~2.4s; in-app opens show it immediately.
  useEffect(() => {
    if (!isOnboarding || reduceMotion) {
      setCloseVisible(true);
      return;
    }
    setCloseVisible(false);
    const timer = setTimeout(() => setCloseVisible(true), ONBOARDING_CLOSE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [isOnboarding, reduceMotion]);

  const lockedPreview = useMemo(
    () =>
      PREVIEW_IDS.map((id) => getPresetById(id)).filter(
        (p): p is FrequencyPreset => !!p && isLockedPreset(p.id),
      ),
    [],
  );
  const lockedCount = useMemo(() => allPresets.filter((p) => isLockedPreset(p.id)).length, []);

  const [previewId, setPreviewId] = useState<string | null>(null);
  const previewTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const restoreAfterPreview = useRef<(() => void) | null>(null);

  const stopPreview = () => {
    if (previewTimer.current) clearTimeout(previewTimer.current);
    previewTimer.current = null;
    setPreviewId(null);
    restoreAfterPreview.current?.();
    restoreAfterPreview.current = null;
  };

  const close = () => {
    stopPreview();
    if (!isOnboarding && router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)');
    }
  };

  useEffect(() => {
    if (Platform.OS === 'web') {
      setPlans([]);
      return;
    }
    if (retrying) return;
    let cancelled = false;
    setPlans(null);
    setDiscount(null);
    setSelected('yearly');
    if (!iapConnected) {
      if (manualRetry.current) {
        setPlans([]);
        return;
      }
      const timeout = setTimeout(() => {
        if (!cancelled) {
          if (Platform.OS === 'android') void trackOffer('paywall_wait');
          setPlans([]);
        }
      }, 8000);
      return () => {
        cancelled = true;
        clearTimeout(timeout);
      };
    }
    const subscriptions = () => fetchProducts({ skus: SUBSCRIPTION_SKUS, type: 'subs' });
    Promise.all([
      Platform.OS === 'android' ? retryRead(subscriptions, 4000, () => cancelled) : subscriptions(),
      Platform.OS === 'android'
        ? retryRead(() => fetchProducts({ skus: [PREMIUM_SKUS.lifetime], type: 'in-app' }), 4000, () => cancelled)
        : fetchProducts({ skus: [PREMIUM_SKUS.lifetime], type: 'in-app' }),
    ])
      .then(async (lists) => {
        if (cancelled) return;
        const found = lists
          .flatMap((list) => (list ?? []) as StoreProduct[])
          .map(toPlan)
          .filter((p): p is Plan => p !== null)
          .sort((a, b) => PLAN_ORDER.indexOf(a.key) - PLAN_ORDER.indexOf(b.key));
        const offer = !isOnboarding && Platform.OS === 'android'
          ? lists[0]?.map(halfPrice).find(Boolean) : undefined;
        const showOffer = offer && await Promise.race([
          eligibleForOffer(() => cancelled, 1200), new Promise<boolean>(resolve => setTimeout(() => resolve(false), 6000)),
        ]);
        if (offer && showOffer) {
          if (cancelled) return;
          setDiscount({ key: 'yearly', ...offer });
          setSelected('offer');
        }
        if (cancelled) return;
        setPlans(found);
        if (Platform.OS === 'android') {
          if (!found.length && !showOffer) void trackOffer('paywall_products_empty');
          else if (manualRetry.current && (found.length || showOffer)) void trackOffer('play_retry_prices');
          manualRetry.current = false;
        }
        if (found.length && !found.some((p) => p.key === 'yearly')) {
          setSelected(found[0].key);
        }
      })
      .catch(() => {
        if (!cancelled) {
          if (Platform.OS === 'android') void trackOffer('paywall_products_error');
          setPlans([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [iapConnected, retryTick, isOnboarding, retrying]);

  const togglePreview = (preset: FrequencyPreset) => {
    haptics.select();
    if (previewId === preset.id) {
      stopPreview();
      return;
    }
    if (!restoreAfterPreview.current) {
      const { isMixerPlaying, isPlaying, currentPreset } = useAudioStore.getState();
      restoreAfterPreview.current = () => {
        if (isMixerPlaying) {
          playerController.mixerStart();
        } else if (currentPreset && !isLockedPreset(currentPreset.id)) {
          playerController.loadPreset(currentPreset);
          if (isPlaying) playerController.play();
        } else {
          playerController.disposePreset();
        }
      };
    }
    playerController.loadPreset(preset);
    playerController.play();
    setPreviewId(preset.id);
    if (previewTimer.current) clearTimeout(previewTimer.current);
    previewTimer.current = setTimeout(stopPreview, LOCKED_PREVIEW_MS);
  };

  useEffect(
    () => () => {
      if (previewTimer.current) clearTimeout(previewTimer.current);
      restoreAfterPreview.current?.();
    },
    [],
  );

  const wasPremium = useRef(isPremium);
  const [unlocked, setUnlocked] = useState<number | null>(null);

  useEffect(() => {
    if (!isPremium) return;
    if (!purchaseInitiated.current) {
      close();
      return;
    }
    const finish = () => {
      haptics.save();
      showToast(t('paywall.welcome'), 'success');
      close();
    };
    if (wasPremium.current || reduceMotion) {
      finish();
      return;
    }
    if (previewTimer.current) stopPreview();
    setUnlocked(0);
    let opened = 0;
    let done: ReturnType<typeof setTimeout> | undefined;
    const step = setInterval(() => {
      opened += 1;
      setUnlocked(opened);
      haptics.select();
      if (opened >= lockedPreview.length) {
        clearInterval(step);
        done = setTimeout(finish, UNLOCK_HOLD_MS);
      }
    }, UNLOCK_STEP_MS);
    return () => {
      clearInterval(step);
      if (done) clearTimeout(done);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPremium]);

  const offerSelected = selected === 'offer';
  const plan = offerSelected ? discount : plans?.find((p) => p.key === selected);
  const yearly = plans?.find((p) => p.key === 'yearly')?.amount;
  const monthly = plans?.find((p) => p.key === 'monthly')?.amount;
  const yearlySaving = yearly && monthly ? 1 - yearly / (monthly * 12) : 0;

  const handleBuy = async () => {
    if (!plan || busy || isPremium) return;
    haptics.commit();
    purchaseInitiated.current = true;
    setBusy(true);
    try {
      let token = plan.offerToken;
      if (plan.renewal) {
        const fresh = await retryRead(() => fetchProducts({ skus: [plan.sku], type: 'subs' }));
        const current = fresh?.map(halfPrice).find(Boolean);
        if (!current || current.price !== plan.price || current.renewal !== plan.renewal ||
            current.currency !== plan.currency || current.amount !== plan.amount ||
            !(await eligibleForOffer())) {
          purchaseInitiated.current = false;
          showToast(t('paywall.unavailable'), 'info');
          setRetryTick(n => n + 1);
          return;
        }
        if (!navigation.isFocused()) return;
        token = current.offerToken;
      }
      if (Platform.OS === 'android') {
        await offerCheckout(plan.renewal ? params.origin || 'other' : undefined);
      }
      setPurchaseIntent({
        sku: plan.sku, trial: plan.hasTrial, amount: plan.amount, currency: plan.currency,
        variant: discount ? 'offer' : 'standard',
        discounted: !!plan.renewal,
      });
      if (plan.key === 'lifetime') {
        await requestPurchase({
          type: 'in-app',
          request: { google: { skus: [plan.sku] }, apple: { sku: plan.sku } },
        });
      } else {
        await requestPurchase({
          type: 'subs',
          request: {
            google: {
              skus: [plan.sku],
              subscriptionOffers: token
                ? [{ sku: plan.sku, offerToken: token }]
                : undefined,
            },
            apple: { sku: plan.sku },
          },
        });
      }
    } catch (e) {
      if (Platform.OS === 'android') void offerCheckout();
      purchaseInitiated.current = false;
      if ((e as { code?: string })?.code !== ErrorCode.UserCancelled) {
        showToast(t('paywall.error'), 'error');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async () => {
    if (busy || Platform.OS === 'web') return;
    purchaseInitiated.current = true;
    setBusy(true);
    try {
      const owned = await restorePremium();
      if (!owned) {
        purchaseInitiated.current = false;
        showToast(t('paywall.restoreNone'), 'info');
      }
    } catch {
      purchaseInitiated.current = false;
      showToast(t('paywall.error'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const ctaTitle = !plan
    ? t('paywall.cta')
    : plan.renewal ? t('paywall.offerCta')
    : plan.hasTrial
      ? t('paywall.ctaTrial')
      : plan.key === 'lifetime'
        ? t('paywall.ctaLifetime')
        : t('paywall.cta');

  const legalKey = Platform.OS === 'ios' ? 'paywall.legal_ios' : 'paywall.legal';
  const termsUrl = Platform.OS === 'ios' ? APPLE_EULA : ANDROID_TERMS_URL;

  return (
    <SafeAreaView
      edges={['top', 'left', 'right']}
      style={[styles.container, { backgroundColor: colors.background }]}
    >
      {/* Fixed SafeArea top header with >= 16pt clearance so cards never clip under the status bar */}
      <View style={[styles.topBar, contentColumn]}>
        <Text style={[styles.kicker, { color: colors.accent }]}>852Hz PREMIUM</Text>
        <View style={styles.closeSlot}>
          {closeVisible && (
            <Animated.View entering={reduceMotion ? undefined : FadeIn.duration(260)}>
              <TouchableOpacity
                onPress={close}
                style={[styles.closeButton, { backgroundColor: colors.backgroundSecondary }]}
                accessibilityRole="button"
                accessibilityLabel={t('common.close')}
              >
                <Ionicons name="close" size={22} color={colors.text} />
              </TouchableOpacity>
            </Animated.View>
          )}
        </View>
      </View>

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={{ paddingBottom: Spacing.xl }}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.headerBlock, contentColumn]}>
          <View onLayout={e => { setWidth(e.nativeEvent.layout.width); setPage(0); }}>
            {width > 0 && (
              <ScrollView
                key={width}
                horizontal pagingEnabled showsHorizontalScrollIndicator={false}
                onMomentumScrollEnd={e => setPage(Math.round(e.nativeEvent.contentOffset.x / width))}
              >
                {BENEFITS.map((key, index) => (
                  <ArtBackground
                    key={key}
                    variant="card"
                    source={artwork.source(presetArt(PREVIEW_IDS[index]))}
                    style={[styles.feature, { width }]}
                  >
                    <Ionicons
                      name={index === 0 ? 'headset-outline' : index === 1 ? 'options-outline' : 'cloud-offline-outline'}
                      size={24} color={artwork.foreground.primary}
                    />
                    <Text style={[styles.title, { color: artwork.foreground.primary }]} accessibilityRole="header">
                      {index === 0 ? t('paywall.title') : t('paywall.' + key)}
                    </Text>
                    {index === 0 && (
                      <Text style={[styles.subtitle, { color: artwork.foreground.primary }]}>
                        {t('paywall.benefitLibrary')}
                      </Text>
                    )}
                  </ArtBackground>
                ))}
              </ScrollView>
            )}
          </View>
          <View style={styles.dots}>
            {BENEFITS.map((key, i) => (
              <View key={key} style={[styles.dot, {
                width: i === page ? 22 : 6,
                backgroundColor: i === page ? colors.accent : colors.cardBorder,
              }]} />
            ))}
          </View>
        </View>

        <View style={[styles.body, styles.plansBody, contentColumn]}>
          {plans === null ? (
            <ActivityIndicator color={colors.accent} style={styles.loader} />
          ) : plans.length === 0 && !discount ? (
            <View style={styles.unavailable}>
              <Text style={[styles.unavailableText, { color: colors.textSecondary }]}>
                {t('paywall.unavailable')}
              </Text>
              {Platform.OS !== 'web' && (
                <TouchableOpacity
                  onPress={retryPlans}
                  disabled={retrying || busy}
                  style={styles.restore}
                  accessibilityRole="button"
                >
                  <Text style={[styles.restoreText, { color: colors.accent }]}>
                    {t('common.retry')}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          ) : (
            <>
              <View style={styles.plans} accessibilityRole="radiogroup">
                {params.offer === '1' && !discount && (
                  <Text style={[styles.unavailableText, { color: colors.textSecondary }]}>
                    {t('paywall.offerGone')}
                  </Text>
                )}
                {discount && (
                  <TouchableOpacity
                    accessibilityRole="radio"
                    accessibilityState={{ selected: offerSelected }}
                    accessibilityLabel={t('paywall.offerTitle') + '. ' + t('paywall.offerTerms', {
                      first: discount.price, renewal: discount.renewal,
                    })}
                    disabled={busy}
                    onPress={() => { haptics.select(); setSelected('offer'); }}
                    style={[styles.offerCard, {
                      borderColor: offerSelected ? colors.accent : colors.cardBorder,
                      backgroundColor: colors.card,
                    }]}
                  >
                    <LinearGradient
                      colors={[
                        withAlpha(colors.accent, offerSelected ? 0.24 : 0.08),
                        withAlpha(colors.accent, offerSelected ? 0.05 : 0.01),
                      ]}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 0.8 }}
                      style={styles.offerRow}
                    >
                      <Ionicons
                        name={offerSelected ? 'radio-button-on' : 'radio-button-off'}
                        size={22}
                        color={offerSelected ? colors.accent : colors.textSecondary}
                      />
                      <View style={styles.offerContent}>
                        <View style={[styles.offerBadge, { backgroundColor: colors.accent }]}>
                          <Ionicons name="pricetag" size={14} color={colors.background} />
                          <Text style={[styles.offerTitle, { color: colors.background }]}>
                            {t('paywall.offerTitle')}
                          </Text>
                        </View>
                        <View style={styles.offerPrices}>
                          <Text style={[styles.offerPrice, { color: colors.text }]}>
                            {discount.price}
                          </Text>
                          <Text style={[styles.originalPrice, { color: colors.textSecondary }]}>
                            {discount.renewal}
                          </Text>
                        </View>
                      </View>
                    </LinearGradient>
                  </TouchableOpacity>
                )}
                {plans.map((p) => {
                  const active = p.key === selected;
                  const featured = p.key === 'yearly';
                  return (
                    <TouchableOpacity
                      key={p.key}
                      disabled={busy}
                      onPress={() => {
                        haptics.select();
                        setSelected(p.key);
                      }}
                      activeOpacity={0.7}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: active }}
                      style={[
                        styles.plan,
                        {
                          borderColor: active ? colors.accent : colors.cardBorder,
                          backgroundColor: active ? withAlpha(colors.accent, 0.12) : colors.card,
                        },
                      ]}
                    >
                      <Ionicons
                        name={active ? 'radio-button-on' : 'radio-button-off'}
                        size={22}
                        color={active ? colors.accent : colors.textSecondary}
                      />
                      <View style={styles.planText}>
                        <View style={styles.planNameRow}>
                          <Text style={[styles.planName, { color: colors.text }]}>
                            {t(`paywall.plan.${p.key}`)}
                          </Text>
                          {featured && !discount && (
                            <View style={[styles.bestValue, { backgroundColor: colors.accent }]}>
                              <Text style={[styles.bestValueText, { color: colors.background }]}>
                                {upper(
                                  yearlySaving > 0.05
                                    ? t('paywall.savePercent', {
                                        percent: formatPercent(yearlySaving),
                                      })
                                    : t('paywall.bestValue'),
                                )}
                              </Text>
                            </View>
                          )}
                        </View>
                        {p.hasTrial && (
                          <Text style={[styles.planBadge, { color: colors.accent }]}>
                            {t('paywall.trialBadge')}
                          </Text>
                        )}
                      </View>
                      <Text style={[styles.planPrice, { color: colors.text }]}>
                        {t(`paywall.price.${p.key}`, { price: p.price })}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              {plan?.hasTrial && (
                <View style={styles.timeline}>
                  <View style={styles.timelineStop}>
                    <View style={[styles.timelineDot, { backgroundColor: colors.accent }]} />
                    <Text style={[styles.timelineText, { color: colors.text }]}>
                      {t('paywall.timelineToday')}
                    </Text>
                  </View>
                  <View style={[styles.timelineLine, { backgroundColor: colors.cardBorder }]} />
                  <View style={styles.timelineStop}>
                    <View style={[styles.timelineDot, { backgroundColor: colors.textSecondary }]} />
                    <Text style={[styles.timelineTextPrice, { color: colors.text }]}>
                      {t('paywall.timelineLater', {
                        price: t(`paywall.price.${plan.key}`, { price: plan.price }),
                      })}
                    </Text>
                  </View>
                </View>
              )}
            </>
          )}
        </View>

        <Text style={[styles.previewHint, contentColumn, { color: colors.textSecondary }]}>
          {t('paywall.previewHint')}
        </Text>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.previewStrip}
          accessibilityLabel={t('paywall.benefitLibrary')}
        >
          {lockedPreview.map((preset) => (
            <TouchableOpacity
              key={preset.id}
              onPress={() => togglePreview(preset)}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityState={{ selected: previewId === preset.id }}
              accessibilityLabel={`${t(preset.nameKey)}. ${t('paywall.previewHint')}`}
            >
              <ArtBackground
                source={artwork.source(presetArt(preset.id))}
                variant="tile"
                style={styles.previewTile}
              >
                <View style={[styles.previewLock, { backgroundColor: artwork.foreground.badge }]}>
                  {previewId === preset.id ? (
                    <EqualizerBars color={artwork.foreground.primary} size={12} />
                  ) : (
                    <Ionicons name="play" size={12} color={artwork.foreground.primary} />
                  )}
                </View>
                <Text
                  style={[styles.previewName, { color: artwork.foreground.primary }]}
                  numberOfLines={2}
                >
                  {t(preset.nameKey)}
                </Text>
              </ArtBackground>
            </TouchableOpacity>
          ))}
          <View
            style={[
              styles.previewTile,
              styles.previewMore,
              { backgroundColor: colors.backgroundSecondary, borderColor: colors.cardBorder },
            ]}
          >
            <Text style={[styles.previewMoreNumber, { color: colors.text }]}>
              +{Math.max(0, lockedCount - lockedPreview.length)}
            </Text>
          </View>
        </ScrollView>

        <View style={[styles.body, contentColumn]}>
          <View style={styles.benefits}>
            {BENEFITS.map((key) => (
              <View key={key} style={styles.benefit}>
                <Ionicons name="checkmark" size={18} color={colors.accent} />
                <Text style={[styles.benefitText, { color: colors.text }]}>
                  {t(`paywall.${key}`)}
                </Text>
              </View>
            ))}
          </View>

          <TouchableOpacity
            onPress={handleRestore}
            disabled={busy}
            style={styles.restore}
            accessibilityRole="button"
          >
            <Text style={[styles.restoreText, { color: colors.accent }]}>
              {t('paywall.restore')}
            </Text>
          </TouchableOpacity>

          <Text style={[styles.legal, { color: colors.textSecondary }]}>{t(legalKey)}</Text>
          <View style={styles.links}>
            <TouchableOpacity
              onPress={() => Linking.openURL(termsUrl)}
              style={styles.link}
              accessibilityRole="link"
            >
              <Text style={[styles.linkText, { color: colors.textSecondary }]}>
                {t('paywall.termsOfUse')}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => router.push('/privacy')}
              style={styles.link}
              accessibilityRole="link"
            >
              <Text style={[styles.linkText, { color: colors.textSecondary }]}>
                {t('settings.privacyPolicy')}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>

      <View
        style={[
          styles.footer,
          {
            paddingBottom: Math.max(insets.bottom, Platform.OS === 'android' ? 48 : 0) + Spacing.md,
            backgroundColor: colors.background,
            borderTopColor: colors.cardBorder,
          },
        ]}
      >
        {plan && (
          <Text style={[styles.terms, { color: colors.text }]}>
            {plan.renewal ? t('paywall.offerTerms', { first: plan.price, renewal: plan.renewal }) : plan.hasTrial
              ? t('paywall.trialTerms', {
                  price: t(`paywall.price.${plan.key}`, { price: plan.price }),
                })
              : t(`paywall.price.${plan.key}`, { price: plan.price })}
          </Text>
        )}
        <Button
          title={ctaTitle}
          onPress={handleBuy}
          disabled={!plan || busy}
          size="large"
          style={{ ...contentColumn, backgroundColor: colors.accent }}
          textStyle={{ color: colors.background }}
        />
      </View>

      {unlocked !== null && (
        <Animated.View
          entering={FadeIn.duration(200)}
          style={[styles.unlock, { backgroundColor: colors.background }]}
        >
          <View style={styles.unlockGrid}>
            {lockedPreview.map((preset, index) => (
              <ArtBackground
                key={preset.id}
                source={artwork.source(presetArt(preset.id))}
                variant="tile"
                style={[styles.previewTile, { opacity: index < unlocked ? 1 : 0.45 }]}
              >
                {index >= unlocked && (
                  <Animated.View
                    exiting={ZoomOut.duration(160)}
                    style={[styles.previewLock, { backgroundColor: artwork.foreground.badge }]}
                  >
                    <Ionicons name="lock-closed" size={12} color={artwork.foreground.primary} />
                  </Animated.View>
                )}
              </ArtBackground>
            ))}
          </View>
          <Text
            style={[styles.unlockTitle, { color: colors.text }]}
            accessibilityLiveRegion="polite"
          >
            {t('paywall.welcome')}
          </Text>
        </Animated.View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollView: {
    flex: 1,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: Spacing.md, // >= 16pt top clearance inside SafeAreaView
    paddingBottom: Spacing.xs,
    paddingHorizontal: Spacing.lg,
  },
  closeSlot: {
    width: AccessibilitySize.minTouchTarget,
    height: AccessibilitySize.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeButton: {
    width: AccessibilitySize.minTouchTarget,
    height: AccessibilitySize.minTouchTarget,
    borderRadius: AccessibilitySize.minTouchTarget / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerBlock: {
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.xs,
    paddingBottom: Spacing.sm,
    gap: Spacing.xs,
  },
  kicker: {
    ...Typography.label,
  },
  feature: {
    minHeight: 156,
    borderRadius: Radius.card,
    padding: Spacing.md,
    paddingRight: Spacing.xl,
    justifyContent: 'flex-end',
    gap: Spacing.xs,
  },
  dots: { flexDirection: 'row', gap: 5, justifyContent: 'center', paddingTop: 4 },
  dot: { height: 6, borderRadius: 3 },
  offerCard: { borderWidth: 2, borderRadius: Radius.card, overflow: 'hidden' },
  offerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.md,
    paddingVertical: 12,
    gap: Spacing.sm,
  },
  offerContent: { flex: 1, gap: Spacing.xs },
  offerBadge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: Spacing.xs,
    paddingHorizontal: Spacing.sm,
    borderRadius: 6,
    maxWidth: '100%',
  },
  offerTitle: { fontFamily: FontFamily.bold, fontSize: 15, lineHeight: 20, flexShrink: 1 },
  offerPrices: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 12 },
  offerPrice: { fontFamily: FontFamily.priceSemibold, fontSize: 28, lineHeight: 35, flexShrink: 1 },
  originalPrice: {
    fontFamily: FontFamily.priceRegular,
    fontSize: 17,
    textDecorationLine: 'line-through',
    flexShrink: 1,
  },
  title: {
    ...Typography.title,
  },
  subtitle: {
    ...Typography.body,
  },
  previewHint: {
    ...Typography.footnote,
    paddingHorizontal: Spacing.lg,
    marginTop: Spacing.sm,
  },
  timeline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    marginBottom: Spacing.sm,
  },
  timelineStop: {
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
  timelineDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  timelineLine: {
    flex: 1,
    minWidth: 16,
    height: 1,
  },
  timelineText: {
    ...Typography.footnote,
    flexShrink: 1,
  },
  timelineTextPrice: {
    ...Typography.footnote,
    fontFamily: FontFamily.priceRegular,
    flexShrink: 1,
  },
  unlock: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.lg,
    padding: Spacing.lg,
  },
  unlockGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: Spacing.sm,
    maxWidth: 340,
  },
  unlockTitle: {
    ...Typography.title,
    textAlign: 'center',
  },
  previewStrip: {
    gap: Spacing.sm,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
  },
  previewTile: {
    width: 104,
    height: 132,
    borderRadius: Radius.card,
    padding: Spacing.sm,
    justifyContent: 'space-between',
  },
  previewLock: {
    alignSelf: 'flex-end',
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewName: {
    ...Typography.footnote,
    fontFamily: FontFamily.semibold,
  },
  previewMore: {
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewMoreNumber: {
    ...Typography.title,
    ...Typography.numeral,
  },
  body: {
    paddingHorizontal: Spacing.lg,
  },
  plansBody: {
    paddingTop: Spacing.sm,
  },
  benefits: {
    gap: Spacing.sm,
    marginBottom: Spacing.lg,
  },
  benefit: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  benefitText: {
    ...Typography.body,
    flex: 1,
  },
  loader: {
    marginVertical: Spacing.xl,
  },
  unavailable: {
    alignItems: 'center',
    gap: Spacing.sm,
    marginVertical: Spacing.lg,
  },
  unavailableText: {
    ...Typography.body,
    textAlign: 'center',
  },
  plans: {
    gap: Spacing.sm,
    marginBottom: Spacing.md,
  },
  plan: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: AccessibilitySize.minTouchTarget + Spacing.md,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: Radius.card,
    borderWidth: 2,
    gap: Spacing.sm,
  },
  planText: {
    flex: 1,
    gap: 2,
  },
  planNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  planName: {
    ...Typography.headline,
    fontFamily: FontFamily.semibold,
  },
  bestValue: {
    borderRadius: Radius.tag,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  bestValueText: {
    ...Typography.label,
  },
  planBadge: {
    ...Typography.footnote,
    fontFamily: FontFamily.semibold,
  },
  planPrice: {
    maxWidth: '48%',
    textAlign: 'right',
    ...Typography.body,
    fontFamily: FontFamily.priceSemibold,
  },
  restore: {
    minHeight: AccessibilitySize.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.sm,
  },
  restoreText: {
    ...Typography.body,
    fontFamily: FontFamily.semibold,
  },
  legal: {
    ...Typography.caption,
    textAlign: 'center',
  },
  links: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: Spacing.md,
  },
  link: {
    minHeight: AccessibilitySize.minTouchTarget,
    justifyContent: 'center',
  },
  linkText: {
    ...Typography.caption,
    textDecorationLine: 'underline',
  },
  terms: {
    ...Typography.footnote,
    fontFamily: FontFamily.priceRegular,
    textAlign: 'center',
    marginBottom: Spacing.sm,
  },
  footer: {
    paddingTop: Spacing.md,
    paddingHorizontal: Spacing.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
