/**
 * Procedural IELTS / TOEIC Numbers Listening Drill Engine (0 KB static data!)
 * Covers 5 real-world listening categories:
 *  - prices (Giá tiền)
 *  - dates (Ngày & Năm)
 *  - phones (Số ĐT & Mã, including British "oh", "double", "triple")
 *  - percent (Phần trăm & Thập phân)
 *  - time_ordinal (Giờ & Số thứ tự)
 */

export const NUMBERS_DRILL_CATEGORIES = [
  { id: 'all', labelVi: 'Tất cả' },
  { id: 'prices', labelVi: 'Giá tiền' },
  { id: 'dates', labelVi: 'Ngày & Năm' },
  { id: 'phones', labelVi: 'Số ĐT & Mã' },
  { id: 'percent', labelVi: 'Phần trăm & Thập phân' },
  { id: 'time_ordinal', labelVi: 'Giờ & Số thứ tự' },
];

const ONES = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen',
  'seventeen', 'eighteen', 'nineteen',
];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

const MONTHS = [
  { name: 'January', short: 'jan', num: 1 },
  { name: 'February', short: 'feb', num: 2 },
  { name: 'March', short: 'mar', num: 3 },
  { name: 'April', short: 'apr', num: 4 },
  { name: 'May', short: 'may', num: 5 },
  { name: 'June', short: 'jun', num: 6 },
  { name: 'July', short: 'jul', num: 7 },
  { name: 'August', short: 'aug', num: 8 },
  { name: 'September', short: 'sep', num: 9 },
  { name: 'October', short: 'oct', num: 10 },
  { name: 'November', short: 'nov', num: 11 },
  { name: 'December', short: 'dec', num: 12 },
];

const ORDINAL_ONES = {
  1: 'first', 2: 'second', 3: 'third', 4: 'fourth', 5: 'fifth', 6: 'sixth',
  7: 'seventh', 8: 'eighth', 9: 'ninth', 10: 'tenth', 11: 'eleventh',
  12: 'twelfth', 13: 'thirteenth', 14: 'fourteenth', 15: 'fifteenth',
  16: 'sixteenth', 17: 'seventeenth', 18: 'eighteenth', 19: 'nineteenth',
};
const ORDINAL_TENS = {
  20: 'twentieth', 30: 'thirtieth', 40: 'fortieth', 50: 'fiftieth',
  60: 'sixtieth', 70: 'seventieth', 80: 'eightieth', 90: 'ninetieth',
};

const CODE_LETTERS = ['A', 'B', 'C', 'D', 'E', 'G', 'H', 'K', 'L', 'M', 'N', 'P', 'R', 'S', 'T', 'W'];

function randInt(rng, min, max) {
  return min + Math.floor(rng() * (max - min + 1));
}

function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

export function numberToWords(n) {
  const num = Math.floor(Math.abs(n));
  if (num < 20) return ONES[num];
  if (num < 100) {
    const t = Math.floor(num / 10);
    const r = num % 10;
    return r === 0 ? TENS[t] : `${TENS[t]}-${ONES[r]}`;
  }
  if (num < 1000) {
    const h = Math.floor(num / 100);
    const r = num % 100;
    return r === 0 ? `${ONES[h]} hundred` : `${ONES[h]} hundred and ${numberToWords(r)}`;
  }
  return String(num);
}

export function ordinalSuffix(n) {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1: return `${n}st`;
    case 2: return `${n}nd`;
    case 3: return `${n}rd`;
    default: return `${n}th`;
  }
}

export function ordinalToWords(n) {
  if (ORDINAL_ONES[n]) return ORDINAL_ONES[n];
  if (ORDINAL_TENS[n]) return ORDINAL_TENS[n];
  const t = Math.floor(n / 10) * 10;
  const r = n % 10;
  if (t >= 20 && r > 0 && ORDINAL_ONES[r]) {
    return `${TENS[Math.floor(n / 10)]}-${ORDINAL_ONES[r]}`;
  }
  return ordinalSuffix(n);
}

function speakDigitRunBritish(digits, rng) {
  const words = [];
  let i = 0;
  while (i < digits.length) {
    const d = digits[i];
    const spoken = d === '0' ? 'oh' : ONES[Number(d)];
    if (i + 2 < digits.length && digits[i + 1] === d && digits[i + 2] === d) {
      words.push(`triple ${spoken}`);
      i += 3;
    } else if (i + 1 < digits.length && digits[i + 1] === d) {
      words.push(`double ${spoken}`);
      i += 2;
    } else {
      words.push(d === '0' && rng() > 0.75 ? 'zero' : spoken);
      i += 1;
    }
  }
  return words.join(' ');
}

function buildPriceItem(id, rng) {
  const currency = pick(rng, [
    { symbol: '$', major: 'dollars', minor: 'cents', code: 'usd' },
    { symbol: '£', major: 'pounds', minor: 'pence', code: 'gbp' },
    { symbol: '€', major: 'euros', minor: 'cents', code: 'eur' },
  ]);
  const whole = randInt(rng, 5, 249);
  const cents = pick(rng, [0, 15, 25, 40, 50, 75, 80, 90, 95, 99]);
  const padded = String(cents).padStart(2, '0');
  const amountStr = cents === 0 ? `${whole}` : `${whole}.${padded}`;
  const canonicalDisplay = cents === 0
    ? `${currency.symbol}${whole}.00`
    : `${currency.symbol}${amountStr}`;

  const spokenText = cents === 0
    ? `${numberToWords(whole)} ${currency.major}`
    : `${numberToWords(whole)} ${currency.major} and ${numberToWords(cents)} ${currency.minor}`;

  const accepted = [
    `${currency.symbol}${whole}.${padded}`,
    `${whole}.${padded}`,
  ];
  if (cents === 0) {
    accepted.push(`${currency.symbol}${whole}`, `${whole}`);
  } else if (cents % 10 === 0) {
    accepted.push(`${currency.symbol}${whole}.${cents / 10}`, `${whole}.${cents / 10}`);
  }

  return {
    id,
    category: 'prices',
    categoryLabelVi: 'Giá tiền',
    spokenText,
    canonicalDisplay,
    acceptedAnswers: [...new Set(accepted)],
    hintVi: 'Nhập số tiền, ví dụ: $14.50 hoặc 14.50',
  };
}

function buildDateOrYearItem(id, rng) {
  const isYear = rng() < 0.45;
  if (isYear) {
    const century = pick(rng, [18, 19, 20]);
    let year;
    let spokenText;
    if (century === 20) {
      year = randInt(rng, 2001, 2029);
      if (year < 2010) {
        spokenText = `two thousand and ${ONES[year - 2000]}`;
      } else {
        spokenText = `twenty ${numberToWords(year - 2000)}`;
      }
    } else {
      const tail = randInt(rng, 10, 99);
      year = century * 100 + tail;
      spokenText = `${numberToWords(century)} ${numberToWords(tail)}`;
    }
    return {
      id,
      category: 'dates',
      categoryLabelVi: 'Ngày & Năm',
      spokenText,
      canonicalDisplay: String(year),
      acceptedAnswers: [String(year)],
      hintVi: 'Nghe kỹ năm có 4 chữ số (ví dụ: 1998)',
    };
  }

  const month = pick(rng, MONTHS);
  const maxDay = month.num === 2 ? 28 : [4, 6, 9, 11].includes(month.num) ? 30 : 31;
  const day = randInt(rng, 1, maxDay);
  const dd = String(day).padStart(2, '0');
  const mm = String(month.num).padStart(2, '0');
  const ordDay = ordinalSuffix(day);
  const spokenText = rng() < 0.55
    ? `the ${ordinalToWords(day)} of ${month.name}`
    : `${month.name} the ${ordinalToWords(day)}`;

  return {
    id,
    category: 'dates',
    categoryLabelVi: 'Ngày & Năm',
    spokenText,
    canonicalDisplay: `${dd}/${mm}`,
    acceptedAnswers: [
      ...new Set([
        `${dd}/${mm}`,
        `${day}/${mm}`,
        `${dd}/${month.num}`,
        `${day}/${month.num}`,
        `${month.name} ${day}`,
        `${month.name} ${ordDay}`,
        `${month.short} ${day}`,
        `${month.short} ${ordDay}`,
        `${day} ${month.name}`,
        `${ordDay} ${month.name}`,
        `${day} ${month.short}`,
      ]),
    ],
    hintVi: 'Nhập dạng 23/11, Nov 23 hoặc November 23rd',
  };
}

function buildPhoneOrCodeItem(id, rng) {
  const isCode = rng() < 0.35;
  if (isCode) {
    const l1 = pick(rng, CODE_LETTERS);
    const l2 = pick(rng, CODE_LETTERS);
    const dup = String(randInt(rng, 0, 9));
    const tail = String(randInt(rng, 0, 9));
    const digits = rng() < 0.5 ? `${dup}${dup}${tail}` : `${dup}${dup}${dup}${tail}`;
    const canonicalDisplay = `${l1}${l2}${digits}`;
    const spokenText = `${l1} ${l2}, ${speakDigitRunBritish(digits, rng)}`;
    return {
      id,
      category: 'phones',
      categoryLabelVi: 'Số ĐT & Mã',
      spokenText,
      canonicalDisplay,
      acceptedAnswers: [canonicalDisplay],
      hintVi: 'Chú ý cách đọc kiểu Anh: "double" (2 số giống), "triple" (3 số giống), "oh" (0)',
    };
  }

  // Generate 10-digit phone number with at least one double or 0 for British drill value
  const prefix = `0${randInt(rng, 7, 9)}${randInt(rng, 1, 9)}${randInt(rng, 0, 9)}`;
  const d = String(randInt(rng, 1, 9));
  const mid = rng() < 0.5 ? `${d}${d}${randInt(rng, 0, 9)}` : `${d}${d}${d}`;
  const end = `${randInt(rng, 1, 9)}0${randInt(rng, 1, 9)}`;
  const rawDigits = `${prefix}${mid}${end}`;
  const canonicalDisplay = `${prefix} ${mid} ${end}`;
  const spokenText = `${speakDigitRunBritish(prefix, rng)}, ${speakDigitRunBritish(mid, rng)}, ${speakDigitRunBritish(end, rng)}`;

  return {
    id,
    category: 'phones',
    categoryLabelVi: 'Số ĐT & Mã',
    spokenText,
    canonicalDisplay,
    acceptedAnswers: [rawDigits, canonicalDisplay],
    hintVi: 'Nghe kỹ "oh" = 0, "double" = nhân đôi, "triple" = nhân ba',
  };
}

function buildPercentOrDecimalItem(id, rng) {
  const mode = rng();
  if (mode < 0.55) {
    const whole = randInt(rng, 2, 95);
    const hasDec = rng() < 0.7;
    const dec = hasDec ? randInt(rng, 1, 9) : 0;
    const numStr = hasDec ? `${whole}.${dec}` : `${whole}`;
    const spokenText = hasDec
      ? `${numberToWords(whole)} point ${ONES[dec]} percent`
      : `${numberToWords(whole)} percent`;
    return {
      id,
      category: 'percent',
      subtype: 'percentage',
      categoryLabelVi: 'Phần trăm & Thập phân',
      spokenText,
      canonicalDisplay: `${numStr}%`,
      acceptedAnswers: [`${numStr}%`, numStr],
      hintVi: 'Nhập phần trăm hoặc số thập phân, ví dụ: 37.5% hoặc 37.5',
    };
  }

  const whole = randInt(rng, 0, 45);
  const d1 = randInt(rng, 0, 9);
  const d2 = randInt(rng, 1, 9);
  const numStr = `${whole}.${d1}${d2}`;
  const spokenText = `${numberToWords(whole)} point ${ONES[d1]} ${ONES[d2]}`;
  return {
    id,
    category: 'percent',
    subtype: 'decimal',
    categoryLabelVi: 'Phần trăm & Thập phân',
    spokenText,
    canonicalDisplay: numStr,
    acceptedAnswers: [numStr],
    hintVi: 'Nghe từng chữ số sau dấu chấm thập phân ("point")',
  };
}

function buildTimeOrOrdinalItem(id, rng) {
  const isOrdinal = rng() < 0.4;
  if (isOrdinal) {
    const n = pick(rng, [1, 2, 3, 5, 8, 12, 14, 15, 21, 22, 23, 30, 31, 42, 53]);
    const suffix = ordinalSuffix(n);
    return {
      id,
      category: 'time_ordinal',
      categoryLabelVi: 'Giờ & Số thứ tự',
      spokenText: `the ${ordinalToWords(n)}`,
      canonicalDisplay: suffix,
      acceptedAnswers: [suffix, String(n)],
      hintVi: 'Nhập số thứ tự kèm đuôi st/nd/rd/th (ví dụ: 21st)',
    };
  }

  const hour = randInt(rng, 1, 12);
  const nextHour = hour === 12 ? 1 : hour + 1;
  const kind = pick(rng, ['quarter_past', 'half_past', 'quarter_to', 'twenty_to', 'digital']);
  let h = hour;
  let m = 0;
  let spokenText = '';

  if (kind === 'quarter_past') {
    m = 15;
    spokenText = `quarter past ${ONES[hour]}`;
  } else if (kind === 'half_past') {
    m = 30;
    spokenText = `half past ${ONES[hour]}`;
  } else if (kind === 'quarter_to') {
    h = hour;
    m = 45;
    spokenText = `quarter to ${ONES[nextHour]}`;
  } else if (kind === 'twenty_to') {
    h = hour;
    m = 40;
    spokenText = `twenty to ${ONES[nextHour]}`;
  } else {
    m = pick(rng, [10, 15, 20, 25, 35, 45, 50, 55]);
    spokenText = `${ONES[hour]} ${numberToWords(m)}`;
  }

  const mm = String(m).padStart(2, '0');
  const display = `${h}:${mm}`;
  const paddedDisplay = `${String(h).padStart(2, '0')}:${mm}`;
  return {
    id,
    category: 'time_ordinal',
    categoryLabelVi: 'Giờ & Số thứ tự',
    spokenText,
    canonicalDisplay: display,
    acceptedAnswers: [...new Set([display, paddedDisplay, `${h}.${mm}`, `${h} ${mm}`])],
    hintVi: 'Nhập giờ theo định dạng HH:MM (ví dụ: 7:15 hoặc 4:40)',
  };
}

const BUILDERS = {
  prices: buildPriceItem,
  dates: buildDateOrYearItem,
  phones: buildPhoneOrCodeItem,
  percent: buildPercentOrDecimalItem,
  time_ordinal: buildTimeOrOrdinalItem,
};

export function generateNumbersDrillRound({
  category = 'all',
  count = 10,
  rng = Math.random,
} = {}) {
  const safeCount = Math.max(1, Math.min(30, Math.round(count)));
  const pool = category && category !== 'all' && BUILDERS[category]
    ? [category]
    : Object.keys(BUILDERS);

  const items = [];
  for (let i = 0; i < safeCount; i++) {
    const cat = pool.length === 1 ? pool[0] : pool[i % pool.length];
    const id = `num-${cat}-${i + 1}-${randInt(rng, 1000, 9999)}`;
    items.push(BUILDERS[cat](id, rng));
  }
  return items;
}

function normalizeGeneric(val) {
  return String(val || '')
    .toLowerCase()
    .trim()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, ' ');
}

function compactPhoneCode(val) {
  return normalizeGeneric(val).replace(/[\s\-()]/g, '');
}

function detectCurrency(val) {
  const s = normalizeGeneric(val);
  if (!s) return null;
  if (s.includes('$') || /\b(usd|dollars?)\b/i.test(s)) return 'usd';
  if (s.includes('£') || /\b(gbp|pounds?)\b/i.test(s)) return 'gbp';
  if (s.includes('€') || /\b(eur|euros?)\b/i.test(s)) return 'eur';
  return null;
}

function parseStrictDecimal(str) {
  const cleaned = String(str || '').trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(cleaned)) return NaN;
  return Number(cleaned);
}

function parseSlashDate(val) {
  const m = normalizeGeneric(val).match(/^(\d{1,2})\s*\/\s*(\d{1,2})$/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2])];
}

export function checkNumbersDrillAnswer(item, rawInput) {
  if (!item || !rawInput || !String(rawInput).trim()) {
    return {
      isCorrect: false,
      normalizedInput: '',
      canonicalDisplay: item?.canonicalDisplay || '',
      reason: 'empty',
    };
  }

  const normalized = normalizeGeneric(rawInput);
  const candidates = [...new Set([item.canonicalDisplay, ...(item.acceptedAnswers || [])])];

  // Reject explicit currency mismatch on price items BEFORE any exact/numeric checks
  if (item.category === 'prices') {
    const inputCurrency = detectCurrency(normalized);
    const expectedCurrency = detectCurrency(item.canonicalDisplay) || detectCurrency(item.spokenText);
    if (inputCurrency && expectedCurrency && inputCurrency !== expectedCurrency) {
      return {
        isCorrect: false,
        normalizedInput: normalized,
        canonicalDisplay: item.canonicalDisplay,
        reason: 'currency_mismatch',
      };
    }
  }

  const isPercentPrompt = item.category === 'percent' && (
    item.subtype === 'percentage'
    || (item.subtype !== 'decimal' && String(item.canonicalDisplay || '').trim().endsWith('%'))
  );

  // Reject stray '%' on plain decimal prompts
  if (item.category === 'percent' && !isPercentPrompt && normalized.includes('%')) {
    return {
      isCorrect: false,
      normalizedInput: normalized,
      canonicalDisplay: item.canonicalDisplay,
      reason: 'mismatch',
    };
  }

  for (const cand of candidates) {
    const candNorm = normalizeGeneric(cand);
    if (normalized === candNorm) {
      return {
        isCorrect: true,
        normalizedInput: normalized,
        canonicalDisplay: item.canonicalDisplay,
        reason: 'exact',
      };
    }

    // Compact alphanumeric matching is ONLY safe for phone numbers and alphanumeric codes
    if (item.category === 'phones' && compactPhoneCode(rawInput) === compactPhoneCode(cand)) {
      return {
        isCorrect: true,
        normalizedInput: normalized,
        canonicalDisplay: item.canonicalDisplay,
        reason: 'exact',
      };
    }

    // Normalize day and month independently for slash dates (03/01, 3/1, 3/01, 03/1)
    if (item.category === 'dates') {
      const uDate = parseSlashDate(normalized);
      const cDate = parseSlashDate(candNorm);
      if (uDate && cDate && uDate[0] === cDate[0] && uDate[1] === cDate[1]) {
        return {
          isCorrect: true,
          normalizedInput: normalized,
          canonicalDisplay: item.canonicalDisplay,
          reason: 'exact',
        };
      }
    }

    // Flexible price comparison: preserve decimal points & signs, strip currency/commas
    if (item.category === 'prices') {
      const stripMoney = (s) => s
        .replace(/[$£€,\s]/g, '')
        .replace(/^(usd|gbp|eur)/i, '')
        .replace(/(usd|gbp|eur|dollars?|pounds?|euros?)$/i, '');
      const uNum = parseStrictDecimal(stripMoney(normalized));
      const cNum = parseStrictDecimal(stripMoney(candNorm));
      if (Number.isFinite(uNum) && Number.isFinite(cNum) && uNum > 0 && Math.abs(uNum - cNum) < 0.001) {
        return {
          isCorrect: true,
          normalizedInput: normalized,
          canonicalDisplay: item.canonicalDisplay,
          reason: 'numeric_equivalent',
        };
      }
    }

    // Flexible percent / decimal comparison: allow optional trailing % ONLY for true percentage prompts
    if (item.category === 'percent') {
      const stripPct = (s) => (isPercentPrompt ? s.replace(/\s*%$/, '') : s).replace(/\s+/g, '');
      const uNum = parseStrictDecimal(stripPct(normalized));
      const cNum = parseStrictDecimal(stripPct(candNorm));
      if (Number.isFinite(uNum) && Number.isFinite(cNum) && Math.abs(uNum - cNum) < 0.0001) {
        return {
          isCorrect: true,
          normalizedInput: normalized,
          canonicalDisplay: item.canonicalDisplay,
          reason: 'numeric_equivalent',
        };
      }
    }
  }

  return {
    isCorrect: false,
    normalizedInput: normalized,
    canonicalDisplay: item.canonicalDisplay,
    reason: 'mismatch',
  };
}
