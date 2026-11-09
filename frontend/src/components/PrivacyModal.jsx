import React, { useState } from 'react';
import { X, ShieldCheck, Lock, UserCheck, Trash2, Mail, FileText, CheckCircle2 } from 'lucide-react';
import { useModalGuards } from '../hooks/useModalGuards';

export default function PrivacyModal({ isOpen, onClose, initialTab = 'terms' }) {
  const [activeTab, setActiveTab] = useState(initialTab);
  useModalGuards(isOpen, onClose);

  // Sync tab when initialTab changes on open
  React.useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
    }
  }, [isOpen, initialTab]);

  if (!isOpen) return null;

  return (
    <div className="modal-overlay" onClick={onClose} style={{ zIndex: 1300 }}>
      <div
        className="modal-dialog"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: 620, maxHeight: '88vh', display: 'flex', flexDirection: 'column', padding: 0 }}
      >
        <div className="modal-header" style={{ padding: '16px 20px', borderBottom: '1px solid var(--border-color)' }}>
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
              <ShieldCheck size={20} color="#4255ff" />
            </div>
            <div>
              <h2 className="modal-title" style={{ fontSize: 16.5, margin: 0 }}>
                Pháp lý &amp; Bảo mật QuizFast
              </h2>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Điều khoản dịch vụ &amp; Tuân thủ Nghị định 13/2023/NĐ-CP
              </span>
            </div>
          </div>
          <button className="btn btn-icon btn-ghost" onClick={onClose} aria-label="Đóng">
            <X size={20} />
          </button>
        </div>

        {/* Tab Switcher */}
        <div style={{
          display: 'flex',
          background: 'var(--bg-card-hover)',
          padding: 4,
          borderBottom: '1px solid var(--border-color)',
          gap: 4,
        }}>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setActiveTab('terms')}
            style={{
              flex: 1,
              borderRadius: 6,
              border: 'none',
              background: activeTab === 'terms' ? 'var(--bg-card)' : 'transparent',
              color: activeTab === 'terms' ? 'var(--accent-blue)' : 'var(--text-secondary)',
              fontWeight: activeTab === 'terms' ? 700 : 500,
              boxShadow: activeTab === 'terms' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
            }}
          >
            <FileText size={14} style={{ marginRight: 6 }} />
            Điều khoản dịch vụ
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setActiveTab('privacy')}
            style={{
              flex: 1,
              borderRadius: 6,
              border: 'none',
              background: activeTab === 'privacy' ? 'var(--bg-card)' : 'transparent',
              color: activeTab === 'privacy' ? 'var(--accent-blue)' : 'var(--text-secondary)',
              fontWeight: activeTab === 'privacy' ? 700 : 500,
              boxShadow: activeTab === 'privacy' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
            }}
          >
            <Lock size={14} style={{ marginRight: 6 }} />
            Bảo vệ dữ liệu (NĐ 13)
          </button>
        </div>

        <div style={{
          padding: '20px 24px',
          overflowY: 'auto',
          fontSize: 13,
          lineHeight: 1.65,
          color: 'var(--text-secondary)',
          display: 'flex',
          flexDirection: 'column',
          gap: 16,
          flex: 1,
        }}>
          {activeTab === 'terms' ? (
            <>
              <div style={{
                background: 'rgba(34, 197, 94, 0.08)',
                border: '1px solid rgba(34, 197, 94, 0.25)',
                borderRadius: 8,
                padding: '12px 14px',
                color: 'var(--text-primary)',
                fontSize: 12.5,
              }}>
                <strong style={{ color: '#22c55e' }}>Chào mừng bạn đến với QuizFast!</strong> Khi sử dụng ứng dụng, bạn đồng ý với các điều khoản minh bạch sau nhằm xây dựng môi trường học tập hiệu quả và văn minh.
              </div>

              <div>
                <h3 style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)', margin: '0 0 6px 0', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <CheckCircle2 size={16} color="#4255ff" /> 1. Quyền sử dụng dịch vụ
                </h3>
                <p style={{ margin: 0 }}>
                  QuizFast cung cấp nền tảng học từ vựng tiếng Anh theo phương pháp lặp lại ngắt quãng (SRS) cho mục đích học tập cá nhân và phi thương mại. Bạn chịu trách nhiệm bảo mật thông tin thiết bị đăng nhập của mình.
                </p>
              </div>

              <div>
                <h3 style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)', margin: '0 0 6px 0', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <UserCheck size={16} color="#4255ff" /> 2. Quyền sở hữu nội dung học viên
                </h3>
                <p style={{ margin: 0 }}>
                  Toàn bộ danh sách từ vựng, flashcard, câu ví dụ và ghi chú cá nhân do bạn tạo ra thuộc toàn quyền sở hữu của bạn. QuizFast tôn trọng bản quyền nội dung và không bao giờ chiếm đoạt dữ liệu học tập của học viên.
                </p>
              </div>

              <div>
                <h3 style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)', margin: '0 0 6px 0', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Lock size={16} color="#ef4444" /> 3. Hành vi nghiêm cấm
                </h3>
                <p style={{ margin: 0 }}>
                  Nghiêm cấm: (a) Sử dụng bot/crawler tự động gây quá tải hoặc tấn công DDoS hệ thống; (b) Đảo ngược mã nguồn trái phép; (c) Tải lên nội dung xúc phạm, đồi trụy hoặc vi phạm pháp luật Việt Nam.
                </p>
              </div>

              <div>
                <h3 style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)', margin: '0 0 6px 0', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <ShieldCheck size={16} color="#4255ff" /> 4. Giới hạn trách nhiệm
                </h3>
                <p style={{ margin: 0 }}>
                  Dịch vụ được vận hành với nỗ lực cao nhất phục vụ người học. QuizFast không chịu trách nhiệm bồi thường cho các gián đoạn ngoài ý muốn do sự cố viễn thông diện rộng hoặc nguyên nhân bất khả kháng.
                </p>
              </div>

              <div>
                <h3 style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)', margin: '0 0 6px 0', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Trash2 size={16} color="#ef4444" /> 5. Quyền chấm dứt &amp; Xóa tài khoản
                </h3>
                <p style={{ margin: 0 }}>
                  Bạn có toàn quyền ngừng sử dụng và yêu cầu xóa toàn bộ dữ liệu tài khoản vĩnh viễn bất kỳ lúc nào ngay trong phần Cài đặt ứng dụng.
                </p>
              </div>
            </>
          ) : (
            <>
              <div>
                <h3 style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)', margin: '0 0 6px 0', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <UserCheck size={16} color="#4255ff" /> 1. Dữ liệu chúng tôi thu thập khi bạn đăng nhập Google
                </h3>
                <p style={{ margin: 0 }}>
                  Khi bạn lựa chọn đăng nhập bằng Google, QuizFast chỉ nhận các thông tin cơ bản công khai do Google cấp:
                  <strong> Địa chỉ Email</strong>, <strong>Họ tên hiển thị</strong> và <strong>Ảnh đại diện (Avatar)</strong>. QuizFast <u>tuyệt đối không</u> yêu cầu quyền truy cập Google Drive, danh bạ, hay mật khẩu Google của bạn.
                </p>
              </div>

              <div>
                <h3 style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)', margin: '0 0 6px 0', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Mail size={16} color="#4255ff" /> 2. Mục đích xử lý dữ liệu
                </h3>
                <p style={{ margin: 0 }}>
                  Dữ liệu cá nhân chỉ được sử dụng cho đúng 03 mục đích học tập hợp pháp:
                </p>
                <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
                  <li><strong>Định danh học viên:</strong> Phân biệt tài khoản và bảo vệ quyền sở hữu các bộ từ vựng bạn tự tạo.</li>
                  <li><strong>Đồng bộ đám mây:</strong> Lưu trữ tiến độ học, thống kê Streak, điểm số mini-game giữa điện thoại và máy tính.</li>
                  <li><strong>Thông báo quan trọng:</strong> Gửi thông báo an toàn tài khoản hoặc nhắc học tập theo lịch trình bạn tự cài đặt.</li>
                </ul>
              </div>

              <div>
                <h3 style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)', margin: '0 0 6px 0', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Lock size={16} color="#4255ff" /> 3. Cam kết bảo mật &amp; Không chia sẻ bên thứ ba
                </h3>
                <p style={{ margin: 0 }}>
                  QuizFast cam kết:
                </p>
                <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
                  <li><strong>Không bán hoặc chia sẻ:</strong> Tuyệt đối không cung cấp dữ liệu cá nhân của bạn cho bất kỳ đơn vị quảng cáo hay bên thứ ba nào.</li>
                  <li><strong>Không thư rác (Spam):</strong> Chúng tôi không gửi email quảng cáo rác không mong muốn.</li>
                  <li><strong>Mã hóa an toàn:</strong> Toàn bộ dữ liệu truyền tải đều được mã hóa bằng chuẩn HTTPS/TLS tiêu chuẩn cao cấp.</li>
                </ul>
              </div>

              <div>
                <h3 style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)', margin: '0 0 6px 0', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Trash2 size={16} color="#ef4444" /> 4. Quyền của bạn &amp; Quyền xóa dữ liệu (Nghị định 13/2023/NĐ-CP)
                </h3>
                <p style={{ margin: 0 }}>
                  Bạn có toàn quyền kiểm soát dữ liệu của mình bất kỳ lúc nào:
                </p>
                <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
                  <li>Xem, chỉnh sửa hoặc xuất toàn bộ bộ từ vựng cá nhân.</li>
                  <li><strong>Quyền yêu cầu xóa tài khoản:</strong> Bạn có thể tự bấm nút <em>"Xóa tài khoản vĩnh viễn"</em> trong trang Quản lý tài khoản. Khi xóa, toàn bộ dữ liệu email, bộ từ và lịch sử học tập sẽ được xóa sạch khỏi cơ sở dữ liệu ngay lập tức.</li>
                </ul>
              </div>

              <div style={{
                background: 'var(--bg-card-hover)',
                border: '1px solid var(--border-color)',
                borderRadius: 8,
                padding: '12px 14px',
                fontSize: 12,
                color: 'var(--text-secondary)',
              }}>
                Mọi thắc mắc về quyền riêng tư và dữ liệu cá nhân, xin vui lòng liên hệ Ban Quản trị QuizFast qua email: <strong style={{ color: 'var(--text-primary)' }}>calonnuotcabe1010@gmail.com</strong>.
              </div>
            </>
          )}
        </div>

        <div className="modal-footer" style={{ padding: '14px 24px', borderTop: '1px solid var(--border-color)' }}>
          <button type="button" className="btn btn-primary" onClick={onClose} style={{ width: '100%' }}>
            Tôi đã hiểu và đồng ý
          </button>
        </div>
      </div>
    </div>
  );
}
