import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const host = process.env.TAURI_DEV_HOST

export default defineConfig({
  base: process.env.VITE_SITE_BASE || '/',
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? { protocol: 'ws', host, port: 1421 }
      : undefined,
    watch: { ignored: ['**/src-tauri/**'] },
  },
  envPrefix: ['VITE_', 'TAURI_ENV_*'],
  build: {
    target: process.env.TAURI_ENV_PLATFORM === 'windows'
      ? 'chrome105'
      : 'safari13',
    minify: !process.env.TAURI_ENV_DEBUG ? 'esbuild' : false,
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
    // Split the heavy vendor libraries out of the app code: keeps each chunk
    // under Vite's 500 kB advisory limit and lets app-only changes rebuild
    // without invalidating the cached vendor chunk.
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom', 'zustand'],
          tauri: ['@tauri-apps/api', '@tauri-apps/plugin-autostart', '@tauri-apps/plugin-deep-link', '@tauri-apps/plugin-notification', '@tauri-apps/plugin-shell'],
        },
      },
    },
  },
})
