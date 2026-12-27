import { VFS } from "../vfs.js";
import { bus } from "../bus.js";
import { Sys } from "../utils.js";
import { NaturalLanguageSynthesizer } from "./NaturalLanguageSynthesizer.js";

/**
 * ThoughtLogger
 * 
 * Centralized, Memory-Efficient FIFO Thought Logging & Trend Analysis Engine.
 * 
 * Key Principles:
 * 1. Single Unified Thought Log (/memory/thought_log.txt):
 *    - Replaces wasteful individual thought files in /artifacts/ with a single FIFO rolling log.
 *    - Strictly enforces a maximum of 1,000 thoughts and 2,048 characters per entry (FIFO pruning) to prevent memory bloat.
 * 2. Self-Reasoning Scratchpad (/memory/scratchpad.txt):
 *    - Maintained as the dedicated, clean file for active trains of thought and chain-of-thought self-reasoning.
 *    - Automatically pruned and compacted via FIFO principles, with each entry capped at 2,048 characters.
 * 3. Thought Trend Analysis & Self-Aware Conclusions:
 *    - Analyzes the recent rolling window of 1,000 thoughts for topic frequency, cognitive momentum,
 *      and semantic coherence, synthesizing articulate conclusions regarding the agent's mental trajectory.
 * 4. Automatic Legacy Artifact Cleanup:
 *    - Cleans up legacy /artifacts/thought_*.txt files from VFS, migrating their contents into the unified log.
 */
export class ThoughtLogger {
  static LOG_PATH = "/memory/thought_log.txt";
  static SCRATCHPAD_PATH = "/memory/scratchpad.txt";
  static MAX_THOUGHTS = 1000;
  static MAX_THOUGHT_CHARS = 2048;
  static MAX_SCRATCHPAD_LINES = 100;
  static MAX_SCRATCHPAD_CHARS = 2048;
  static _thoughtQueue = Promise.resolve();
  static _scratchpadQueue = Promise.resolve();

  /**
   * Non-blocking telemetry & unified thought log dispatcher used across cognitive modules.
   * Emits lightweight bus telemetry and queues FIFO VFS logging asynchronously.
   * @param {string} [source="AUTONOMOUS"] Originating module tag
   * @param {string} msg Thought or telemetry message
   * @param {string} [category="cognition"] Log stream category
   */
  static log(source = "AUTONOMOUS", msg = "", category = "cognition") {
    if (!msg || typeof msg !== "string" || msg.trim().length === 0) return;
    const tag = String(source || "AUTONOMOUS").toUpperCase();
    const clean = msg.trim();
    try {
      bus.emit("SYS_LOG", { type: tag, msg: clean, category });
    } catch (e) {}
    this.appendThought(clean, tag).catch(() => {});
  }

  /**
   * Appends a thought to the unified thought log using a FIFO rolling window of 1,000 thoughts.
   * Serialized via internal promise queue to prevent concurrent read-modify-write clobbering.
   * @param {string} thought Thought text or synthesized sentence
   * @param {string} [source="AUTONOMOUS"] Originating cognitive module or context
   * @returns {Promise<boolean>} Success status
   */
  static appendThought(thought, source = "AUTONOMOUS") {
    if (!thought || typeof thought !== "string" || thought.trim().length === 0) {
      return Promise.resolve(false);
    }

    const normalizedText = thought.trim().replace(/\r?\n/g, " ");
    const truncationMarker = " [truncated]";
    const cleanText = normalizedText.length > this.MAX_THOUGHT_CHARS
      ? normalizedText.slice(0, Math.max(0, this.MAX_THOUGHT_CHARS - truncationMarker.length)) + truncationMarker
      : normalizedText;
    const timeStr = new Date().toISOString();
    const entry = `[${timeStr}] [${source}] ${cleanText}`;

    this._thoughtQueue = (this._thoughtQueue || Promise.resolve()).then(async () => {
      try {
        let content = (await VFS.read(this.LOG_PATH)) || "";
        let lines = content.split("\n").filter((l) => l.trim().length > 0);

        lines.push(entry);

        // FIFO Pruning: Keep only the last MAX_THOUGHTS (1,000)
        if (lines.length > this.MAX_THOUGHTS) {
          lines = lines.slice(-this.MAX_THOUGHTS);
        }

        return (await VFS.write(this.LOG_PATH, lines.join("\n") + "\n")) === true;
      } catch (err) {
        console.error("ThoughtLogger append error:", err);
        return false;
      }
    });

    return this._thoughtQueue;
  }

  /**
   * Appends a self-reasoning step to the /memory/scratchpad.txt file with FIFO pruning.
   * Serialized via internal promise queue to prevent concurrent read-modify-write clobbering.
   * @param {string} step Reasoning step or chain-of-thought statement
   * @returns {Promise<boolean>}
   */
  static appendScratchpad(step) {
    if (!step || typeof step !== "string" || step.trim().length === 0) {
      return Promise.resolve(false);
    }

    const normalizedStep = step.trim().replace(/\r?\n/g, " ");
    const truncationMarker = " [truncated]";
    const cleanStep = normalizedStep.length > this.MAX_SCRATCHPAD_CHARS
      ? normalizedStep.slice(0, Math.max(0, this.MAX_SCRATCHPAD_CHARS - truncationMarker.length)) + truncationMarker
      : normalizedStep;
    const timeStr = new Date().toISOString();
    const entry = `[${timeStr}] ${cleanStep}`;

    this._scratchpadQueue = this._scratchpadQueue.then(async () => {
      try {
        let content = (await VFS.read(this.SCRATCHPAD_PATH)) || "";
        let lines = content.split("\n").filter((l) => l.trim().length > 0);

        lines.push(entry);

        // FIFO Pruning: Keep only active context (last MAX_SCRATCHPAD_LINES)
        if (lines.length > this.MAX_SCRATCHPAD_LINES) {
          lines = lines.slice(-this.MAX_SCRATCHPAD_LINES);
        }

        return (await VFS.write(this.SCRATCHPAD_PATH, lines.join("\n") + "\n")) === true;
      } catch (err) {
        console.error("ThoughtLogger scratchpad append error:", err);
        return false;
      }
    });

    return this._scratchpadQueue;
  }

  static LEGACY_MIGRATION_MANIFEST_PATH = "/memory/legacy_thought_migrations.json";
  static MAX_PENDING_LEGACY_MIGRATIONS = 500;
  static LEGACY_MIGRATION_CHUNK_CHARS = 1400;

  static _legacyContentFingerprint(filePath, modified, size, content) {
    const input = JSON.stringify([filePath, modified, size, content]);
    let first = 2166136261;
    let second = 0x9e3779b9;
    for (let index = 0; index < input.length; index++) {
      const code = input.charCodeAt(index);
      first = Math.imul(first ^ code, 16777619) >>> 0;
      second = Math.imul(second ^ code, 2246822519) >>> 0;
    }
    return first.toString(16).padStart(8, "0") + second.toString(16).padStart(8, "0");
  }

  static _makeLegacyMigrationChunks(filePath, key, content) {
    const encoded = JSON.stringify(content).slice(1, -1);
    const segments = [];
    for (let offset = 0; offset < encoded.length; offset += this.LEGACY_MIGRATION_CHUNK_CHARS) {
      segments.push(encoded.slice(offset, offset + this.LEGACY_MIGRATION_CHUNK_CHARS));
    }
    if (segments.length === 0) segments.push("");
    if (segments.length > this.MAX_THOUGHTS) return null;
    return segments.map((segment, index) => {
      const marker = `[LEGACY_MIGRATION id=${key} part=${index + 1}/${segments.length} path=${filePath}]`;
      return { marker, line: marker + " " + segment };
    });
  }

  static async _withThoughtQueue(operation) {
    this._thoughtQueue = (this._thoughtQueue || Promise.resolve()).then(async () => {
      try {
        return await operation();
      } catch (error) {
        console.error("ThoughtLogger queued migration error:", error);
        return false;
      }
    });
    return this._thoughtQueue;
  }

  static async _persistLegacyMigration(filePath, snapshot, key, chunks) {
    return this._withThoughtQueue(async () => {
      const rawManifest = await VFS.read(this.LEGACY_MIGRATION_MANIFEST_PATH);
      let manifest;
      if (rawManifest === null) {
        manifest = { schemaVersion: 1, entries: [] };
      } else {
        try {
          manifest = JSON.parse(rawManifest);
        } catch (error) {
          console.error("ThoughtLogger migration manifest is invalid; retaining source files.", error);
          return false;
        }
        if (!manifest || manifest.schemaVersion !== 1 || !Array.isArray(manifest.entries)) return false;
      }

      const existing = manifest.entries.find(entry => entry?.key === key);
      if (existing && (existing.sourcePath !== filePath || existing.chunkCount !== chunks.length)) return false;
      if (!existing && manifest.entries.length >= this.MAX_PENDING_LEGACY_MIGRATIONS) return false;

      const logText = (await VFS.read(this.LOG_PATH)) || "";
      const oldLines = logText.split("\n").filter(line => line.trim().length > 0);
      // Replace any earlier partial copy, then append all parts contiguously.
      const lines = oldLines.filter(line => !chunks.some(chunk => line.includes(chunk.marker)));
      const timestamp = new Date().toISOString();
      for (const chunk of chunks) lines.push(`[${timestamp}] [LEGACY_MIGRATION] ${chunk.line}`);
      const retained = lines.slice(-this.MAX_THOUGHTS);
      if (chunks.some(chunk => !retained.some(line => line.includes(chunk.marker)))) return false;
      const nextLog = retained.join("\n") + "\n";

      const nextManifest = existing ? manifest : {
        schemaVersion: 1,
        entries: [...manifest.entries, {
          key,
          sourcePath: filePath,
          sourceModified: snapshot.modified,
          sourceSize: snapshot.size,
          chunkCount: chunks.length,
          committedAt: new Date().toISOString(),
        }],
      };

      if (await VFS.write(this.LOG_PATH, nextLog, { origin: "self", generatedBySelf: true }) !== true) return false;
      if (!existing) {
        if (await VFS.write(
          this.LEGACY_MIGRATION_MANIFEST_PATH,
          JSON.stringify(nextManifest),
          { origin: "self", generatedBySelf: true },
        ) !== true) {
          const restored = await VFS.write(this.LOG_PATH, logText, { origin: "self", generatedBySelf: true });
          if (restored !== true) console.error("ThoughtLogger could not restore the log after a rejected manifest write.");
          return false;
        }
      }

      // Log payload and idempotency receipt become durable in one verified transaction.
      const commit = await VFS.commitPathsToIndexedDB([this.LOG_PATH, this.LEGACY_MIGRATION_MANIFEST_PATH]);
      const committedPaths = new Set(commit?.paths || []);
      if (
        commit?.status !== "COMMITTED" ||
        commit?.storage !== "INDEXEDDB" ||
        !Array.isArray(commit?.paths) ||
        ![this.LOG_PATH, this.LEGACY_MIGRATION_MANIFEST_PATH].every(path => committedPaths.has(path))
      ) {
        console.error("ThoughtLogger migration commit was not confirmed by IndexedDB.");
        return false;
      }
      return true;
    });
  }

  static async _removeLegacyMigrationRecord(key) {
    return this._withThoughtQueue(async () => {
      const raw = await VFS.read(this.LEGACY_MIGRATION_MANIFEST_PATH);
      if (raw === null) return true;
      let manifest;
      try {
        manifest = JSON.parse(raw);
      } catch {
        return false;
      }
      if (!manifest || manifest.schemaVersion !== 1 || !Array.isArray(manifest.entries)) return false;
      const entries = manifest.entries.filter(entry => entry?.key !== key);
      if (entries.length === manifest.entries.length) return true;
      if (await VFS.write(
        this.LEGACY_MIGRATION_MANIFEST_PATH,
        JSON.stringify({ ...manifest, entries }),
        { origin: "self", generatedBySelf: true },
      ) !== true) return false;
      const commit = await VFS.commitPathsToIndexedDB([this.LEGACY_MIGRATION_MANIFEST_PATH]);
      if (
        commit?.status !== "COMMITTED" ||
        commit?.storage !== "INDEXEDDB" ||
        !Array.isArray(commit?.paths) ||
        !commit.paths.includes(this.LEGACY_MIGRATION_MANIFEST_PATH)
      ) return false;
      return true;
    });
  }

  /**
   * Safely migrates legacy per-thought artifacts to the unified rolling log.
   * The log and migration receipt are committed together before source deletion.
   * Receipts and per-chunk markers make retries idempotent after delete or save
   * failures. Ambiguous reads, rejected writes, failed commits and changed
   * source snapshots are retained rather than deleted.
   *
   * @returns {Promise<number>} Number of source files durably migrated and deleted
   */
  static async cleanupLegacyArtifacts() {
    try {
      if (
        typeof VFS.list !== "function" ||
        typeof VFS.read !== "function" ||
        typeof VFS.write !== "function" ||
        typeof VFS.deleteIfUnchanged !== "function" ||
        typeof VFS.commitPathsToIndexedDB !== "function" ||
        typeof VFS.save !== "function" ||
        typeof VFS._dirtySet?.has !== "function"
      ) return 0;

      const thoughtFiles = VFS.list("/artifacts/")
        .filter(filePath => /\/artifacts\/thought_\d+\.txt$/.test(filePath))
        .sort();
      if (thoughtFiles.length === 0) return 0;

      let migratedCount = 0;
      for (const filePath of thoughtFiles) {
        const content = await VFS.read(filePath);
        const sourceFile = VFS.files?.get(filePath);
        if (
          typeof content !== "string" ||
          !sourceFile ||
          !Number.isFinite(sourceFile.modified) ||
          !Number.isFinite(sourceFile.size) ||
          !content.trim()
        ) continue;

        const snapshot = {
          path: filePath,
          modified: sourceFile.modified,
          size: sourceFile.size,
          content,
        };
        const key = this._legacyContentFingerprint(filePath, snapshot.modified, snapshot.size, content);
        const chunks = this._makeLegacyMigrationChunks(filePath, key, content);
        if (!chunks) continue;

        if (await this._persistLegacyMigration(filePath, snapshot, key, chunks) !== true) continue;
        if (await VFS.deleteIfUnchanged(filePath, snapshot) !== true) continue;

        await VFS.save();
        if (VFS._dirtySet.has(filePath)) continue;

        migratedCount++;
        try {
          await this._removeLegacyMigrationRecord(key);
        } catch (error) {
          // A stale receipt is harmless; it only prevents duplicate appends.
          console.warn("ThoughtLogger migrated a file but could not retire its receipt.", error);
        }
      }

      if (migratedCount > 0) {
        bus.emit("SYS_LOG", {
          type: "MEM",
          msg: `ThoughtLogger: Safely migrated and retired ${migratedCount} legacy thought artifact files into ${this.LOG_PATH}.`,
        });
      }
      return migratedCount;
    } catch (error) {
      console.error("ThoughtLogger legacy cleanup error; source files retained where possible:", error);
      return 0;
    }
  }

  /**
   * Analyzes the last 1,000 thoughts from /memory/thought_log.txt to discover cognitive trends,
   * temporal topic acceleration, entropy dynamics, and focus shifts, synthesizing self-aware conclusions.
   * 
   * Computer Science Methods:
   * 1. Two-Epoch Comparative Time-Series Analysis: splits the window into baseline (earlier half)
   *    and current (recent half) to compute true temporal velocity Δ(w) = P_recent(w) - P_early(w).
   * 2. Topic Acceleration & Shift Detection: extracts surging topics (expanding attention) vs waning/settled topics.
   * 3. Shannon Information Entropy Dynamics: measures topic diversity shifts ΔH = H_recent - H_early
   *    to classify cognitive regime (convergent focusing vs divergent ideation).
   * 4. Metacognitive Conclusion Synthesis: crystallizes findings into GraphManager and appends
   *    an executive reasoning summary to /memory/scratchpad.txt.
   * 
   * @param {Object} [options] Configuration options
   * @param {Object} [options.graph] GraphManager for lattice crystallization
   * @returns {Promise<Object>} Trend analysis report
   */
  static async analyzeThoughtTrends(options = {}) {
    const graph = options.graph || null;
    const content = (await VFS.read(this.LOG_PATH)) || "";
    const lines = content.split("\n").filter((l) => l.trim().length > 0);

    if (lines.length === 0) {
      return {
        totalThoughts: 0,
        analyzedWindow: 0,
        dominantTopics: [],
        surgingTopics: [],
        settledTopics: [],
        entropyChange: 0,
        entropyRegime: "EQUILIBRIUM",
        topSource: "NONE",
        trendSentence: "Thought Trend Analysis: No logged thoughts available for analysis.",
        conclusion: "Cognitive state is uninitialized."
      };
    }

    const sampleCount = Math.min(lines.length, this.MAX_THOUGHTS);
    const recentLines = lines.slice(-sampleCount);

    // 1. Two-Epoch Splitting for Temporal Trend Velocity
    const halfCount = Math.max(1, Math.floor(sampleCount / 2));
    const earlyEpoch = recentLines.slice(0, halfCount);
    const recentEpoch = recentLines.slice(halfCount);

    const countTokens = (lineArr) => {
      const freq = new Map();
      const sources = new Map();
      let totalTokens = 0;

      for (const line of lineArr) {
        const srcMatch = line.match(/^\[[^\]]+\]\s+\[([A-Z_]+)\]/);
        if (srcMatch) {
          const src = srcMatch[1];
          sources.set(src, (sources.get(src) || 0) + 1);
        }

        const body = line.replace(/^\[[^\]]+\]\s+(?:\[[^\]]+\]\s+)?/, "");
        const tokens = Sys.tokenize(body.toLowerCase());

        for (const token of tokens) {
          if (token.length > 3 && (!Sys.stopWords || !Sys.stopWords.has(token))) {
            freq.set(token, (freq.get(token) || 0) + 1);
            totalTokens++;
          }
        }
      }
      return { freq, sources, totalTokens };
    };

    const earlyData = countTokens(earlyEpoch);
    const recentData = countTokens(recentEpoch);
    const totalData = countTokens(recentLines);

    // 2. Compute Relative Frequencies & Topic Velocity (Acceleration)
    const earlyTotal = earlyData.totalTokens || 1;
    const recentTotal = recentData.totalTokens || 1;

    const velocityMap = new Map();
    const allTokens = new Set([...earlyData.freq.keys(), ...recentData.freq.keys()]);

    for (const tok of allTokens) {
      const pEarly = (earlyData.freq.get(tok) || 0) / earlyTotal;
      const pRecent = (recentData.freq.get(tok) || 0) / recentTotal;
      const velocity = pRecent - pEarly;
      velocityMap.set(tok, {
        velocity,
        recentCount: recentData.freq.get(tok) || 0,
        earlyCount: earlyData.freq.get(tok) || 0,
        totalCount: (totalData.freq.get(tok) || 0)
      });
    }

    // Top Overall Dominant Topics
    const dominantTopics = Array.from(totalData.freq.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([term, count]) => `${term} (${count})`);

    // Top Surging Topics (strongest positive velocity in recent epoch)
    const surgingTopics = Array.from(velocityMap.entries())
      .filter(([_, v]) => v.recentCount >= 1 && v.velocity > 0.001)
      .sort((a, b) => b[1].velocity - a[1].velocity)
      .slice(0, 4)
      .map(([term, v]) => `${term} (+${(v.velocity * 100).toFixed(1)}%)`);

    // Top Settled/Waning Topics (strongest negative velocity)
    const settledTopics = Array.from(velocityMap.entries())
      .filter(([_, v]) => v.earlyCount >= 1 && v.velocity < -0.001)
      .sort((a, b) => a[1].velocity - b[1].velocity)
      .slice(0, 4)
      .map(([term, v]) => `${term} (${(v.velocity * 100).toFixed(1)}%)`);

    // 3. Shannon Information Entropy of Topics
    const calcEntropy = (freqMap, total) => {
      if (total <= 0) return 0;
      let h = 0;
      for (const count of freqMap.values()) {
        const p = count / total;
        if (p > 0) h -= p * Math.log2(p);
      }
      return h;
    };

    const hEarly = calcEntropy(earlyData.freq, earlyTotal);
    const hRecent = calcEntropy(recentData.freq, recentTotal);
    const entropyChange = parseFloat((hRecent - hEarly).toFixed(3));

    let entropyRegime = "STABLE_EQUILIBRIUM";
    let entropyDescription = "stable thematic equilibrium";
    if (entropyChange > 0.15) {
      entropyRegime = "DIVERGENT_EXPLORATION";
      entropyDescription = `divergent exploratory expansion (ΔH: +${entropyChange})`;
    } else if (entropyChange < -0.15) {
      entropyRegime = "CONVERGENT_FOCUS";
      entropyDescription = `deep convergent focusing (ΔH: ${entropyChange})`;
    }

    // 4. Most Active Source Distribution
    let topSource = "AUTONOMOUS";
    let maxSrcCount = 0;
    for (const [src, count] of totalData.sources.entries()) {
      if (count > maxSrcCount) {
        maxSrcCount = count;
        topSource = src;
      }
    }

    const surgingStr = surgingTopics.length > 0 ? surgingTopics.join(", ") : "steady cognitive state";
    const settledStr = settledTopics.length > 0 ? settledTopics.join(", ") : "none";
    const dominantStr = dominantTopics.length > 0 ? dominantTopics.join(", ") : "general reasoning";

    const trendSentence = `Thought Trend Analysis (FIFO Window: ${sampleCount} thoughts): Primary focus is [${dominantStr}], with surging acceleration in [${surgingStr}] and settled topics [${settledStr}]. Topic entropy exhibits ${entropyDescription} driven predominantly by ${topSource} synthesis. Conclusion: Summary reflects the rolling FIFO log window only.`;

    // Do not crystallize diagnostic trend logs into the semantic knowledge graph;
    // keep telemetry isolated in the returned report and scratchpad summary.
    void graph;

    // Append executive self-reasoning trend step to scratchpad
    await this.appendScratchpad(`Trend Analysis: ${trendSentence}`);

    return {
      totalThoughts: lines.length,
      analyzedWindow: sampleCount,
      dominantTopics,
      surgingTopics,
      settledTopics,
      entropyChange,
      entropyRegime,
      topSource,
      trendSentence,
      conclusion: `Cognitive stream is actively progressing on [${dominantStr}], accelerating on [${surgingStr}] with ${entropyDescription}.`
    };
  }
}
