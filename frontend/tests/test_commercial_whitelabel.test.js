import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KOKORO_VOICES, DEFAULT_KOKORO_VOICE, KOKORO_EMOTIONS, rateToKokoroSpeed } from '../src/services/kokoroClient.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test('commercial: pre-recorded voice preview files exist and match KOKORO_VOICES IDs exactly', () => {
  const previewDir = path.resolve(__dirname, '../public/audio/previews');
  assert.ok(fs.existsSync(previewDir), 'Directory public/audio/previews must exist');

  // Verify DEFAULT_KOKORO_VOICE is in KOKORO_VOICES
  assert.ok(
    KOKORO_VOICES.some((v) => v.id === DEFAULT_KOKORO_VOICE),
    `DEFAULT_KOKORO_VOICE (${DEFAULT_KOKORO_VOICE}) must exist in KOKORO_VOICES`
  );

  for (const voice of KOKORO_VOICES) {
    const filename = `${voice.id}.wav`;
    const file = path.join(previewDir, filename);
    assert.ok(fs.existsSync(file), `Preview file ${filename} must exist for voice ID ${voice.id}`);
    const stat = fs.statSync(file);
    assert.ok(stat.size > 10000, `Preview file ${filename} must not be empty`);

    // Verify valid RIFF and WAVE header
    const fd = fs.openSync(file, 'r');
    const header = Buffer.alloc(12);
    fs.readSync(fd, header, 0, 12, 0);
    fs.closeSync(fd);
    assert.equal(header.toString('ascii', 0, 4), 'RIFF', `${filename} must start with RIFF header`);
    assert.equal(header.toString('ascii', 8, 12), 'WAVE', `${filename} must have WAVE format identifier`);

    // Verify each emotion has its own distinct preview audio file
    for (const emotion of KOKORO_EMOTIONS) {
      const emoFilename = `${voice.id}_${emotion.id}.wav`;
      const emoFile = path.join(previewDir, emoFilename);
      assert.ok(fs.existsSync(emoFile), `Emotion preview ${emoFilename} must exist`);
      const emoStat = fs.statSync(emoFile);
      assert.ok(emoStat.size > 10000, `Emotion preview ${emoFilename} must not be empty`);
    }
  }
});

test('commercial: rateToKokoroSpeed converts speed percentage accurately', () => {
  assert.equal(rateToKokoroSpeed('-20%'), 0.8);
  assert.equal(rateToKokoroSpeed('-10%'), 0.9);
  assert.equal(rateToKokoroSpeed('0%'), 1.0);
  assert.equal(rateToKokoroSpeed('+10%'), 1.1);
  assert.equal(rateToKokoroSpeed('+20%'), 1.2);
});

test('commercial: SettingsModal.jsx does not display Kokoro or ONNX in user-facing UI copy', () => {
  const modalPath = path.resolve(__dirname, '../src/components/SettingsModal.jsx');
  const content = fs.readFileSync(modalPath, 'utf8');

  // Kiểm tra không để lộ Kokoro hay ONNX trong text hiển thị người dùng (JSX text)
  assert.equal(content.includes('Kokoro 82M'), false, 'UI text must not contain Kokoro 82M');
  assert.equal(content.includes('giọng Kokoro AI'), false, 'UI text must not contain giọng Kokoro AI');
  assert.equal(content.includes('ONNX'), false, 'UI text must not contain ONNX');
});

test('commercial: SettingsModal.jsx plays instant preview audio with speed, pitch and unmount cleanup', () => {
  const modalPath = path.resolve(__dirname, '../src/components/SettingsModal.jsx');
  const content = fs.readFileSync(modalPath, 'utf8');

  assert.ok(content.includes('/audio/previews/'), 'Must use instant preview audio file');
  assert.ok(content.includes('rateToKokoroSpeed'), 'Must import and apply rateToKokoroSpeed');
  assert.ok(content.includes('audio.playbackRate = speed'), 'Must set audio playbackRate to user selected speed');
  assert.ok(content.includes('previewAudioRef'), 'Must track audio ref for unmount cleanup');
  assert.ok(content.includes('if (isTestingAudio) return'), 'Must guard against rapid re-clicks');
  assert.ok(content.includes('AbortError'), 'Must ignore AbortError from interrupted preview playback');
  assert.ok(content.includes('import.meta.env.BASE_URL'), 'Must resolve BASE_URL for subpath deployments');
});

test('commercial: kokoroWorker enforces Q4 for mobile and implements 3-minute idle RAM unload', () => {
  const workerPath = path.resolve(__dirname, '../src/services/kokoroWorker.js');
  const content = fs.readFileSync(workerPath, 'utf8');

  assert.ok(content.includes("dtype: 'q4'"), 'Must use Q4 quantization for mobile devices');
  assert.ok(content.includes('IDLE_UNLOAD_MS'), 'Must define idle unload threshold (3 minutes)');
  assert.ok(content.includes('ttsInstance = null'), 'Must nullify instance on idle unload to reclaim memory');
  assert.ok(content.includes('MacIntel') && content.includes('maxTouchPoints'), 'Must support iPadOS touch detection');
});

test('commercial: audioEngine restricts mobile local voice lookahead to 2 cards headwordsOnly', () => {
  const enginePath = path.resolve(__dirname, '../src/services/audioEngine.js');
  const content = fs.readFileSync(enginePath, 'utf8');

  assert.ok(content.includes('isMobile ? 2 : 3'), 'Must restrict windowSize to 2 cards on mobile');
  assert.ok(content.includes('headwordsOnly: true'), 'Must set headwordsOnly: true on mobile');
  assert.ok(content.includes('UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA'), 'Must have dummy audio element unlock for mobile autoplay policy');
});
