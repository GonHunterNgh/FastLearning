import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STUDIO_VOICES, DEFAULT_VOICE_ID, STUDIO_EMOTIONS } from '../src/services/storage.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function walkFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(fullPath));
    } else if (entry.isFile()) {
      results.push(fullPath);
    }
  }
  return results;
}

test('commercial: pre-recorded voice preview files exist and match STUDIO_VOICES definitions', () => {
  const previewDir = path.resolve(__dirname, '../public/audio/previews');
  assert.ok(fs.existsSync(previewDir), 'Directory public/audio/previews must exist');

  assert.ok(
    STUDIO_VOICES.some((v) => v.id === DEFAULT_VOICE_ID),
    `DEFAULT_VOICE_ID (${DEFAULT_VOICE_ID}) must exist in STUDIO_VOICES`
  );

  for (const voice of STUDIO_VOICES) {
    const filename = `${voice.previewPrefix}.wav`;
    const file = path.join(previewDir, filename);
    assert.ok(fs.existsSync(file), `Preview file ${filename} must exist for voice ID ${voice.id}`);
    const stat = fs.statSync(file);
    assert.ok(stat.size > 10000, `Preview file ${filename} must not be empty`);

    const fd = fs.openSync(file, 'r');
    const header = Buffer.alloc(12);
    fs.readSync(fd, header, 0, 12, 0);
    fs.closeSync(fd);
    assert.equal(header.toString('ascii', 0, 4), 'RIFF', `${filename} must start with RIFF header`);
    assert.equal(header.toString('ascii', 8, 12), 'WAVE', `${filename} must have WAVE format identifier`);

    for (const emotion of STUDIO_EMOTIONS) {
      const emoFilename = `${voice.previewPrefix}_${emotion.id}.wav`;
      const emoFile = path.join(previewDir, emoFilename);
      assert.ok(fs.existsSync(emoFile), `Emotion preview ${emoFilename} must exist`);
      const emoStat = fs.statSync(emoFile);
      assert.ok(emoStat.size > 10000, `Emotion preview ${emoFilename} must not be empty`);
    }
  }
});

test('commercial: zero kokoro, onnx, huggingface, or /api/tts/capabilities leaks in frontend/src/', () => {
  const srcDir = path.resolve(__dirname, '../src');
  const forbiddenRe = /kokoro|onnx|huggingface|\/api\/tts\/capabilities/i;
  const leaks = [];

  for (const filePath of walkFiles(srcDir)) {
    const content = fs.readFileSync(filePath, 'utf8');
    if (forbiddenRe.test(content)) {
      leaks.push(path.relative(srcDir, filePath));
    }
  }

  assert.deepEqual(leaks, [], `Found forbidden TTS engine leaks in frontend/src/: ${leaks.join(', ')}`);
});

test('commercial: SettingsModal.jsx primes iOS audio on tap, plays preview and handles AbortError', () => {
  const modalPath = path.resolve(__dirname, '../src/components/SettingsModal.jsx');
  const content = fs.readFileSync(modalPath, 'utf8');

  assert.ok(content.includes('audioEngine.prewarm()'), 'Must prime audio synchronously on tap for iOS');
  assert.ok(content.includes('previewAudioRef'), 'Must track audio ref for unmount cleanup');
  assert.ok(content.includes('if (isTestingAudio) return'), 'Must guard against rapid re-clicks');
  assert.ok(content.includes('AbortError'), 'Must ignore AbortError from interrupted preview playback');
});

test('commercial: audioEngine restricts mobile trial lookahead to 2 cards headwordsOnly and unlocks mobile autoplay', () => {
  const enginePath = path.resolve(__dirname, '../src/services/audioEngine.js');
  const content = fs.readFileSync(enginePath, 'utf8');

  assert.ok(content.includes('isMobile ? 2 : 3'), 'Must restrict windowSize to 2 cards on mobile');
  assert.ok(content.includes('headwordsOnly: true'), 'Must set headwordsOnly: true on mobile');
  assert.ok(content.includes('UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA'), 'Must have dummy audio element unlock for mobile autoplay policy');
});
