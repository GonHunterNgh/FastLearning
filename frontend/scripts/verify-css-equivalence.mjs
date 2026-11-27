import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const frontendPkgUrl = new URL('../package.json', import.meta.url);
const frontendRoot = path.dirname(frontendPkgUrl.pathname);
const requireFromFrontend = createRequire(frontendPkgUrl);
const postcss = requireFromFrontend('postcss');

function chunkLogicalName(filename) {
  const m = filename.match(/^(.+)-[A-Za-z0-9_-]{6,12}\.css$/);
  return m ? m[1] : path.basename(filename, '.css');
}

function normalizeText(str) {
  return String(str ?? '').replace(/\s+/g, ' ').trim();
}

function serializeNodes(nodes = []) {
  const out = [];
  for (const node of nodes) {
    if (node.type === 'comment') continue;
    if (node.type === 'atrule') {
      out.push({
        type: 'atrule',
        name: node.name.toLowerCase(),
        params: normalizeText(node.params),
        nodes: node.nodes ? serializeNodes(node.nodes) : null,
      });
    } else if (node.type === 'rule') {
      out.push({
        type: 'rule',
        selector: normalizeText(node.selector),
        nodes: serializeNodes(node.nodes),
      });
    } else if (node.type === 'decl') {
      const value = node.prop.startsWith('--')
        ? (node.raws?.value?.raw ?? node.value)
        : normalizeText(node.value);
      out.push({
        type: 'decl',
        prop: node.prop,
        value,
        important: Boolean(node.important),
      });
    }
  }
  return out;
}

export function collectBuiltCssAsts(distAssetsDir = path.join(frontendRoot, 'dist', 'assets')) {
  if (!fs.existsSync(distAssetsDir)) {
    throw new Error(`dist assets dir not found: ${distAssetsDir}`);
  }
  const files = fs
    .readdirSync(distAssetsDir)
    .filter((f) => f.endsWith('.css'))
    .sort();
  if (files.length === 0) {
    throw new Error(`No CSS chunks found in ${distAssetsDir}`);
  }

  const chunks = {};
  for (const file of files) {
    const logical = chunkLogicalName(file);
    if (chunks[logical]) {
      throw new Error(`Duplicate CSS chunk logical name "${logical}" (${file})`);
    }
    const raw = fs.readFileSync(path.join(distAssetsDir, file), 'utf8');
    const root = postcss.parse(raw, { from: file });
    chunks[logical] = {
      file,
      nodes: serializeNodes(root.nodes),
    };
  }
  return chunks;
}

function findFirstAstDiff(a, b, pathStr = '') {
  if (a === b) return null;
  if (typeof a !== typeof b || a === null || b === null) {
    return `${pathStr}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) {
      return `${pathStr}: array mismatch`;
    }
    const len = Math.min(a.length, b.length);
    for (let i = 0; i < len; i++) {
      const d = findFirstAstDiff(a[i], b[i], `${pathStr}[${i}]`);
      if (d) return d;
    }
    if (a.length !== b.length) {
      return `${pathStr}.length: ${a.length} !== ${b.length}`;
    }
    return null;
  }
  if (typeof a === 'object') {
    const keysA = Object.keys(a).sort();
    const keysB = Object.keys(b).sort();
    if (JSON.stringify(keysA) !== JSON.stringify(keysB)) {
      return `${pathStr}: keys ${keysA.join(',')} !== ${keysB.join(',')}`;
    }
    for (const k of keysA) {
      const d = findFirstAstDiff(a[k], b[k], pathStr ? `${pathStr}.${k}` : k);
      if (d) return d;
    }
    return null;
  }
  return `${pathStr}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`;
}

const args = process.argv.slice(2);
const saveIdx = args.indexOf('--save-baseline');
const compareIdx = args.indexOf('--compare');

if (saveIdx !== -1) {
  const outDir = path.resolve(args[saveIdx + 1]);
  fs.mkdirSync(outDir, { recursive: true });
  const chunks = collectBuiltCssAsts();
  const payload = Object.fromEntries(
    Object.entries(chunks).map(([name, data]) => [name, { file: data.file, nodes: data.nodes }])
  );
  const outFile = path.join(outDir, 'css-ast-baseline.json');
  fs.writeFileSync(outFile, JSON.stringify(payload, null, 2));
  console.log(`Saved CSS AST baseline (${Object.keys(payload).join(', ')}) to ${outFile}`);
} else if (compareIdx !== -1) {
  const baseDir = path.resolve(args[compareIdx + 1]);
  const baseFile = path.join(baseDir, 'css-ast-baseline.json');
  const baseline = JSON.parse(fs.readFileSync(baseFile, 'utf8'));
  const current = collectBuiltCssAsts();

  const baseNames = Object.keys(baseline).sort();
  const curNames = Object.keys(current).sort();
  if (JSON.stringify(baseNames) !== JSON.stringify(curNames)) {
    console.error(`CSS chunk names mismatch: baseline=${baseNames.join(',')} vs current=${curNames.join(',')}`);
    process.exit(1);
  }

  for (const name of baseNames) {
    const diff = findFirstAstDiff(baseline[name].nodes, current[name].nodes, name);
    if (diff) {
      console.error(`CSS AST semantic/order diff detected in chunk "${name}": ${diff}`);
      process.exit(1);
    }
  }
  console.log(`✅ CSS AST equivalence verified (0 diff across chunks: ${curNames.join(', ')})`);
} else {
  console.error('Usage: node verify-css-equivalence.mjs --save-baseline <dir> | --compare <dir>');
  process.exit(2);
}
