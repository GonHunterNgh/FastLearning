import React, { useState, useEffect, useMemo } from 'react';
import {
  Shield,
  Check,
  AlertCircle,
  Loader2,
  BookOpen,
  Bell,
  Calendar,
  GraduationCap,
  Users,
  MessageSquare,
  BarChart3,
} from 'lucide-react';
import AdminSchedulesTab from './admin/AdminSchedulesTab';
import AdminClassesTab from './admin/AdminClassesTab';
import AdminUsersTab from './admin/AdminUsersTab';
import AdminFeedbacksTab from './admin/AdminFeedbacksTab';
import AdminReportsTab from './admin/AdminReportsTab';
import StudentProfileModal from './admin/StudentProfileModal';
import StudentReminderModal from './admin/StudentReminderModal';
import BroadcastModal from './admin/BroadcastModal';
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
  fetchAllSystemSets,
  fetchAdminLearningReport,
  getExportReportCsvUrl,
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
  sendStudentReminder,
  sendBroadcastReminder,
} from '../services/api';
import { toast } from '../services/toast';
import { useConfirm } from './ConfirmProvider';

export default function AdminWorkspace({
  sets = [],
  simulatedDate = '',
  onSetSimulatedDate,
  onSchedulesUpdated,
  onUsersUpdated,
  onSwitchToStudentView,
}) {
  const { confirmDialog, promptDialog } = useConfirm();
  // Default to 'schedules' tab as requested
  const [activeTab, setActiveTab] = useState('schedules'); // 'schedules' | 'classes' | 'users' | 'feedbacks'

  // Class Progress state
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
  const [systemSets, setSystemSets] = useState([]);

  useEffect(() => {
    fetchAllSystemSets().then((res) => {
      if (Array.isArray(res) && res.length > 0) {
        setSystemSets(res);
      }
    });
  }, []);

  const allAvailableSets = useMemo(() => {
    const map = new Map();
    (sets || []).forEach((s) => map.set(s.id, s));
    systemSets.forEach((s) => map.set(s.id, s));
    return Array.from(map.values());
  }, [sets, systemSets]);

  // Feedbacks state
  const [feedbacks, setFeedbacks] = useState([]);
  const [feedbackFilter, setFeedbackFilter] = useState('all');
  const [isFeedbacksLoading, setIsFeedbacksLoading] = useState(false);
  const [unreadFeedbackCount, setUnreadFeedbackCount] = useState(0);

  // Users state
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

  // Web push reminder state
  const [isSendingReminders, setIsSendingReminders] = useState(false);

  // Reports State
  const [reportData, setReportData] = useState(null);
  const [isReportsLoading, setIsReportsLoading] = useState(false);
  const [reportPeriod, setReportPeriod] = useState('today'); // 'today' | 'week' | 'month' | 'year' | 'all'
  const [reportDate, setReportDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [reportMonth, setReportMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [reportYear, setReportYear] = useState(() => String(new Date().getFullYear()));
  const [reportClassFilter, setReportClassFilter] = useState('all');
  const [reportSearch, setReportSearch] = useState('');
  const [reportSortBy, setReportSortBy] = useState('cards_studied');
  const [reportSortOrder, setReportSortOrder] = useState('desc');
  const [selectedStudentProfile, setSelectedStudentProfile] = useState(null);

  // Reminder Modal States
  const [studentToRemind, setStudentToRemind] = useState(null);
  const [isBroadcastModalOpen, setIsBroadcastModalOpen] = useState(false);
  const [remindTitle, setRemindTitle] = useState('');
  const [remindBody, setRemindBody] = useState('');
  const [isSubmittingReminder, setIsSubmittingReminder] = useState(false);

  const handleOpenStudentReminder = (student) => {
    setStudentToRemind(student);
    setRemindTitle(`Học xíu nè ${student.full_name || student.username}! 🌟`);
    setRemindBody(`Đừng quên dành 3 phút ôn bài hôm nay để giữ vững chuỗi học tập nhé! 🔥📚`);
  };

  const handleSendStudentReminder = async (e) => {
    if (e) e.preventDefault();
    if (!studentToRemind) return;
    setIsSubmittingReminder(true);
    try {
      const res = await sendStudentReminder({
        userId: studentToRemind.id,
        title: remindTitle.trim(),
        body: remindBody.trim(),
      });
      toast(res.message || 'Đã gửi thông báo nhắc nhở thành công!', {
        type: res.has_subscription ? 'success' : 'warning',
      });
      setStudentToRemind(null);
    } catch (err) {
      toast(err.message || 'Lỗi khi gửi thông báo nhắc học.', { type: 'error' });
    } finally {
      setIsSubmittingReminder(false);
    }
  };

  const handleOpenBroadcastModal = () => {
    setIsBroadcastModalOpen(true);
    setRemindTitle('Nhắc nhở học tập: Ôn bài thôi bạn ơi! 🔥');
    setRemindBody('Hôm nay bạn đã ôn từ vựng chưa? Dành 3 phút lướt bài để giữ vững chuỗi phong độ nhé! ✨📚');
  };

  const handleSendBroadcastReminder = async (e) => {
    if (e) e.preventDefault();
    setIsSubmittingReminder(true);
    try {
      const res = await sendBroadcastReminder({
        title: remindTitle.trim(),
        body: remindBody.trim(),
        targetClass: reportClassFilter,
      });
      toast(res.message || 'Đã gửi thông báo đến toàn bộ học viên!', {
        type: res.queued_devices > 0 ? 'success' : 'warning',
      });
      setIsBroadcastModalOpen(false);
    } catch (err) {
      toast(err.message || 'Lỗi khi gửi thông báo toàn bộ.', { type: 'error' });
    } finally {
      setIsSubmittingReminder(false);
    }
  };

  const studentSets = useMemo(() => {
    if (!selectedStudentProfile) return [];
    return allAvailableSets.filter((s) => {
      const author = s.author || '';
      return (
        author === selectedStudentProfile.full_name ||
        author === selectedStudentProfile.username ||
        author.toLowerCase() === selectedStudentProfile.username.toLowerCase()
      );
    });
  }, [selectedStudentProfile, allAvailableSets]);

  const loadReports = async () => {
    setIsReportsLoading(true);
    try {
      const params = {
        period: reportPeriod,
        class_name: reportClassFilter,
        search: reportSearch.trim(),
        sort_by: reportSortBy,
        sort_order: reportSortOrder,
      };
      if (reportPeriod === 'today') params.date = reportDate;
      if (reportPeriod === 'month') params.month = reportMonth;
      if (reportPeriod === 'year') params.year = reportYear;

      const data = await fetchAdminLearningReport(params);
      setReportData(data);
    } catch (err) {
      toast(err.message || 'Lỗi khi tải báo cáo học tập.', { type: 'error' });
    } finally {
      setIsReportsLoading(false);
    }
  };

  const handleExportCsv = () => {
    const params = {
      period: reportPeriod,
      class_name: reportClassFilter,
      search: reportSearch.trim(),
      sort_by: reportSortBy,
      sort_order: reportSortOrder,
    };
    if (reportPeriod === 'today') params.date = reportDate;
    if (reportPeriod === 'month') params.month = reportMonth;
    if (reportPeriod === 'year') params.year = reportYear;

    const url = getExportReportCsvUrl(params);
    window.open(url, '_blank');
  };

  useEffect(() => {
    if (activeTab === 'reports') {
      loadReports();
    }
  }, [
    activeTab,
    reportPeriod,
    reportDate,
    reportMonth,
    reportYear,
    reportClassFilter,
    reportSortBy,
    reportSortOrder,
  ]);

  useEffect(() => {
    if (activeTab !== 'reports') return;
    const timer = setTimeout(() => {
      loadReports();
    }, 350);
    return () => clearTimeout(timer);
  }, [reportSearch]);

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
    } finally {
      setIsClassLoading(false);
    }
  };

  const loadSchedules = async () => {
    setIsSchedulesLoading(true);
    try {
      const data = await fetchAdminSchedules(scheduleClassFilter);
      setSchedules(data || []);
    } catch (err) {
      console.error('Fetch admin schedules error:', err);
    } finally {
      setIsSchedulesLoading(false);
    }
  };

  const loadFeedbacks = async () => {
    setIsFeedbacksLoading(true);
    try {
      const data = await fetchAdminFeedbacks(feedbackFilter);
      const list = data?.feedbacks || (Array.isArray(data) ? data : []);
      setFeedbacks(list);
      const unread = typeof data?.unread_count === 'number' ? data.unread_count : list.filter((f) => f.status === 'open').length;
      setUnreadFeedbackCount(unread);
    } catch (err) {
      console.error('Fetch feedbacks error:', err);
    } finally {
      setIsFeedbacksLoading(false);
    }
  };

  useEffect(() => {
    loadUsers();
    loadClassProgress(selectedClass);
    loadSchedules();
    loadFeedbacks();
  }, []);

  useEffect(() => {
    loadClassProgress(selectedClass);
  }, [selectedClass]);

  useEffect(() => {
    loadSchedules();
  }, [scheduleClassFilter]);

  useEffect(() => {
    loadFeedbacks();
  }, [feedbackFilter]);

  // Schedules Handlers
  const handleCreateSchedule = async (e) => {
    e.preventDefault();
    if (!newScheduleSetId) {
      setErrorMsg('Vui lòng chọn bộ từ vựng.');
      return;
    }
    const targetSet = allAvailableSets.find((s) => s.id === newScheduleSetId);
    const setTitle = targetSet ? targetSet.title : 'Bộ từ vựng';

    setIsSubmittingSchedule(true);
    setErrorMsg('');
    try {
      await createAdminSchedule({
        set_id: newScheduleSetId,
        set_title: setTitle,
        class_name: newScheduleClass,
        scheduled_date: newScheduleDate,
        note: newScheduleNote,
      });
      setActionSuccessMsg(`Đã phân bổ lịch học "${setTitle}" thành công!`);
      setIsAddScheduleOpen(false);
      setNewScheduleNote('');
      loadSchedules();
      if (onSchedulesUpdated) onSchedulesUpdated();
      setTimeout(() => setActionSuccessMsg(''), 4000);
    } catch (err) {
      setErrorMsg(err.message || 'Lỗi khi tạo lịch học.');
    } finally {
      setIsSubmittingSchedule(false);
    }
  };

  const handleDeleteSchedule = async (id, title) => {
    const ok = await confirmDialog({
      title: 'Xóa lịch học',
      message: `Xóa lịch học "${title}"?`,
      confirmLabel: 'Xóa',
    });
    if (!ok) return;
    try {
      await deleteAdminSchedule(id);
      loadSchedules();
      if (onSchedulesUpdated) onSchedulesUpdated();
    } catch (err) {
      toast(err.message || 'Lỗi khi xóa lịch học.', { type: 'error' });
    }
  };

  const handleSeedMockSchedules = async () => {
    setIsSchedulesLoading(true);
    setErrorMsg('');
    try {
      const base = simulatedDate || new Date().toISOString().slice(0, 10);
      const res = await seedMockSchedules(base);
      setActionSuccessMsg(res.message || 'Đã tạo lịch mẫu 7 ngày thành công!');
      loadSchedules();
      if (onSchedulesUpdated) onSchedulesUpdated();
      setTimeout(() => setActionSuccessMsg(''), 4000);
    } catch (err) {
      setErrorMsg(err.message || 'Lỗi khi tạo lịch mẫu.');
    } finally {
      setIsSchedulesLoading(false);
    }
  };

  const handleClearAllSchedules = async () => {
    const ok = await confirmDialog({
      title: 'Xóa toàn bộ lịch học',
      message: 'CẢNH BÁO: Xóa sạch toàn bộ lịch học của trung tâm?',
      confirmLabel: 'Xóa sạch',
    });
    if (!ok) return;
    setIsSchedulesLoading(true);
    try {
      await clearAllSchedules();
      setActionSuccessMsg('Đã xóa sạch toàn bộ lịch học.');
      loadSchedules();
      if (onSchedulesUpdated) onSchedulesUpdated();
      setTimeout(() => setActionSuccessMsg(''), 4000);
    } catch (err) {
      setErrorMsg(err.message || 'Lỗi khi xóa lịch học.');
    } finally {
      setIsSchedulesLoading(false);
    }
  };

  // Feedback Handlers
  const handleToggleFeedbackStatus = async (fb) => {
    const nextStatus = fb.status === 'open' ? 'resolved' : 'open';
    try {
      await updateAdminFeedbackStatus(fb.id, nextStatus);
      loadFeedbacks();
    } catch (err) {
      toast(err.message || 'Lỗi cập nhật trạng thái.', { type: 'error' });
    }
  };

  const handleDeleteFeedback = async (id) => {
    const ok = await confirmDialog({
      title: 'Xóa báo lỗi',
      message: 'Xóa báo lỗi này?',
      confirmLabel: 'Xóa',
    });
    if (!ok) return;
    try {
      await deleteAdminFeedback(id);
      loadFeedbacks();
    } catch (err) {
      toast(err.message || 'Lỗi xóa báo lỗi.', { type: 'error' });
    }
  };

  // User Actions
  const handleApprove = async (id, username) => {
    setActionLoadingId(id);
    try {
      await approveUser(id);
      setActionSuccessMsg(`Đã phê duyệt tài khoản "${username}" thành công.`);
      await Promise.all([loadUsers(), loadClassProgress(selectedClass)]);
      setTimeout(() => setActionSuccessMsg(''), 3000);
    } catch (err) {
      setErrorMsg(err.message || 'Lỗi phê duyệt.');
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleRevoke = async (id, username) => {
    const ok = await confirmDialog({
      title: 'Thu hồi quyền truy cập',
      message: `Thu hồi quyền truy cập của "${username}"?`,
      confirmLabel: 'Thu hồi',
    });
    if (!ok) return;
    setActionLoadingId(id);
    try {
      await revokeUser(id);
      setActionSuccessMsg(`Đã khóa tài khoản "${username}".`);
      await Promise.all([loadUsers(), loadClassProgress(selectedClass)]);
      setTimeout(() => setActionSuccessMsg(''), 3000);
    } catch (err) {
      setErrorMsg(err.message || 'Lỗi khóa tài khoản.');
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleToggleRole = async (id, currentRole, username) => {
    const newRole = currentRole === 'admin' ? 'user' : 'admin';
    const ok = await confirmDialog({
      title: 'Đổi vai trò',
      message: `Đổi vai trò "${username}" sang ${newRole === 'admin' ? 'Quản trị viên' : 'Học viên'}?`,
      confirmLabel: 'Đổi vai trò',
      danger: false,
    });
    if (!ok) return;
    setActionLoadingId(id);
    try {
      await toggleUserRole(id, newRole);
      await Promise.all([loadUsers(), loadClassProgress(selectedClass)]);
    } catch (err) {
      setErrorMsg(err.message || 'Lỗi đổi vai trò.');
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleDeleteUser = async (id, username) => {
    const ok = await confirmDialog({
      title: 'Xóa tài khoản',
      message: `CẢNH BÁO: Xóa vĩnh viễn tài khoản "${username}"?`,
      confirmLabel: 'Xóa vĩnh viễn',
    });
    if (!ok) return;
    setActionLoadingId(id);
    try {
      await deleteUser(id);
      setActionSuccessMsg(`Đã xóa vĩnh viễn "${username}".`);
      await Promise.all([loadUsers(), loadClassProgress(selectedClass)]);
      setTimeout(() => setActionSuccessMsg(''), 3000);
    } catch (err) {
      setErrorMsg(err.message || 'Lỗi xóa tài khoản.');
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleSaveClass = async (userId) => {
    try {
      await assignUserClass(userId, tempClassName);
      setEditingUserId(null);
      await Promise.all([loadClassProgress(selectedClass), loadUsers()]);
    } catch (err) {
      toast(err.message || 'Lỗi gán lớp.', { type: 'error' });
    }
  };

  const handleResetUserPassword = async (userId, username) => {
    const newPass = await promptDialog({
      title: 'Đặt lại mật khẩu',
      message: `Nhập mật khẩu mới cho @${username}: (tối thiểu 6 ký tự)`,
      inputType: 'password',
      placeholder: 'Mật khẩu mới',
    });
    if (!newPass) return;
    if (newPass.length < 6) {
      setErrorMsg('Mật khẩu mới phải có ít nhất 6 ký tự.');
      return;
    }
    setActionLoadingId(userId);
    try {
      const res = await resetUserPassword(userId, newPass);
      setActionSuccessMsg(`Đã đặt lại mật khẩu cho @${username} thành: ${res.new_password || res.temp_password || res.message}`);
      setTimeout(() => setActionSuccessMsg(''), 3000);
    } catch (err) {
      setErrorMsg(err.message || 'Lỗi khi đặt lại mật khẩu.');
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setPasswordErrorMsg('');
    setPasswordSuccessMsg('');

    if (!currentPassword) {
      setPasswordErrorMsg('Vui lòng nhập mật khẩu hiện tại.');
      return;
    }
    if (!newPassword || newPassword.length < 6) {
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
      setTimeout(() => setPasswordSuccessMsg(''), 4000);
    } catch (err) {
      setPasswordErrorMsg(err.message || 'Lỗi khi đổi mật khẩu.');
    } finally {
      setIsChangingPassword(false);
    }
  };

  const handleSendDueReminders = async () => {
    setIsSendingReminders(true);
    try {
      const res = await sendDueReminders();
      setActionSuccessMsg(res.message || 'Đã gửi thông báo nhắc học thành công!');
      setTimeout(() => setActionSuccessMsg(''), 4000);
    } catch (e) {
      setErrorMsg(e.message || 'Lỗi gửi thông báo nhắc học');
    } finally {
      setIsSendingReminders(false);
    }
  };

  // Helper date calculations for Time-Travel
  const getTodayISO = () => new Date().toISOString().slice(0, 10);
  const getOffsetDateISO = (days) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d.toISOString().slice(0, 10);
  };
  const currentDateEffective = simulatedDate || getTodayISO();
  const userClasses = Array.from(new Set(users.map((u) => u.class_name).filter(Boolean)));
  const availableClasses = Array.from(new Set(['Lớp A', 'Lớp B', ...userClasses]));

  const pendingUsers = users.filter((u) => !u.is_approved && !u.username?.includes('_migrated_'));
  const approvedUsers = users.filter((u) => u.is_approved);

  return (
    <div className="admin-workspace-page">
      {/* Top Banner & Header */}
      <div className="admin-workspace-header">
        <div className="admin-header-title-wrap">
          <div className="admin-shield-icon-circle">
            <Shield size={28} color="#4255ff" />
          </div>
          <div>
            <h1 className="admin-workspace-title">
              Trung Tâm Quản Trị & Điều Hành Hệ Thống
            </h1>
            <p className="admin-workspace-subtitle">
              Đăng & phân bổ bài học theo lịch, giám sát tiến độ lớp học và kiểm duyệt thành viên
            </p>
          </div>
        </div>

        <div className="admin-header-actions" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          {onSwitchToStudentView && (
            <button
              type="button"
              className="btn btn-outline btn-switch-to-student"
              onClick={onSwitchToStudentView}
              title="Chuyển sang xem giao diện học viên"
            >
              <BookOpen size={16} />
              <span>Xem góc nhìn học viên</span>
            </button>
          )}

          <button
            type="button"
            className="btn btn-outline"
            onClick={handleSendDueReminders}
            disabled={isSendingReminders}
            title="Gửi thông báo đẩy đến toàn bộ học viên có từ vựng đến hạn hôm nay"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#f59e0b', borderColor: 'rgba(245, 158, 11, 0.4)' }}
          >
            {isSendingReminders ? <Loader2 size={16} className="spin-icon" /> : <Bell size={16} />}
            <span>Gửi thông báo đẩy</span>
          </button>
        </div>
      </div>

      {/* Global Alerts */}
      {actionSuccessMsg && (
        <div className="admin-alert-banner success">
          <Check size={18} />
          <span>{actionSuccessMsg}</span>
        </div>
      )}
      {errorMsg && (
        <div className="admin-alert-banner error">
          <AlertCircle size={18} />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Sub-Navigation Tabs */}
      <div className="admin-workspace-tabs">
        <button
          type="button"
          className={`admin-tab-btn ${activeTab === 'schedules' ? 'active' : ''}`}
          onClick={() => setActiveTab('schedules')}
        >
          <Calendar size={18} />
          <span>Đăng Bài & Lịch Học</span>
          {schedules.length > 0 && (
            <span className="admin-tab-badge">{schedules.length}</span>
          )}
        </button>

        <button
          type="button"
          className={`admin-tab-btn ${activeTab === 'classes' ? 'active' : ''}`}
          onClick={() => setActiveTab('classes')}
        >
          <GraduationCap size={18} />
          <span>Giám Sát Tiến Độ Lớp</span>
        </button>

        <button
          type="button"
          className={`admin-tab-btn ${activeTab === 'users' ? 'active' : ''}`}
          onClick={() => setActiveTab('users')}
        >
          <Users size={18} />
          <span>Thành Viên & Phê Duyệt</span>
          {pendingUsers.length > 0 && (
            <span className="admin-tab-badge warning">{pendingUsers.length}</span>
          )}
        </button>

        <button
          type="button"
          className={`admin-tab-btn ${activeTab === 'feedbacks' ? 'active' : ''}`}
          onClick={() => setActiveTab('feedbacks')}
        >
          <MessageSquare size={18} />
          <span>Báo Lỗi & Góp Ý</span>
          {unreadFeedbackCount > 0 && (
            <span className="admin-tab-badge danger">{unreadFeedbackCount}</span>
          )}
        </button>

        <button
          type="button"
          className={`admin-tab-btn ${activeTab === 'reports' ? 'active' : ''}`}
          onClick={() => setActiveTab('reports')}
        >
          <BarChart3 size={18} />
          <span>Báo Cáo & Thống Kê</span>
        </button>
      </div>

      {/* TAB CONTENT */}
      <div className="admin-workspace-content">
        {/* ========================================================================= */}
        {/* TAB 1: SCHEDULES & ASSIGNMENTS (PRIMARY) */}
        {/* ========================================================================= */}
        {activeTab === 'schedules' && (
          <AdminSchedulesTab
            schedules={schedules}
            scheduleClassFilter={scheduleClassFilter}
            setScheduleClassFilter={setScheduleClassFilter}
            isSchedulesLoading={isSchedulesLoading}
            isAddScheduleOpen={isAddScheduleOpen}
            setIsAddScheduleOpen={setIsAddScheduleOpen}
            newScheduleSetId={newScheduleSetId}
            setNewScheduleSetId={setNewScheduleSetId}
            newScheduleClass={newScheduleClass}
            setNewScheduleClass={setNewScheduleClass}
            newScheduleDate={newScheduleDate}
            setNewScheduleDate={setNewScheduleDate}
            newScheduleNote={newScheduleNote}
            setNewScheduleNote={setNewScheduleNote}
            isSubmittingSchedule={isSubmittingSchedule}
            allAvailableSets={allAvailableSets}
            availableClasses={availableClasses}
            simulatedDate={simulatedDate}
            currentDateEffective={currentDateEffective}
            getTodayISO={getTodayISO}
            getOffsetDateISO={getOffsetDateISO}
            onSetSimulatedDate={onSetSimulatedDate}
            loadSchedules={loadSchedules}
            handleCreateSchedule={handleCreateSchedule}
            handleDeleteSchedule={handleDeleteSchedule}
            handleSeedMockSchedules={handleSeedMockSchedules}
            handleClearAllSchedules={handleClearAllSchedules}
          />
        )}

        {/* ========================================================================= */}
        {/* TAB 2: CLASS PROGRESS */}
        {/* ========================================================================= */}
        {activeTab === 'classes' && (
          <AdminClassesTab
            availableClasses={availableClasses}
            selectedClass={selectedClass}
            setSelectedClass={setSelectedClass}
            classProgressData={classProgressData}
            isClassLoading={isClassLoading}
            editingUserId={editingUserId}
            setEditingUserId={setEditingUserId}
            tempClassName={tempClassName}
            setTempClassName={setTempClassName}
            handleSaveClass={handleSaveClass}
          />
        )}

        {/* ========================================================================= */}
        {/* TAB 3: USERS & APPROVALS */}
        {/* ========================================================================= */}
        {activeTab === 'users' && (
          <AdminUsersTab
            pendingUsers={pendingUsers}
            approvedUsers={approvedUsers}
            actionLoadingId={actionLoadingId}
            showChangePassword={showChangePassword}
            setShowChangePassword={setShowChangePassword}
            currentPassword={currentPassword}
            setCurrentPassword={setCurrentPassword}
            newPassword={newPassword}
            setNewPassword={setNewPassword}
            confirmPassword={confirmPassword}
            setConfirmPassword={setConfirmPassword}
            isChangingPassword={isChangingPassword}
            passwordErrorMsg={passwordErrorMsg}
            setPasswordErrorMsg={setPasswordErrorMsg}
            passwordSuccessMsg={passwordSuccessMsg}
            setPasswordSuccessMsg={setPasswordSuccessMsg}
            handleApprove={handleApprove}
            handleRevoke={handleRevoke}
            handleToggleRole={handleToggleRole}
            handleDeleteUser={handleDeleteUser}
            handleResetUserPassword={handleResetUserPassword}
            handleChangePassword={handleChangePassword}
          />
        )}

        {/* ========================================================================= */}
        {/* TAB 4: BUG REPORTS & FEEDBACK */}
        {/* ========================================================================= */}
        {activeTab === 'feedbacks' && (
          <AdminFeedbacksTab
            feedbacks={feedbacks}
            feedbackFilter={feedbackFilter}
            setFeedbackFilter={setFeedbackFilter}
            isFeedbacksLoading={isFeedbacksLoading}
            handleToggleFeedbackStatus={handleToggleFeedbackStatus}
            handleDeleteFeedback={handleDeleteFeedback}
          />
        )}

        {/* ========================================================================= */}
        {/* TAB 5: LEARNING REPORTS & RESOURCE ANALYTICS */}
        {/* ========================================================================= */}
        {activeTab === 'reports' && (
          <>
            <AdminReportsTab
              availableClasses={availableClasses}
              reportData={reportData}
              isReportsLoading={isReportsLoading}
              reportPeriod={reportPeriod}
              setReportPeriod={setReportPeriod}
              reportDate={reportDate}
              setReportDate={setReportDate}
              reportMonth={reportMonth}
              setReportMonth={setReportMonth}
              reportYear={reportYear}
              setReportYear={setReportYear}
              reportClassFilter={reportClassFilter}
              setReportClassFilter={setReportClassFilter}
              reportSearch={reportSearch}
              setReportSearch={setReportSearch}
              reportSortBy={reportSortBy}
              setReportSortBy={setReportSortBy}
              reportSortOrder={reportSortOrder}
              setReportSortOrder={setReportSortOrder}
              loadReports={loadReports}
              handleExportCsv={handleExportCsv}
              handleOpenBroadcastModal={handleOpenBroadcastModal}
              handleOpenStudentReminder={handleOpenStudentReminder}
              setSelectedStudentProfile={setSelectedStudentProfile}
            />
            <StudentProfileModal
              student={selectedStudentProfile}
              studentSets={studentSets}
              onClose={() => setSelectedStudentProfile(null)}
            />
            <StudentReminderModal
              student={studentToRemind}
              title={remindTitle}
              body={remindBody}
              isSubmitting={isSubmittingReminder}
              onTitleChange={setRemindTitle}
              onBodyChange={setRemindBody}
              onSubmit={handleSendStudentReminder}
              onClose={() => setStudentToRemind(null)}
            />
            <BroadcastModal
              isOpen={isBroadcastModalOpen}
              reportClassFilter={reportClassFilter}
              title={remindTitle}
              body={remindBody}
              isSubmitting={isSubmittingReminder}
              onTitleChange={setRemindTitle}
              onBodyChange={setRemindBody}
              onSubmit={handleSendBroadcastReminder}
              onClose={() => setIsBroadcastModalOpen(false)}
            />
          </>
        )}
      </div>
    </div>
  );
}
