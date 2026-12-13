
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  plugins: [react()],

  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },

  server: {
    host: '0.0.0.0',

    watch: {
      usePolling: true,
    },

    proxy: {
        '/api': {
            target: process.env.VITE_API_PROXY_TARGET || "http://127.0.0.1:3000",
            changeOrigin: true,
            rewrite: (path) => path.replace(/^\/api/, ''),
        },
        '/socket.io': {
            target: 'http://api:3000',
            ws: true, // Required for WebSocket upgrade
            changeOrigin: true,
        },
        // '/seller-api': {
        //     target: process.env.VITE_SELLER_API_TARGET || 'http://127.0.0.1:4000',
        //     changeOrigin: true,
        //     rewrite: path => path.replace(/^\/seller-api/, ''),
        // },
    },
  },
})
