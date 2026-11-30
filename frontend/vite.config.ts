/**
 * [INPUT]: depends on vite, @vitejs/plugin-react, @tailwindcss/vite, node:url
 * [OUTPUT]: exports Vite dev server proxy and production chunk-splitting configuration
 * [POS]: bundler and local Go backend API/subscription proxy config
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8081',
        changeOrigin: true,
      },
      '/sub': {
        target: 'http://127.0.0.1:8081',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks: {
          echarts: ['echarts'],
          heroui: ['@heroui/react'],
          vendor: ['react', 'react-dom', 'react-router-dom', 'zustand', 'lucide-react', 'qrcode'],
        },
      },
    },
  },
})
