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
 * Parses raw text from Quizlet export, Google Sheets or Excel.
 * Supports 2 columns (Term - Definition) and 3 columns (Term - Definition - Example).
 *
 * @param {string} text - Raw text copied from clipboard or export
 * @param {string} termSep - Separator between term and definition ('\t', ',', '-', 'auto')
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

    let rawParts = [];
    if (termSep === '\t') {
      rawParts = rawLine.split('\t');
    } else if (termSep === ',') {
      rawParts = rawLine.split(',');
    } else if (termSep === '-') {
      rawParts = rawLine.split(/\s+-\s+/);
    } else {
      // Auto mode: prioritize \t, then \s+-\s+, then comma
      if (rawLine.includes('\t')) {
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

    if (parts.length >= 2) {
      const term = parts[0];
      const definition = parts[1];
      const example = parts.length >= 3 ? parts.slice(2).join(' ') : '';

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
