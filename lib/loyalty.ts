import type { ProductSubscriptionAndroidOfferDetails as Offer } from 'expo-iap';
import { PREMIUM_SKUS } from './premium';

export const OFFER_ID = '852hz-3d-half-year1';
export const AGE_MS = 72 * 60 * 60 * 1000;

export function oldEnough(now: number, firstSeen: number) {
  return firstSeen > 0 && now - firstSeen >= AGE_MS;
}

// Never allow an arbitrary promotional token to become the default plan.
export function normalOffer(offers: Offer[], period: string) {
  const valid = offers.filter(o => {
    const phases = o.pricingPhases.pricingPhaseList;
    const end = phases[phases.length - 1];
    return o.offerToken && !o.installmentPlanDetails && end?.billingPeriod === period &&
      end.recurrenceMode === 1 && Number(end.priceAmountMicros) > 0;
  });
  return valid.find(o => {
    const phases = o.pricingPhases.pricingPhaseList;
    const first = phases[0];
    return o.offerId !== OFFER_ID && phases.length === 2 &&
      first.priceAmountMicros === '0' && first.billingCycleCount === 1 &&
      ['P7D', 'P1W'].includes(first.billingPeriod);
  }) ?? valid.find(o => !o.offerId && o.pricingPhases.pricingPhaseList.length === 1);
}

export function halfPrice(product: {id: string; subscriptionOfferDetailsAndroid?: unknown}) {
  if (product.id !== PREMIUM_SKUS.yearly) return;
  const offers = (product.subscriptionOfferDetailsAndroid ?? []) as Offer[];
  const base = offers.find(o => !o.offerId && !o.installmentPlanDetails &&
    o.pricingPhases.pricingPhaseList.length === 1 &&
    o.pricingPhases.pricingPhaseList[0].billingPeriod === 'P1Y' &&
    o.pricingPhases.pricingPhaseList[0].recurrenceMode === 1);
  if (!base) return;
  const full = base.pricingPhases.pricingPhaseList[0];
  const offer = offers.find(o => o.offerId === OFFER_ID && o.basePlanId === base.basePlanId);
  if (!offer?.offerToken || offer.installmentPlanDetails) return;
  const phases = offer.pricingPhases.pricingPhaseList;
  if (phases.length !== 2) return;
  const [first, renewal] = phases;
  const currency = full.priceCurrencyCode;
  const amount = Number(first.priceAmountMicros);
  const regular = Number(full.priceAmountMicros);
  if (!/^[A-Z]{3}$/.test(currency) || !Number.isSafeInteger(amount) ||
      !Number.isSafeInteger(regular) || amount <= 0 || amount >= regular ||
      !first.formattedPrice || !renewal.formattedPrice ||
      first.billingPeriod !== 'P1Y' || first.billingCycleCount !== 1 ||
      first.recurrenceMode !== 2 || renewal.billingPeriod !== 'P1Y' ||
      renewal.recurrenceMode !== 1 || renewal.priceAmountMicros !== full.priceAmountMicros ||
      first.priceCurrencyCode !== currency || renewal.priceCurrencyCode !== currency) return;
  const digits = new Intl.NumberFormat('en', { style: 'currency', currency })
    .resolvedOptions().maximumFractionDigits ?? 2;
  if (Math.abs(2 * amount - regular) > 10 ** (6 - digits)) return;
  return {
    sku: product.id, offerToken: offer.offerToken, price: first.formattedPrice,
    renewal: renewal.formattedPrice, currency, amount: amount / 1e6, hasTrial: false as const,
  };
}
