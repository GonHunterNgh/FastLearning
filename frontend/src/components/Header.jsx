import React from 'react';
import { Zap, Plus, Settings, Folder, Sun, Moon } from 'lucide-react';

export default function Header({
  sets = [],
  activeSetId,
  onSelectSet,
  onOpenImport,
  onOpenSettings,
  folders = [],
  activeFolderId = null,
  onOpenFolders,
  theme = 'dark',
  onToggleTheme,
}) {
  const activeFolder = folders.find((f) => f.id === activeFolderId);
  const activeSet = sets.find((s) => s.id === activeSetId) || sets[0];

  return (
    <header className="app-header">
      <div className="header-container">
        <div className="header-left">
          <div className="logo-brand">
            <div className="logo-icon">
              <Zap size={20} fill="#ffffff" />
            </div>
            <span>Quizlet</span>
            <span className="badge-jenny">Azure TTS</span>
          </div>

          <div className="set-selector-wrap">
            <select
              className="set-select-btn"
              value={activeSetId || ''}
              onChange={(e) => onSelectSet(e.target.value)}
            >
              {sets.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title} ({s.cards?.length || 0} từ)
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="header-right">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onOpenFolders}
            title="Quản lý thư mục học phần"
            style={{ display: 'flex', alignItems: 'center', gap: 6 }}
          >
            <Folder size={17} color={activeFolder ? (activeFolder.color || '#4255ff') : '#939bb4'} />
            <span>{activeFolder ? activeFolder.name : 'Thư mục'}</span>
            {activeFolder && (
              <span style={{ fontSize: 10, background: 'rgba(66, 85, 255, 0.25)', color: '#7282ff', padding: '1px 6px', borderRadius: 8, fontWeight: 700 }}>
                {sets.length}
              </span>
            )}
          </button>

          <button
            className="btn btn-primary"
            onClick={onOpenImport}
            title="Nhập bộ từ mới từ Quizlet hoặc AI (Phím I)"
          >
            <Plus size={18} />
            <span>Thêm học phần</span>
            <span className="kbd" style={{ marginLeft: 6, fontSize: 11, background: 'rgba(255,255,255,0.2)', color: '#ffffff', border: 'none', padding: '1px 5px' }}>I</span>
          </button>

          {/* Theme Toggle Button */}
          <button
            type="button"
            className="btn btn-icon btn-theme-toggle"
            onClick={onToggleTheme}
            title={theme === 'dark' ? 'Chuyển sang giao diện Sáng (Light Mode)' : 'Chuyển sang giao diện Tối (Dark Mode)'}
            aria-label="Chuyển đổi giao diện Sáng / Tối"
          >
            {theme === 'dark' ? <Sun size={19} color="#ffcd1f" /> : <Moon size={19} color="#4255ff" />}
          </button>

          <button
            className="btn btn-icon"
            onClick={onOpenSettings}
            title="Cài đặt API Key & Tùy chọn"
          >
            <Settings size={20} />
          </button>
        </div>
      </div>
    </header>
  );
}
