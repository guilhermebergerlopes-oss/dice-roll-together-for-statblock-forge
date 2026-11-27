import esbuild from 'esbuild';
import process from 'node:process';

const watch = process.argv.includes('--watch');
const context = await esbuild.context({
  entryPoints: ['main.ts'],
  bundle: true,
  external: ['obsidian', 'electron', '@codemirror/*', '@lezer/*'],
  format: 'cjs',
  platform: 'node',
  target: 'es2022',
  outfile: 'main.js',
  sourcemap: watch ? 'inline' : false,
  logLevel: 'info',
});
if (watch) await context.watch();
else { await context.rebuild(); await context.dispose(); }
