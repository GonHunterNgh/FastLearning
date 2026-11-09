import React, { useState, useEffect } from 'react';
import { X, CheckCircle2, Sparkles, HardDrive } from 'lucide-react';
import { syncUserData, getCurrentUser } from '../services/auth';
import { getUserSetsKey, getFolders } from '../services/storage';
import { useModalGuards } from '../hooks/useModalGuards';
import { toast } from '../services/toast';

export function getBrowserUnsyncedSets(currentUserId) {
  if (typeof localStorage === 'undefined') return [];
  const systemDemoSetIds = new Set([
    'set-guest-trial',
    'set-guest-fun-daily',
    'set-kokoro-trial',
    'set-demo',
  ]);
  const foundSets = [];
  const seenIds = new Set();

  const scanKey = (k) => {
    try {
      const raw = localStorage.getItem(k);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const s of parsed) {
          if (s && s.id && !systemDemoSetIds.has(s.id) && !seenIds.has(s.id)) {
            seenIds.add(s.id);
            foundSets.push(s);
          }
        }
      }
    } catch {}
  };

  // Chỉ quét key legacy và key của guest hoặc của chính user hiện tại
  scanKey('quizlet_jenny_sets_v1');
  scanKey('quizfast_sets_u_guest');
  if (currentUserId && currentUserId !== 'guest') {
    scanKey(getUserSetsKey(currentUserId));
    scanKey(`quizfast_sets_u_${currentUserId}`);
  }
  return foundSets;
}

export default function LegacyAccountMigrationModal({ isOpen, onClose, onMigrationSuccess, currentUser: propUser }) {
  const [browserSets, setBrowserSets] = useState([]);
  const [isRestoring, setIsRestoring] = useState(false);

  const currentUser = propUser || getCurrentUser();

  useEffect(() => {
    if (!isOpen) {
      setBrowserSets([]);
      return;
    }
    const lsSets = getBrowserUnsyncedSets(currentUser?.id);
    setBrowserSets(lsSets);

    if (typeof indexedDB !== 'undefined') {
      try {
        const req = indexedDB.open('quizfast_user_data_v2');
        req.onsuccess = () => {
          const db = req.result;
          if (db.objectStoreNames.contains('sets')) {
            const tx = db.transaction('sets', 'readonly');
            const store = tx.objectStore('sets');
            const getAllReq = store.getAll();
            getAllReq.onsuccess = () => {
              const targetUid = currentUser?.id ? String(currentUser.id) : 'guest';
              const idbSets = (getAllReq.result || []).filter((s) => {
                if (!s || !s.id) return false;
                const setUid = s.user_id ? String(s.user_id) : 'guest';
                // Chỉ nhận bộ thẻ thuộc chính user này hoặc của guest / legacy không có user_id
                return setUid === 'guest' || (targetUid !== 'guest' && setUid === targetUid);
              });
              const systemDemoSetIds = new Set(['set-guest-trial', 'set-guest-fun-daily', 'set-kokoro-trial', 'set-demo']);
              setBrowserSets((prev) => {
                const merged = [...prev];
                const seen = new Set(prev.map((s) => s.id));
                for (const s of idbSets) {
                  if (s && s.id && !systemDemoSetIds.has(s.id) && !seen.has(s.id)) {
                    seen.add(s.id);
                    merged.push(s);
                  }
                }
                return merged;
              });
              db.close();
            };
            getAllReq.onerror = () => db.close();
          } else {
            db.close();
          }
        };
      } catch {}
    }
  }, [isOpen, currentUser]);

  useModalGuards(isOpen, onClose);

  if (!isOpen) return null;

  const handleImportBrowserSets = () => {
    if (browserSets.length === 0) return;
    try {
      setIsRestoring(true);
      const uid = currentUser?.id || 'guest';
      const userKey = getUserSetsKey(uid);
      let existingSets = [];
      try {
        const raw = localStorage.getItem(userKey);
        if (raw) existingSets = JSON.parse(raw);
      } catch {}
      const existingIds = new Set(existingSets.map((s) => s.id));
      const newMerged = [...existingSets, ...browserSets.filter((s) => !existingIds.has(s.id))];
      localStorage.setItem(userKey, JSON.stringify(newMerged));
      localStorage.removeItem('quizfast_sync_etag');
      const currentFolders = getFolders(uid);
      syncUserData(newMerged, currentFolders);
      toast(`Đã khôi phục thành công ${browserSets.length} học phần và đồng bộ lên đám mây!`, { type: 'success' });
      if (onMigrationSuccess) onMigrationSuccess();
      onClose();
      window.location.reload();
    } catch (err) {
      console.error('Import browser sets failed:', err);
      toast('Không thể khôi phục bộ từ từ trình duyệt.', { type: 'error' });
    } finally {
      setIsRestoring(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose} style={{ zIndex: 1300 }}>
      <div className="modal-dialog" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 480 }}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{
              width: 36,
              height: 36,
              borderRadius: 8,
              background: 'rgba(66, 85, 255, 0.15)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}>
              <HardDrive size={20} color="#4255ff" />
            </div>
            <div>
              <h2 className="modal-title" style={{ fontSize: 17, margin: 0 }}>
                Khôi phục học phần từ máy này
              </h2>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Đồng bộ học phần lưu trên thiết bị lên đám mây
              </span>
            </div>
          </div>
          <button className="btn btn-icon btn-ghost" onClick={onClose}>
            <X size={20} />
          </button>
        </div>

        <div className="modal-body" style={{ gap: 14 }}>
          {browserSets.length > 0 ? (
            <div style={{
              background: 'rgba(66, 85, 255, 0.1)',
              border: '1.5px solid #4255ff',
              borderRadius: 10,
              padding: '16px 18px',
              fontSize: 13,
            }}>
              <div style={{ fontWeight: 700, color: '#4255ff', display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8, fontSize: 15 }}>
                <HardDrive size={18} /> Phát hiện {browserSets.length} học phần đang lưu trên máy này
              </div>
              <div style={{ color: 'var(--text-secondary)', marginBottom: 16, lineHeight: 1.5, fontSize: 13 }}>
                Tìm thấy {browserSets.length} học phần trong bộ nhớ trình duyệt của thiết bị này. Bấm nút bên dưới để khôi phục toàn bộ vào tài khoản và tự động đồng bộ lên đám mây:
              </div>
              <button
                type="button"
                className="btn btn-primary"
                style={{ width: '100%', padding: '12px 16px', fontSize: 14, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}
                onClick={handleImportBrowserSets}
                disabled={isRestoring}
              >
                <Sparkles size={17} />
                <span>{isRestoring ? 'Đang khôi phục...' : `Khôi phục ngay ${browserSets.length} học phần từ máy này`}</span>
              </button>
            </div>
          ) : (
            <div style={{ padding: '24px 16px', textAlign: 'center' }}>
              <div style={{
                width: 52,
                height: 52,
                borderRadius: '50%',
                background: 'rgba(66, 85, 255, 0.1)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto 14px auto',
              }}>
                <CheckCircle2 size={28} color="#4255ff" />
              </div>
              <h3 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 6px 0', color: 'var(--text-primary)' }}>
                Dữ liệu trên máy đã được đồng bộ đầy đủ
              </h3>
              <p style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.5, margin: 0 }}>
                Không phát hiện học phần ngoại tuyến nào chưa được lưu. Toàn bộ học phần của bạn đang được lưu trữ an toàn trên đám mây.
              </p>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose} style={{ width: '100%' }}>
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
}
