import { UI } from "./UI.js";
import { bus } from "./bus.js";
import { VFS_IDB } from "./vfs_idb.js";
import { SDR, BloomFilter } from "./core/structs.js";
import { Bitwise, Sys, _SP_TMP0 } from "./core/utils.js";

let VFS_MAX_BYTES = 100 * 1024 * 1024; // 100MB default hard cap
const savedVfsLimit = typeof localStorage !== "undefined" ? localStorage.getItem("vfsLimit") : null;
if (savedVfsLimit) {
  VFS_MAX_BYTES = parseInt(savedVfsLimit, 10) * 1024 * 1024;
}

// Listen for config updates
bus.on("SYS_CONFIG_UPDATE", (config) => {
  if (config.vfsLimit) {
    VFS_MAX_BYTES = config.vfsLimit * 1024 * 1024;
  }
});

function sameVfsContent(left, right) {
  if (Object.is(left, right)) return true;
  const bytes = (value) => {
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) {
      return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    }
    return null;
  };
  const leftBytes = bytes(left);
  const rightBytes = bytes(right);
  if (!leftBytes || !rightBytes || leftBytes.length !== rightBytes.length) return false;
  for (let index = 0; index < leftBytes.length; index += 1) {
    if (leftBytes[index] !== rightBytes[index]) return false;
  }
  return true;
}

const VFS_MUTATION_HISTORY_LIMIT = 512;

function classifyVfsStoragePath(path) {
  if (typeof path !== "string" || !path) return "unknown";
  if (path.startsWith("/tmp/") || path.startsWith("/cache/")) return "ephemeral_cache";
  if (path === "/memory/scratchpad.txt" || path.startsWith("/scratch/")) return "working_memory";
  if (/^\/memory\/logs_\d{4}-\d{2}-\d{2}\.txt$/.test(path)) return "episodic_daily";
  if (/^\/memory\/week_\d{4}-W\d+\.txt$/.test(path)) return "episodic_weekly";
  if (path === "/memory/long_term.txt") return "long_term_journal";
  if (path === "/memory/long_term_knowledge.json" ||
      path.startsWith("/knowledge/") ||
      path.startsWith("/facts/")) return "structured_knowledge";
  if (path === "/memory/semantic_lexical_index.json") return "derived_index";
  if (path.startsWith("/artifacts/")) return "durable_epistemic_artifact";
  if (path === "/memory/artifacts.json" ||
      path === "/memory/thought_log.txt" ||
      path === "/goals/completed.txt" ||
      path.startsWith("/audits/") ||
      path.startsWith("/logs/")) return "operational_audit";
  if (path.startsWith("/memory/") || path.startsWith("/goals/")) return "other_internal";
  return "user_or_unclassified";
}

function vfsDailyLogWeekKey(path) {
  const match = typeof path === "string"
    ? path.match(/^\/memory\/logs_(\d{4}-\d{2}-\d{2})\.txt$/)
    : null;
  if (!match) return null;
  const sourceDate = new Date(match[1]);
  if (Number.isNaN(sourceDate.getTime())) return null;
  const groupingYear = sourceDate.getFullYear();
  const isoDate = new Date(Date.UTC(
    sourceDate.getFullYear(),
    sourceDate.getMonth(),
    sourceDate.getDate(),
  ));
  isoDate.setUTCDate(isoDate.getUTCDate() + 4 - (isoDate.getUTCDay() || 7));
  const yearStart = new Date(Date.UTC(isoDate.getUTCFullYear(), 0, 1));
  const weekNumber = Math.ceil(((isoDate - yearStart) / 86400000 + 1) / 7);
  return groupingYear + "-W" + weekNumber;
}

export const VFS = {
  files: new Map(), // path -> { path, type, created, modified, size, content? }
  _cacheQueue: [], // paths in LRU order
  _cacheSize: 0,
  MAX_CACHE_SIZE: 10 * 1024 * 1024, // 10MB default cache cap for contents
  _saveTimeout: null,
  _isSaving: false,
  _totalSize: 0,
  _dirtySet: new Set(),
  // Process-local bounded telemetry only. It is intentionally not persisted.
  _mutationTelemetry: [],
  _mutationSequence: 0, // Monotonic id for process-local mutation telemetry
  semanticIndex: new Map(), // path -> array of chunks { text, sdr, bloom }

  _recordMutation(operation, path, oldSize, newSize, success) {
    const oldValue = Number.isFinite(oldSize) ? Math.max(0, oldSize) : 0;
    const newValue = Number.isFinite(newSize) ? Math.max(0, newSize) : 0;
    const event = {
      sequence: ++this._mutationSequence,
      at: Date.now(),
      operation: String(operation || "unknown").slice(0, 32),
      path: typeof path === "string" ? path.slice(0, 256) : "",
      storageClass: classifyVfsStoragePath(path),
      oldSize: oldValue,
      newSize: newValue,
      deltaSize: newValue - oldValue,
      success: success === true,
    };
    this._mutationTelemetry.push(event);
    if (this._mutationTelemetry.length > VFS_MUTATION_HISTORY_LIMIT) {
      this._mutationTelemetry.splice(0, this._mutationTelemetry.length - VFS_MUTATION_HISTORY_LIMIT);
    }
    return event;
  },

  /**
   * Read-only snapshot of current VFS storage metadata and bounded recent
   * mutation telemetry. Sizes reflect the VFS accounting model (string length
   * for text and byteLength for binary), not browser storage quota usage.
   */
  getStorageDiagnostics({ topFiles = 10, recentWindowMs = 60 * 60 * 1000 } = {}) {
    const now = Date.now();
    const topLimit = Number.isFinite(topFiles)
      ? Math.min(25, Math.max(1, Math.floor(topFiles)))
      : 10;
    const windowMs = Number.isFinite(recentWindowMs)
      ? Math.min(24 * 60 * 60 * 1000, Math.max(60 * 1000, Math.floor(recentWindowMs)))
      : 60 * 60 * 1000;

    const groups = new Map();
    // Keep only the bounded largest-file view; do not duplicate metadata for
    // every VFS path during a diagnostic scan.
    const largestFileCandidates = [];
    let metadataSizeTotal = 0;
    let oldestFile = null;
    let newestFile = null;
    let dailyFiles = 0;
    let weeklyFiles = 0;
    let oldestDaily = null;
    let newestDaily = null;
    const dailyWeekGroups = new Map();
    const weeklyArchiveKeys = new Set();
    const artifactKindDefinitions = [
      { kind: "index_json", matches: path => path === "/artifacts/index.json" },
      { kind: "epistemic_brief_json", matches: path => /^\/artifacts\/epistemic_brief_[A-Za-z0-9_-]+\.json$/i.test(path) },
      { kind: "epistemic_brief_markdown", matches: path => /^\/artifacts\/epistemic_brief_[A-Za-z0-9_-]+\.md$/i.test(path) },
      { kind: "thought_text", matches: path => /^\/artifacts\/thought_\d+\.txt$/i.test(path) },
      { kind: "other", matches: () => true },
    ];
    const artifactKindGroups = new Map(artifactKindDefinitions.map(({ kind }) => [kind, {
      kind,
      fileCount: 0,
      accountedSize: 0,
      oldestModified: null,
      newestModified: null,
    }]));
    let artifactFileCount = 0;
    let artifactAccountedSize = 0;
    let oldestArtifactFile = null;
    let newestArtifactFile = null;
    const largestArtifactFiles = [];

    for (const [path, file] of this.files.entries()) {
      const storageClass = classifyVfsStoragePath(path);
      const size = Number.isFinite(file?.size) ? Math.max(0, file.size) : 0;
      const modified = Number.isFinite(file?.modified) ? file.modified : null;
      const created = Number.isFinite(file?.created) ? file.created : null;
      metadataSizeTotal += size;

      if (path.startsWith("/artifacts/")) {
        artifactFileCount++;
        artifactAccountedSize += size;
        if (modified !== null) {
          if (!oldestArtifactFile || modified < oldestArtifactFile.modified) {
            oldestArtifactFile = { path, modified };
          }
          if (!newestArtifactFile || modified > newestArtifactFile.modified) {
            newestArtifactFile = { path, modified };
          }
        }

        const kind = artifactKindDefinitions.find(definition => definition.matches(path))?.kind || "other";
        const kindGroup = artifactKindGroups.get(kind);
        kindGroup.fileCount++;
        kindGroup.accountedSize += size;
        if (modified !== null) {
          kindGroup.oldestModified = kindGroup.oldestModified === null
            ? modified : Math.min(kindGroup.oldestModified, modified);
          kindGroup.newestModified = kindGroup.newestModified === null
            ? modified : Math.max(kindGroup.newestModified, modified);
        }

        const artifactCandidate = {
          path: path.slice(0, 256),
          storageClass,
          accountedSize: size,
          created,
          modified,
          origin: typeof file?.origin === "string" ? file.origin.slice(0, 64) : null,
          isScratchpad: file?.isScratchpad === true,
          generatedBySelf: file?.generatedBySelf === true,
        };
        const insertAt = largestArtifactFiles.findIndex(existing =>
          artifactCandidate.accountedSize > existing.accountedSize ||
          (artifactCandidate.accountedSize === existing.accountedSize &&
            artifactCandidate.path.localeCompare(existing.path) < 0)
        );
        if (insertAt >= 0) {
          largestArtifactFiles.splice(insertAt, 0, artifactCandidate);
        } else if (largestArtifactFiles.length < topLimit) {
          largestArtifactFiles.push(artifactCandidate);
        }
        if (largestArtifactFiles.length > topLimit) largestArtifactFiles.pop();
      }

      let group = groups.get(storageClass);
      if (!group) {
        group = {
          storageClass,
          fileCount: 0,
          accountedSize: 0,
          oldestModified: null,
          newestModified: null,
        };
        groups.set(storageClass, group);
      }
      group.fileCount++;
      group.accountedSize += size;
      if (modified !== null) {
        group.oldestModified = group.oldestModified === null
          ? modified : Math.min(group.oldestModified, modified);
        group.newestModified = group.newestModified === null
          ? modified : Math.max(group.newestModified, modified);
        if (!oldestFile || modified < oldestFile.modified) oldestFile = { path, modified };
        if (!newestFile || modified > newestFile.modified) newestFile = { path, modified };
      }

      if (storageClass === "episodic_daily") {
        dailyFiles++;
        if (modified !== null) {
          if (!oldestDaily || modified < oldestDaily.modified) oldestDaily = { path, modified };
          if (!newestDaily || modified > newestDaily.modified) newestDaily = { path, modified };
        }
        const weekKey = vfsDailyLogWeekKey(path);
        if (weekKey) {
          let week = dailyWeekGroups.get(weekKey);
          if (!week) {
            week = {
              weekKey,
              dailyFileCount: 0,
              oldestModified: null,
              newestModified: null,
            };
            dailyWeekGroups.set(weekKey, week);
          }
          week.dailyFileCount++;
          if (modified !== null) {
            week.oldestModified = week.oldestModified === null
              ? modified : Math.min(week.oldestModified, modified);
            week.newestModified = week.newestModified === null
              ? modified : Math.max(week.newestModified, modified);
          }
        }
      } else if (storageClass === "episodic_weekly") {
        weeklyFiles++;
        const weeklyMatch = path.match(/^\/memory\/week_(\d{4}-W\d+)\.txt$/);
        if (weeklyMatch) weeklyArchiveKeys.add(weeklyMatch[1]);
      }

      const candidate = {
        path: path.slice(0, 256),
        storageClass,
        accountedSize: size,
        created,
        modified,
        origin: typeof file?.origin === "string" ? file.origin.slice(0, 64) : null,
        isScratchpad: file?.isScratchpad === true,
        generatedBySelf: file?.generatedBySelf === true,
      };
      const insertAt = largestFileCandidates.findIndex(existing =>
        candidate.accountedSize > existing.accountedSize ||
        (candidate.accountedSize === existing.accountedSize &&
          candidate.path.localeCompare(existing.path) < 0)
      );
      if (insertAt >= 0) {
        largestFileCandidates.splice(insertAt, 0, candidate);
      } else if (largestFileCandidates.length < topLimit) {
        largestFileCandidates.push(candidate);
      }
      if (largestFileCandidates.length > topLimit) largestFileCandidates.pop();
    }

    const recent = this._mutationTelemetry.filter(event => event.at >= now - windowMs);
    const mutationGroups = new Map();
    const pathMutationGroups = new Map();
    for (const event of recent) {
      let group = mutationGroups.get(event.storageClass);
      if (!group) {
        group = {
          storageClass: event.storageClass,
          eventCount: 0,
          succeeded: 0,
          rejectedOrStale: 0,
          positiveDeltaSize: 0,
          negativeDeltaSize: 0,
          operations: {},
        };
        mutationGroups.set(event.storageClass, group);
      }
      group.eventCount++;
      if (event.success) {
        group.succeeded++;
        // Only committed in-memory mutations contribute to observed growth.
        // Rejected/stale attempts retain their attempted delta for diagnostics,
        // but must not be mistaken for real storage growth.
        if (event.deltaSize > 0) group.positiveDeltaSize += event.deltaSize;
        else if (event.deltaSize < 0) group.negativeDeltaSize += Math.abs(event.deltaSize);
      } else {
        group.rejectedOrStale++;
      }
      group.operations[event.operation] = (group.operations[event.operation] || 0) + 1;

      const mutationPath = typeof event.path === "string" && event.path
        ? event.path.slice(0, 256)
        : "(unknown)";
      let pathGroup = pathMutationGroups.get(mutationPath);
      if (!pathGroup) {
        pathGroup = {
          path: mutationPath,
          storageClass: typeof event.storageClass === "string"
            ? event.storageClass
            : classifyVfsStoragePath(mutationPath),
          eventCount: 0,
          succeeded: 0,
          rejectedOrStale: 0,
          positiveDeltaSize: 0,
          negativeDeltaSize: 0,
          operations: {},
          lastMutationAt: null,
        };
        pathMutationGroups.set(mutationPath, pathGroup);
      }
      pathGroup.eventCount++;
      if (Number.isFinite(event.at)) {
        pathGroup.lastMutationAt = pathGroup.lastMutationAt === null
          ? event.at : Math.max(pathGroup.lastMutationAt, event.at);
      }
      if (event.success === true) {
        pathGroup.succeeded++;
        const deltaSize = Number.isFinite(event.deltaSize) ? event.deltaSize : 0;
        if (deltaSize > 0) pathGroup.positiveDeltaSize += deltaSize;
        else if (deltaSize < 0) pathGroup.negativeDeltaSize += Math.abs(deltaSize);
      } else {
        pathGroup.rejectedOrStale++;
      }
      const operation = String(event.operation || "unknown").slice(0, 32);
      pathGroup.operations[operation] = (pathGroup.operations[operation] || 0) + 1;
    }

    const ringEntryCount = this._mutationTelemetry.length;
    const ringCapacity = VFS_MUTATION_HISTORY_LIMIT;
    const ringSaturated = ringEntryCount >= ringCapacity;
    const ringMayBeTruncated = ringSaturated && recent.length >= ringCapacity;
    const earliestSampleAt = recent.length
      ? Math.min(...recent.map(event => event.at))
      : null;
    // A complete sample spans the entire requested window, including time
    // before its first mutation. A truncated sample can only describe the
    // retained tail beginning at the earliest surviving event.
    const observedWindowMs = recent.length
      ? (ringMayBeTruncated
        ? Math.max(1, Math.min(windowMs, now - earliestSampleAt))
        : windowMs)
      : 0;
    const recentMutationGroups = [...mutationGroups.values()].map(group => {
      const netDeltaSize = group.positiveDeltaSize - group.negativeDeltaSize;
      return {
        ...group,
        netDeltaSize,
        eventsPerMinute: observedWindowMs
          ? group.eventCount * 60_000 / observedWindowMs
          : 0,
        netDeltaPerMinute: observedWindowMs
          ? netDeltaSize * 60_000 / observedWindowMs
          : 0,
      };
    }).sort((a, b) =>
      b.eventCount - a.eventCount ||
      a.storageClass.localeCompare(b.storageClass)
    );
    const allPathMutationGroups = [...pathMutationGroups.values()].map(group => {
      const netDeltaSize = group.positiveDeltaSize - group.negativeDeltaSize;
      return {
        ...group,
        netDeltaSize,
        eventsPerMinute: observedWindowMs
          ? group.eventCount * 60_000 / observedWindowMs
          : 0,
        netDeltaPerMinute: observedWindowMs
          ? netDeltaSize * 60_000 / observedWindowMs
          : 0,
      };
    }).sort((a, b) =>
      b.eventCount - a.eventCount ||
      b.positiveDeltaSize - a.positiveDeltaSize ||
      a.path.localeCompare(b.path)
    );
    const byPath = allPathMutationGroups.slice(0, topLimit);

    const artifactDirectory = {
      pathPrefix: "/artifacts/",
      classificationBasis: "path and filename patterns only; file contents are not inspected",
      fileCount: artifactFileCount,
      accountedSize: artifactAccountedSize,
      oldestFile: oldestArtifactFile,
      newestFile: newestArtifactFile,
      byKind: [...artifactKindGroups.values()],
      largestFiles: largestArtifactFiles,
    };

    const cacheQueue = Array.isArray(this._cacheQueue) ? this._cacheQueue : [];
    let residentCacheBytes = 0;
    let residentCacheFileCount = 0;
    let metadataOnlyCacheEntryCount = 0;
    let missingCachePathCount = 0;
    for (const path of cacheQueue) {
      const file = this.files.get(path);
      if (!file) {
        missingCachePathCount++;
      } else if (file.content === null || file.content === undefined) {
        metadataOnlyCacheEntryCount++;
      } else {
        residentCacheFileCount++;
        residentCacheBytes += Number.isFinite(file.size) ? Math.max(0, file.size) : 0;
      }
    }

    const total = Number.isFinite(this._totalSize) ? this._totalSize : metadataSizeTotal;
    const capacity = VFS_MAX_BYTES;
    const contentCache = {
      queuedPathCount: cacheQueue.length,
      residentFileCount: residentCacheFileCount,
      metadataOnlyEntryCount: metadataOnlyCacheEntryCount,
      missingPathCount: missingCachePathCount,
      trackedBytes: Number.isFinite(this._cacheSize) ? this._cacheSize : 0,
      residentMetadataBytes: residentCacheBytes,
      maxBytes: Number.isFinite(this.MAX_CACHE_SIZE) ? this.MAX_CACHE_SIZE : null,
      remainingTrackedBytes: Number.isFinite(this.MAX_CACHE_SIZE)
        ? Math.max(0, this.MAX_CACHE_SIZE - this._cacheSize)
        : null,
      trackedBytesMatchResidentMetadata: this._cacheSize === residentCacheBytes,
    };
    const orderedGroups = [...groups.values()].sort((a, b) =>
      b.accountedSize - a.accountedSize ||
      a.storageClass.localeCompare(b.storageClass)
    );
    const largestFiles = largestFileCandidates;
    const dailyLogWeeks = [...dailyWeekGroups.values()]
      .map(week => ({
        ...week,
        weeklyArchiveExists: weeklyArchiveKeys.has(week.weekKey),
        belowThreeDailyFiles: week.dailyFileCount < 3,
      }))
      .sort((a, b) => a.weekKey.localeCompare(b.weekKey));

    return {
      generatedAt: now,
      source: "live VFS in-memory file metadata; does not query browser quota or IndexedDB usage",
      sizeAccounting: "string length for text; byteLength for binary",
      capacity: {
        accountedSize: total,
        metadataSizeTotal,
        maxSize: capacity,
        remainingSize: Math.max(0, capacity - total),
        utilization: capacity > 0 ? total / capacity : null,
        metadataSizeMatchesTrackedSize: total === metadataSizeTotal,
      },
      fileCount: this.files.size,
      contentCache,
      fileAge: {
        oldestModified: oldestFile,
        newestModified: newestFile,
      },
      classes: orderedGroups,
      largestFiles,
      artifactDirectory,
      episodicBacklog: {
        dailyFileCount: dailyFiles,
        weeklyFileCount: weeklyFiles,
        oldestDaily,
        newestDaily,
        dailyLogWeeks,
        weeksBelowThreeDailyFiles: dailyLogWeeks.filter(week => week.belowThreeDailyFiles).length,
        weeksWithWeeklyArchiveAndRemainingDailyFiles:
          dailyLogWeeks.filter(week => week.weeklyArchiveExists).length,
      },
      recentMutations: {
        windowMs,
        observedWindowMs,
        sampledEventCount: recent.length,
        ringEntryCount,
        ringCapacity,
        ringSaturated,
        ringMayBeTruncated,
        earliestSampleAt,
        byClass: recentMutationGroups,
        pathCount: allPathMutationGroups.length,
        omittedPathCount: Math.max(0, allPathMutationGroups.length - byPath.length),
        byPath,
      },
    };
  },

  _detectType(path) {
    const ext = path.split(".").pop().toLowerCase();
    switch (ext) {
      case "json":
        return "structured/json";
      case "csv":
        return "structured/csv";
      case "md":
      case "txt":
        return "text/plain";
      case "js":
      case "ts":
        return "code/javascript";
      case "png":
      case "jpg":
      case "jpeg":
      case "gif":
        return "image/binary";
      case "mp3":
      case "wav":
        return "audio/binary";
      case "bin":
        return "application/binary";
      default:
        return "unknown";
    }
  },

  _classifyFileOrigin(path, metadata = {}) {
    if (metadata.origin) {
      return {
        origin: metadata.origin,
        isScratchpad: metadata.isScratchpad !== undefined ? !!metadata.isScratchpad : (metadata.origin === 'self'),
        generatedBySelf: metadata.generatedBySelf !== undefined ? !!metadata.generatedBySelf : (metadata.origin === 'self')
      };
    }
    if (metadata.generatedBySelf !== undefined) {
      return {
        origin: metadata.generatedBySelf ? 'self' : 'external',
        isScratchpad: !!metadata.isScratchpad,
        generatedBySelf: !!metadata.generatedBySelf
      };
    }

    const lowerPath = path.toLowerCase();
    const isArtifactDir = lowerPath.startsWith('/artifacts/');
    const isSelfDir = lowerPath.startsWith('/scratch/') ||
                      lowerPath.startsWith('/tmp/') ||
                      lowerPath.startsWith('/cache/') ||
                      lowerPath.startsWith('/memory/') ||
                      lowerPath.startsWith('/goals/') ||
                      lowerPath.startsWith('/logs/') ||
                      lowerPath.startsWith('/audits/') ||
                      lowerPath.startsWith('/temp/');

    const isSelfName = lowerPath.includes('scratch') ||
                       lowerPath.includes('tmp') ||
                       lowerPath.includes('temp') ||
                       lowerPath.includes('self_') ||
                       lowerPath.includes('tools_audit') ||
                       lowerPath.includes('system_log') ||
                       lowerPath.endsWith('.tmp') ||
                       lowerPath.endsWith('.scratch');

    // Artifact files are self-generated internal records, but they are not scratchpad content.
    const isSelfGenerated = isSelfDir || isSelfName || isArtifactDir;

    return {
      origin: isSelfGenerated ? 'self' : 'external',
      isScratchpad: isSelfDir || lowerPath.includes('scratch') || lowerPath.includes('tmp'),
      generatedBySelf: isSelfGenerated
    };
  },

  getTotalSize() {
    return this._totalSize;
  },

  async init() {
    await VFS_IDB.init();
    await this.load();
    this.initExitHandler();

    // Create default directories/files if empty
    if (this.files.size === 0) {
      await this.write("/memory/system_log.txt", "System initialized.\n");
      await this.write(
        "/goals/active.txt",
        "Explore and understand the environment.\n",
      );
      await this.write("/cache/temp.txt", "");
      await this.write(
        "/projects/readme.md",
        "# Logic Octopus VFS\n\nThis is the internal Virtual File System.",
      );
      await this.save(); // Save initial state
    }
  },

  async load() {
    try {
      const idbMetadata = await VFS_IDB.getAllMetadata();
      if (idbMetadata.length > 0) {
        this._totalSize = 0;
        for (const m of idbMetadata) {
          this.files.set(m.path, { ...m, content: null });
          this._totalSize += m.size;
        }
      } else {
        // Fallback to legacy localStorage
        const data = typeof localStorage !== "undefined" ? localStorage.getItem("vfs_data") : null;
        if (data) {
          const entries = JSON.parse(data);
          for (const [path, f] of entries) {
            const size = f.content?.length || 0;
            this.files.set(path, { ...f, size, content: null });
            this._totalSize += size;
          }
        }
      }
    } catch (e) {
      console.error("VFS Load Error:", e);
    }
  },

  _savePromise: Promise.resolve(),

  async save() {
    if (this._dirtySet.size === 0) return; // Nothing to save

    // Queue the save operation
    this._savePromise = this._savePromise.then(async () => {
      if (this._dirtySet.size === 0) return;
      this._isSaving = true;
      const processedPaths = Array.from(this._dirtySet);
      this._dirtySet.clear();

      try {
        const toSave = [];
        const toDelete = [];

        for (const path of processedPaths) {
          const file = this.files.get(path);
          if (file && file.content !== null) {
            toSave.push([path, { ...file }]);
          } else if (!file) {
            toDelete.push(path);
          }
        }

        if (toSave.length > 0) {
          await VFS_IDB.writeMany(toSave);
        }
        if (toDelete.length > 0) {
          for (const p of toDelete) {
            await VFS_IDB.delete(p);
          }
        }

      } catch (e) {
        console.error("VFS Save Error:", e);
        if (typeof window !== "undefined" && window.UI) window.UI.log("ERR", "VFS Save Failed");
        // Restore failed paths back to dirty set
        for (const path of processedPaths) {
          this._dirtySet.add(path);
        }
      } finally {
        this._isSaving = false;
      }
    });

    return this._savePromise;
  },

  /**
   * Commit selected in-memory VFS paths to IndexedDB and verify them by reading
   * the committed records back from the IndexedDB object store.
   *
   * This operation is serialized with the existing save queue and acquires
   * per-path locks in deterministic order. Ordinary save() semantics remain unchanged.
   *
   * @param {string[]} paths
   * @returns {Promise<{status:"COMMITTED",storage:"INDEXEDDB",paths:string[],count:number}>}
   */
  async commitPathsToIndexedDB(paths) {
    if (!Array.isArray(paths) || paths.length === 0 ||
        paths.some((path) => typeof path !== "string" || !path)) {
      const error = new TypeError("commitPathsToIndexedDB requires a non-empty array of paths");
      error.code = "VFS_INVALID_COMMIT_PATHS";
      throw error;
    }
    const uniquePaths = Array.from(new Set(paths));
    let failure = null;

    const operation = async () => {
      const releases = [];
      this._isSaving = true;
      try {
        for (const path of [...uniquePaths].sort()) {
          releases.push(await this._acquireLock(path));
        }

        const entries = uniquePaths.map((path) => {
          const file = this.files.get(path);
          if (!file || file.content === null || file.content === undefined) {
            const error = new Error("VFS path is missing or has no loaded content: " + path);
            error.code = "VFS_COMMIT_PATH_NOT_AVAILABLE";
            throw error;
          }
          return [path, { ...file }];
        });

        const transactionResult = await VFS_IDB.commitManyToIndexedDB(entries);
        if (!transactionResult?.committed || transactionResult.storage !== "INDEXEDDB") {
          const error = new Error("IndexedDB transaction did not confirm a commit");
          error.code = "VFS_INDEXEDDB_COMMIT_UNCONFIRMED";
          throw error;
        }

        for (const [path, fileData] of entries) {
          const persisted = await VFS_IDB.readCommittedFromIndexedDB(path);
          if (!persisted ||
              persisted.path !== path ||
              persisted.modified !== fileData.modified ||
              !sameVfsContent(persisted.content, fileData.content)) {
            const error = new Error("IndexedDB read-back verification failed for " + path);
            error.code = "VFS_INDEXEDDB_VERIFICATION_FAILED";
            throw error;
          }
        }

        for (const path of uniquePaths) this._dirtySet.delete(path);
        return {
          status: "COMMITTED",
          storage: "INDEXEDDB",
          paths: [...uniquePaths],
          count: uniquePaths.length
        };
      } catch (error) {
        failure = error;
        for (const path of uniquePaths) {
          if (this.files.has(path)) this._dirtySet.add(path);
        }
        throw error;
      } finally {
        this._isSaving = false;
        for (const release of releases.reverse()) {
          try { release(); } catch (_) {}
        }
      }
    };

    // Keep the shared queue healthy after a rejected strict commit, while
    // returning the original rejection to this caller.
    const queued = this._savePromise.catch(() => {}).then(operation);
    this._savePromise = queued.catch(() => {});
    try {
      return await queued;
    } catch (error) {
      if (failure && error !== failure) throw failure;
      throw error;
    }
  },

  scheduleSave() {
    if (this._saveTimeout) clearTimeout(this._saveTimeout);
    this._saveTimeout = setTimeout(() => this.save(), 2000);
  },

  initExitHandler() {
    if (typeof window !== "undefined") {
      window.addEventListener("beforeunload", () => {
        // We can't do much async here, and localStorage is too small for backup.
        // Relying on scheduleSave and periodic saves.
      });
    }
  },

  _locks: new Map(), // path -> Promise (the current lock)

  async _acquireLock(path) {
    const currentLock = this._locks.get(path) || Promise.resolve();
    let resolveNext;
    const nextLock = new Promise((resolve) => {
      resolveNext = resolve;
    });
    this._locks.set(path, nextLock);

    await currentLock;
    return () => {
      resolveNext();
      if (this._locks.get(path) === nextLock) {
        this._locks.delete(path);
      }
    };
  },

  async write(path, content, metadata = {}) {
    const release = await this._acquireLock(path);
    try {
      const oldFile = this.files.get(path);
      const oldSize = oldFile ? oldFile.size : 0;
      const newSize = content?.byteLength ?? content?.length ?? 0;

      if (this._totalSize - oldSize + newSize > VFS_MAX_BYTES) {
        this._recordMutation("write", path, oldSize, newSize, false);
        if (typeof bus !== "undefined")
          bus.emit("SYS_LOG", {
            type: "WARN",
            msg: `VFS storage limit reached. Write to ${path} blocked. Run memory condensation.`,
          });
        return false;
      }
      const now = Date.now();
      const exists = !!oldFile;

      const originInfo = this._classifyFileOrigin(path, metadata);

      const fileData = {
        path,
        content,
        size: newSize,
        type: this._detectType(path),
        created: exists ? oldFile.created : now,
        modified: now,
        origin: originInfo.origin,
        isScratchpad: originInfo.isScratchpad,
        generatedBySelf: originInfo.generatedBySelf,
        digested: metadata.digested || false,
        digestedAt: metadata.digestedAt || null,
      };

      // Clean up previous semantic index chunks and SDRs
      this._cleanSemanticIndex(path);

      // Only index user knowledge documents; exclude scratchpad, system logs, cache, and internal files
      const isInternalPath =
        path.startsWith("/memory/") ||
        path.startsWith("/scratch/") ||
        path.startsWith("/cache/") ||
        path.startsWith("/tmp/") ||
        path.startsWith("/logs/") ||
        path.startsWith("/audits/") ||
        path.startsWith("/goals/") ||
        originInfo.isScratchpad ||
        originInfo.generatedBySelf;

      if (!isInternalPath && typeof content === 'string' && fileData.type.startsWith('text')) {
        this._scheduleSemanticIndex(path, content);
      }

      this.files.set(path, fileData);
      this._totalSize = this._totalSize - oldSize + newSize;

      // Update cache
      this._addToCache(path, newSize, oldSize);

      this._dirtySet.add(path);
      this.scheduleSave();
      if (typeof bus !== "undefined") {
        bus.emit("VFS_FILE_WRITTEN", {
          path,
          content,
          size: newSize,
          type: fileData.type,
          origin: fileData.origin,
          isScratchpad: fileData.isScratchpad,
          generatedBySelf: fileData.generatedBySelf,
        });
      }
      this._recordMutation("write", path, oldSize, newSize, true);
      return true;
    } finally {
      release();
    }
  },

  /**
   * Replace a file only if it still matches the exact snapshot the caller read.
   * The comparison and mutation happen under the same per-path lock, so a
   * concurrent append cannot be overwritten between the check and the write.
   *
   * @param {string} path
   * @param {{modified:number,size:number,content:any}} expected
   * @param {string|ArrayBuffer|ArrayBufferView} content
   * @param {object} [metadata]
   * @returns {Promise<boolean>} false when the path changed or the write is rejected
   */
  async writeIfUnchanged(path, expected, content, metadata = {}) {
    if (typeof path !== "string" || !path ||
        !expected || typeof expected !== "object" ||
        !Number.isFinite(expected.modified) ||
        !Number.isFinite(expected.size) ||
        !Object.prototype.hasOwnProperty.call(expected, "content")) {
      throw new TypeError("writeIfUnchanged requires a path and exact file snapshot");
    }

    const release = await this._acquireLock(path);
    try {
      const oldFile = this.files.get(path);
      const attemptedSize = content?.byteLength ?? content?.length ?? 0;
      if (!oldFile ||
          oldFile.modified !== expected.modified ||
          oldFile.size !== expected.size ||
          !sameVfsContent(oldFile.content, expected.content)) {
        this._recordMutation(
          "conditional_replace",
          path,
          Number.isFinite(oldFile?.size) ? oldFile.size : 0,
          attemptedSize,
          false,
        );
        return false;
      }

      const oldSize = oldFile.size;
      const newSize = attemptedSize;
      if (this._totalSize - oldSize + newSize > VFS_MAX_BYTES) {
        this._recordMutation("conditional_replace", path, oldSize, newSize, false);
        if (typeof bus !== "undefined") {
          bus.emit("SYS_LOG", {
            type: "WARN",
            msg: `VFS storage limit reached. Conditional write to ${path} blocked.`,
          });
        }
        return false;
      }

      const now = Date.now();
      const originInfo = this._classifyFileOrigin(path, metadata);
      const fileData = {
        path,
        content,
        size: newSize,
        type: this._detectType(path),
        created: oldFile.created,
        modified: now,
        origin: originInfo.origin,
        isScratchpad: originInfo.isScratchpad,
        generatedBySelf: originInfo.generatedBySelf,
        digested: metadata.digested || false,
        digestedAt: metadata.digestedAt || null,
      };

      this._cleanSemanticIndex(path);
      const isInternalPath =
        path.startsWith("/memory/") ||
        path.startsWith("/scratch/") ||
        path.startsWith("/cache/") ||
        path.startsWith("/tmp/") ||
        path.startsWith("/logs/") ||
        path.startsWith("/audits/") ||
        path.startsWith("/goals/") ||
        originInfo.isScratchpad ||
        originInfo.generatedBySelf;

      if (!isInternalPath && typeof content === "string" && fileData.type.startsWith("text")) {
        this._scheduleSemanticIndex(path, content);
      }

      this.files.set(path, fileData);
      this._totalSize = this._totalSize - oldSize + newSize;
      this._addToCache(path, newSize, oldSize);
      this._dirtySet.add(path);
      this.scheduleSave();
      if (typeof bus !== "undefined") {
        bus.emit("VFS_FILE_WRITTEN", {
          path,
          content,
          size: newSize,
          type: fileData.type,
          origin: fileData.origin,
          isScratchpad: fileData.isScratchpad,
          generatedBySelf: fileData.generatedBySelf,
        });
      }
      this._recordMutation("conditional_replace", path, oldSize, newSize, true);
      return true;
    } finally {
      release();
    }
  },

  _cleanSemanticIndex(path) {
    const oldChunks = this.semanticIndex.get(path);
    if (oldChunks && Array.isArray(oldChunks)) {
      for (const c of oldChunks) {
        if (c && c.sdr) SDR.release(c.sdr);
      }
    }
    this.semanticIndex.delete(path);
  },

  _scheduleSemanticIndex(path, content) {
    // Non-blocking asynchronous incremental semantic indexing
    const MAX_INDEXED_CHUNKS = 128;
    const sentences = content.split(/(?<=[.!?\n])\s+/);
    const validSentences = [];
    for (let s of sentences) {
      s = s.trim();
      if (s.length >= 8 && s.length <= 1200) {
        validSentences.push(s);
        if (validSentences.length >= MAX_INDEXED_CHUNKS) break;
      }
    }

    if (validSentences.length === 0) return;

    // Small files can be indexed immediately; larger files sliced across microtasks
    if (validSentences.length <= 16) {
      const chunks = [];
      for (const s of validSentences) {
        const sdr = SDR.simHash(s);
        const bloom = new BloomFilter(512);
        const words = Sys.tokenize(s);
        for (const w of words) if (w.length > 2) bloom.add(w);
        chunks.push({ text: s, sdr, bloom });
      }
      this.semanticIndex.set(path, chunks);
      return;
    }

    // Cooperative background indexing slicing
    const chunks = [];
    let idx = 0;
    const BATCH_SIZE = 12;

    const processSlice = () => {
      // Ensure file wasn't deleted while indexing
      if (!this.files.has(path)) {
        for (const c of chunks) {
          if (c && c.sdr) SDR.release(c.sdr);
        }
        return;
      }

      const end = Math.min(idx + BATCH_SIZE, validSentences.length);
      for (let i = idx; i < end; i++) {
        const s = validSentences[i];
        const sdr = SDR.simHash(s);
        const bloom = new BloomFilter(512);
        const words = Sys.tokenize(s);
        for (const w of words) if (w.length > 2) bloom.add(w);
        chunks.push({ text: s, sdr, bloom });
      }
      idx = end;

      if (idx < validSentences.length) {
        if (typeof MessageChannel !== "undefined") {
          const ch = new MessageChannel();
          ch.port1.onmessage = () => processSlice();
          ch.port2.postMessage(null);
        } else {
          setTimeout(processSlice, 0);
        }
      } else {
        this.semanticIndex.set(path, chunks);
      }
    };

    processSlice();
  },

  async retrieve(query, topK = 5) {
    const qSdr = SDR.simHash(query);
    const qWords = Sys.tokenize(query).filter(w => w.length > 2);
    const results = [];
    for(const [path, chunks] of this.semanticIndex.entries()) {
      for(const chunk of chunks) {
        let bloomScore = 0;
        for(const w of qWords) {
          if(chunk.bloom.has(w)) bloomScore++;
        }
        const sim = qSdr.hybridSimilarity(chunk.sdr);
        const totalScore = sim + (bloomScore / Math.max(1, qWords.length));
        if(totalScore > 0.3) {
          results.push({ path, text: chunk.text, score: totalScore });
        }
      }
    }
    results.sort((a,b) => b.score - a.score);
    SDR.release(qSdr);
    return results.slice(0, topK);
  },

  bitapSearch(text, pattern) {
    const m = pattern.length;
    if (m === 0) return text;
    if (m > 31) return text.includes(pattern) ? text : null;
    const patternMask = new Uint32Array(256);
    patternMask.fill(~0);
    for (let i = 0; i < m; ++i) patternMask[pattern.charCodeAt(i)] &= ~(1 << i);
    let R = ~1;
    for (let i = 0; i < text.length; ++i) {
      R |= patternMask[text.charCodeAt(i)];
      R <<= 1;
      if ((R & (1 << m)) === 0) return text.substring(Math.max(0, i - m + 1), i + 1);
    }
    return null;
  },

  myersBitParallelLevenshtein256(text, pattern, maxErrors=2) {
     // A bit-parallel approximate string matcher (simplified bitap with errors)
     const m = pattern.length;
     if (m === 0) return true;
     if (m > 31) return text.includes(pattern);
     const peq = new Uint32Array(256);
     for (let i = 0; i < m; i++) peq[pattern.charCodeAt(i)] |= (1 << i);
     let Pv = ~0 >>> 0, Mv = 0;
     let score = m;
     for (let i = 0; i < text.length; i++) {
         let Eq = peq[text.charCodeAt(i)];
         let Xv = Eq | Mv;
         let Xh = (((Eq & Pv) + Pv) ^ Pv) | Eq;
         let Ph = Mv | ~(Xh | Pv);
         let Mh = Pv & Xh;
         if ((Ph & (1 << (m - 1))) !== 0) score++;
         else if ((Mh & (1 << (m - 1))) !== 0) score--;
         Ph <<= 1; Mh <<= 1;
         Pv = Mh | ~(Xv | Ph);
         Mv = Ph & Xv;
         if (score <= maxErrors) return true;
     }
     return false;
  },

  shiftOrSearch(text, pattern) {
     return this.bitapSearch(text, pattern);
  },

  _addToCache(path, size, previousSize = null) {
    // Remove from queue if already there. If a resident file is being
    // replaced, account for the difference between its previous and new size.
    const idx = this._cacheQueue.indexOf(path);
    if (idx !== -1) {
      this._cacheQueue.splice(idx, 1);
      if (Number.isFinite(previousSize)) {
        this._cacheSize += size - previousSize;
      }
    } else {
      this._cacheSize += size;
    }
    this._cacheQueue.push(path);

    // Evict if over limit
    let attempts = this._cacheQueue.length;
    while (
      this._cacheSize > this.MAX_CACHE_SIZE &&
      this._cacheQueue.length > 1 &&
      attempts > 0
    ) {
      attempts--;
      const oldestPath = this._cacheQueue.shift();
      if (oldestPath === path) {
        // Don't evict the one we just added if it's the only one
        this._cacheQueue.push(oldestPath);
        break;
      }
      if (this._dirtySet.has(oldestPath)) {
        // If it's dirty, don't evict it yet. Re-queue it to the end.
        this._cacheQueue.push(oldestPath);
        continue;
      }
      const oldestFile = this.files.get(oldestPath);
      if (oldestFile) {
        this._cacheSize -= oldestFile.size;
        oldestFile.content = null;
      }
    }
  },

  async read(path) {
    const file = this.files.get(path);
    if (!file) return null;

    if (file.content === null) {
      // Load from IDB
      const data = await VFS_IDB.read(path);
      if (this.files.get(path) === file && data) {
        file.content = data.content;
        this._addToCache(path, file.size);
      }
    } else {
      // Update LRU
      this._addToCache(path, 0); // size 0 because it's already accounted for
    }

    const currentFile = this.files.get(path);
    return currentFile ? currentFile.content : null;
  },

  /**
   * Append content while holding the path lock. An optional line-retention
   * policy keeps operational append-only logs bounded without a read/replace
   * race between concurrent writers.
   *
   * retentionPolicy.maxEntries counts complete newline-delimited records;
   * retentionPolicy.maxChars uses the same string-length accounting as VFS.
   */
  async append(path, content, metadata = {}) {
    const release = await this._acquireLock(path);
    try {
      const current = await this.read(path);
      let newContent;
      if (current instanceof ArrayBuffer || content instanceof ArrayBuffer) {
        newContent = current !== null ? current + content : content;
      } else {
        newContent = current !== null ? current + content : content;
      }

      const oldFile = this.files.get(path);
      const oldSize = oldFile ? oldFile.size : 0;
      const proposedSize = newContent?.byteLength ?? newContent?.length ?? 0;
      const retentionPolicy = metadata?.retentionPolicy;

      if (retentionPolicy !== undefined && retentionPolicy !== null) {
        const { maxEntries, maxChars } = retentionPolicy;
        if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 ||
            !Number.isSafeInteger(maxChars) || maxChars < 1 ||
            maxEntries > 100000 || maxChars > 10 * 1024 * 1024) {
          throw new TypeError("VFS append retentionPolicy requires bounded positive maxEntries and maxChars");
        }
        if (typeof newContent !== "string") {
          throw new TypeError("VFS append retentionPolicy supports text content only");
        }

        const lineEnding = newContent.includes("\r\n") ? "\r\n" : "\n";
        const hasTrailingLineEnding = /(?:\r\n|\n)$/.test(newContent);
        const records = newContent.split(/\r?\n/);
        if (hasTrailingLineEnding) records.pop();

        // Preserve complete newest records. Never cut a record in the middle.
        if (records.length > maxEntries) {
          records.splice(0, records.length - maxEntries);
        }
        const retainedLength = () =>
          records.join(lineEnding).length +
          (hasTrailingLineEnding && records.length > 0 ? lineEnding.length : 0);
        while (records.length > 1 && retainedLength() > maxChars) {
          records.shift();
        }
        if (retainedLength() > maxChars) {
          this._recordMutation("append", path, oldSize, proposedSize, false);
          if (typeof bus !== "undefined") {
            bus.emit("SYS_LOG", {
              type: "WARN",
              msg: "Bounded append to " + path + " rejected: the newest complete record exceeds its retention character budget.",
            });
          }
          return false;
        }
        newContent = records.join(lineEnding) +
          (hasTrailingLineEnding && records.length > 0 ? lineEnding : "");
      }

      const newSize = newContent?.byteLength ?? newContent?.length ?? 0;

      if (this._totalSize - oldSize + newSize > VFS_MAX_BYTES) {
        this._recordMutation("append", path, oldSize, newSize, false);
        if (typeof bus !== "undefined")
          bus.emit("SYS_LOG", {
            type: "WARN",
            msg: `VFS storage limit reached. Write to ${path} blocked. Run memory condensation.`,
          });
        return false;
      }
      const now = Date.now();
      const exists = !!oldFile;

      const originInfo = this._classifyFileOrigin(path, metadata);

      const fileData = {
        path,
        content: newContent,
        size: newSize,
        type: this._detectType(path),
        created: exists ? oldFile.created : now,
        modified: now,
        origin: originInfo.origin,
        isScratchpad: originInfo.isScratchpad,
        generatedBySelf: originInfo.generatedBySelf,
      };

      this.files.set(path, fileData);
      this._totalSize = this._totalSize - oldSize + newSize;

      this._addToCache(path, newSize, oldSize);
      this._dirtySet.add(path);
      this.scheduleSave();

      if (typeof bus !== "undefined") {
        bus.emit("VFS_FILE_WRITTEN", {
          path,
          content: newContent,
          size: newSize,
          type: fileData.type,
          origin: fileData.origin,
          isScratchpad: fileData.isScratchpad,
          generatedBySelf: fileData.generatedBySelf,
        });
      }
      this._recordMutation("append", path, oldSize, newSize, true);
      return true;
    } finally {
      release();
    }
  },

  /**
   * Delete a file only when it is still the exact snapshot the caller inspected.
   * This prevents a concurrent append from being erased after a replacement
   * archive was committed.
   *
   * @param {string} path
   * @param {{modified:number,size:number,content:any}} expected
   * @returns {Promise<boolean>} false when the path changed or no longer exists
   */
  async deleteIfUnchanged(path, expected) {
    if (typeof path !== "string" || !path ||
        !expected || typeof expected !== "object") {
      throw new TypeError("deleteIfUnchanged requires a path and exact file snapshot");
    }
    const result = await this.deleteManyIfUnchanged([{
      path,
      modified: expected.modified,
      size: expected.size,
      content: expected.content,
    }]);
    return Array.isArray(result?.deleted) && result.deleted.includes(path);
  },

  /**
   * Delete a set of files only when every file still matches its inspected
   * snapshot. All path locks are acquired in lexical order, so a concurrent
   * append either completes before validation (and prevents deletion) or waits
   * until the whole batch has been retired.
   *
   * @param {Array<{path:string,modified:number,size:number,content:any}>} snapshots
   * @returns {Promise<{deleted:string[],retained:string[]}>}
   */
  async deleteManyIfUnchanged(snapshots) {
    if (!Array.isArray(snapshots) || snapshots.length === 0) {
      throw new TypeError("deleteManyIfUnchanged requires a non-empty snapshot array");
    }
    const seen = new Set();
    for (const snapshot of snapshots) {
      if (!snapshot || typeof snapshot.path !== "string" || !snapshot.path ||
          !Number.isFinite(snapshot.modified) || !Number.isFinite(snapshot.size) ||
          !Object.prototype.hasOwnProperty.call(snapshot, "content") ||
          seen.has(snapshot.path)) {
        throw new TypeError("deleteManyIfUnchanged requires unique exact file snapshots");
      }
      seen.add(snapshot.path);
    }

    const ordered = [...snapshots].sort((a, b) => a.path.localeCompare(b.path));
    const releases = [];
    try {
      for (const snapshot of ordered) {
        releases.push(await this._acquireLock(snapshot.path));
      }

      const retained = [];
      for (const snapshot of snapshots) {
        const file = this.files.get(snapshot.path);
        if (!file ||
            file.modified !== snapshot.modified ||
            file.size !== snapshot.size ||
            !sameVfsContent(file.content, snapshot.content)) {
          retained.push(snapshot.path);
        }
      }
      if (retained.length > 0) {
        for (const snapshot of snapshots) {
          const file = this.files.get(snapshot.path);
          this._recordMutation(
            "conditional_delete",
            snapshot.path,
            Number.isFinite(file?.size) ? file.size : snapshot.size,
            0,
            false,
          );
        }
        return { deleted: [], retained };
      }

      const deleted = [];
      for (const snapshot of snapshots) {
        const path = snapshot.path;
        const file = this.files.get(path);
        if (!file || !this.files.delete(path)) {
          // All locks are held, so reaching this branch indicates an internal
          // inconsistency. Do not proceed with a partial retirement.
          throw new Error("VFS snapshot changed while all deletion locks were held: " + path);
        }
        this._totalSize = Math.max(0, this._totalSize - file.size);
        const cacheIndex = this._cacheQueue.indexOf(path);
        if (cacheIndex !== -1) {
          this._cacheQueue.splice(cacheIndex, 1);
          this._cacheSize = Math.max(0, this._cacheSize - file.size);
        }
        this._cleanSemanticIndex(path);
        this._dirtySet.add(path);
        this._recordMutation("conditional_delete", path, file.size, 0, true);
        deleted.push(path);
      }

      if (deleted.length > 0) this.scheduleSave();
      return { deleted, retained: [] };
    } finally {
      for (const release of releases.reverse()) {
        try { release(); } catch (_) {}
      }
    }
  },

  async delete(path) {
    let deletedAny = false;
    if (path.endsWith("/")) {
      // Delete all files in directory
      const toDelete = [];
      for (const [key, file] of this.files.entries()) {
        if (key.startsWith(path)) {
          toDelete.push({ key, size: file.size });
        }
      }
      for (const item of toDelete) {
        const release = await this._acquireLock(item.key);
        try {
          if (this.files.delete(item.key)) {
            this._totalSize -= item.size;
            // Remove from cache
            const idx = this._cacheQueue.indexOf(item.key);
            if (idx !== -1) {
              this._cacheQueue.splice(idx, 1);
              this._cacheSize -= item.size;
            }
            this._cleanSemanticIndex(item.key);
            this._dirtySet.add(item.key);
            this._recordMutation("delete", item.key, item.size, 0, true);
            deletedAny = true;
          }
        } finally {
          release();
        }
      }
    } else {
      // Delete single file
      const release = await this._acquireLock(path);
      try {
        const file = this.files.get(path);
        if (file) {
          const size = file.size;
          deletedAny = this.files.delete(path);
          if (deletedAny) {
            this._totalSize -= size;
            // Remove from cache
            const idx = this._cacheQueue.indexOf(path);
            if (idx !== -1) {
              this._cacheQueue.splice(idx, 1);
              this._cacheSize -= size;
            }
            this._cleanSemanticIndex(path);
            this._dirtySet.add(path);
            this._recordMutation("delete", path, size, 0, true);
          }
        }
      } finally {
        release();
      }
    }

    if (deletedAny) {
      this.scheduleSave();
    }
    return deletedAny;
  },

  list(prefix = "/") {
    const results = [];
    for (const path of this.files.keys()) {
      if (path.startsWith(prefix)) {
        results.push(path);
      }
    }
    return results.sort();
  },

  async search(query) {
    const results = [];
    const q = query.toLowerCase();
    for (const [path, file] of this.files.entries()) {
      const content = await this.read(path);
      if (content && content.toLowerCase().includes(q)) {
        // Extract a snippet
        const idx = content.toLowerCase().indexOf(q);
        const start = Math.max(0, idx - 40);
        const end = Math.min(content.length, idx + query.length + 40);
        let snippet = content.substring(start, end).replace(/\n/g, " ");
        if (start > 0) snippet = "..." + snippet;
        if (end < content.length) snippet = snippet + "...";

        results.push({ path, snippet });
      }
    }
    return results;
  },

  getDir(path) {
    if (!path.endsWith("/")) path += "/";
    const contents = [];
    const seen = new Set();

    for (const key of this.files.keys()) {
      if (key.startsWith(path)) {
        const sub = key.slice(path.length);
        const slashIdx = sub.indexOf("/");

        if (slashIdx === -1) {
          // File
          contents.push({
            type: "file",
            name: sub,
            path: key,
            meta: this.files.get(key),
          });
        } else {
          // Directory
          const dirName = sub.slice(0, slashIdx);
          if (!seen.has(dirName)) {
            seen.add(dirName);
            contents.push({
              type: "dir",
              name: dirName,
              path: path + dirName + "/",
            });
          }
        }
      }
    }
    return contents.sort((a, b) => {
      if (a.type !== b.type) return a.type === "dir" ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  },

  async exportArchive(path) {
    let JSZipLib = typeof window !== "undefined" ? window.JSZip : null;
    if (!JSZipLib) {
      try {
        const mod = await import("jszip");
        JSZipLib = mod.default || mod;
      } catch (e) {
        throw new Error("JSZip library unavailable");
      }
    }
    const zip = new JSZipLib();

    // If path is a file
    if (this.files.has(path)) {
      const content = await this.read(path);
      zip.file(path.split("/").pop(), content);
    } else {
      // If path is a directory (or root)
      if (!path.endsWith("/")) path += "/";
      for (const [key, file] of this.files.entries()) {
        if (key.startsWith(path)) {
          const relPath = key.slice(path.length);
          const content = await this.read(key);
          zip.file(relPath, content);
        }
      }
    }

    return await zip.generateAsync({ type: "blob" });
  },
};
