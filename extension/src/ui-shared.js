// QuizFast Extension — Shared UI helpers, SVG icons & Folder-First Destination Picker
(() => {
  'use strict';

  const DEFAULT_FOLDER_NAME = 'Sổ tay Extension';
  const DEFAULT_SET_TITLE = 'Từ lưu nhanh';
  const UNGROUPED_FOLDER_ID = '__ungrouped__';
  const DEFAULT_FOLDER_ID = '__default__';

  const ICONS = {
    speaker: `<svg class="qf-ico-speaker" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg><svg class="qf-ico-wave" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><line class="qf-wave-bar" x1="7" y1="9" x2="7" y2="15"/><line class="qf-wave-bar" x1="12" y1="5" x2="12" y2="19"/><line class="qf-wave-bar" x1="17" y1="9" x2="17" y2="15"/></svg>`,
    speakerSm: `<svg class="qf-ico-speaker" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg><svg class="qf-ico-wave" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><line class="qf-wave-bar" x1="7" y1="9" x2="7" y2="15"/><line class="qf-wave-bar" x1="12" y1="5" x2="12" y2="19"/><line class="qf-wave-bar" x1="17" y1="9" x2="17" y2="15"/></svg>`,
    folder: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>`,
    check: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>`,
    chevronDown: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>`,
    chevronRight: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>`,
    arrowLeft: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>`,
    search: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>`,
    plus: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`,
    close: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
  };

  function escapeHtml(value) {
    return String(value || '').replace(/[&<>"']/g, (ch) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
    ));
  }

  function resolveTheme(pref) {
    if (pref === 'dark') return 'dark';
    if (pref === 'light') return 'light';
    try {
      if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
        return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
      }
    } catch (_) {}
    return 'light';
  }

  function applyTheme(rootEl, pref = 'light') {
    if (!rootEl || typeof rootEl.setAttribute !== 'function') return 'light';
    const mode = resolveTheme(pref);
    rootEl.setAttribute('data-theme', mode);
    return mode;
  }

  function formatDestinationParts(target, sets = [], folders = [], defaultTarget = null) {
    const defFolder = (defaultTarget && defaultTarget.folderName) || DEFAULT_FOLDER_NAME;
    const defSet = (defaultTarget && defaultTarget.setTitle) || DEFAULT_SET_TITLE;
    if (!target || !target.setId) {
      return { folderName: defFolder, setTitle: defSet };
    }
    const foundSet = sets.find((s) => s.id === target.setId);
    const setTitle = (foundSet && foundSet.title) || target.setTitle || defSet;
    let folderName = '';
    if (foundSet && Array.isArray(foundSet.folderIds) && foundSet.folderIds.length) {
      const f = folders.find((item) => item && foundSet.folderIds.includes(item.id));
      if (f && f.name) folderName = f.name;
    }
    if (!folderName) folderName = target.folderName || '';
    return { folderName, setTitle };
  }

  function buildPickerModel({
    sets = [],
    folders = [],
    recentIds = [],
    selectedId = '',
    query = '',
    activeFolderId = null,
    defaultTarget = null,
  } = {}) {
    const defFolderName = (defaultTarget && defaultTarget.folderName) || DEFAULT_FOLDER_NAME;
    const defSetTitle = (defaultTarget && defaultTarget.setTitle) || DEFAULT_SET_TITLE;
    const defFolderRealId = (defaultTarget && defaultTarget.folderId) || null;
    const defSetRealId = (defaultTarget && defaultTarget.setId) || null;

    // Deduplicate sets by id and resolve all folder names defensively
    const validFolders = (Array.isArray(folders) ? folders : []).filter((f) => f && f.id != null && String(f.id).trim() !== '');
    const folderById = new Map();
    for (const f of validFolders) folderById.set(f.id, f);

    const effectiveSelectedId = selectedId || defSetRealId || '';
    const uniqueSets = [];
    const seenSetIds = new Set();
    for (const s of sets) {
      if (!s || !s.id || seenSetIds.has(s.id)) continue;
      seenSetIds.add(s.id);
      const fids = Array.isArray(s.folderIds) ? s.folderIds.filter((fid) => folderById.has(fid)) : [];
      const folderNames = fids.map((fid) => String(folderById.get(fid)?.name || '')).filter(Boolean);
      const primaryFolderName = folderNames[0] || 'Chưa phân loại';
      uniqueSets.push({
        id: s.id,
        title: s.title || '',
        cards: Number(s.cards) || 0,
        folderIds: fids,
        folderNames: folderNames.length ? folderNames : ['Chưa phân loại'],
        folderName: primaryFolderName,
        isDefault: Boolean(defSetRealId && s.id === defSetRealId),
        isSelected: Boolean(effectiveSelectedId && s.id === effectiveSelectedId),
      });
    }

    const virtualDefaultItem = {
      id: '',
      title: defSetTitle,
      cards: null,
      folderIds: [defFolderRealId || DEFAULT_FOLDER_ID],
      folderName: defFolderName,
      isDefault: true,
      isSelected: !selectedId,
    };

    const byId = new Map(uniqueSets.map((s) => [s.id, s]));

    // Recent items (always offer quick jump to default + up to 3 recent real sets)
    const recentItems = [];
    const seenRecent = new Set();
    if (Array.isArray(recentIds)) {
      for (const rid of recentIds) {
        if (!rid || seenRecent.has(rid) || !byId.has(rid)) continue;
        seenRecent.add(rid);
        recentItems.push(byId.get(rid));
        if (recentItems.length >= 3) break;
      }
    }

    // Build folder rows
    const folderRows = [];
    const groupedSetIds = new Set();

    // Put default extension folder first if it exists, or virtual default folder
    const isExtFolderId = (id) => String(id || '').startsWith('folder-extension-import');
    const orderedFolders = [...validFolders].sort((a, b) => {
      const aIsDef = (defFolderRealId && a.id === defFolderRealId) || isExtFolderId(a.id);
      const bIsDef = (defFolderRealId && b.id === defFolderRealId) || isExtFolderId(b.id);
      if (aIsDef && !bIsDef) return -1;
      if (!aIsDef && bIsDef) return 1;
      return 0;
    });

    const hasRealDefFolder = orderedFolders.some(
      (f) => (defFolderRealId && f.id === defFolderRealId) || isExtFolderId(f.id)
    );

    if (!hasRealDefFolder) {
      folderRows.push({
        id: DEFAULT_FOLDER_ID,
        name: defFolderName,
        setCount: 1,
        hasSelected: !selectedId,
        isDefault: true,
        realFolderId: null,
      });
    }

    for (const f of orderedFolders) {
      const members = uniqueSets.filter((s) => s.folderIds.includes(f.id));
      for (const m of members) groupedSetIds.add(m.id);
      const isDefFolder = (defFolderRealId && f.id === defFolderRealId) || isExtFolderId(f.id);
      const needsVirtualDefault = isDefFolder && !defSetRealId;
      folderRows.push({
        id: f.id,
        name: f.name,
        setCount: members.length + (needsVirtualDefault ? 1 : 0),
        hasSelected: members.some((m) => m.isSelected) || (needsVirtualDefault && !selectedId),
        isDefault: isDefFolder,
        realFolderId: f.id,
      });
    }

    const ungroupedSets = uniqueSets.filter((s) => !groupedSetIds.has(s.id));
    if (ungroupedSets.length > 0) {
      folderRows.push({
        id: UNGROUPED_FOLDER_ID,
        name: 'Chưa phân loại',
        setCount: ungroupedSets.length,
        hasSelected: ungroupedSets.some((s) => s.isSelected),
        isDefault: false,
        realFolderId: null,
      });
    }

    const q = String(query || '').trim().toLocaleLowerCase();
    if (q) {
      const matched = [];
      if (!defSetRealId && (defSetTitle.toLocaleLowerCase().includes(q) || defFolderName.toLocaleLowerCase().includes(q))) {
        matched.push(virtualDefaultItem);
      }
      for (const s of uniqueSets) {
        const titleMatch = s.title.toLocaleLowerCase().includes(q);
        const folderMatch = (s.folderNames || [s.folderName]).some((fn) => String(fn || '').toLocaleLowerCase().includes(q));
        if (titleMatch || folderMatch) {
          matched.push(s);
        }
      }
      return {
        view: 'search',
        folderRows,
        recentItems,
        visibleItems: matched,
        activeFolder: null,
      };
    }

    if (activeFolderId) {
      const activeFolder = folderRows.find((f) => f.id === activeFolderId) || null;
      if (activeFolder) {
        let items = [];
        if (activeFolder.id === DEFAULT_FOLDER_ID) {
          items = [virtualDefaultItem];
        } else if (activeFolder.id === UNGROUPED_FOLDER_ID) {
          items = ungroupedSets;
        } else {
          items = uniqueSets.filter((s) => s.folderIds.includes(activeFolder.id));
          if (activeFolder.isDefault && !defSetRealId) {
            items = [virtualDefaultItem, ...items];
          }
        }
        return {
          view: 'sets',
          folderRows,
          recentItems,
          visibleItems: items,
          activeFolder,
        };
      }
    }

    return {
      view: 'folders',
      folderRows,
      recentItems,
      visibleItems: [],
      activeFolder: null,
    };
  }

  function mountDestinationPicker({
    container,
    sets = [],
    folders = [],
    recentIds = [],
    selectedId = '',
    defaultTarget = null,
    onSelect,
    onCreateSet,
    onRefresh,
    onClose,
  }) {
    const state = {
      sets,
      folders,
      recentIds,
      selectedId,
      defaultTarget,
      query: '',
      activeFolderId: null,
      showCreate: false,
      activeIndex: -1,
      creating: false,
      createError: '',
    };

    const root = container.ownerDocument.createElement('div');
    root.className = 'qf-picker';
    root.innerHTML = `
      <div class="qf-picker__search-wrap">
        <span class="qf-picker__search-ico">${ICONS.search}</span>
        <input class="qf-picker__search" type="search" placeholder="Tìm thư mục hoặc bộ từ…" autocomplete="off" aria-label="Tìm thư mục hoặc bộ từ">
      </div>
      <div class="qf-picker__recent" hidden></div>
      <div class="qf-picker__crumb" hidden></div>
      <div class="qf-picker__list" role="listbox"></div>
      <div class="qf-picker__create-form" hidden>
        <input class="qf-input qf-picker__create-input" type="text" placeholder="Tên bộ từ mới…" maxlength="255">
        <div class="qf-picker__create-err" style="font-size:11.5px;color:var(--qf-err)" hidden></div>
        <div class="qf-picker__create-actions">
          <button type="button" class="qf-btn qf-btn--ghost qf-btn--sm qf-picker__create-cancel">Hủy</button>
          <button type="button" class="qf-btn qf-btn--sm qf-picker__create-submit">Tạo &amp; chọn</button>
        </div>
      </div>
      <div class="qf-picker__footer">
        <button type="button" class="qf-link qf-picker__create-toggle">${ICONS.plus}<span>Tạo bộ mới</span></button>
        <button type="button" class="qf-link qf-link--muted qf-picker__refresh">Tải lại</button>
      </div>
    `;

    container.innerHTML = '';
    container.appendChild(root);

    const searchEl = root.querySelector('.qf-picker__search');
    const recentEl = root.querySelector('.qf-picker__recent');
    const crumbEl = root.querySelector('.qf-picker__crumb');
    const listEl = root.querySelector('.qf-picker__list');
    const createFormEl = root.querySelector('.qf-picker__create-form');
    const createInputEl = root.querySelector('.qf-picker__create-input');
    const createErrEl = root.querySelector('.qf-picker__create-err');
    const createSubmitEl = root.querySelector('.qf-picker__create-submit');
    const createCancelEl = root.querySelector('.qf-picker__create-cancel');
    const createToggleEl = root.querySelector('.qf-picker__create-toggle');
    const refreshEl = root.querySelector('.qf-picker__refresh');

    if (!onRefresh && refreshEl) refreshEl.hidden = true;
    if (!onCreateSet && createToggleEl) createToggleEl.hidden = true;

    function selectItem(item) {
      if (typeof onSelect === 'function') {
        onSelect({
          setId: item.id || '',
          setTitle: item.title || DEFAULT_SET_TITLE,
          folderName: item.folderName || '',
        });
      }
    }

    function render() {
      const model = buildPickerModel(state);

      // Recent chips (only in folders root view when there are recent items)
      const showRecent = model.view === 'folders' && model.recentItems.length > 0;
      recentEl.hidden = !showRecent;
      if (showRecent) {
        recentEl.innerHTML = `<span class="qf-picker__recent-lbl">Gần đây</span>` + model.recentItems.map((item) => (
          `<button type="button" class="qf-picker__chip${item.isSelected ? ' is-selected' : ''}" data-recent-id="${escapeHtml(item.id)}" title="${escapeHtml(item.folderName)} · ${escapeHtml(item.title)}">${escapeHtml(item.title)}</button>`
        )).join('');
        recentEl.querySelectorAll('[data-recent-id]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const id = btn.getAttribute('data-recent-id');
            const found = model.recentItems.find((i) => i.id === id);
            if (found) selectItem(found);
          });
        });
      }

      // Breadcrumb (only in sets view)
      crumbEl.hidden = model.view !== 'sets';
      if (model.view === 'sets' && model.activeFolder) {
        crumbEl.innerHTML = `
          <button type="button" class="qf-picker__back">${ICONS.arrowLeft}<span>Thư mục</span></button>
          <span class="qf-picker__crumb-sep">/</span>
          <span class="qf-picker__crumb-cur">${escapeHtml(model.activeFolder.name)}</span>
        `;
        crumbEl.querySelector('.qf-picker__back').addEventListener('click', () => {
          state.activeFolderId = null;
          state.activeIndex = -1;
          render();
          searchEl.focus();
        });
      }

      // Update create button label to reflect active folder
      if (createToggleEl) {
        const span = createToggleEl.querySelector('span');
        if (span) {
          span.textContent = (model.view === 'sets' && model.activeFolder && model.activeFolder.realFolderId)
            ? `Tạo bộ mới trong ${model.activeFolder.name}`
            : 'Tạo bộ mới';
        }
      }

      // Render rows
      const rowNodes = [];
      if (model.view === 'folders') {
        if (!model.folderRows.length) {
          listEl.innerHTML = '<div class="qf-picker__empty">Chưa có thư mục nào.</div>';
        } else {
          listEl.innerHTML = model.folderRows.map((f, idx) => `
            <button type="button" class="qf-picker__row${f.hasSelected ? ' has-selected' : ''}${idx === state.activeIndex ? ' is-active' : ''}" data-folder-id="${escapeHtml(f.id)}">
              <span class="qf-picker__row-ico">${ICONS.folder}</span>
              <span class="qf-picker__row-main">
                <span class="qf-picker__row-title">${escapeHtml(f.name)}</span>
              </span>
              <span class="qf-picker__count">${f.setCount} bộ</span>
              <span class="qf-picker__chev">${ICONS.chevronRight}</span>
            </button>
          `).join('');
          listEl.querySelectorAll('[data-folder-id]').forEach((btn) => {
            rowNodes.push(btn);
            btn.addEventListener('click', () => {
              state.activeFolderId = btn.getAttribute('data-folder-id');
              state.activeIndex = -1;
              render();
            });
          });
        }
      } else {
        const items = model.visibleItems;
        if (!items.length) {
          listEl.innerHTML = `<div class="qf-picker__empty">${model.view === 'search' ? 'Không tìm thấy bộ từ phù hợp.' : 'Thư mục này chưa có bộ từ nào.'}</div>`;
        } else {
          listEl.innerHTML = items.map((item, idx) => `
            <button type="button" role="option" aria-selected="${item.isSelected ? 'true' : 'false'}" class="qf-picker__row${item.isSelected ? ' is-selected' : ''}${idx === state.activeIndex ? ' is-active' : ''}" data-set-id="${escapeHtml(item.id)}" title="${escapeHtml(item.title)}">
              <span class="qf-picker__row-ico">${item.isSelected ? ICONS.check : ''}</span>
              <span class="qf-picker__row-main">
                <span class="qf-picker__row-title">${escapeHtml(item.title)}</span>
                ${model.view === 'search' ? `<span class="qf-picker__row-sub">${escapeHtml(item.folderName)}</span>` : ''}
              </span>
              ${item.cards !== null ? `<span class="qf-picker__count">${item.cards} từ</span>` : '<span class="qf-picker__count">Mặc định</span>'}
            </button>
          `).join('');
          listEl.querySelectorAll('[data-set-id]').forEach((btn, idx) => {
            rowNodes.push(btn);
            btn.addEventListener('click', () => selectItem(items[idx]));
          });
        }
      }

      createFormEl.hidden = !state.showCreate;
      createSubmitEl.disabled = state.creating;
      createErrEl.hidden = !state.createError;
      createErrEl.textContent = state.createError;
    }

    searchEl.addEventListener('input', () => {
      state.query = searchEl.value;
      state.activeIndex = -1;
      render();
    });

    searchEl.addEventListener('keydown', (e) => {
      const model = buildPickerModel(state);
      const count = model.view === 'folders' ? model.folderRows.length : model.visibleItems.length;
      const scrollActiveIntoView = () => {
        const activeRow = listEl.querySelector('.qf-picker__row.is-active');
        if (activeRow && typeof activeRow.scrollIntoView === 'function') {
          activeRow.scrollIntoView({ block: 'nearest' });
        }
      };
      if (e.key === 'ArrowDown' && count > 0) {
        e.preventDefault();
        state.activeIndex = (state.activeIndex + 1) % count;
        render();
        scrollActiveIntoView();
        return;
      }
      if (e.key === 'ArrowUp' && count > 0) {
        e.preventDefault();
        state.activeIndex = state.activeIndex <= 0 ? count - 1 : state.activeIndex - 1;
        render();
        scrollActiveIntoView();
        return;
      }
      if (e.key === 'Enter' && count > 0) {
        e.preventDefault();
        const idx = (state.activeIndex >= 0 && state.activeIndex < count) ? state.activeIndex : 0;
        if (model.view === 'folders') {
          const folderRow = model.folderRows[idx];
          if (folderRow) {
            state.activeFolderId = folderRow.id;
            state.activeIndex = -1;
            render();
          }
        } else {
          const targetItem = model.visibleItems[idx];
          if (targetItem) selectItem(targetItem);
        }
        return;
      }
      if (e.key === 'Backspace' && !searchEl.value && model.view === 'sets') {
        state.activeFolderId = null;
        state.activeIndex = -1;
        render();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (state.showCreate) {
          state.showCreate = false;
          state.createError = '';
          render();
        } else if (model.view === 'sets') {
          state.activeFolderId = null;
          state.activeIndex = -1;
          render();
        } else if (typeof onClose === 'function') {
          onClose();
        }
      }
    });

    if (createToggleEl) {
      createToggleEl.addEventListener('click', () => {
        state.showCreate = !state.showCreate;
        state.createError = '';
        render();
        if (state.showCreate) createInputEl.focus();
      });
    }

    createCancelEl.addEventListener('click', () => {
      state.showCreate = false;
      state.createError = '';
      render();
    });

    async function submitCreate() {
      const title = createInputEl.value.trim();
      if (!title || state.creating || typeof onCreateSet !== 'function') return;
      const model = buildPickerModel(state);
      const folderId = (model.activeFolder && model.activeFolder.realFolderId) || null;
      state.creating = true;
      state.createError = '';
      render();
      try {
        const res = await onCreateSet({ title, folderId });
        if (res && res.ok) {
          createInputEl.value = '';
          state.showCreate = false;
        } else {
          state.createError = (res && res.error) || 'Chưa tạo được bộ từ.';
        }
      } catch (_) {
        state.createError = 'Chưa tạo được bộ từ.';
      } finally {
        state.creating = false;
        render();
      }
    }

    createSubmitEl.addEventListener('click', submitCreate);
    createInputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); submitCreate(); }
      if (e.key === 'Escape') { e.stopPropagation(); state.showCreate = false; state.createError = ''; render(); }
    });

    if (refreshEl && onRefresh) {
      refreshEl.addEventListener('click', () => onRefresh());
    }

    render();

    return {
      update(next = {}) {
        Object.assign(state, next);
        state.activeIndex = -1;
        render();
      },
      focusSearch() {
        searchEl.focus();
      },
      destroy() {
        container.innerHTML = '';
      },
    };
  }

  globalThis.QuizFastUI = {
    DEFAULT_FOLDER_NAME,
    DEFAULT_SET_TITLE,
    UNGROUPED_FOLDER_ID,
    DEFAULT_FOLDER_ID,
    ICONS,
    escapeHtml,
    resolveTheme,
    applyTheme,
    formatDestinationParts,
    buildPickerModel,
    mountDestinationPicker,
  };
})();
