import { eligibleForOffer } from '../loyaltyEligibility';
import { AGE_MS } from '../loyalty';

const mockInfo = jest.fn();
const mockOwned = jest.fn();
const mockLocal = jest.fn();
const mockPremium = jest.fn();
const mockSettings = jest.fn();

jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));
jest.mock('react-native-purchases', () => ({ getCustomerInfo: () => mockInfo() }));
jest.mock('expo-iap', () => ({ getAvailablePurchases: () => mockOwned() }));
jest.mock('@react-native-async-storage/async-storage', () => ({ getItem: () => mockLocal() }));
jest.mock('@/stores/premiumStore', () => ({ usePremiumStore: { getState: () => mockPremium() } }));
jest.mock('@/stores/settingsStore', () => ({ useSettingsStore: { getState: () => mockSettings() } }));

const customer = {
  firstSeen: new Date(Date.now() - AGE_MS - 1000).toISOString(),
  activeSubscriptions: [], entitlements: { active: {} },
};
beforeEach(() => {
  mockInfo.mockResolvedValue(customer);
  mockOwned.mockResolvedValue([]);
  mockLocal.mockResolvedValue(null);
  mockPremium.mockReturnValue({ connected: true, hasHydrated: true, owned: false });
  mockSettings.mockReturnValue({ hasHydrated: true, legacyPremium: false });
});
it('recognizes existing users after an update', async () => {
  expect(await eligibleForOffer()).toBe(true);
});
it('waits for three days on a recent installation', async () => {
  mockInfo.mockResolvedValue({ ...customer, firstSeen: new Date().toISOString() });
  expect(await eligibleForOffer()).toBe(false);
  mockLocal.mockResolvedValue(String(Date.now() - AGE_MS));
  expect(await eligibleForOffer()).toBe(true);
});
it('excludes active subscriptions, trials, and entitlements', async () => {
  mockInfo.mockResolvedValue({ ...customer, activeSubscriptions: ['premium_yearly'] });
  expect(await eligibleForOffer()).toBe(false);
  mockInfo.mockResolvedValue({ ...customer, entitlements: { active: { premium: {} } } });
  expect(await eligibleForOffer()).toBe(false);
});
it('excludes legacy, owned and pending purchases', async () => {
  mockSettings.mockReturnValueOnce({ hasHydrated: true, legacyPremium: true });
  expect(await eligibleForOffer()).toBe(false);
  mockPremium.mockReturnValueOnce({ hasHydrated: true, connected: true, owned: true });
  expect(await eligibleForOffer()).toBe(false);
  mockOwned.mockResolvedValue([{ productId: 'premium_lifetime', purchaseState: 'pending' }]);
  expect(await eligibleForOffer()).toBe(false);
});
it('fails closed on store or observer errors', async () => {
  mockInfo.mockRejectedValueOnce(new Error('offline'));
  expect(await eligibleForOffer()).toBe(false);
  mockOwned.mockRejectedValueOnce(new Error('offline'));
  expect(await eligibleForOffer()).toBe(false);
  mockPremium.mockReturnValueOnce({ connected: false, hasHydrated: true });
  expect(await eligibleForOffer()).toBe(false);
});
