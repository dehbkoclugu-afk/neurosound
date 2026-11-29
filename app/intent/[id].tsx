/**
 * Intent Screen — curated presets for one goal (sleep, focus, relax, meditate)
 */

import React from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  Alert,
  Platform,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { Image } from 'expo-image';
import {
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import Animated, { FadeIn } from 'react-native-reanimated';

import { useThemeColors, useIntentColors } from '@/hooks/use-theme-colors';
import {
  Spacing,
  Typography,
  AccessibilitySize,
  withAlpha,
  Radius,
  ControlSize,
} from '@/constants/theme';
import { useSettingsStore } from '@/stores/settingsStore';
import { usePresetsStore } from '@/stores/presetsStore';
import { PresetRow } from '@/components/ui/PresetRow';
import { useMiniPlayerInset } from '@/hooks/use-mini-player';
import { useIsPresetPlaying } from '@/hooks/use-is-preset-playing';
import { contentColumn } from '@/constants/layout';
import { getIntentById } from '@/lib/intents';
import { getPresetById, FrequencyPreset } from '@/lib/frequencies';
import * as playerController from '@/lib/audio/playerController';
import * as haptics from '@/lib/haptics';
import { PressableScale } from '@/components/ui/PressableScale';
import { useArtwork } from '@/hooks/use-artwork';

export default function IntentScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const colors = useThemeColors();
  const intentColors = useIntentColors();
  const artwork = useArtwork();
  const miniPlayerInset = useMiniPlayerInset();
  const isPresetPlaying = useIsPresetPlaying();
  const { hasSeenHeadphoneWarning, setHasSeenHeadphoneWarning, reduceMotion } =
    useSettingsStore();
  const { isFavorite } = usePresetsStore();

  const intent = id ? getIntentById(id) : undefined;

  const presets = (intent?.presetIds ?? [])
    .map((presetId) => getPresetById(presetId))
    .filter((p): p is FrequencyPreset => p !== undefined);

  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)');
  };

  const handlePresetPress = (presetId: string) => {
    const preset = getPresetById(presetId);
    if (preset?.type === 'binaural' && !hasSeenHeadphoneWarning) {
      if (Platform.OS === 'web') {
        setHasSeenHeadphoneWarning(true);
        router.push(`/player/${presetId}`);
        return;
      }
      Alert.alert(t('home.headphoneWarning'), t('home.headphoneWarningDesc'), [
        {
          text: t('common.ok'),
          onPress: () => {
            setHasSeenHeadphoneWarning(true);
            router.push(`/player/${presetId}`);
          },
        },
      ]);
    } else {
      router.push(`/player/${presetId}`);
    }
  };

  // One tap instead of three: pick the intent's recommended sound, start its
  // sleep/focus timer, and open the player already playing — the "preset,
  // then timer, then volume" ritual collapsed into a single entry point.
  const handleStartSession = () => {
    if (!intent) return;
    const preset = getPresetById(intent.presetIds[0]);
    if (!preset) return;

    const start = () => {
      haptics.commit();
      playerController.loadPreset(preset);
      playerController.startTimer(intent.recommendedMinutes);
      playerController.play();
      router.push(`/player/${preset.id}`);
    };

    if (preset.type === 'binaural' && !hasSeenHeadphoneWarning) {
      if (Platform.OS === 'web') {
        setHasSeenHeadphoneWarning(true);
        start();
        return;
      }
      Alert.alert(t('home.headphoneWarning'), t('home.headphoneWarningDesc'), [
        {
          text: t('common.ok'),
          onPress: () => {
            setHasSeenHeadphoneWarning(true);
            start();
          },
        },
      ]);
    } else {
      start();
    }
  };

  if (!intent) {
    return (
      <SafeAreaView
        style={[styles.container, { backgroundColor: colors.background }]}
      >
        <TouchableOpacity
          onPress={goBack}
          style={[styles.backButton, { top: insets.top + Spacing.sm }]}
          accessibilityRole="button"
          accessibilityLabel={t('common.back')}
        >
          <Ionicons name="arrow-back" size={22} color={colors.text} />
        </TouchableOpacity>
        <Text style={[styles.emptyText, { color: colors.text }]}>
          {t('common.error')}
        </Text>
      </SafeAreaView>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[
          styles.content,
          {
            paddingBottom:
              Math.max(insets.bottom, Platform.OS === 'android' ? 48 : 0) +
              miniPlayerInset +
              Spacing.xl,
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* Full-bleed hero — image, scrim, title overlaid. Fades in as one
            surface rather than snapping in under the screen's own fade
            transition, echoing the block that was just tapped on Home. */}
        <Animated.View
          entering={reduceMotion ? undefined : FadeIn.duration(350)}
          style={styles.hero}
        >
          <Image
            source={artwork.source(intent.image)}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
          />
          {/* Same split as the home blocks: colour is decorative, the
              legibility floor is its own vertical pass. */}
          <LinearGradient
            colors={[withAlpha(intentColors[intent.id], 0.33), 'transparent']}
            locations={[0, 0.6]}
            style={StyleSheet.absoluteFill}
          />
          <LinearGradient
            // White hero copy in both themes, so the scrim is dark in both; by
            // day it stops short of the page colour instead of fading into it.
            colors={
              artwork.scheme === 'light'
                ? ['transparent', 'rgba(12,12,11,0.35)', 'rgba(12,12,11,0.75)']
                : ['transparent', 'rgba(0,0,0,0.45)', colors.background]
            }
            locations={[0.3, 0.72, 1]}
            style={StyleSheet.absoluteFill}
          />
          {/* The arrow was bare white over an image whose brightness is
              whatever the photograph happens to be at that corner. */}
          <TouchableOpacity
            onPress={goBack}
            style={[styles.backButton, { top: insets.top + Spacing.sm }]}
            accessibilityLabel={t('common.back')}
          >
            <View
              style={[
                styles.backScrim,
                { backgroundColor: artwork.foreground.badge },
              ]}
            >
              <Ionicons
                name="arrow-back"
                size={22}
                color={artwork.foreground.primary}
              />
            </View>
          </TouchableOpacity>
          <View style={styles.heroText}>
            <Text
              style={[styles.heroTitle, { color: artwork.foreground.primary }]}
              accessibilityRole="header"
            >
              {t(intent.nameKey)}
            </Text>
            <Text
              style={[styles.heroDesc, { color: artwork.foreground.secondary }]}
            >
              {t(intent.descKey)}
            </Text>
          </View>
        </Animated.View>

        <View style={[styles.startSection, contentColumn]}>
          <PressableScale
            onPress={handleStartSession}
            style={[styles.startButton, { backgroundColor: colors.primary }]}
            accessibilityRole="button"
            accessibilityLabel={[
              t('intents.startSession', { minutes: intent.recommendedMinutes }),
              presets[0]
                ? t('intents.startsWith', { name: t(presets[0].nameKey) })
                : null,
            ]
              .filter(Boolean)
              .join('. ')}
          >
            <Ionicons
              name="play"
              size={18}
              color={colors.onPrimary}
              style={styles.startButtonIcon}
            />
            <Text style={[styles.startButtonText, { color: colors.onPrimary }]}>
              {t('intents.startSession', {
                minutes: intent.recommendedMinutes,
              })}
            </Text>
          </PressableScale>
          {/* "Start a 30 minute session" never said what would come out of
              the speaker. The first preset in the list is the recommended
              one, so it is the one that starts. */}
          {presets[0] && (
            <Text style={[styles.startHint, { color: colors.textSecondary }]}>
              {t('intents.startsWith', { name: t(presets[0].nameKey) })}
            </Text>
          )}
        </View>

        <View style={[styles.list, contentColumn]}>
          {presets.map((preset, i) => (
            <PresetRow
              key={preset.id}
              preset={preset}
              onPress={() => handlePresetPress(preset.id)}
              isFavorite={isFavorite(preset.id)}
              isPlaying={isPresetPlaying(preset.id)}
              index={i}
            />
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollView: {
    flex: 1,
  },
  content: {
    paddingBottom: Spacing.xl,
  },
  hero: {
    height: 260,
    justifyContent: 'flex-end',
    marginBottom: Spacing.md,
  },
  backButton: {
    position: 'absolute',
    left: Spacing.sm,
    width: AccessibilitySize.minTouchTarget,
    height: AccessibilitySize.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backScrim: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroText: {
    paddingHorizontal: Spacing.md,
    paddingBottom: Spacing.md,
    gap: Spacing.xs,
  },
  heroTitle: {
    ...Typography.largeTitle,
  },
  heroDesc: {
    ...Typography.body,
    maxWidth: 320,
  },
  startSection: {
    paddingHorizontal: Spacing.md,
    marginBottom: Spacing.lg,
  },
  startButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: ControlSize.cta,
    // Radius.card, like every other button. This and the onboarding CTA were
    // the last two 26px pills in the app.
    borderRadius: Radius.card,
    gap: Spacing.sm,
  },
  startHint: {
    ...Typography.footnote,
    textAlign: 'center',
    marginTop: Spacing.sm,
  },
  startButtonIcon: {
    marginLeft: -2,
  },
  startButtonText: {
    ...Typography.headline,
  },
  list: {
    paddingHorizontal: Spacing.md,
  },
  emptyText: {
    ...Typography.body,
    textAlign: 'center',
    marginTop: Spacing.xxl,
  },
});
