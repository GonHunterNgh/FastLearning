#!/usr/bin/env bash
set -e

echo "=== [1/4] Running Frontend AST Syntax & Scope Check ==="
node -e "
const fs = require('fs');
const path = require('path');
const parser = require('./frontend/node_modules/@babel/parser');
const traverse = require('./frontend/node_modules/@babel/traverse').default;

function walk(dir) {
  let results = [];
  const list = fs.readdirSync(dir);
  for (const file of list) {
    const full = path.join(dir, file);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      results = results.concat(walk(full));
    } else if (full.endsWith('.js') || full.endsWith('.jsx')) {
      results.push(full);
    }
  }
  return results;
}

const standardGlobals = new Set([
  'window', 'document', 'navigator', 'localStorage', 'sessionStorage', 'console',
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'fetch', 'Headers',
  'Request', 'Response', 'URL', 'URLSearchParams', 'CustomEvent', 'Date', 'Math',
  'Number', 'String', 'Boolean', 'Array', 'Object', 'Set', 'Map', 'Promise', 'Error',
  'TypeError', 'RangeError', 'BroadcastChannel',
  'JSON', 'encodeURIComponent', 'decodeURIComponent', 'parseInt', 'parseFloat',
  'isNaN', 'isFinite', 'event', 'alert', 'confirm', 'prompt', 'requestAnimationFrame',
  'cancelAnimationFrame', 'location', 'history', 'undefined', 'Notification',
  'AbortController', 'Blob', 'FileReader', 'FormData', 'Audio', 'AudioContext',
  'webkitAudioContext', 'SpeechSynthesisUtterance', 'speechSynthesis', 'Worker',
  'postMessage', 'self', 'importScripts', 'indexedDB', 'IDBKeyRange', 'Event',
  'MutationObserver', 'IntersectionObserver', 'ResizeObserver', 'PerformanceObserver',
  'performance', 'crypto', 'btoa', 'atob', 'HTMLInputElement', 'HTMLElement',
  'SVGElement', 'Element', 'Node', 'DocumentFragment', 'Document', 'Range',
  'Selection', 'RegExp', 'Symbol', 'WeakMap', 'WeakSet', 'Proxy', 'Reflect',
  'BigInt', 'Intl', 'process', 'global', 'globalThis', 'import', 'Buffer',
  'DOMException', 'AbortSignal', 'caches', 'WebAssembly', 'crossOriginIsolated',
  'SharedArrayBuffer', 'Uint8Array', '__BUILD_ID__'
]);

const files = walk('frontend/src');
let issues = [];

for (const file of files) {
  const code = fs.readFileSync(file, 'utf8');
  try {
    const ast = parser.parse(code, {
      sourceType: 'module',
      plugins: ['jsx']
    });
    traverse(ast, {
      Program(p) {
        for (const name in p.scope.globals) {
          if (!standardGlobals.has(name)) {
            issues.push({ file, name });
          }
        }
      }
    });
  } catch (err) {
    console.error('Parse error in', file, err.message);
    process.exit(1);
  }
}

if (issues.length > 0) {
  console.error('❌ Found undeclared variables:', issues);
  process.exit(1);
}
console.log('✅ AST scope check passed: 0 undeclared variables in frontend/src');
"

echo "=== [2/4] Running Frontend Unit Tests ==="
npm --prefix frontend test

echo "=== [3/4] Running Frontend Production Build Check ==="
npm --prefix frontend run build

echo "=== [4/4] Running Backend Multi-Device & Core Auth Tests ==="
backend/venv/bin/pytest backend/tests/test_multi_device_auth.py backend/tests/test_admin_kick.py backend/tests/test_auth_and_db.py -q

echo "🎉 ALL QUALITY GATES PASSED! Zero bugs, zero ReferenceErrors."
