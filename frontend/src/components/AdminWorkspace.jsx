import React, { useState, useEffect, useMemo } from 'react';
import {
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
  ChevronDown,
  ChevronUp,
  BarChart3,
  Trophy,
  Award,
  Download,
  Search,
  Activity,
  BellRing,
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
          <div className="admin-sched-tab-content">
            {/* Quick Action Top Bar */}
            <div className="admin-sched-action-bar">
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setIsAddScheduleOpen(!isAddScheduleOpen)}
                >
                  <Plus size={16} />
                  <span>{isAddScheduleOpen ? 'Đóng form đăng bài' : '➕ Đăng bài tập mới'}</span>
                </button>

                {import.meta.env.DEV && (
                  <>
                    <button
                      type="button"
                      className="btn btn-secondary btn-mock-seed"
                      onClick={handleSeedMockSchedules}
                      title="Sinh ngay 7 ngày lịch học mẫu (Hôm qua, Hôm nay, Ngày mai) để kiểm thử tức thì"
                    >
                      <Sparkles size={16} color="#eab308" />
                      <span>🎲 Tạo lịch mẫu 7 ngày</span>
                    </button>

                    {schedules.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-ghost"
                        onClick={handleClearAllSchedules}
                        style={{ color: '#ef4444' }}
                        title="Xóa toàn bộ lịch học"
                      >
                        <Trash2 size={16} />
                        <span>Xóa sạch lịch</span>
                      </button>
                    )}
                  </>
                )}
              </div>

              <button
                type="button"
                className="btn btn-secondary"
                onClick={loadSchedules}
                disabled={isSchedulesLoading}
              >
                <RefreshCw size={15} className={isSchedulesLoading ? 'spin-icon' : ''} />
                <span>Làm mới</span>
              </button>
            </div>

            {/* Time-Travel Tester Card (Chỉ khả dụng trong môi trường Development) */}
            {import.meta.env.DEV && (
              <div className="time-travel-card">
                <div className="time-travel-title">
                  <Clock size={16} color="#f59e0b" />
                  <span>🕒 Bộ Công Cụ Giả Lập Ngày (Time-Travel Tester)</span>
                </div>
                <p className="time-travel-desc">
                  Mô phỏng ngày bất kỳ để kiểm tra xem bài học nào sẽ được <strong>tự động raise lên đầu trang và kích hoạt học ngay</strong> cho học viên!
                </p>
                <div className="time-travel-btn-row">
                  <button
                    type="button"
                    className={`btn-time-travel ${!simulatedDate || simulatedDate === getTodayISO() ? 'active' : ''}`}
                    onClick={() => onSetSimulatedDate && onSetSimulatedDate('')}
                  >
                    Hôm nay (Thực tế: {getTodayISO()})
                  </button>
                  <button
                    type="button"
                    className={`btn-time-travel ${simulatedDate === getOffsetDateISO(-1) ? 'active' : ''}`}
                    onClick={() => onSetSimulatedDate && onSetSimulatedDate(getOffsetDateISO(-1))}
                  >
                    Hôm qua (-1d)
                  </button>
                  <button
                    type="button"
                    className={`btn-time-travel ${simulatedDate === getOffsetDateISO(1) ? 'active' : ''}`}
                    onClick={() => onSetSimulatedDate && onSetSimulatedDate(getOffsetDateISO(1))}
                  >
                    Ngày mai (+1d)
                  </button>
                  <button
                    type="button"
                    className={`btn-time-travel ${simulatedDate === getOffsetDateISO(2) ? 'active' : ''}`}
                    onClick={() => onSetSimulatedDate && onSetSimulatedDate(getOffsetDateISO(2))}
                  >
                    Ngày kia (+2d)
                  </button>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginLeft: 'auto' }}>
                    <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Chọn ngày:</span>
                    <input
                      type="date"
                      value={currentDateEffective}
                      onChange={(e) => onSetSimulatedDate && onSetSimulatedDate(e.target.value)}
                      style={{
                        background: 'var(--bg-input)',
                        border: '1px solid var(--border-color)',
                        color: 'var(--text-primary)',
                        borderRadius: 6,
                        padding: '4px 8px',
                        fontSize: 12,
                      }}
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Collapsible Create Form */}
            {isAddScheduleOpen && (
              <form onSubmit={handleCreateSchedule} className="admin-sched-form">
                <h3 style={{ fontSize: 15, fontWeight: 700, margin: '0 0 14px', color: 'var(--text-primary)' }}>
                  Phân Bổ Lịch Học Cho Lớp
                </h3>

                <div className="sched-form-grid">
                  <div>
                    <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
                      Chọn Bộ Từ Vựng *
                    </label>
                    <select
                      value={newScheduleSetId}
                      onChange={(e) => setNewScheduleSetId(e.target.value)}
                      required
                      className="sched-form-select"
                    >
                      <option value="">-- Chọn một bộ từ --</option>
                      {allAvailableSets.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.title} ({s.cards ? s.cards.length : 0} từ)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
                      Lớp Áp Dụng *
                    </label>
                    <select
                      value={newScheduleClass}
                      onChange={(e) => setNewScheduleClass(e.target.value)}
                      className="sched-form-select"
                    >
                      <option value="all">Toàn trung tâm (Tất cả lớp)</option>
                      {availableClasses.map((cls) => (
                        <option key={cls} value={cls}>{cls}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
                      Ngày Học (YYYY-MM-DD) *
                    </label>
                    <input
                      type="date"
                      value={newScheduleDate}
                      onChange={(e) => setNewScheduleDate(e.target.value)}
                      required
                      className="sched-form-input"
                    />
                  </div>
                </div>

                <div style={{ marginTop: 12 }}>
                  <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
                    Ghi Chú / Lời Dặn Của Giáo Viên (Tùy chọn)
                  </label>
                  <input
                    type="text"
                    placeholder="Ví dụ: ⭐ BÀI HỌC HÔM NAY: Nắm vững 18 từ vựng giao tiếp quan trọng..."
                    value={newScheduleNote}
                    onChange={(e) => setNewScheduleNote(e.target.value)}
                    className="sched-form-input"
                  />
                </div>

                <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={isSubmittingSchedule}
                  >
                    {isSubmittingSchedule ? 'Đang phân bổ...' : '✓ Xác nhận Phân Bổ Lịch Học'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setIsAddScheduleOpen(false)}
                  >
                    Hủy
                  </button>
                </div>
              </form>
            )}

            {/* Class Filter Pills */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '20px 0 14px', flexWrap: 'wrap' }}>
              <span style={{ fontSize: 13, color: 'var(--text-secondary)', fontWeight: 600 }}>Lọc theo lớp:</span>
              {['all', ...availableClasses].map((cls) => (
                <button
                  key={cls}
                  type="button"
                  className={`pill-btn ${scheduleClassFilter === cls ? 'active' : ''}`}
                  onClick={() => setScheduleClassFilter(cls)}
                >
                  {cls === 'all' ? 'Tất cả lớp' : cls}
                </button>
              ))}
            </div>

            {/* Schedules Timeline List */}
            {isSchedulesLoading ? (
              <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--text-secondary)' }}>
                <RefreshCw size={24} className="spin-icon" style={{ margin: '0 auto 8px', display: 'block' }} />
                <span>Đang tải lịch học...</span>
              </div>
            ) : schedules.length === 0 ? (
              <div className="sched-empty-card">
                <CalendarDays size={40} color="#939bb4" style={{ margin: '0 auto 12px', display: 'block', opacity: 0.5 }} />
                <h4 style={{ margin: '0 0 6px', color: 'var(--text-primary)' }}>Chưa có lịch học nào</h4>
                <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
                  Hãy bấm <strong>"➕ Đăng bài tập mới"</strong> hoặc <strong>"🎲 Tạo lịch mẫu 7 ngày"</strong> để kiểm thử tức thì!
                </p>
              </div>
            ) : (
              <div className="sched-cards-list">
                {schedules.map((sc) => {
                  const isToday = sc.scheduled_date === currentDateEffective;
                  const isPast = sc.scheduled_date < currentDateEffective;

                  return (
                    <div
                      key={sc.id}
                      className={`schedule-item-card ${isToday ? 'is-today' : ''} ${isPast ? 'is-past' : ''}`}
                    >
                      <div className="sched-card-header">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span className="sched-date-label">{sc.scheduled_date}</span>
                          {isToday && (
                            <span className="sched-today-pill">🔥 HÔM NAY (RAISE LÊN)</span>
                          )}
                          {isPast && (
                            <span className="sched-past-pill">Đã qua</span>
                          )}
                        </div>

                        <button
                          type="button"
                          className="sched-delete-btn"
                          onClick={() => handleDeleteSchedule(sc.id, sc.set_title)}
                          title="Xóa lịch học này"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>

                      <div className="sched-card-body">
                        <div className="sched-set-title-row">
                          <span className="sched-set-title">{sc.set_title}</span>
                          <span className="sched-class-badge">
                            {sc.class_name === 'all' ? 'Toàn trung tâm' : sc.class_name}
                          </span>
                        </div>

                        {sc.note && (
                          <div className="sched-note-text">
                            📝 {sc.note}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB 2: CLASS PROGRESS */}
        {/* ========================================================================= */}
        {activeTab === 'classes' && (
          <div className="admin-classes-tab">
            {/* 4 Metric Cards */}
            {classProgressData?.summary && (
              <div className="admin-stats-grid">
                <div className="admin-stat-card" title="Học viên đang học thật tế (không tính tài khoản Quản trị viên và tài khoản chờ duyệt)">
                  <div className="stat-label">Học viên đang học</div>
                  <div className="stat-value">{classProgressData.summary.total_students || 0}</div>
                  <div className="stat-sub">
                    {selectedClass === 'all' ? 'Toàn trung tâm' : selectedClass}
                  </div>
                </div>

                <div className="admin-stat-card">
                  <div className="stat-label">Đã học hôm nay</div>
                  <div className="stat-value" style={{ color: '#10b981' }}>
                    {classProgressData.summary.studied_today || 0}
                  </div>
                  <div className="stat-sub">Học viên đã học bài</div>
                </div>

                <div className="admin-stat-card">
                  <div className="stat-label">Chưa học</div>
                  <div className="stat-value" style={{ color: '#f59e0b' }}>
                    {classProgressData.summary.pending_study || 0}
                  </div>
                  <div className="stat-sub">Cần nhắc nhở ôn bài</div>
                </div>

                <div className="admin-stat-card">
                  <div className="stat-label">Từ đã làm chủ</div>
                  <div className="stat-value" style={{ color: '#6366f1' }}>
                    {classProgressData.summary.total_mastered_words || 0}
                  </div>
                  <div className="stat-sub">Tổng số từ đã thuộc</div>
                </div>
              </div>
            )}

            {/* Class Filter Tabs */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '20px 0 14px', flexWrap: 'wrap' }}>
              <span style={{ fontSize: 13, color: 'var(--text-secondary)', fontWeight: 600 }}>Xem lớp:</span>
              {['all', ...availableClasses].map((cls) => (
                <button
                  key={cls}
                  type="button"
                  className={`pill-btn ${selectedClass === cls ? 'active' : ''}`}
                  onClick={() => setSelectedClass(cls)}
                >
                  {cls === 'all' ? 'Toàn trung tâm' : cls}
                </button>
              ))}
            </div>

            {/* Students Table */}
            {isClassLoading ? (
              <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--text-secondary)' }}>
                <RefreshCw size={24} className="spin-icon" style={{ margin: '0 auto 8px', display: 'block' }} />
                <span>Đang tải tiến độ lớp học...</span>
              </div>
            ) : classProgressData && classProgressData.students.length > 0 ? (
              <div className="admin-table-container">
                <table className="admin-custom-table">
                  <thead>
                    <tr>
                      <th>Học viên</th>
                      <th>Lớp học</th>
                      <th>Chuỗi học (Streak)</th>
                      <th>Đã thuộc</th>
                      <th>Cần ôn</th>
                      <th>Trạng thái</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {classProgressData.students.map((st) => (
                      <tr key={st.id}>
                        <td>
                          <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                            {st.full_name || st.username}
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                            @{st.username}
                          </div>
                        </td>
                        <td>
                          {editingUserId === st.id ? (
                            <div style={{ display: 'flex', gap: 4 }}>
                              <select
                                value={tempClassName}
                                onChange={(e) => setTempClassName(e.target.value)}
                                style={{
                                  background: 'var(--bg-input)',
                                  border: '1px solid var(--border-color)',
                                  color: 'var(--text-primary)',
                                  borderRadius: 4,
                                  fontSize: 12,
                                  padding: '2px 4px',
                                }}
                              >
                                {availableClasses.map((cls) => (
                                  <option key={cls} value={cls}>{cls}</option>
                                ))}
                                <option value="">(Chưa phân lớp)</option>
                              </select>
                              <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                onClick={() => handleSaveClass(st.id)}
                              >
                                ✓
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm btn-ghost"
                                onClick={() => setEditingUserId(null)}
                              >
                                ✕
                              </button>
                            </div>
                          ) : (
                            <span className="sched-class-badge">
                              {st.class_name || 'Chưa phân lớp'}
                            </span>
                          )}
                        </td>
                        <td>
                          <span style={{ color: '#eab308', fontWeight: 700 }}>
                            🔥 {st.streak || 0} ngày
                          </span>
                        </td>
                        <td style={{ color: '#10b981', fontWeight: 600 }}>{st.mastered_cards || 0} từ</td>
                        <td style={{ color: (st.due_today_count || st.due_cards || 0) > 0 ? '#f59e0b' : 'var(--text-secondary)' }}>
                          {st.due_today_count || st.due_cards || 0} từ
                        </td>
                        <td>
                          {st.has_studied_today || st.is_active_today ? (
                            <span style={{ color: '#10b981', fontSize: 12, fontWeight: 700 }}>
                              ✓ Đã học hôm nay
                            </span>
                          ) : (
                            <span style={{ color: '#939bb4', fontSize: 12 }}>
                              Chưa học
                            </span>
                          )}
                        </td>
                        <td>
                          <button
                            type="button"
                            className="btn btn-sm btn-secondary"
                            onClick={() => {
                              setEditingUserId(st.id);
                              setTempClassName(st.class_name || 'Lớp A');
                            }}
                          >
                            <Edit3 size={13} />
                            <span>Đổi lớp</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="sched-empty-card">
                Chưa có học viên nào trong lớp này.
              </div>
            )}
          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB 3: USERS & APPROVALS */}
        {/* ========================================================================= */}
        {activeTab === 'users' && (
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
        )}

        {/* ========================================================================= */}
        {/* TAB 4: BUG REPORTS & FEEDBACK */}
        {/* ========================================================================= */}
        {activeTab === 'feedbacks' && (
          <div className="admin-feedbacks-tab">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
              <span style={{ fontSize: 13, color: 'var(--text-secondary)', fontWeight: 600 }}>Lọc trạng thái:</span>
              {[
                { id: 'all', label: 'Tất cả' },
                { id: 'open', label: 'Chưa xử lý' },
                { id: 'resolved', label: 'Đã giải quyết' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  className={`pill-btn ${feedbackFilter === tab.id ? 'active' : ''}`}
                  onClick={() => setFeedbackFilter(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {isFeedbacksLoading ? (
              <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--text-secondary)' }}>
                <RefreshCw size={24} className="spin-icon" style={{ margin: '0 auto 8px', display: 'block' }} />
                <span>Đang tải danh sách báo lỗi...</span>
              </div>
            ) : feedbacks.length === 0 ? (
              <div className="sched-empty-card">
                Chưa có báo lỗi hay góp ý nào trong mục này.
              </div>
            ) : (
              <div className="feedback-cards-grid">
                {feedbacks.map((fb) => (
                  <div key={fb.id} className={`admin-feedback-card ${fb.status}`}>
                    <div className="feedback-card-top">
                      <span className="feedback-type-badge">{fb.feedback_type}</span>
                      <span className={`feedback-status-pill ${fb.status}`}>
                        {fb.status === 'resolved' ? '✓ Đã giải quyết' : '⏳ Chưa xử lý'}
                      </span>
                    </div>

                    {(fb.card_term || fb.set_title) && (
                      <div className="feedback-context-box">
                        {fb.set_title && <div><strong>Bộ từ:</strong> {fb.set_title}</div>}
                        {fb.card_term && <div><strong>Từ vựng:</strong> {fb.card_term}</div>}
                      </div>
                    )}

                    <div className="feedback-message-text">
                      "{fb.message}"
                    </div>

                    <div className="feedback-card-footer">
                      <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                        {fb.created_at ? new Date(fb.created_at).toLocaleString('vi-VN') : ''}
                      </span>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-secondary"
                          onClick={() => handleToggleFeedbackStatus(fb)}
                        >
                          {fb.status === 'open' ? 'Đánh dấu xong' : 'Mở lại'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          style={{ color: '#ef4444' }}
                          onClick={() => handleDeleteFeedback(fb.id)}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB 5: LEARNING REPORTS & RESOURCE ANALYTICS */}
        {/* ========================================================================= */}
        {activeTab === 'reports' && (
          <div className="admin-reports-tab">
            {/* Control & Filter Bar */}
            <div className="report-filters-bar">
              <div className="filter-row filter-row-primary">
                {/* Period Pills */}
                <div className="filter-group">
                  <span className="filter-label">Chu kỳ:</span>
                  <div className="filter-period-pills">
                    {[
                      { id: 'today', label: 'Hôm nay' },
                      { id: 'week', label: 'Tuần này' },
                      { id: 'month', label: 'Tháng này' },
                      { id: 'year', label: 'Năm nay' },
                      { id: 'all', label: 'Toàn thời gian' },
                    ].map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className={`pill-btn ${reportPeriod === p.id ? 'active' : ''}`}
                        onClick={() => setReportPeriod(p.id)}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Date/Month/Year Picker */}
                {reportPeriod === 'today' && (
                  <div className="filter-group">
                    <span className="filter-label">Ngày:</span>
                    <input
                      type="date"
                      className="form-input report-date-picker"
                      value={reportDate}
                      onChange={(e) => setReportDate(e.target.value)}
                    />
                  </div>
                )}
                {reportPeriod === 'month' && (
                  <div className="filter-group">
                    <span className="filter-label">Tháng:</span>
                    <input
                      type="month"
                      className="form-input report-date-picker"
                      value={reportMonth}
                      onChange={(e) => setReportMonth(e.target.value)}
                    />
                  </div>
                )}
                {reportPeriod === 'year' && (
                  <div className="filter-group">
                    <span className="filter-label">Năm:</span>
                    <select
                      className="form-input report-select-picker"
                      value={reportYear}
                      onChange={(e) => setReportYear(e.target.value)}
                    >
                      {['2024', '2025', '2026', '2027'].map((yr) => (
                        <option key={yr} value={yr}>Năm {yr}</option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Class Filter */}
                <div className="filter-group">
                  <span className="filter-label">Lớp:</span>
                  <div className="filter-period-pills">
                    {['all', ...availableClasses].map((cls) => (
                      <button
                        key={cls}
                        type="button"
                        className={`pill-btn ${reportClassFilter === cls ? 'active' : ''}`}
                        onClick={() => setReportClassFilter(cls)}
                      >
                        {cls === 'all' ? 'Toàn trung tâm' : cls}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="filter-row filter-row-secondary">
                {/* Search */}
                <div className="filter-search-box">
                  <Search size={15} color="var(--text-secondary)" />
                  <input
                    type="text"
                    className="report-search-input"
                    placeholder="Tìm theo tên học viên, @username..."
                    value={reportSearch}
                    onChange={(e) => setReportSearch(e.target.value)}
                  />
                  {reportSearch && (
                    <button
                      type="button"
                      className="btn-clear-search"
                      onClick={() => setReportSearch('')}
                    >
                      ✕
                    </button>
                  )}
                </div>

                {/* Sort By */}
                <div className="filter-sort-group">
                  <span className="filter-label">Sắp xếp:</span>
                  <select
                    className="form-input report-sort-select"
                    value={reportSortBy}
                    onChange={(e) => setReportSortBy(e.target.value)}
                  >
                    <option value="cards_studied">📚 Từ học nhiều nhất</option>
                    <option value="mastered">🏆 Đã thuộc nhiều nhất</option>
                    <option value="sets_count">📦 Bộ từ nhiều nhất</option>
                    <option value="tts_count">🔊 Lượt nghe TTS</option>
                    <option value="ai_count">✨ Lượt gọi AI</option>
                    <option value="streak">🔥 Streak cao nhất</option>
                  </select>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sort-order"
                    onClick={() => setReportSortOrder(reportSortOrder === 'desc' ? 'asc' : 'desc')}
                    title={reportSortOrder === 'desc' ? 'Đang giảm dần (cao xuống thấp)' : 'Đang tăng dần (thấp lên cao)'}
                  >
                    {reportSortOrder === 'desc' ? '↓ Giảm dần' : '↑ Tăng dần'}
                  </button>
                </div>

                {/* Action Buttons */}
                <div className="filter-actions-right">
                  <button
                    type="button"
                    className="btn btn-secondary btn-broadcast-remind"
                    onClick={handleOpenBroadcastModal}
                    title="Gửi thông báo đẩy nhắc học đến toàn bộ học viên"
                    style={{ color: '#f59e0b', borderColor: '#f59e0b40', display: 'inline-flex', alignItems: 'center', gap: 6 }}
                  >
                    <BellRing size={15} />
                    <span>Nhắc học toàn bộ</span>
                  </button>

                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={loadReports}
                    disabled={isReportsLoading}
                  >
                    <RefreshCw size={15} className={isReportsLoading ? 'spin-icon' : ''} />
                    <span>Làm mới</span>
                  </button>

                  <button
                    type="button"
                    className="btn btn-primary btn-export-csv"
                    onClick={handleExportCsv}
                    title="Tải báo cáo dữ liệu định dạng CSV / Excel"
                  >
                    <Download size={15} />
                    <span>Xuất CSV / Excel</span>
                  </button>
                </div>
              </div>
            </div>

            {isReportsLoading && !reportData ? (
              <div style={{ textAlign: 'center', padding: '50px 0', color: 'var(--text-secondary)' }}>
                <RefreshCw size={28} className="spin-icon" style={{ margin: '0 auto 10px', display: 'block' }} />
                <span>Đang tổng hợp báo cáo tiến độ học tập...</span>
              </div>
            ) : !reportData ? (
              <div className="sched-empty-card">
                Chưa có dữ liệu báo cáo nào. Vui lòng bấm "Làm mới".
              </div>
            ) : (
              <>
                {/* 4 Executive Summary Cards */}
                <div className="report-summary-grid">
                  <div className="report-metric-card">
                    <div className="metric-card-header">
                      <span className="metric-title">TỔNG TỪ ĐÃ HỌC</span>
                      <BookOpen size={20} color="#4255ff" />
                    </div>
                    <div className="metric-value" style={{ color: '#4255ff' }}>
                      {reportData.summary?.total_cards_studied || 0}
                    </div>
                    <div className="metric-sub">
                      Đã thuộc {reportData.summary?.total_mastered || 0} từ (SRS Stage 3+)
                    </div>
                  </div>

                  <div className="report-metric-card">
                    <div className="metric-card-header">
                      <span className="metric-title">HỌC VIÊN CHĂM CHỈ NHẤT</span>
                      <Trophy size={20} color="#f59e0b" />
                    </div>
                    <div className="metric-value" style={{ color: '#f59e0b', fontSize: 18, textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}>
                      {reportData.summary?.top_learner ? (reportData.summary.top_learner.full_name || reportData.summary.top_learner.username) : 'Chưa có'}
                    </div>
                    <div className="metric-sub">
                      {reportData.summary?.top_learner ? (
                        <>Đã học {reportData.summary.top_learner.cards_studied} từ • 🔥 {reportData.summary.top_learner.streak} ngày streak</>
                      ) : (
                        'Chưa có dữ liệu học tập'
                      )}
                    </div>
                  </div>

                  <div className="report-metric-card">
                    <div className="metric-card-header">
                      <span className="metric-title">BỘ TỪ & HỌC VIÊN</span>
                      <GraduationCap size={20} color="#10b981" />
                    </div>
                    <div className="metric-value" style={{ color: '#10b981' }}>
                      {reportData.summary?.total_sets || 0} bộ
                    </div>
                    <div className="metric-sub" title="Tổng số tài khoản học viên và quản trị viên được lưu trữ trong hệ thống">
                      {reportData.summary?.total_students || 0} tài khoản trên hệ thống
                    </div>
                  </div>

                  <div className="report-metric-card">
                    <div className="metric-card-header">
                      <span className="metric-title">TÀI NGUYÊN TIÊU THỤ</span>
                      <Activity size={20} color="#a855f7" />
                    </div>
                    <div className="metric-value" style={{ color: '#a855f7', fontSize: 20 }}>
                      {reportData.summary?.total_tts || 0} TTS • {reportData.summary?.total_ai || 0} AI
                    </div>
                    <div className="metric-sub">
                      Lưu trữ DB: {reportData.summary?.total_storage_kb || 0} KB
                    </div>
                  </div>
                </div>

                {/* Leaderboard Podium Top 3 */}
                {reportData.leaderboard && reportData.leaderboard.length > 0 && (
                  <div style={{ marginBottom: 28 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
                      <Trophy size={20} color="#f59e0b" />
                      <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: 'var(--text-primary)' }}>
                        Bảng Vinh Danh Top Học Viên Xuất Sắc
                      </h3>
                    </div>

                    <div className="admin-leaderboard-grid">
                      {reportData.leaderboard.map((student, idx) => {
                        const rankStyles = [
                          { medal: '🥇', label: 'Quán quân', colorClass: 'podium-gold' },
                          { medal: '🥈', label: 'Á quân', colorClass: 'podium-silver' },
                          { medal: '🥉', label: 'Quý quân', colorClass: 'podium-bronze' },
                        ][idx] || { medal: `#${idx + 1}`, label: `Top ${idx + 1}`, colorClass: '' };

                        return (
                          <div
                            key={student.id}
                            className={`leaderboard-podium-card ${rankStyles.colorClass}`}
                            onClick={() => setSelectedStudentProfile(student)}
                            title="Bấm để xem hồ sơ chi tiết"
                          >
                            <div className="podium-card-top">
                              <span className="podium-rank-badge">
                                {rankStyles.medal} {rankStyles.label}
                              </span>
                              <span className="sched-class-badge">{student.class_name || 'Lớp A'}</span>
                            </div>

                            <div className="podium-user-name" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <span>{student.full_name}</span>
                              {student.role === 'admin' && (
                                <span style={{ background: '#7c3aed', color: '#fff', fontSize: 10, padding: '1px 6px', borderRadius: 4, fontWeight: 700 }}>
                                  Admin
                                </span>
                              )}
                            </div>
                            <div className="podium-user-handle">
                              @{student.username}
                            </div>

                            <div className="podium-score-box">
                              <div className="podium-score-number">
                                {student.cards_studied}
                              </div>
                              <div className="podium-score-label">từ vựng đã học</div>
                            </div>

                            <div className="podium-stats-row">
                              <span>🔥 {student.streak} ngày</span>
                              <span>✓ {student.mastered} thuộc</span>
                              <span>🎯 {student.retention_rate}% nhớ</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Full Students Data Table */}
                <div style={{ marginBottom: 24 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
                    <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Users size={18} color="#4255ff" />
                      <span>Chi Tiết Toàn Bộ Người Dùng ({reportData.students?.length || 0})</span>
                    </h3>
                    <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      Chu kỳ: {reportData.summary?.start_date || 'Toàn bộ'} {reportData.summary?.end_date ? `→ ${reportData.summary.end_date}` : ''}
                    </span>
                  </div>

                  {reportData.students && reportData.students.length > 0 ? (
                    <div className="admin-table-container">
                      <table className="admin-custom-table">
                        <thead>
                          <tr>
                            <th style={{ width: 60, textAlign: 'center' }}>Hạng</th>
                            <th>Người dùng</th>
                            <th>Từ đã học</th>
                            <th>Đã thuộc (SRS)</th>
                            <th>Bộ từ</th>
                            <th>Chuỗi học</th>
                            <th>Tài nguyên web</th>
                            <th>Tình trạng</th>
                            <th style={{ textAlign: 'center' }}>Hồ sơ</th>
                          </tr>
                        </thead>
                        <tbody>
                          {reportData.students.map((st) => (
                            <tr key={st.id}>
                              <td style={{ textAlign: 'center' }}>
                                <span className={`rank-pill ${st.rank === 1 ? 'rank-gold' : st.rank === 2 ? 'rank-silver' : st.rank === 3 ? 'rank-bronze' : ''}`}>
                                  {st.rank === 1 ? '🥇 1' : st.rank === 2 ? '🥈 2' : st.rank === 3 ? '🥉 3' : `#${st.rank}`}
                                </span>
                              </td>
                              <td>
                                <div style={{ fontWeight: 600, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 6 }}>
                                  <span>{st.full_name}</span>
                                  {st.role === 'admin' && (
                                    <span style={{ background: '#7c3aed', color: '#fff', fontSize: 10, padding: '1px 6px', borderRadius: 4, fontWeight: 700 }}>
                                      Admin
                                    </span>
                                  )}
                                </div>
                                <div style={{ fontSize: 11, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 6 }}>
                                  <span>@{st.username}</span>
                                  <span className="sched-class-badge" style={{ fontSize: 10, padding: '1px 6px' }}>
                                    {st.class_name}
                                  </span>
                                </div>
                              </td>
                              <td>
                                <div style={{ fontWeight: 700, color: 'var(--accent-blue)' }}>
                                  {st.cards_studied} từ
                                </div>
                                <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                                  {st.reviews_count} lượt ôn
                                </div>
                              </td>
                              <td>
                                <div style={{ fontWeight: 600, color: '#10b981' }}>
                                  {st.mastered} từ
                                </div>
                                <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                                  🎯 {st.retention_rate}% nhớ
                                </div>
                              </td>
                              <td>
                                <div style={{ fontWeight: 600 }}>
                                  {st.sets_count} bộ
                                </div>
                                <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                                  {st.total_cards} từ vựng
                                </div>
                              </td>
                              <td>
                                <span style={{ color: '#eab308', fontWeight: 700 }}>
                                  🔥 {st.streak} ngày
                                </span>
                              </td>
                              <td>
                                <div className="resource-badges-wrap">
                                  <span className="resource-badge tts" title={`${st.tts_characters} ký tự âm thanh`}>
                                    🔊 {st.tts_count} ({st.tts_characters} kt)
                                  </span>
                                  <span className="resource-badge ai" title="Số lượt sinh định nghĩa/ví dụ AI">
                                    ✨ {st.ai_count}
                                  </span>
                                  <span className="resource-badge db" title="Dung lượng bộ từ trên DB">
                                    💾 {st.storage_kb} KB
                                  </span>
                                </div>
                              </td>
                              <td>
                                <span className={`status-pill ${st.status}`}>
                                  {st.status === 'active'
                                    ? '🟢 Tích cực'
                                    : st.status === 'warning'
                                    ? '⚠️ Cảnh báo (>3d)'
                                    : '🚨 Nguy cơ (>7d)'}
                                </span>
                              </td>
                              <td style={{ textAlign: 'center' }}>
                                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-secondary"
                                    onClick={() => setSelectedStudentProfile(st)}
                                    title="Xem hồ sơ học tập và các bộ từ"
                                    style={{ padding: '4px 8px', fontSize: 11 }}
                                  >
                                    <span>Chi tiết</span>
                                  </button>
                                  {st.role !== 'admin' && (
                                    <button
                                      type="button"
                                      className="btn btn-sm btn-secondary"
                                      onClick={() => handleOpenStudentReminder(st)}
                                      title={st.has_push ? `Gửi thông báo nhắc học đến ${st.full_name || st.username} (Đã bật thông báo 📱)` : `Gửi thông báo nhắc học đến ${st.full_name || st.username} (Chưa bật thông báo)`}
                                      style={{ padding: '4px 8px', fontSize: 11, color: '#f59e0b', borderColor: '#f59e0b40', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                                    >
                                      <Bell size={12} />
                                      <span>Nhắc học</span>
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="sched-empty-card">
                      Không tìm thấy học viên nào phù hợp với bộ lọc hiện tại.
                    </div>
                  )}
                </div>
              </>
            )}

            {/* Student Profile Modal */}
            {selectedStudentProfile && (
              <div className="admin-profile-modal-overlay" onClick={() => setSelectedStudentProfile(null)}>
                <div className="admin-profile-modal-content" onClick={(e) => e.stopPropagation()}>
                  <div className="modal-header">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <div className="admin-shield-icon-circle" style={{ width: 40, height: 40 }}>
                        <GraduationCap size={22} color="#4255ff" />
                      </div>
                      <div>
                        <h2 style={{ fontSize: 18, fontWeight: 700, margin: 0, color: 'var(--text-primary)' }}>
                          {selectedStudentProfile.full_name}
                        </h2>
                        <div style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span>@{selectedStudentProfile.username}</span>
                          <span className="sched-class-badge">{selectedStudentProfile.class_name}</span>
                          <span className={`status-pill ${selectedStudentProfile.status}`} style={{ fontSize: 11, padding: '2px 8px' }}>
                            {selectedStudentProfile.status === 'active' ? '🟢 Tích cực' : selectedStudentProfile.status === 'warning' ? '⚠️ Cảnh báo (>3d)' : '🚨 Nguy cơ (>7d)'}
                          </span>
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => setSelectedStudentProfile(null)}
                      style={{ fontSize: 18, padding: '4px 10px' }}
                    >
                      ✕
                    </button>
                  </div>

                  <div className="modal-body" style={{ padding: '20px 24px', maxHeight: '70vh', overflowY: 'auto' }}>
                    {/* Metrics Grid */}
                    <div className="report-summary-grid" style={{ marginBottom: 20 }}>
                      <div className="report-metric-card" style={{ padding: 12 }}>
                        <div className="metric-title" style={{ fontSize: 11 }}>TỪ ĐÃ HỌC KỲ NÀY</div>
                        <div className="metric-value" style={{ fontSize: 20, color: '#4255ff' }}>
                          {selectedStudentProfile.cards_studied}
                        </div>
                        <div className="metric-sub">{selectedStudentProfile.reviews_count} lượt review</div>
                      </div>

                      <div className="report-metric-card" style={{ padding: 12 }}>
                        <div className="metric-title" style={{ fontSize: 11 }}>ĐÃ THUỘC (SRS)</div>
                        <div className="metric-value" style={{ fontSize: 20, color: '#10b981' }}>
                          {selectedStudentProfile.mastered} / {selectedStudentProfile.total_cards}
                        </div>
                        <div className="metric-sub">Tỷ lệ nhớ: {selectedStudentProfile.retention_rate}%</div>
                      </div>

                      <div className="report-metric-card" style={{ padding: 12 }}>
                        <div className="metric-title" style={{ fontSize: 11 }}>CHUỖI NGÀY HỌC</div>
                        <div className="metric-value" style={{ fontSize: 20, color: '#eab308' }}>
                          🔥 {selectedStudentProfile.streak} ngày
                        </div>
                        <div className="metric-sub">
                          Hoạt động gần nhất: {selectedStudentProfile.last_active || 'Chưa ghi nhận'}
                        </div>
                      </div>

                      <div className="report-metric-card" style={{ padding: 12 }}>
                        <div className="metric-title" style={{ fontSize: 11 }}>TÀI NGUYÊN TIÊU THỤ</div>
                        <div className="metric-value" style={{ fontSize: 15, color: '#a855f7', marginTop: 4 }}>
                          {selectedStudentProfile.tts_count} TTS • {selectedStudentProfile.ai_count} AI
                        </div>
                        <div className="metric-sub">
                          {selectedStudentProfile.tts_characters} ký tự âm thanh • {selectedStudentProfile.storage_kb} KB DB
                        </div>
                      </div>
                    </div>

                    {/* Student's Study Sets */}
                    <div>
                      <h3 style={{ fontSize: 15, fontWeight: 700, margin: '0 0 12px', color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 6 }}>
                        <BookOpen size={16} color="#4255ff" />
                        <span>Các Bộ Từ Vựng Của Học Viên ({studentSets.length})</span>
                      </h3>

                      {studentSets.length === 0 ? (
                        <div className="sched-empty-card">
                          Học viên này chưa tạo bộ từ vựng cá nhân nào (hoặc đang học bài qua các bộ từ chung của trung tâm).
                        </div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                          {studentSets.map((s) => (
                            <div key={s.id} className="schedule-item-card" style={{ padding: 14 }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                                <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--text-primary)' }}>
                                  {s.title}
                                </div>
                                <span className="sched-class-badge">
                                  {s.cards ? s.cards.length : 0} từ
                                </span>
                              </div>
                              {s.description && (
                                <p style={{ fontSize: 12, color: 'var(--text-secondary)', margin: '0 0 8px' }}>
                                  {s.description}
                                </p>
                              )}
                              {s.cards && s.cards.length > 0 && (
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                                  {s.cards.slice(0, 8).map((c, idx) => (
                                    <span
                                      key={c.id || idx}
                                      style={{
                                        fontSize: 11,
                                        background: 'rgba(255,255,255,0.06)',
                                        border: '1px solid var(--border-color)',
                                        padding: '2px 8px',
                                        borderRadius: 4,
                                        color: 'var(--text-primary)',
                                      }}
                                    >
                                      <strong>{c.term}</strong>: {c.definition}
                                    </span>
                                  ))}
                                  {s.cards.length > 8 && (
                                    <span style={{ fontSize: 11, color: 'var(--text-secondary)', alignSelf: 'center' }}>
                                      +{s.cards.length - 8} từ khác...
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="modal-footer" style={{ padding: '14px 24px', display: 'flex', justifyContent: 'flex-end', borderTop: '1px solid var(--border-color)' }}>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => setSelectedStudentProfile(null)}
                    >
                      Đóng
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Modal Nhắc Nhở Riêng Học Viên */}
            {studentToRemind && (
              <div
                className="modal-backdrop"
                style={{
                  position: 'fixed',
                  top: 0,
                  left: 0,
                  right: 0,
                  bottom: 0,
                  backgroundColor: 'rgba(0, 0, 0, 0.7)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  zIndex: 1300,
                  padding: 16,
                }}
                onClick={() => !isSubmittingReminder && setStudentToRemind(null)}
              >
                <div
                  className="modal-content"
                  style={{
                    backgroundColor: 'var(--bg-surface, #1e1e38)',
                    borderRadius: 12,
                    maxWidth: 520,
                    width: '100%',
                    border: '1px solid var(--border-color, #2e3856)',
                    boxShadow: '0 20px 40px rgba(0,0,0,0.4)',
                    overflow: 'hidden',
                  }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="modal-header" style={{ padding: '16px 20px', borderBottom: '1px solid var(--border-color)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Bell size={18} color="#f59e0b" />
                      <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>
                        Gửi Nhắc Nhở: {studentToRemind.full_name || studentToRemind.username}
                      </h3>
                    </div>
                    <button
                      type="button"
                      className="btn-icon"
                      onClick={() => setStudentToRemind(null)}
                      disabled={isSubmittingReminder}
                      style={{ background: 'transparent', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer', fontSize: 16 }}
                    >
                      ✕
                    </button>
                  </div>

                  <form onSubmit={handleSendStudentReminder}>
                    <div style={{ padding: 20 }}>
                      <div style={{ marginBottom: 14, padding: '10px 14px', borderRadius: 8, background: studentToRemind.has_push ? 'rgba(16, 185, 129, 0.1)' : 'rgba(234, 179, 8, 0.1)', border: `1px solid ${studentToRemind.has_push ? '#10b98140' : '#eab30840'}`, fontSize: 13, display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span>{studentToRemind.has_push ? '📱' : '🔕'}</span>
                        <span style={{ color: studentToRemind.has_push ? '#10b981' : '#eab308' }}>
                          {studentToRemind.has_push
                            ? `Học viên đã bật thông báo (${studentToRemind.push_devices || 1} thiết bị). Thông báo sẽ xuất hiện ngay trên màn hình!`
                            : 'Học viên chưa bật thông báo đẩy trên trình duyệt. Lời nhắc sẽ sẵn sàng ngay khi học viên kích hoạt lại.'}
                        </span>
                      </div>

                      <div style={{ marginBottom: 14 }}>
                        <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
                          Tiêu đề thông báo
                        </label>
                        <input
                          type="text"
                          className="form-input"
                          style={{ width: '100%' }}
                          value={remindTitle}
                          onChange={(e) => setRemindTitle(e.target.value)}
                          placeholder="Nhập tiêu đề..."
                          required
                          disabled={isSubmittingReminder}
                        />
                      </div>

                      <div style={{ marginBottom: 8 }}>
                        <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
                          Nội dung lời nhắc
                        </label>
                        <textarea
                          className="form-input"
                          style={{ width: '100%', minHeight: 80, resize: 'vertical' }}
                          value={remindBody}
                          onChange={(e) => setRemindBody(e.target.value)}
                          placeholder="Nhập nội dung nhắc nhở..."
                          required
                          disabled={isSubmittingReminder}
                        />
                      </div>
                    </div>

                    <div style={{ padding: '12px 20px', borderTop: '1px solid var(--border-color)', display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => setStudentToRemind(null)}
                        disabled={isSubmittingReminder}
                      >
                        Hủy
                      </button>
                      <button
                        type="submit"
                        className="btn btn-primary"
                        disabled={isSubmittingReminder}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: '#f59e0b', borderColor: '#f59e0b' }}
                      >
                        {isSubmittingReminder ? (
                          <>
                            <RefreshCw size={14} className="spin-icon" />
                            <span>Đang gửi...</span>
                          </>
                        ) : (
                          <>
                            <Bell size={14} />
                            <span>Gửi nhắc nhở</span>
                          </>
                        )}
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            )}

            {/* Modal Nhắc Nhở Toàn Bộ Học Viên */}
            {isBroadcastModalOpen && (
              <div
                className="modal-backdrop"
                style={{
                  position: 'fixed',
                  top: 0,
                  left: 0,
                  right: 0,
                  bottom: 0,
                  backgroundColor: 'rgba(0, 0, 0, 0.7)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  zIndex: 1300,
                  padding: 16,
                }}
                onClick={() => !isSubmittingReminder && setIsBroadcastModalOpen(false)}
              >
                <div
                  className="modal-content"
                  style={{
                    backgroundColor: 'var(--bg-surface, #1e1e38)',
                    borderRadius: 12,
                    maxWidth: 540,
                    width: '100%',
                    border: '1px solid var(--border-color, #2e3856)',
                    boxShadow: '0 20px 40px rgba(0,0,0,0.4)',
                    overflow: 'hidden',
                  }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="modal-header" style={{ padding: '16px 20px', borderBottom: '1px solid var(--border-color)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <BellRing size={18} color="#f59e0b" />
                      <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>
                        Gửi Nhắc Nhở Học Tập Toàn Bộ
                      </h3>
                    </div>
                    <button
                      type="button"
                      className="btn-icon"
                      onClick={() => setIsBroadcastModalOpen(false)}
                      disabled={isSubmittingReminder}
                      style={{ background: 'transparent', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer', fontSize: 16 }}
                    >
                      ✕
                    </button>
                  </div>

                  <form onSubmit={handleSendBroadcastReminder}>
                    <div style={{ padding: 20 }}>
                      <div style={{ marginBottom: 14, padding: '10px 14px', borderRadius: 8, background: 'rgba(66, 85, 255, 0.1)', border: '1px solid #4255ff40', fontSize: 13, color: 'var(--text-primary)' }}>
                        📢 <strong>Phạm vi gửi:</strong> {reportClassFilter === 'all' ? 'Toàn bộ học viên trong trung tâm' : `Chỉ học viên thuộc ${reportClassFilter}`}.
                      </div>

                      <div style={{ marginBottom: 14 }}>
                        <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
                          Tiêu đề thông báo
                        </label>
                        <input
                          type="text"
                          className="form-input"
                          style={{ width: '100%' }}
                          value={remindTitle}
                          onChange={(e) => setRemindTitle(e.target.value)}
                          placeholder="Nhập tiêu đề..."
                          required
                          disabled={isSubmittingReminder}
                        />
                      </div>

                      <div style={{ marginBottom: 8 }}>
                        <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
                          Nội dung lời nhắc
                        </label>
                        <textarea
                          className="form-input"
                          style={{ width: '100%', minHeight: 85, resize: 'vertical' }}
                          value={remindBody}
                          onChange={(e) => setRemindBody(e.target.value)}
                          placeholder="Nhập nội dung nhắc nhở..."
                          required
                          disabled={isSubmittingReminder}
                        />
                      </div>
                    </div>

                    <div style={{ padding: '12px 20px', borderTop: '1px solid var(--border-color)', display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => setIsBroadcastModalOpen(false)}
                        disabled={isSubmittingReminder}
                      >
                        Hủy
                      </button>
                      <button
                        type="submit"
                        className="btn btn-primary"
                        disabled={isSubmittingReminder}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: '#f59e0b', borderColor: '#f59e0b' }}
                      >
                        {isSubmittingReminder ? (
                          <>
                            <RefreshCw size={14} className="spin-icon" />
                            <span>Đang kích hoạt gửi...</span>
                          </>
                        ) : (
                          <>
                            <BellRing size={14} />
                            <span>Gửi tới tất cả học viên</span>
                          </>
                        )}
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
