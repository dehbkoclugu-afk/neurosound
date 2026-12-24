import type { ProductSubscriptionAndroidOfferDetails as Offer } from 'expo-iap';
import { inspectPrice, AGE_MS, OFFER_ID, halfPrice, normalOffer, oldEnough } from '../loyalty';

const phase = {
  billingCycleCount: 0, recurrenceMode: 1, priceCurrencyCode: 'TRY',
  billingPeriod: 'P1Y', priceAmountMicros: '999990000', formattedPrice: '999,99',
};
const base: Offer = {
  basePlanId: 'yearly', offerToken: 'base', offerTags: [],
  pricingPhases: { pricingPhaseList: [phase] },
};
const first = { ...phase, billingCycleCount: 1, recurrenceMode: 2,
  priceAmountMicros: '500000000', formattedPrice: '500,00' };
const sale: Offer = { ...base, offerId: OFFER_ID, offerToken: 'discount',
  pricingPhases: { pricingPhaseList: [first, phase] } };
const trial: Offer = { ...base, offerId: 'trial', offerToken: 'trial',
  pricingPhases: { pricingPhaseList: [
    { ...first, priceAmountMicros: '0', billingPeriod: 'P7D' }, phase,
  ] } };
const product = (...offers: Offer[]) => ({ id: 'premium_yearly', subscriptionOfferDetailsAndroid: offers });

it('waits a full 72 hours and rejects missing or future timestamps', () => {
  expect(AGE_MS).toBe(259200000);
  expect(oldEnough(100 + AGE_MS - 1, 100)).toBe(false);
  expect(oldEnough(100 + AGE_MS, 100)).toBe(true);
  for (const start of [0, NaN, -1, Date.now() + AGE_MS]) expect(oldEnough(Date.now(), start)).toBe(false);
});
it('keeps trial, base and discount separate regardless of Play ordering', () => {
  expect(normalOffer([sale, base, trial], 'P1Y')).toBe(trial);
  expect(normalOffer([sale, base], 'P1Y')).toBe(base);
  expect(normalOffer([sale], 'P1Y')).toBeUndefined();
  expect(normalOffer([trial, base], 'P1M')).toBeUndefined();
  expect(halfPrice(product(trial, sale, base))).toMatchObject({
    offerToken: 'discount', amount: 500, currency: 'TRY',
    hasTrial: false, price: '500,00', renewal: '999,99',
  });
});
it('requires the right annual SKU, base plan, offer and nonempty token', () => {
  expect(halfPrice({ ...product(sale, base), id: 'premium_monthly' })).toBeUndefined();
  expect(halfPrice(product(sale))).toBeUndefined();
  for (const patch of [{ offerId: 'other' }, { offerToken: '' }, { basePlanId: 'other' }]) {
    expect(halfPrice(product(base, { ...sale, ...patch }))).toBeUndefined();
  }
});
it('rejects free, wrong amount, currency, duration and recurrence', () => {
  for (const patch of [
    { priceAmountMicros: '0' }, { priceAmountMicros: '600000000' },
    { priceCurrencyCode: 'EUR' }, { billingPeriod: 'P1M' },
    { billingCycleCount: 2 }, { recurrenceMode: 3 }, { billingCycleCount: 0 }, { recurrenceMode: 1 },
  ]) {
    expect(halfPrice(product(base, { ...sale,
      pricingPhases: { pricingPhaseList: [{ ...first, ...patch }, phase] },
    }))).toBeUndefined();
  }
});
it('rejects a renewal that differs from the base price', () => {
  expect(halfPrice(product(base, { ...sale, pricingPhases: {
    pricingPhaseList: [first, { ...phase, priceAmountMicros: '1000000000' }],
  } }))).toBeUndefined();
});

it('accepts a single charge followed by annual renewals alongside an unused trial', () => {
  const oneTime = { ...first, billingCycleCount: 0, recurrenceMode: 3 };
  const single = { ...sale, pricingPhases: { pricingPhaseList: [oneTime, phase] } };
  expect(halfPrice(product(base, trial, single))).toEqual(halfPrice(product(base, sale)));
  expect(normalOffer([base, trial, single], 'P1Y')).toBe(trial);
  expect(inspectPrice(product(base, trial))).toBe('missing_offer');
  expect(inspectPrice(product(single))).toBe('missing_base');
  expect(inspectPrice(product(base, { ...single, pricingPhases: { pricingPhaseList: [oneTime] } })))
    .toBe('bad_phases');
  for (const [patch, reason] of [
    [{ billingCycleCount: 1 }, 'bad_recurrence'],
    [{ priceAmountMicros: '20000000' }, 'bad_price'],
    [{ priceCurrencyCode: 'USD' }, 'bad_currency'],
  ] as const) {
    expect(inspectPrice(product(base, { ...single, pricingPhases: {
      pricingPhaseList: [{ ...oneTime, ...patch }, phase],
    } }))).toBe(reason);
  }
});
