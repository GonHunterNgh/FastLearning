import { AudioEngine, audioEngine } from './audioEngine.js';

/**
 * AudioPrefetchManager (Backward-compatible adapter)
 * 
 * Toàn bộ logic đã được hợp nhất vào Deep Module AudioEngine.
 * Lớp này kế thừa AudioEngine để bảo đảm tương thích 100% với các mã nguồn cũ.
 */
export class AudioPrefetchManager extends AudioEngine {
  constructor(options = {}) {
    super(options);
  }
}

export const audioPrefetchManager = audioEngine;
