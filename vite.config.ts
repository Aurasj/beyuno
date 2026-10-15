import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  server: {
    proxy: {
      // Fixed target and exact route; never forward arbitrary URLs or other APIs.
      '^/api/private-photo/(process|self|status|gallery|peer-gallery|peer)$': {
        target: 'http://127.0.0.1:55330',
        changeOrigin: true,
        timeout: 20000,
        proxyTimeout: 20000,
        bypass(req) {
          // Even if Vite is started for LAN testing, do not expose this service.
          if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '')) return false
        },
      },
    },
  },
  preview: { proxy: {} },
  plugins: [
    react(),
    tailwindcss(),
  ],
})
