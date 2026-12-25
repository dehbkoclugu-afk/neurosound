import { trackOffer } from './offerMetrics';

const resultCodes = {
  '-3': 'billing_timeout', '-2': 'billing_unsupported', '-1': 'billing_disconnected',
  '1': 'billing_cancelled', '2': 'billing_service', '3': 'billing_unavailable',
  '4': 'billing_item', '5': 'billing_developer', '6': 'billing_error',
  '7': 'billing_owned', '8': 'billing_not_owned', '12': 'billing_network',
} as const;

export function recordSetupFailure(error: Error) {
  // Ignore other useIAP errors. Never send exception text, product IDs or tokens.
  const match = error.message.match(/PLAY_SETUP_(?:CODE=(-?\d+)\b|UNKNOWN\b)/);
  if (!match) return;
  const code = match[1] as keyof typeof resultCodes | undefined;
  void trackOffer(code ? resultCodes[code] ?? 'billing_other' : 'billing_unknown');
}

type Connect = () => Promise<boolean | null>;
let manual: Connect | undefined;

// Only the root useIAP instance owns native listeners.
export function registerPlayRetry(connect: Connect) {
  manual = connect;
  return () => { if (manual === connect) manual = undefined; };
}

export function retryPlayConnection() {
  void trackOffer('play_retry_tap');
  if (manual) return manual().then(result => {
    void trackOffer(result === null ? 'play_retry_timeout' : result ? 'play_retry_ok' : 'play_retry_failed');
    return result === true;
  });
  void trackOffer('play_retry_failed');
  return Promise.resolve(false);
}

export function createPlayConnection(
  disconnect: () => Promise<unknown>, reconnect: () => Promise<boolean>, publish: (connected: boolean) => void,
) {
  let pending: Promise<boolean | null> | undefined;
  let generation = 0;
  return (manualRetry: boolean): Promise<boolean | null> => {
    if (pending) return pending;
    const id = ++generation;
    if (manualRetry) publish(false);
    const connect = async () => {
      // expo-iap caches connectionReady. Clear a stale ready flag before a manual retry.
      if (manualRetry) await disconnect();
      return reconnect();
    };
    const attempt = connect().catch(() => false).then(ok => {
      if (generation === id) publish(ok);
      return ok;
    });
    let timer: ReturnType<typeof setTimeout>;
    const timeout = new Promise<null>(resolve => {
      timer = setTimeout(() => resolve(null), 12000);
    });
    pending = Promise.race([attempt, timeout]).then(result => {
      clearTimeout(timer);
      pending = undefined;
      return result;
    });
    return pending;
  };
}
