import type { ThemePreference } from '../types/catalog';

/**
 * Applies the theme to the document root. 'system' relies on the CSS
 * prefers-color-scheme media query in index.css, which updates live when
 * Windows changes its app mode.
 */
export function applyTheme(theme: ThemePreference): void {
  document.documentElement.dataset.theme = theme;
}

/**
 * Max time to wait for the Rust-side persisted theme before rendering with
 * the System default, so the app never shows a blank screen at launch.
 */
export const THEME_TIMEOUT_MS = 300;
