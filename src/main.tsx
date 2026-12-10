import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/700.css';
import App from './App';
import { ErrorBoundary } from './components/layout/ErrorBoundary';
import { ensureKatexStylesLoaded, loadFontFamilyStylesheets } from './core/fontLoader';
import { initScrollbarProximity } from './core/scrollbarProximity';
import { loadSavedThemePreference, loadSavedTypographyPreference } from './core/storage';
import { applyThemeToDocument } from './core/theme';
import './index.css';

const initialTypography = loadSavedTypographyPreference();
applyThemeToDocument(loadSavedThemePreference(), initialTypography);
initScrollbarProximity();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);

// Load optional saved custom font and KaTeX stylesheet asynchronously after initial paint
void loadFontFamilyStylesheets(initialTypography.fontFamily);
if (typeof window !== 'undefined') {
  const scheduleDeferred =
    typeof window.requestIdleCallback === 'function'
      ? (cb: () => void) => window.requestIdleCallback(cb, { timeout: 1200 })
      : (cb: () => void) => window.setTimeout(cb, 50);
  scheduleDeferred(() => {
    void ensureKatexStylesLoaded();
  });
}
