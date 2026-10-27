// NOTE: Comma-separated parsing is naive (split on ","). Values containing commas
// (e.g. definitions with commas) may be split incorrectly. For robust CSV
// parsing, use a CSV-aware parser. This is a known limitation.
/**
 * Helper to clean individual fields from imported text (TSV, CSV, etc.)
 * Strips whitespace, unwraps symmetric enclosing quotes and unescapes double quotes.
 */
export function cleanField(str) {
  if (typeof str !== 'string') return '';
  let val = str.trim();
  if (val.startsWith('"') && val.endsWith('"') && val.length >= 2) {
    val = val.slice(1, -1).replace(/""/g, '"').trim();
  }
  return val;
}

/**
 * Parses raw text from Quizlet export, Google Sheets, Excel, or ChatGPT Markdown tables.
 * Supports:
 * - 2 columns: Term - Definition
 * - 3 columns: Term - Definition - Example
 * - 4/5 columns: No. - Term - Part of Speech - Vietnamese Meaning - Example
 * - Markdown table formats (| No. | Vocabulary | ... |)
 *
 * @param {string} text - Raw text copied from clipboard or export
 * @param {string} termSep - Separator between term and definition ('\t', ',', '-', '|', 'auto')
 * @param {string} cardSep - Separator between cards ('\n', ';')
 * @returns {Array<Object>} List of parsed card objects
 */
export function parseImportText(text, termSep = '\t', cardSep = '\n') {
  if (!text || typeof text !== 'string' || !text.trim()) {
    return [];
  }

  const lines = cardSep === '\n' ? text.split(/\r?\n/) : text.split(cardSep);
  const parsedCards = [];

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i].trim();
    if (!rawLine) continue;

    // Skip markdown table dividers like |---|---|
    if (/^\|?[-:\s|]+\|?$/.test(rawLine)) continue;

    let rawParts = [];
    if (termSep === '|' || (rawLine.includes('|') && !rawLine.includes('\t'))) {
      rawParts = rawLine.split('|');
    } else if (termSep === '\t') {
      rawParts = rawLine.split('\t');
    } else if (termSep === ',') {
      rawParts = rawLine.split(',');
    } else if (termSep === '-') {
      rawParts = rawLine.split(/\s+-\s+/);
    } else {
      // Auto mode: prioritize Markdown pipe (|), then \t, then \s+-\s+, then comma
      if (rawLine.includes('|')) {
        rawParts = rawLine.split('|');
      } else if (rawLine.includes('\t')) {
        rawParts = rawLine.split('\t');
      } else if (/\s+-\s+/.test(rawLine)) {
        rawParts = rawLine.split(/\s+-\s+/);
      } else if (rawLine.includes(',')) {
        rawParts = rawLine.split(',');
      } else {
        rawParts = [rawLine];
      }
    }

    const parts = rawParts.map(cleanField).filter((p) => p.length > 0);

    // Skip table header rows (e.g., No. | Vocabulary | Part of Speech...)
    const isHeaderRow = parts.some((p) =>
      /^(no\.?|stt|vocabulary|từ\s*vựng|part\s*of\s*speech|loại\s*từ|vietnamese\s*meaning|nghĩa|example\s*sentence|ví\s*dụ)$/i.test(p.trim())
    );
    if (isHeaderRow) continue;

    if (parts.length >= 2) {
      let term = '';
      let definition = '';
      let example = '';

      const isFirstColNumber = /^(#|no\.?\s*)?\d+[\.\)]?$/i.test(parts[0]);

      if (isFirstColNumber && parts.length >= 3) {
        term = parts[1];
        if (parts.length >= 5) {
          const pos = parts[2];
          const meaning = parts[3];
          example = parts.slice(4).join(' ');
          const cleanPos = pos.replace(/^\(|\)$/g, '').trim();
          definition = cleanPos ? `(${cleanPos}) ${meaning}` : meaning;
        } else if (parts.length === 4) {
          definition = parts[2];
          example = parts[3];
        } else {
          definition = parts[2];
        }
      } else if (
        parts.length >= 4 &&
        /^(n\.|v\.|adj\.|adv\.|phr\.|noun|verb|adjective|adverb|phrase|\(n\.?\)|\(v\.?\)|\(adj\.?\)|\(adv\.?\))/i.test(parts[1])
      ) {
        term = parts[0];
        const pos = parts[1];
        const meaning = parts[2];
        example = parts.slice(3).join(' ');
        const cleanPos = pos.replace(/^\(|\)$/g, '').trim();
        definition = cleanPos ? `(${cleanPos}) ${meaning}` : meaning;
      } else {
        term = parts[0];
        definition = parts[1];
        example = parts.length >= 3 ? parts.slice(2).join(' ') : '';
      }

      if (term && definition) {
        parsedCards.push({
          id: `c-${Date.now()}-${i}-${Math.random().toString(36).substring(2, 6)}`,
          term,
          definition,
          ipa: '',
          example,
          example_vi: '',
          isStarred: false,
        });
      }
    }
  }

  return parsedCards;
}

/**
 * Trích xuất tiêu đề học phần từ slug trong URL Quizlet.
 * Ví dụ: quizlet.com/12345/oxford-3000-vocabulary-flash-cards -> Oxford 3000 vocabulary
 */
export function parseQuizletSlug(url) {
  if (!url) return '';
  const qidMatch = url.match(/quizlet\.com\/(?:[a-zA-Z]{2}\/)?(\d+)(?:\/([a-zA-Z0-9_%-]+))?/);
  if (!qidMatch || !qidMatch[2]) return '';
  let rawSlug = '';
  try {
    rawSlug = decodeURIComponent(qidMatch[2]);
  } catch {
    rawSlug = qidMatch[2];
  }
  rawSlug = rawSlug.replace(/[-_]?(flash[-_]?cards|flashcards)$/i, '');
  const cleaned = rawSlug.replace(/[-_]+/g, ' ').trim();
  return cleaned ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1) : '';
}


