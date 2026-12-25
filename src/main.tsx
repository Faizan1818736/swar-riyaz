import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import './index.css';
import App from './App.tsx';
import {
  applyGlassMode,
  applyTheme,
  loadGlassMode,
  loadTheme,
} from './services/theme';

applyTheme(loadTheme(), false);
applyGlassMode(loadGlassMode(), false);

// Register lightweight service worker only on web/PWA (never inside the native Capacitor APK)
if ('serviceWorker' in navigator && import.meta.env.PROD && !Capacitor.isNativePlatform()) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js')
      .then((reg) => reg.update())
      .catch(() => {
        // Service worker registration is optional
      });
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
