import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  FREE_MAX_MIXER_CHANNELS,
  FREE_MAX_SAVED_MIXES,
  FREE_PRESET_IDS,
  isLockedPreset,
  isLockedTimerOption,
} from '../premium';
import { intents } from '../intents';
import { allPresets } from '../frequencies';
import { FontFamily } from '../../constants/theme';
import { LANGUAGES } from '../../locales';

describe('premium gating', () => {
  it("never locks an intent's lead sound, so Home's one-tap start always plays", () => {
    for (const intent of intents) {
      expect(isLockedPreset(intent.presetIds[0])).toBe(false);
    }
  });

  it('keeps only the 5 core Free Tier sounds unlocked (Rain, White Noise, Ocean, Alpha, 432 Hz)', () => {
    const freeIds = allPresets.filter((p) => !isLockedPreset(p.id)).map((p) => p.id);
    expect(new Set(freeIds)).toEqual(FREE_PRESET_IDS);
    expect(freeIds).toHaveLength(5);
  });

  it('locks Brown/Pink noise, Delta/Theta/Beta/Gamma binaural, and 852/528 Hz Solfeggio', () => {
    for (const id of [
      'noise-brown',
      'noise-pink',
      'noise-thunder',
      'binaural-delta',
      'binaural-theta',
      'binaural-beta',
      'binaural-gamma',
      'solfeggio-852',
      'solfeggio-528',
      'solfeggio-963',
    ]) {
      expect(isLockedPreset(id)).toBe(true);
    }
  });

  it('enforces free tier mixer, saved mix, and sleep timer limits', () => {
    expect(FREE_MAX_MIXER_CHANNELS).toBe(1);
    expect(FREE_MAX_SAVED_MIXES).toBe(1);
    expect(isLockedTimerOption(null, false)).toBe(false);
    expect(isLockedTimerOption(15, false)).toBe(false);
    expect(isLockedTimerOption(30, false)).toBe(false);
    expect(isLockedTimerOption(45, false)).toBe(true);
    expect(isLockedTimerOption(60, false)).toBe(true);
    expect(isLockedTimerOption(480, false)).toBe(true);
    expect(isLockedTimerOption(480, true)).toBe(false);
  });

  it('treats unknown ids as unlocked rather than throwing', () => {
    expect(isLockedPreset('does-not-exist')).toBe(false);
  });

  it('uses Nunito Sans for paywall prices and never hardcodes currency symbols or Google Play on iOS', () => {
    expect(FontFamily.priceSemibold).toBe('NunitoSans_600SemiBold');
    expect(FontFamily.priceRegular).toBe('NunitoSans_400Regular');
    const paywallSrc = readFileSync(join(__dirname, '../../app/paywall.tsx'), 'utf8');
    // Strip comments before checking literals in code.
    const codeOnly = paywallSrc.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
    expect(codeOnly).not.toMatch(/[£€₺]/);

    for (const lang of LANGUAGES) {
      const legalIos = String((lang.translation as any).paywall.legal_ios);
      expect(legalIos.length).toBeGreaterThan(20);
      expect(legalIos).not.toMatch(/Google Play/i);
    }
  });
});
