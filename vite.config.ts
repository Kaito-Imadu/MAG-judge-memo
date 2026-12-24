import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  base: '/MAG-judge-memo/',
  define: {
    __BUILD_DATE__: JSON.stringify(new Date().toISOString().slice(0, 10)),
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      // 切り替えの時機は src/utils/appUpdate.ts が決める（採点中は切り替えない）
      registerType: 'prompt',
      includeAssets: ['favicon.svg', 'icon-192x192.png', 'icon-512x512.png', 'vault_image.jpeg'],
      manifest: {
        name: 'MAG Judge Memo',
        short_name: 'MAG Memo',
        lang: 'ja',
        description: '体操競技男子 審判採点メモアプリ',
        theme_color: '#1B4F72',
        background_color: '#F8F9FA',
        display: 'standalone',
        orientation: 'landscape',
        start_url: '/MAG-judge-memo/',
        scope: '/MAG-judge-memo/',
        icons: [
          {
            src: 'icon-192x192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'icon-512x512.png',
            sizes: '512x512',
            type: 'image/png',
          },
          {
            src: 'icon-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // 初回起動のページもすぐ制御し、その回からオフライン動作と更新の検知を効かせる
        clientsClaim: true,
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-cache',
              expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'gstatic-fonts-cache',
              // Noto Sans JP は文字の範囲ごとに 124 個のファイルに分かれている
              expiration: { maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
})
