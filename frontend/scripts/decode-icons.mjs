// Giai ma icon PNG tu ban base64 (frontend/icon-src/*.b64) vao frontend/public/
// truoc moi lan build. Ly do: repo chi chua ban text (base64) cua icon vi duong
// day code khong day duoc file binary; PNG that duoc sinh lai dung y het o build.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const srcDir = join(here, '..', 'icon-src');
const outDir = join(here, '..', 'public');

for (const file of readdirSync(srcDir)) {
  if (!file.endsWith('.b64')) continue;
  const b64 = readFileSync(join(srcDir, file), 'utf8').replace(/\s+/g, '');
  const buf = Buffer.from(b64, 'base64');
  const outName = file.replace(/\.b64$/, '');
  writeFileSync(join(outDir, outName), buf);
  console.log(`[icons] ${outName} <- ${buf.length} bytes`);
}
