import React, { useState, useMemo } from 'react';
import { X, ArrowRightLeft, CheckCircle2, AlertCircle, Loader2, Sparkles, HardDrive, RefreshCw } from 'lucide-react';
import { linkLegacyAccount, syncUserData, getCurrentUser } from '../services/auth';
import { getUserSetsKey } from '../services/storage';
import { useModalGuards } from '../hooks/useModalGuards';
import { toast } from '../services/toast';

function getBrowserUnsyncedSets(currentUserId) {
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

  scanKey('quizlet_jenny_sets_v1');
  scanKey('quizfast_sets_u_guest');
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('quizfast_sets_')) {
        scanKey(k);
      }
    }
  } catch {}
  return foundSets;
}

export default function LegacyAccountMigrationModal({ isOpen, onClose, onMigrationSuccess, currentUser: propUser }) {
  const [legacyUsername, setLegacyUsername] = useState('');
  const [legacyPassword, setLegacyPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successInfo, setSuccessInfo] = useState(null);
  const [browserSets, setBrowserSets] = useState([]);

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
              const idbSets = getAllReq.result || [];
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

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');

    const cleanUser = legacyUsername.trim();
    if (!cleanUser) {
      setErrorMsg('Vui lòng nhập tên đăng nhập của tài khoản cũ.');
      return;
    }

    setIsLoading(true);
    try {
      const res = await linkLegacyAccount(cleanUser, legacyPassword);
      try {
        localStorage.removeItem('quizfast_sync_etag');
      } catch {}
      setSuccessInfo(res);
      const isActuallyMigrated = (res.sets_count > 0 || res.folders_count > 0);
      toast(res.message || 'Chuyển dữ liệu hoàn tất!', { type: isActuallyMigrated ? 'success' : 'info' });
    } catch (err) {
      console.error('Migration error:', err);
      setErrorMsg(err.message || 'Không thể chuyển dữ liệu. Vui lòng kiểm tra lại tên đăng nhập hoặc mật khẩu cũ.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleImportBrowserSets = () => {
    if (browserSets.length === 0) return;
    try {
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
      syncUserData(newMerged, []);
      toast(`Đã khôi phục thành công ${browserSets.length} học phần từ trình duyệt!`, { type: 'success' });
      if (onMigrationSuccess) onMigrationSuccess();
      onClose();
      window.location.reload();
    } catch (err) {
      console.error('Import browser sets failed:', err);
      toast('Không thể khôi phục bộ từ từ trình duyệt.', { type: 'error' });
    }
  };

  const isDataFound = successInfo && (successInfo.sets_count > 0 || successInfo.folders_count > 0);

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
              <ArrowRightLeft size={20} color="#4255ff" />
            </div>
            <div>
              <h2 className="modal-title" style={{ fontSize: 17, margin: 0 }}>
                Chuyển dữ liệu từ tài khoản cũ
              </h2>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Đồng bộ các bộ từ cũ sang tài khoản Google mới
              </span>
            </div>
          </div>
          <button className="btn btn-icon btn-ghost" onClick={onClose} disabled={isLoading}>
            <X size={20} />
          </button>
        </div>

        {successInfo ? (
          <div style={{ padding: '24px 20px', textAlign: 'center' }}>
            <div style={{
              width: 56,
              height: 56,
              borderRadius: '50%',
              background: isDataFound ? 'rgba(34, 197, 94, 0.15)' : 'rgba(234, 179, 8, 0.15)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 16px auto',
            }}>
              {isDataFound ? (
                <CheckCircle2 size={32} color="#22c55e" />
              ) : (
                <AlertCircle size={32} color="#eab308" />
              )}
            </div>
            <h3 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 8px 0', color: 'var(--text-primary)' }}>
              {isDataFound ? 'Đồng bộ dữ liệu thành công!' : 'Tài khoản cũ chưa có học phần trên máy chủ'}
            </h3>
            <p style={{ fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.5, margin: '0 0 20px 0' }}>
              {isDataFound ? (
                <>
                  Toàn bộ <strong>{successInfo.sets_count} bộ từ</strong> và{' '}
                  <strong>{successInfo.folders_count} thư mục</strong> từ tài khoản cũ đã được hợp nhất an toàn vào tài khoản Google của bạn.
                </>
              ) : (
                <>
                  Tài khoản cũ <strong>@{legacyUsername.trim()}</strong> đã được liên kết nhưng trên hệ thống đám mây chưa có bộ từ nào được lưu.
                </>
              )}
            </p>

            {/* Nếu tìm thấy học phần lưu trên trình duyệt của máy này */}
            {browserSets.length > 0 && (
              <div style={{
                background: 'rgba(66, 85, 255, 0.08)',
                border: '1px solid rgba(66, 85, 255, 0.25)',
                borderRadius: 8,
                padding: '12px 14px',
                textAlign: 'left',
                marginBottom: 16,
                fontSize: 13,
              }}>
                <div style={{ fontWeight: 600, color: '#4255ff', display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                  <HardDrive size={15} /> Phát hiện {browserSets.length} học phần lưu trên máy này
                </div>
                <div style={{ color: 'var(--text-secondary)', marginBottom: 10, lineHeight: 1.4 }}>
                  Có thể trước đây bạn học offline hoặc chưa đồng bộ lên mây. Bạn có muốn nhập các học phần từ máy này vào nick Google không?
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ width: '100%', padding: '8px 12px', fontSize: 13 }}
                  onClick={handleImportBrowserSets}
                >
                  Khôi phục {browserSets.length} học phần từ máy này
                </button>
              </div>
            )}

            <button
              type="button"
              className={isDataFound ? 'btn btn-primary' : 'btn btn-secondary'}
              style={{ width: '100%', padding: '10px' }}
              onClick={() => {
                if (onMigrationSuccess) onMigrationSuccess();
                onClose();
                window.location.reload();
              }}
            >
              {isDataFound ? 'Xem ngay bộ từ của tôi' : 'Đóng'}
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit}>
            <div className="modal-body" style={{ gap: 14 }}>
              {/* Nếu tìm thấy học phần lưu trên trình duyệt của máy này -> Hiển thị NGAY LẬP TỨC để khôi phục 1 chạm */}
              {browserSets.length > 0 && (
                <div style={{
                  background: 'rgba(66, 85, 255, 0.1)',
                  border: '1.5px solid #4255ff',
                  borderRadius: 10,
                  padding: '14px 16px',
                  fontSize: 13,
                }}>
                  <div style={{ fontWeight: 700, color: '#4255ff', display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6, fontSize: 14 }}>
                    <HardDrive size={16} /> Phát hiện {browserSets.length} học phần đang lưu trên máy này
                  </div>
                  <div style={{ color: 'var(--text-secondary)', marginBottom: 12, lineHeight: 1.5 }}>
                    Các học phần này được tìm thấy trong bộ nhớ của trình duyệt. Bạn có thể khôi phục ngay vào tài khoản Google và tự động đồng bộ lên đám mây:
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ width: '100%', padding: '10px 14px', fontSize: 14, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}
                    onClick={handleImportBrowserSets}
                  >
                    <Sparkles size={16} />
                    <span>Khôi phục {browserSets.length} học phần từ máy này</span>
                  </button>
                </div>
              )}

              <div style={{
                background: 'rgba(255, 255, 255, 0.03)',
                border: '1px solid var(--border-color)',
                borderRadius: 8,
                padding: '12px 14px',
                fontSize: 13,
                lineHeight: 1.5,
                color: 'var(--text-secondary)',
              }}>
                <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4, color: 'var(--text-primary)' }}>
                  <ArrowRightLeft size={15} /> Hoặc nhập tên tài khoản cũ trên đám mây
                </div>
                Nếu học phần cũ của bạn được tạo trên một tài khoản khác (ví dụ: nguyenthoai), hãy nhập tên tài khoản cũ bên dưới để chuyển sang tài khoản này.
              </div>

              {errorMsg && (
                <div style={{
                  background: 'rgba(239, 68, 68, 0.15)',
                  border: '1px solid var(--accent-red)',
                  color: '#f87171',
                  padding: '10px 14px',
                  borderRadius: 8,
                  fontSize: 13,
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 8,
                }}>
                  <AlertCircle size={17} style={{ flexShrink: 0, marginTop: 2 }} />
                  <div>{errorMsg}</div>
                </div>
              )}

              <div className="form-group">
                <label className="form-label">Tên đăng nhập tài khoản cũ (*)</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Ví dụ: thoai_nguyen hoặc an_nguyen"
                  value={legacyUsername}
                  onChange={(e) => setLegacyUsername(e.target.value)}
                  disabled={isLoading}
                  autoFocus
                />
              </div>

              <div className="form-group">
                <label className="form-label">Mật khẩu cũ (nếu có)</label>
                <input
                  type="password"
                  className="form-input"
                  placeholder="Mật khẩu của tài khoản cũ"
                  value={legacyPassword}
                  onChange={(e) => setLegacyPassword(e.target.value)}
                  disabled={isLoading}
                />
                <span className="form-hint" style={{ fontSize: 11, color: '#939bb4' }}>
                  Nhập mật khẩu cũ để xác thực bảo mật quyền sở hữu bộ từ.
                </span>
              </div>
            </div>

            <div className="modal-footer">
              <button type="button" className="btn btn-ghost" onClick={onClose} disabled={isLoading}>
                Bỏ qua
              </button>
              <button type="submit" className="btn btn-primary" disabled={isLoading || !legacyUsername.trim()}>
                {isLoading ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    <span>Đang chuyển dữ liệu...</span>
                  </>
                ) : (
                  <>
                    <ArrowRightLeft size={16} />
                    <span>Bắt đầu chuyển dữ liệu</span>
                  </>
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
