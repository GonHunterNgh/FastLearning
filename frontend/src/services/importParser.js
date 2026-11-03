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
 * Parses raw text from Quizlet export, Google Sheets, Excel, or ChatGPT Markdown tables.
 * Supports:
 * - 2 columns: Term - Definition
 * - 3 columns: Term - Definition - Example
 * - 4 columns: No. - Term - Vietnamese Meaning - Example (Standard ChatGPT format)
 * - 5/6 columns: No. - Term - Part of Speech - Vietnamese Meaning - Example - [Example_VI]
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
  let activeSchema = null;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i].trim();
    if (!rawLine) continue;

    // Skip markdown table dividers like |---|---|
    if (/^\|?[-:\s|]+\|?$/.test(rawLine)) continue;

    let rawParts = [];
    let isPipeTable = false;
    if (termSep === '|' || (rawLine.includes('|') && !rawLine.includes('\t'))) {
      isPipeTable = true;
      rawParts = rawLine.split('|');
      // Trim bounding outer cells from markdown pipes e.g. "| col1 | col2 |" -> ["", "col1", "col2", ""]
      if (rawParts.length > 0 && rawParts[0].trim() === '') rawParts.shift();
      if (rawParts.length > 0 && rawParts[rawParts.length - 1].trim() === '') rawParts.pop();
    } else if (termSep === '\t') {
      rawParts = rawLine.split('\t');
    } else if (termSep === ',') {
      rawParts = rawLine.split(',');
    } else if (termSep === '-') {
      rawParts = rawLine.split(/\s+-\s+/);
    } else {
      // Auto mode: prioritize Markdown pipe (|), then \t, then \s+-\s+, then comma
      if (rawLine.includes('|')) {
        isPipeTable = true;
        rawParts = rawLine.split('|');
        if (rawParts.length > 0 && rawParts[0].trim() === '') rawParts.shift();
        if (rawParts.length > 0 && rawParts[rawParts.length - 1].trim() === '') rawParts.pop();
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

    // With pipe tables, preserve inner empty cells so columns don't shift left
    const parts = isPipeTable
      ? rawParts.map(cleanField)
      : rawParts.map(cleanField).filter((p) => p.length > 0);

    // Skip table header rows and extract schema mapping if present
    const detectedSchema = detectHeaderSchema(parts);
    if (detectedSchema) {
      activeSchema = detectedSchema;
      continue;
    }

    const isGenericHeader = parts.some((p) =>
      /^(no\.?|stt|vocabulary|từ\s*vựng|part\s*of\s*speech|loại\s*từ|vietnamese\s*meaning|nghĩa|example\s*sentence|ví\s*dụ|example\s*meaning|dịch\s*ví\s*dụ)$/i.test(p.trim())
    );
    if (isGenericHeader) continue;

    if (parts.length >= 2) {
      let term = '';
      let definition = '';
      let pos = '';
      let example = '';
      let example_vi = '';

      // Use active schema if available and valid for this row
      if (activeSchema && parts.length > Math.max(activeSchema.termIdx, activeSchema.defIdx)) {
        term = parts[activeSchema.termIdx] || '';
        definition = parts[activeSchema.defIdx] || '';
        if (activeSchema.posIdx >= 0) pos = (parts[activeSchema.posIdx] || '').replace(/^[\(\[]|[\)\]]$/g, '').trim();
        if (activeSchema.exIdx >= 0) example = parts[activeSchema.exIdx] || '';
        if (activeSchema.exViIdx >= 0) example_vi = parts[activeSchema.exViIdx] || '';
      } else {
        // Fallback heuristics based on column structure
        const isFirstColNumber = /^(#|no\.?\s*)?\d+[\.\)]?$/i.test(parts[0]);

        if (isFirstColNumber && parts.length >= 3) {
          term = parts[1];
          if (parts.length >= 5) {
            // Check if parts[2] is a Part of Speech tag (or empty cell in 5-col table)
            if (isPosTag(parts[2]) || parts[2] === '') {
              pos = parts[2].replace(/^\(|\)$/g, '').trim();
              definition = parts[3];
              example = parts[4] || '';
              example_vi = parts.length >= 6 ? parts.slice(5).join(' ') : '';
            } else {
              // parts[2] is meaning (e.g. 4-column + example_vi)
              definition = parts[2];
              example = parts[3] || '';
              example_vi = parts.slice(4).join(' ');
            }
          } else if (parts.length === 4) {
            // Standard ChatGPT 4-column format: No. | Vocabulary | Vietnamese Meaning | Example Sentence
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

      // If definition has a leading POS tag (e.g. "(phr.) Dựng lều") and pos wasn't set, extract it!
      if (!pos && definition) {
        const extracted = extractPosFromDefinition(definition);
        if (extracted.pos) {
          pos = extracted.pos;
          definition = extracted.definition;
        }
      }

      if (term && definition) {
        parsedCards.push({
          id: `c-${Date.now()}-${i}-${Math.random().toString(36).substring(2, 6)}`,
          term: term.trim(),
          definition: definition.trim(),
          pos: pos ? pos.replace(/^[\(\[]|[\)\]]$/g, '').trim() : '',
          ipa: '',
          example: example ? example.trim() : '',
          example_vi: example_vi ? example_vi.trim() : '',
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


