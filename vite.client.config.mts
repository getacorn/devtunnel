import { defineConfig } from 'vite'
import solid from 'vite-plugin-solid'

// The client half, as one worker file that draws a tree rather than a document. `generate:
// 'universal'` points the JSX at the SDK's remote adapter, so every element becomes one of acorn's own
// component names. A plugin origin serves this one file and nothing beside it, hence no code
// splitting.
export default defineConfig({
  plugins: [solid({ solid: { generate: 'universal', moduleName: 'acorn-plugin-sdk/remote' } })],
  build: {
    ssr: false,
    target: 'es2022',
    outDir: 'dist',
    emptyOutDir: false,
    minify: false,
    reportCompressedSize: false,
    rollupOptions: {
      input: 'src/client/index.tsx',
      output: { format: 'es', entryFileNames: 'client.js', codeSplitting: false },
    },
  },
})
