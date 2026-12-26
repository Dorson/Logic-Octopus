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
 * 4. Opt-in Legacy Artifact Cleanup:
 *    - Cleans up legacy /artifacts/thought_*.txt files from VFS, migrating their contents into the unified log.
 */
export class ThoughtLogger {
  static LOG_PATH = "/memory/thought_log.txt";
  static SCRATCHPAD_PATH = "/memory/scratchpad.txt";
  static MAX_THOUGHTS = 1000;
  static MAX_THOUGHT_CHARS = 2048;
  static MAX_LEGACY_MIGRATION_BATCH = 50;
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

    this._thoughtQueue = this._thoughtQueue.then(async () => {
      try {
        let content = (await VFS.read(this.LOG_PATH)) || "";
        let lines = content.split("\n").filter((l) => l.trim().length > 0);

        lines.push(entry);

        // FIFO Pruning: Keep only the last MAX_THOUGHTS (1,000)
        if (lines.length > this.MAX_THOUGHTS) {
          lines = lines.slice(-this.MAX_THOUGHTS);
        }

        const written = await VFS.write(this.LOG_PATH, lines.join("\n") + "\n");
        return written === true;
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

        await VFS.write(this.SCRATCHPAD_PATH, lines.join("\n") + "\n");
        return true;
      } catch (err) {
        console.error("ThoughtLogger scratchpad append error:", err);
        return false;
      }
    });

    return this._scratchpadQueue;
  }

  /**
   * Hash a source path and its exact content for idempotent legacy migration.
   * If WebCrypto is unavailable, migration fails closed and leaves the source.
   */
  static async _legacyArtifactHash(path, content) {
    const subtle = globalThis.crypto?.subtle;
    const Encoder = globalThis.TextEncoder;
    if (!subtle || typeof Encoder !== "function") return null;
    const bytes = new Encoder().encode(path + "\0" + content);
    const digest = await subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest))
      .map(value => value.toString(16).padStart(2, "0"))
      .join("");
  }

  /**
   * Migrate bounded legacy thought files without sacrificing source data.
    * Each call retires at most MAX_LEGACY_MIGRATION_BATCH files; repeated calls
    * resume safely until available FIFO capacity is exhausted.
   *
   * A source is only retired after:
   * 1. its exact contents fit as a complete record in the bounded thought log;
   * 2. the record is visible in the destination log;
   * 3. the destination receives a strict IndexedDB commit/read-back ack; and
   * 4. all source files still match the snapshots inspected before migration.
   *
   * Deterministic path+content markers make a retry safe when the destination
   * commit succeeds but source retirement is interrupted. Files that cannot fit
   * or be read remain untouched for a separate, evidence-based lifecycle plan.
   *
   * @returns {Promise<number>} Number of source artifacts retired
   */
  static cleanupLegacyArtifacts() {
    // Share the thought-log queue with ordinary appendThought calls so the
    // capacity check, batch append, durable commit and source retirement form
    // one serialized operation with respect to other thought-log writers.
    const queued = this._thoughtQueue.then(() => this._cleanupLegacyArtifactsSerial());
    this._thoughtQueue = queued.then(() => true, () => false);
    return queued;
  }

  static async _cleanupLegacyArtifactsSerial() {
    try {
      const allFiles = VFS.list("/artifacts/");
      const thoughtFiles = allFiles.filter(path =>
        /^\/artifacts\/thought_\d+\.txt$/.test(path)
      );
      if (thoughtFiles.length === 0) return 0;

      const logContent = await VFS.read(this.LOG_PATH);
      if (logContent !== null && typeof logContent !== "string") return 0;
      const existingLog = typeof logContent === "string" ? logContent : "";
      const existingLines = existingLog.split("\n").filter(line => line.trim().length > 0);
      const availableSlots = Math.max(0, this.MAX_THOUGHTS - existingLines.length);
      const batchLimit = Number.isFinite(this.MAX_LEGACY_MIGRATION_BATCH)
        ? Math.max(1, Math.floor(this.MAX_LEGACY_MIGRATION_BATCH))
        : 50;
      const records = [];
      let newRecordCount = 0;
      const migrationTimestamp = new Date().toISOString();
      const migrationLinePrefix = "[" + migrationTimestamp + "] [LEGACY_MIGRATION] ";

      for (const filePath of thoughtFiles) {
        if (records.length >= batchLimit) break;
        const sourceContent = await VFS.read(filePath);
        if (typeof sourceContent !== "string" || sourceContent.trim().length === 0) continue;
        // appendThought enforces a per-entry cap. Do not migrate text that
        // cannot be preserved as one complete entry.
        if (sourceContent.length > this.MAX_THOUGHT_CHARS) continue;

        const sourceFile = VFS.files?.get(filePath);
        if (!sourceFile ||
            !Number.isFinite(sourceFile.modified) ||
            !Number.isFinite(sourceFile.size) ||
            sourceFile.size !== sourceContent.length) {
          continue;
        }

        const hash = await this._legacyArtifactHash(filePath, sourceContent);
        if (!hash) return 0;
        const marker = "[LEGACY_ARTIFACT|" + encodeURIComponent(filePath) + "|" + hash + "]";
        const entry = marker + " " + JSON.stringify(sourceContent);
        if (entry.length > this.MAX_THOUGHT_CHARS) continue;

        const markerPresent = existingLog.includes(marker);
        const entryPresent = existingLog.includes(entry);
        // A prior partial/corrupt record is not proof that the full source was
        // migrated. Stop rather than deleting the only complete copy.
        if (markerPresent && !entryPresent) return 0;
        const migrationLine = migrationLinePrefix + entry;
        if (!entryPresent && migrationLine.length > this.MAX_THOUGHT_CHARS) {
          continue;
        }

        if (!entryPresent && newRecordCount >= availableSlots) {
          // Keep scanning for previously committed records that can be safely
          // retired without consuming additional FIFO capacity.
          continue;
        }

        records.push({
          path: filePath,
          modified: sourceFile.modified,
          size: sourceFile.size,
          content: sourceContent,
          marker,
          entry,
          migrationLine,
          alreadyRecorded: entryPresent,
        });
        if (!entryPresent) newRecordCount++;
      }

      if (records.length === 0) return 0;

      const newRecords = records.filter(record => !record.alreadyRecorded);
      if (newRecords.length > 0 &&
          (existingLines.length > this.MAX_THOUGHTS ||
           existingLines.length + newRecords.length > this.MAX_THOUGHTS)) {
        // Never evict existing thought-log entries merely to force migration.
        return 0;
      }

      if (newRecords.length > 0) {
        const migrationLines = newRecords.map(record => record.migrationLine);
        const nextLog = [...existingLines, ...migrationLines].join("\n") + "\n";
        // Write the whole preflighted batch in one operation while holding the
        // thought queue. This prevents a concurrent appendThought from using
        // the same free slots between the capacity check and this replacement.
        const written = await VFS.write(this.LOG_PATH, nextLog);
        if (written !== true) return 0;
      }

      const destinationContent = await VFS.read(this.LOG_PATH);
      if (typeof destinationContent !== "string" ||
          !records.every(record => destinationContent.includes(record.entry))) {
        return 0;
      }

      if (typeof VFS.commitPathsToIndexedDB !== "function") return 0;
      const commit = await VFS.commitPathsToIndexedDB([this.LOG_PATH]);
      if (commit?.status !== "COMMITTED" ||
          commit?.storage !== "INDEXEDDB" ||
          !Array.isArray(commit.paths) ||
          !commit.paths.includes(this.LOG_PATH)) {
        return 0;
      }

      if (typeof VFS.deleteManyIfUnchanged !== "function") return 0;
      const retirement = await VFS.deleteManyIfUnchanged(records.map(record => ({
        path: record.path,
        modified: record.modified,
        size: record.size,
        content: record.content,
      })));
      const deleted = Array.isArray(retirement?.deleted) ? retirement.deleted : [];
      const retired = records.filter(record => deleted.includes(record.path)).length;

      if (retired > 0) {
        bus.emit("SYS_LOG", {
          type: "MEM",
          msg: "ThoughtLogger: Durably migrated and retired " + retired +
            " unchanged legacy thought artifact file(s) into " + this.LOG_PATH + ".",
        });
      }
      return retired;
    } catch (err) {
      console.error("ThoughtLogger legacy cleanup error:", err);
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
