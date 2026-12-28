import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Flag,
  Volume2,
  BookOpen,
  Bug,
  MessageSquare,
  Plus,
  Search,
  X,
  CheckCircle2,
  Clock,
  AlertCircle,
  Loader2,
  RefreshCw,
  Send,
} from 'lucide-react';
import { fetchCommunityFeedbacks, submitFeedback } from '../services/api';
import { toast } from '../services/toast';

const FEEDBACK_TYPES = [
  { id: 'pronunciation', label: 'Lỗi phát âm', shortLabel: 'Phát âm', icon: Volume2, color: '#0284c7' },
  { id: 'definition', label: 'Sai nghĩa / chính tả', shortLabel: 'Nghĩa / Chính tả', icon: BookOpen, color: '#d97706' },
  { id: 'system_error', label: 'Lỗi web / hiển thị', shortLabel: 'Lỗi web', icon: Bug, color: '#dc2626' },
  { id: 'general', label: 'Góp ý khác', shortLabel: 'Góp ý', icon: MessageSquare, color: '#7c3aed' },
];

const FEEDBACK_TYPE_MAP = Object.fromEntries(FEEDBACK_TYPES.map((t) => [t.id, t]));
const PAGE_SIZE = 20;

function formatRelativeTime(isoStr) {
  if (!isoStr) return '';
  // Treat naive ISO timestamps from SQLite/FastAPI as UTC to avoid +7h local-time skew
  const normalized = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(isoStr) ? isoStr : `${isoStr}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (diffSec < 60) return 'Vừa xong';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} phút trước`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} giờ trước`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 7) return `${diffDay} ngày trước`;
  return date.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function getInitials(name) {
  const clean = String(name || '').trim();
  if (!clean) return '?';
  const parts = clean.split(/\s+/);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

export default function FeedbackPage({ currentUser = null }) {
  // List state
  const [items, setItems] = useState([]);
  const [counts, setCounts] = useState({ all: 0, open: 0, resolved: 0 });
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState('');

  // Filter state
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'open' | 'resolved'
  const [typeFilter, setTypeFilter] = useState('all'); // 'all' | FEEDBACK_TYPES[].id
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [refreshSeq, setRefreshSeq] = useState(0);

  // Composer state
  const [isComposerOpen, setIsComposerOpen] = useState(false);
  const [feedbackType, setFeedbackType] = useState('system_error');
  const [cardTerm, setCardTerm] = useState('');
  const [setTitle, setSetTitle] = useState('');
  const [message, setMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');

  const reqSeqRef = useRef(0);

  // Debounce search query
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 260);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const loadFeed = useCallback(async ({ offset = 0, append = false, signal } = {}) => {
    const seq = ++reqSeqRef.current;
    if (append) {
      setIsLoadingMore(true);
    } else {
      setIsLoading(true);
      setLoadError('');
    }
    try {
      const data = await fetchCommunityFeedbacks({
        status: statusFilter === 'all' ? '' : statusFilter,
        feedbackType: typeFilter === 'all' ? '' : typeFilter,
        q: debouncedQuery,
        limit: PAGE_SIZE,
        offset,
        signal,
      });
      if (seq !== reqSeqRef.current || signal?.aborted) return;
      const nextList = Array.isArray(data?.feedbacks) ? data.feedbacks : [];
      setItems((prev) => {
        if (!append) return nextList;
        const seen = new Set(prev.map((entry) => entry.id));
        const uniqueNext = nextList.filter((entry) => !seen.has(entry.id));
        return [...prev, ...uniqueNext];
      });
      setTotal(Number(data?.total || 0));
      setHasMore(Boolean(data?.has_more));
      if (data?.counts) {
        setCounts({
          all: Number(data.counts.all || 0),
          open: Number(data.counts.open || 0),
          resolved: Number(data.counts.resolved || 0),
        });
      }
    } catch (err) {
      if (err?.name === 'AbortError' || signal?.aborted) return;
      if (seq !== reqSeqRef.current) return;
      setLoadError(err?.message || 'Không tải được danh sách lỗi & góp ý.');
    } finally {
      if (seq === reqSeqRef.current && !signal?.aborted) {
        setIsLoading(false);
        setIsLoadingMore(false);
      }
    }
  }, [statusFilter, typeFilter, debouncedQuery]);

  useEffect(() => {
    const controller = new AbortController();
    loadFeed({ offset: 0, append: false, signal: controller.signal });
    return () => controller.abort();
  }, [loadFeed, refreshSeq]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const trimmedMsg = message.trim();
    if (!trimmedMsg) {
      setSubmitError('Vui lòng nhập nội dung mô tả lỗi hoặc góp ý của bạn.');
      return;
    }

    setIsSubmitting(true);
    setSubmitError('');

    try {
      await submitFeedback({
        feedback_type: feedbackType,
        card_term: cardTerm.trim() || null,
        set_title: setTitle.trim() || null,
        message: trimmedMsg,
        is_public: true,
        context_info: {
          url: typeof window !== 'undefined' ? window.location.href : '',
          platform: typeof navigator !== 'undefined' ? navigator.platform : '',
          source: 'feedback_page',
        },
      });

      toast('Đã gửi báo lỗi / góp ý thành công!', { type: 'success' });
      setMessage('');
      setCardTerm('');
      setSetTitle('');
      setIsComposerOpen(false);

      // Reset filters that would hide the newly created item and trigger fresh effect load
      setStatusFilter((prev) => (prev === 'resolved' ? 'all' : prev));
      setTypeFilter((prev) => (prev !== 'all' && prev !== feedbackType ? 'all' : prev));
      setSearchInput('');
      setDebouncedQuery('');
      setRefreshSeq((s) => s + 1);
    } catch (err) {
      setSubmitError(err?.message || 'Không gửi được phản hồi. Vui lòng thử lại sau.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleLoadMore = () => {
    if (isLoadingMore || !hasMore) return;
    loadFeed({ offset: items.length, append: true });
  };

  return (
    <section className="feedback-page" aria-label="Lỗi và góp ý cộng đồng">
      {/* Hero Header */}
      <header className="feedback-page-hero">
        <div className="feedback-page-hero-copy">
          <div className="feedback-page-title-row">
            <span className="feedback-page-icon-badge" aria-hidden="true">
              <Flag size={18} />
            </span>
            <h1 className="feedback-page-title">Lỗi &amp; Góp ý cộng đồng</h1>
          </div>
          <p className="feedback-page-sub">
            Báo lỗi phát âm, nghĩa từ, giao diện hoặc theo dõi các phản hồi cộng đồng đang được xử lý.
          </p>
        </div>

        <div className="feedback-page-hero-actions">
          <button
            type="button"
            className={`btn ${isComposerOpen ? 'btn-secondary' : 'btn-primary'} feedback-page-create-btn`}
            onClick={() => {
              setIsComposerOpen((v) => !v);
              setSubmitError('');
            }}
            aria-expanded={isComposerOpen}
          >
            {isComposerOpen ? <X size={16} /> : <Plus size={16} />}
            <span>{isComposerOpen ? 'Đóng biểu mẫu' : 'Tạo báo lỗi / Góp ý'}</span>
          </button>
        </div>
      </header>

      {/* Summary Stats / Status Filter Tabs */}
      <div className="feedback-page-stats" role="tablist" aria-label="Lọc theo trạng thái">
        <button
          type="button"
          role="tab"
          aria-selected={statusFilter === 'all'}
          className={`feedback-stat-card ${statusFilter === 'all' ? 'active' : ''}`}
          onClick={() => setStatusFilter('all')}
        >
          <span className="feedback-stat-label">Tất cả phản hồi</span>
          <strong className="feedback-stat-value">{counts.all}</strong>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={statusFilter === 'open'}
          className={`feedback-stat-card is-open ${statusFilter === 'open' ? 'active' : ''}`}
          onClick={() => setStatusFilter('open')}
        >
          <span className="feedback-stat-label">
            <Clock size={13} aria-hidden="true" /> Đang xử lý
          </span>
          <strong className="feedback-stat-value">{counts.open}</strong>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={statusFilter === 'resolved'}
          className={`feedback-stat-card is-resolved ${statusFilter === 'resolved' ? 'active' : ''}`}
          onClick={() => setStatusFilter('resolved')}
        >
          <span className="feedback-stat-label">
            <CheckCircle2 size={13} aria-hidden="true" /> Đã khắc phục
          </span>
          <strong className="feedback-stat-value">{counts.resolved}</strong>
        </button>
      </div>

      {/* Inline Create Form */}
      {isComposerOpen && (
        <form className="feedback-page-composer" onSubmit={handleSubmit}>
          <div className="feedback-composer-head">
            <h2 className="feedback-composer-title">Gửi báo lỗi hoặc góp ý mới</h2>
            <span className="feedback-composer-author">
              Đăng công khai với tên: <strong>{currentUser ? (currentUser.full_name || currentUser.username) : 'Thành viên ẩn danh'}</strong>
            </span>
          </div>

          <div className="feedback-composer-field">
            <label className="form-label">Danh mục vấn đề</label>
            <div className="feedback-pills-grid feedback-page-type-grid">
              {FEEDBACK_TYPES.map((t) => {
                const IconComponent = t.icon;
                const isSelected = feedbackType === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    className={`feedback-pill-btn ${isSelected ? 'active' : ''}`}
                    onClick={() => setFeedbackType(t.id)}
                  >
                    <IconComponent size={14} color={isSelected ? '#ffffff' : t.color} />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="feedback-composer-context-row">
            <div className="feedback-composer-field">
              <label htmlFor="fb-card-term" className="form-label">
                Từ vựng liên quan <span className="feedback-optional">(không bắt buộc)</span>
              </label>
              <input
                id="fb-card-term"
                type="text"
                className="form-input"
                maxLength={255}
                placeholder="Ví dụ: ephemeral, resilience..."
                value={cardTerm}
                onChange={(e) => setCardTerm(e.target.value)}
                disabled={isSubmitting}
              />
            </div>

            <div className="feedback-composer-field">
              <label htmlFor="fb-set-title" className="form-label">
                Học phần / Trang <span className="feedback-optional">(không bắt buộc)</span>
              </label>
              <input
                id="fb-set-title"
                type="text"
                className="form-input"
                maxLength={255}
                placeholder="Ví dụ: Oxford 3000, Chế độ Chính tả..."
                value={setTitle}
                onChange={(e) => setSetTitle(e.target.value)}
                disabled={isSubmitting}
              />
            </div>
          </div>

          <div className="feedback-composer-field">
            <div className="feedback-label-row">
              <label htmlFor="fb-message" className="form-label">Mô tả chi tiết (*)</label>
              <span className="feedback-char-count">{message.length}/2000</span>
            </div>
            <textarea
              id="fb-message"
              className="form-textarea"
              rows={4}
              maxLength={2000}
              placeholder={
                feedbackType === 'pronunciation'
                  ? 'Ví dụ: Phát âm bị nuốt âm đuôi, sai trọng âm ở từ...'
                  : feedbackType === 'definition'
                    ? 'Ví dụ: Nghĩa tiếng Việt chưa sát, cần bổ sung ví dụ...'
                    : 'Mô tả cụ thể lỗi bạn gặp (trên điện thoại/máy tính, bước thao tác) hoặc tính năng bạn muốn góp ý...'
              }
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              disabled={isSubmitting}
            />
          </div>

          {submitError && (
            <div className="feedback-alert alert-error" role="alert">
              <AlertCircle size={16} style={{ flexShrink: 0 }} />
              <span>{submitError}</span>
            </div>
          )}

          <div className="feedback-composer-footer">
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setIsComposerOpen(false)}
              disabled={isSubmitting}
            >
              Hủy
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={isSubmitting || !message.trim()}
            >
              {isSubmitting ? (
                <>
                  <Loader2 size={15} className="spin-animate" />
                  <span>Đang gửi...</span>
                </>
              ) : (
                <>
                  <Send size={15} />
                  <span>Gửi báo lỗi / góp ý</span>
                </>
              )}
            </button>
          </div>
        </form>
      )}

      {/* Filter & Search Toolbar */}
      <div className="feedback-page-toolbar">
        <div className="feedback-type-filters" role="group" aria-label="Lọc theo danh mục">
          <button
            type="button"
            className={`feedback-filter-chip ${typeFilter === 'all' ? 'active' : ''}`}
            onClick={() => setTypeFilter('all')}
          >
            Tất cả danh mục
          </button>
          {FEEDBACK_TYPES.map((t) => {
            const IconComponent = t.icon;
            const active = typeFilter === t.id;
            return (
              <button
                key={t.id}
                type="button"
                className={`feedback-filter-chip ${active ? 'active' : ''}`}
                onClick={() => setTypeFilter(t.id)}
              >
                <IconComponent size={13} color={active ? 'currentColor' : t.color} aria-hidden="true" />
                <span>{t.shortLabel}</span>
              </button>
            );
          })}
        </div>

        <div className="feedback-toolbar-right">
          <div className="feedback-search-box">
            <Search size={15} className="feedback-search-icon" aria-hidden="true" />
            <input
              type="text"
              className="feedback-search-input"
              placeholder="Tìm nội dung, từ vựng..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              aria-label="Tìm kiếm lỗi và góp ý"
            />
            {searchInput && (
              <button
                type="button"
                className="btn btn-icon btn-ghost feedback-search-clear"
                onClick={() => setSearchInput('')}
                aria-label="Xóa tìm kiếm"
              >
                <X size={14} />
              </button>
            )}
          </div>

          <button
            type="button"
            className="btn btn-ghost btn-icon feedback-refresh-btn"
            onClick={() => loadFeed({ offset: 0, append: false })}
            disabled={isLoading}
            title="Làm mới danh sách"
            aria-label="Làm mới danh sách"
          >
            <RefreshCw size={15} className={isLoading ? 'spin-animate' : ''} />
          </button>
        </div>
      </div>

      {/* Results Header */}
      <div className="feedback-feed-meta">
        <span>
          {isLoading
            ? 'Đang tải danh sách phản hồi...'
            : `Hiển thị ${items.length} / ${total} phản hồi`}
        </span>
      </div>

      {/* Community Feedback List */}
      {isLoading ? (
        <div className="feedback-state-box">
          <Loader2 size={22} className="spin-animate" />
          <span>Đang tải phản hồi từ cộng đồng...</span>
        </div>
      ) : loadError ? (
        <div className="feedback-state-box is-error" role="alert">
          <AlertCircle size={20} />
          <span>{loadError}</span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => loadFeed({ offset: 0, append: false })}
          >
            Thử lại
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="feedback-state-box is-empty">
          <MessageSquare size={26} />
          <strong>Chưa có phản hồi nào khớp bộ lọc</strong>
          <p>
            {debouncedQuery || typeFilter !== 'all' || statusFilter !== 'all'
              ? 'Thử xóa bộ lọc hoặc từ khóa tìm kiếm để xem toàn bộ góp ý của cộng đồng.'
              : 'Hãy là người đầu tiên gửi báo lỗi hoặc góp ý để giúp QuizFast tốt hơn!'}
          </p>
          {!isComposerOpen && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setIsComposerOpen(true)}
            >
              <Plus size={15} />
              <span>Tạo báo lỗi / Góp ý đầu tiên</span>
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="feedback-feed-list">
            {items.map((item) => {
              const typeMeta = FEEDBACK_TYPE_MAP[item.feedback_type] || FEEDBACK_TYPE_MAP.general;
              const TypeIcon = typeMeta.icon;
              const isResolved = item.status === 'resolved';
              return (
                <article
                  key={item.id}
                  className={`feedback-item-card ${isResolved ? 'is-resolved' : ''}`}
                >
                  <div className="feedback-item-header">
                    <div className="feedback-item-author-wrap">
                      <span className="feedback-item-avatar" aria-hidden="true">
                        {getInitials(item.author_name)}
                      </span>
                      <div className="feedback-item-author-meta">
                        <div className="feedback-item-author-row">
                          <strong className="feedback-item-author">{item.author_name}</strong>
                          {item.is_mine && (
                            <span className="feedback-mine-badge">Của bạn</span>
                          )}
                        </div>
                        <time className="feedback-item-time" dateTime={item.created_at || undefined}>
                          {formatRelativeTime(item.created_at)}
                        </time>
                      </div>
                    </div>

                    <div className="feedback-item-badges">
                      <span className={`feedback-type-pill type-${item.feedback_type || 'general'}`}>
                        <TypeIcon size={12} aria-hidden="true" />
                        <span>{typeMeta.shortLabel}</span>
                      </span>
                      <span className={`feedback-status-pill ${isResolved ? 'is-resolved' : 'is-open'}`}>
                        {isResolved ? (
                          <>
                            <CheckCircle2 size={12} aria-hidden="true" />
                            <span>Đã khắc phục</span>
                          </>
                        ) : (
                          <>
                            <Clock size={12} aria-hidden="true" />
                            <span>Đang xử lý</span>
                          </>
                        )}
                      </span>
                    </div>
                  </div>

                  {(item.card_term || item.set_title) && (
                    <div className="feedback-item-context">
                      {item.card_term && (
                        <span className="feedback-context-chip">
                          Từ: <strong>{item.card_term}</strong>
                        </span>
                      )}
                      {item.set_title && (
                        <span className="feedback-context-chip">
                          Học phần: <strong>{item.set_title}</strong>
                        </span>
                      )}
                    </div>
                  )}

                  <p className="feedback-item-message">{item.message}</p>
                </article>
              );
            })}
          </div>

          {hasMore && (
            <div className="feedback-load-more-wrap">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleLoadMore}
                disabled={isLoadingMore}
              >
                {isLoadingMore ? (
                  <>
                    <Loader2 size={15} className="spin-animate" />
                    <span>Đang tải thêm...</span>
                  </>
                ) : (
                  <span>Xem thêm phản hồi ({Math.max(0, total - items.length)} còn lại)</span>
                )}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
