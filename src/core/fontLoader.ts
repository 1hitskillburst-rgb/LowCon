import { resolveFontFamilyPreset } from './theme';
import type { FontFamilyPresetId } from './types';

const loadedFonts = new Set<string>(['system', 'inter', 'jetbrains_mono']);
let katexCssLoaded = false;

/**
 * Dynamically imports only the requested offline @fontsource CSS weights in browser contexts
 * so initial boot CSS stays lean and Node SSR unit tests never touch CSS imports.
 */
export async function loadFontFamilyStylesheets(
  preset?: FontFamilyPresetId | string | null,
): Promise<void> {
  if (typeof document === 'undefined') return;
  const id = resolveFontFamilyPreset(preset);
  if (loadedFonts.has(id)) return;
  loadedFonts.add(id);

  switch (id) {
    case 'plus_jakarta_sans':
      await Promise.all([
        import('@fontsource/plus-jakarta-sans/400.css'),
        import('@fontsource/plus-jakarta-sans/500.css'),
        import('@fontsource/plus-jakarta-sans/600.css'),
        import('@fontsource/plus-jakarta-sans/700.css'),
      ]);
      break;
    case 'dm_sans':
      await Promise.all([
        import('@fontsource/dm-sans/400.css'),
        import('@fontsource/dm-sans/500.css'),
        import('@fontsource/dm-sans/600.css'),
        import('@fontsource/dm-sans/700.css'),
      ]);
      break;
    case 'comfortaa':
      await Promise.all([
        import('@fontsource/comfortaa/400.css'),
        import('@fontsource/comfortaa/500.css'),
        import('@fontsource/comfortaa/600.css'),
        import('@fontsource/comfortaa/700.css'),
      ]);
      break;
    case 'cormorant_garamond':
      await Promise.all([
        import('@fontsource/cormorant-garamond/400.css'),
        import('@fontsource/cormorant-garamond/400-italic.css'),
        import('@fontsource/cormorant-garamond/500.css'),
        import('@fontsource/cormorant-garamond/600.css'),
        import('@fontsource/cormorant-garamond/700.css'),
      ]);
      break;
    case 'lora':
      await Promise.all([
        import('@fontsource/lora/400.css'),
        import('@fontsource/lora/400-italic.css'),
        import('@fontsource/lora/500.css'),
        import('@fontsource/lora/600.css'),
        import('@fontsource/lora/700.css'),
      ]);
      break;
    case 'merriweather':
      await Promise.all([
        import('@fontsource/merriweather/400.css'),
        import('@fontsource/merriweather/400-italic.css'),
        import('@fontsource/merriweather/700.css'),
      ]);
      break;
    default:
      break;
  }
}

export async function preloadAllFontFamilyStylesheets(): Promise<void> {
  await Promise.all([
    loadFontFamilyStylesheets('plus_jakarta_sans'),
    loadFontFamilyStylesheets('dm_sans'),
    loadFontFamilyStylesheets('comfortaa'),
    loadFontFamilyStylesheets('cormorant_garamond'),
    loadFontFamilyStylesheets('lora'),
    loadFontFamilyStylesheets('merriweather'),
  ]);
}

export async function ensureKatexStylesLoaded(): Promise<void> {
  if (typeof document === 'undefined' || katexCssLoaded) return;
  katexCssLoaded = true;
  await import('katex/dist/katex.min.css');
}
