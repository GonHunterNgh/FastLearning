import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeImportText, parseImportText, parseImportTextAsync } from '../src/services/importParser.js';
import { fetchBatchPhonetics, pollQuizletImportUntilDone } from '../src/services/api.js';

test('normalizeImportText: xử lý sạch ký tự ẩn clipboard Mobile mà không sửa nội dung học thuật', () => {
  // \u00A0: Non-breaking space
  // \u200B: Zero-width space
  // \uFEFF: Byte order mark
  // \r\n: Windows CRLF
  const messyInput = '\uFEFFapple\u00A0pie\tloại\u00A0bánh\u200B\r\nbanana\tchuối\r\n';
  const clean = normalizeImportText(messyInput);

  assert.equal(clean.includes('\u00A0'), false, 'Không còn non-breaking space');
  assert.equal(clean.includes('\u200B'), false, 'Không còn zero-width space');
  assert.equal(clean.includes('\uFEFF'), false, 'Không còn BOM');
  assert.equal(clean.includes('\r'), false, 'Không còn \\r');
  assert.equal(clean, 'apple pie\tloại bánh\nbanana\tchuối\n');
});

test('normalizeImportText & parseImportText: tuân thủ Anti-rule SC1 - CẤM gộp \\t\\t thành \\t', () => {
  // Dòng 1 có term, definition rỗng, và example: "term\t\texample"
  const tsvWithEmptyCol = 'mitigate\t\tThe government took steps to mitigate risk.';
  const cards = parseImportText(tsvWithEmptyCol, '\t');
  
  // Không được làm xô lệch sang 2 cột mà làm vỡ nghĩa
  assert.equal(cards.length, 0, 'Dòng thiếu definition không được tự tiện đẩy example thành definition');
});

test('parseImportTextAsync: parse không chặn main thread và hỗ trợ hủy bỏ (AbortController)', async () => {
  // Tạo 150 dòng text
  const lines = [];
  for (let i = 1; i <= 150; i++) {
    lines.push(`word_${i}\tnghĩa_${i}\tExample sentence for word ${i}`);
  }
  const bigText = lines.join('\n');

  let progressReported = false;
  const res = await parseImportTextAsync(bigText, '\t', '\n', {
    chunkSize: 50,
    onProgress: (p) => {
      progressReported = true;
    },
  });

  assert.equal(res.cards.length, 150);
  assert.equal(res.errors.length, 0);
  assert.equal(progressReported, true, 'Đã nhường luồng và cập nhật progress');

  // Test AbortController
  const ac = new AbortController();
  ac.abort();
  const abortRes = await parseImportTextAsync(bigText, '\t', '\n', {
    chunkSize: 50,
    signal: ac.signal,
  });
  assert.equal(abortRes.cards.length, 0);
  assert.equal(abortRes.aborted, true);
});

test('fetchBatchPhonetics: tự động chia chunk đúng 50 từ và dedupe từ trùng', async () => {
  const originalFetch = globalThis.fetch;
  const requestedChunks = [];

  // Mock fetch
  globalThis.fetch = async (url, opts) => {
    if (url === '/api/phonetics/batch') {
      const body = JSON.parse(opts.body);
      requestedChunks.push(body.terms);
      const phonetics = {};
      body.terms.forEach((t) => {
        phonetics[t] = `/${t}_ipa/`;
      });
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, phonetics }),
      };
    }
    return originalFetch(url, opts);
  };

  try {
    // 120 từ với 20 từ trùng lặp
    const terms = [];
    for (let i = 1; i <= 100; i++) {
      terms.push(`term_${i}`);
    }
    // Add 20 duplicate terms
    for (let i = 1; i <= 20; i++) {
      terms.push(`term_${i}`);
    }

    const resultMap = await fetchBatchPhonetics(terms);

    // Xác nhận dedupe: 120 -> 100 từ duy nhất
    // 100 từ chia thành 2 chunk: [50, 50]
    assert.equal(requestedChunks.length, 2, 'Phải chia đúng 2 chunk');
    assert.equal(requestedChunks[0].length, 50, 'Chunk 1 tối đa 50 từ');
    assert.equal(requestedChunks[1].length, 50, 'Chunk 2 tối đa 50 từ');
    assert.equal(Object.keys(resultMap).length, 100, 'Map kết quả đủ 100 từ');
    assert.equal(resultMap['term_1'], '/term_1_ipa/');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('pollQuizletImportUntilDone: chịu được lỗi 404 (do lệch worker Uvicorn) và poll thành công', async () => {
  const originalFetch = globalThis.fetch;
  let pollAttempts = 0;

  // Mock fetch: lần 1 trả 404 (worker B), lần 2 trả 200 processing, lần 3 trả 200 completed (worker A)
  globalThis.fetch = async (url, opts) => {
    if (url.includes('/api/import-quizlet/status/job-123')) {
      pollAttempts++;
      if (pollAttempts === 1) {
        return {
          ok: false,
          status: 404,
          json: async () => ({ detail: 'Không tìm thấy tiến trình import' }),
        };
      }
      if (pollAttempts === 2) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ status: 'processing', progress_percent: 50 }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ status: 'completed', result: { title: 'Bộ từ test', terms: [] } }),
      };
    }
    return originalFetch(url, opts);
  };

  try {
    const res = await pollQuizletImportUntilDone('job-123', { intervalMs: 20, timeoutMs: 5000 });
    assert.equal(res.title, 'Bộ từ test');
    assert.equal(pollAttempts, 3, 'Chịu được 404 ban đầu và tiếp tục poll tới khi completed');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
