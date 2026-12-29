import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  resolve: { alias: { vue: fileURLToPath(new URL('./src/vue-shim.ts', import.meta.url)) } },
  build: {
    emptyOutDir: true,
    lib: { entry: fileURLToPath(new URL('./src/index.ts', import.meta.url)), formats: ['es'], fileName: () => 'index.mjs', cssFileName: 'index' },
    rollupOptions: { external: ['@wolftrack/plugin-sdk'] },
    outDir: 'dist/ui',
  },
})
