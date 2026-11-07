import React, { useState } from 'react';
import { X, ArrowRightLeft, CheckCircle2, AlertCircle, Loader2, Sparkles, ShieldCheck } from 'lucide-react';
import { linkLegacyAccount } from '../services/auth';
import { useModalGuards } from '../hooks/useModalGuards';
import { toast } from '../services/toast';

export default function LegacyAccountMigrationModal({ isOpen, onClose, onMigrationSuccess }) {
  const [legacyUsername, setLegacyUsername] = useState('');
  const [legacyPassword, setLegacyPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successInfo, setSuccessInfo] = useState(null);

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
      setSuccessInfo(res);
      toast(res.message || 'Chuyển dữ liệu thành công!', { type: 'success' });
      if (onMigrationSuccess) {
        onMigrationSuccess();
      }
    } catch (err) {
      console.error('Migration error:', err);
      setErrorMsg(err.message || 'Không thể chuyển dữ liệu. Vui lòng kiểm tra lại tên đăng nhập hoặc mật khẩu cũ.');
    } finally {
      setIsLoading(false);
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
              background: 'rgba(34, 197, 94, 0.15)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 16px auto',
            }}>
              <CheckCircle2 size={32} color="#22c55e" />
            </div>
            <h3 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 8px 0', color: 'var(--text-primary)' }}>
              Đồng bộ dữ liệu thành công!
            </h3>
            <p style={{ fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.5, margin: '0 0 20px 0' }}>
              Toàn bộ <strong>{successInfo.sets_count || 0} bộ từ</strong> và <strong>{successInfo.folders_count || 0} thư mục</strong> từ tài khoản cũ đã được hợp nhất an toàn vào tài khoản Google của bạn.
            </p>
            <button
              type="button"
              className="btn btn-primary"
              style={{ width: '100%', padding: '10px' }}
              onClick={() => {
                onClose();
                window.location.reload();
              }}
            >
              Xem ngay bộ từ của tôi
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit}>
            <div className="modal-body" style={{ gap: 14 }}>
              <div style={{
                background: 'rgba(66, 85, 255, 0.08)',
                border: '1px solid rgba(66, 85, 255, 0.25)',
                borderRadius: 8,
                padding: '12px 14px',
                fontSize: 13,
                lineHeight: 1.5,
                color: 'var(--text-primary)',
              }}>
                <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4, color: '#4255ff' }}>
                  <Sparkles size={15} /> Dành cho thành viên đã có tài khoản trước đây
                </div>
                Hệ thống QuizFast đã chuyển sang đăng nhập 1-chạm bằng Google. Bạn chỉ cần nhập tên tài khoản cũ bên dưới, toàn bộ từ vựng và tiến độ học sẽ được chuyển ngay sang tài khoản Google này!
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
