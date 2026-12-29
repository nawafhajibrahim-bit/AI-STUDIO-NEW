import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Kept separate from vite.config.ts so an older development session cannot
// accidentally follow the launcher to its dedicated port.
export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1', port: 5391, strictPort: true,
    proxy: { '/api': 'http://127.0.0.1:4391' },
    watch: { ignored: ['**/data/**'] }
  }
})
