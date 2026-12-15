import { builtinModules } from 'node:module'
import { defineConfig } from 'vite'

// The node half and the helper, each as one ESM file. An installed plugin is a bare directory with no
// node_modules, so everything but Node's own builtins is inlined. Two builds rather than two inputs,
// because each file has to stand alone: the node half runs in acorn's worker and the helper runs as
// its own process. `--mode helper` picks the helper.
export default defineConfig(({ mode }) => {
  const helper = mode === 'helper'
  return {
    ssr: { noExternal: true, target: 'node' },
    build: {
      ssr: true,
      target: 'node22',
      outDir: 'dist',
      emptyOutDir: false,
      minify: false,
      reportCompressedSize: false,
      rollupOptions: {
        input: helper ? 'src/helper/main.ts' : 'src/node/index.ts',
        external: (id) => builtinModules.includes(id.replace(/^node:/, '')),
        output: { format: 'es', entryFileNames: helper ? 'helper.js' : 'node.js', codeSplitting: false },
      },
    },
  }
})
