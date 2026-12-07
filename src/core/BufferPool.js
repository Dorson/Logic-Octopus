export class BufferPool {
  static init(maxBuffers = 1024, size = 8) {
    this.maxBuffers = maxBuffers;
    this.bufferSize = size;
    this.arena = new ArrayBuffer(maxBuffers * size * 4); // 4 bytes per Uint32
    this.pool = new Array(maxBuffers);
    this.freeList = new Uint32Array(maxBuffers);
    this.freeCount = maxBuffers;
    for (let i = 0; i < maxBuffers; i++) {
      this.pool[i] = new Uint32Array(this.arena, i * size * 4, size);
      this.freeList[i] = i;
    }
  }

  static acquire() {
    if (this.freeCount > 0) {
      const idx = this.freeList[--this.freeCount];
      const buf = this.pool[idx];
      buf.fill(0); // clear
      buf._poolIdx = idx; // hidden property to track it
      return buf;
    }
    // Fallback if we run out of pooled buffers
    return new Uint32Array(this.bufferSize);
  }

  static release(buf) {
    if (buf._poolIdx !== undefined && this.freeCount < this.maxBuffers) {
      this.freeList[this.freeCount++] = buf._poolIdx;
    }
  }
}
BufferPool.init(16384, 8); // 8 Uint32 = 256 bits (COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH)
