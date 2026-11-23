import type { CalendarType } from './dates';

export type HomeTheme = 'lavender' | 'mint' | 'rose' | 'sky' | 'sand' | 'custom';

export type UserPreferences = {
  calendar: CalendarType;
  /** Percentage of the handwriting page reserved for the ink canvas. */
  inkWritingPercent?: number;
  /** Pastel appearance of the notebook bookshelf/home panel. */
  homeTheme?: HomeTheme;
  homeBackgroundColor?: string;
  /** Screen-only tint for the writing sheet; exports always remain white. */
  paperColor?: string;
  /** Preferred language for handwriting recognition. */
  inkLanguage?: 'fa' | 'en-US';
  savedAt: string;
};

const STORAGE_KEY = 'daftar-electronic-user-preferences';
const DEFAULT_HOME_THEME: HomeTheme = 'lavender';

export function getUserPreferences(): UserPreferences | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<UserPreferences>;
    if (value.calendar !== 'persian' && value.calendar !== 'gregorian' && value.calendar !== 'islamic') return null;
    const rawPercent = Number(value.inkWritingPercent);
    const inkWritingPercent = Number.isFinite(rawPercent) ? Math.min(90, Math.max(50, rawPercent)) : 75;
    const homeTheme: HomeTheme = value.homeTheme === 'mint' || value.homeTheme === 'rose' || value.homeTheme === 'sky' || value.homeTheme === 'sand' || value.homeTheme === 'lavender' || value.homeTheme === 'custom'
      ? value.homeTheme
      : DEFAULT_HOME_THEME;
    const homeBackgroundColor = typeof value.homeBackgroundColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.homeBackgroundColor) ? value.homeBackgroundColor : '#f0edff';
    const paperColor = typeof value.paperColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.paperColor) ? value.paperColor : '#fffefa';
    return {
      calendar: value.calendar,
      inkWritingPercent,
      homeTheme,
      homeBackgroundColor,
      paperColor,
      inkLanguage: value.inkLanguage === 'en-US' ? 'en-US' : 'fa',
      savedAt: typeof value.savedAt === 'string' ? value.savedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

/** Merge preferences so changing one option never resets the others. */
export function saveUserPreferences(preferences: UserPreferences) {
  if (typeof window === 'undefined') return;
  const existing = getUserPreferences();
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...existing, ...preferences }));
}
