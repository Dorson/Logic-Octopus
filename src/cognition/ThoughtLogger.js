import { VFS } from "../vfs.js";
import { requireVfsMutationSucceeded } from "../tools/VfsMutationContract.js";
import { VFS_IDB } from "../vfs_idb.js";
import { bus } from "../bus.js";
import { Sys } from "../utils.js";
import { NaturalLanguageSynthesizer } from "./NaturalLanguageSynthesizer.js";

async function legacyContentFingerprint(text) {
  if (!globalThis.crypto?.subtle || typeof TextEncoder === "undefined") {
    throw new Error("Secure SHA-256 support is required for idempotent legacy migration");
  }
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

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
  static _legacyCleanupQueue = Promise.resolve();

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

        const writeResult = await VFS.write(this.LOG_PATH, lines.join("\n") + "\n");
        requireVfsMutationSucceeded(writeResult, "write", this.LOG_PATH);
        return true;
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

        const writeResult = await VFS.write(this.SCRATCHPAD_PATH, lines.join("\n") + "\n");
        requireVfsMutationSucceeded(writeResult, "write", this.SCRATCHPAD_PATH);
        return true;
      } catch (err) {
        console.error("ThoughtLogger scratchpad append error:", err);
        return false;
      }
    });

    return this._scratchpadQueue;
  }

  /**
   * Cleans up wasteful legacy /artifacts/thought_*.txt files from VFS,
   * migrating their contents into the unified /memory/thought_log.txt.
   * @returns {Promise<number>} Number of migrated artifacts
   */
  static cleanupLegacyArtifacts() {
    const cleanup = this._legacyCleanupQueue.catch(() => {})
      .then(() => this._runLegacyArtifactCleanup());
    this._legacyCleanupQueue = cleanup.catch(() => {});
    return cleanup;
  }

  static async _runLegacyArtifactCleanup() {
    try {
      const allFiles = VFS.list("/artifacts/");
      const legacyPrefix = "/artifacts/";
      const thoughtFiles = allFiles.filter((filePath) =>
        typeof filePath === "string" &&
        filePath.startsWith(legacyPrefix) &&
        /^thought_\d+\.txt$/.test(filePath.slice(legacyPrefix.length))
      );

      if (thoughtFiles.length === 0) return 0;

      let migratedCount = 0;
      for (const filePath of thoughtFiles) {
        const text = await VFS.read(filePath);
        if (typeof text !== "string") continue;

        const sourceFile = VFS.files?.get(filePath);
        if (!sourceFile ||
            sourceFile.content !== text ||
            !Number.isFinite(sourceFile.modified) ||
            !Number.isFinite(sourceFile.size) ||
            sourceFile.size !== (text.byteLength ?? text.length)) {
          continue;
        }

        const hasContent = text.trim().length > 0;
        if (hasContent) {
          // A stable source-version marker makes a retry after an interrupted
          // delete idempotent while the source remains in the legacy directory.
          const fingerprint = await legacyContentFingerprint(text);
          const marker = `[LEGACY_SOURCE:${filePath}:${sourceFile.modified}:${sourceFile.size}:${fingerprint}]`;
          const migrationPayload = `${marker} ${text}`;
          const normalizedPayload = migrationPayload.trim().replace(/\\r?\\n/g, " ");
          // appendThought enforces a 2,048-character entry ceiling. Never
          // delete an oversized source after an implicitly truncated append.
          if (normalizedPayload.length > this.MAX_THOUGHT_CHARS) continue;

          const existingLog = await VFS.read(this.LOG_PATH);
          if (typeof existingLog !== "string" || !existingLog.includes(marker)) {
            const appended = await this.appendThought(
              migrationPayload,
              "LEGACY_MIGRATION",
            );
            if (appended !== true) continue;
          }

          // Never retire the legacy source until the destination log is
          // committed to IndexedDB and the full marker + source are read back.
          const commit = await VFS.commitPathsToIndexedDB([this.LOG_PATH]);
          if (commit?.status !== "COMMITTED" ||
              commit?.storage !== "INDEXEDDB" ||
              !Array.isArray(commit.paths) ||
              !commit.paths.includes(this.LOG_PATH)) {
            continue;
          }
          const persistedLog = await VFS_IDB.readCommittedFromIndexedDB(this.LOG_PATH);
          if (typeof persistedLog?.content !== "string" ||
              !persistedLog.content.includes(marker) ||
              !persistedLog.content.includes(normalizedPayload)) {
            continue;
          }
        }

        // Conditional retirement prevents deleting a legacy file that changed
        // after the migration snapshot was read.
        const retirement = await VFS.deleteManyIfUnchanged([{
          path: filePath,
          modified: sourceFile.modified,
          size: sourceFile.size,
          content: text,
        }]);
        if (!Array.isArray(retirement?.deleted) ||
            !retirement.deleted.includes(filePath)) {
          continue;
        }

        // Persist the source deletion. VFS.save restores failed paths to its
        // dirty set; do not report migration success while deletion is pending.
        await VFS.save();
        if (!VFS._dirtySet || typeof VFS._dirtySet.has !== "function" ||
            VFS._dirtySet.has(filePath)) {
          continue;
        }
        // Confirm that the legacy record is absent from IndexedDB itself;
        // the in-memory deletion and a resolved best-effort save are not enough.
        const persistedSource = await VFS_IDB.readCommittedFromIndexedDB(filePath);
        if (persistedSource !== null) continue;

        if (hasContent) migratedCount++;
      }

      bus.emit("SYS_LOG", {
        type: "MEM",
        msg: `ThoughtLogger: Cleaned up ${migratedCount} legacy thought artifact files into ${this.LOG_PATH}.`,
      });

      return migratedCount;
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
