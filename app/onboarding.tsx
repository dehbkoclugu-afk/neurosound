/**
 * Onboarding — 3-step first-launch conversion flow:
 * 1. Goal Selection ("Derin Uyku" / "Odak & DEHB" / "Stres & Rahatlama")
 * 2. Instant Value Preview (live 10-second 3-channel mix tailored to the chosen goal)
 * 3. Day-0 Paywall (Yearly 7-day free trial pre-selected; X dismisses into Free Tier)
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';

import { useArtwork } from '@/hooks/use-artwork';
import { getPresetById } from '@/lib/frequencies';
import * as playerController from '@/lib/audio/playerController';
import * as haptics from '@/lib/haptics';
import { intentArt, presetThumb } from '@/lib/artAssets';
import { useThemeColors } from '@/hooks/use-theme-colors';
import {
  Spacing,
  Typography,
  AccessibilitySize,
  FontFamily,
  Radius,
  ControlSize,
  BADGE_ALPHA,
  withAlpha,
} from '@/constants/theme';
import { useSettingsStore } from '@/stores/settingsStore';
import { useAudioStore } from '@/stores/audioStore';
import { languageLabel } from '@/locales';
import { LanguageSheet } from '@/components/ui/LanguageSheet';
import { PressableScale } from '@/components/ui/PressableScale';
import { EqualizerBars } from '@/components/ui/EqualizerBars';
import { contentColumn } from '@/constants/layout';

type GoalId = 'sleep' | 'focus' | 'relax';

interface OnboardingGoal {
  id: GoalId;
  titleKey: string;
  descKey: string;
  icon: keyof typeof Ionicons.glyphMap;
  artId: 'sleep' | 'focus' | 'relax';
  channels: { presetId: string; volume: number }[];
}

const PREVIEW_SECONDS = 10;

const GOALS: OnboardingGoal[] = [
  {
    id: 'sleep',
    titleKey: 'onboarding.goalSleep',
    descKey: 'onboarding.goalSleepDesc',
    icon: 'moon-outline',
    artId: 'sleep',
    channels: [
      { presetId: 'noise-rain', volume: 0.55 },
      { presetId: 'noise-brown', volume: 0.4 },
      { presetId: 'binaural-delta', volume: 0.45 },
    ],
  },
  {
    id: 'focus',
    titleKey: 'onboarding.goalFocus',
    descKey: 'onboarding.goalFocusDesc',
    icon: 'flash-outline',
    artId: 'focus',
    channels: [
      { presetId: 'noise-brown', volume: 0.45 },
      { presetId: 'noise-rain', volume: 0.35 },
      { presetId: 'binaural-gamma', volume: 0.45 },
    ],
  },
  {
    id: 'relax',
    titleKey: 'onboarding.goalRelax',
    descKey: 'onboarding.goalRelaxDesc',
    icon: 'leaf-outline',
    artId: 'relax',
    channels: [
      { presetId: 'noise-ocean', volume: 0.55 },
      { presetId: 'noise-forest', volume: 0.35 },
      { presetId: 'solfeggio-852', volume: 0.4 },
    ],
  },
];

export default function OnboardingScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const colors = useThemeColors();
  const artwork = useArtwork();
  const {
    setHasSeenOnboarding,
    setHasSeenEpilepsyWarning,
    setHasSeenHeadphoneWarning,
    language,
  } = useSettingsStore();
  const isMixerPlaying = useAudioStore((s) => s.isMixerPlaying);

  const [step, setStep] = useState<0 | 1>(0);
  const [selectedGoalId, setSelectedGoalId] = useState<GoalId>('focus');
  const [secondsLeft, setSecondsLeft] = useState<number>(PREVIEW_SECONDS);
  const [showLanguageSheet, setShowLanguageSheet] = useState(false);
  const completedRef = useRef(false);

  const selectedGoal = useMemo(
    () => GOALS.find((g) => g.id === selectedGoalId) ?? GOALS[1],
    [selectedGoalId],
  );

  const goToDayZeroPaywall = () => {
    if (completedRef.current) return;
    completedRef.current = true;
    playerController.mixerClear();
    setHasSeenOnboarding(true);
    setHasSeenEpilepsyWarning(true);
    setHasSeenHeadphoneWarning(true);
    router.replace('/paywall?onboarding=1');
  };

  // Start the 10-second live 3-channel mix when entering Step 2, and clean up if leaving.
  useEffect(() => {
    if (step !== 1) return;
    setSecondsLeft(PREVIEW_SECONDS);
    playerController.mixerLoadChannels(selectedGoal.channels).catch(() => {});

    return () => {
      if (!completedRef.current) {
        playerController.mixerClear();
      }
    };
  }, [step, selectedGoal]);

  // Tick down the 10-second live preview while audio is playing, then advance to Day-0 Paywall.
  useEffect(() => {
    if (step !== 1 || !isMixerPlaying) return;
    const interval = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          goToDayZeroPaywall();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, isMixerPlaying]);

  const handleSelectGoal = (goal: OnboardingGoal) => {
    haptics.commit();
    setSelectedGoalId(goal.id);
    setStep(1);
  };

  const handleBackToGoals = () => {
    haptics.select();
    playerController.mixerClear();
    setStep(0);
  };

  const handleTogglePreviewAudio = () => {
    haptics.select();
    if (isMixerPlaying) {
      playerController.mixerStop();
    } else {
      playerController.mixerStart().catch(() => {});
    }
  };

  const progressRatio = (PREVIEW_SECONDS - secondsLeft) / PREVIEW_SECONDS;

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.topBar, contentColumn]}>
        <TouchableOpacity
          onPress={() => setShowLanguageSheet(true)}
          style={[
            styles.languageButton,
            { backgroundColor: withAlpha(colors.accent, BADGE_ALPHA) },
          ]}
          accessibilityRole="button"
          accessibilityLabel={`${t('settings.language')}: ${languageLabel(language)}`}
        >
          <Ionicons name="globe-outline" size={16} color={colors.accent} />
          <Text style={[styles.languageText, { color: colors.accent }]}>
            {languageLabel(language)}
          </Text>
        </TouchableOpacity>

        <View style={styles.dots}>
          {[0, 1, 2].map((i) => (
            <View
              key={i}
              style={[
                styles.dot,
                {
                  width: i === step ? 22 : 8,
                  backgroundColor: i === step ? colors.accent : colors.slider,
                },
              ]}
            />
          ))}
        </View>
      </View>

      {step === 0 ? (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={[styles.stepContent, contentColumn]}
          showsVerticalScrollIndicator={false}
        >
          <Text style={[styles.title, { color: colors.text }]} accessibilityRole="header">
            {t('onboarding.goalTitle')}
          </Text>
          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
            {t('onboarding.goalSubtitle')}
          </Text>

          <View style={styles.goalList}>
            {GOALS.map((goal) => (
              <PressableScale
                key={goal.id}
                onPress={() => handleSelectGoal(goal)}
                style={[
                  styles.goalCard,
                  { backgroundColor: colors.card, borderColor: colors.cardBorder },
                ]}
                accessibilityRole="button"
                accessibilityLabel={`${t(goal.titleKey)}. ${t(goal.descKey)}`}
              >
                <Image
                  source={artwork.source(intentArt(goal.artId))}
                  style={styles.goalThumb}
                  contentFit="cover"
                  cachePolicy="memory-disk"
                />
                <View style={styles.goalText}>
                  <Text style={[styles.goalName, { color: colors.text }]}>{t(goal.titleKey)}</Text>
                  <Text
                    style={[styles.goalDesc, { color: colors.textSecondary }]}
                    numberOfLines={2}
                  >
                    {t(goal.descKey)}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={20} color={colors.accent} />
              </PressableScale>
            ))}
          </View>
        </ScrollView>
      ) : (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={[styles.stepContent, contentColumn]}
          showsVerticalScrollIndicator={false}
        >
          <Text style={[styles.kicker, { color: colors.accent }]}>{t(selectedGoal.titleKey)}</Text>
          <Text style={[styles.title, { color: colors.text }]} accessibilityRole="header">
            {t('onboarding.previewTitle')}
          </Text>
          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
            {t('onboarding.previewSubtitle')}
          </Text>

          <View
            style={[
              styles.mixCard,
              { backgroundColor: colors.card, borderColor: colors.cardBorder },
            ]}
          >
            {selectedGoal.channels.map((ch) => {
              const preset = getPresetById(ch.presetId);
              if (!preset) return null;
              return (
                <View
                  key={ch.presetId}
                  style={[styles.mixLayer, { borderBottomColor: colors.cardBorder }]}
                >
                  <Image
                    source={artwork.source(presetThumb(preset.id))}
                    style={[styles.layerThumb, { backgroundColor: colors.cardBorder }]}
                    contentFit="cover"
                  />
                  <View style={styles.layerInfo}>
                    <Text style={[styles.layerName, { color: colors.text }]} numberOfLines={1}>
                      {t(preset.nameKey)}
                    </Text>
                    <View style={[styles.levelTrack, { backgroundColor: colors.slider }]}>
                      <View
                        style={[
                          styles.levelFill,
                          { width: `${Math.round(ch.volume * 100)}%`, backgroundColor: colors.accent },
                        ]}
                      />
                    </View>
                  </View>
                  {isMixerPlaying ? (
                    <EqualizerBars color={colors.accent} size={14} />
                  ) : (
                    <Ionicons name="pause" size={16} color={colors.textSecondary} />
                  )}
                </View>
              );
            })}

            <View style={styles.previewStatusRow}>
              <TouchableOpacity
                onPress={handleTogglePreviewAudio}
                style={[
                  styles.previewPlayBtn,
                  { backgroundColor: withAlpha(colors.accent, BADGE_ALPHA) },
                ]}
                accessibilityRole="button"
                accessibilityLabel={isMixerPlaying ? t('common.pause') : t('common.play')}
              >
                <Ionicons
                  name={isMixerPlaying ? 'pause' : 'play'}
                  size={18}
                  color={colors.accent}
                />
              </TouchableOpacity>
              <View style={styles.previewProgressWrap}>
                <Text style={[styles.previewTimerText, { color: colors.textSecondary }]}>
                  {t('onboarding.previewSeconds', { seconds: secondsLeft })}
                </Text>
                <View style={[styles.progressBar, { backgroundColor: colors.slider }]}>
                  <View
                    style={[
                      styles.progressFill,
                      {
                        width: `${Math.min(100, Math.round(progressRatio * 100))}%`,
                        backgroundColor: colors.accent,
                      },
                    ]}
                  />
                </View>
              </View>
            </View>
          </View>

          <Text style={[styles.safetyNote, { color: colors.textSecondary }]}>
            {t('onboarding.step2Desc')}
          </Text>
        </ScrollView>
      )}

      {step === 1 && (
        <View
          style={[
            styles.footer,
            contentColumn,
            { borderTopColor: colors.cardBorder, backgroundColor: colors.background },
          ]}
        >
          <TouchableOpacity
            onPress={handleBackToGoals}
            style={[styles.backButton, { borderColor: colors.cardBorder }]}
            accessibilityRole="button"
            accessibilityLabel={t('common.back')}
          >
            <Ionicons name="chevron-back" size={20} color={colors.textSecondary} />
          </TouchableOpacity>
          <PressableScale
            onPress={goToDayZeroPaywall}
            style={[styles.continueButton, { backgroundColor: colors.accent }]}
            accessibilityRole="button"
            accessibilityLabel={t('onboarding.continue')}
          >
            <Text style={[styles.continueText, { color: colors.background }]}>
              {t('onboarding.continue')}
            </Text>
          </PressableScale>
        </View>
      )}

      <LanguageSheet visible={showLanguageSheet} onClose={() => setShowLanguageSheet(false)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.md,
    paddingBottom: Spacing.sm,
  },
  languageButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    minWidth: AccessibilitySize.minTouchTarget,
    height: ControlSize.field,
    paddingHorizontal: Spacing.sm,
    borderRadius: Radius.card,
    justifyContent: 'center',
  },
  languageText: {
    ...Typography.footnote,
    fontFamily: FontFamily.semibold,
  },
  dots: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
  dot: {
    height: 8,
    borderRadius: 4,
  },
  scroll: {
    flex: 1,
  },
  stepContent: {
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.lg,
    paddingBottom: Spacing.xl,
  },
  kicker: {
    ...Typography.label,
    marginBottom: Spacing.xs,
  },
  title: {
    ...Typography.largeTitle,
    marginBottom: Spacing.sm,
  },
  subtitle: {
    ...Typography.body,
    marginBottom: Spacing.xl,
  },
  goalList: {
    gap: Spacing.md,
  },
  goalCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radius.card,
    borderWidth: 1,
  },
  goalThumb: {
    width: 64,
    height: 64,
    borderRadius: 14,
  },
  goalText: {
    flex: 1,
    gap: 4,
  },
  goalName: {
    ...Typography.headline,
    fontFamily: FontFamily.semibold,
  },
  goalDesc: {
    ...Typography.footnote,
  },
  mixCard: {
    borderRadius: Radius.card,
    borderWidth: 1,
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.xs,
    paddingBottom: Spacing.md,
  },
  mixLayer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingVertical: Spacing.sm + 2,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  layerThumb: {
    width: 44,
    height: 44,
    borderRadius: 12,
  },
  layerInfo: {
    flex: 1,
    gap: 6,
  },
  layerName: {
    ...Typography.headline,
  },
  levelTrack: {
    height: 4,
    borderRadius: 2,
    overflow: 'hidden',
  },
  levelFill: {
    height: '100%',
    borderRadius: 2,
  },
  previewStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingTop: Spacing.md,
  },
  previewPlayBtn: {
    width: AccessibilitySize.minTouchTarget,
    height: AccessibilitySize.minTouchTarget,
    borderRadius: AccessibilitySize.minTouchTarget / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewProgressWrap: {
    flex: 1,
    gap: 6,
  },
  previewTimerText: {
    ...Typography.footnote,
  },
  progressBar: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
  },
  safetyNote: {
    ...Typography.caption,
    marginTop: Spacing.lg,
    lineHeight: 18,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  backButton: {
    width: ControlSize.cta,
    minHeight: ControlSize.cta,
    borderRadius: Radius.card,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  continueButton: {
    flex: 1,
    minHeight: ControlSize.cta,
    borderRadius: Radius.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  continueText: {
    ...Typography.headline,
    fontFamily: FontFamily.semibold,
  },
});
