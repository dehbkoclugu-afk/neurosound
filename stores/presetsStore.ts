/**
 * Presets Store - User favorites and custom mixes
 */

import { create } from 'zustand';
import { persist, createJSONStorage, StateStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';

const isClient = typeof window !== 'undefined';

// Safe storage wrapper
const safeStorage: StateStorage = {
  getItem: async (name: string) => {
    if (!isClient) return null;
    try {
      return await AsyncStorage.getItem(name);
    } catch (e) {
      console.log('Storage getItem error:', e);
      return null;
    }
  },
  setItem: async (name: string, value: string) => {
    if (!isClient) return;
    try {
      await AsyncStorage.setItem(name, value);
    } catch (e) {
      console.log('Storage setItem error:', e);
    }
  },
  removeItem: async (name: string) => {
    if (!isClient) return;
    try {
      await AsyncStorage.removeItem(name);
    } catch (e) {
      console.log('Storage removeItem error:', e);
    }
  },
};

export interface CustomMix {
  id: string;
  name: string;
  channels: {
    presetId: string;
    volume: number;
  }[];
  createdAt: number;
  /**
   * Catalogue number for the "ND-M01" stamp, assigned once at creation and
   * never reused. Deriving it from list position would have renumbered every
   * mix below a deleted one, which makes it a row number wearing an
   * identifier's clothes — the exact complaint that got the intent codes
   * changed.
   *
   * Optional because mixes saved before this field existed do not have one;
   * the UI falls back to their position for those and they keep it as long as
   * nothing earlier is deleted. Not worth a migration for a stamp.
   */
  catalogNumber?: number;
}

export interface RecentlyPlayed {
  presetId: string;
  playedAt: number;
}

interface PresetsState {
  // Favorites
  favoriteIds: string[];

  // Custom mixes
  customMixes: CustomMix[];

  // Recently played
  recentlyPlayed: RecentlyPlayed[];

  /** Total seconds of playback, ever. A tape counter for the whole deck —
   *  the app kept a ten-item history and otherwise had no idea how much it
   *  had been used, which in a catalogue/tape world is the one number the
   *  metaphor was already promising. */
  listenedSeconds: number;
  /** How many times playback has been started. */
  sessionCount: number;

  // Actions
  addFavorite: (presetId: string) => void;
  removeFavorite: (presetId: string) => void;
  isFavorite: (presetId: string) => boolean;

  addCustomMix: (mix: Omit<CustomMix, 'id' | 'createdAt'>) => string;
  updateCustomMix: (id: string, mix: Partial<Omit<CustomMix, 'id' | 'createdAt'>>) => void;
  deleteCustomMix: (id: string) => void;

  addRecentlyPlayed: (presetId: string) => void;
  clearRecentlyPlayed: () => void;
  /** Most recent listening stretch; pauses under 30 minutes don't split it. */
  lastSession: { endedAt: number; seconds: number } | null;
  recordListening: (seconds: number) => void;
  recordSessionStart: () => void;
  /** In-app review prompts shown so far, and when the last one was. */
  reviewAskCount: number;
  reviewAskedAt: number | null;
  markReviewAsked: (at: number) => void;

  reset: () => void;
}

const MAX_RECENTLY_PLAYED = 10;

const initialState = {
  lastSession: null as { endedAt: number; seconds: number } | null,
  favoriteIds: [],
  customMixes: [],
  listenedSeconds: 0,
  sessionCount: 0,
  recentlyPlayed: [],
  reviewAskCount: 0,
  reviewAskedAt: null as number | null,
};

export const usePresetsStore = create<PresetsState>()(
  persist(
    (set, get) => ({
      ...initialState,

      addFavorite: (presetId) =>
        set((state) => ({
          favoriteIds: state.favoriteIds.includes(presetId)
            ? state.favoriteIds
            : [...state.favoriteIds, presetId],
        })),

      removeFavorite: (presetId) =>
        set((state) => ({
          favoriteIds: state.favoriteIds.filter((id) => id !== presetId),
        })),

      isFavorite: (presetId) => get().favoriteIds.includes(presetId),

      addCustomMix: (mix) => {
        const id = `mix-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
        set((state) => ({
          customMixes: [
            ...state.customMixes,
            {
              ...mix,
              id,
              createdAt: Date.now(),
              catalogNumber:
                state.customMixes.reduce(
                  (highest, m) => Math.max(highest, m.catalogNumber ?? 0),
                  state.customMixes.length
                ) + 1,
            },
          ],
        }));
        return id;
      },

      updateCustomMix: (id, updates) =>
        set((state) => ({
          customMixes: state.customMixes.map((mix) =>
            mix.id === id ? { ...mix, ...updates } : mix
          ),
        })),

      deleteCustomMix: (id) =>
        set((state) => ({
          customMixes: state.customMixes.filter((mix) => mix.id !== id),
        })),

      addRecentlyPlayed: (presetId) =>
        set((state) => {
          // Remove if already exists
          const filtered = state.recentlyPlayed.filter((r) => r.presetId !== presetId);

          // Add to beginning
          const updated = [{ presetId, playedAt: Date.now() }, ...filtered];

          // Keep only last N items
          return {
            recentlyPlayed: updated.slice(0, MAX_RECENTLY_PLAYED),
          };
        }),

      clearRecentlyPlayed: () => set({ recentlyPlayed: [] }),

      recordListening: (seconds) =>
        set((state) => {
          const now = Date.now();
          const added = Math.max(0, seconds);
          const previous = state.lastSession;
          const continues = previous && now - seconds * 1000 - previous.endedAt < 30 * 60 * 1000;
          return {
            listenedSeconds: state.listenedSeconds + added,
            lastSession: { endedAt: now, seconds: added + (continues ? previous.seconds : 0) },
          };
        }),

      recordSessionStart: () =>
        set((state) => ({ sessionCount: state.sessionCount + 1 })),

      markReviewAsked: (at) =>
        set((state) => ({ reviewAskCount: state.reviewAskCount + 1, reviewAskedAt: at })),

      reset: () => set(initialState),
    }),
    {
      name: 'neurosound-presets',
      storage: createJSONStorage(() => safeStorage),
    }
  )
);
