import type { Purchase } from 'expo-iap';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { trackOffer, homeOffer, offerCheckout, offerPurchased } from '../offerMetrics';

jest.mock('expo-modules-core', () => ({ uuid: { v4: () => 'a'.repeat(32) } }));


const send = jest.fn(async (_url: string, _options: RequestInit) => ({ ok: true }));
const original = global.fetch;
beforeEach(async () => {
  await AsyncStorage.clear();
  send.mockClear();
  global.fetch = send as unknown as typeof fetch;
});
afterEach(() => { global.fetch = original; });
const purchases = () => send.mock.calls.map(([, opts]) =>
  JSON.parse(String(opts.body)).writes[0].update.fields.event.stringValue);
const paid = () => ({ productId: 'premium_yearly', purchaseState: 'purchased', transactionDate: Date.now() } as Purchase);
test('layout and repeated taps count once per stage', async () => {
  await homeOffer();
  await homeOffer(true);
  await homeOffer(true);
  expect(purchases()).toEqual(['home_seen', 'home_click']);
});
test('only a new completed offer checkout counts', async () => {
  await offerPurchased(paid());
  await offerCheckout('home');
  await offerPurchased({ ...paid(), transactionDate: 1 });
  await offerPurchased({ ...paid(), purchaseState: 'pending' });
  await offerPurchased({ ...paid(), productId: 'premium_monthly' });
  expect(send).not.toHaveBeenCalled();
  await offerPurchased(paid());
  await offerPurchased(paid());
  expect(purchases()).toEqual(['home_purchase']);
});
test('cancel and standard checkout clear attribution, popup is separate', async () => {
  await offerCheckout('home');
  await offerCheckout();
  await offerPurchased(paid());
  await offerCheckout('popup');
  await offerPurchased(paid());
  expect(purchases()).toEqual(['popup_purchase']);
});
test('retry reuses the same document', async () => {
  send.mockRejectedValueOnce(new Error('offline'));
  await homeOffer();
  await homeOffer();
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[0][1].body).toEqual(send.mock.calls[1][1].body);
});

test('one record per reason with no user or billing payload', async () => {
  await trackOffer('under_72h');
  await trackOffer('under_72h');
  await trackOffer('eligible');
  expect(purchases()).toEqual(['under_72h', 'eligible']);
  expect(JSON.parse(String(send.mock.calls[0][1].body)).writes[0].update.fields)
    .toEqual({ event: { stringValue: 'under_72h' } });
});
