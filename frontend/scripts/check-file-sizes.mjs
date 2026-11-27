import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { collectCssImportGraph, readModuleGraph } from '../tests/helpers/readSource.js';

const frontendPkgUrl = new URL('../package.json', import.meta.url);
const frontendRoot = path.dirname(frontendPkgUrl.pathname);
const requireFromFrontend = createRequire(frontendPkgUrl);
const postcss = requireFromFrontend('postcss');
const babelParser = requireFromFrontend('@babel/parser');

const LEGACY_CEILINGS = {
  'src/index.css': 30,
  'src/App.jsx': 2198,
  'src/components/AdminWorkspace.jsx': 910,
};

const EXTRACTED_HOOK_FILES = new Set([
  'usePendingApproval.js',
  'useFolderActions.js',
  'useDailyQuotaPlan.js',
  'useGlobalShortcuts.js',
  'useCardCrudActions.js',
  'useBackgroundImportQueue.js',
]);

const MAX_ADMIN_JSX_LINES = 500;
const MAX_EXTRACTED_HOOK_LINES = 500;
const MAX_CSS_PARTIAL_LINES = 1000;
const MAX_CSS_PARTIALS = 11;
const BASELINE_PATH = path.join(frontendRoot, 'scripts', 'important-baseline.json');

function listJsFilesRecursive(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listJsFilesRecursive(full, out);
    else if (full.endsWith('.js') || full.endsWith('.jsx')) out.push(path.resolve(full));
  }
  return out.sort();
}

function countLines(absPath) {
  const raw = fs.readFileSync(absPath, 'utf8');
  return raw.split('\n').length - (raw.endsWith('\n') ? 1 : 0);
}

function normalizeText(str) {
  return String(str ?? '').replace(/\s+/g, ' ').trim();
}

export function computeImportantMultiset(entryRel = 'src/index.css') {
  const { visited } = collectCssImportGraph(entryRel);
  const multiset = {};

  function walkNodes(nodes, atStack, selector) {
    for (const node of nodes || []) {
      if (node.type === 'atrule') {
        const label = `@${node.name.toLowerCase()} ${normalizeText(node.params)}`.trim();
        walkNodes(node.nodes, [...atStack, label], selector);
      } else if (node.type === 'rule') {
        walkNodes(node.nodes, atStack, normalizeText(node.selector));
      } else if (node.type === 'decl' && node.important) {
        const value = node.prop.startsWith('--')
          ? (node.raws?.value?.raw ?? node.value)
          : normalizeText(node.value);
        const sig = JSON.stringify([atStack, selector, node.prop, value]);
        multiset[sig] = (multiset[sig] || 0) + 1;
      }
    }
  }

  for (const cssFile of visited) {
    const raw = fs.readFileSync(cssFile, 'utf8');
    const root = postcss.parse(raw, { from: cssFile });
    walkNodes(root.nodes, [], '');
  }

  return multiset;
}

function verifyCommonVocabPureData() {
  const vocabPath = path.join(frontendRoot, 'src', 'services', 'commonVocab.js');
  const code = fs.readFileSync(vocabPath, 'utf8');
  const ast = babelParser.parse(code, { sourceType: 'module' });
  const body = ast.program.body;
  if (body.length !== 1 || body[0].type !== 'ExportNamedDeclaration') {
    throw new Error('commonVocab.js exemption failed: must have single ExportNamedDeclaration');
  }
  const decl = body[0].declaration;
  if (!decl || decl.type !== 'VariableDeclaration' || decl.declarations.length !== 1) {
    throw new Error('commonVocab.js exemption failed: must export single VariableDeclaration');
  }
  const init = decl.declarations[0].init;
  if (!init || init.type !== 'ArrayExpression') {
    throw new Error('commonVocab.js exemption failed: must initialize an ArrayExpression');
  }
  for (let i = 0; i < init.elements.length; i++) {
    const el = init.elements[i];
    if (!el || el.type !== 'StringLiteral') {
      throw new Error(`commonVocab.js exemption failed: non-StringLiteral at index ${i}`);
    }
  }
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--write-baseline')) {
    const multiset = computeImportantMultiset('src/index.css');
    const total = Object.values(multiset).reduce((a, b) => a + b, 0);
    fs.writeFileSync(BASELINE_PATH, JSON.stringify({ total, multiset }, null, 2));
    console.log(`Saved !important multiset baseline (${total} declarations) to ${BASELINE_PATH}`);
    return;
  }

  const failures = [];

  // 1. Legacy ratchet ceilings
  for (const [rel, ceiling] of Object.entries(LEGACY_CEILINGS)) {
    const abs = path.join(frontendRoot, rel);
    const lines = countLines(abs);
    if (lines > ceiling) {
      failures.push(`${rel} has ${lines} lines (exceeds ratchet ceiling ${ceiling})`);
    }
  }

  // 2. Admin split components cap + orphan check
  const adminDir = path.join(frontendRoot, 'src', 'components', 'admin');
  if (fs.existsSync(adminDir)) {
    const adminFiles = fs.readdirSync(adminDir).filter((f) => f.endsWith('.jsx')).sort();
    const adminGraph = readModuleGraph('src/components/AdminWorkspace.jsx');
    for (const file of adminFiles) {
      const abs = path.join(adminDir, file);
      const lines = countLines(abs);
      if (lines > MAX_ADMIN_JSX_LINES) {
        failures.push(`src/components/admin/${file} has ${lines} lines (> ${MAX_ADMIN_JSX_LINES})`);
      }
      if (!adminGraph.files.has(path.resolve(abs))) {
        failures.push(`Orphan admin component not reachable from AdminWorkspace.jsx: src/components/admin/${file}`);
      }
    }
  }

  // 3. Extracted hooks cap + orphan check
  const hooksDir = path.join(frontendRoot, 'src', 'hooks');
  if (fs.existsSync(hooksDir)) {
    const hookFiles = fs.readdirSync(hooksDir).filter((f) => EXTRACTED_HOOK_FILES.has(f)).sort();
    if (hookFiles.length > 0) {
      const appGraph = readModuleGraph('src/App.jsx');
      for (const file of hookFiles) {
        const abs = path.join(hooksDir, file);
        const lines = countLines(abs);
        if (lines > MAX_EXTRACTED_HOOK_LINES) {
          failures.push(`src/hooks/${file} has ${lines} lines (> ${MAX_EXTRACTED_HOOK_LINES})`);
        }
        if (!appGraph.files.has(path.resolve(abs))) {
          failures.push(`Orphan extracted hook not reachable from App.jsx: src/hooks/${file}`);
        }
      }
    }
  }

  // 3b. Full frontend/src/ JS/JSX orphan check (must be reachable from src/main.jsx)
  const srcRootDir = path.join(frontendRoot, 'src');
  const mainGraph = readModuleGraph('src/main.jsx');
  const allSrcJsFiles = listJsFilesRecursive(srcRootDir);
  for (const abs of allSrcJsFiles) {
    if (!mainGraph.files.has(abs)) {
      const rel = path.relative(frontendRoot, abs).replace(/\\/g, '/');
      failures.push(`Orphan JS/JSX module not reachable from src/main.jsx: ${rel}`);
    }
  }

  // 4. CSS partials cap + orphan check (collectCssImportGraph enforces CSS orphans)
  const stylesDir = path.join(frontendRoot, 'src', 'styles');
  if (fs.existsSync(stylesDir)) {
    const cssPartials = fs.readdirSync(stylesDir).filter((f) => f.endsWith('.css')).sort();
    if (cssPartials.length > MAX_CSS_PARTIALS) {
      failures.push(`src/styles has ${cssPartials.length} CSS partials (> ${MAX_CSS_PARTIALS})`);
    }
    for (const file of cssPartials) {
      const abs = path.join(stylesDir, file);
      const lines = countLines(abs);
      if (lines > MAX_CSS_PARTIAL_LINES) {
        failures.push(`src/styles/${file} has ${lines} lines (> ${MAX_CSS_PARTIAL_LINES})`);
      }
    }
  }

  // 5. commonVocab.js AST-only pure-data check
  try {
    verifyCommonVocabPureData();
  } catch (err) {
    failures.push(err.message);
  }

  // 6. PostCSS Multiset !important Ratchet (relocation allowed, additions/multiplicity bumps banned)
  if (!fs.existsSync(BASELINE_PATH)) {
    failures.push(`Missing !important baseline file: ${BASELINE_PATH}`);
  } else {
    const baselineData = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
    const current = computeImportantMultiset('src/index.css');
    for (const [sig, count] of Object.entries(current)) {
      const baseCount = baselineData.multiset[sig] || 0;
      if (count > baseCount) {
        failures.push(`New or duplicated !important not in baseline (${count} > ${baseCount}): ${sig}`);
      }
    }
  }

  if (failures.length > 0) {
    console.error('❌ check-file-sizes.mjs failed:\n - ' + failures.join('\n - '));
    process.exit(1);
  }
  console.log('✅ File-size, orphan, pure-data AST, and PostCSS !important multiset checks passed.');
}

main();
