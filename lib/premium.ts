/**
 * Premium tier: which presets and features sit behind the paywall, and the
 * store SKUs that unlock them.
 */

import { getPresetById } from './frequencies';

export const PREMIUM_SKUS = {
  monthly: 'premium_monthly',
  yearly: 'premium_yearly',
  lifetime: 'premium_lifetime',
} as const;

export const SUBSCRIPTION_SKUS = [PREMIUM_SKUS.monthly, PREMIUM_SKUS.yearly];
export const ALL_SKUS: string[] = [...SUBSCRIPTION_SKUS, PREMIUM_SKUS.lifetime];

/**
 * Free tier presets:
 * - Ambient sounds (3): Rain, White Noise, Ocean Waves
 * - Binaural beats (1): Alpha (10 Hz)
 * - Solfeggio (1): 432 Hz
 */
export const FREE_PRESET_IDS = new Set([
  'noise-rain',
  'noise-white',
  'noise-ocean',
  'binaural-alpha',
  'solfeggio-432',
]);

/** Free tier limits for mixer, saved mixes, sleep timer, and locked previews. */
export const FREE_MAX_MIXER_CHANNELS = 1;
export const FREE_MAX_SAVED_MIXES = 1;
export const FREE_TIMER_MINUTES = new Set<number>([15, 30]);
export const LOCKED_PREVIEW_SECONDS = 15;
export const LOCKED_PREVIEW_MS = LOCKED_PREVIEW_SECONDS * 1000;

export function isLockedPreset(id: string): boolean {
  const preset = getPresetById(id);
  return !!preset && !FREE_PRESET_IDS.has(id);
}

export function isLockedTimerOption(minutes: number | null, isPremium: boolean): boolean {
  if (isPremium || minutes === null) return false;
  return !FREE_TIMER_MINUTES.has(minutes);
}
