import { StyleSheet, Platform } from 'react-native';

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '').trim();
  const full = clean.length === 3
    ? clean.split('').map((ch) => ch + ch).join('')
    : clean;
  if (full.length !== 6) return `rgba(59, 130, 246, ${alpha})`;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  if ([r, g, b].some((n) => Number.isNaN(n))) return `rgba(59, 130, 246, ${alpha})`;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export const lightColors = {
  bg: '#f5f6f8',
  bgGradient: ['#f5f6f8', '#f7f8fa', '#f3f4f6'] as readonly [string, string, ...string[]],
  panel: '#ffffff',
  card: 'rgba(255, 255, 255, 0.86)',
  card2: 'rgba(15, 23, 42, 0.045)',
  stroke: 'rgba(15, 23, 42, 0.08)',
  strokeStrong: 'rgba(0, 82, 255, 0.30)',
  text: '#10141c',
  muted: '#5c6472',
  faint: '#626b79',
  primary: '#0052ff',
  primary2: '#2563eb',
  primaryInk: '#ffffff',
  good: '#059669',
  warn: '#d97706',
  bad: '#dc2626',
  inputBg: 'rgba(15, 23, 42, 0.035)',
  composerBg: 'rgba(255, 255, 255, 0.82)',
  topBarBg: 'rgba(245, 246, 248, 0.78)',
  drawerBg: 'rgba(248, 249, 251, 0.86)',
  bubbleUser: 'rgba(15, 23, 42, 0.065)',
  bubbleAssistant: 'rgba(255, 255, 255, 0.84)',
  iconBtnBg: 'rgba(15, 23, 42, 0.04)',
  tabBarBg: 'rgba(255, 255, 255, 0.80)',
  modalBg: 'rgba(255, 255, 255, 0.90)',
  scrim: 'rgba(15, 23, 42, 0.28)',
  pillBg: 'rgba(15, 23, 42, 0.04)',
};

export const darkColors = {
  bg: '#0b0d11',
  bgGradient: ['#0b0d11', '#0c0f14', '#0b0d11'] as readonly [string, string, ...string[]],
  panel: '#12151c',
  card: 'rgba(255, 255, 255, 0.032)',
  card2: 'rgba(255, 255, 255, 0.055)',
  stroke: 'rgba(255, 255, 255, 0.075)',
  strokeStrong: 'rgba(96, 165, 250, 0.42)',
  text: '#f2f4f8',
  muted: '#98a2b3',
  faint: '#7c879b',
  primary: '#3b82f6',
  primary2: '#60a5fa',
  primaryInk: '#ffffff',
  good: '#10b981',
  warn: '#f59e0b',
  bad: '#ef4444',
  inputBg: 'rgba(255, 255, 255, 0.045)',
  composerBg: 'rgba(19, 22, 29, 0.78)',
  topBarBg: 'rgba(11, 13, 17, 0.76)',
  drawerBg: 'rgba(14, 16, 22, 0.84)',
  bubbleUser: 'rgba(255, 255, 255, 0.075)',
  bubbleAssistant: 'rgba(255, 255, 255, 0.032)',
  iconBtnBg: 'rgba(255, 255, 255, 0.05)',
  tabBarBg: 'rgba(18, 21, 28, 0.76)',
  modalBg: 'rgba(19, 22, 30, 0.88)',
  scrim: 'rgba(0, 0, 0, 0.56)',
  pillBg: 'rgba(255, 255, 255, 0.05)',
};

export type ThemeColors = typeof lightColors;

export type ThemePresetId =
  | 'hermes'
  | 'lime'
  | 'blush'
  | 'lagoon'
  | 'neon'
  | 'ember'
  | 'horizon'
  | 'ultraviolet';

export interface ThemePresetMeta {
  id: ThemePresetId;
  name: string;
  tag: string;
  stops: [string, string, string, string];
}

export const THEME_PRESETS: ThemePresetMeta[] = [
  { id: 'hermes', name: 'Hermes', tag: 'Default', stops: ['#0B0D11', '#141821', '#3B82F6', '#F2F4F8'] },
  { id: 'lime', name: 'Lime', tag: 'Acid', stops: ['#0B0C0A', '#1B2410', '#C9F31D', '#EEF4DE'] },
  { id: 'blush', name: 'Blush', tag: 'Pearl', stops: ['#10111A', '#262A44', '#4096E4', '#F5A6E6'] },
  { id: 'lagoon', name: 'Lagoon', tag: 'Ocean', stops: ['#070D14', '#0A2538', '#00B4D8', '#D8F3F8'] },
  { id: 'neon', name: 'Neon', tag: 'Cyber', stops: ['#0B0B10', '#1B1430', '#22D3EE', '#EC4899'] },
  { id: 'ember', name: 'Ember', tag: 'Ember', stops: ['#100A09', '#2A140E', '#F97316', '#FDE9D6'] },
  { id: 'horizon', name: 'Horizon', tag: 'Dusk', stops: ['#0B0E13', '#15253A', '#3B82F6', '#EFC794'] },
  { id: 'ultraviolet', name: 'Ultraviolet', tag: 'Orchid', stops: ['#0E0A14', '#26143D', '#A855F7', '#E551C2'] },
];

// Restrained top horizon washes only — zero floating neon blobs
const LIQUID_ORBS: Record<ThemePresetId, { dark: readonly [string, string, string, string]; light: readonly [string, string, string, string] }> = {
  hermes: {
    dark: ['rgba(59, 130, 246, 0.11)', 'rgba(148, 163, 184, 0.05)', 'transparent', 'transparent'],
    light: ['rgba(0, 82, 255, 0.055)', 'rgba(15, 23, 42, 0.025)', 'transparent', 'transparent'],
  },
  lime: {
    dark: ['rgba(163, 230, 53, 0.10)', 'rgba(20, 83, 45, 0.07)', 'transparent', 'transparent'],
    light: ['rgba(132, 204, 22, 0.10)', 'rgba(15, 23, 42, 0.02)', 'transparent', 'transparent'],
  },
  blush: {
    dark: ['rgba(245, 166, 230, 0.10)', 'rgba(64, 150, 228, 0.07)', 'transparent', 'transparent'],
    light: ['rgba(245, 166, 230, 0.12)', 'rgba(66, 80, 216, 0.04)', 'transparent', 'transparent'],
  },
  lagoon: {
    dark: ['rgba(0, 180, 216, 0.12)', 'rgba(0, 119, 182, 0.08)', 'transparent', 'transparent'],
    light: ['rgba(0, 180, 216, 0.09)', 'rgba(0, 119, 182, 0.03)', 'transparent', 'transparent'],
  },
  neon: {
    dark: ['rgba(34, 211, 238, 0.11)', 'rgba(236, 72, 153, 0.06)', 'transparent', 'transparent'],
    light: ['rgba(124, 58, 237, 0.07)', 'rgba(34, 211, 238, 0.04)', 'transparent', 'transparent'],
  },
  ember: {
    dark: ['rgba(249, 115, 22, 0.12)', 'rgba(153, 27, 27, 0.08)', 'transparent', 'transparent'],
    light: ['rgba(249, 115, 22, 0.09)', 'rgba(184, 18, 8, 0.03)', 'transparent', 'transparent'],
  },
  horizon: {
    dark: ['rgba(59, 130, 246, 0.11)', 'rgba(239, 199, 148, 0.06)', 'transparent', 'transparent'],
    light: ['rgba(239, 199, 148, 0.14)', 'rgba(47, 143, 216, 0.05)', 'transparent', 'transparent'],
  },
  ultraviolet: {
    dark: ['rgba(168, 85, 247, 0.12)', 'rgba(229, 81, 194, 0.07)', 'transparent', 'transparent'],
    light: ['rgba(168, 85, 247, 0.08)', 'rgba(229, 81, 194, 0.04)', 'transparent', 'transparent'],
  },
};

export function getThemeLiquidOrbs(preset: ThemePresetId, isDark: boolean): readonly [string, string, string, string] {
  return LIQUID_ORBS[preset][isDark ? 'dark' : 'light'];
}

export function isValidThemePreset(val: string | null | undefined): val is ThemePresetId {
  return THEME_PRESETS.some((p) => p.id === val);
}

const PRESET_OVERRIDES: Record<Exclude<ThemePresetId, 'hermes'>, { dark: Partial<ThemeColors>; light: Partial<ThemeColors> }> = {
  lime: {
    dark: {
      bg: '#0b0c0a',
      bgGradient: ['#0b0c0a', '#0f120b', '#0b0c0a'],
      panel: '#121510',
      card: 'rgba(255, 255, 255, 0.032)',
      card2: 'rgba(201, 243, 29, 0.09)',
      stroke: 'rgba(246, 255, 217, 0.085)',
      strokeStrong: 'rgba(201, 243, 29, 0.42)',
      text: '#f3f7e8',
      muted: '#a3ae8f',
      faint: '#7c866b',
      primary: '#c9f31d',
      primary2: '#d9fa52',
      primaryInk: '#0b0c0a',
      inputBg: 'rgba(255, 255, 255, 0.045)',
      composerBg: 'rgba(18, 21, 16, 0.80)',
      topBarBg: 'rgba(11, 12, 10, 0.78)',
      drawerBg: 'rgba(13, 15, 11, 0.86)',
      bubbleUser: 'rgba(201, 243, 29, 0.12)',
      bubbleAssistant: 'rgba(255, 255, 255, 0.032)',
      tabBarBg: 'rgba(17, 20, 15, 0.78)',
      modalBg: 'rgba(18, 21, 16, 0.90)',
    },
    light: {
      bg: '#f5f7ee',
      bgGradient: ['#f5f7ee', '#f6f8f1', '#f3f5ec'],
      primary: '#3f5900',
      primary2: '#557500',
      primaryInk: '#f6ffd9',
      strokeStrong: 'rgba(63, 89, 0, 0.34)',
      card2: 'rgba(63, 89, 0, 0.065)',
      bubbleUser: 'rgba(201, 243, 29, 0.22)',
      topBarBg: 'rgba(245, 247, 238, 0.80)',
      drawerBg: 'rgba(246, 248, 240, 0.88)',
    },
  },
  blush: {
    dark: {
      bg: '#0c0d13',
      bgGradient: ['#0c0d13', '#10121b', '#0c0d13'],
      panel: '#141620',
      card: 'rgba(255, 255, 255, 0.032)',
      card2: 'rgba(245, 166, 230, 0.09)',
      stroke: 'rgba(235, 240, 255, 0.085)',
      strokeStrong: 'rgba(245, 166, 230, 0.42)',
      text: '#f3f4f8',
      muted: '#9da5bb',
      faint: '#7c849b',
      primary: '#f5a6e6',
      primary2: '#60a5fa',
      primaryInk: '#12101d',
      composerBg: 'rgba(20, 22, 32, 0.80)',
      topBarBg: 'rgba(12, 13, 19, 0.78)',
      drawerBg: 'rgba(14, 15, 22, 0.86)',
      bubbleUser: 'rgba(245, 166, 230, 0.11)',
      tabBarBg: 'rgba(19, 21, 30, 0.78)',
      modalBg: 'rgba(20, 22, 32, 0.90)',
    },
    light: {
      bg: '#f5f5f9',
      bgGradient: ['#f5f5f9', '#f7f5f8', '#f3f4f8'],
      primary: '#4250d8',
      primary2: '#4096e4',
      primaryInk: '#ffffff',
      strokeStrong: 'rgba(66, 80, 216, 0.34)',
      card2: 'rgba(66, 80, 216, 0.065)',
      bubbleUser: 'rgba(66, 80, 216, 0.09)',
      topBarBg: 'rgba(245, 245, 249, 0.80)',
      drawerBg: 'rgba(247, 247, 251, 0.88)',
    },
  },
  lagoon: {
    dark: {
      bg: '#080c12',
      bgGradient: ['#080c12', '#0a121b', '#080c12'],
      panel: '#0f1620',
      card: 'rgba(255, 255, 255, 0.032)',
      card2: 'rgba(0, 180, 216, 0.10)',
      stroke: 'rgba(216, 243, 248, 0.09)',
      strokeStrong: 'rgba(0, 180, 216, 0.45)',
      text: '#eef8fb',
      muted: '#8fb4c4',
      faint: '#668b9d',
      primary: '#00b4d8',
      primary2: '#48cae4',
      primaryInk: '#041220',
      composerBg: 'rgba(14, 21, 30, 0.80)',
      topBarBg: 'rgba(8, 12, 18, 0.78)',
      drawerBg: 'rgba(10, 15, 22, 0.86)',
      bubbleUser: 'rgba(0, 180, 216, 0.12)',
      tabBarBg: 'rgba(13, 20, 29, 0.78)',
      modalBg: 'rgba(14, 21, 30, 0.90)',
    },
    light: {
      bg: '#f2f7f9',
      bgGradient: ['#f2f7f9', '#f4f9fb', '#eef5f7'],
      primary: '#0077b6',
      primary2: '#00b4d8',
      primaryInk: '#ffffff',
      strokeStrong: 'rgba(0, 119, 182, 0.34)',
      card2: 'rgba(0, 119, 182, 0.065)',
      bubbleUser: 'rgba(0, 180, 216, 0.11)',
      topBarBg: 'rgba(242, 247, 249, 0.80)',
      drawerBg: 'rgba(244, 249, 251, 0.88)',
    },
  },
  neon: {
    dark: {
      bg: '#0b0b10',
      bgGradient: ['#0b0b10', '#100f18', '#0b0b10'],
      panel: '#14131d',
      card: 'rgba(255, 255, 255, 0.032)',
      card2: 'rgba(34, 211, 238, 0.09)',
      stroke: 'rgba(242, 245, 255, 0.085)',
      strokeStrong: 'rgba(34, 211, 238, 0.44)',
      text: '#f3f4f8',
      muted: '#9e9cb5',
      faint: '#807e99',
      primary: '#22d3ee',
      primary2: '#ec4899',
      primaryInk: '#09090d',
      composerBg: 'rgba(19, 18, 28, 0.80)',
      topBarBg: 'rgba(11, 11, 16, 0.78)',
      drawerBg: 'rgba(13, 12, 20, 0.86)',
      bubbleUser: 'rgba(34, 211, 238, 0.10)',
      tabBarBg: 'rgba(18, 17, 26, 0.78)',
      modalBg: 'rgba(19, 18, 28, 0.90)',
    },
    light: {
      bg: '#f6f5f9',
      bgGradient: ['#f6f5f9', '#f8f6fa', '#f3f3f8'],
      primary: '#6d28d9',
      primary2: '#db2777',
      primaryInk: '#ffffff',
      strokeStrong: 'rgba(109, 40, 217, 0.34)',
      card2: 'rgba(109, 40, 217, 0.06)',
      bubbleUser: 'rgba(109, 40, 217, 0.08)',
      topBarBg: 'rgba(246, 245, 249, 0.80)',
      drawerBg: 'rgba(248, 247, 251, 0.88)',
    },
  },
  ember: {
    dark: {
      bg: '#0e0a09',
      bgGradient: ['#0e0a09', '#160f0c', '#0e0a09'],
      panel: '#1a120f',
      card: 'rgba(255, 255, 255, 0.032)',
      card2: 'rgba(249, 115, 22, 0.10)',
      stroke: 'rgba(253, 233, 214, 0.09)',
      strokeStrong: 'rgba(249, 115, 22, 0.44)',
      text: '#f8f0e8',
      muted: '#b59d90',
      faint: '#917a6d',
      primary: '#f97316',
      primary2: '#fb923c',
      primaryInk: '#160904',
      composerBg: 'rgba(24, 17, 14, 0.80)',
      topBarBg: 'rgba(14, 10, 9, 0.78)',
      drawerBg: 'rgba(18, 12, 10, 0.86)',
      bubbleUser: 'rgba(249, 115, 22, 0.12)',
      tabBarBg: 'rgba(22, 15, 13, 0.78)',
      modalBg: 'rgba(24, 17, 14, 0.90)',
    },
    light: {
      bg: '#f8f4f0',
      bgGradient: ['#f8f4f0', '#faf6f2', '#f4efe9'],
      primary: '#c2410c',
      primary2: '#ea580c',
      primaryInk: '#ffffff',
      strokeStrong: 'rgba(194, 65, 12, 0.34)',
      card2: 'rgba(194, 65, 12, 0.065)',
      bubbleUser: 'rgba(249, 115, 22, 0.12)',
      topBarBg: 'rgba(248, 244, 240, 0.80)',
      drawerBg: 'rgba(250, 246, 242, 0.88)',
    },
  },
  horizon: {
    dark: {
      bg: '#0b0e13',
      bgGradient: ['#0b0e13', '#101620', '#0b0e13'],
      panel: '#131924',
      card: 'rgba(255, 255, 255, 0.032)',
      card2: 'rgba(239, 199, 148, 0.09)',
      stroke: 'rgba(239, 199, 148, 0.09)',
      strokeStrong: 'rgba(239, 199, 148, 0.42)',
      text: '#f5f2ec',
      muted: '#9ea9b8',
      faint: '#7b8697',
      primary: '#efc794',
      primary2: '#60a5fa',
      primaryInk: '#0b0e13',
      composerBg: 'rgba(18, 23, 32, 0.80)',
      topBarBg: 'rgba(11, 14, 19, 0.78)',
      drawerBg: 'rgba(13, 17, 24, 0.86)',
      bubbleUser: 'rgba(239, 199, 148, 0.11)',
      tabBarBg: 'rgba(17, 22, 30, 0.78)',
      modalBg: 'rgba(18, 23, 32, 0.90)',
    },
    light: {
      bg: '#f7f4ef',
      bgGradient: ['#f7f4ef', '#f8f6f2', '#f2efe9'],
      primary: '#0c3a78',
      primary2: '#2f8fd8',
      primaryInk: '#ffffff',
      strokeStrong: 'rgba(12, 58, 120, 0.34)',
      card2: 'rgba(12, 58, 120, 0.06)',
      bubbleUser: 'rgba(47, 143, 216, 0.10)',
      topBarBg: 'rgba(247, 244, 239, 0.80)',
      drawerBg: 'rgba(249, 246, 242, 0.88)',
    },
  },
  ultraviolet: {
    dark: {
      bg: '#0d0a12',
      bgGradient: ['#0d0a12', '#140f1d', '#0d0a12'],
      panel: '#181222',
      card: 'rgba(255, 255, 255, 0.032)',
      card2: 'rgba(168, 85, 247, 0.10)',
      stroke: 'rgba(245, 235, 255, 0.09)',
      strokeStrong: 'rgba(229, 81, 194, 0.44)',
      text: '#f5f0fa',
      muted: '#aa9cb8',
      faint: '#877996',
      primary: '#e551c2',
      primary2: '#b26af8',
      primaryInk: '#14081e',
      composerBg: 'rgba(22, 16, 32, 0.80)',
      topBarBg: 'rgba(13, 10, 18, 0.78)',
      drawerBg: 'rgba(16, 12, 23, 0.86)',
      bubbleUser: 'rgba(229, 81, 194, 0.11)',
      tabBarBg: 'rgba(20, 15, 30, 0.78)',
      modalBg: 'rgba(22, 16, 32, 0.90)',
    },
    light: {
      bg: '#f7f4fa',
      bgGradient: ['#f7f4fa', '#f9f6fb', '#f3eff7'],
      primary: '#6d28d9',
      primary2: '#c026d3',
      primaryInk: '#ffffff',
      strokeStrong: 'rgba(109, 40, 217, 0.34)',
      card2: 'rgba(109, 40, 217, 0.06)',
      bubbleUser: 'rgba(168, 85, 247, 0.10)',
      topBarBg: 'rgba(247, 244, 250, 0.80)',
      drawerBg: 'rgba(249, 246, 252, 0.88)',
    },
  },
};

export function getThemeColors(preset: ThemePresetId, isDark: boolean): ThemeColors {
  const base = isDark ? darkColors : lightColors;
  if (preset === 'hermes') return base;
  const ov = PRESET_OVERRIDES[preset][isDark ? 'dark' : 'light'];
  return { ...base, ...ov };
}

/** Solid color matching the floating navbar pill (used for top title bar, html, and PWA theme-color). */
export function getThemeChromeColor(preset: ThemePresetId, isDark: boolean): string {
  if (!isDark) return '#fcfcfd';
  const c = getThemeColors(preset, true);
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(c.tabBarBg);
  if (!m) return c.panel;
  const toHex = (n: string) => Math.max(0, Math.min(255, parseInt(n, 10))).toString(16).padStart(2, '0');
  return `#${toHex(m[1])}${toHex(m[2])}${toHex(m[3])}`;
}

// One disciplined concentric radius scale
export const radius = { sm: 8, md: 11, lg: 16, xl: 22 };

export const shadow = {
  shadowColor: '#000000', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.14, shadowRadius: 20, elevation: 6
};

export const colors = lightColors;

export function createStyles(c: ThemeColors, isDark: boolean, isDesktop = false) {
  const hairline = isDark ? 'rgba(255, 255, 255, 0.065)' : 'rgba(15, 23, 42, 0.065)';
  const tonalFill = isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(15, 23, 42, 0.036)';
  const tonalHover = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.065)';
  const primaryTint = hexToRgba(c.primary, isDark ? 0.14 : 0.09);
  const primaryTintSoft = hexToRgba(c.primary, isDark ? 0.10 : 0.07);
  const primaryBorder = hexToRgba(c.primary, isDark ? 0.30 : 0.22);
  // Keep #3b82f6 for text/icons (5.29:1 on #0b0d11) while solid white-ink buttons use #2563eb (5.17:1 AA).
  const primaryBtnBg = isDark && c.primary.toLowerCase() === '#3b82f6' ? '#2563eb' : c.primary;
  // Solid navbar-matched color for the top title bar & chat header so they sync cleanly with the bottom navbar and cutout.
  const navHexMatch = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(c.tabBarBg);
  const chromeBg = !isDark
    ? '#fcfcfd'
    : (navHexMatch
        ? `#${[navHexMatch[1], navHexMatch[2], navHexMatch[3]].map((n) => Math.max(0, Math.min(255, parseInt(n, 10))).toString(16).padStart(2, '0')).join('')}`
        : c.panel);

  // Smoked glass reserved for floating chrome ONLY (dock, composer, modals, bars)
  const chromeGlassWeb = Platform.OS === 'web'
    ? ({
        backdropFilter: 'blur(28px) saturate(160%)',
        WebkitBackdropFilter: 'blur(28px) saturate(160%)',
      } as any)
    : {};

  // Quiet single-pixel top catchlight for cards — zero drop-shadow soup
  const cardSurfaceWeb = Platform.OS === 'web'
    ? ({
        boxShadow: isDark
          ? 'inset 0 1px 0 rgba(255, 255, 255, 0.05)'
          : '0 1px 2px rgba(15, 23, 42, 0.04)',
      } as any)
    : {};

  // Real elevation strictly for floating vessels above scrolling content
  const floatingChromeWeb = Platform.OS === 'web'
    ? ({
        boxShadow: isDark
          ? '0 12px 32px rgba(0, 0, 0, 0.44), 0 2px 6px rgba(0, 0, 0, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.10)'
          : '0 10px 28px rgba(15, 23, 42, 0.09), 0 1px 3px rgba(15, 23, 42, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.94)',
      } as any)
    : shadow;

  const sheetWeb = Platform.OS === 'web'
    ? ({
        boxShadow: isDark
          ? '0 -12px 40px rgba(0, 0, 0, 0.52), inset 0 1px 0 rgba(255, 255, 255, 0.10)'
          : '0 -10px 36px rgba(15, 23, 42, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.96)',
      } as any)
    : shadow;

  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: c.bg, overflow: 'hidden' },
    root: { flex: 1, zIndex: 1 },
    fill: { flex: 1 },
    body: { flex: 1 },
    header: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    eyebrow: { color: c.primary2, fontSize: 10.5, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 1.0 },
    title: { color: c.text, fontSize: 26, fontWeight: '700', letterSpacing: -0.7 },
    pill: { flexDirection:'row', gap:7, alignItems:'center', borderWidth:1, borderColor: c.stroke, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: c.pillBg, maxWidth: 170 },
    pillGood:{borderColor:hexToRgba(c.good, 0.35)},
    pillBad:{borderColor:hexToRgba(c.bad, 0.35)},
    pillText:{color:c.text,fontSize:11,fontWeight:'600'},
    dot:{width:7,height:7,borderRadius:99},
    screen: {
      paddingHorizontal: 16,
      paddingTop: 16,
      paddingBottom: isDesktop ? 48 : 28,
      gap: 18,
      ...(isDesktop ? { maxWidth: 820, width: '100%' as any, alignSelf: 'center' as any, paddingHorizontal: 24, paddingTop: 22 } : {}),
    },
    card: { backgroundColor: c.card, borderWidth: 1, borderColor: c.stroke, borderRadius: radius.lg, padding: 18, gap: 14, ...cardSurfaceWeb },
    sectionTitle: { color: c.text, fontSize: 14, fontWeight: '600', letterSpacing: -0.2 },
    muted: { color: c.muted, fontSize: 12, lineHeight: 17.5 },
    mutedCenter: { color: c.muted, fontSize: 12, lineHeight: 17.5, textAlign: 'center' },
    text: { color: c.text, fontSize: 13.5, lineHeight: 20.5 },
    error: { color: c.bad, fontWeight: '600', fontSize: 12 },
    errorInline: { color: c.bad, fontWeight: '600', fontSize: 12, paddingHorizontal: 14, paddingBottom: 6 },
    success: { color: c.good, fontWeight: '600', fontSize: 12 },
    label: { color: c.muted, fontSize: 10.5, fontWeight: '600', letterSpacing: 0.2 },
    input: { backgroundColor: c.inputBg, borderWidth: 1, borderColor: c.stroke, borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 10, color: c.text, fontSize: 13.5, minHeight: 40 },
    row: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
    rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
    button: { backgroundColor: primaryBtnBg, paddingHorizontal: 14, paddingVertical: 9.5, borderRadius: radius.md, flexDirection: 'row', alignItems: 'center', gap: 6, justifyContent: 'center' },
    buttonSecondary: { backgroundColor: tonalFill, borderWidth: 1, borderColor: c.stroke },
    buttonText: { color: c.primaryInk, fontSize: 12, fontWeight: '600' },
    buttonSecondaryText: { color: c.text },
    divider: { height: 1, backgroundColor: hairline, marginVertical: 4 },
    miniPill: { borderWidth: 1, borderColor: c.stroke, borderRadius: radius.sm, paddingHorizontal: 10, paddingVertical: 5.5, backgroundColor: tonalFill },
    miniPillActive: { backgroundColor: primaryTint, borderColor: primaryBorder },
    miniPillText: { color: c.text, fontSize: 11, fontWeight: '600' },
    code: { fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }), color: c.text, backgroundColor: tonalFill, borderRadius: radius.md, padding: 12, overflow: 'hidden', fontSize: 11.5, lineHeight: 17 },
    listItem: { borderWidth: 1, borderColor: c.stroke, backgroundColor: c.card, borderRadius: radius.md, paddingHorizontal: 13, paddingVertical: 11, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
    selected: { borderColor: primaryBorder, backgroundColor: primaryTintSoft },
    listTitle: { color: c.text, fontSize: 13.5, fontWeight: '600', letterSpacing: -0.1 },
    listSub: { color: c.muted, fontSize: 11.5, lineHeight: 16, marginTop: 1.5 },
    toggle: {
      width: 40,
      height: 22,
      borderRadius: 999,
      backgroundColor: isDark ? 'rgba(255,255,255,0.14)' : 'rgba(15,23,42,0.14)',
      padding: 2,
      justifyContent: 'center',
      ...(Platform.OS === 'web' ? ({ transition: 'background-color 200ms ease' } as any) : {}),
    },
    toggleOn: { backgroundColor: primaryBtnBg },
    knob: {
      width: 18,
      height: 18,
      borderRadius: 99,
      backgroundColor: '#ffffff',
      ...(Platform.OS === 'web' ? ({ transition: 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)' } as any) : {}),
    },
    knobOn: { transform: [{ translateX: 18 }] },
    loading: { borderWidth: 1, borderColor: c.stroke, backgroundColor: c.card, borderRadius: radius.lg, padding: 22, gap: 10, alignItems: 'center', justifyContent: 'center', ...cardSurfaceWeb },
    chatRoot: { flex: 1 },
    // Floating frosted-glass capsule matching composerDock & bottom tab bar (aligned to content edges)
    chatTopBar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: 12,
      paddingVertical: 8,
      marginTop: isDesktop ? 14 : 10,
      marginBottom: 4,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: hairline,
      backgroundColor: c.composerBg,
      zIndex: 10,
      ...(Platform.OS === 'web'
        ? (isDesktop
            ? ({ width: 'calc(100% - 48px)', maxWidth: 820, alignSelf: 'center' } as any)
            : ({ marginHorizontal: 14 } as any))
        : { marginHorizontal: 14 }),
      ...floatingChromeWeb,
      ...chromeGlassWeb,
    },
    iconButton: { width: 32, height: 32, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent' },
    iconButtonHover: { backgroundColor: tonalHover },
    chatTitle: { color: c.text, fontSize: 14, fontWeight: '600', flexShrink: 1, letterSpacing: -0.15 },
    chatTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1, maxWidth: '100%' },
    deleteDangerBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 8.5, borderRadius: radius.md, borderWidth: 1, borderColor: hexToRgba(c.bad, 0.28), backgroundColor: hexToRgba(c.bad, isDark ? 0.12 : 0.06) },
    deleteDangerText: { color: c.bad, fontSize: 12, fontWeight: '600' },
    modalCenterWrap: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 16 },
    renameModal: { width: '100%', maxWidth: 420, backgroundColor: c.modalBg, borderRadius: radius.xl, borderWidth: 1, borderColor: c.stroke, padding: 18, gap: 12, ...sheetWeb, ...chromeGlassWeb },
    slashPalette: { marginHorizontal: 14, marginBottom: 6, backgroundColor: c.modalBg, borderWidth: 1, borderColor: c.stroke, borderRadius: radius.lg, overflow: 'hidden', ...floatingChromeWeb, ...chromeGlassWeb },
    slashRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 13, paddingVertical: 10, borderTopWidth: 1, borderColor: hairline },
    slashName: { color: c.primary, fontWeight: '600', fontSize: 12.5 },
    slashDesc: { color: c.muted, fontSize: 11.5, flex: 1 },
    logText: { color: c.text, fontSize: 11.5, lineHeight: 17, fontFamily: Platform.select({ web: 'ui-monospace, SFMono-Regular, Menlo, monospace', default: 'monospace' }) as any },
    renameInput: { backgroundColor: c.inputBg, borderWidth: 1, borderColor: c.stroke, borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 10, color: c.text, fontSize: 13.5 },
    chatSub: { color: c.muted, fontSize: 11 },
    chatSubRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 1.5 },
    statusIndicatorDot: { width: 5.5, height: 5.5, borderRadius: 99 },
    statusIndicatorText: { fontSize: 10.5, fontWeight: '500', letterSpacing: 0.2 },
    loadEarlierWrap: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingVertical: 10, marginBottom: 6 },
    loadEarlierBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: tonalFill, borderRadius: 999, paddingHorizontal: 13, paddingVertical: 6.5 },
    loadEarlierText: { color: c.text, fontSize: 11.5, fontWeight: '500' },
    loadAllBtn: { paddingHorizontal: 8, paddingVertical: 6.5 },
    loadAllText: { color: c.muted, fontSize: 11, fontWeight: '500' },
    chatMessages: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 24, gap: 14, minHeight: '100%' },
    centerPane: { flex: 1, minHeight: 420, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 30 },
    attachmentBar: { backgroundColor: 'transparent', borderTopWidth: 1, borderColor: hairline, paddingVertical: 6 },
    attachmentScroll: { gap: 6, paddingHorizontal: 12, alignItems: 'center' },
    attachmentChip: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: tonalFill, borderRadius: radius.sm, paddingHorizontal: 9, paddingVertical: 4.5 },
    attachmentName: { color: c.text, fontSize: 11.5, fontWeight: '500', maxWidth: 140 },
    attachmentSize: { color: c.muted, fontSize: 10 },
    attachmentRemove: { width: 16, height: 16, borderRadius: 99, alignItems: 'center', justifyContent: 'center', backgroundColor: tonalHover, marginLeft: 2 },
    // Borderless ghost actions inside the single composer glass vessel
    attachBtn: { width: 34, height: 34, borderRadius: 99, alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent' },
    micBtn: { width: 34, height: 34, borderRadius: 99, alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent', userSelect: 'none' as any, ...(Platform.OS === 'web' ? { touchAction: 'none', userSelect: 'none' } : {}) as any },
    micBtnActive: { backgroundColor: hexToRgba(c.bad, 0.18), transform: [{ scale: 1.08 }] },
    // Single smoked-glass composer vessel — NO nested inner input border or pill soup
    composerDock: {
      borderWidth: 1,
      borderColor: hairline,
      borderRadius: 20,
      backgroundColor: c.composerBg,
      marginTop: 6,
      marginBottom: isDesktop ? 18 : 10,
      ...(Platform.OS === 'web'
        ? (isDesktop
            ? ({ width: 'calc(100% - 48px)', maxWidth: 820, alignSelf: 'center' } as any)
            : ({ marginHorizontal: 14 } as any))
        : { marginHorizontal: 14 }),
      ...floatingChromeWeb,
      ...chromeGlassWeb,
    },
    composerControlBar: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 10,
      paddingTop: 7,
      paddingBottom: 2,
      gap: 8,
    },
    composerModelPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: 'transparent',
      paddingHorizontal: 7,
      paddingVertical: 4,
      borderRadius: radius.sm,
      flexShrink: 1,
      maxWidth: 196,
    },
    composerModelPillText: {
      fontSize: 11.5,
      fontWeight: '600',
      color: c.text,
    },
    composerControlDivider: {
      width: 1,
      height: 12,
      backgroundColor: hairline,
      flexShrink: 0,
    },
    sessionMetricsBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 2,
      paddingVertical: 3,
    },
    sessionMetricsText: {
      fontSize: 11,
      fontWeight: '500',
      color: c.muted,
      fontFamily: Platform.select({
        web: '"JetBrains Mono", "Fira Code", ui-monospace, Menlo, Monaco, Consolas, monospace',
        default: 'monospace',
      }),
    },
    composerStopBtn: {
      marginLeft: 'auto',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: hexToRgba(c.bad, isDark ? 0.16 : 0.10),
      borderRadius: radius.sm,
      paddingHorizontal: 9,
      paddingVertical: 4,
    },
    composerStopText: {
      fontSize: 10.5,
      fontWeight: '600',
      color: c.bad,
      letterSpacing: 0.2,
    },
    chatSearchBar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 10,
      paddingVertical: 7,
      marginTop: 2,
      marginBottom: 4,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: hairline,
      backgroundColor: c.composerBg,
      zIndex: 9,
      ...(Platform.OS === 'web'
        ? (isDesktop
            ? ({ width: 'calc(100% - 48px)', maxWidth: 820, alignSelf: 'center' } as any)
            : ({ marginHorizontal: 14 } as any))
        : { marginHorizontal: 14 }),
      ...chromeGlassWeb,
    },
    chatSearchInputWrapper: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: c.inputBg,
      borderRadius: radius.md,
      paddingHorizontal: 11,
      paddingVertical: 6.5,
      gap: 7,
    },
    sidebarSearchWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: c.inputBg,
      borderRadius: radius.md,
      paddingHorizontal: 10,
      height: 36,
      gap: 7,
      flexShrink: 0,
    },
    chatSearchInput: {
      flex: 1,
      color: c.text,
      fontSize: 12.5,
      padding: 0,
      ...Platform.select({ web: { outlineStyle: 'none' } as any }),
    },
    chatSearchBadge: {
      backgroundColor: primaryTintSoft,
      paddingHorizontal: 7,
      paddingVertical: 2.5,
      borderRadius: 6,
    },
    chatSearchBadgeText: {
      fontSize: 10.5,
      fontWeight: '600',
      color: c.primary,
    },
    searchNavControls: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 2,
      backgroundColor: tonalFill,
      paddingLeft: 8,
      paddingRight: 3,
      paddingVertical: 2.5,
      borderRadius: radius.sm,
    },
    searchNavBtn: {
      width: 28,
      height: 28,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 6,
    },
    messageHighlight: {
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: primaryBorder,
      padding: 2,
    },
    messageHighlightActive: {
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: c.primary,
      backgroundColor: primaryTintSoft,
      padding: 3,
    },
    themeToggleBtn: { width: 32, height: 32, borderRadius: radius.sm, backgroundColor: 'transparent', alignItems: 'center', justifyContent: 'center' },
    composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 5, paddingHorizontal: 8, paddingTop: 2, paddingBottom: 8 },
    // Borderless transparent input so composerDock IS the single clean input vessel
    composerInput: {
      flex: 1,
      minHeight: 36,
      maxHeight: 120,
      height: 'auto' as any,
      backgroundColor: 'transparent',
      borderWidth: 0,
      paddingHorizontal: 6,
      paddingTop: Platform.OS === 'ios' ? 7 : 6.5,
      paddingBottom: Platform.OS === 'ios' ? 7 : 6.5,
      color: c.text,
      fontSize: 13.5,
      lineHeight: 20,
      ...(Platform.OS === 'web' ? { fieldSizing: 'content' } : {}),
    },
    composerInputFocused: {
      borderColor: 'transparent',
    },
    send: { backgroundColor: primaryBtnBg, borderRadius: 99, width: 34, height: 34, alignItems: 'center', justifyContent: 'center' },
    jumpLatestPill: {
      position: 'absolute',
      bottom: 14,
      alignSelf: 'center',
      zIndex: 20,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 13,
      paddingVertical: 7.5,
      borderRadius: 999,
      backgroundColor: c.modalBg,
      borderWidth: 1,
      borderColor: c.stroke,
      ...floatingChromeWeb,
      ...chromeGlassWeb,
    },
    messageWrap: { alignSelf: 'stretch', gap: 4, marginBottom: 2 },
    messageWrapUser: { alignItems: 'flex-end' },
    bubble: { borderRadius: radius.lg, paddingHorizontal: 14, paddingVertical: 11, gap: 5 },
    userBubble: {
      backgroundColor: c.bubbleUser,
      alignSelf: 'flex-end',
      maxWidth: '82%',
      borderBottomRightRadius: 5,
    },
    userBubbleText: { fontSize: 13.5, lineHeight: 20, color: c.text },
    // Borderless calm reading surface for assistant replies
    assistantBubble: {
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.026)' : 'rgba(255, 255, 255, 0.74)',
      alignSelf: 'flex-start',
      maxWidth: '96%',
      borderTopLeftRadius: 5,
      paddingHorizontal: 15,
      paddingVertical: 12,
      ...(Platform.OS === 'web' && !isDark
        ? ({ boxShadow: '0 1px 2px rgba(15, 23, 42, 0.03)' } as any)
        : {}),
    },
    bubbleRoleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    bubbleRole: { color: c.muted, fontSize: 10.5, fontWeight: '600', letterSpacing: 0.2 },
    drawerScrim: { ...StyleSheet.absoluteFillObject, backgroundColor: c.scrim, ...(Platform.OS === 'web' ? { backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)' } as any : {}) },
    drawer: { position: 'absolute', left: 0, top: 0, bottom: 0, width: '84%', maxWidth: 330, backgroundColor: c.drawerBg, borderRightWidth: 1, borderColor: c.stroke, paddingTop: 52, paddingHorizontal: 14, gap: 12, ...sheetWeb, ...chromeGlassWeb },
    drawerNavFooter: { borderTopWidth: 1, borderColor: hairline, paddingTop: 10, paddingBottom: 2 },
    drawerItem: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: radius.md, paddingHorizontal: 10, paddingVertical: 9.5, backgroundColor: 'transparent' },
    drawerItemSelected: { backgroundColor: tonalHover },
    drawerRenameBtn: { width: 32, height: 32, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent' },
    drawerFilterRow: { position: 'relative', flexDirection: 'row', gap: 3, padding: 3, borderRadius: radius.md, backgroundColor: tonalFill },
    drawerFilterPill: { flex: 1, zIndex: 1, borderRadius: radius.sm, paddingVertical: 7, alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent' },
    drawerFilterPillActive: { backgroundColor: isDark ? 'rgba(255,255,255,0.10)' : '#ffffff', ...(Platform.OS === 'web' ? { boxShadow: isDark ? 'none' : '0 1px 2px rgba(15,23,42,0.08)' } as any : {}) },
    drawerFilterText: { color: c.text, fontSize: 11.5, fontWeight: '600', ...(Platform.OS === 'web' ? ({ transition: 'color 200ms ease' } as any) : {}) },
    pulseFilterRow: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 4 },
    pulseFilterPill: { borderRadius: radius.sm, paddingHorizontal: 11, paddingVertical: 6.5, backgroundColor: tonalFill },
    pulseFilterPillActive: { backgroundColor: primaryTint },
    thinkingCard: { alignSelf: 'flex-start', maxWidth: '96%', backgroundColor: c.card, borderWidth: 1, borderColor: c.stroke, borderRadius: radius.lg, padding: 13, gap: 8, marginVertical: 3 },
    thinkingHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    thinkingHeaderLeft: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
    thinkingTitle: { color: c.text, fontSize: 12.5, fontWeight: '600' },
    thinkingTimer: { color: c.muted, fontSize: 10.5, fontWeight: '500', backgroundColor: tonalFill, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 },
    thinkingStepRow: { flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: tonalFill, borderRadius: radius.sm, paddingHorizontal: 10, paddingVertical: 6.5 },
    thinkingDot: { width: 5.5, height: 5.5, borderRadius: 99, backgroundColor: c.primary },
    thinkingStepText: { color: c.muted, fontSize: 11, fontWeight: '500', flex: 1, lineHeight: 15.5 },
    thinkingStreamBox: { maxHeight: 160, backgroundColor: isDark ? 'rgba(0,0,0,0.22)' : 'rgba(15,23,42,0.03)', borderLeftWidth: 2, borderLeftColor: primaryBorder, borderRadius: 4, paddingHorizontal: 10, paddingVertical: 8 },
    thinkingStreamText: { color: c.muted, fontSize: 10.5, lineHeight: 16, fontFamily: Platform.select({ web: 'ui-monospace, SFMono-Regular, Menlo, monospace', default: 'monospace' }) as any },
    thinkingLineRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, marginVertical: 2 },
    thinkingLinePrefix: { color: c.muted, fontSize: 10, fontWeight: '700', lineHeight: 16 },
    thinkingLineText: { flex: 1, color: isDark ? '#cfd6e2' : '#334155', fontSize: 10.5, lineHeight: 16, fontFamily: Platform.select({ web: 'ui-monospace, SFMono-Regular, Menlo, monospace', default: 'monospace' }) as any },
    toolCard: { alignSelf: 'flex-start', maxWidth: '96%', backgroundColor: tonalFill, borderRadius: radius.md, padding: 11, flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
    skillCard: { backgroundColor: tonalFill },
    toolCardError: { backgroundColor: hexToRgba(c.bad, isDark ? 0.14 : 0.08) },
    toolGlyph: { width: 24, height: 24, borderRadius: 7, alignItems: 'center', justifyContent: 'center', backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.05)' },
    toolTitle: { color: c.text, fontSize: 12, fontWeight: '600' },
    toolSub: { color: c.muted, fontSize: 11.5, lineHeight: 16, marginTop: 1.5 },
    toolDetail: { color: c.bad, fontSize: 11, lineHeight: 16, marginTop: 6, fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }) },
    actionSummaryRow: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 4, paddingVertical: 3, marginBottom: 2 },
    actionLiveDot: { width: 5.5, height: 5.5, borderRadius: 99, backgroundColor: c.primary2 },
    activityLine: { color: c.faint, fontSize: 11, fontWeight: '500' },
    headerCompact: {
      paddingHorizontal: 14,
      paddingVertical: 8,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: chromeBg,
      zIndex: 20,
    },
    rowCenter: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
    headerBack: { width: 32, height: 32, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent' },
    headerTitle: { color: c.text, fontSize: 18, fontWeight: '700', letterSpacing: -0.3 },
    headerSub: { color: c.muted, fontSize: 11.5, marginTop: 1.5 },
    onboardingScreen: { padding: 18, paddingBottom: 48, gap: 16 },
    hero: { alignItems: 'center', gap: 10, paddingTop: 28, paddingBottom: 8, paddingHorizontal: 8 },
    heroTitle: { color: c.text, fontSize: 36, fontWeight: '700', letterSpacing: -1.1, textAlign: 'center' },
    orbital: { width: 140, height: 124, alignItems: 'center', justifyContent: 'center', marginVertical: 6 },
    orbitalRing: { position: 'absolute', width: 136, height: 70, borderRadius: 999, borderWidth: 1, borderColor: hexToRgba(c.text, 0.14), transform: [{ rotate: '-18deg' }] },
    orbitalRingTilt: { borderColor: hexToRgba(c.primary, 0.24), transform: [{ rotate: '24deg' }] },
    orbitalCore: { width: 68, height: 68, borderRadius: 34, alignItems: 'center', justifyContent: 'center' },
    advancedLink: { alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 4 },
    advancedText: { color: c.muted, fontWeight: '600', fontSize: 12 },
    advancedPanel: { gap: 10, borderTopWidth: 1, borderColor: hairline, paddingTop: 10 },
    compactIcon: { width: 30, height: 30, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent' },
    hostCard: { borderWidth: 1, borderColor: c.stroke, backgroundColor: c.card, borderRadius: radius.lg, padding: 18, gap: 14, ...cardSurfaceWeb },
    hostHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    hostHeaderLeft: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 },
    hostTitle: { fontSize: 13.5, fontWeight: '600', color: c.text, letterSpacing: -0.15 },
    hostGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    // Borderless tonal inner tiles — kills nested box-inside-box clutter
    hostTile: { flex: 1, minWidth: '46%', backgroundColor: tonalFill, borderRadius: radius.md, paddingHorizontal: 13, paddingVertical: 12, gap: 3 },
    hostTileLabel: { fontSize: 10.5, fontWeight: '500', color: c.muted },
    hostTileValue: { fontSize: 16, fontWeight: '700', color: c.text, letterSpacing: -0.3 },
    hostTileSub: { fontSize: 10.5, color: c.faint },
    hostProgressTrack: { height: 3.5, backgroundColor: isDark ? 'rgba(255,255,255,0.09)' : 'rgba(15,23,42,0.08)', borderRadius: 99, overflow: 'hidden', marginTop: 4 },
    hostProgressFill: { height: '100%', backgroundColor: c.primary, borderRadius: 99 },
    menuSection: { gap: 8, marginTop: 2 },
    menuSectionTitle: { fontSize: 11.5, fontWeight: '600', color: c.muted, marginLeft: 4 },
    groupedCard: { backgroundColor: c.card, borderWidth: 1, borderColor: c.stroke, borderRadius: radius.lg, overflow: 'hidden', ...cardSurfaceWeb },
    groupedRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 13.5 },
    groupedRowDivider: { height: 1, backgroundColor: hairline, marginLeft: 50 },
    menuItemRow: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: c.card, borderWidth: 1, borderColor: c.stroke, borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 10 },
    menuItemIcon: { width: 22, height: 22, backgroundColor: 'transparent', alignItems: 'center', justifyContent: 'center' },
    menuItemText: { flex: 1 },
    opsRow: { borderWidth: 1, borderColor: c.stroke, backgroundColor: c.card, borderRadius: radius.lg, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12, ...cardSurfaceWeb },
    opsIcon: { width: 38, height: 38, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: tonalFill },
    compactListItem: { backgroundColor: tonalFill, borderRadius: radius.md, overflow: 'hidden' },
    compactMain: { padding: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
    statusDot: { width: 7, height: 7, borderRadius: 99, backgroundColor: c.good },
    statusDotOff: { backgroundColor: c.faint },
    detailsPanel: { borderTopWidth: 1, borderColor: hairline, padding: 12, gap: 10, backgroundColor: isDark ? 'rgba(0,0,0,0.18)' : 'rgba(15,23,42,0.025)' },
    briefModal: { width: '100%', maxWidth: 600, maxHeight: '84%', backgroundColor: c.modalBg, borderWidth: 1, borderColor: c.stroke, borderRadius: radius.xl, padding: 18, gap: 12, ...sheetWeb, ...chromeGlassWeb },
    modelBar: { paddingHorizontal: 14, paddingTop: 4, paddingBottom: 2, flexDirection: 'row', alignItems: 'center' },
    modelPill: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: tonalFill, paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.sm },
    modelPillText: { fontSize: 11.5, fontWeight: '600', color: c.text, maxWidth: 260 },
    reasoningSection: { backgroundColor: tonalFill, borderRadius: radius.md, padding: 12, gap: 8 },
    reasoningLabel: { color: c.muted, fontSize: 11, fontWeight: '600' },
    segmentedThumb: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      left: 0,
      borderRadius: 6,
      backgroundColor: isDark ? 'rgba(255,255,255,0.13)' : '#ffffff',
      ...(Platform.OS === 'web'
        ? ({
            boxShadow: isDark
              ? '0 1px 4px rgba(0,0,0,0.32), inset 0 1px 0 rgba(255,255,255,0.12)'
              : '0 1px 3px rgba(15,23,42,0.10), 0 0 0 0.5px rgba(15,23,42,0.04)',
            transition: 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1)',
            willChange: 'transform',
          } as any)
        : {}),
    },
    reasoningRow: { position: 'relative', flexDirection: 'row', gap: 0, padding: 3, borderRadius: radius.sm, backgroundColor: isDark ? 'rgba(0,0,0,0.22)' : 'rgba(15,23,42,0.05)' },
    reasoningPill: { flex: 1, zIndex: 1, paddingVertical: 6.5, alignItems: 'center', justifyContent: 'center', borderRadius: 6, backgroundColor: 'transparent' },
    reasoningPillActive: { backgroundColor: 'transparent' },
    reasoningPillText: { color: c.muted, fontSize: 11.5, fontWeight: '500', ...(Platform.OS === 'web' ? ({ transition: 'color 200ms ease' } as any) : {}) },
    reasoningPillTextActive: { color: c.text, fontWeight: '600' },
    modelModalScrim: { ...StyleSheet.absoluteFillObject, backgroundColor: c.scrim, ...(Platform.OS === 'web' ? { backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)' } as any : {}) },
    modelModal: { width: '100%', maxWidth: 460, backgroundColor: c.modalBg, borderRadius: radius.xl, borderWidth: 1, borderColor: c.stroke, padding: 18, gap: 12, ...sheetWeb, ...chromeGlassWeb },
    modelBottomSheet: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      maxWidth: 540,
      width: '100%',
      marginHorizontal: 'auto' as any,
      backgroundColor: c.modalBg,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      borderWidth: 1,
      borderColor: c.stroke,
      borderBottomWidth: 0,
      paddingHorizontal: 18,
      paddingTop: 10,
      paddingBottom: 24,
      maxHeight: '84%',
      gap: 12,
      ...sheetWeb,
      ...chromeGlassWeb,
    },
    sheetDragHandle: {
      width: 36,
      height: 4,
      borderRadius: 99,
      backgroundColor: isDark ? 'rgba(255,255,255,0.20)' : 'rgba(15,23,42,0.16)',
      alignSelf: 'center',
      marginBottom: 4,
    },
    thinkingPillCollapsed: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: radius.sm,
      backgroundColor: tonalFill,
      marginVertical: 2,
      alignSelf: 'flex-start',
      maxWidth: '94%',
      gap: 6,
    },
    thinkingPillText: {
      fontSize: 11.5,
      fontWeight: '500',
      color: c.muted,
    },
    providerGroup: { gap: 4, marginBottom: 14 },
    providerHeader: { fontSize: 11, fontWeight: '600', color: c.muted, marginBottom: 3, marginLeft: 4 },
    modelOptionItem: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10, paddingHorizontal: 12, borderRadius: radius.md, borderWidth: 1, borderColor: 'transparent', backgroundColor: 'transparent', marginBottom: 2 },
    modelOptionSelected: { backgroundColor: tonalHover, borderColor: c.stroke },
    modelOptionTitle: { fontSize: 13, fontWeight: '600', color: c.text },
    modelOptionSub: { fontSize: 11, color: c.muted, marginTop: 1.5 },
    logoRow: { flexDirection: 'row', alignItems: 'center' },
    logoText: {
      fontFamily: Platform.select({ web: "'Rules Expanded', 'Collapse', sans-serif", default: 'sans-serif' }),
      fontSize: 12,
      fontWeight: '700',
      color: c.text,
      letterSpacing: 0.9,
      textTransform: 'uppercase',
    },
    orbitalLogo: { width: 68, height: 68, borderRadius: 16 },
    headerLeftRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
    profilePill: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: tonalFill, paddingHorizontal: 9, paddingVertical: 5, borderRadius: radius.sm, maxWidth: 160 },
    profilePillText: { fontSize: 11.5, fontWeight: '600', color: c.text },
    headerAddBtn: { width: 28, height: 28, borderRadius: radius.sm, backgroundColor: tonalFill, alignItems: 'center', justifyContent: 'center' },
    headerRightRow: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 },
    headerModelPill: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: tonalFill, paddingHorizontal: 8, paddingVertical: 5, borderRadius: radius.sm, maxWidth: 160 },
    headerModelText: { fontSize: 11, fontWeight: '600', color: c.text },
    statusDotBtn: { width: 28, height: 28, borderRadius: radius.sm, backgroundColor: tonalFill, alignItems: 'center', justifyContent: 'center' },
    desktopSidebar: { width: 276, borderRightWidth: 1, borderColor: hairline, backgroundColor: c.drawerBg, overflow: 'hidden', ...chromeGlassWeb },
    desktopSidebarHidden: { width: 0, borderRightWidth: 0, opacity: 0 },
    desktopSidebarInner: { width: 276, flex: 1, padding: 12, gap: 10 },
    headerCenterNav: { flexDirection: 'row', alignItems: 'center', gap: 2, padding: 3, borderRadius: 999, backgroundColor: tonalFill },
    headerCenterNavBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 11, paddingVertical: 4.5, borderRadius: 999 },
    headerCenterNavBtnActive: { backgroundColor: isDark ? 'rgba(255,255,255,0.10)' : '#ffffff', ...(Platform.OS === 'web' ? { boxShadow: isDark ? 'none' : '0 1px 2px rgba(15,23,42,0.08)' } as any : {}) },
    headerCenterNavText: { fontSize: 11.5, fontWeight: '500', color: c.muted },
    headerCenterNavTextActive: { color: c.text, fontWeight: '600' },
    desktopNavRow: { position: 'relative', flexDirection: 'row', gap: 0, padding: 3, borderRadius: radius.md, backgroundColor: tonalFill },
    desktopNavBtn: { flex: 1, zIndex: 1, flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2, paddingVertical: 6.5, paddingHorizontal: 2, borderRadius: radius.sm, backgroundColor: 'transparent' },
    desktopNavBtnActive: { backgroundColor: 'transparent' },
    desktopNavText: { fontSize: 10, fontWeight: '500', color: c.muted, ...(Platform.OS === 'web' ? ({ transition: 'color 200ms ease' } as any) : {}) },
    desktopNavTextActive: { color: c.text, fontWeight: '600' },
    desktopSidebarItem: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: radius.md, paddingHorizontal: 10, paddingVertical: 8.5, backgroundColor: 'transparent' },
    themePresetBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 32, paddingHorizontal: 9, borderRadius: radius.sm, backgroundColor: 'transparent' },
    themePresetDot: { width: 7.5, height: 7.5, borderRadius: 99, backgroundColor: c.primary },
    themePresetRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingHorizontal: 12, paddingVertical: 10.5, borderRadius: radius.md, borderWidth: 1, borderColor: 'transparent', backgroundColor: 'transparent', marginBottom: 2 },
    themePresetRowActive: { backgroundColor: tonalHover, borderColor: c.stroke },
    themeSwatchWrap: { flexDirection: 'row', alignItems: 'center', gap: 3 },
    themeSwatchChip: { width: 14, height: 14, borderRadius: 4, borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.10)' },
  });
}
