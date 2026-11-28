import React, { useState, useMemo } from 'react';
import AdminReportsTab from './AdminReportsTab';
import StudentProfileModal from './StudentProfileModal';
import StudentReminderModal from './StudentReminderModal';
import BroadcastModal from './BroadcastModal';
import { sendStudentReminder, sendBroadcastReminder } from '../../services/api';
import { toast } from '../../services/toast';

export default function AdminReportSection({
  availableClasses,
  allAvailableSets,
  reportData,
  isReportsLoading,
  reportPeriod,
  setReportPeriod,
  reportDate,
  setReportDate,
  reportMonth,
  setReportMonth,
  reportYear,
  setReportYear,
  reportClassFilter,
  setReportClassFilter,
  reportSearch,
  setReportSearch,
  reportSortBy,
  setReportSortBy,
  reportSortOrder,
  setReportSortOrder,
  loadReports,
  handleExportCsv,
}) {
  const [selectedStudentProfile, setSelectedStudentProfile] = useState(null);
  const [studentToRemind, setStudentToRemind] = useState(null);
  const [isBroadcastModalOpen, setIsBroadcastModalOpen] = useState(false);
  const [remindTitle, setRemindTitle] = useState('');
  const [remindBody, setRemindBody] = useState('');
  const [isSubmittingReminder, setIsSubmittingReminder] = useState(false);

  const studentSets = useMemo(() => {
    if (!selectedStudentProfile) return [];
    return (allAvailableSets || []).filter((s) => {
      const author = s.author || '';
      return (
        author === selectedStudentProfile.full_name ||
        author === selectedStudentProfile.username ||
        author.toLowerCase() === (selectedStudentProfile.username || '').toLowerCase()
      );
    });
  }, [selectedStudentProfile, allAvailableSets]);

  const handleOpenStudentReminder = (student) => {
    setStudentToRemind(student);
    setRemindTitle(`Học xíu nè ${student.full_name || student.username}! 🌟`);
    setRemindBody('Đừng quên dành 3 phút ôn bài hôm nay để giữ vững chuỗi học tập nhé! 🔥📚');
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

  return (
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
  );
}
