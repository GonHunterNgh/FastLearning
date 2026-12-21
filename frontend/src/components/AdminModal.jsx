import React, { useState, useEffect } from 'react';
import './admin/admin.css';
import {
  X,
  Shield,
  Check,
  Trash2,
  UserCheck,
  AlertCircle,
  Loader2,
  RefreshCw,
  UserCog,
  UserMinus,
  KeyRound,
  Lock,
  ChevronDown,
  ChevronUp,
  GraduationCap,
  Users,
  CheckCircle2,
  Clock,
  BookOpen,
  Edit3,
  MessageSquare,
  Flag,
  Volume2,
  Bug,
  Calendar,
  CalendarDays,
  Sparkles,
  Plus,
  Bell,
} from 'lucide-react';
import {
  fetchAllUsers,
  approveUser,
  revokeUser,
  toggleUserRole,
  deleteUser,
  changeAdminPassword,
  resetUserPassword,
  fetchClassProgress,
  assignUserClass,
} from '../services/auth';
import {
  fetchAdminFeedbacks,
  updateAdminFeedbackStatus,
  deleteAdminFeedback,
  fetchAdminSchedules,
  createAdminSchedule,
  deleteAdminSchedule,
  seedMockSchedules,
  clearAllSchedules,
  sendDueReminders,
} from '../services/api';
import { toast } from '../services/toast';
import { useConfirm } from './ConfirmProvider';
import { useModalGuards } from '../hooks/useModalGuards';

export default function AdminModal({
  isOpen,
  onClose,
  onUsersUpdated,
  sets = [],
  simulatedDate = '',
  onSetSimulatedDate,
  onSchedulesUpdated,
}) {
  const { confirmDialog, promptDialog } = useConfirm();
  const [activeTab, setActiveTab] = useState('classes'); // 'classes' | 'users' | 'feedbacks' | 'schedules'
  const [classProgressData, setClassProgressData] = useState(null);
  const [selectedClass, setSelectedClass] = useState('all');
  const [isClassLoading, setIsClassLoading] = useState(false);
  const [editingUserId, setEditingUserId] = useState(null);
  const [tempClassName, setTempClassName] = useState('');

  // Schedules state
  const [schedules, setSchedules] = useState([]);
  const [scheduleClassFilter, setScheduleClassFilter] = useState('all');
  const [isSchedulesLoading, setIsSchedulesLoading] = useState(false);
  const [isAddScheduleOpen, setIsAddScheduleOpen] = useState(false);
  const [newScheduleSetId, setNewScheduleSetId] = useState('');
  const [newScheduleClass, setNewScheduleClass] = useState('all');
  const [newScheduleDate, setNewScheduleDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [newScheduleNote, setNewScheduleNote] = useState('');
  const [isSubmittingSchedule, setIsSubmittingSchedule] = useState(false);
  const [isSendingReminders, setIsSendingReminders] = useState(false);

  // Feedbacks state
  const [feedbacks, setFeedbacks] = useState([]);
  const [feedbackFilter, setFeedbackFilter] = useState('all'); // 'all' | 'open' | 'resolved'
  const [isFeedbacksLoading, setIsFeedbacksLoading] = useState(false);
  const [unreadFeedbackCount, setUnreadFeedbackCount] = useState(0);

  const [users, setUsers] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [actionSuccessMsg, setActionSuccessMsg] = useState('');
  const [actionLoadingId, setActionLoadingId] = useState(null);

  // Admin Change Password states
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [passwordSuccessMsg, setPasswordSuccessMsg] = useState('');
  const [passwordErrorMsg, setPasswordErrorMsg] = useState('');

  const loadUsers = async () => {
    setIsLoading(true);
    setErrorMsg('');
    try {
      const data = await fetchAllUsers();
      setUsers(data);
      if (onUsersUpdated) {
        const pendingCount = data.filter((u) => !u.is_approved && !u.username?.includes('_migrated_')).length;
        onUsersUpdated(pendingCount);
      }
    } catch (err) {
      console.error('Fetch users error:', err);
      setErrorMsg(err.message || 'Lỗi khi tải danh sách thành viên.');
    } finally {
      setIsLoading(false);
    }
  };

  const loadClassProgress = async (cls = selectedClass) => {
    setIsClassLoading(true);
    try {
      const data = await fetchClassProgress(cls);
      setClassProgressData(data);
    } catch (err) {
      console.error('Fetch class progress error:', err);
      setErrorMsg(err.message || 'Lỗi khi tải tiến độ lớp học.');
    } finally {
      setIsClassLoading(false);
    }
  };

  const handleUpdateClass = async (userId, targetClass) => {
    if (!targetClass.trim()) return;
    try {
      await assignUserClass(userId, targetClass.trim());
      setActionSuccessMsg('Đã chuyển lớp học thành công!');
      setEditingUserId(null);
      await loadClassProgress(selectedClass);
    } catch (err) {
      setErrorMsg(err.message || 'Lỗi khi đổi lớp học.');
    }
  };

  const loadFeedbacks = async (filter = feedbackFilter) => {
    setIsFeedbacksLoading(true);
    try {
      const data = await fetchAdminFeedbacks(filter === 'all' ? '' : filter);
      setFeedbacks(data.feedbacks || []);
      setUnreadFeedbackCount(data.unread_count || 0);
    } catch (err) {
      console.error('Fetch feedbacks error:', err);
    } finally {
      setIsFeedbacksLoading(false);
    }
  };

  const handleUpdateStatus = async (id, newStatus) => {
    try {
      await updateAdminFeedbackStatus(id, newStatus);
      setFeedbacks((prev) =>
        prev.map((fb) => (fb.id === id ? { ...fb, status: newStatus } : fb))
      );
      if (newStatus === 'resolved') {
        setUnreadFeedbackCount((prev) => Math.max(0, prev - 1));
      } else {
        setUnreadFeedbackCount((prev) => prev + 1);
      }
    } catch (err) {
      toast(err.message || 'Lỗi cập nhật trạng thái', { type: 'error' });
    }
  };

  const handleDeleteFeedbackItem = async (id) => {
    const ok = await confirmDialog({
      title: 'Xóa phản hồi',
      message: 'Bạn có chắc muốn xóa phản hồi này?',
      confirmLabel: 'Xóa',
    });
    if (!ok) return;
    try {
      await deleteAdminFeedback(id);
      setFeedbacks((prev) => prev.filter((fb) => fb.id !== id));
    } catch (err) {
      toast(err.message || 'Lỗi xóa phản hồi', { type: 'error' });
    }
  };

  const loadSchedules = async (cls = scheduleClassFilter) => {
    setIsSchedulesLoading(true);
    try {
      const data = await fetchAdminSchedules(cls);
      setSchedules(data);
    } catch (err) {
      console.error('Fetch schedules error:', err);
      setErrorMsg(err.message || 'Lỗi khi tải lịch học.');
    } finally {
      setIsSchedulesLoading(false);
    }
  };

  const handleCreateSchedule = async (e) => {
    if (e) e.preventDefault();
    if (!newScheduleSetId) {
      setErrorMsg('Vui lòng chọn hoặc nhập bộ từ vựng.');
      return;
    }
    const foundSet = sets.find((s) => s.id === newScheduleSetId);
    const setTitle = foundSet ? foundSet.title : newScheduleSetId;

    setIsSubmittingSchedule(true);
    try {
      await createAdminSchedule({
        setId: newScheduleSetId,
        setTitle,
        className: newScheduleClass,
        scheduledDate: newScheduleDate,
        note: newScheduleNote,
      });
      setActionSuccessMsg('Đã thêm lịch học thành công!');
      setNewScheduleNote('');
      setIsAddScheduleOpen(false);
      await loadSchedules(scheduleClassFilter);
      if (onSchedulesUpdated) onSchedulesUpdated();
    } catch (err) {
      setErrorMsg(err.message || 'Lỗi khi thêm lịch học.');
    } finally {
      setIsSubmittingSchedule(false);
    }
  };

  const handleDeleteSchedule = async (id) => {
    const ok = await confirmDialog({
      title: 'Xóa lịch học',
      message: 'Bạn có chắc chắn muốn xóa lịch học này không?',
      confirmLabel: 'Xóa',
    });
    if (!ok) return;
    try {
      await deleteAdminSchedule(id);
      setSchedules((prev) => prev.filter((s) => s.id !== id));
      setActionSuccessMsg('Đã xóa lịch học.');
      if (onSchedulesUpdated) onSchedulesUpdated();
    } catch (err) {
      setErrorMsg(err.message || 'Lỗi khi xóa lịch học.');
    }
  };

  const handleSeedMock = async () => {
    setIsSchedulesLoading(true);
    try {
      const res = await seedMockSchedules(simulatedDate || null);
      setActionSuccessMsg(res.message || 'Đã tạo lịch mẫu 7 ngày thành công!');
      await loadSchedules(scheduleClassFilter);
      if (onSchedulesUpdated) onSchedulesUpdated();
    } catch (err) {
      setErrorMsg(err.message || 'Lỗi khi tạo lịch mẫu.');
    } finally {
      setIsSchedulesLoading(false);
    }
  };

  const handleClearAll = async () => {
    const ok = await confirmDialog({
      title: 'Xóa toàn bộ lịch học',
      message: 'Bạn có chắc chắn muốn xóa sạch toàn bộ lịch học không?',
      confirmLabel: 'Xóa sạch',
    });
    if (!ok) return;
    setIsSchedulesLoading(true);
    try {
      await clearAllSchedules();
      setSchedules([]);
      setActionSuccessMsg('Đã xóa toàn bộ lịch học.');
      if (onSchedulesUpdated) onSchedulesUpdated();
    } catch (err) {
      setErrorMsg(err.message || 'Lỗi khi xóa lịch.');
    } finally {
      setIsSchedulesLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      loadFeedbacks();
      loadSchedules(scheduleClassFilter);
    }
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) {
      loadUsers();
      loadClassProgress(selectedClass);
    }
  }, [isOpen]);

  useModalGuards(isOpen, onClose);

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
    const ok = await confirmDialog({
      title: 'Thu hồi quyền truy cập',
      message: `Bạn có chắc chắn muốn Kick / Thu hồi quyền của @${username}? Người này sẽ bị chặn truy cập và chuyển về danh sách chờ phê duyệt.`,
      confirmLabel: 'Thu hồi',
    });
    if (!ok) return;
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
    const ok = await confirmDialog({
      title: 'Xóa tài khoản',
      message: `Bạn có chắc chắn muốn xóa vĩnh viễn tài khoản @${username}?`,
      confirmLabel: 'Xóa vĩnh viễn',
    });
    if (!ok) return;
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

  const handleResetPassword = async (userId, username) => {
    const input = await promptDialog({
      title: 'Cấp lại mật khẩu',
      message: `Nhập mật khẩu mới cho học viên @${username}. Để trống sẽ tự động đặt mặc định là 123456.`,
      inputType: 'password',
      placeholder: '123456',
      defaultValue: '123456',
    });
    if (input === null) return; // Hủy

    const newPw = input.trim();
    if (newPw.length < 6) {
      setErrorMsg('Mật khẩu mới phải có ít nhất 6 ký tự.');
      return;
    }

    setActionLoadingId(userId);
    setErrorMsg('');
    setActionSuccessMsg('');
    try {
      const res = await resetUserPassword(userId, newPw);
      setActionSuccessMsg(`Đã cấp lại mật khẩu cho @${username} thành: ${res.new_password || res.temp_password || newPw}`);
    } catch (err) {
      setErrorMsg(err.message || 'Lỗi khi cấp lại mật khẩu.');
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setPasswordErrorMsg('');
    setPasswordSuccessMsg('');

    if (!currentPassword.trim()) {
      setPasswordErrorMsg('Vui lòng nhập mật khẩu hiện tại.');
      return;
    }
    if (newPassword.length < 6) {
      setPasswordErrorMsg('Mật khẩu mới phải có ít nhất 6 ký tự.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordErrorMsg('Xác nhận mật khẩu mới không khớp.');
      return;
    }

    setIsChangingPassword(true);
    try {
      const res = await changeAdminPassword(currentPassword, newPassword);
      setPasswordSuccessMsg(res.message || 'Đã đổi mật khẩu Quản trị viên thành công!');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err) {
      setPasswordErrorMsg(err.message || 'Lỗi khi đổi mật khẩu.');
    } finally {
      setIsChangingPassword(false);
    }
  };

  const pendingUsers = users.filter((u) => !u.is_approved && !u.username?.includes('_migrated_'));
  const approvedUsers = users.filter((u) => u.is_approved);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-dialog" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 840, maxHeight: '88vh' }}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Shield size={22} color="var(--accent-blue)" />
            <h2 className="modal-title">Quản Lý & Giám Sát Hệ Thống</h2>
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

        {/* Navigation Tabs */}
        <div style={{ display: 'flex', gap: 8, padding: '0 24px', borderBottom: '1px solid var(--border-color)', background: 'var(--bg-secondary)' }}>
          <button
            type="button"
            className={`btn btn-ghost btn-sm ${activeTab === 'classes' ? 'active' : ''}`}
            onClick={() => {
              setActiveTab('classes');
              loadClassProgress(selectedClass);
            }}
            style={{
              padding: '10px 16px',
              borderRadius: 0,
              borderBottom: activeTab === 'classes' ? '2px solid #4255ff' : '2px solid transparent',
              color: activeTab === 'classes' ? '#4255ff' : 'var(--text-secondary)',
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <GraduationCap size={16} />
            <span>Giám Sát Tiến Độ Lớp Học</span>
          </button>

          <button
            type="button"
            className={`btn btn-ghost btn-sm ${activeTab === 'users' ? 'active' : ''}`}
            onClick={() => setActiveTab('users')}
            style={{
              padding: '10px 16px',
              borderRadius: 0,
              borderBottom: activeTab === 'users' ? '2px solid #4255ff' : '2px solid transparent',
              color: activeTab === 'users' ? '#4255ff' : 'var(--text-secondary)',
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <Users size={16} />
            <span>Thành Viên & Phê Duyệt</span>
            {pendingUsers.length > 0 && (
              <span
                style={{
                  background: 'rgba(255, 205, 31, 0.2)',
                  color: '#eab308',
                  fontSize: 10,
                  fontWeight: 800,
                  padding: '1px 6px',
                  borderRadius: 10,
                  marginLeft: 4,
                }}
              >
                {pendingUsers.length}
              </span>
            )}
          </button>

          <button
            type="button"
            className={`btn btn-ghost btn-sm ${activeTab === 'feedbacks' ? 'active' : ''}`}
            onClick={() => {
              setActiveTab('feedbacks');
              loadFeedbacks();
            }}
            style={{
              padding: '10px 16px',
              borderRadius: 0,
              borderBottom: activeTab === 'feedbacks' ? '2px solid #4255ff' : '2px solid transparent',
              color: activeTab === 'feedbacks' ? '#4255ff' : 'var(--text-secondary)',
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <MessageSquare size={16} />
            <span>Báo Lỗi & Góp Ý</span>
            {unreadFeedbackCount > 0 && (
              <span
                style={{
                  background: '#ef4444',
                  color: '#ffffff',
                  fontSize: 10,
                  fontWeight: 800,
                  padding: '1px 6px',
                  borderRadius: 10,
                  marginLeft: 4,
                }}
              >
                {unreadFeedbackCount}
              </span>
            )}
          </button>

          <button
            type="button"
            className={`btn btn-ghost btn-sm ${activeTab === 'schedules' ? 'active' : ''}`}
            onClick={() => {
              setActiveTab('schedules');
              loadSchedules();
            }}
            style={{
              padding: '10px 16px',
              borderRadius: 0,
              borderBottom: activeTab === 'schedules' ? '2px solid #4255ff' : '2px solid transparent',
              color: activeTab === 'schedules' ? '#4255ff' : 'var(--text-secondary)',
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <Calendar size={16} />
            <span>Lịch Học & Phân Bổ</span>
            {schedules.length > 0 && (
              <span
                style={{
                  background: 'rgba(66, 85, 255, 0.25)',
                  color: '#7282ff',
                  fontSize: 10,
                  fontWeight: 800,
                  padding: '1px 6px',
                  borderRadius: 10,
                  marginLeft: 4,
                }}
              >
                {schedules.length}
              </span>
            )}
          </button>
        </div>

        {activeTab === 'classes' ? (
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

            {/* Class filter and reload */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)' }}>Chọn Lớp:</span>
                <select
                  value={selectedClass}
                  onChange={(e) => {
                    const cls = e.target.value;
                    setSelectedClass(cls);
                    loadClassProgress(cls);
                  }}
                  style={{
                    backgroundColor: 'var(--bg-secondary)',
                    border: '1px solid var(--border-color)',
                    color: 'var(--text-primary)',
                    padding: '6px 34px 6px 12px',
                    borderRadius: 8,
                    fontSize: 13,
                    fontWeight: 600,
                  }}
                >
                  <option value="all">Tất cả các lớp ({classProgressData?.summary?.total_students || 0} học viên)</option>
                  {(classProgressData?.classes || []).map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={async () => {
                    setIsSendingReminders(true);
                    try {
                      const res = await sendDueReminders();
                      setActionSuccessMsg(res.message || 'Đã gửi nhắc học siêu dễ thương thành công!');
                    } catch (e) {
                      setErrorMsg(e.message || 'Lỗi gửi thông báo nhắc học');
                    } finally {
                      setIsSendingReminders(false);
                    }
                  }}
                  disabled={isSendingReminders}
                  title="Gửi thông báo đẩy với văn phong dễ thương đến toàn bộ học viên có từ vựng đến hạn hôm nay"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#f59e0b', borderColor: 'rgba(245, 158, 11, 0.4)' }}
                >
                  <Bell size={13} />
                  <span>{isSendingReminders ? 'Đang gửi...' : '💌 Gửi nhắc học (Văn đáng yêu)'}</span>
                </button>

                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => loadClassProgress(selectedClass)}
                  disabled={isClassLoading}
                  style={{ padding: '6px 12px' }}
                >
                  <RefreshCw size={13} className={isClassLoading ? 'animate-spin' : ''} />
                  <span>Cập nhật</span>
                </button>
              </div>
            </div>

            {/* 4 Summary Metric Cards */}
            {classProgressData?.summary && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
                <div style={{ background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 10, padding: '12px 14px' }}>
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)', fontWeight: 600 }}>TỔNG HỌC VIÊN</div>
                  <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--text-primary)', marginTop: 4 }}>
                    {classProgressData.summary.total_students}
                  </div>
                </div>

                <div style={{ background: 'rgba(34, 197, 94, 0.08)', border: '1px solid rgba(34, 197, 94, 0.3)', borderRadius: 10, padding: '12px 14px' }}>
                  <div style={{ fontSize: 11, color: '#22c55e', fontWeight: 600 }}>🟢 ĐÃ HỌC HÔM NAY</div>
                  <div style={{ fontSize: 20, fontWeight: 800, color: '#22c55e', marginTop: 4 }}>
                    {classProgressData.summary.studied_today}
                  </div>
                </div>

                <div style={{ background: 'rgba(234, 179, 8, 0.08)', border: '1px solid rgba(234, 179, 8, 0.3)', borderRadius: 10, padding: '12px 14px' }}>
                  <div style={{ fontSize: 11, color: '#eab308', fontWeight: 600 }}>⚠️ CHƯA HỌC HÔM NAY</div>
                  <div style={{ fontSize: 20, fontWeight: 800, color: '#eab308', marginTop: 4 }}>
                    {classProgressData.summary.pending_study}
                  </div>
                </div>

                <div style={{ background: 'rgba(168, 85, 247, 0.08)', border: '1px solid rgba(168, 85, 247, 0.3)', borderRadius: 10, padding: '12px 14px' }}>
                  <div style={{ fontSize: 11, color: '#a855f7', fontWeight: 600 }}>🎯 TỪ ĐÃ NẮM VỮNG</div>
                  <div style={{ fontSize: 20, fontWeight: 800, color: '#a855f7', marginTop: 4 }}>
                    {classProgressData.summary.total_mastered_words} <span style={{ fontSize: 12, fontWeight: 500 }}>từ</span>
                  </div>
                </div>
              </div>
            )}

            {/* Students Progress Table */}
            <div style={{ background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 10, overflow: 'hidden' }}>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
                  <thead>
                    <tr style={{ background: 'rgba(255, 255, 255, 0.03)', borderBottom: '1px solid var(--border-color)', color: 'var(--text-secondary)' }}>
                      <th style={{ padding: '10px 14px' }}>Học viên</th>
                      <th style={{ padding: '10px 14px' }}>Lớp</th>
                      <th style={{ padding: '10px 14px' }}>Hôm nay</th>
                      <th style={{ padding: '10px 14px' }}>Cần ôn</th>
                      <th style={{ padding: '10px 14px' }}>Đã thuộc</th>
                    </tr>
                  </thead>
                  <tbody>
                    {isClassLoading ? (
                      <tr>
                        <td colSpan={5} style={{ padding: 30, textAlign: 'center', color: 'var(--text-secondary)' }}>
                          <Loader2 size={20} className="animate-spin" style={{ margin: '0 auto 8px' }} />
                          <div>Đang tải tiến độ học tập...</div>
                        </td>
                      </tr>
                    ) : (classProgressData?.students || []).length === 0 ? (
                      <tr>
                        <td colSpan={5} style={{ padding: 30, textAlign: 'center', color: 'var(--text-secondary)' }}>
                          Chưa có học viên nào trong lớp này.
                        </td>
                      </tr>
                    ) : (
                      classProgressData.students.map((stu) => (
                        <tr key={stu.id} style={{ borderBottom: '1px solid rgba(255, 255, 255, 0.05)' }}>
                          <td style={{ padding: '10px 14px' }}>
                            <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{stu.full_name}</div>
                            <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>@{stu.username}</div>
                          </td>
                          <td style={{ padding: '10px 14px' }}>
                            {editingUserId === stu.id ? (
                              <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                                <input
                                  type="text"
                                  value={tempClassName}
                                  onChange={(e) => setTempClassName(e.target.value)}
                                  placeholder="Tên lớp..."
                                  style={{
                                    width: 100,
                                    padding: '3px 6px',
                                    fontSize: 12,
                                    borderRadius: 6,
                                    border: '1px solid #4255ff',
                                    background: 'var(--bg-primary)',
                                    color: 'var(--text-primary)',
                                  }}
                                />
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  onClick={() => handleUpdateClass(stu.id, tempClassName)}
                                  style={{ padding: '2px 6px', fontSize: 11 }}
                                >
                                  Lưu
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm"
                                  onClick={() => setEditingUserId(null)}
                                  style={{ padding: '2px 6px', fontSize: 11 }}
                                >
                                  Hủy
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingUserId(stu.id);
                                  setTempClassName(stu.class_name);
                                }}
                                title="Click để đổi lớp"
                                style={{
                                  background: 'rgba(66, 85, 255, 0.12)',
                                  border: '1px solid rgba(66, 85, 255, 0.25)',
                                  color: '#7282ff',
                                  fontSize: 12,
                                  fontWeight: 600,
                                  padding: '2px 8px',
                                  borderRadius: 12,
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 4,
                                }}
                              >
                                <span>{stu.class_name}</span>
                                <Edit3 size={10} />
                              </button>
                            )}
                          </td>
                          <td style={{ padding: '10px 14px' }}>
                            {stu.has_studied_today ? (
                              <span
                                style={{
                                  background: 'rgba(34, 197, 94, 0.15)',
                                  color: '#22c55e',
                                  fontSize: 11,
                                  fontWeight: 700,
                                  padding: '2px 8px',
                                  borderRadius: 12,
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 4,
                                }}
                              >
                                <span>🟢 Đã học</span>
                                <span>({stu.studied_today_count} từ)</span>
                              </span>
                            ) : (
                              <span
                                style={{
                                  background: 'rgba(234, 179, 8, 0.12)',
                                  color: '#eab308',
                                  fontSize: 11,
                                  fontWeight: 600,
                                  padding: '2px 8px',
                                  borderRadius: 12,
                                }}
                              >
                                ⚠️ Chưa học
                              </span>
                            )}
                          </td>
                          <td style={{ padding: '10px 14px', color: stu.due_today_count > 0 ? '#ff725b' : 'var(--text-secondary)', fontWeight: 600 }}>
                            {stu.due_today_count} từ
                          </td>
                          <td style={{ padding: '10px 14px', color: 'var(--text-primary)', fontWeight: 600 }}>
                            {stu.mastered_cards} / {stu.total_cards}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : activeTab === 'users' ? (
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

          {/* Admin Change Password Accordion */}
          <div
            style={{
              background: 'rgba(66, 85, 255, 0.08)',
              border: '1px solid rgba(66, 85, 255, 0.25)',
              borderRadius: 10,
              overflow: 'hidden',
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
                color: '#ffffff',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 700, color: '#a5b4fc' }}>
                <Lock size={16} />
                <span>ĐỔI MẬT KHẨU QUẢN TRỊ VIÊN</span>
              </div>
              {showChangePassword ? <ChevronUp size={16} color="#a5b4fc" /> : <ChevronDown size={16} color="#a5b4fc" />}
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
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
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
                    {isChangingPassword ? <Loader2 size={14} className="animate-spin" /> : 'Lưu mật khẩu mới'}
                  </button>
                </div>
              </form>
            )}
          </div>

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
                      <button
                        type="button"
                        className="btn btn-icon btn-ghost"
                        onClick={() => handleResetPassword(u.id, u.username)}
                        disabled={actionLoadingId === u.id}
                        title={`Cấp lại mật khẩu cho @${u.username}`}
                        style={{ padding: 6, color: '#38bdf8' }}
                      >
                        <KeyRound size={16} />
                      </button>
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
        ) : activeTab === 'feedbacks' ? (
          /* Feedbacks Tab */
          <div className="modal-body" style={{ gap: 14 }}>
            {/* Filter Pills */}
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`btn btn-sm ${feedbackFilter === 'all' ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => {
                  setFeedbackFilter('all');
                  loadFeedbacks('all');
                }}
              >
                Tất cả ({feedbacks.length})
              </button>
              <button
                type="button"
                className={`btn btn-sm ${feedbackFilter === 'open' ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => {
                  setFeedbackFilter('open');
                  loadFeedbacks('open');
                }}
              >
                Chưa xử lý ({unreadFeedbackCount})
              </button>
              <button
                type="button"
                className={`btn btn-sm ${feedbackFilter === 'resolved' ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => {
                  setFeedbackFilter('resolved');
                  loadFeedbacks('resolved');
                }}
              >
                Đã giải quyết
              </button>
            </div>

            {isFeedbacksLoading ? (
              <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--text-secondary)' }}>
                <Loader2 size={28} className="spin-animate" style={{ margin: '0 auto 10px' }} />
                <div>Đang tải danh sách phản hồi...</div>
              </div>
            ) : feedbacks.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--text-secondary)' }}>
                <CheckCircle2 size={36} color="#10b981" style={{ margin: '0 auto 10px' }} />
                <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-primary)' }}>Không có phản hồi nào!</div>
                <div style={{ fontSize: 13, marginTop: 4 }}>Học viên chưa gửi phản hồi báo lỗi nào trong mục này.</div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {feedbacks.map((fb) => (
                  <div
                    key={fb.id}
                    className={`admin-feedback-card ${fb.status === 'resolved' ? 'is-resolved' : ''}`}
                  >
                    <div className="admin-feedback-header">
                      <div className="admin-feedback-meta">
                        <span style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                          {fb.user?.full_name || fb.user?.username || 'Khách vãng lai'}
                        </span>
                        {fb.user?.class_name && (
                          <span style={{ color: '#818cf8', fontSize: 11, background: 'rgba(99, 102, 241, 0.15)', padding: '1px 6px', borderRadius: 4 }}>
                            {fb.user.class_name}
                          </span>
                        )}
                        <span>• {fb.created_at ? new Date(fb.created_at).toLocaleString('vi-VN') : ''}</span>
                      </div>

                      <div className="admin-feedback-badges">
                        <span className={`feedback-badge badge-type-${fb.feedback_type}`}>
                          {fb.feedback_type === 'pronunciation' ? '🔊 Phát âm' :
                           fb.feedback_type === 'definition' ? '📝 Từ vựng/Nghĩa' :
                           fb.feedback_type === 'system_error' ? '⚡ Hệ thống' : '💬 Góp ý'}
                        </span>
                        <span className={`feedback-badge badge-status-${fb.status}`}>
                          {fb.status === 'resolved' ? '✅ Đã giải quyết' : '⏳ Chưa xử lý'}
                        </span>
                      </div>
                    </div>

                    {fb.card_term && (
                      <div className="admin-feedback-card-info">
                        <BookOpen size={13} />
                        <span>Thẻ: <strong>{fb.card_term}</strong> {fb.set_title ? `(Bộ: ${fb.set_title})` : ''}</span>
                      </div>
                    )}

                    <div className="admin-feedback-body">
                      {fb.message}
                    </div>

                    <div className="admin-feedback-actions">
                      {fb.status === 'open' ? (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => handleUpdateStatus(fb.id, 'resolved')}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                        >
                          <Check size={14} />
                          <span>Đánh dấu đã sửa</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={() => handleUpdateStatus(fb.id, 'open')}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                        >
                          <RefreshCw size={13} />
                          <span>Mở lại</span>
                        </button>
                      )}

                      <button
                        type="button"
                        className="btn btn-icon btn-ghost"
                        onClick={() => handleDeleteFeedbackItem(fb.id)}
                        title="Xóa phản hồi này"
                        style={{ color: 'var(--accent-red)' }}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          /* Schedules Tab (Lịch Học Tập & Phân Bổ) */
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
                  background: 'rgba(46, 213, 115, 0.15)',
                  border: '1px solid #2ed573',
                  color: '#2ed573',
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

            {/* Time-Travel Tester Widget */}
            <div className="time-travel-card">
              <div className="time-travel-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Clock size={16} color="#f59e0b" />
                  <span style={{ fontWeight: 800, fontSize: 13, color: '#f59e0b' }}>
                    🗓️ Bộ Công Cụ Giả Lập Ngày (Time-Travel Tester)
                  </span>
                </div>
                {simulatedDate && (
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => {
                      if (onSetSimulatedDate) onSetSimulatedDate('');
                      setActionSuccessMsg('Đã trở về ngày thực tế.');
                    }}
                    style={{ fontSize: 11, padding: '2px 8px', color: '#ff725b', borderColor: '#ff725b' }}
                  >
                    ✕ Trở về thực tế
                  </button>
                )}
              </div>
              <p style={{ margin: '4px 0 10px', fontSize: 12, color: 'var(--text-secondary)' }}>
                Mô phỏng ngày bất kỳ để kiểm tra xem bài học nào sẽ được <strong>raise lên đầu trang</strong> cho học viên các lớp!
              </p>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <button
                  type="button"
                  className={`btn btn-sm ${!simulatedDate ? 'btn-primary' : 'btn-ghost'}`}
                  onClick={() => {
                    if (onSetSimulatedDate) onSetSimulatedDate('');
                    setActionSuccessMsg('Đang ở ngày thực tế hôm nay.');
                  }}
                  style={{ fontSize: 12, padding: '4px 10px' }}
                >
                  Hôm nay (Thực tế: {new Date().toISOString().slice(0, 10)})
                </button>

                <button
                  type="button"
                  className={`btn btn-sm ${simulatedDate === new Date(Date.now() - 86400000).toISOString().slice(0, 10) ? 'btn-primary' : 'btn-ghost'}`}
                  onClick={() => {
                    const d = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
                    if (onSetSimulatedDate) onSetSimulatedDate(d);
                    setActionSuccessMsg(`Đã đổi sang ngày Hôm qua (${d})`);
                  }}
                  style={{ fontSize: 12, padding: '4px 10px' }}
                >
                  Hôm qua (-1d)
                </button>

                <button
                  type="button"
                  className={`btn btn-sm ${simulatedDate === new Date(Date.now() + 86400000).toISOString().slice(0, 10) ? 'btn-primary' : 'btn-ghost'}`}
                  onClick={() => {
                    const d = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
                    if (onSetSimulatedDate) onSetSimulatedDate(d);
                    setActionSuccessMsg(`Đã đổi sang ngày Ngày mai (${d})`);
                  }}
                  style={{ fontSize: 12, padding: '4px 10px' }}
                >
                  Ngày mai (+1d)
                </button>

                <button
                  type="button"
                  className={`btn btn-sm ${simulatedDate === new Date(Date.now() + 172800000).toISOString().slice(0, 10) ? 'btn-primary' : 'btn-ghost'}`}
                  onClick={() => {
                    const d = new Date(Date.now() + 172800000).toISOString().slice(0, 10);
                    if (onSetSimulatedDate) onSetSimulatedDate(d);
                    setActionSuccessMsg(`Đã đổi sang ngày Ngày kia (${d})`);
                  }}
                  style={{ fontSize: 12, padding: '4px 10px' }}
                >
                  Ngày kia (+2d)
                </button>

                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginLeft: 'auto' }}>
                  <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Chọn ngày:</span>
                  <input
                    type="date"
                    className="input-search"
                    value={simulatedDate || new Date().toISOString().slice(0, 10)}
                    onChange={(e) => {
                      if (onSetSimulatedDate) onSetSimulatedDate(e.target.value);
                      setActionSuccessMsg(`Đã đổi sang ngày giả lập: ${e.target.value}`);
                    }}
                    style={{ width: 140, padding: '4px 8px', fontSize: 12 }}
                  />
                </div>
              </div>
            </div>

            {/* Action Bar & Filter */}
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)', fontWeight: 600 }}>Lọc theo lớp:</span>
                {['all', 'Lớp A', 'Lớp B'].map((cls) => (
                  <button
                    key={cls}
                    type="button"
                    className={`btn btn-sm ${scheduleClassFilter === cls ? 'btn-primary' : 'btn-ghost'}`}
                    onClick={() => {
                      setScheduleClassFilter(cls);
                      loadSchedules(cls);
                    }}
                    style={{ padding: '4px 10px', fontSize: 12 }}
                  >
                    {cls === 'all' ? 'Tất cả lớp' : cls}
                  </button>
                ))}
              </div>

              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={handleSeedMock}
                  disabled={isSchedulesLoading}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#f59e0b', borderColor: 'rgba(245, 158, 11, 0.4)' }}
                >
                  <Sparkles size={14} />
                  <span>🎲 Tạo lịch mẫu 7 ngày</span>
                </button>

                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => setIsAddScheduleOpen((prev) => !prev)}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                >
                  <Plus size={14} />
                  <span>➕ Thêm lịch học</span>
                </button>

                {schedules.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-icon btn-ghost btn-sm"
                    onClick={handleClearAll}
                    title="Xóa toàn bộ lịch học"
                    style={{ color: 'var(--accent-red)' }}
                  >
                    <Trash2 size={15} />
                  </button>
                )}
              </div>
            </div>

            {/* Collapsible Add Schedule Form */}
            {isAddScheduleOpen && (
              <form onSubmit={handleCreateSchedule} className="schedule-create-box">
                <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--text-primary)', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <CalendarDays size={15} color="#4255ff" />
                  <span>Phân bổ Bộ Từ Vựng Vào Lịch Học</span>
                </div>
                <div className="schedule-form-grid">
                  <div>
                    <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-secondary)', display: 'block', marginBottom: 4 }}>
                      Chọn Bộ Từ Vựng *
                    </label>
                    <select
                      className="input-search"
                      value={newScheduleSetId}
                      onChange={(e) => setNewScheduleSetId(e.target.value)}
                      required
                      style={{ width: '100%', padding: '7px 10px', fontSize: 13 }}
                    >
                      <option value="">-- Chọn một bộ từ --</option>
                      {sets.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.title} ({s.cards ? s.cards.length : 0} từ)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-secondary)', display: 'block', marginBottom: 4 }}>
                      Giao Cho Lớp *
                    </label>
                    <select
                      className="input-search"
                      value={newScheduleClass}
                      onChange={(e) => setNewScheduleClass(e.target.value)}
                      style={{ width: '100%', padding: '7px 10px', fontSize: 13 }}
                    >
                      <option value="all">Toàn trung tâm (Tất cả lớp)</option>
                      <option value="Lớp A">Lớp A</option>
                      <option value="Lớp B">Lớp B</option>
                    </select>
                  </div>

                  <div>
                    <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-secondary)', display: 'block', marginBottom: 4 }}>
                      Ngày Học (Raise lên) *
                    </label>
                    <input
                      type="date"
                      className="input-search"
                      value={newScheduleDate}
                      onChange={(e) => setNewScheduleDate(e.target.value)}
                      required
                      style={{ width: '100%', padding: '7px 10px', fontSize: 13 }}
                    />
                  </div>
                </div>

                <div style={{ marginTop: 10 }}>
                  <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-secondary)', display: 'block', marginBottom: 4 }}>
                    Ghi Chú / Yêu Cầu Học Tập Của Giáo Viên
                  </label>
                  <input
                    type="text"
                    className="input-search"
                    placeholder="VD: ⭐ BÀI HỌC HÔM NAY: Nắm vững 40 từ vựng và làm bài kiểm tra trước 21h"
                    value={newScheduleNote}
                    onChange={(e) => setNewScheduleNote(e.target.value)}
                    style={{ width: '100%', padding: '7px 10px', fontSize: 13 }}
                  />
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setIsAddScheduleOpen(false)}
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    className="btn btn-primary btn-sm"
                    disabled={isSubmittingSchedule}
                  >
                    {isSubmittingSchedule ? <Loader2 size={14} className="animate-spin" /> : 'Lưu Lịch Học'}
                  </button>
                </div>
              </form>
            )}

            {/* Schedules List */}
            {isSchedulesLoading ? (
              <div style={{ textAlign: 'center', padding: '30px 0', color: 'var(--text-secondary)' }}>
                <Loader2 size={24} className="animate-spin" style={{ margin: '0 auto 8px' }} />
                <div>Đang tải lịch học...</div>
              </div>
            ) : schedules.length === 0 ? (
              <div className="schedule-empty-state">
                <CalendarDays size={36} color="#7282ff" style={{ margin: '0 auto 10px', opacity: 0.7 }} />
                <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--text-primary)' }}>
                  Chưa có lịch học nào được phân bổ.
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
                  Hãy bấm nút <strong>"🎲 Tạo lịch mẫu 7 ngày"</strong> phía trên để tự động nạp lịch học mẫu kiểm thử ngay!
                </div>
              </div>
            ) : (
              <div className="schedules-timeline-list">
                {schedules.map((sc) => {
                  const todayStr = simulatedDate || new Date().toISOString().slice(0, 10);
                  const isToday = sc.scheduled_date === todayStr;
                  const isPast = sc.scheduled_date < todayStr;

                  return (
                    <div
                      key={sc.id}
                      className={`schedule-item-card ${isToday ? 'is-today-active' : ''}`}
                    >
                      <div className="schedule-item-left">
                        <div className="schedule-date-badge">
                          <span className="sched-date-text">{sc.scheduled_date}</span>
                          {isToday && (
                            <span className="sched-today-pill">
                              🔥 HÔM NAY (RAISE LÊN)
                            </span>
                          )}
                          {isPast && (
                            <span className="sched-past-pill">
                              Đã qua
                            </span>
                          )}
                        </div>

                        <div className="schedule-title-row">
                          <span className="schedule-set-title">{sc.set_title}</span>
                          <span className={`class-badge class-${sc.class_name.toLowerCase().replace(/\s+/g, '-')}`}>
                            {sc.class_name === 'all' ? 'Toàn trung tâm' : sc.class_name}
                          </span>
                        </div>

                        {sc.note && (
                          <div className="schedule-note-text">
                            📝 {sc.note}
                          </div>
                        )}
                      </div>

                      <div className="schedule-item-right">
                        <button
                          type="button"
                          className="btn btn-icon btn-ghost"
                          onClick={() => handleDeleteSchedule(sc.id)}
                          title="Xóa lịch học này"
                          style={{ color: 'var(--accent-red)' }}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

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

