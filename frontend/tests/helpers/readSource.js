import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const frontendPkgUrl = new URL('../../package.json', import.meta.url);
const frontendRoot = path.dirname(frontendPkgUrl.pathname);
const requireFromFrontend = createRequire(frontendPkgUrl);
const postcss = requireFromFrontend('postcss');
const babelParser = requireFromFrontend('@babel/parser');
const babelTraverse = requireFromFrontend('@babel/traverse').default;

function resolveFrontendPath(filePath) {
  if (path.isAbsolute(filePath)) return path.resolve(filePath);
  if (filePath.startsWith('frontend/')) {
    return path.resolve(frontendRoot, '..', filePath);
  }
  return path.resolve(frontendRoot, filePath);
}

function listFilesRecursive(dir, ext) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listFilesRecursive(full, ext));
    } else if (full.endsWith(ext)) {
      out.push(path.resolve(full));
    }
  }
  return out.sort();
}

function parseImportSpecifier(params) {
  const trimmed = params.trim();
  const urlMatch = trimmed.match(/^url\(\s*(['"]?)([^'")]+)\1\s*\)(.*)$/i);
  if (urlMatch) {
    return { specifier: urlMatch[2].trim(), trailing: urlMatch[3].trim() };
  }
  const strMatch = trimmed.match(/^(['"])([^'"]+)\1(.*)$/);
  if (strMatch) {
    return { specifier: strMatch[2].trim(), trailing: strMatch[3].trim() };
  }
  return { specifier: null, trailing: trimmed };
}

export function collectCssImportGraph(entryPath = 'src/index.css') {
  const entryAbs = resolveFrontendPath(entryPath);
  const visited = new Set();
  const active = new Set();
  const chunks = [];

  function visit(absPath) {
    if (active.has(absPath)) {
      throw new Error(`Circular CSS @import detected at ${absPath}`);
    }
    if (visited.has(absPath)) {
      throw new Error(`Duplicate CSS @import detected: ${absPath}`);
    }
    if (!fs.existsSync(absPath)) {
      throw new Error(`Missing CSS @import target: ${absPath}`);
    }

    active.add(absPath);
    visited.add(absPath);

    const raw = fs.readFileSync(absPath, 'utf8');
    const root = postcss.parse(raw, { from: absPath });
    let seenNonImportRule = false;
    const ownChunks = [];
    let lastPos = 0;

    for (const node of root.nodes || []) {
      if (node.type === 'comment') continue;
      if (node.type === 'atrule' && node.name.toLowerCase() === 'charset') continue;

      if (node.type === 'atrule' && node.name.toLowerCase() === 'import') {
        if (seenNonImportRule) {
          throw new Error(`CSS @import after rules is invalid in ${absPath}: @import ${node.params}`);
        }
        const { specifier, trailing } = parseImportSpecifier(node.params);
        if (!specifier) {
          throw new Error(`Unsupported CSS @import syntax in ${absPath}: ${node.params}`);
        }
        if (trailing) {
          throw new Error(`Media/layer/supports-qualified @import is not supported by readCssWithImports in ${absPath}: ${node.params}`);
        }
        const startOffset = node.source?.start?.offset ?? lastPos;
        const endOffset = (node.source?.end?.offset ?? startOffset) + 1;
        if (startOffset > lastPos) {
          ownChunks.push(raw.slice(lastPos, startOffset));
        }
        // Include semicolon if present right after the node
        let sliceEnd = endOffset;
        if (raw[sliceEnd - 1] !== ';' && raw[sliceEnd] === ';') {
          sliceEnd += 1;
        }
        lastPos = Math.max(lastPos, sliceEnd);

        const targetAbs = path.resolve(path.dirname(absPath), specifier);
        visit(targetAbs);
      } else {
        seenNonImportRule = true;
      }
    }

    ownChunks.push(raw.slice(lastPos));
    chunks.push(ownChunks.join(''));
    active.delete(absPath);
  }

  visit(entryAbs);

  // Enforce zero orphan CSS files under frontend/src/styles/
  const stylesDir = path.join(frontendRoot, 'src', 'styles');
  const styleFiles = listFilesRecursive(stylesDir, '.css');
  const orphans = styleFiles.filter((f) => !visited.has(f));
  if (orphans.length > 0) {
    throw new Error(`Orphan CSS partial(s) not reachable from ${entryAbs}: ${orphans.join(', ')}`);
  }

  return { entryAbs, visited, combined: chunks.join('\n') };
}

export function readCssWithImports(entryPath = 'src/index.css') {
  return collectCssImportGraph(entryPath).combined;
}

function resolveJsImport(fromFile, specifier) {
  if (!specifier.startsWith('.')) return null;
  const base = path.resolve(path.dirname(fromFile), specifier);
  const candidates = [
    base,
    `${base}.js`,
    `${base}.jsx`,
    path.join(base, 'index.js'),
    path.join(base, 'index.jsx'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return path.resolve(candidate);
    }
  }
  throw new Error(`Unresolvable relative JS/JSX import "${specifier}" from ${fromFile}`);
}

export function readModuleGraph(entryPath) {
  const entryAbs = resolveFrontendPath(entryPath);
  const files = new Map();
  const orderedPaths = [];
  const visiting = new Set();

  function visit(absPath) {
    if (files.has(absPath) || visiting.has(absPath)) return;
    if (!fs.existsSync(absPath)) {
      throw new Error(`Missing module in graph: ${absPath}`);
    }
    visiting.add(absPath);

    const code = fs.readFileSync(absPath, 'utf8');
    files.set(absPath, code);
    orderedPaths.push(absPath);

    if (absPath.endsWith('.js') || absPath.endsWith('.jsx')) {
      const ast = babelParser.parse(code, {
        sourceType: 'module',
        plugins: ['jsx'],
      });
      const edges = [];
      babelTraverse(ast, {
        ImportDeclaration(p) {
          if (p.node.source?.value) edges.push(p.node.source.value);
        },
        ExportNamedDeclaration(p) {
          if (p.node.source?.value) edges.push(p.node.source.value);
        },
        ExportAllDeclaration(p) {
          if (p.node.source?.value) edges.push(p.node.source.value);
        },
        CallExpression(p) {
          if (
            p.node.callee.type === 'Import' &&
            p.node.arguments.length > 0 &&
            p.node.arguments[0].type === 'StringLiteral'
          ) {
            edges.push(p.node.arguments[0].value);
          }
        },
        NewExpression(p) {
          if (
            p.node.callee.type === 'Identifier' &&
            p.node.callee.name === 'URL' &&
            p.node.arguments.length >= 2 &&
            p.node.arguments[0].type === 'StringLiteral'
          ) {
            edges.push(p.node.arguments[0].value);
          }
        },
      });

      for (const spec of edges) {
        const resolved = resolveJsImport(absPath, spec);
        if (resolved) visit(resolved);
      }
    }

    visiting.delete(absPath);
  }

  visit(entryAbs);
  const combined = orderedPaths.map((p) => files.get(p)).join('\n');
  return { files, orderedPaths, combined };
}

export function readOwnedSource(filePath) {
  return fs.readFileSync(resolveFrontendPath(filePath), 'utf8');
}
