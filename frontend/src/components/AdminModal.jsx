import React, { useState, useEffect } from 'react';
import { X, Shield, Check, Trash2, UserCheck, AlertCircle, Loader2, RefreshCw, UserCog, UserMinus } from 'lucide-react';
import { fetchAllUsers, approveUser, revokeUser, toggleUserRole, deleteUser } from '../services/auth';

export default function AdminModal({ isOpen, onClose, onUsersUpdated }) {
  const [users, setUsers] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [actionSuccessMsg, setActionSuccessMsg] = useState('');
  const [actionLoadingId, setActionLoadingId] = useState(null);

  const loadUsers = async () => {
    setIsLoading(true);
    setErrorMsg('');
    try {
      const data = await fetchAllUsers();
      setUsers(data);
      if (onUsersUpdated) {
        const pendingCount = data.filter((u) => !u.is_approved).length;
        onUsersUpdated(pendingCount);
      }
    } catch (err) {
      console.error('Fetch users error:', err);
      setErrorMsg(err.message || 'Lỗi khi tải danh sách thành viên.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      loadUsers();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleApprove = async (userId, username) => {
    setActionLoadingId(userId);
    setErrorMsg('');
    setActionSuccessMsg('');
    try {
      await approveUser(userId);
      setActionSuccessMsg(`Đã phê duyệt tài khoản @${username}!`);
      await loadUsers();
    } catch (err) {
      setErrorMsg(err.message || 'Lỗi khi phê duyệt.');
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleRevoke = async (userId, username) => {
    if (!window.confirm(`Bạn có chắc chắn muốn Kick / Thu hồi quyền của @${username}? Người này sẽ bị chặn truy cập và chuyển về danh sách chờ phê duyệt.`)) {
      return;
    }
    setActionLoadingId(userId);
    setErrorMsg('');
    setActionSuccessMsg('');
    try {
      await revokeUser(userId);
      setActionSuccessMsg(`Đã thu hồi quyền truy cập của @${username}.`);
      await loadUsers();
    } catch (err) {
      setErrorMsg(err.message || 'Lỗi khi thu hồi quyền.');
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleToggleRole = async (userId, username) => {
    setActionLoadingId(userId);
    setErrorMsg('');
    setActionSuccessMsg('');
    try {
      const res = await toggleUserRole(userId);
      setActionSuccessMsg(res.message || `Đã cập nhật quyền cho @${username}!`);
      await loadUsers();
    } catch (err) {
      setErrorMsg(err.message || 'Lỗi khi đổi quyền.');
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleDelete = async (userId, username) => {
    if (!window.confirm(`Bạn có chắc chắn muốn xóa vĩnh viễn tài khoản @${username}?`)) {
      return;
    }
    setActionLoadingId(userId);
    setErrorMsg('');
    setActionSuccessMsg('');
    try {
      await deleteUser(userId);
      setActionSuccessMsg(`Đã xóa tài khoản @${username}.`);
      await loadUsers();
    } catch (err) {
      setErrorMsg(err.message || 'Lỗi khi xóa người dùng.');
    } finally {
      setActionLoadingId(null);
    }
  };

  const pendingUsers = users.filter((u) => !u.is_approved);
  const approvedUsers = users.filter((u) => u.is_approved);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-dialog" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 680, maxHeight: '85vh' }}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Shield size={22} color="var(--accent-blue)" />
            <h2 className="modal-title">Quản lý Thành viên Nội bộ</h2>
            {pendingUsers.length > 0 && (
              <span
                style={{
                  background: 'rgba(255, 205, 31, 0.2)',
                  color: '#eab308',
                  fontSize: 12,
                  fontWeight: 700,
                  padding: '2px 8px',
                  borderRadius: 12,
                  border: '1px solid rgba(255, 205, 31, 0.4)',
                }}
              >
                {pendingUsers.length} chờ duyệt
              </span>
            )}
          </div>
          <button className="btn btn-icon btn-ghost" onClick={onClose}>
            <X size={20} />
          </button>
        </div>

        <div className="modal-body" style={{ gap: 16 }}>
          {errorMsg && (
            <div
              style={{
                background: 'rgba(255, 82, 99, 0.15)',
                border: '1px solid var(--accent-red)',
                color: '#ff8591',
                padding: '10px 14px',
                borderRadius: '8px',
                fontSize: '13px',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              <AlertCircle size={16} />
              <div>{errorMsg}</div>
            </div>
          )}

          {actionSuccessMsg && (
            <div
              style={{
                background: 'rgba(35, 194, 137, 0.15)',
                border: '1px solid var(--accent-green)',
                color: '#23c289',
                padding: '10px 14px',
                borderRadius: '8px',
                fontSize: '13px',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              <Check size={16} />
              <div>{actionSuccessMsg}</div>
            </div>
          )}

          {/* Pending Approval Section */}
          {pendingUsers.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: '#eab308', display: 'flex', alignItems: 'center', gap: 6 }}>
                <span>DANH SÁCH CHỜ PHÊ DUYỆT ({pendingUsers.length})</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {pendingUsers.map((u) => (
                  <div
                    key={u.id}
                    style={{
                      background: 'rgba(255, 205, 31, 0.08)',
                      border: '1px solid rgba(255, 205, 31, 0.3)',
                      borderRadius: 10,
                      padding: '12px 16px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                    }}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)' }}>
                          {u.full_name || u.username}
                        </span>
                        <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>@{u.username}</span>
                      </div>
                      <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                        Đăng ký: {u.created_at ? new Date(u.created_at).toLocaleString('vi-VN') : 'Mới đây'}
                      </span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => handleApprove(u.id, u.username)}
                        disabled={actionLoadingId === u.id}
                        style={{
                          background: 'linear-gradient(135deg, #10b981, #059669)',
                          border: 'none',
                          padding: '6px 14px',
                          fontSize: 13,
                          fontWeight: 600,
                        }}
                      >
                        {actionLoadingId === u.id ? (
                          <Loader2 size={14} className="animate-spin" />
                        ) : (
                          <>
                            <UserCheck size={15} />
                            <span>Phê duyệt</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        onClick={() => handleDelete(u.id, u.username)}
                        disabled={actionLoadingId === u.id}
                        title="Từ chối và xóa yêu cầu"
                        style={{
                          padding: '6px 10px',
                          fontSize: 13,
                          color: 'var(--accent-red)',
                          border: '1px solid rgba(255, 82, 99, 0.3)',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 4,
                        }}
                      >
                        <Trash2 size={14} />
                        <span>Từ chối</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* All Approved Users */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-secondary)' }}>
              THÀNH VIÊN ĐÃ DUYỆT ({approvedUsers.length})
            </div>

            {isLoading && users.length === 0 ? (
              <div style={{ textAlign: 'center', padding: 24, color: 'var(--text-secondary)' }}>
                <Loader2 size={24} className="animate-spin" style={{ margin: '0 auto 8px auto' }} />
                <span>Đang tải danh sách...</span>
              </div>
            ) : (
              <div
                style={{
                  maxHeight: 280,
                  overflowY: 'auto',
                  border: '1px solid var(--border-color)',
                  borderRadius: 8,
                  background: 'var(--bg-primary)',
                }}
              >
                {approvedUsers.map((u) => (
                  <div
                    key={u.id}
                    style={{
                      padding: '10px 14px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      borderBottom: '1px solid var(--border-color)',
                    }}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-primary)' }}>
                          {u.full_name || u.username}
                        </span>
                        <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>@{u.username}</span>
                        <span
                          style={{
                            fontSize: 10,
                            fontWeight: 700,
                            padding: '1px 6px',
                            borderRadius: 6,
                            background: u.role === 'admin' ? 'rgba(66, 85, 255, 0.2)' : 'rgba(255, 255, 255, 0.08)',
                            color: u.role === 'admin' ? '#7282ff' : 'var(--text-secondary)',
                          }}
                        >
                          {u.role === 'admin' ? 'ADMIN' : 'HỌC VIÊN'}
                        </span>
                      </div>
                      <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                        {u.sets_count} học phần đã lưu
                      </span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      {u.role !== 'admin' && (
                        <button
                          type="button"
                          className="btn btn-icon btn-ghost"
                          onClick={() => handleRevoke(u.id, u.username)}
                          disabled={actionLoadingId === u.id}
                          title="Kick / Thu hồi quyền phê duyệt (chuyển về danh sách chờ)"
                          style={{ padding: 6, color: '#f59e0b' }}
                        >
                          <UserMinus size={16} />
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-icon btn-ghost"
                        onClick={() => handleToggleRole(u.id, u.username)}
                        disabled={actionLoadingId === u.id}
                        title={`Chuyển quyền thành ${u.role === 'admin' ? 'Học viên' : 'Admin'}`}
                        style={{ padding: 6 }}
                      >
                        <UserCog size={16} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-icon btn-ghost"
                        onClick={() => handleDelete(u.id, u.username)}
                        disabled={actionLoadingId === u.id}
                        title="Xóa vĩnh viễn tài khoản"
                        style={{ padding: 6, color: 'var(--accent-red)' }}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-ghost" onClick={loadUsers} disabled={isLoading}>
            <RefreshCw size={14} className={isLoading ? 'animate-spin' : ''} />
            <span>Làm mới</span>
          </button>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
}
