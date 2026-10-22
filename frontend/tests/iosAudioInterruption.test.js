import test from 'node:test';
import assert from 'node:assert/strict';
import { AudioEngine } from '../src/services/audioEngine.js';

class MockIOSAudioContext {
  constructor() {
    this.state = 'running';
    this.sampleRate = 44100;
    this.destination = {};
    this.resumed = false;
    this.closed = false;
  }

  resume() {
    if (this.state === 'interrupted' || this.state === 'suspended') {
      // Trên iOS Safari khi gọi resume() mà không có gesture -> WebKit ném NotAllowedError
      if (!this._hasUserGesture) {
        return Promise.reject(new Error('NotAllowedError: The request is not allowed by the user agent'));
      }
      this.state = 'running';
      this.resumed = true;
    }
    return Promise.resolve();
  }

  close() {
    this.closed = true;
    this.state = 'closed';
    return Promise.resolve();
  }

  createBuffer() {
    return { duration: 0.001, getChannelData: () => new Float32Array(1) };
  }

  createBufferSource() {
    return {
      buffer: null,
      connect: () => {},
      start: () => {},
      stop: () => {},
      disconnect: () => {}
    };
  }
}

test('iOS WebKit Lifecycle: Khi switch app bị interrupted -> Teardown và Tái tạo Context mới tại touch gesture', async () => {
  let createdCount = 0;
  class FactoryIOSAudioContext extends MockIOSAudioContext {
    constructor() {
      super();
      createdCount++;
    }
  }

  const engine = new AudioEngine({ AudioContextClass: FactoryIOSAudioContext });
  const initialCtx = engine.getOrCreateAudioContext();
  assert.equal(createdCount, 1);
  assert.equal(initialCtx.state, 'running');

  // 1. Giả lập người dùng chuyển sang app nhắn tin -> iOS WebKit ngắt âm thanh ('interrupted')
  initialCtx.state = 'interrupted';
  initialCtx._hasUserGesture = false;

  // 2. Trở lại web học từ vựng (visibilitychange -> visible)
  engine.handleAppBecameVisible();

  // Kiểm tra cờ đánh dấu cần hồi sinh context
  assert.equal(engine._needsContextRebirth, true, '_needsContextRebirth phải được bật');
  assert.equal(engine.needsResumeOnUserGesture, true, 'needsResumeOnUserGesture phải là true');

  // 3. Người dùng chạm vào màn hình (touchstart / primeMobileAudio với gesture)
  const newCtx = engine.primeMobileAudio();

  // Kiểm tra: Context cũ phải được đóng và context mới tinh được tạo ra
  assert.equal(createdCount, 2, 'AudioContext mới phải được khởi tạo thay thế context zombie');
  assert.equal(initialCtx.closed, true, 'Context cũ phải được close() dọn dẹp');
  assert.equal(newCtx.state, 'running', 'Context mới phải ở trạng thái running sẵn sàng phát âm');
  assert.equal(engine._needsContextRebirth, false, 'Cờ rebirth đã được reset');
});
