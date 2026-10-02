import { test } from 'node:test';
import assert from 'node:assert/strict';
import { translateExample } from '../src/services/api.js';

test('translateExample: throws error on empty or whitespace string', async () => {
  await assert.rejects(async () => {
    await translateExample('');
  }, /không được để trống/i);

  await assert.rejects(async () => {
    await translateExample('   ');
  }, /không được để trống/i);
});

test('translateExample: calls /api/ai/translate-example and returns translated text', async () => {
  const originalFetch = global.fetch;
  let calledUrl = '';
  let calledOptions = {};

  global.fetch = async (url, options) => {
    calledUrl = url;
    calledOptions = options;
    return {
      ok: true,
      json: async () => ({
        success: true,
        translated_text: 'Họ lên đường khám phá thế giới.',
      }),
    };
  };

  try {
    const res = await translateExample('They set out to explore the world.', 'custom-key-123');
    assert.equal(res, 'Họ lên đường khám phá thế giới.');
    assert.ok(calledUrl.includes('/api/ai/translate-example'));
    assert.equal(calledOptions.method, 'POST');
    const body = JSON.parse(calledOptions.body);
    assert.equal(body.text, 'They set out to explore the world.');
    assert.equal(body.groq_api_key, 'custom-key-123');
  } finally {
    global.fetch = originalFetch;
  }
});

test('translateExample: handles API error response properly', async () => {
  const originalFetch = global.fetch;
  global.fetch = async () => ({
    ok: false,
    status: 500,
    json: async () => ({ detail: 'API Rate limit exceeded' }),
  });

  try {
    await assert.rejects(async () => {
      await translateExample('Sample sentence');
    }, /API Rate limit exceeded/i);
  } finally {
    global.fetch = originalFetch;
  }
});
