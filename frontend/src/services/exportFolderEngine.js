/**
 * Folder Management & Multi-Format Export/Import Engine
 * Quản lý thư mục học phần và xuất/nhập đa định dạng: Anki TSV, CSV bảng tính, Full JSON backup.
 */

/**
 * 1. QUẢN LÝ THƯ MỤC (FOLDERS)
 */

export function createFolder(folders = [], { name = '', description = '', color = '#4255ff' } = {}) {
  const newFolder = {
    id: `folder-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim() || 'Thư mục mới',
    description: description.trim(),
    color: color || '#4255ff',
    setIds: [],
    createdAt: new Date().toISOString(),
  };
  return [...folders, newFolder];
}

export function updateFolder(folders = [], folderId, updates = {}) {
  return folders.map((f) => {
    if (f.id !== folderId) return f;
    return { ...f, ...updates };
  });
}

export function deleteFolder(folders = [], folderId) {
  return folders.filter((f) => f.id !== folderId);
}

export function assignSetToFolder(folders = [], folderId, setId) {
  return folders.map((f) => {
    if (f.id !== folderId) return f;
    if (f.setIds.includes(setId)) return f;
    return { ...f, setIds: [...f.setIds, setId] };
  });
}

export function removeSetFromFolder(folders = [], folderId, setId) {
  return folders.map((f) => {
    if (f.id !== folderId) return f;
    return { ...f, setIds: f.setIds.filter((id) => id !== setId) };
  });
}

export const DEFAULT_FOLDER_ID = 'folder-default';
export const DEFAULT_FOLDER_NAME = 'Thư mục mặc định';
export const DEMO_FOLDER_ID = 'folder-demo';
export const DEMO_FOLDER_NAME = 'Thư mục Mẫu';
export const DEMO_SET_IDS = ['set-kokoro-trial', 'set-guest-trial', 'set-guest-fun-daily'];

export function migrateAndEnsureFolders(sets = [], folders = []) {
  if (!Array.isArray(sets)) return Array.isArray(folders) ? folders : [];
  const liveSetIds = new Set(sets.map((s) => s.id));
  const currentFolders = Array.isArray(folders) ? folders : [];

  // B2 fix: Hợp nhất các thư mục mặc định trùng lặp do 2 tab/thiết bị tạo song song.
  // Chỉ gộp khi trùng lặp đúng id canonical DEFAULT_FOLDER_ID hoặc cờ isDefault,
  // không suy diễn từ chuỗi tên tiếng Việt f.name để không nuốt nhầm thư mục do user tự tạo riêng.
  const isDefaultLike = (f) => f && (f.id === DEFAULT_FOLDER_ID || f.isDefault === true);
  const defaultLikeFolders = currentFolders.filter(isDefaultLike);
  
  let effectiveFolders = currentFolders;
  if (defaultLikeFolders.length > 1) {
    const mergedDefaultSetIds = new Set();
    let oldestCreatedAt = new Date().toISOString();
    defaultLikeFolders.forEach((f) => {
      (f.setIds || []).forEach((id) => mergedDefaultSetIds.add(id));
      if (f.createdAt && f.createdAt < oldestCreatedAt) oldestCreatedAt = f.createdAt;
    });
    const canonicalDefault = {
      id: DEFAULT_FOLDER_ID,
      name: DEFAULT_FOLDER_NAME,
      color: '#4255ff',
      setIds: Array.from(mergedDefaultSetIds),
      createdAt: oldestCreatedAt,
      isDefault: true,
    };
    effectiveFolders = [canonicalDefault, ...currentFolders.filter((f) => !isDefaultLike(f))];
  }

  // Nếu user có học phần thực tế (ngoài các bộ mẫu trial demo) nhưng hiện tại không còn thư mục nào:
  // Tự động cung cấp 1 thư mục mặc định chứa toàn bộ học phần
  const hasCustomSets = sets.some((s) => !DEMO_SET_IDS.includes(s.id));
  if (effectiveFolders.length === 0 && hasCustomSets) {
    return [
      {
        id: DEFAULT_FOLDER_ID,
        name: DEFAULT_FOLDER_NAME,
        color: '#4255ff',
        setIds: sets.map((s) => s.id),
        createdAt: new Date().toISOString(),
      },
    ];
  }

  // Dọn dẹp setIds không còn tồn tại (self-healing).
  // Tự động rename-on-load cho DEMO_FOLDER_ID từ "Thư mục Demo" cũ sang "Thư mục Mẫu" chuẩn.
  // KHÔNG bao giờ tự ý hồi sinh thư mục đã xóa hay ép buộc tạo thư mục demo.
  const nextFolders = effectiveFolders.map((f) => {
    let name = f.name;
    if (f.id === DEMO_FOLDER_ID && f.name === 'Thư mục Demo') {
      name = DEMO_FOLDER_NAME;
    }
    let setIds = Array.isArray(f.setIds) ? f.setIds.filter((id) => liveSetIds.has(id)) : [];
    return {
      ...f,
      name,
      setIds,
    };
  });
  return nextFolders;
}

export function deleteFolderSafe(folders = [], folderId, allSets = []) {
  if (!Array.isArray(folders)) return [];
  const target = folders.find((f) => f.id === folderId);
  if (!target) return folders;

  const remainingFolders = folders.filter((f) => f.id !== folderId);

  // Nếu vẫn còn thư mục khác: chuyển các học phần mồ côi (chỉ thuộc thư mục vừa xóa) vào thư mục đầu tiên còn lại.
  // TUYỆT ĐỐI KHÔNG tự động hồi sinh DEFAULT_FOLDER_ID hoặc thư mục demo.
  if (remainingFolders.length > 0) {
    const otherSetIds = new Set();
    for (const f of remainingFolders) {
      for (const id of f.setIds || []) {
        otherSetIds.add(id);
      }
    }
    const orphanedSetIds = (target.setIds || []).filter((id) => !otherSetIds.has(id));
    if (orphanedSetIds.length > 0) {
      const firstFolder = remainingFolders[0];
      const mergedSetIds = Array.from(new Set([...(firstFolder.setIds || []), ...orphanedSetIds]));
      return remainingFolders.map((f) => (f.id === firstFolder.id ? { ...f, setIds: mergedSetIds } : f));
    }
    return remainingFolders;
  }

  // Nếu người dùng xóa hết toàn bộ thư mục (remainingFolders.length === 0):
  // Chỉ khi người dùng còn học phần (> 0 sets) mới tạo 1 thư mục mặc định duy nhất chứa toàn bộ học phần.
  const hasSets = (Array.isArray(allSets) && allSets.length > 0) || (target && Array.isArray(target.setIds) && target.setIds.length > 0);
  if (hasSets) {
    const setIds = Array.isArray(allSets) && allSets.length > 0
      ? allSets.map((s) => s.id)
      : (target.setIds || []);
    const newDefaultFolder = {
      id: DEFAULT_FOLDER_ID,
      name: DEFAULT_FOLDER_NAME,
      color: '#4255ff',
      setIds: Array.from(new Set(setIds)),
      createdAt: new Date().toISOString(),
    };
    return [newDefaultFolder];
  }

  return [];
}


/**
 * 2. XUẤT DỮ LIỆU ANKI TSV (Tab-Separated Values)
 * Tương thích 100% với tính năng Import của Anki Desktop & AnkiMobile
 */
export function exportToAnkiTSV(set) {
  if (!set || !Array.isArray(set.cards) || set.cards.length === 0) {
    return '';
  }

  const rows = set.cards.map((card) => {
    // Xử lý mặt trước (Front)
    let front = (card.term || '').replace(/\t/g, ' ').replace(/\n/g, '<br>');
    if (card.ipa && card.ipa.trim()) {
      front += ` <br><span style="color:#ffcd1f">[${card.ipa.trim()}]</span>`;
    }
    if (card.imageUrl && card.imageUrl.trim()) {
      front += ` <br><img src="${card.imageUrl.trim()}">`;
    }

    // Xử lý mặt sau (Back)
    let back = (card.definition || '').replace(/\t/g, ' ').replace(/\n/g, '<br>');
    if (card.example && card.example.trim()) {
      back += ` <br><i>${card.example.trim().replace(/\n/g, '<br>')}</i>`;
    }
    if (card.example_vi && card.example_vi.trim()) {
      back += ` <br><small style="color:#939bb4">${card.example_vi.trim()}</small>`;
    }

    return `${front}\t${back}`;
  });

  return rows.join('\n');
}

/**
 * 3. XUẤT DỮ LIỆU CSV (Bảng tính Excel / Google Sheets chuẩn RFC 4180)
 */
function escapeCSV(field = '') {
  if (field === null || field === undefined) return '""';
  const str = String(field);
  return `"${str.replace(/"/g, '""')}"`;
}

export function exportToCSV(set) {
  if (!set || !Array.isArray(set.cards)) {
    return '"Term","IPA","Definition","Example","Example_VI","ImageURL"\n';
  }

  const header = '"Term","IPA","Definition","Example","Example_VI","ImageURL"';
  const rows = set.cards.map((card) => {
    return [
      escapeCSV(card.term),
      escapeCSV(card.ipa || ''),
      escapeCSV(card.definition || ''),
      escapeCSV(card.example || ''),
      escapeCSV(card.example_vi || ''),
      escapeCSV(card.imageUrl || ''),
    ].join(',');
  });

  return [header, ...rows].join('\n');
}

/**
 * 3.1. XUẤT TOÀN BỘ THƯ MỤC RA CSV (Multi-Set Folder CSV Export)
 * Định dạng chuẩn RFC 4180: "Term","IPA","Definition","Example","Example_VI","Set"
 * Cột cuối chứa tên học phần kèm .csv, khoảng trắng đổi thành _ (vd: Buổi_1.csv)
 */
export function formatSetTitleForCSV(title = '') {
  const cleanTitle = (title || 'deck').trim().replace(/\s+/g, '_');
  return cleanTitle.toLowerCase().endsWith('.csv') ? cleanTitle : `${cleanTitle}.csv`;
}

export function resolveSetDisplayName(set) {
  if (!set) return 'deck';

  // 1. Explicit sheetTitle or customTitle property
  if (set.sheetTitle && typeof set.sheetTitle === 'string' && set.sheetTitle.trim()) {
    return set.sheetTitle.trim();
  }
  if (set.customTitle && typeof set.customTitle === 'string' && set.customTitle.trim()) {
    return set.customTitle.trim();
  }

  // 2. Check if description has Sheet title/tab pattern:
  // e.g. "Ngày: 20/10 • Buổi 1 • Quizlet: ..." or "Buổi 2 • Từ Google Sheet: ..."
  if (set.description && typeof set.description === 'string') {
    const match = set.description.match(/(?:Ngày:\s*[^•]+•\s*)?([^•]+?)\s*•\s*(?:Quizlet:|Từ Google Sheet:)/i);
    if (match && match[1] && match[1].trim() && !match[1].toLowerCase().includes('quizlet')) {
      return match[1].trim();
    }
  }

  // 3. Fallback to set.title with clean up of [quizlet:...] tag
  const rawTitle = (set.title || 'deck').replace(/\[quizlet:[^\]]*\]/gi, '').trim();
  return rawTitle || 'deck';
}

export function cleanIpaForExport(rawIpa = '') {
  if (!rawIpa || typeof rawIpa !== 'string') return '';
  const str = rawIpa.trim();
  if (!str) return '';

  // 1. Look for /.../ pattern
  const slashMatch = str.match(/\/([^\/\n]+)\//);
  if (slashMatch) {
    return `/${slashMatch[1].trim()}/`;
  }

  // 2. Look for [...] pattern
  const bracketMatch = str.match(/\[([^\]\n]+)\]/);
  if (bracketMatch) {
    return `/${bracketMatch[1].trim().replace(/^\/+|\/+$/g, '')}/`;
  }

  // 3. Strip newlines and take first line
  return str.split(/\r?\n/)[0].trim();
}

export function exportFolderToCSV(folder, sets = []) {
  const header = '"Term","IPA","Definition","Example","Example_VI","Set"';
  if (!folder || !Array.isArray(folder.setIds) || folder.setIds.length === 0 || !Array.isArray(sets)) {
    return `${header}\n`;
  }

  const setMap = new Map(sets.map((s) => [s.id, s]));
  const rows = [];
  let isFirstSet = true;

  for (const setId of folder.setIds) {
    const set = setMap.get(setId);
    if (!set || !Array.isArray(set.cards) || set.cards.length === 0) continue;

    const displayName = resolveSetDisplayName(set);
    const formattedSetName = formatSetTitleForCSV(displayName);

    // Separator between sets: empty row if not first set
    if (!isFirstSet) {
      rows.push('""');
    }
    isFirstSet = false;

    // Set Section Header: "SetName",,,,,
    rows.push([escapeCSV(displayName), '', '', '', '', ''].join(','));

    for (const card of set.cards) {
      rows.push([
        escapeCSV(card.term || ''),
        escapeCSV(cleanIpaForExport(card.ipa || '')),
        escapeCSV(card.definition || ''),
        escapeCSV(card.example || ''),
        escapeCSV(card.example_vi || ''),
        escapeCSV(formattedSetName),
      ].join(','));
    }
  }

  return [header, ...rows].join('\n');
}

/**
 * 4. SAO LƯU & KHÔI PHỤC FULL JSON (Kho lưu trữ toàn diện)
 */
export function exportToJSON(sets = [], folders = [], settings = {}) {
  const payload = {
    version: '1.0',
    exportedAt: new Date().toISOString(),
    sets,
    folders,
    settings,
  };
  return JSON.stringify(payload, null, 2);
}

export function importFromJSON(jsonString) {
  let parsed;
  try {
    parsed = JSON.parse(jsonString);
  } catch (e) {
    throw new Error('JSON không hợp lệ hoặc bị lỗi cú pháp');
  }

  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.sets)) {
    throw new Error('Cấu trúc bản sao lưu không hợp lệ (thiếu danh sách học phần)');
  }

  return {
    version: parsed.version || '1.0',
    exportedAt: parsed.exportedAt || new Date().toISOString(),
    sets: parsed.sets,
    folders: Array.isArray(parsed.folders) ? parsed.folders : [],
    settings: parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : {},
  };
}

/**
 * 5. TRÌNH KÍCH HOẠT TẢI FILE TRÊN TRÌNH DUYỆT (Client-side Downloader)
 */
export function triggerBrowserDownload(filename, textContent, mimeType = 'text/plain;charset=utf-8') {
  const blob = new Blob([textContent], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
