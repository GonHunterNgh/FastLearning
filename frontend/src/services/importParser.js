// NOTE: Comma-separated parsing is naive (split on ","). Values containing commas
// (e.g. definitions with commas) may be split incorrectly. For robust CSV
// parsing, use a CSV-aware parser. This is a known limitation.

/**
 * Normalizes raw text from Mobile clipboard (iOS Safari, Android Chrome, Gboard/LabanKey),
 * removing non-breaking spaces, zero-width characters, and unifying linebreaks without altering user definitions.
 * ANTI-RULE SC1: CẤM gộp \t\t thành \t vì trong TSV, tab đôi biểu thị ô rỗng hợp lệ.
 */
export function normalizeImportText(text) {
  if (!text || typeof text !== 'string') return '';
  return text
    // 1. Chuyển non-breaking space sang khoảng trắng tiêu chuẩn
    .replace(/\u00A0/g, ' ')
    // 2. Xóa các ký tự ẩn / zero-width / BOM thường bị dính khi copy trên mobile
    .replace(/[\u200B\u200C\u200D\uFEFF]/g, '')
    // 3. Chuẩn hóa xuống dòng (CRLF của Windows / CR của iOS cũ sang LF chuẩn)
    .replace(/\r\n|\r/g, '\n');
}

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
 * Helper to check whether a string looks like a Part of Speech tag.
 * Supports single and combination tags e.g.:
 * - Single: n, v, adj, adv, prep, conj, pron, phr, phrase, phr. v., idiom, det, art, mod, interj
 * - Combinations: n., v. / n, v / prep., adv. / adj., adv. / n/v
 */
export function isPosTag(val) {
  if (!val || typeof val !== 'string') return false;
  const clean = val.replace(/^[\(\[]|[\)\]]$/g, '').trim().toLowerCase();
  if (!clean) return false;
  const tokens = clean.split(/[,/&]+/).map((t) => t.trim().replace(/\.$/, ''));
  if (tokens.length === 0) return false;
  const validPattern = /^(?:n|v|adj|adv|prep|conj|pron|phr|phrase|phr\s*v|phrasal\s*verb|idiom|noun|verb|adjective|adverb|preposition|conjunction|pronoun|determiner|det|article|art|modal|mod|interjection|interj|num|number|ord|cụm\s*từ|danh\s*từ|động\s*từ|tính\s*từ|trạng\s*từ|giới\s*từ|liên\s*từ|đại\s*từ|từ\s*hạn\s*định|mạo\s*từ|thành\s*ngữ)$/i;
  return tokens.every((tok) => validPattern.test(tok));
}

/**
 * Extracts leading Part of Speech tag from a definition string if present.
 * For example:
 * - "(phr.) Dựng lều" -> { pos: 'phr.', definition: 'Dựng lều' }
 * - "[n., v.] Làm việc" -> { pos: 'n., v.', definition: 'Làm việc' }
 * - "v. Chạy bộ" -> { pos: 'v.', definition: 'Chạy bộ' }
 */
export function extractPosFromDefinition(definition) {
  if (!definition || typeof definition !== 'string') return { pos: '', definition: '' };
  const trimmed = definition.trim();
  // 1. Parenthesized or bracketed prefix: "(phr.) Dựng lều" or "[v.] Chạy"
  const bracketMatch = trimmed.match(/^[\(\[]\s*([^()\[\]]+?)\s*[\)\]][\s:.-]*(.*)$/);
  if (bracketMatch && isPosTag(bracketMatch[1])) {
    return {
      pos: bracketMatch[1].replace(/^[\(\[]|[\)\]]$/g, '').trim(),
      definition: bracketMatch[2].trim(),
    };
  }
  // 2. Abbreviated dotted POS followed by uppercase letter or space: "phr. Dựng lều"
  const dotMatch = trimmed.match(/^([a-zA-Z]{1,6}\.)\s+([A-ZÀ-ỹ0-9].*)$/);
  if (dotMatch && isPosTag(dotMatch[1])) {
    return {
      pos: dotMatch[1].trim(),
      definition: dotMatch[2].trim(),
    };
  }
  return { pos: '', definition: trimmed };
}

/**
 * Detects column schema from a header row (e.g. Vocabulary, Meaning, POS, Example).
 */
function detectHeaderSchema(rawHeaders) {
  const schema = { termIdx: -1, defIdx: -1, posIdx: -1, exIdx: -1, exViIdx: -1 };
  let matchCount = 0;
  rawHeaders.forEach((h, idx) => {
    const clean = h.trim().toLowerCase();
    if (/^(vocabulary|từ\s*vựng|term|word|headword)$/i.test(clean)) {
      schema.termIdx = idx;
      matchCount++;
    } else if (/^(vietnamese\s*meaning|nghĩa\s*tiếng\s*việt|nghĩa|definition|meaning)$/i.test(clean)) {
      schema.defIdx = idx;
      matchCount++;
    } else if (/^(part\s*of\s*speech|loại\s*từ|từ\s*loại|pos)$/i.test(clean)) {
      schema.posIdx = idx;
      matchCount++;
    } else if (/^(example\s*sentence|câu\s*ví\s*dụ|example|ví\s*dụ)$/i.test(clean)) {
      schema.exIdx = idx;
      matchCount++;
    } else if (/^(example\s*meaning|dịch\s*ví\s*dụ|bản\s*dịch\s*ví\s*dụ|example\s*vi)$/i.test(clean)) {
      schema.exViIdx = idx;
      matchCount++;
    }
  });
  return matchCount >= 2 && schema.termIdx !== -1 && schema.defIdx !== -1 ? schema : null;
}

/**
 * Parses a single line from imported text.
 * Returns { card, newSchema, skip: boolean, error: string | null }
 */
export function parseImportLine(rawLine, termSep, activeSchema, rowIdx) {
  const line = (rawLine || '').trim();
  if (!line) return { skip: true };

  // Skip markdown table dividers like |---|---|
  if (/^\|?[-:\s|]+\|?$/.test(line)) return { skip: true };

  let rawParts = [];
  let isPipeTable = false;
  if (termSep === '|' || (line.includes('|') && !line.includes('\t'))) {
    isPipeTable = true;
    rawParts = line.split('|');
    if (rawParts.length > 0 && rawParts[0].trim() === '') rawParts.shift();
    if (rawParts.length > 0 && rawParts[rawParts.length - 1].trim() === '') rawParts.pop();
  } else if (termSep === '\t') {
    rawParts = line.split('\t');
  } else if (termSep === ',') {
    rawParts = line.split(',');
  } else if (termSep === '-') {
    rawParts = line.split(/\s+-\s+/);
  } else {
    // Auto mode: prioritize Markdown pipe (|), then \t, then \s+-\s+, then comma
    if (line.includes('|')) {
      isPipeTable = true;
      rawParts = line.split('|');
      if (rawParts.length > 0 && rawParts[0].trim() === '') rawParts.shift();
      if (rawParts.length > 0 && rawParts[rawParts.length - 1].trim() === '') rawParts.pop();
    } else if (line.includes('\t')) {
      rawParts = line.split('\t');
    } else if (/\s+-\s+/.test(line)) {
      rawParts = line.split(/\s+-\s+/);
    } else if (line.includes(',')) {
      rawParts = line.split(',');
    } else {
      rawParts = [line];
    }
  }

  // Preserve inner empty cells for pipe tables and TSV so columns don't shift left
  const isTsv = termSep === '\t' || (termSep === 'auto' && line.includes('\t'));
  let parts;
  if (isPipeTable || isTsv) {
    parts = rawParts.map(cleanField);
    while (parts.length > 0 && parts[parts.length - 1] === '') {
      parts.pop();
    }
  } else {
    parts = rawParts.map(cleanField).filter((p) => p.length > 0);
  }

  // Detect header schema
  const detectedSchema = detectHeaderSchema(parts);
  if (detectedSchema) {
    return { newSchema: detectedSchema, skip: true };
  }

  const isGenericHeader = parts.some((p) =>
    /^(no\.?|stt|vocabulary|từ\s*vựng|part\s*of\s*speech|loại\s*từ|vietnamese\s*meaning|nghĩa|example\s*sentence|ví\s*dụ|example\s*meaning|dịch\s*ví\s*dụ)$/i.test(p.trim())
  );
  if (isGenericHeader) return { skip: true };

  if (parts.length >= 2) {
    let term = '';
    let definition = '';
    let pos = '';
    let example = '';
    let example_vi = '';

    const currentSchema = activeSchema;
    if (currentSchema && parts.length > Math.max(currentSchema.termIdx, currentSchema.defIdx)) {
      term = parts[currentSchema.termIdx] || '';
      definition = parts[currentSchema.defIdx] || '';
      if (currentSchema.posIdx >= 0) pos = (parts[currentSchema.posIdx] || '').replace(/^[\(\[]|[\)\]]$/g, '').trim();
      if (currentSchema.exIdx >= 0) example = parts[currentSchema.exIdx] || '';
      if (currentSchema.exViIdx >= 0) example_vi = parts[currentSchema.exViIdx] || '';
    } else {
      const isFirstColNumber = /^(#|no\.?\s*)?\d+[\.\)]?$/i.test(parts[0]);
      if (isFirstColNumber && parts.length >= 3) {
        term = parts[1];
        if (parts.length >= 5) {
          if (isPosTag(parts[2]) || parts[2] === '') {
            pos = parts[2].replace(/^\(|\)$/g, '').trim();
            definition = parts[3];
            example = parts[4] || '';
            example_vi = parts.length >= 6 ? parts.slice(5).join(' ') : '';
          } else {
            definition = parts[2];
            example = parts[3] || '';
            example_vi = parts.slice(4).join(' ');
          }
        } else if (parts.length === 4) {
          definition = parts[2];
          example = parts[3];
        } else {
          definition = parts[2];
        }
      } else if (parts.length >= 3 && isPosTag(parts[1])) {
        term = parts[0];
        pos = parts[1].replace(/^\(|\)$/g, '').trim();
        definition = parts[2];
        example = parts[3] || '';
        example_vi = parts.length >= 5 ? parts.slice(4).join(' ') : '';
      } else {
        term = parts[0];
        definition = parts[1];
        example = parts[2] || '';
        example_vi = parts.length >= 4 ? parts.slice(3).join(' ') : '';
      }
    }

    if (!pos && definition) {
      const extracted = extractPosFromDefinition(definition);
      if (extracted.pos) {
        pos = extracted.pos;
        definition = extracted.definition;
      }
    }

    if (term && definition) {
      return {
        card: {
          id: `c-${Date.now()}-${rowIdx}-${Math.random().toString(36).substring(2, 6)}`,
          term: term.trim(),
          definition: definition.trim(),
          pos: pos ? pos.replace(/^[\(\[]|[\)\]]$/g, '').trim() : '',
          ipa: '',
          example: example ? example.trim() : '',
          example_vi: example_vi ? example_vi.trim() : '',
          isStarred: false,
        },
      };
    }
  }

  return { skip: false, error: `Dòng ${rowIdx + 1}: Không đủ tối thiểu 2 cột (Từ vựng và Định nghĩa) — "${line.slice(0, 50)}"` };
}

/**
 * Parses raw text from Quizlet export, Google Sheets, Excel, or ChatGPT Markdown tables.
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

  const normalized = normalizeImportText(text);
  const lines = cardSep === '\n' ? normalized.split('\n') : normalized.split(cardSep);
  const parsedCards = [];
  let activeSchema = null;

  for (let i = 0; i < lines.length; i++) {
    const res = parseImportLine(lines[i], termSep, activeSchema, i);
    if (res.newSchema) {
      activeSchema = res.newSchema;
      continue;
    }
    if (res.card) {
      parsedCards.push(res.card);
    }
  }

  return parsedCards;
}

/**
 * Non-blocking Async parser for large text on Mobile (iPhone Safari & Android).
 * Yields event loop every chunkSize lines via macrotask (setTimeout(0)).
 */
export async function parseImportTextAsync(text, termSep = '\t', cardSep = '\n', { chunkSize = 100, signal, onProgress } = {}) {
  if (!text || typeof text !== 'string' || !text.trim()) {
    return { cards: [], errors: [], totalLines: 0 };
  }

  const normalized = normalizeImportText(text);
  const lines = cardSep === '\n' ? normalized.split('\n') : normalized.split(cardSep);
  const cards = [];
  const errors = [];
  let activeSchema = null;

  for (let i = 0; i < lines.length; i++) {
    if (signal?.aborted) return { cards: [], errors: [], totalLines: lines.length, aborted: true };

    // Yield to main thread via macrotask to prevent UI freezing / keyboard input lag
    if (i > 0 && i % chunkSize === 0) {
      await new Promise((r) => setTimeout(r, 0));
      if (signal?.aborted) return { cards: [], errors: [], totalLines: lines.length, aborted: true };
      if (typeof onProgress === 'function') {
        onProgress(Math.min(100, Math.round((i / lines.length) * 100)));
      }
    }

    const res = parseImportLine(lines[i], termSep, activeSchema, i);
    if (res.newSchema) {
      activeSchema = res.newSchema;
      continue;
    }
    if (res.card) {
      cards.push(res.card);
    } else if (res.error) {
      errors.push(res.error);
    }
  }

  return { cards, errors, totalLines: lines.length, aborted: false };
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


