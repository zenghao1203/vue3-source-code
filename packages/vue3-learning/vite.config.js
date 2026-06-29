import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import path from 'path'

const vueSourcePath = path.resolve(__dirname, '../vue3-source/packages')

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      // Vue 源码包 - 所有 @vue/* 都指向源码
      'vue': path.join(vueSourcePath, 'vue/src/index.ts'),
      '@vue/runtime-dom': path.join(vueSourcePath, 'runtime-dom/src/index.ts'),
      '@vue/runtime-core': path.join(vueSourcePath, 'runtime-core/src/index.ts'),
      '@vue/reactivity': path.join(vueSourcePath, 'reactivity/src/index.ts'),
      '@vue/compiler-dom': path.join(vueSourcePath, 'compiler-dom/src/index.ts'),
      '@vue/compiler-core': path.join(vueSourcePath, 'compiler-core/src/index.ts'),
      '@vue/compiler-sfc': path.join(vueSourcePath, 'compiler-sfc/src/index.ts'),
      '@vue/compiler-ssr': path.join(vueSourcePath, 'compiler-ssr/src/index.ts'),
      '@vue/server-renderer': path.join(vueSourcePath, 'server-renderer/src/index.ts'),
      '@vue/shared': path.join(vueSourcePath, 'shared/src/index.ts'),
      '@vue/reactivity-transform': path.join(vueSourcePath, 'reactivity-transform/src/index.ts'),
    }
  },
  build: {
    sourceMaps: true
  },
  server: {
    port: 5173
  }
})
