import React from 'react';
import {
  Check,
  Trash2,
  UserCheck,
  Loader2,
  UserCog,
  UserMinus,
  KeyRound,
  Lock,
  Clock,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';

export default function AdminUsersTab({
  pendingUsers,
  approvedUsers,
  actionLoadingId,
  showChangePassword,
  setShowChangePassword,
  currentPassword,
  setCurrentPassword,
  newPassword,
  setNewPassword,
  confirmPassword,
  setConfirmPassword,
  isChangingPassword,
  passwordErrorMsg,
  setPasswordErrorMsg,
  passwordSuccessMsg,
  setPasswordSuccessMsg,
  handleApprove,
  handleRevoke,
  handleToggleRole,
  handleDeleteUser,
  handleResetUserPassword,
  handleChangePassword,
}) {
  return (
    <div className="admin-users-tab">
      {/* Admin Change Password Accordion */}
      <div
        style={{
          background: 'var(--bg-secondary)',
          border: '1px solid var(--border-color)',
          borderRadius: 10,
          overflow: 'hidden',
          marginBottom: 20,
        }}
      >
        <button
          type="button"
          onClick={() => {
            setShowChangePassword(!showChangePassword);
            setPasswordErrorMsg('');
            setPasswordSuccessMsg('');
          }}
          style={{
            width: '100%',
            padding: '12px 16px',
            background: 'none',
            border: 'none',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            cursor: 'pointer',
            color: 'var(--text-primary)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 700, color: 'var(--accent-blue)' }}>
            <Lock size={16} />
            <span>ĐỔI MẬT KHẨU QUẢN TRỊ VIÊN</span>
          </div>
          {showChangePassword ? <ChevronUp size={16} color="var(--accent-blue)" /> : <ChevronDown size={16} color="var(--text-secondary)" />}
        </button>

        {showChangePassword && (
          <form onSubmit={handleChangePassword} style={{ padding: '0 16px 16px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            {passwordErrorMsg && (
              <div style={{ background: 'rgba(255, 82, 99, 0.15)', border: '1px solid var(--accent-red)', color: '#ff8591', padding: '8px 12px', borderRadius: 6, fontSize: 12 }}>
                {passwordErrorMsg}
              </div>
            )}
            {passwordSuccessMsg && (
              <div style={{ background: 'rgba(35, 194, 137, 0.15)', border: '1px solid var(--accent-green)', color: '#23c289', padding: '8px 12px', borderRadius: 6, fontSize: 12 }}>
                {passwordSuccessMsg}
              </div>
            )}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
              <input
                type="password"
                className="form-input"
                placeholder="Mật khẩu hiện tại"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                disabled={isChangingPassword}
                style={{ fontSize: 12, padding: '8px 10px' }}
              />
              <input
                type="password"
                className="form-input"
                placeholder="Mật khẩu mới (≥6 ký tự)"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                disabled={isChangingPassword}
                style={{ fontSize: 12, padding: '8px 10px' }}
              />
              <input
                type="password"
                className="form-input"
                placeholder="Xác nhận mật khẩu mới"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                disabled={isChangingPassword}
                style={{ fontSize: 12, padding: '8px 10px' }}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={isChangingPassword}
                style={{ padding: '6px 14px', fontSize: 12 }}
              >
                {isChangingPassword ? <Loader2 size={14} className="spin-icon" /> : 'Lưu mật khẩu mới'}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Pending Approvals */}
      <div style={{ marginBottom: 24 }}>
        <h3 style={{ fontSize: 15, fontWeight: 700, margin: '0 0 12px', color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 6 }}>
          <Clock size={16} color="#eab308" />
          <span>Yêu Cầu Chờ Duyệt ({pendingUsers.length})</span>
        </h3>

        {pendingUsers.length === 0 ? (
          <div className="sched-empty-card">
            Không có tài khoản nào đang chờ phê duyệt.
          </div>
        ) : (
          <div className="admin-table-container">
            <table className="admin-custom-table">
              <thead>
                <tr>
                  <th>Họ tên</th>
                  <th>Tên đăng nhập</th>
                  <th>Ngày đăng ký</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {pendingUsers.map((u) => (
                  <tr key={u.id}>
                    <td style={{ fontWeight: 600 }}>{u.full_name || '(Chưa đặt)'}</td>
                    <td>@{u.username}</td>
                    <td style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      {u.created_at ? new Date(u.created_at).toLocaleDateString('vi-VN') : '—'}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => handleApprove(u.id, u.username)}
                          disabled={actionLoadingId === u.id}
                        >
                          <Check size={14} />
                          <span>Phê duyệt</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={() => handleDeleteUser(u.id, u.username)}
                          style={{ color: '#ef4444' }}
                          disabled={actionLoadingId === u.id}
                        >
                          <Trash2 size={14} />
                          <span>Từ chối</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Approved Users */}
      <div>
        <h3 style={{ fontSize: 15, fontWeight: 700, margin: '0 0 12px', color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 6 }}>
          <UserCheck size={16} color="#10b981" />
          <span>Thành Viên Đã Kích Hoạt ({approvedUsers.length})</span>
        </h3>

        <div className="admin-table-container">
          <table className="admin-custom-table">
            <thead>
              <tr>
                <th>Thành viên</th>
                <th>Lớp học</th>
                <th>Vai trò</th>
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {approvedUsers.map((u) => (
                <tr key={u.id}>
                  <td>
                    <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                      {u.full_name || u.username}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                      @{u.username}
                    </div>
                  </td>
                  <td>
                    <span className="sched-class-badge">
                      {u.class_name || 'Chưa phân lớp'}
                    </span>
                  </td>
                  <td>
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        color: u.role === 'admin' ? '#7282ff' : '#939bb4',
                        background: u.role === 'admin' ? 'rgba(66, 85, 255, 0.15)' : 'rgba(255,255,255,0.06)',
                        padding: '2px 8px',
                        borderRadius: 6,
                      }}
                    >
                      {u.role === 'admin' ? 'Quản trị viên' : 'Học viên'}
                    </span>
                  </td>
                  <td>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        onClick={() => handleToggleRole(u.id, u.role, u.username)}
                        disabled={actionLoadingId === u.id}
                        title="Chuyển đổi vai trò"
                      >
                        <UserCog size={13} />
                        <span>Đổi vai trò</span>
                      </button>

                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        onClick={() => handleRevoke(u.id, u.username)}
                        disabled={actionLoadingId === u.id}
                        title="Tạm khóa tài khoản"
                        style={{ color: '#f59e0b' }}
                      >
                        <UserMinus size={13} />
                        <span>Khóa</span>
                      </button>

                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        onClick={() => handleResetUserPassword(u.id, u.username)}
                        disabled={actionLoadingId === u.id}
                        title="Đặt lại mật khẩu cho học viên"
                        style={{ color: '#60a5fa' }}
                      >
                        <KeyRound size={13} />
                        <span>Reset</span>
                      </button>

                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        onClick={() => handleDeleteUser(u.id, u.username)}
                        disabled={actionLoadingId === u.id}
                        style={{ color: '#ef4444' }}
                        title="Xóa vĩnh viễn"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
