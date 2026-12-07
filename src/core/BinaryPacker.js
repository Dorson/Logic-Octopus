export class BinaryPacker {
  constructor(initialSize = 1024 * 1024) {
    this.buffer = new ArrayBuffer(initialSize);
    this.view = new DataView(this.buffer);
    this.u8 = new Uint8Array(this.buffer);
    this.offset = 0;
    this.encoder = new TextEncoder();
  }

  ensure(size) {
    if (this.offset + size > this.buffer.byteLength) {
      const newLen = Math.max(this.buffer.byteLength * 2, this.buffer.byteLength + size + 1024 * 1024);
      const newBuffer = new ArrayBuffer(newLen);
      new Uint8Array(newBuffer).set(this.u8);
      this.buffer = newBuffer;
      this.view = new DataView(this.buffer);
      this.u8 = new Uint8Array(this.buffer);
    }
  }

  writeUint8(val) { this.ensure(1); this.view.setUint8(this.offset, val); this.offset += 1; }
  writeUint16(val) { this.ensure(2); this.view.setUint16(this.offset, val, true); this.offset += 2; }
  writeUint32(val) { this.ensure(4); this.view.setUint32(this.offset, val, true); this.offset += 4; }
  writeFloat64(val) { this.ensure(8); this.view.setFloat64(this.offset, val, true); this.offset += 8; }
  writeString(str) {
    if (!str) str = "";
    const encoded = this.encoder.encode(str);
    this.writeUint32(encoded.length);
    this.ensure(encoded.length);
    this.u8.set(encoded, this.offset);
    this.offset += encoded.length;
  }
  writeStringArray(arr) {
    if (!arr) arr = [];
    this.writeUint32(arr.length);
    for (const str of arr) this.writeString(str);
  }
  writeSDR(sdr) {
    this.ensure(32);
    for (let i = 0; i < 8; i++) {
      this.view.setUint32(this.offset + i * 4, sdr.b[i], true);
    }
    this.offset += 32;
  }

  getBuffer() {
    return this.buffer.slice(0, this.offset);
  }
}

export class BinaryUnpacker {
  constructor(buffer) {
    this.buffer = buffer;
    this.view = new DataView(buffer);
    this.u8 = new Uint8Array(buffer);
    this.offset = 0;
    this.decoder = new TextDecoder();
  }

  readUint8() { const val = this.view.getUint8(this.offset); this.offset += 1; return val; }
  readUint16() { const val = this.view.getUint16(this.offset, true); this.offset += 2; return val; }
  readUint32() { const val = this.view.getUint32(this.offset, true); this.offset += 4; return val; }
  readFloat64() { const val = this.view.getFloat64(this.offset, true); this.offset += 8; return val; }
  readString() {
    const len = this.readUint32();
    const str = this.decoder.decode(this.u8.subarray(this.offset, this.offset + len));
    this.offset += len;
    return str;
  }
  readStringArray() {
    const len = this.readUint32();
    const arr = new Array(len);
    for (let i = 0; i < len; i++) arr[i] = this.readString();
    return arr;
  }
  readSDR(sdr) {
    for (let i = 0; i < 8; i++) {
      sdr.b[i] = this.view.getUint32(this.offset + i * 4, true);
    }
    this.offset += 32;
  }
}
