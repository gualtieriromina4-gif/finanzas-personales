import { defineConfig } from 'vitest/config';
import { VitePWA } from 'vite-plugin-pwa';
import pkg from './package.json' with { type: 'json' };

export default defineConfig({
  // Rutas relativas: funciona en GitHub Pages (/finanzas-personales/) o en cualquier carpeta.
  base: './',
  build: { chunkSizeWarningLimit: 800 },
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Finanzas personales',
        short_name: 'Finanzas',
        description: 'Gestión financiera personal con datos locales',
        lang: 'es-AR',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: '#f4f6f9',
        theme_color: '#1f6f68',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png}'],
        globIgnores: ['ocr/**'],
        // El lector de PDF (pesado) se descarga la primera vez que se usa y queda guardado.
        runtimeCaching: [
          { urlPattern: /\.mjs$/, handler: 'CacheFirst', options: { cacheName: 'pdf-worker' } },
          // Lector de fotos (Tesseract): se descarga la primera vez que se lee una imagen.
          { urlPattern: /\/ocr\//, handler: 'CacheFirst', options: { cacheName: 'ocr' } },
        ],
      },
    }),
  ],
  test: { environment: 'node', setupFiles: ['fake-indexeddb/auto'] },
});
