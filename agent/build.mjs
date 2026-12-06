// Bundles the listener: main + worker (Node), preloads, and the two pages.
import { build } from 'esbuild';
import { cpSync, mkdirSync } from 'node:fs';

mkdirSync('dist', { recursive: true });
const common = { bundle: true, sourcemap: 'inline', target: 'es2022', logLevel: 'warning' };
await build({ ...common, entryPoints: ['src/main.ts'], outfile: 'dist/main.js', platform: 'node', format: 'cjs', external: ['electron', 'essentia.js'] });
await build({ ...common, entryPoints: ['src/worker.ts'], outfile: 'dist/worker.js', platform: 'node', format: 'cjs', external: ['essentia.js'] });
await build({ ...common, entryPoints: ['src/preload.ts'], outfile: 'dist/preload.js', platform: 'node', format: 'cjs', external: ['electron'] });
for (const p of ['capture', 'diag']) {
  await build({ ...common, entryPoints: [`src/${p}.ts`], outfile: `dist/${p}.js`, platform: 'browser', format: 'iife' });
  cpSync(`src/${p}.html`, `dist/${p}.html`);
}
cpSync('src/pcm-worklet.js', 'dist/pcm-worklet.js');
console.log('built');
