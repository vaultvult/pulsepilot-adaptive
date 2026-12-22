import { build } from 'esbuild';
import { nodeModulesPolyfillPlugin } from 'esbuild-plugins-node-modules-polyfill';

await build({
  entryPoints: ['src/renderer.js'],
  bundle: true,
  format: 'esm',
  outfile: 'src/renderer.bundle.js',
  platform: 'browser',
  external: ['electron'],
  inject: ['./src/buffer-shim.js'],
  plugins: [
    nodeModulesPolyfillPlugin({
      globals: { Buffer: true, process: true },
    }),
  ],
});
