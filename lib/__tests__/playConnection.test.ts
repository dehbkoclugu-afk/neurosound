import { createPlayConnection, recordSetupFailure, registerPlayRetry, retryPlayConnection } from '../playConnection';
import { trackOffer } from '../offerMetrics';

jest.mock('../offerMetrics', () => ({trackOffer: jest.fn()}));
beforeEach(() => { jest.clearAllMocks(); });
afterEach(() => { jest.useRealTimers(); });

test('manual retry resets stale native readiness before connecting once', async () => {
  const order: string[] = [];
  const connect = createPlayConnection(async () => order.push('close'), async () => {
    order.push('open');
    return true;
  }, ready => order.push(String(ready)));
  const remove = registerPlayRetry(() => connect(true));
  try {
    expect(await Promise.all([retryPlayConnection(), retryPlayConnection()])).toEqual([true, true]);
    expect(order).toEqual(['false','close','open','true']);
    expect(trackOffer).toHaveBeenCalledWith('play_retry_ok');
  } finally { remove(); }
});

test('automatic retry does not tear down a connection', async () => {
  const close = jest.fn();
  const connect = createPlayConnection(close, async () => false, jest.fn());
  expect(await connect(false)).toBe(false);
  expect(close).not.toHaveBeenCalled();
});

test('failure releases the lock for the next button press', async () => {
  const connect = createPlayConnection(async () => true,
    jest.fn().mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce(true), jest.fn());
  const remove = registerPlayRetry(() => connect(true));
  try {
    expect(await retryPlayConnection()).toBe(false);
    expect(trackOffer).toHaveBeenCalledWith('play_retry_failed');
    expect(await retryPlayConnection()).toBe(true);
  } finally { remove(); }
});

test('timeout returns control without fabricating an SDK error, permits recovery', async () => {
  jest.useFakeTimers();
  const publish = jest.fn();
  let complete!: (ok: boolean) => void;
  const connect = createPlayConnection(async () => true,
    () => new Promise(resolve => { complete = resolve; }), publish);
  const remove = registerPlayRetry(() => connect(true));
  try {
    const attempt = retryPlayConnection();
    await jest.advanceTimersByTimeAsync(12001);
    expect(await attempt).toBe(false);
    expect(trackOffer).toHaveBeenCalledWith('play_retry_timeout');
    expect(trackOffer).not.toHaveBeenCalledWith('billing_network');
    complete(true);
    await jest.advanceTimersByTimeAsync(0);
    expect(publish).toHaveBeenLastCalledWith(true);
  } finally { remove(); }
});

test.each([
  ['CODE=12','billing_network'], ['CODE=-1','billing_disconnected'], ['CODE=2','billing_service'],
  ['CODE=3','billing_unavailable'], ['CODE=5','billing_developer'], ['CODE=6','billing_error'],
  ['CODE=99','billing_other'], ['UNKNOWN','billing_unknown'],
])('only records the allowlisted category for %s', (marker, event) => {
  recordSetupFailure(Error('wrapped error PLAY_SETUP_' + marker + ' private detail'));
  expect(trackOffer).toHaveBeenCalledWith(event);
  expect(trackOffer).toHaveBeenCalledTimes(1);
});
test('unrelated purchase and fetch errors are ignored', () => {
  recordSetupFailure(Error('network error 12'));
  expect(trackOffer).not.toHaveBeenCalled();
});
