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
export const DEMO_FOLDER_NAME = 'Thư mục Demo';
export const DEMO_SET_IDS = ['set-guest-trial', 'set-guest-fun-daily'];

export function migrateAndEnsureFolders(sets = [], folders = []) {
  if (!Array.isArray(sets)) return Array.isArray(folders) ? folders : [];
  let nextFolders = Array.isArray(folders) ? [...folders] : [];
  const liveSetIds = new Set(sets.map((s) => s.id));

  // 1. Dọn dẹp setIds không tồn tại trong sets (self-healing)
  nextFolders = nextFolders.map((f) => ({
    ...f,
    setIds: Array.isArray(f.setIds) ? f.setIds.filter((id) => liveSetIds.has(id)) : [],
  }));

  // 2. Tìm các set đã được gán vào ít nhất một thư mục
  const assignedSetIds = new Set();
  for (const f of nextFolders) {
    for (const id of f.setIds || []) {
      assignedSetIds.add(id);
    }
  }

  // 3. Phân loại các set chưa được gán vào thư mục nào
  const unassignedDemoSetIds = [];
  const unassignedUserSetIds = [];

  for (const s of sets) {
    if (!assignedSetIds.has(s.id)) {
      if (DEMO_SET_IDS.includes(s.id)) {
        unassignedDemoSetIds.push(s.id);
      } else {
        unassignedUserSetIds.push(s.id);
      }
    }
  }

  // 4. Nếu có demo sets chưa gán -> gom vào Thư mục Demo
  if (unassignedDemoSetIds.length > 0) {
    let demoFolder = nextFolders.find(
      (f) => f.id === DEMO_FOLDER_ID || (f.name && f.name.toLowerCase().includes('demo'))
    );
    if (demoFolder) {
      const mergedIds = Array.from(new Set([...(demoFolder.setIds || []), ...unassignedDemoSetIds]));
      nextFolders = nextFolders.map((f) => (f.id === demoFolder.id ? { ...f, setIds: mergedIds } : f));
    } else {
      nextFolders.push({
        id: DEMO_FOLDER_ID,
        name: DEMO_FOLDER_NAME,
        color: '#7282ff',
        setIds: unassignedDemoSetIds,
        createdAt: new Date().toISOString(),
      });
    }
  }

  // 5. Nếu có user sets chưa gán -> gom vào Thư mục mặc định
  if (unassignedUserSetIds.length > 0) {
    let defaultFolder = nextFolders.find(
      (f) => f.id === DEFAULT_FOLDER_ID || f.name === DEFAULT_FOLDER_NAME
    );
    if (defaultFolder) {
      const mergedIds = Array.from(new Set([...(defaultFolder.setIds || []), ...unassignedUserSetIds]));
      nextFolders = nextFolders.map((f) => (f.id === defaultFolder.id ? { ...f, setIds: mergedIds } : f));
    } else {
      nextFolders.unshift({
        id: DEFAULT_FOLDER_ID,
        name: DEFAULT_FOLDER_NAME,
        color: '#4255ff',
        setIds: unassignedUserSetIds,
        createdAt: new Date().toISOString(),
      });
    }
  }

  return nextFolders;
}

export function deleteFolderSafe(folders = [], folderId) {
  if (!Array.isArray(folders)) return [];
  const target = folders.find((f) => f.id === folderId);
  if (!target) return folders;

  const remainingFolders = folders.filter((f) => f.id !== folderId);
  const otherSetIds = new Set();
  for (const f of remainingFolders) {
    for (const id of f.setIds || []) {
      otherSetIds.add(id);
    }
  }

  const orphanedSetIds = (target.setIds || []).filter((id) => !otherSetIds.has(id));
  if (orphanedSetIds.length === 0) {
    return remainingFolders;
  }

  let defaultFolder = remainingFolders.find(
    (f) => f.id === DEFAULT_FOLDER_ID || f.name === DEFAULT_FOLDER_NAME
  );
  if (defaultFolder) {
    const updatedSetIds = Array.from(new Set([...(defaultFolder.setIds || []), ...orphanedSetIds]));
    return remainingFolders.map((f) => (f.id === defaultFolder.id ? { ...f, setIds: updatedSetIds } : f));
  } else {
    const newDefaultFolder = {
      id: DEFAULT_FOLDER_ID,
      name: DEFAULT_FOLDER_NAME,
      color: '#4255ff',
      setIds: orphanedSetIds,
      createdAt: new Date().toISOString(),
    };
    return [newDefaultFolder, ...remainingFolders];
  }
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
