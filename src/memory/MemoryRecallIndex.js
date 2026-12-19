const DEFAULT_MAX_FILES = 128;
const DEFAULT_MAX_CHUNKS = 4096;
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
const SDR_WORD_COUNT = 8;

function estimateChunkBytes(chunk) {
  return chunk.text.length * 2 + chunk.bits.byteLength + 64;
}

function getFileVersion(metadata) {
  if (!metadata || !Number.isFinite(metadata.modified) || !Number.isFinite(metadata.size)) {
    return null;
  }
  return `${metadata.modified}:${metadata.size}`;
}

/**
 * A bounded, process-local cache of encoded memory chunks.
 * The VFS remains the source of truth; entries are reusable only for the
 * exact VFS metadata version observed when they were built.
 */
export class MemoryRecallIndex {
  constructor({ maxFiles = DEFAULT_MAX_FILES, maxChunks = DEFAULT_MAX_CHUNKS, maxBytes = DEFAULT_MAX_BYTES } = {}) {
    if (!Number.isSafeInteger(maxFiles) || maxFiles < 1 ||
        !Number.isSafeInteger(maxChunks) || maxChunks < 1 ||
        !Number.isSafeInteger(maxBytes) || maxBytes < 1) {
      throw new RangeError("Memory recall cache limits must be positive safe integers");
    }
    this.maxFiles = maxFiles;
    this.maxChunks = maxChunks;
    this.maxBytes = maxBytes;
    this.files = new Map();
    this.chunkCount = 0;
    this.estimatedBytes = 0;
    this.clock = 0;
  }

  _remove(path) {
    const existing = this.files.get(path);
    if (!existing) return false;
    this.files.delete(path);
    this.chunkCount -= existing.chunks.length;
    this.estimatedBytes -= existing.estimatedBytes;
    return true;
  }

  _evictLeastRecentlyUsed(exceptPath = null) {
    let oldestPath = null;
    let oldestAccess = Infinity;
    for (const [path, entry] of this.files) {
      if (path === exceptPath) continue;
      if (entry.lastAccess < oldestAccess) {
        oldestAccess = entry.lastAccess;
        oldestPath = path;
      }
    }
    if (oldestPath === null) return false;
    return this._remove(oldestPath);
  }

  /**
   * Returns cached chunks, or null on a miss/version mismatch.
   * Returned bit vectors are read-only by convention and must not be mutated.
   */
  get(path, version) {
    if (typeof path !== "string" || !path || typeof version !== "string" || !version) {
      return null;
    }
    const entry = this.files.get(path);
    if (!entry) return null;
    if (entry.version !== version) {
      this._remove(path);
      return null;
    }
    entry.lastAccess = ++this.clock;
    return entry.chunks;
  }

  /**
   * Stores one complete file snapshot. Oversized files remain queryable by
   * the caller but are deliberately not cached, so cache limits never truncate recall.
   */
  set(path, version, chunks) {
    if (typeof path !== "string" || !path || typeof version !== "string" || !version || !Array.isArray(chunks)) {
      return false;
    }

    this._remove(path);
    if (chunks.length > this.maxChunks) {
      return false;
    }

    // Validate and estimate before copying typed arrays, so an oversized archive
    // cannot cause a second large allocation merely to be rejected by the cache.
    let estimatedBytes = 96;
    for (const chunk of chunks) {
      if (!chunk || typeof chunk.text !== "string" || !(chunk.bits instanceof Uint32Array) || chunk.bits.length !== SDR_WORD_COUNT) {
        return false;
      }
      estimatedBytes += chunk.text.length * 2 + chunk.bits.byteLength + 64;
      if (estimatedBytes > this.maxBytes) {
        return false;
      }
    }

    while (this.files.size >= this.maxFiles ||
           this.chunkCount + chunks.length > this.maxChunks ||
           this.estimatedBytes + estimatedBytes > this.maxBytes) {
      if (!this._evictLeastRecentlyUsed(path)) return false;
    }

    const snapshot = chunks.map(chunk => Object.freeze({
      text: chunk.text,
      bits: new Uint32Array(chunk.bits)
    }));
    this.files.set(path, {
      version,
      chunks: Object.freeze(snapshot),
      estimatedBytes,
      lastAccess: ++this.clock
    });
    this.chunkCount += snapshot.length;
    this.estimatedBytes += estimatedBytes;
    return true;
  }

  invalidate(path) {
    return this._remove(path);
  }

  /** Remove deleted/out-of-scope VFS paths without deleting any source data. */
  retainPaths(paths) {
    const keep = new Set(Array.isArray(paths) ? paths : []);
    let removed = 0;
    for (const path of this.files.keys()) {
      if (!keep.has(path) && this._remove(path)) removed++;
    }
    return removed;
  }

  clear() {
    this.files.clear();
    this.chunkCount = 0;
    this.estimatedBytes = 0;
    this.clock = 0;
  }

  getStats() {
    return {
      fileCount: this.files.size,
      chunkCount: this.chunkCount,
      estimatedBytes: this.estimatedBytes,
      maxFiles: this.maxFiles,
      maxChunks: this.maxChunks,
      maxBytes: this.maxBytes
    };
  }
}

/** Preserve the existing blank-line chunk boundaries and minimum text length. */
export function buildMemoryRecallChunks(content, encodeChunk) {
  if (typeof content !== "string" || typeof encodeChunk !== "function") return [];
  const chunks = [];
  for (const rawChunk of content.split(/\n\s*\n/)) {
    const text = rawChunk.trim();
    if (text.length <= 20) continue;
    const bits = encodeChunk(text);
    if (!(bits instanceof Uint32Array) || bits.length !== SDR_WORD_COUNT) {
      throw new TypeError("Memory recall encoder must return an eight-word Uint32Array");
    }
    chunks.push({ text, bits });
  }
  return chunks;
}

/**
 * Load a memory file through the versioned cache. VFS metadata is required
 * for cache reuse; missing/untrusted metadata falls back to a safe source read.
 */
export async function loadMemoryRecallFileChunks(index, vfs, path, encodeChunk) {
  if (!index || !vfs || typeof vfs.read !== "function" || typeof path !== "string") {
    return [];
  }
  const version = getFileVersion(vfs.files?.get(path));
  if (version) {
    const cached = index.get(path, version);
    if (cached !== null) return cached;
  }

  const content = await vfs.read(path);
  if (typeof content !== "string") return [];
  const chunks = buildMemoryRecallChunks(content, encodeChunk);

  // A concurrent write may have changed the file while it was being read.
  // Use the chunks for this recall, but only cache if the source version stayed stable.
  const currentVersion = getFileVersion(vfs.files?.get(path));
  if (version && currentVersion === version) {
    index.set(path, version, chunks);
  }
  return chunks;
}

export { getFileVersion };

