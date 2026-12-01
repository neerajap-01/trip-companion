import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Trip Companion',
        short_name: 'Trip Companion',
        description: 'Itinerary, shared expenses and safety for the trail. Works without network.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        // Android, once installed: the app appears in other apps' Share menus. What is shared becomes a note in the plan.
        share_target: { action: '/share', method: 'GET', params: { title: 'title', text: 'text', url: 'url' } },
        orientation: 'portrait',
        background_color: '#f2f5f8',
        theme_color: '#f2f5f8',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Everything the app needs to start with no network at all.
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,woff2,wav}', 'manifest.webmanifest'],
        // Map fonts and icons are fetched when the map pack is downloaded, then kept.
        // The public About page and its screenshots are for visitors and search engines, not the app: never precached.
        globIgnores: ['map/**', 'about.html', 'screens/**', 'social-preview.png'],
        runtimeCaching: [{ urlPattern: ({ url }) => url.pathname.startsWith('/map/'), handler: 'CacheFirst', options: { cacheName: 'map-assets', expiration: { maxEntries: 200 } } }],
        maximumFileSizeToCacheInBytes: 3_000_000,
        navigateFallback: '/index.html',
        // Real pages and files the installed app must not answer with its own shell.
        navigateFallbackDenylist: [/^\/api\//, /^\/about/, /^\/screens\//, /^\/robots\.txt$/, /^\/sitemap\.xml$/],
        cleanupOutdatedCaches: true,
        // Opens the emergency card when its lock-screen notification is tapped.
        importScripts: ['/sw-notify.js'],
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: { '/api': { target: 'http://127.0.0.1:8787', ws: true } },
  },
  build: { target: 'es2022', sourcemap: false },
});
