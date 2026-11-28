// `npm run compat:golden`: (re)writes compat/golden/*.json from the real game code.
import { mkdirSync, writeFileSync, readdirSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { GOLDEN } from './golden';
import { stableStringify } from './stableJson';

export async function main(): Promise<void> {
  const dir = resolve(process.cwd(), 'compat/golden');
  mkdirSync(dir, { recursive: true });
  for (const f of readdirSync(dir)) if (f.endsWith('.json') && !GOLDEN[f.slice(0, -5)]) unlinkSync(resolve(dir, f));
  let total = 0;
  for (const [name, build] of Object.entries(GOLDEN)) {
    const t = Date.now();
    const text = stableStringify(build());
    writeFileSync(resolve(dir, `${name}.json`), text);
    total += text.length;
    console.log(`${name}.json  ${(text.length / 1024).toFixed(0)} KB  ${Date.now() - t} ms`);
  }
  console.log(`total ${(total / 1024).toFixed(0)} KB`);
}
