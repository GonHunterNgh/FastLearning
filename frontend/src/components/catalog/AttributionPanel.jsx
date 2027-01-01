import React, { useEffect, useState } from 'react';
import { fetchLibraryAttribution } from '../../services/libraryStore';

const FALLBACK_SOURCES = [
  {
    name: 'NGSL 1.2 / NAWL / TSL (New General Service List Project)',
    authors: 'Charles Browne, Brent Culligan & Joseph Phillips',
    license: 'CC BY-SA 4.0',
    url: 'https://www.newgeneralservicelist.com/',
    usage: 'Xương sống danh sách từ cốt lõi (Essential 1000/3000, Academic NAWL, TOEIC TSL) và thứ hạng tần suất.',
  },
  {
    name: 'Word Atlas',
    authors: 'Word Atlas Contributors',
    license: 'CC BY 4.0',
    url: 'https://github.com/designfuchen/word-atlas',
    usage: 'Khung tham chiếu chủ đề IELTS, CEFR và hồ ứng viên đã qua kiểm duyệt.',
  },
  {
    name: 'Open English WordNet / Princeton WordNet',
    authors: 'Global WordNet Association & Princeton University',
    license: 'CC BY 4.0',
    url: 'https://en-word.net/',
    usage: 'Mỏ neo ngữ nghĩa tiếng Anh tham khảo.',
  },
  {
    name: 'ECDICT & ipa-dict',
    authors: 'skywind3000 & open-dict-data contributors',
    license: 'MIT',
    url: 'https://github.com/open-dict-data/ipa-dict',
    usage: 'Phiên âm quốc tế IPA (Anh-Anh RP & Anh-Mỹ) và đối chiếu loại từ.',
  },
  {
    name: 'Wikimedia Commons & English Wiktionary Audio',
    authors: 'Wikimedia Commons & Wiktionary Contributors (incl. Peter Isotalo, Lingua Libre)',
    license: 'CC BY-SA 3.0 / 4.0, CC0 & Public domain (tùy tệp)',
    url: 'https://commons.wikimedia.org/',
    usage: 'Bản ghi âm giọng người bản xứ cho 44 âm vị IPA (xem tác giả và giấy phép từng tệp IPA tại /audio/ipa/ATTRIBUTION.md) và bản ghi âm từ đơn tiếng Anh tải trực tiếp từ Wikimedia Commons / English Wiktionary theo giấy phép gốc của từng tệp trên commons.wikimedia.org.',
  },
];

export default function AttributionPanel({ onBackToCatalog }) {
  const [data, setData] = useState(null);

  useEffect(() => {
    let active = true;
    fetchLibraryAttribution()
      .then((res) => { if (active && res) setData(res); })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  const sources = Array.isArray(data?.sources) && data.sources.length > 0 ? data.sources : FALLBACK_SOURCES;
  const notice = data?.shareAlikeNotice || (
    'Các danh sách từ gốc thuộc họ NGSL / NAWL / TSL được sử dụng theo giấy phép CC BY-SA 4.0. ' +
    'Phần nghĩa tiếng Việt và câu ví dụ song ngữ được biên soạn độc lập bởi QuizFast.'
  );

  return (
    <section className="catalog-attribution-panel" aria-label="Nguồn dữ liệu và giấy phép">
      <div className="catalog-attr-header">
        <div>
          <h2 className="catalog-section-title">Nguồn Dữ Liệu &amp; Ghi Công Giấy Phép</h2>
          <p className="catalog-section-sub">
            Thư viện từ vựng có sẵn của QuizFast chỉ sử dụng các bộ từ mở hợp pháp, tách bạch hoàn toàn dữ liệu nguồn mở và phần biên soạn tiếng Việt độc lập.
          </p>
        </div>
        {onBackToCatalog && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={onBackToCatalog}>
            ← Quay lại Kho từ vựng
          </button>
        )}
      </div>

      <div className="catalog-attr-grid">
        {sources.map((src, idx) => (
          <article key={src.name || idx} className="catalog-attr-card">
            <div className="catalog-attr-card-top">
              <h3 className="catalog-attr-name">{src.name}</h3>
              <span className="catalog-license-badge">{src.license}</span>
            </div>
            {src.authors && <div className="catalog-attr-authors">Tác giả: {src.authors}</div>}
            <p className="catalog-attr-usage">{src.usage}</p>
            {src.url && (
              <a href={src.url} target="_blank" rel="noopener noreferrer" className="catalog-attr-link">
                {src.url}
              </a>
            )}
          </article>
        ))}
      </div>

      <div className="catalog-sharealike-box">
        <strong>Lưu ý tuân thủ CC BY-SA 4.0 (ShareAlike):</strong> {notice}
      </div>
    </section>
  );
}
