import React from 'react';
import ReactDOM from 'react-dom/client';
import { invoke } from '@tauri-apps/api/core';
import App from './App';
import LandingPage from './LandingPage';
import ErrorBoundary from './components/ErrorBoundary';
import './index.css';
import { applyTheme, THEME_TIMEOUT_MS } from './hooks/useTheme';
import type { ThemePreference, UiConfig } from './types/catalog';

async function boot() {
  const isTauri = Boolean(
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
  );

  if (!isTauri) {
    ReactDOM.createRoot(document.getElementById('root')!).render(
      <React.StrictMode>
        <LandingPage />
      </React.StrictMode>
    );
    return;
  }

  // Resolve the persisted theme before first paint so there is no flash of
  // the wrong theme. Fall back to System when slow (>300ms) or unavailable.
  let theme: ThemePreference = 'system';
  try {
    const config = await Promise.race([
      invoke<UiConfig>('get_ui_config'),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('get_ui_config timeout')), THEME_TIMEOUT_MS)
      ),
    ]);
    if (config?.theme === 'dark' || config?.theme === 'light' || config?.theme === 'system') {
      theme = config.theme;
    }
  } catch {
    theme = 'system';
  }
  applyTheme(theme);

  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </React.StrictMode>
  );
}

void boot();
