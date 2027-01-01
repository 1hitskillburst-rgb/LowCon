import type { FontFamilyPresetId, ThemePresetId, ThemeSettings } from './types';

export const DEFAULT_FONT_FAMILY: FontFamilyPresetId = 'system';
export const DEFAULT_FONT_SIZE_PX = 15;
export const MIN_FONT_SIZE_PX = 12;
export const MAX_FONT_SIZE_PX = 22;

export interface FontFamilyOption {
  id: FontFamilyPresetId;
  label: string;
  category: 'System' | 'Sans-Serif' | 'Rounded' | 'Serif' | 'Monospace';
  cssFamily: string;
  description: string;
}

export const FONT_FAMILY_OPTIONS: readonly FontFamilyOption[] = [
  {
    id: 'system',
    label: 'System Default',
    category: 'System',
    cssFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    description: 'Native OS interface font',
  },
  {
    id: 'comfortaa',
    label: 'Comfortaa',
    category: 'Rounded',
    cssFamily: '"Comfortaa", -apple-system, BlinkMacSystemFont, sans-serif',
    description: 'Smooth rounded geometric sans',
  },
  {
    id: 'cormorant_garamond',
    label: 'Cormorant Garamond',
    category: 'Serif',
    cssFamily: '"Cormorant Garamond", Georgia, "Times New Roman", serif',
    description: 'Editorial high-contrast classic serif',
  },
  {
    id: 'inter',
    label: 'Inter',
    category: 'Sans-Serif',
    cssFamily: '"Inter", -apple-system, BlinkMacSystemFont, sans-serif',
    description: 'Crisp high-legibility UI sans',
  },
  {
    id: 'plus_jakarta_sans',
    label: 'Plus Jakarta Sans',
    category: 'Sans-Serif',
    cssFamily: '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif',
    description: 'Modern balanced geometric sans',
  },
  {
    id: 'dm_sans',
    label: 'DM Sans',
    category: 'Sans-Serif',
    cssFamily: '"DM Sans", -apple-system, BlinkMacSystemFont, sans-serif',
    description: 'Clean low-contrast minimalist sans',
  },
  {
    id: 'lora',
    label: 'Lora',
    category: 'Serif',
    cssFamily: '"Lora", Georgia, "Times New Roman", serif',
    description: 'Warm contemporary literary serif',
  },
  {
    id: 'merriweather',
    label: 'Merriweather',
    category: 'Serif',
    cssFamily: '"Merriweather", Georgia, "Times New Roman", serif',
    description: 'Comfortable long-form reading serif',
  },
  {
    id: 'jetbrains_mono',
    label: 'JetBrains Mono',
    category: 'Monospace',
    cssFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    description: 'Structured developer monospace',
  },
] as const;

export const FONT_SIZE_PRESETS: ReadonlyArray<{ label: string; sizePx: number }> = [
  { label: 'Compact', sizePx: 13 },
  { label: 'Default', sizePx: 15 },
  { label: 'Comfortable', sizePx: 17 },
  { label: 'Large', sizePx: 19 },
  { label: 'Extra Large', sizePx: 21 },
];

const VALID_FONT_IDS = new Set<FontFamilyPresetId>(FONT_FAMILY_OPTIONS.map((f) => f.id));

/** Resolves an arbitrary font family value to a supported offline font preset ID. */
export function resolveFontFamilyPreset(value?: string | null): FontFamilyPresetId {
  if (typeof value === 'string' && VALID_FONT_IDS.has(value as FontFamilyPresetId)) {
    return value as FontFamilyPresetId;
  }
  return DEFAULT_FONT_FAMILY;
}

/** Returns font metadata for a given preset ID. */
export function getFontFamilyOption(id?: string | null): FontFamilyOption {
  const resolved = resolveFontFamilyPreset(id);
  return FONT_FAMILY_OPTIONS.find((f) => f.id === resolved) ?? FONT_FAMILY_OPTIONS[0];
}

/** Clamps user font size smoothly into [12, 22] px. */
export function clampFontSizePx(value?: number | null): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_FONT_SIZE_PX;
  }
  return Math.max(MIN_FONT_SIZE_PX, Math.min(MAX_FONT_SIZE_PX, Math.round(value)));
}

/** Computes CSS custom properties for typography (`--lc-font-family`, `--lc-font-size`, `--lc-font-scale`). */
export function computeTypographyCssVariables(typography?: {
  fontFamily?: FontFamilyPresetId | string | null;
  fontSize?: number | null;
}): Record<string, string> {
  const fontOption = getFontFamilyOption(typography?.fontFamily);
  const sizePx = clampFontSizePx(typography?.fontSize);
  const scale = Number((sizePx / DEFAULT_FONT_SIZE_PX).toFixed(4));
  return {
    '--lc-font-family': fontOption.cssFamily,
    '--font-sans': fontOption.cssFamily,
    '--lc-font-size': `${sizePx}px`,
    '--lc-font-scale': String(scale),
  };
}

export interface ThemePresetDefinition {
  id: Exclude<ThemePresetId, 'custom'>;
  label: string;
  description: string;
  category: 'base' | 'popular';
  colors: Omit<ThemeSettings, 'preset'>;
}

export const THEME_PRESETS: ThemePresetDefinition[] = [
  {
    id: 'white',
    label: 'White',
    description: 'Crisp light paper workspace',
    category: 'base',
    colors: {
      bg: '#F7F8F9',
      surface: '#FFFFFF',
      sidebar: '#E8EBEF',
      accent: '#2A3FE0',
    },
  },
  {
    id: 'gray',
    label: 'Gray',
    description: 'Soft neutral charcoal',
    category: 'base',
    colors: {
      bg: '#21252B',
      surface: '#282C34',
      sidebar: '#1B1F24',
      accent: '#5C7CFA',
    },
  },
  {
    id: 'black',
    label: 'Black',
    description: 'Deep high-contrast dark',
    category: 'base',
    colors: {
      bg: '#090B0E',
      surface: '#11141A',
      sidebar: '#0D1015',
      accent: '#637BFF',
    },
  },
  {
    id: 'codex',
    label: 'Codex',
    description: 'Pure pitch-black canvas with cool blue accent',
    category: 'popular',
    colors: {
      bg: '#000000',
      surface: '#1E1E1E',
      sidebar: '#0D0D0D',
      accent: '#3B82F6',
    },
  },
  {
    id: 'claude_code',
    label: 'Claude Code',
    description: 'Warm charcoal matte with terracotta coral accent',
    category: 'popular',
    colors: {
      bg: '#21201D',
      surface: '#2C2B27',
      sidebar: '#1A1917',
      accent: '#D97757',
    },
  },
  {
    id: 'github_dark',
    label: 'GitHub Dark',
    description: 'High-clarity midnight slate with cobalt blue',
    category: 'popular',
    colors: {
      bg: '#0D1117',
      surface: '#161B22',
      sidebar: '#010409',
      accent: '#2F81F7',
    },
  },
  {
    id: 'tokyo_night',
    label: 'Tokyo Night',
    description: 'Deep indigo night with electric sky blue',
    category: 'popular',
    colors: {
      bg: '#1A1B26',
      surface: '#24283B',
      sidebar: '#16161E',
      accent: '#7AA2F7',
    },
  },
  {
    id: 'catppuccin_mocha',
    label: 'Catppuccin Mocha',
    description: 'Velvet mocha dark with soft mauve lavender',
    category: 'popular',
    colors: {
      bg: '#1E1E2E',
      surface: '#313244',
      sidebar: '#181825',
      accent: '#CBA6F7',
    },
  },
  {
    id: 'dracula',
    label: 'Dracula',
    description: 'Rich obsidian purple with orchid violet accent',
    category: 'popular',
    colors: {
      bg: '#282A36',
      surface: '#343746',
      sidebar: '#21222C',
      accent: '#BD93F9',
    },
  },
  {
    id: 'nord',
    label: 'Nord',
    description: 'Arctic frost slate with glacier cyan accent',
    category: 'popular',
    colors: {
      bg: '#2E3440',
      surface: '#3B4252',
      sidebar: '#242933',
      accent: '#88C0D0',
    },
  },
  {
    id: 'gruvbox_dark',
    label: 'Gruvbox Dark',
    description: 'Retro dark umber with warm amber orange',
    category: 'popular',
    colors: {
      bg: '#1D2021',
      surface: '#282828',
      sidebar: '#17191A',
      accent: '#FE8019',
    },
  },
  {
    id: 'solarized_light',
    label: 'Solarized Light',
    description: 'Warm parchment cream with ocean azure accent',
    category: 'popular',
    colors: {
      bg: '#FDF6E3',
      surface: '#EEE8D5',
      sidebar: '#F5EFDC',
      accent: '#268BD2',
    },
  },
];

const THEME_PRESET_ID_SET = new Set<string>(THEME_PRESETS.map((preset) => preset.id));

export function resolveThemePresetId(raw?: unknown): ThemePresetId {
  if (typeof raw === 'string' && (raw === 'custom' || THEME_PRESET_ID_SET.has(raw))) {
    return raw as ThemePresetId;
  }
  return 'white';
}

export function createDefaultTheme(): ThemeSettings {
  return {
    preset: 'white',
    ...THEME_PRESETS[0].colors,
  };
}

export function normalizeHexColor(input: string, fallback: string): string {
  const trimmed = input.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed.toUpperCase();
  }
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const r = trimmed[1];
    const g = trimmed[2];
    const b = trimmed[3];
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  return fallback;
}

function parseHexRgb(hex: string): [number, number, number] {
  const safe = normalizeHexColor(hex, '#F7F8F9');
  const r = Number.parseInt(safe.slice(1, 3), 16);
  const g = Number.parseInt(safe.slice(3, 5), 16);
  const b = Number.parseInt(safe.slice(5, 7), 16);
  return [r, g, b];
}

export function mixHex(hexA: string, hexB: string, weightB: number): string {
  const w = Math.min(1, Math.max(0, weightB));
  const [r1, g1, b1] = parseHexRgb(hexA);
  const [r2, g2, b2] = parseHexRgb(hexB);
  const r = Math.round(r1 * (1 - w) + r2 * w);
  const g = Math.round(g1 * (1 - w) + g2 * w);
  const b = Math.round(b1 * (1 - w) + b2 * w);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`.toUpperCase();
}

export function getRelativeLuminance(hex: string): number {
  const [r, g, b] = parseHexRgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function isDarkColor(hex: string): boolean {
  return getRelativeLuminance(hex) < 0.32;
}

export const AVATAR_BG_PRESETS = [
  '#637BFF',
  '#2563EB',
  '#0EA5E9',
  '#10B981',
  '#F59E0B',
  '#EF4444',
  '#EC4899',
  '#8B5CF6',
  '#475569',
] as const;

export function normalizeAvatarColor(raw?: string): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const normalized = normalizeHexColor(trimmed, '');
  return normalized || undefined;
}

export function resolveAvatarColorStyle(avatarColor?: string): {
  backgroundColor?: string;
  color?: string;
} {
  const hex = normalizeAvatarColor(avatarColor);
  if (!hex) return {};
  return {
    backgroundColor: hex,
    color: isDarkColor(hex) ? '#FFFFFF' : '#0F172A',
  };
}

export function computeThemeCssVariables(rawTheme?: Partial<ThemeSettings>): {
  mode: 'light' | 'dark';
  codeMode: 'light' | 'dark';
  vars: Record<string, string>;
} {
  const defaults = createDefaultTheme();
  const bg = normalizeHexColor(rawTheme?.bg ?? '', defaults.bg);
  const surface = normalizeHexColor(rawTheme?.surface ?? '', defaults.surface);
  const sidebar = normalizeHexColor(rawTheme?.sidebar ?? '', defaults.sidebar);
  const accent = normalizeHexColor(rawTheme?.accent ?? '', defaults.accent);

  const bgDark = isDarkColor(bg);
  const surfDark = isDarkColor(surface);
  const sideDark = isDarkColor(sidebar);
  const accentDark = isDarkColor(accent);
  const mode: 'light' | 'dark' = bgDark ? 'dark' : 'light';
  const codeMode: 'light' | 'dark' = surfDark ? 'dark' : 'light';

  const panel = mixHex(sidebar, bg, 0.36);
  const panelDark = isDarkColor(panel);
  const line = bgDark ? mixHex(bg, '#FFFFFF', 0.14) : mixHex(bg, '#161B26', 0.14);
  const lineSoft = bgDark ? mixHex(bg, '#FFFFFF', 0.08) : mixHex(bg, '#161B26', 0.07);
  const hover = sideDark ? mixHex(sidebar, '#FFFFFF', 0.1) : mixHex(sidebar, '#161B26', 0.06);
  const hold = sideDark ? mixHex(sidebar, '#FFFFFF', 0.22) : '#C6CCD6';
  const segFree = sideDark ? mixHex(sidebar, '#FFFFFF', 0.08) : '#EAEEF2';

  const ink = bgDark ? '#E8EDF5' : '#161B26';
  const ink2 = bgDark ? '#B3BDCE' : '#444D5C';
  const mute = bgDark ? '#838FA3' : '#778091';

  const surfInk = surfDark ? '#E8EDF5' : '#161B26';
  const surfInk2 = surfDark ? '#B3BDCE' : '#444D5C';
  const surfMute = surfDark ? '#838FA3' : '#778091';
  const surfLine = surfDark ? mixHex(surface, '#FFFFFF', 0.14) : mixHex(surface, '#161B26', 0.16);
  const surfHover = surfDark ? mixHex(surface, '#FFFFFF', 0.08) : '#DDE1E7';

  const sideInk = sideDark ? '#E8EDF5' : '#161B26';
  const sideInk2 = sideDark ? '#B3BDCE' : '#444D5C';
  const sideMute = sideDark ? '#838FA3' : '#778091';

  const panelInk = panelDark ? '#E8EDF5' : '#161B26';
  const panelInk2 = panelDark ? '#B3BDCE' : '#444D5C';
  const panelMute = panelDark ? '#838FA3' : '#778091';
  const panelLine = panelDark ? mixHex(panel, '#FFFFFF', 0.14) : mixHex(panel, '#161B26', 0.14);

  const accentHover = accentDark ? mixHex(accent, '#FFFFFF', 0.14) : mixHex(accent, '#000000', 0.15);
  const accentContrast = accentDark ? '#FFFFFF' : '#111827';
  const activePillBg = sideDark ? '#E8EDF5' : '#161B26';
  const activePillFg = sideDark ? '#11141A' : '#FFFFFF';
  const surfActiveBg = surfDark ? '#E8EDF5' : '#161B26';
  const surfActiveFg = surfDark ? '#11141A' : '#FFFFFF';
  const surfActiveBadgeBg = surfDark ? 'rgba(17, 20, 26, 0.16)' : 'rgba(255, 255, 255, 0.22)';

  // Derive code block surfaces solely from `surface` polarity so mixed custom themes never produce muddy mid-grays
  const codeBg = surfDark ? mixHex(surface, '#000000', 0.22) : mixHex(surface, '#161B26', 0.05);
  const codeHeader = surfDark ? mixHex(surface, '#FFFFFF', 0.06) : mixHex(surface, '#161B26', 0.09);
  const codeBorder = surfLine;
  const codeText = surfDark ? '#E6EDF3' : '#161B26';
  const codeMute = surfDark ? '#9BA7B9' : '#57606A';
  const inlineCodeBg = bgDark ? mixHex(bg, '#FFFFFF', 0.1) : mixHex(bg, '#161B26', 0.07);

  const success = bgDark ? '#4ADE80' : '#1D7A4E';
  const danger = bgDark ? '#F87171' : '#C8232C';
  const warn = bgDark ? '#FBBF24' : '#B45309';

  const successContrast = isDarkColor(success) ? '#FFFFFF' : '#0B1A10';
  const dangerContrast = isDarkColor(danger) ? '#FFFFFF' : '#1F0708';
  const warnContrast = isDarkColor(warn) ? '#FFFFFF' : '#1C1104';

  const vars: Record<string, string> = {
    '--lc-bg': bg,
    '--lc-surface': surface,
    '--lc-side': sidebar,
    '--lc-panel': panel,
    '--lc-accent': accent,
    '--lc-accent-hover': accentHover,
    '--lc-accent-contrast': accentContrast,
    '--lc-ink': ink,
    '--lc-ink2': ink2,
    '--lc-mute': mute,
    '--lc-surf-ink': surfInk,
    '--lc-surf-ink2': surfInk2,
    '--lc-surf-mute': surfMute,
    '--lc-surf-line': surfLine,
    '--lc-surf-hover': surfHover,
    '--lc-surf-active-bg': surfActiveBg,
    '--lc-surf-active-fg': surfActiveFg,
    '--lc-surf-active-badge-bg': surfActiveBadgeBg,
    '--lc-side-ink': sideInk,
    '--lc-side-ink2': sideInk2,
    '--lc-side-mute': sideMute,
    '--lc-panel-ink': panelInk,
    '--lc-panel-ink2': panelInk2,
    '--lc-panel-mute': panelMute,
    '--lc-panel-line': panelLine,
    '--lc-line': line,
    '--lc-line-soft': lineSoft,
    '--lc-hover': hover,
    '--lc-hold': hold,
    '--lc-seg-free': segFree,
    '--lc-seg-core': sideDark ? '#E2E8F0' : '#161B26',
    '--lc-seg-mem': '#8F9CF3',
    '--lc-seg-recent': '#F2D452',
    '--lc-seg-tpl': sideDark ? '#7E8899' : '#AAB2BF',
    '--lc-quote-bar': bgDark ? '#FACC15' : '#D9A700',
    '--lc-active-pill-bg': activePillBg,
    '--lc-active-pill-fg': activePillFg,
    '--lc-code-bg': codeBg,
    '--lc-code-header': codeHeader,
    '--lc-code-border': codeBorder,
    '--lc-code-text': codeText,
    '--lc-code-mute': codeMute,
    '--lc-inline-code-bg': inlineCodeBg,
    '--lc-success': success,
    '--lc-success-contrast': successContrast,
    '--lc-danger': danger,
    '--lc-danger-contrast': dangerContrast,
    '--lc-warn': warn,
    '--lc-warn-contrast': warnContrast,
    '--lc-callout-note': bgDark ? '#7B96FF' : '#2A3FE0',
    '--lc-callout-tip': bgDark ? '#4ADE80' : '#1D7A4E',
    '--lc-callout-important': bgDark ? '#C084FC' : '#6D28D9',
    '--lc-callout-warning': bgDark ? '#FBBF24' : '#B45309',
    '--lc-callout-caution': bgDark ? '#F87171' : '#C8232C',
    '--lc-tps-red': bgDark ? '#F87171' : '#DC2626',
    '--lc-tps-orange': bgDark ? '#FB923C' : '#EA580C',
    '--lc-tps-yellow': bgDark ? '#FACC15' : '#CA8A04',
    '--lc-tps-green': bgDark ? '#4ADE80' : '#16A34A',
    '--lc-contrib-0': surfDark ? mixHex(surface, '#FFFFFF', 0.09) : mixHex(surface, '#161B26', 0.08),
    '--lc-contrib-1': surfDark ? '#183A5E' : '#C6E2FF',
    '--lc-contrib-2': surfDark ? '#1F5A96' : '#7AB8FF',
    '--lc-contrib-3': surfDark ? '#267CD6' : '#2B85F5',
    '--lc-contrib-4': surfDark ? '#339BFF' : '#0B63E5',
    '--lc-brand-mark': sideDark ? '#7A92DE' : '#596FB1',
    '--lc-brand-start': sideDark ? '#7A92DE' : '#596EB0',
    '--lc-brand-mid': sideDark ? '#A398B8' : '#534D66',
    '--lc-brand-end': sideDark ? '#C98A63' : '#4C250E',
    '--lc-scroll-thumb': bgDark ? 'rgba(226, 232, 240, 0.26)' : 'rgba(22, 27, 38, 0.22)',
    '--lc-scroll-thumb-hover': bgDark ? 'rgba(226, 232, 240, 0.46)' : 'rgba(22, 27, 38, 0.4)',
  };

  const isBaseTheme =
    !rawTheme?.preset ||
    rawTheme.preset === 'white' ||
    rawTheme.preset === 'gray' ||
    rawTheme.preset === 'black';
  const brandMark = isBaseTheme ? (sideDark ? '#7A92DE' : '#596FB1') : accent;
  const brandStart = isBaseTheme ? (sideDark ? '#7A92DE' : '#596EB0') : accent;
  const brandMid = isBaseTheme
    ? sideDark
      ? '#A398B8'
      : '#534D66'
    : mixHex(accent, sideInk, 0.42);
  const brandEnd = isBaseTheme
    ? sideDark
      ? '#C98A63'
      : '#4C250E'
    : mixHex(accent, sideInk, 0.72);
  return {
    mode,
    codeMode,
    vars: {
      ...vars,
      '--lc-brand-mark': brandMark,
      '--lc-brand-start': brandStart,
      '--lc-brand-mid': brandMid,
      '--lc-brand-end': brandEnd,
    },
  };
}

export function getTpsTier(tps: number): 'red' | 'orange' | 'yellow' | 'green' {
  if (tps < 10) return 'red';
  if (tps < 25) return 'orange';
  if (tps < 50) return 'yellow';
  return 'green';
}

export function getTpsColorVar(tps: number): string {
  const tier = getTpsTier(tps);
  return `var(--lc-tps-${tier})`;
}

const appliedThemeCache: {
  mode?: string;
  codeMode?: string;
  fontFamily?: string;
  vars: Record<string, string>;
  titleBarKey?: string;
} = {
  vars: {},
};

export function applyThemeToDocument(
  theme?: Partial<ThemeSettings>,
  typography?: {
    fontFamily?: FontFamilyPresetId | string | null;
    fontSize?: number | null;
  },
  options?: {
    skipTitleBar?: boolean;
  },
): void {
  if (typeof document === 'undefined') return;
  const { mode, codeMode, vars } = computeThemeCssVariables(theme);
  const typoVars = typography ? computeTypographyCssVariables(typography) : {};
  const resolvedFont = typography ? resolveFontFamilyPreset(typography.fontFamily) : undefined;
  const root = document.documentElement;

  if (appliedThemeCache.mode !== mode) {
    root.dataset.themeMode = mode;
    root.style.colorScheme = mode;
    appliedThemeCache.mode = mode;
  }
  if (appliedThemeCache.codeMode !== codeMode) {
    root.dataset.codeMode = codeMode;
    appliedThemeCache.codeMode = codeMode;
  }
  if (resolvedFont && appliedThemeCache.fontFamily !== resolvedFont) {
    root.dataset.fontFamily = resolvedFont;
    appliedThemeCache.fontFamily = resolvedFont;
  }

  for (const [key, value] of Object.entries({ ...vars, ...typoVars })) {
    if (appliedThemeCache.vars[key] !== value) {
      root.style.setProperty(key, value);
      appliedThemeCache.vars[key] = value;
    }
  }

  if (
    !options?.skipTitleBar &&
    typeof window !== 'undefined' &&
    window.lowconDesktop?.setTitleBarTheme
  ) {
    const symbolColor = vars['--lc-side-ink'];
    const backgroundColor = vars['--lc-side'];
    const titleBarKey = `${backgroundColor}|${symbolColor}`;
    if (appliedThemeCache.titleBarKey !== titleBarKey) {
      appliedThemeCache.titleBarKey = titleBarKey;
      void window.lowconDesktop
        .setTitleBarTheme({
          symbolColor,
          backgroundColor,
        })
        .catch(() => {});
    }
  }
}
