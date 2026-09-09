import React from 'react';
import { Zap, Plus, Settings, ChevronDown } from 'lucide-react';

export default function Header({
  sets = [],
  activeSetId,
  onSelectSet,
  onOpenImport,
  onOpenSettings,
}) {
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
            <span className="badge-jenny">Jenny TTS</span>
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
            className="btn btn-primary"
            onClick={onOpenImport}
            title="Nhập bộ từ mới từ Quizlet hoặc AI"
          >
            <Plus size={18} />
            <span>Thêm học phần</span>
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
