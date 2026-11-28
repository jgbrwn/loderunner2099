// Runs a compat TypeScript entry (golden / art) through Vite's SSR loader so the game sources load unmodified.
// Usage: node compat/run.mjs golden|art
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const what = process.argv[2];
const entry = what?.endsWith('.ts') ? what : { golden: '/compat/writeGolden.ts', art: '/compat/art.ts' }[what];
if (!entry) { console.error('usage: node compat/run.mjs golden|art'); process.exit(2); }
const server = await createServer({ root, configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] } });
try {
  const mod = await server.ssrLoadModule(entry);
  await mod.main(process.argv.slice(3));
} finally {
  await server.close();
}
