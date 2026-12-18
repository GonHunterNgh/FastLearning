import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from '@babel/parser';
import postcss from 'postcss';
import { readCssWithImports } from './helpers/readSource.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_ROOT = path.resolve(__dirname, '..');
const readSrc = (rel) => fs.readFileSync(path.join(FRONTEND_ROOT, 'src', rel), 'utf8');

function extractExportedFunction(source, fnName, extraScope = {}) {
  const ast = parse(source, { sourceType: 'module', plugins: ['jsx'] });
  const exportNode = ast.program.body.find(
    (node) => node.type === 'ExportNamedDeclaration' && node.declaration?.type === 'FunctionDeclaration' && node.declaration.id?.name === fnName
  );
  assert.ok(exportNode, `Exported function ${fnName} not found`);
  const fnCode = source.slice(exportNode.declaration.start, exportNode.declaration.end);
  const scopeKeys = Object.keys(extraScope);
  const scopeVals = Object.values(extraScope);
  const factory = new Function(...scopeKeys, `${fnCode}\nreturn ${fnName};`);
  return factory(...scopeVals);
}

test('CommandPaletteModal: fuzzy matching, Vietnamese diacritics, quick actions, sets/folders & dictionary hits', () => {
  const src = readSrc('components/CommandPaletteModal.jsx');
  const normalizeCommandText = extractExportedFunction(src, 'normalizeCommandText');
  const fuzzyMatchScore = extractExportedFunction(src, 'fuzzyMatchScore', { normalizeCommandText });
  const buildQuickActions = extractExportedFunction(src, 'buildQuickActions');
  const buildPaletteSections = extractExportedFunction(src, 'buildPaletteSections', {
    fuzzyMatchScore,
    buildQuickActions,
  });

  // 1. Vietnamese diacritic normalization & fuzzy scoring
  assert.equal(normalizeCommandText('Ôn Nhanh 2 Phút'), 'on nhanh 2 phut');
  assert.equal(normalizeCommandText('Đổi sáng / tối'), 'doi sang / toi');
  assert.ok(fuzzyMatchScore('on nhanh', '⚡ Ôn nhanh 2 phút (10 từ)') > 0);
  assert.ok(fuzzyMatchScore('ielts', 'IELTS Academic Band 7+') > fuzzyMatchScore('ielts', 'My ielts deck'));
  assert.equal(fuzzyMatchScore('zzzzzz', 'IELTS Academic'), 0);

  // 2. All 7 instant quick actions present when query is empty
  const emptySections = buildPaletteSections({
    query: '',
    folders: [{ id: 'f1', name: 'IELTS Core', setIds: ['s1'] }],
    sets: [{ id: 's1', title: 'Unit 1 Environment', cards: [{ id: 'c1' }] }],
    enrolledLibrarySets: [{ id: 'lib1', title: 'TOEIC 600', cefrBand: 'B1', lemmaCount: 25 }],
    dictSuggestions: [],
    theme: 'light',
    dueCount: 18,
    weakCardsCount: 4,
  });

  const actionSection = emptySections.find((s) => s.id === 'actions');
  assert.ok(actionSection, 'Quick actions section must exist');
  assert.equal(actionSection.items.length, 7);
  const actionLabels = actionSection.items.map((a) => a.label);
  assert.ok(actionLabels.some((l) => l.includes('Nghe rảnh tay')));
  assert.ok(actionLabels.some((l) => l.includes('Ôn nhanh 2 phút (10 từ)')));
  assert.ok(actionLabels.some((l) => l.includes('Từ hay quên')));
  assert.ok(actionLabels.some((l) => l.includes('Thống kê học tập')));
  assert.ok(actionLabels.some((l) => l.includes('Tạo học phần mới')));
  assert.ok(actionLabels.some((l) => l.includes('Import từ vựng')));
  assert.ok(actionLabels.some((l) => l.includes('Đổi sáng / tối')));

  // 2b. When an active set is open (hasActiveSet: true), Shadowing quick action appears cleanly
  const studySections = buildPaletteSections({
    query: '',
    folders: [],
    sets: [],
    enrolledLibrarySets: [],
    dictSuggestions: [],
    theme: 'light',
    dueCount: 5,
    weakCardsCount: 1,
    hasActiveSet: true,
  });
  const studyActions = studySections.find((s) => s.id === 'actions');
  assert.equal(studyActions.items.length, 8);
  assert.ok(
    studyActions.items.some((a) => a.actionType === 'shadowing' && a.label.includes('Luyện nói (Shadowing)')),
    'CommandPaletteModal must expose Shadowing quick action when hasActiveSet is true'
  );

  // 3. Filtering across sets, folders, enrolled library sets, and live dictionary suggestions
  const searchSections = buildPaletteSections({
    query: 'acquire',
    folders: [{ id: 'f1', name: 'Business English', setIds: [] }],
    sets: [{ id: 's1', title: 'Acquire & Retain', cards: [{ id: 'c1' }] }],
    enrolledLibrarySets: [],
    dictSuggestions: [
      { lemma_id: 'lm1', term: 'acquire', ipa: '/əˈkwaɪər/', pos: 'v', cefr: 'B2', meaning: 'đạt được, thu được' },
    ],
    theme: 'dark',
    dueCount: 5,
    weakCardsCount: 0,
  });

  const dictSec = searchSections.find((s) => s.id === 'dictionary');
  assert.ok(dictSec, 'Dictionary hits section must appear');
  assert.equal(dictSec.items[0].term, 'acquire');
  assert.equal(dictSec.items[0].ipa, '/əˈkwaɪər/');
  assert.equal(dictSec.items[0].subtitle, 'đạt được, thu được');

  // Direct English fallback when suggest returned empty
  const directDict = buildPaletteSections({
    query: 'ubiquitous',
    folders: [],
    sets: [],
    enrolledLibrarySets: [],
    dictSuggestions: [],
  });
  const directSec = directDict.find((s) => s.id === 'dictionary');
  assert.ok(directSec && directSec.items[0].term === 'ubiquitous', 'Direct English word lookup fallback must exist');

  // 4. Keyboard & ARIA attributes present in component
  assert.match(src, /role="combobox"/);
  assert.match(src, /aria-activedescendant/);
  assert.match(src, /ArrowDown/);
  assert.match(src, /ArrowUp/);
  assert.match(src, /Enter/);
  assert.match(src, /Escape/);
});

test('useGlobalShortcuts: Cmd/Ctrl+K and / trigger Command Palette safely without firing in inputs/modals/minigames', async () => {
  const winListeners = new Map();
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  globalThis.window = {
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatchEvent(ev) {
      for (const fn of winListeners.get(ev.type) || []) fn(ev);
    },
  };
  globalThis.document = { querySelector: () => null };

  try {
    const React = (await import('react')).default;
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { useGlobalShortcuts } = await import('../src/hooks/useGlobalShortcuts.js');

    // Run effect directly by capturing useEffect callback via thin wrapper
    const origUseEffect = React.useEffect;
    let effectCleanup = null;
    const captured = [];
    // Minimal React-free hook invocation via direct effect inspection isn't needed if we mock dispatcher;
    // instead verify by reading module with lightweight harness:
    const shortcutsSrc = readSrc('hooks/useGlobalShortcuts.js');
    const ast = parse(shortcutsSrc, { sourceType: 'module' });
    const fnDecl = ast.program.body.find((n) => n.type === 'ExportNamedDeclaration')?.declaration;
    assert.ok(fnDecl, 'useGlobalShortcuts export must exist');
    const runHook = new Function('useEffect', `${shortcutsSrc.slice(fnDecl.start, fnDecl.end)}\nreturn useGlobalShortcuts;`)(
      (cb) => {
        if (effectCleanup) effectCleanup();
        effectCleanup = cb() || null;
      }
    );

    let cmdOpens = 0;
    let modalOpen = false;
    const baseProps = {
      hasOpenModal: () => modalOpen,
      activeSet: { id: 's1' },
      showLibrary: true,
      activeMode: 'learn',
      handleOpenImport: () => {},
      handleOpenCreateSet: () => {},
      handleOpenCommandPalette: () => { cmdOpens += 1; },
    };

    runHook(baseProps);

    // Cmd+K triggers even from input when no modal is open
    let prevented = false;
    globalThis.window.dispatchEvent({
      type: 'keydown',
      metaKey: true,
      ctrlKey: false,
      altKey: false,
      code: 'KeyK',
      key: 'k',
      target: { tagName: 'INPUT', isContentEditable: false },
      preventDefault: () => { prevented = true; },
    });
    assert.equal(cmdOpens, 1);
    assert.equal(prevented, true);

    // Ctrl+K triggers
    globalThis.window.dispatchEvent({
      type: 'keydown',
      metaKey: false,
      ctrlKey: true,
      altKey: false,
      code: 'KeyK',
      key: 'k',
      target: { tagName: 'BODY', isContentEditable: false },
      preventDefault: () => {},
    });
    assert.equal(cmdOpens, 2);

    // '/' triggers outside inputs
    globalThis.window.dispatchEvent({
      type: 'keydown',
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      code: 'Slash',
      key: '/',
      target: { tagName: 'BODY', isContentEditable: false },
      preventDefault: () => {},
    });
    assert.equal(cmdOpens, 3);

    // '/' ignored inside INPUT
    globalThis.window.dispatchEvent({
      type: 'keydown',
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      code: 'Slash',
      key: '/',
      target: { tagName: 'INPUT', isContentEditable: false },
      preventDefault: () => {},
    });
    assert.equal(cmdOpens, 3);

    // Cmd+K and '/' ignored when modal is open
    modalOpen = true;
    globalThis.window.dispatchEvent({
      type: 'keydown',
      metaKey: true,
      ctrlKey: false,
      altKey: false,
      code: 'KeyK',
      key: 'k',
      target: { tagName: 'BODY', isContentEditable: false },
      preventDefault: () => {},
    });
    assert.equal(cmdOpens, 3);

    // '/' ignored during active mini-game
    modalOpen = false;
    runHook({ ...baseProps, showLibrary: false, activeMode: 'spelling' });
    globalThis.window.dispatchEvent({
      type: 'keydown',
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      code: 'Slash',
      key: '/',
      target: { tagName: 'DIV', isContentEditable: false },
      preventDefault: () => {},
    });
    assert.equal(cmdOpens, 3);

    if (effectCleanup) effectCleanup();
    assert.equal(winListeners.get('keydown')?.size || 0, 0);
    assert.ok(typeof useGlobalShortcuts === 'function' && typeof renderToStaticMarkup === 'function' && typeof origUseEffect === 'function');
    assert.equal(captured.length, 0);
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
  }
});

test('dictionaryService: decouples commonVocab.js from static entry import and loads dynamically on autocomplete', async () => {
  const dictSvcSrc = readSrc('services/dictionaryService.js');
  assert.doesNotMatch(
    dictSvcSrc,
    /^\s*import\s+.*commonVocab/m,
    'dictionaryService.js must NOT statically import commonVocab.js (keeps 74KB off entry preload)'
  );
  assert.match(dictSvcSrc, /import\(['"]\.\/commonVocab\.js['"]\)/, 'dictionaryService.js must dynamically import commonVocab.js');

  const prevLS = globalThis.localStorage;
  const prevWin = globalThis.window;
  const store = new Map();
  globalThis.window = {};
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };

  try {
    const { saveCustomWord, getAutocompleteSuggestions } = await import('../src/services/dictionaryService.js');
    saveCustomWord('QuizFastCustomWord');
    const savedRaw = JSON.parse(store.get('custom_vocab_words'));
    assert.ok(savedRaw.includes('quizfastcustomword'));

    const suggestions = await getAutocompleteSuggestions('acquir', 5);
    assert.ok(suggestions.includes('acquire'), 'Dynamic commonVocab import must resolve common words like acquire');
  } finally {
    globalThis.localStorage = prevLS;
    globalThis.window = prevWin;
  }
});

test('App.jsx: onForkLibrarySet uses updateSets + folder assign, Hands-Free uses effectiveStudySet, currentCardIndex is ref', () => {
  const appSrc = readSrc('App.jsx');

  // 1. No buggy scheduleSaveSetsAsync(nextSets, currentUser?.id...)
  assert.doesNotMatch(
    appSrc,
    /scheduleSaveSetsAsync\(\s*nextSets\s*,\s*currentUser\?\.id/,
    'onForkLibrarySet must not pass userId as delayMs to scheduleSaveSetsAsync'
  );
  assert.match(appSrc, /const handleForkLibrarySet = useCallback\([\s\S]*?updateSets\(nextSets\)[\s\S]*?assignSetToFolder[\s\S]*?updateFolders/);
  assert.match(appSrc, /onForkLibrarySet=\{handleForkLibrarySet\}/);

  // 2. Hands-Free uses effectiveStudySet (supports active Library Set)
  const handsFreeSlice = appSrc.slice(appSrc.indexOf('[MODAL_IDS.HANDS_FREE]:'), appSrc.indexOf('[MODAL_IDS.ANALYTICS]:'));
  assert.match(handsFreeSlice, /effectiveStudySet\?\.cards/);
  assert.match(handsFreeSlice, /effectiveStudySet\?\.title/);

  // 3. currentCardIndex converted from useState to useRef; boot storage hoisted
  assert.doesNotMatch(appSrc, /const \[currentCardIndex,\s*setCurrentCardIndex\]\s*=\s*useState/);
  assert.match(appSrc, /const currentCardIndexRef = useRef\(0\)/);
  assert.match(appSrc, /const \[bootSnapshot\] = useState\(/);

  // 4. Micro-Sprint & Weak-Words handlers wired into DialogStack & CatalogWorkspace
  assert.match(appSrc, /const handleStartMicroSprint = useCallback\(/);
  assert.match(appSrc, /const handleStartWeakWords = useCallback\(/);
  assert.match(appSrc, /onStartMicroSprint:\s*handleStartMicroSprint/);
  assert.match(appSrc, /onStartWeakWords:\s*handleStartWeakWords/);
  assert.match(appSrc, /onStartMicroSprint=\{handleStartMicroSprint\}/);
  assert.match(appSrc, /onStartWeakWords=\{handleStartWeakWords\}/);

  // 5. Cross-track Wire 1 (Shadowing in Command Palette) & Wire 2 (Server streak hydration)
  assert.match(appSrc, /onOpenShadowing:\s*handleOpenShadowing/);
  assert.match(appSrc, /hasActiveSet:\s*!showLibrary\s*&&\s*Boolean\(effectiveStudySet\?\.cards\?\.length\)/);
  assert.match(appSrc, /\/api\/sync\/stats\/overview\?days=90/);
  assert.match(appSrc, /hydrateStreakFromServer\(overview,\s*currentUser\.id\)/);

  // 6. Deep-link /tu-dien/<slug> & ?tab=... override same-tab quizfast_in_study_view_v1 while plain /home preserves F5 reload
  const resolveInitialShowLibrary = extractExportedFunction(appSrc, 'resolveInitialShowLibrary');
  assert.equal(
    resolveInitialShowLibrary({ hasUser: true, pathname: '/tu-dien/abandon', search: '', inStudySession: true }),
    true,
    '/tu-dien/<slug> must open CatalogWorkspace/DictionaryView even after studying in the same tab'
  );
  assert.equal(
    resolveInitialShowLibrary({ hasUser: true, pathname: '/tu-dien', search: '', inStudySession: true }),
    true,
    '/tu-dien must open CatalogWorkspace/DictionaryView even after studying in the same tab'
  );
  assert.equal(
    resolveInitialShowLibrary({ hasUser: true, pathname: '/home', search: '?tab=dictionary&q=abandon', inStudySession: true }),
    true,
    '?tab=dictionary must open CatalogWorkspace even after studying in the same tab'
  );
  assert.equal(
    resolveInitialShowLibrary({ hasUser: true, pathname: '/home', search: '?tab=catalog', inStudySession: true }),
    true,
    '?tab=catalog must open CatalogWorkspace even after studying in the same tab'
  );
  assert.equal(
    resolveInitialShowLibrary({ hasUser: true, pathname: '/home', search: '', inStudySession: true }),
    false,
    'Plain /home refresh while in study session must keep study view (BN2)'
  );
  assert.equal(
    resolveInitialShowLibrary({ hasUser: true, pathname: '/home', search: '?open_set=set-1', inStudySession: false }),
    false,
    '?open_set=... must open study view directly'
  );
  assert.equal(
    resolveInitialShowLibrary({ hasUser: true, pathname: '/home', search: '', inStudySession: false }),
    true,
    'Fresh /home navigation opens library dashboard'
  );
});

test('DictionaryView & CatalogWorkspace: deep-link parsing, multi-sense savedKeys Set, combobox ARIA & blur timer cleanup', () => {
  const dictSrc = readSrc('components/DictionaryView.jsx');
  const parseDictionaryDeepLink = extractExportedFunction(dictSrc, 'parseDictionaryDeepLink');

  assert.equal(parseDictionaryDeepLink('/tu-dien/acquire', ''), 'acquire');
  assert.equal(parseDictionaryDeepLink('/tu-dien/give%20up/', ''), 'give up');
  assert.equal(parseDictionaryDeepLink('/home', '?tab=dictionary&q=ubiquitous'), 'ubiquitous');
  assert.equal(parseDictionaryDeepLink('/home', '?tab=dictionary'), '');

  assert.match(dictSrc, /window\.history\.replaceState/, 'DictionaryView must sync URL via window.history.replaceState');
  assert.match(dictSrc, /useState\(\(\) => new Set\(\)\)/, 'DictionaryCard must track multi-sense savedKeys in a Set');
  assert.doesNotMatch(dictSrc, /sets\.length > 1 && idx === 0/, 'Set selector must not be limited to sense 0 only');
  assert.match(dictSrc, /role="combobox"/);
  assert.match(dictSrc, /aria-expanded=\{isListExpanded\}/);
  assert.match(dictSrc, /aria-activedescendant=\{activeOptionId\}/);
  assert.match(dictSrc, /clearTimeout\(blurTimerRef\.current\)/);
});

test('useModalGuards & DialogStack: centralized Tab focus trap, focus restoration & ARIA dialog shell', async () => {
  const { getFocusableElements, trapFocusKeyDown } = await import('../src/hooks/useModalGuards.js');
  const prevDoc = globalThis.document;

  const focused = [];
  const makeBtn = (id) => ({
    id,
    disabled: false,
    hidden: false,
    getAttribute: () => null,
    getClientRects: () => [{ width: 10, height: 10 }],
    focus() { focused.push(id); },
  });
  const first = makeBtn('first');
  const last = makeBtn('last');
  const container = {
    querySelectorAll: () => [first, last],
    contains: (el) => el === first || el === last,
    focus() { focused.push('container'); },
  };

  try {
    assert.deepEqual(getFocusableElements(container), [first, last]);

    // Tab on last element wraps to first
    globalThis.document = { activeElement: last };
    let prevented = false;
    const trappedForward = trapFocusKeyDown({ key: 'Tab', shiftKey: false, preventDefault: () => { prevented = true; } }, container);
    assert.equal(trappedForward, true);
    assert.equal(prevented, true);
    assert.equal(focused.at(-1), 'first');

    // Shift+Tab on first element wraps to last
    globalThis.document = { activeElement: first };
    prevented = false;
    const trappedBackward = trapFocusKeyDown({ key: 'Tab', shiftKey: true, preventDefault: () => { prevented = true; } }, container);
    assert.equal(trappedBackward, true);
    assert.equal(prevented, true);
    assert.equal(focused.at(-1), 'last');
  } finally {
    globalThis.document = prevDoc;
  }

  const dialogStackSrc = readSrc('components/modals/DialogStack.jsx');
  assert.match(dialogStackSrc, /useFocusTrap/);
  assert.match(dialogStackSrc, /role=\{hasInnerDialog \? undefined : 'dialog'\}/);
  assert.match(dialogStackSrc, /aria-modal=\{hasInnerDialog \? undefined : 'true'\}/);

  const { MODAL_IDS, MODAL_COMPONENTS } = await import('../src/components/modals/modalRegistry.js');
  assert.equal(MODAL_IDS.COMMAND_PALETTE, 'command_palette');
  assert.ok(MODAL_COMPONENTS[MODAL_IDS.COMMAND_PALETTE]);
});

test('Bundle & CSS Polish: lazy StudyModeStage/CatalogWorkspace, touch-action: pan-y intact, brand vars & desktop-only blur', () => {
  const stageSrc = readSrc('components/StudyModeStage.jsx');
  for (const mode of ['LearnMode', 'MatchMode', 'SpellingMode', 'QuizMode', 'ShadowingMode']) {
    assert.match(stageSrc, new RegExp(`const ${mode} = React\\.lazy\\(`), `StudyModeStage must lazy-load ${mode}`);
  }
  assert.match(stageSrc, /<Suspense\b/);
  assert.match(stageSrc, /activeMode === 'shadowing'/, 'StudyModeStage must wire activeMode === shadowing');
  assert.match(stageSrc, /<ShadowingMode[\s\S]*cards=\{activeSet\?\.cards \|\| \[\]\}[\s\S]*activeSetTitle=\{activeSet\?\.title \|\| ''\}[\s\S]*onExit=\{handleBackToDue\}/);

  const catalogSrc = readSrc('components/catalog/CatalogWorkspace.jsx');
  for (const comp of ['LibraryHome', 'CatalogPreviewModal', 'AttributionPanel', 'DictionaryView']) {
    assert.match(catalogSrc, new RegExp(`const ${comp} = React\\.lazy\\(`), `CatalogWorkspace must lazy-load ${comp}`);
  }

  // AGENTS 2.7: .card-perspective-box MUST keep touch-action: pan-y (NEVER none)
  const css = readCssWithImports('src/index.css');
  const rootCss = postcss.parse(css);
  let sawPanY = false;
  rootCss.walkRules((rule) => {
    if (rule.selectors.includes('.card-perspective-box')) {
      for (const node of rule.nodes) {
        if (node.type === 'decl' && node.prop === 'touch-action') {
          assert.notEqual(node.value.trim(), 'none', '.card-perspective-box touch-action must NEVER be none');
          if (node.value.trim() === 'pan-y') sawPanY = true;
        }
      }
    }
  });
  assert.equal(sawPanY, true, '.card-perspective-box must preserve touch-action: pan-y');

  // Every backdrop-filter: blur(...) in global CSS & admin.css must be inside @media (min-width: 769px)
  const allCssSources = [
    css,
    readSrc('components/admin/admin.css'),
  ];
  for (const srcCss of allCssSources) {
    const astCss = postcss.parse(srcCss);
    astCss.walkDecls(/^(?:-webkit-)?backdrop-filter$/, (decl) => {
      if (!decl.value.includes('blur(')) return;
      let parent = decl.parent;
      let insideDesktopMedia = false;
      while (parent) {
        if (parent.type === 'atrule' && parent.name === 'media' && /min-width:\s*769px/.test(parent.params)) {
          insideDesktopMedia = true;
          break;
        }
        parent = parent.parent;
      }
      assert.equal(
        insideDesktopMedia,
        true,
        `Unguarded mobile backdrop-filter blur found on selector "${decl.parent?.selector}": ${decl.prop}: ${decl.value}`
      );
    });
  }

  // Global :focus-visible ring covers core interactive elements
  assert.ok(css.includes('button:focus-visible'));
  assert.ok(css.includes('.card-face:focus-visible'));
  assert.ok(css.includes('.dict-chip:focus-visible'));
  assert.ok(css.includes('.mode-tab-btn:focus-visible'));
});
