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

type AnnualProduct = { id: string; subscriptionOfferDetailsAndroid?: unknown };

export function inspectPrice(product?: AnnualProduct) {
  if (product?.id !== PREMIUM_SKUS.yearly) return 'missing_yearly';
  const offers = product.subscriptionOfferDetailsAndroid;
  if (!Array.isArray(offers)) return 'missing_offer';
  const offer = (offers as Offer[]).find(o => o?.offerId === OFFER_ID);
  if (!offer) return 'missing_offer';
  if (!offer.offerToken?.trim() || offer.installmentPlanDetails) return 'bad_token';
  const base = (offers as Offer[]).find(o => o && !o.offerId && !o.installmentPlanDetails &&
    o.basePlanId === offer.basePlanId && o.basePlanId === 'yearly' &&
    o.pricingPhases?.pricingPhaseList?.length === 1);
  const full = base?.pricingPhases.pricingPhaseList[0];
  if (!full || full.billingPeriod !== 'P1Y' || full.recurrenceMode !== 1) return 'missing_base';
  const phases = offer.pricingPhases?.pricingPhaseList;
  if (phases?.length !== 2) return 'bad_phases';
  const [first, renewal] = phases;
  if (first?.billingPeriod !== 'P1Y' || renewal?.billingPeriod !== 'P1Y') return 'bad_phases';
  // One discounted year, followed by an indefinitely recurring full-price year.
  const once = first.recurrenceMode === 3 && first.billingCycleCount === 0;
  const oneCycle = first.recurrenceMode === 2 && first.billingCycleCount === 1;
  if (!once && !oneCycle) return 'bad_recurrence';
  if (renewal.recurrenceMode !== 1 || renewal.priceAmountMicros !== full.priceAmountMicros)
    return 'bad_renewal';
  const currency = full.priceCurrencyCode;
  if (!/^[A-Z]{3}$/.test(currency) || first.priceCurrencyCode !== currency ||
      renewal.priceCurrencyCode !== currency) return 'bad_currency';
  const amount = Number(first.priceAmountMicros);
  const regular = Number(full.priceAmountMicros);
  if (!Number.isSafeInteger(amount) || !Number.isSafeInteger(regular) ||
      amount <= 0 || amount >= regular || !first.formattedPrice || !renewal.formattedPrice)
    return 'bad_price';
  const digits = new Intl.NumberFormat('en', { style: 'currency', currency })
    .resolvedOptions().maximumFractionDigits ?? 2;
  if (Math.abs(2 * amount - regular) > 10 ** (6 - digits)) return 'bad_price';
  return {
    sku: product.id, offerToken: offer.offerToken, price: first.formattedPrice,
    renewal: renewal.formattedPrice, currency, amount: amount / 1e6, hasTrial: false as const,
  };
}

export function halfPrice(product: AnnualProduct) {
  const result = inspectPrice(product);
  return typeof result === 'string' ? undefined : result;
}
