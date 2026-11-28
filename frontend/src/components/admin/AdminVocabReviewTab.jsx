import React, { useEffect, useState, useCallback } from 'react';
import { fetchAdminReviewQueue, patchAdminLemma } from '../../services/libraryStore';
import { toast } from '../../services/toast';

export default function AdminVocabReviewTab() {
  const [statusFilter, setStatusFilter] = useState('needs_review');
  const [searchQuery, setSearchQuery] = useState('');
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [draft, setDraft] = useState({});
  const [savingId, setSavingId] = useState(null);

  const loadQueue = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetchAdminReviewQueue({ status: statusFilter, q: searchQuery.trim(), limit: 50, offset: 0 });
      setItems(Array.isArray(res?.items) ? res.items : []);
      setTotal(Number(res?.total || 0));
    } catch (err) {
      toast(err.message || 'Không tải được hàng đợi duyệt từ vựng.', { type: 'error' });
    } finally {
      setIsLoading(false);
    }
  }, [statusFilter, searchQuery]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  const startEdit = (item) => {
    setEditingId(item.lemmaId);
    setDraft({
      ipa: item.ipa || '',
      meaning_vi: item.meaningVi || '',
      meaning_en: item.meaningEn || '',
      example_en: item.exampleEn || '',
      example_vi: item.exampleVi || '',
      status: item.status || 'published',
    });
  };

  const handleSave = async (lemmaId, overrideStatus = null) => {
    setSavingId(lemmaId);
    try {
      const payload = overrideStatus ? { status: overrideStatus } : draft;
      const res = await patchAdminLemma(lemmaId, payload);
      toast(`Đã cập nhật ${lemmaId} (v${res.contentVersion})`, { type: 'success' });
      setEditingId(null);
      await loadQueue();
    } catch (err) {
      toast(err.message || 'Lỗi khi lưu mục từ.', { type: 'error' });
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="admin-vocab-review-tab">
      <div className="report-filters-bar">
        <div className="filter-row filter-row-primary">
          <div className="filter-group">
            <span className="filter-label">Trạng thái:</span>
            <div className="filter-period-pills">
              {[
                { id: 'needs_review', label: 'Cần duyệt' },
                { id: 'draft', label: 'Bản nháp' },
                { id: 'published', label: 'Đã xuất bản' },
                { id: 'all', label: 'Tất cả' },
              ].map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={`pill-btn ${statusFilter === s.id ? 'active' : ''}`}
                  onClick={() => setStatusFilter(s.id)}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
          <div className="filter-group" style={{ marginLeft: 'auto' }}>
            <input
              type="text"
              className="form-input"
              placeholder="Tìm theo từ hoặc nghĩa Việt..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ minWidth: 220 }}
            />
            <button type="button" className="btn btn-secondary btn-sm" onClick={loadQueue} disabled={isLoading}>
              Làm mới ({total})
            </button>
          </div>
        </div>
      </div>

      {isLoading ? (
        <div className="sched-empty-card">Đang tải danh sách từ vựng...</div>
      ) : items.length === 0 ? (
        <div className="sched-empty-card">Không có mục từ nào khớp bộ lọc hiện tại.</div>
      ) : (
        <div className="admin-table-container">
          <table className="admin-custom-table">
            <thead>
              <tr>
                <th>Từ / POS / IPA</th>
                <th>Nghĩa Việt &amp; Anh</th>
                <th>Câu ví dụ song ngữ</th>
                <th>Trạng thái</th>
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const isEditing = editingId === item.lemmaId;
                return (
                  <tr key={item.lemmaId}>
                    <td>
                      <strong>{item.word}</strong> ({item.pos})
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                        {isEditing ? (
                          <input className="form-input" value={draft.ipa} onChange={(e) => setDraft({ ...draft, ipa: e.target.value })} />
                        ) : (
                          <span>{item.ipa} • v{item.contentVersion}</span>
                        )}
                      </div>
                    </td>
                    <td>
                      {isEditing ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <input className="form-input" value={draft.meaning_vi} onChange={(e) => setDraft({ ...draft, meaning_vi: e.target.value })} placeholder="Nghĩa tiếng Việt" />
                          <input className="form-input" value={draft.meaning_en} onChange={(e) => setDraft({ ...draft, meaning_en: e.target.value })} placeholder="Nghĩa tiếng Anh" />
                        </div>
                      ) : (
                        <>
                          <div style={{ fontWeight: 600 }}>{item.meaningVi}</div>
                          <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{item.meaningEn}</div>
                        </>
                      )}
                    </td>
                    <td>
                      {isEditing ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <input className="form-input" value={draft.example_en} onChange={(e) => setDraft({ ...draft, example_en: e.target.value })} placeholder="Ví dụ EN" />
                          <input className="form-input" value={draft.example_vi} onChange={(e) => setDraft({ ...draft, example_vi: e.target.value })} placeholder="Ví dụ VI" />
                        </div>
                      ) : (
                        <>
                          <div>{item.exampleEn}</div>
                          <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{item.exampleVi}</div>
                        </>
                      )}
                    </td>
                    <td>
                      {isEditing ? (
                        <select className="form-input" value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value })}>
                          <option value="published">published</option>
                          <option value="needs_review">needs_review</option>
                          <option value="draft">draft</option>
                        </select>
                      ) : (
                        <span className="sched-class-badge">{item.status}</span>
                      )}
                    </td>
                    <td>
                      {isEditing ? (
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button type="button" className="btn btn-primary btn-sm" disabled={savingId === item.lemmaId} onClick={() => handleSave(item.lemmaId)}>
                            Lưu
                          </button>
                          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingId(null)}>
                            Hủy
                          </button>
                        </div>
                      ) : (
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => startEdit(item)}>
                            Sửa
                          </button>
                          {item.status !== 'published' && (
                            <button type="button" className="btn btn-primary btn-sm" disabled={savingId === item.lemmaId} onClick={() => handleSave(item.lemmaId, 'published')}>
                              Duyệt
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
