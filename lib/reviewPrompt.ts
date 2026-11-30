import { AppState } from 'react-native';
import * as StoreReview from 'expo-store-review';
import { usePresetsStore } from '@/stores/presetsStore';

const MIN_STRETCH_SECONDS = 5 * 60;
const MIN_TOTAL_SECONDS = 30 * 60;
const MIN_SESSIONS = 3;
const MAX_ASKS = 3;
const ASK_GAP_MS = 60 * 24 * 60 * 60 * 1000;

export interface ReviewState {
  sessionCount: number;
  listenedSeconds: number;
  reviewAskCount: number;
  reviewAskedAt: number | null;
}

/**
 * Ask only right after a real listening stretch ends with the app on screen:
 * never mid-sleep from the background, never on a first try, at most three
 * times, two months apart. The store throttles further on its own.
 */
export function shouldAskForReview(
  state: ReviewState,
  stretchSeconds: number,
  appActive: boolean,
  now: number,
): boolean {
  if (!appActive || stretchSeconds < MIN_STRETCH_SECONDS) return false;
  if (state.sessionCount < MIN_SESSIONS || state.listenedSeconds < MIN_TOTAL_SECONDS) return false;
  if (state.reviewAskCount >= MAX_ASKS) return false;
  return state.reviewAskedAt === null || now - state.reviewAskedAt >= ASK_GAP_MS;
}

export async function maybeAskForReview(stretchSeconds: number): Promise<void> {
  try {
    const store = usePresetsStore.getState();
    const now = Date.now();
    if (!shouldAskForReview(store, stretchSeconds, AppState.currentState === 'active', now)) return;
    if (!(await StoreReview.hasAction())) return;
    store.markReviewAsked(now);
    await StoreReview.requestReview();
  } catch {
    // A missing store or a failed prompt must never affect playback.
  }
}
