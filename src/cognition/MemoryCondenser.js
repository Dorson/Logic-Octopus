import { BitwiseSemanticCloud } from "../intel/BitwiseSemanticCloud.js";
import { VFS } from "../vfs.js";
import { bus } from "../bus.js";
import { BitIntel } from "../BitIntel.js";
import { SDR } from "../structs.js";
import { Sys, RNG, Bitwise } from "../utils.js";
import { requireVfsMutationSucceeded } from "../tools/VfsMutationContract.js";

let currentEntropy = 0.5;

function hashMemoryText(text) {
  let first = 2166136261;
  let second = 0x9e3779b9;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    first = Math.imul(first ^ code, 16777619) >>> 0;
    second = Math.imul(second ^ (code + index), 2246822519) >>> 0;
  }
  return first.toString(16).padStart(8, "0") + second.toString(16).padStart(8, "0");
}

function dailySourceMarker(path, content) {
  return `<!-- LOGIC_OCTOPUS_DAILY_SOURCE|${encodeURIComponent(path)}|${content.length}|${hashMemoryText(content)} -->`;
}


function scratchpadSourceMarker(path, content) {
  return "<!-- LOGIC_OCTOPUS_SCRATCHPAD_SOURCE|" +
    encodeURIComponent(path) + "|" + content.length + "|" +
    hashMemoryText(content) + " -->";
}

function findPreviousScratchpadSourceMarker(longTermContent, path) {
  if (typeof longTermContent !== "string") return null;
  const prefix = "<!-- LOGIC_OCTOPUS_SCRATCHPAD_SOURCE|" + encodeURIComponent(path) + "|";
  let previous = null;
  for (const part of longTermContent.split(prefix).slice(1)) {
    const fields = part.split("|", 2);
    const size = Number(fields[0]);
    const hashMatch = typeof fields[1] === "string" ? fields[1].match(/^([a-f0-9]{16}) -->/) : null;
    if (Number.isSafeInteger(size) && hashMatch &&
        (!previous || size > previous.size)) {
      previous = { size, hash: hashMatch[1] };
    }
  }
  return previous;
}

function sourceDeltaForScratchpad(path, content, longTermContent, keepSentences = 5) {
  const marker = scratchpadSourceMarker(path, content);
  if (typeof longTermContent === "string" && longTermContent.includes(marker)) {
    return { marker, content: "", alreadyArchived: true, incremental: false };
  }

  const previous = findPreviousScratchpadSourceMarker(longTermContent, path);
  if (previous && content.length > previous.size &&
      hashMemoryText(content.slice(0, previous.size)) === previous.hash) {
    const priorContent = content.slice(0, previous.size);
    const priorSentences = priorContent.match(/[^.!?\n]+[.!?\n]+/g) || [priorContent];
    const carryForward = priorSentences.slice(-keepSentences).join(" ");
    return {
      marker,
      content: [carryForward, content.slice(previous.size)].filter(Boolean).join(" "),
      alreadyArchived: false,
      incremental: true,
    };
  }
  return { marker, content, alreadyArchived: false, incremental: false };
}



function findPreviousDailySourceMarker(weeklyContent, path) {
  if (typeof weeklyContent !== "string") return null;
  const prefix = "<!-- LOGIC_OCTOPUS_DAILY_SOURCE|" + encodeURIComponent(path) + "|";
  let previous = null;
  for (const part of weeklyContent.split(prefix).slice(1)) {
    const fields = part.split("|", 2);
    const size = Number(fields[0]);
    const hashMatch = typeof fields[1] === "string" ? fields[1].match(/^([a-f0-9]{16}) -->/) : null;
    if (Number.isSafeInteger(size) && hashMatch &&
        (!previous || size > previous.size)) {
      previous = { size, hash: hashMatch[1] };
    }
  }
  return previous;
}

function sourceDeltaForWeeklyArchive(path, content, weeklyContent) {
  const marker = "<!-- LOGIC_OCTOPUS_DAILY_SOURCE|" +
    encodeURIComponent(path) + "|" + content.length + "|" +
    hashMemoryText(content) + " -->";
  if (typeof weeklyContent === "string" && weeklyContent.includes(marker)) {
    return { marker, content: "", alreadyArchived: true };
  }

  const previous = findPreviousDailySourceMarker(weeklyContent, path);
  if (previous && content.length > previous.size &&
      hashMemoryText(content.slice(0, previous.size)) === previous.hash) {
    return {
      marker,
      content: content.slice(previous.size),
      alreadyArchived: false,
    };
  }
  return { marker, content, alreadyArchived: false };
}

bus.on("SYS_METRICS", (metrics) => {
  if (metrics && typeof metrics.ent === "number") {
    currentEntropy = metrics.ent;
  }
});

export const MemoryCondenser = {
  _isCondensing: false,

  async condense() {
    if (this._isCondensing) return "Condensation already in progress.";
    this._isCondensing = true;
    try {
      const allFiles = VFS.list("/memory/");
      const dailyLogs = allFiles.filter((file) =>
        /^\/memory\/logs_\d{4}-\d{2}-\d{2}\.txt$/.test(file),
      );
      if (dailyLogs.length === 0) return "No daily logs to condense.";

      const weeks = Object.create(null);
      for (const path of dailyLogs) {
        const match = path.match(/logs_(\d{4}-\d{2}-\d{2})\.txt$/);
        if (!match) continue;
        const date = new Date(match[1]);
        const weekKey = date.getFullYear() + "-W" + this.getWeekNumber(date);
        if (!weeks[weekKey]) weeks[weekKey] = [];
        weeks[weekKey].push(path);
      }

      let minLogs = 3;
      if (currentEntropy > 0.7) minLogs = 2;
      else if (currentEntropy < 0.3) minLogs = 5;

      let condensedCount = 0;
      let deletedSourceCount = 0;
      let retainedChangedCount = 0;

      for (const [weekKey, paths] of Object.entries(weeks)) {
        if (paths.length < minLogs) continue;

        try {
          // Capture exact source versions before doing any summarization. A daily
          // archive may still be appended while the weekly replacement commits.
          const snapshots = [];
          for (const path of paths) {
            const sourceContent = await VFS.read(path);
            const metadata = VFS.files?.get(path);
            if (typeof sourceContent !== "string" || !metadata ||
                !Number.isFinite(metadata.modified) || !Number.isFinite(metadata.size)) {
              continue;
            }
            snapshots.push({
              path,
              content: sourceContent,
              expected: {
                modified: metadata.modified,
                size: metadata.size,
                content: sourceContent,
              },
            });
          }
          if (snapshots.length < minLogs) continue;

          const weekPath = "/memory/week_" + weekKey + ".txt";
          const existingWeekly = await VFS.read(weekPath);
          if (existingWeekly !== null && typeof existingWeekly !== "string") {
            throw new Error("Weekly archive exists but is not readable text");
          }

          const newSourceSections = [];
          const allScored = [];
          let totalSentences = 0;

          for (const snapshot of snapshots) {
            const delta = sourceDeltaForWeeklyArchive(
              snapshot.path,
              snapshot.content,
              existingWeekly,
            );
            if (delta.alreadyArchived || !delta.content.trim()) continue;

            const sentences = delta.content.match(/[^.!?]+[.!?]+/g) || [delta.content];
            const scoredBefore = allScored.length;
            for (const sentence of sentences) {
              totalSentences++;
              const trimmed = sentence.trim();
              if (trimmed.length > 10) {
                allScored.push({
                  s: trimmed,
                  score: this.scoreSentence(trimmed),
                });
              }
            }
            if (allScored.length > scoredBefore) {
              newSourceSections.push(delta.marker);
            }
          }

          let nextWeekly = existingWeekly;
          let newSummary = null;
          if (newSourceSections.length > 0) {
            const summary = this.generateSummaryFromScored(
              allScored,
              "WEEKLY SUMMARY",
              totalSentences,
            );
            if (typeof summary === "string" && summary.trim()) {
              newSummary = summary;
              const section = newSourceSections.join("\n") + "\n" + summary.trim() + "\n";
              nextWeekly = typeof existingWeekly === "string" && existingWeekly.length > 0
                ? existingWeekly.trimEnd() + "\n\n" + section
                : section;
              requireVfsMutationSucceeded(
                await VFS.write(weekPath, nextWeekly),
                "write",
                weekPath,
              );
            } else {
              // Do not mark or delete source snapshots that produced no summary.
              nextWeekly = existingWeekly;
            }
          }

          const eligibleSnapshots = snapshots.filter((snapshot) => {
            const marker = "<!-- LOGIC_OCTOPUS_DAILY_SOURCE|" +
              encodeURIComponent(snapshot.path) + "|" + snapshot.content.length + "|" +
              hashMemoryText(snapshot.content) + " -->";
            return typeof nextWeekly === "string" && nextWeekly.includes(marker);
          });
          if (eligibleSnapshots.length === 0) continue;

          // Requiring strict IndexedDB commit plus read-back is the destructive
          // operation's safety barrier. It also makes an ambiguous retry safe:
          // deterministic per-source markers prevent duplicate sections.
          const commit = await VFS.commitPathsToIndexedDB([weekPath]);
          if (commit?.status !== "COMMITTED" ||
              commit?.storage !== "INDEXEDDB" ||
              !Array.isArray(commit.paths) ||
              !commit.paths.includes(weekPath)) {
            throw new Error("Weekly archive did not receive a verified IndexedDB commit acknowledgement");
          }

          if (typeof VFS.deleteManyIfUnchanged !== "function") {
            throw new Error("VFS atomic snapshot-retirement API is unavailable");
          }
          const retirement = await VFS.deleteManyIfUnchanged(
            eligibleSnapshots.map((snapshot) => ({
              path: snapshot.path,
              modified: snapshot.expected.modified,
              size: snapshot.expected.size,
              content: snapshot.expected.content,
            })),
          );
          const deleted = Array.isArray(retirement?.deleted) ? retirement.deleted : [];
          const weekDeletedSourceCount = deleted.length;
          const weekRetainedChangedCount = eligibleSnapshots.length - deleted.length;
          deletedSourceCount += weekDeletedSourceCount;
          retainedChangedCount += weekRetainedChangedCount;

          bus.emit("SYS_LOG", {
            type: "MEM",
            msg: "Verified weekly archive " + weekPath +
              "; retired " + weekDeletedSourceCount +
              " source snapshot(s), retained " + weekRetainedChangedCount + " source snapshot(s).",
          });
          // Do not rebroadcast an existing weekly archive on an ambiguous-ack retry.
          if (newSummary) {
            bus.emit("SWARM_BROADCAST_MEMORY", {
              summary: newSummary,
              type: "WEEKLY_SUMMARY",
            });
          }
          condensedCount++;
        } catch (error) {
          // Source daily logs remain intact unless the exact weekly replacement
          // was committed and read back successfully.
          bus.emit("SYS_LOG", {
            type: "WARN",
            msg: "MemoryCondenser: weekly archive was not retired: " +
              String(error?.message || error).slice(0, 200),
          });
        }
      }

      if (condensedCount > 0) {
        return "Durably condensed " + condensedCount + " week(s); removed " +
          deletedSourceCount + " unchanged daily source file(s), retained " +
          retainedChangedCount + " changed or stale source snapshot(s).";
      }
      return "No weeks durably condensed (need " + minLogs +
        "+ daily logs per week and a verified IndexedDB commit).";
    } finally {
      this._isCondensing = false;
    }
  },

  _isCompacting: false,

  async compactScratchpad() {
    if (this._isCompacting) return "Compaction already in progress.";
    this._isCompacting = true;
    const path = "/memory/scratchpad.txt";
    const longTermPath = "/memory/long_term.txt";

    const durableCommit = async targetPath => {
      if (typeof VFS.commitPathsToIndexedDB !== "function") {
        throw new Error("VFS strict IndexedDB commit API is unavailable");
      }
      const result = await VFS.commitPathsToIndexedDB([targetPath]);
      if (result?.status !== "COMMITTED" ||
          result?.storage !== "INDEXEDDB" ||
          !Array.isArray(result.paths) ||
          !result.paths.includes(targetPath)) {
        throw new Error("No verified IndexedDB commit acknowledgement for " + targetPath);
      }
      return result;
    };

    try {
      const content = await VFS.read(path);
      if (typeof content !== "string" || !content) {
        return "Scratchpad is empty or unavailable; no compaction performed.";
      }

      const sourceFile = VFS.files?.get(path);
      if (!sourceFile ||
          !Number.isFinite(sourceFile.modified) ||
          !Number.isFinite(sourceFile.size) ||
          sourceFile.size !== content.length ||
          sourceFile.content !== content) {
        return "Scratchpad changed while its source snapshot was being read; retained for retry.";
      }
      const sourceSnapshot = {
        modified: sourceFile.modified,
        size: sourceFile.size,
        content,
      };

      // Step 103: Dynamic Memory Condensation Thresholds
      let minLength = 1000;
      let minSentences = 10;
      let keepSentences = 5;

      if (currentEntropy > 0.7) {
        minLength = 500;
        minSentences = 5;
        keepSentences = 2;
      } else if (currentEntropy < 0.3) {
        minLength = 2000;
        minSentences = 15;
        keepSentences = 8;
      }

      const currentSentences = content.match(/[^.!?]+[.!?]+/g) || [content];
      const activeContext = currentSentences.slice(-keepSentences).join(" ");
      const existingLongTerm = await VFS.read(longTermPath);
      if (existingLongTerm !== null && typeof existingLongTerm !== "string") {
        return "Long-term memory is not readable text; scratchpad retained.";
      }

      const delta = sourceDeltaForScratchpad(
        path,
        content,
        existingLongTerm,
        keepSentences,
      );

      let summary = "";
      let marker = delta.marker;
      let shouldAppendSummary = !delta.alreadyArchived;
      if (shouldAppendSummary) {
        if (content.length < minLength) {
          return "Scratchpad too small to compact (needs " + minLength + " chars).";
        }

        // For an append-only update, carry the previous active tail forward.
        // Some of that tail may now have fallen out of the current active window;
        // it must be summarized with the newly appended sentences rather than lost.
        const candidateSentences = delta.content.match(/[^.!?]+[.!?]+/g) || [delta.content];
        if (candidateSentences.length < minSentences) {
          return "Scratchpad has too few new sentences to compact (needs " +
            minSentences + "); original content retained.";
        }

        const sentencesToSummarize = candidateSentences
          .slice(0, -keepSentences)
          .map(sentence => sentence.trim())
          .filter(Boolean);
        if (sentencesToSummarize.length === 0) {
          return "No older scratchpad sentences are ready to compact; original content retained.";
        }

        const scored = sentencesToSummarize.map(sentence => ({
          s: sentence,
          score: this.scoreSentence(sentence),
        }));
        summary = this.generateSummaryFromScored(
          scored,
          "COMPACTED THOUGHTS",
          sentencesToSummarize.length,
        );
        if (typeof summary !== "string" || !summary.trim()) {
          return "Scratchpad summary was empty; original content retained.";
        }
      }

      // First make the exact original scratchpad snapshot durable. This provides
      // a known-good recovery point before any summary or replacement is staged.
      await durableCommit(path);

      if (shouldAppendSummary) {
        const timestamp = new Date().toISOString().split("T")[0];
        // Store the active tail verbatim as well as the older-content summary.
        // If a later replacement commit has an ambiguous outcome, the complete
        // source snapshot remains represented in durable long-term memory.
        const entry = "\n\n--- " + timestamp + " ---\n" +
          marker + "\n[COMPACTED SUMMARY]\n" + summary.trim() +
          "\n[ACTIVE CONTEXT BACKUP]\n" + activeContext + "\n";
        requireVfsMutationSucceeded(
          await VFS.append(longTermPath, entry),
          "append",
          longTermPath,
        );
      }

      // Even if a previous attempt left the marker in the in-memory VFS, this
      // strict commit verifies that the long-term copy is really in IndexedDB
      // before touching the scratchpad source.
      await durableCommit(longTermPath);

      const replacement = "[Context Preserved]: " + activeContext;
      if (typeof VFS.writeIfUnchanged !== "function") {
        throw new Error("VFS conditional snapshot replacement API is unavailable");
      }
      const replaced = await VFS.writeIfUnchanged(
        path,
        sourceSnapshot,
        replacement,
      );
      if (replaced !== true) {
        bus.emit("SYS_LOG", {
          type: "WARN",
          msg: "Scratchpad summary is durably stored, but the source changed before replacement; original/new content was retained.",
        });
        return "Summary saved durably, but scratchpad changed during compaction; source content was retained for retry.";
      }

      const replacementFile = VFS.files?.get(path);
      if (!replacementFile ||
          replacementFile.content !== replacement ||
          !Number.isFinite(replacementFile.modified) ||
          !Number.isFinite(replacementFile.size)) {
        throw new Error("Conditional scratchpad replacement snapshot is unavailable");
      }
      const replacementSnapshot = {
        modified: replacementFile.modified,
        size: replacementFile.size,
        content: replacement,
      };

      try {
        await durableCommit(path);
      } catch (commitError) {
        // Best-effort rollback only if the staged replacement is still exactly
        // current. A concurrent append must never be overwritten by rollback.
        let rollbackMessage = "The compacted scratchpad replacement was not verified.";
        try {
          const restored = await VFS.writeIfUnchanged(
            path,
            replacementSnapshot,
            content,
          );
          if (restored === true) {
            await durableCommit(path);
            rollbackMessage = "The original scratchpad was restored and durably verified.";
          } else {
            rollbackMessage = "A concurrent scratchpad update prevented rollback; the newer content was left untouched.";
          }
        } catch (rollbackError) {
          rollbackMessage = "Rollback could not be durably verified. The complete original snapshot remains backed up in long-term memory. " +
            String(rollbackError?.message || rollbackError).slice(0, 160);
        }
        bus.emit("SYS_LOG", {
          type: "WARN",
          msg: "Scratchpad replacement commit failed: " +
            String(commitError?.message || commitError).slice(0, 160) +
            " " + rollbackMessage,
        });
        return "Long-term summary is durably preserved, but scratchpad replacement failed. " + rollbackMessage;
      }

      bus.emit("SYS_LOG", {
        type: "MEM",
        msg: "Compacted scratchpad after verified long-term and source commits.",
      });
      if (shouldAppendSummary) {
        bus.emit("SWARM_BROADCAST_MEMORY", {
          summary,
          type: "COMPACTED_THOUGHTS",
        });
      }
      return "Compacted scratchpad. Long-term summary and preserved context were committed and verified in IndexedDB.";
    } catch (error) {
      bus.emit("SYS_LOG", {
        type: "WARN",
        msg: "MemoryCondenser scratchpad compaction was not completed: " +
          String(error?.message || error).slice(0, 200),
      });
      return "Scratchpad compaction was not completed; source content was retained. " +
        String(error?.message || error).slice(0, 160);
    } finally {
      this._isCompacting = false;
    }
  },

  getWeekNumber(d) {
    d = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
    var yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    var weekNo = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
    return weekNo;
  },

  scoreSentence(s) {
    if (!s || typeof s !== "string") return 0;
    const tokens = Sys.tokenize(s.toLowerCase());
    if (tokens.length === 0) return 0;

    let surprisalScore = 0;
    let epistemicBonus = 0;

    // Epistemic & Causal connectors that signify high cognitive value insights
    const epistemicConnectors = new Set([
      "because", "therefore", "causes", "discovered", "concluded", "implies",
      "leads", "proved", "hypothesis", "contradiction", "resolved", "falsified",
      "confirmed", "theorem", "lemma", "axiom", "synthesis", "entropy", "coherence"
    ]);

    for (const t of tokens) {
      if (epistemicConnectors.has(t)) {
        epistemicBonus += 4.0;
      }

      if (t.length > 2) {
        const freq = BitIntel.cms ? BitIntel.cms.query(t) : 0;
        // Inverse frequency / self-information surprisal I(w) = 10 / (1 + ln(1 + freq))
        let termScore = freq > 0 ? 10.0 / (1 + Math.log(1 + freq)) : 12.0;

        // Novelty bonus for rare/newly encountered terms
        if (freq === 0) termScore += 5.0;
        else if (freq < 3) termScore += 2.0;

        surprisalScore += termScore;
      }
    }

    // Normalized token score
    const baseScore = (surprisalScore + epistemicBonus) / Math.sqrt(tokens.length);

    // Hyperdimensional Bitwise Shannon Entropy Evaluation of the Sentence
    let sdrEntropyBonus = 1.0;
    try {
      const sdr = SDR.simHash(s);
      if (sdr && sdr.b && Bitwise) {
        const shannon = Bitwise.bitwiseEntropy(sdr.b);
        // Peak cognitive density occurs around Shannon entropy 0.4 - 0.7
        sdrEntropyBonus = 1.0 + (shannon * 0.5);
      }
      if (sdr) SDR.release(sdr);
    } catch (e) {}

    return baseScore * sdrEntropyBonus;
  },

  generateSummaryFromScored(
    scored,
    title = "WEEKLY SUMMARY",
    totalSentences = 0,
  ) {
    if (scored.length === 0) return "";
    if (scored.length <= 5) return scored.map((x) => x.s).join("\n\n"); // Too short to summarize

    // Sort by term score descending
    scored.sort((a, b) => b.score - a.score);

    const targetCount = Math.min(10, Math.ceil(scored.length * 0.2));
    
    // Prepare SDRs for Maximal Marginal Relevance (MMR)
    const items = scored.map(item => ({
      s: item.s,
      score: item.score,
      sdr: SDR.simHash(item.s)
    }));

    const selected = [items[0]];
    const remaining = items.slice(1);

    const lambda = 0.7; // Balance relevance vs diversity

    while (selected.length < targetCount && remaining.length > 0) {
      let bestIdx = -1;
      let bestMMR = -Infinity;

      for (let i = 0; i < remaining.length; i++) {
        const cand = remaining[i];
        
        // Find maximum similarity (minimum Poincaré distance) to already selected sentences
        let maxSim = 0;
        for (const sel of selected) {
          const dist = Bitwise.poincareDistance(cand.sdr.b, sel.sdr.b);
          const sim = 1.0 / (1.0 + Math.min(10.0, dist));
          if (sim > maxSim) maxSim = sim;
        }

        const mmrScore = lambda * cand.score - (1.0 - lambda) * maxSim * 10.0;
        if (mmrScore > bestMMR) {
          bestMMR = mmrScore;
          bestIdx = i;
        }
      }

      if (bestIdx >= 0) {
        selected.push(remaining.splice(bestIdx, 1)[0]);
      } else {
        break;
      }
    }

    const topSentences = selected.map(x => x.s);

    // Release memory
    for (const item of items) {
      if (item.sdr) SDR.release(item.sdr);
    }

    return (
      `${title} (Condensed from ${totalSentences || scored.length} sentences):\n\n` +
      topSentences.join("\n\n")
    );
  },

  /**
   * Disjoint-Set Union (Union-Find) with path compression and rank optimization
   * for resolving transitive graph node equivalence classes.
   */
  _createDSU() {
    const parent = new Map();
    const rank = new Map();
    const find = (i) => {
      if (!parent.has(i)) {
        parent.set(i, i);
        rank.set(i, 0);
        return i;
      }
      let root = i;
      while (root !== parent.get(root)) {
        root = parent.get(root);
      }
      let curr = i;
      while (curr !== root) {
        const nxt = parent.get(curr);
        parent.set(curr, root);
        curr = nxt;
      }
      return root;
    };
    const union = (i, j, preferFirst = true) => {
      const rootI = find(i);
      const rootJ = find(j);
      if (rootI === rootJ) return rootI;
      const rankI = rank.get(rootI) || 0;
      const rankJ = rank.get(rootJ) || 0;
      if (rankI < rankJ) {
        parent.set(rootI, rootJ);
        return rootJ;
      } else if (rankI > rankJ) {
        parent.set(rootJ, rootI);
        return rootI;
      } else {
        const leader = preferFirst ? rootI : rootJ;
        const follower = preferFirst ? rootJ : rootI;
        parent.set(follower, leader);
        rank.set(leader, rank.get(leader) + 1);
        return leader;
      }
    };
    return { find, union, parent };
  },

  /**
   * Semantic Deduplication
   * Merges highly similar nodes in the knowledge graph to reduce bloat using
   * Disjoint-Set Union (DSU) and cooperative non-blocking time slicing.
   */
  async deduplicate(agent) {
    if (!agent || !agent.graph) return 0;
    const nodes = agent.graph.nodes;
    const nodeIds = agent.graph.nodeIds;
    if (!nodeIds || nodeIds.length < 10) return 0;

    let mergedCount = 0;
    const dsu = this._createDSU();
    const mergePairs = []; // Array of { sourceId, targetId }
    const processed = new Set();
    
    // Deterministic O(1) cyclic pointer to ensure we systematically check the entire graph over time
    const len = nodeIds.length;
    const sampleSize = Math.min(len, 40);
    
    if (!this._dedupIdx || this._dedupIdx >= len) this._dedupIdx = 0;

    for (let i = 0; i < sampleSize; i++) {
      if (i > 0 && i % 8 === 0) {
        await Sys.yield();
      }

      const id = nodeIds[this._dedupIdx];
      this._dedupIdx = (this._dedupIdx + 1) % len;
      
      const node = nodes.get(id);
      if (!node || !node.sdr || processed.has(id)) continue;

      // Find candidates via LSH (O(1) lookup)
      const candidates = (BitIntel && BitIntel.lsh && typeof BitIntel.lsh.query === "function")
        ? BitIntel.lsh.query(node.sdr, 8)
        : [];

      for (const candId of candidates) {
        if (candId === id || processed.has(candId)) continue;
        const candNode = nodes.get(candId);
        if (!candNode || !candNode.sdr) continue;

        const sim = node.sdr.hybridSimilarity(candNode.sdr);
        if (sim > 0.85) {
          // Verify hyperdimensional neighborhood alignment using Octet Semantic Cloud
          const cloudA = BitwiseSemanticCloud.buildCloudForNode(id, agent.graph, 2);
          const cloudB = BitwiseSemanticCloud.buildCloudForNode(candId, agent.graph, 2);
          let cloudSim = 1.0;
          if (cloudA.superposedSDR && cloudB.superposedSDR) {
            const cosC = cloudA.superposedSDR.cosine(cloudB.superposedSDR);
            const pDistC = Bitwise.poincareDistance(cloudA.superposedSDR.b, cloudB.superposedSDR.b);
            cloudSim = 0.5 * cosC + 0.5 * (1.0 / (1.0 + pDistC));
          }
          
          if (cloudA.superposedSDR) SDR.release(cloudA.superposedSDR);
          if (cloudB.superposedSDR) SDR.release(cloudB.superposedSDR);
          for (const l of cloudA.layers) if (l.sdr) SDR.release(l.sdr);
          for (const l of cloudB.layers) if (l.sdr) SDR.release(l.sdr);

          // If semantic neighborhood clouds diverge, preserve both concepts
          if (cloudSim < 0.25 && agent.graph.nodes.size > 20) continue;

          // Use LogicEngine to check semantic identity
          const isIdentical = agent.logic
            ? agent.logic.checkSemanticIdentity(node.lbl, candNode.lbl)
            : sim > 0.98;

          if (isIdentical) {
            // Merge the one with lower belief or older into the higher belief one
            if ((node.blf || 0.5) >= (candNode.blf || 0.5)) {
              dsu.union(candId, id, false);
              mergePairs.push({ sourceId: candId, targetId: id });
              processed.add(candId);
            } else {
              dsu.union(id, candId, false);
              mergePairs.push({ sourceId: id, targetId: candId });
              processed.add(id);
              break; // Current node is merged, stop checking further candidates
            }
          }
        }
      }
      processed.add(id);
    }

    // Resolve transitive canonical leaders using DSU path compression
    const groups = new Map(); // canonicalLeaderId -> Set<sourceId>
    for (const pair of mergePairs) {
      const leaderId = dsu.find(pair.targetId);
      const sourceLeader = dsu.find(pair.sourceId);
      if (leaderId !== pair.sourceId && nodes.has(leaderId)) {
        if (!groups.has(leaderId)) groups.set(leaderId, new Set());
        groups.get(leaderId).add(pair.sourceId);
      } else if (sourceLeader !== pair.targetId && nodes.has(sourceLeader)) {
        if (!groups.has(sourceLeader)) groups.set(sourceLeader, new Set());
        groups.get(sourceLeader).add(pair.targetId);
      }
    }

    // Execute deduplication merges atomically
    let stepCount = 0;
    for (const [leaderId, sourceIdSet] of groups.entries()) {
      const targetNode = nodes.get(leaderId);
      if (!targetNode) continue;

      for (const sourceId of sourceIdSet) {
        if (sourceId === leaderId) continue;
        if (!nodes.has(sourceId)) continue;

        if (typeof agent.graph.mergeNodes === "function") {
          agent.graph.mergeNodes(leaderId, sourceId);
          mergedCount++;
        } else {
          const sourceNode = nodes.get(sourceId);
          if (sourceNode) {
            // Transfer outgoing edges without creating self-loops
            const oIds = sourceNode.oIds || [];
            for (let i = 0; i < oIds.length; i++) {
              const outId = oIds[i];
              if (outId !== leaderId && outId !== sourceId) {
                agent.graph.addNeighbor(
                  targetNode,
                  outId,
                  sourceNode.oNames ? sourceNode.oNames[i] : undefined,
                  sourceNode.oRels ? sourceNode.oRels[i] : undefined,
                );
              }
            }
            agent.graph.removeNode(sourceId);
            mergedCount++;
          }
        }
      }

      stepCount++;
      if (stepCount % 6 === 0) {
        await Sys.yield();
      }
    }

    if (mergedCount > 0) {
      bus.emit("SYS_LOG", {
        type: "MEM",
        msg: `Semantic Deduplication: Merged ${mergedCount} redundant concepts into canonical prototypes.`,
      });
    }
    return mergedCount;
  },

  /**
   * Semantic Compression
   * Merges redundant episodic memories into semantic prototypes using SDR centroids
   * with cooperative yielding and strict memory leak guards.
   */
  async compressSemanticSpace(agent) {
    if (!agent || !agent.graph) return 0;
    const nodes = agent.graph.nodes;
    const nodeIds = agent.graph.nodeIds;
    if (!nodeIds || nodeIds.length < 50) return 0;

    let compressedCount = 0;
    const clusters = new Map(); // bucketHash -> [nodeIds]

    // Fast-path: Utilize LSH dense buckets for intelligent O(1) cluster extraction
    const lshDenseBuckets = (BitIntel && BitIntel.lsh)
      ? (BitIntel.lsh.denseBuckets || (BitIntel.lsh.levels && BitIntel.lsh.levels[0] ? BitIntel.lsh.levels[0].denseBuckets : null))
      : null;
    const lshTables = (BitIntel && BitIntel.lsh)
      ? (BitIntel.lsh.tables || (BitIntel.lsh.levels && BitIntel.lsh.levels[0] ? BitIntel.lsh.levels[0].tables : null))
      : null;

    if (lshDenseBuckets && lshDenseBuckets.size > 0 && lshTables) {
      let bucketCount = 0;
      
      // Target mathematically densest buckets first to maximize compression ROI
      const denseArr = [...lshDenseBuckets].sort((a, b) => {
        const [bA, hA] = a.split(":");
        const [bB, hB] = b.split(":");
        const tA = lshTables[bA];
        const tB = lshTables[bB];
        const lenA = tA && tA.has(parseInt(hA, 10)) ? tA.get(parseInt(hA, 10)).length : 0;
        const lenB = tB && tB.has(parseInt(hB, 10)) ? tB.get(parseInt(hB, 10)).length : 0;
        return lenB - lenA;
      });
      
      for (let i = 0; i < denseArr.length && bucketCount < 30; i++) {
        const bucketId = denseArr[i];
        const [bStr, hStr] = bucketId.split(":");
        const b = parseInt(bStr, 10);
        const h = parseInt(hStr, 10);
        
        if (lshTables[b] && lshTables[b].has(h)) {
          const ids = lshTables[b].get(h);
          if (ids && ids.length >= 5) {
             const validIds = ids.filter(id => {
               const node = nodes.get(id);
               return node && !node.isCore && !node.isAbstract && !node.isPrototype;
             });
             if (validIds.length >= 5) {
                clusters.set(bucketId, validIds);
                bucketCount++;
             }
          }
        }
      }
    } else {
      // Fallback: Deterministic cyclic sampling instead of stochastic uniform
      const len = nodeIds.length;
      const sampleSize = Math.min(len, 150);
      if (!this._clusterIdx || this._clusterIdx >= len) this._clusterIdx = 0;
      
      for (let i = 0; i < sampleSize; i++) {
        const id = nodeIds[this._clusterIdx];
        this._clusterIdx = (this._clusterIdx + 1) % len;
        
        const node = nodes.get(id);
        if (!node || node.isCore || node.isAbstract || node.isPrototype || !node.sdr) continue;

        // Use the first band for clustering
        let h = 0;
        if (BitIntel.lsh) {
          if (typeof BitIntel.lsh._hash === "function") {
            h = BitIntel.lsh._hash(node.sdr, 0);
          } else if (BitIntel.lsh.levels && BitIntel.lsh.levels[0] && typeof BitIntel.lsh.levels[0]._hash === "function") {
            h = BitIntel.lsh.levels[0]._hash(node.sdr, 0);
          }
        }
        const bucket = `0:${h}`;
        if (!clusters.has(bucket)) clusters.set(bucket, []);
        clusters.get(bucket).push(id);
      }
    }

    let clusterIdx = 0;
    for (const [bucket, ids] of clusters.entries()) {
      clusterIdx++;
      if (clusterIdx % 6 === 0) {
        await Sys.yield();
      }

      if (ids.length < 5) continue;

      const clusterNodes = ids.map((id) => nodes.get(id)).filter(n => n && n.sdr);
      if (clusterNodes.length < 5) continue;

      const sdrs = clusterNodes.map((n) => n.sdr);
      const prototypeSDR = SDR.centroid(sdrs);

      let bestNode = clusterNodes[0];
      let maxSim = -1;
      for (const n of clusterNodes) {
        // Compute hybrid score: Cosine & Poincaré distance to prototype centroid * structural pageRank
        const sim = n.sdr.hybridSimilarity(prototypeSDR);
        const rankBonus = (n.pageRank !== undefined) ? (1.0 + (n.pageRank * 10)) : 1.0;
        const score = sim * rankBonus;
        
        if (score > maxSim) {
          maxSim = score;
          bestNode = n;
        }
      }

      const prototypeName = `Prototype: ${bestNode.lbl}`;
      const prototypeId = Sys.hash(prototypeName);

      if (nodes.has(prototypeId)) {
        SDR.release(prototypeSDR);
        continue;
      }

      const prototypeNode = agent.graph.add(prototypeName, 0.8, true);
      if (!prototypeNode) {
        SDR.release(prototypeSDR);
        continue;
      }

      if (prototypeNode.sdr && prototypeNode.sdr !== prototypeSDR) {
        SDR.release(prototypeNode.sdr);
      }
      prototypeNode.sdr = prototypeSDR;
      prototypeNode.isPrototype = true;
      prototypeNode.flags |= 32; // FLAG_AXIOM/PROTOTYPE

      for (const n of clusterNodes) {
        agent.graph.addNeighbor(n, prototypeId, prototypeName, "instance_of");
        agent.graph.addNeighbor(prototypeNode, n.id, n.lbl, "has_instance");

        const sim = n.sdr.hybridSimilarity(prototypeSDR);

        if (sim > 0.85) {
          n.flags |= 128; // FLAG_DISTILLED
          compressedCount++;
        }
      }
    }

    if (compressedCount > 0) {
      bus.emit("SYS_LOG", {
        type: "MEM",
        msg: `Semantic Compression: Merged ${compressedCount} nodes into prototypes.`,
      });
    }
    return compressedCount;
  },

  /**
   * LexRank / TextRank Spectral Graph-Theoretic Centrality Summarization (Erkan & Radev 2004 / Mihalcea 2004):
   * Constructs a stochastic Markov random walk adjacency graph over hyperdimensional SDR sentence vectors.
   * Performs PageRank power iteration with damping d=0.85 and MMR (Maximal Marginal Relevance) redundancy suppression.
   * @param {string|Array<string>} textOrSentences Input text or array of sentence strings
   * @param {Object} [options] { maxSentences: number, similarityThreshold: number, dampingFactor: number, mmrLambda: number }
   * @returns {{ summaryText: string, selectedSentences: Array<{ sentence: string, rankScore: number, index: number }>, graphCentrality: Float64Array, sentenceCount: number }}
   */
  computeLexRankSummary(textOrSentences, options = {}) {
    const maxSentences = options.maxSentences || 3;
    const threshold = options.similarityThreshold !== undefined ? options.similarityThreshold : 0.12;
    const damping = options.dampingFactor !== undefined ? options.dampingFactor : 0.85;
    const mmrLambda = options.mmrLambda !== undefined ? options.mmrLambda : 0.70;

    let sentences = [];
    if (typeof textOrSentences === "string") {
      sentences = textOrSentences.match(/[^.!?\n]+[.!?\n]+/g) || [textOrSentences];
    } else if (Array.isArray(textOrSentences)) {
      sentences = textOrSentences;
    }

    const cleanSentences = sentences
      .map(s => s.trim())
      .filter(s => s.length >= 8);

    const N = cleanSentences.length;
    if (N === 0) {
      return { summaryText: "", selectedSentences: [], graphCentrality: new Float64Array(0), sentenceCount: 0 };
    }
    if (N === 1) {
      return {
        summaryText: cleanSentences[0],
        selectedSentences: [{ sentence: cleanSentences[0], rankScore: 1.0, index: 0 }],
        graphCentrality: new Float64Array([1.0]),
        sentenceCount: 1
      };
    }

    // 1. Generate SDR vectors for each sentence
    const sdrs = cleanSentences.map(s => SDR.simHash(s));

    // 2. Build Adjacency Matrix B_ij
    const adj = Array.from({ length: N }, () => new Float64Array(N));
    const degree = new Float64Array(N);

    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        if (i === j) {
          adj[i][j] = 0;
        } else {
          const sim = sdrs[i].hybridSimilarity(sdrs[j]);
          if (sim >= threshold) {
            adj[i][j] = sim;
            degree[i] += sim;
          } else {
            adj[i][j] = 0;
          }
        }
      }
    }

    // 3. Construct Transition Matrix M_ij = adj[i][j] / degree[i]
    const M = Array.from({ length: N }, () => new Float64Array(N));
    for (let i = 0; i < N; i++) {
      if (degree[i] > 0) {
        for (let j = 0; j < N; j++) {
          M[i][j] = adj[i][j] / degree[i];
        }
      } else {
        for (let j = 0; j < N; j++) {
          M[i][j] = 1.0 / N; // Uniform random restart
        }
      }
    }

    // 4. Power Iteration for PageRank Stationary Distribution
    let p = new Float64Array(N).fill(1.0 / N);
    const maxIters = 40;
    const eps = 1e-5;

    for (let iter = 0; iter < maxIters; iter++) {
      const nextP = new Float64Array(N);
      for (let j = 0; j < N; j++) {
        let incoming = 0;
        for (let i = 0; i < N; i++) {
          incoming += p[i] * M[i][j];
        }
        nextP[j] = (1.0 - damping) / N + damping * incoming;
      }

      let diff = 0;
      for (let i = 0; i < N; i++) {
        diff += Math.abs(nextP[i] - p[i]);
      }
      p = nextP;
      if (diff < eps) break;
    }

    // 5. MMR (Maximal Marginal Relevance) Greedy Selection
    const selectedIndices = [];
    const remaining = new Set(Array.from({ length: N }, (_, idx) => idx));
    const targetK = Math.min(maxSentences, N);

    while (selectedIndices.length < targetK && remaining.size > 0) {
      let bestIdx = -1;
      let bestMMR = -Infinity;

      for (const candIdx of remaining) {
        const rankSalience = p[candIdx];
        let maxOverlap = 0;

        for (const selIdx of selectedIndices) {
          const sim = sdrs[candIdx].hybridSimilarity(sdrs[selIdx]);
          if (sim > maxOverlap) maxOverlap = sim;
        }

        const mmrScore = mmrLambda * rankSalience - (1.0 - mmrLambda) * maxOverlap;
        if (mmrScore > bestMMR) {
          bestMMR = mmrScore;
          bestIdx = candIdx;
        }
      }

      if (bestIdx >= 0) {
        selectedIndices.push(bestIdx);
        remaining.delete(bestIdx);
      } else {
        break;
      }
    }

    // Preserve chronological ordering for coherence
    selectedIndices.sort((a, b) => a - b);

    const selectedSentences = selectedIndices.map(idx => ({
      sentence: cleanSentences[idx],
      rankScore: p[idx],
      index: idx
    }));

    const summaryText = selectedSentences.map(s => s.sentence).join(" ");

    for (const sdr of sdrs) SDR.release(sdr);

    return {
      summaryText,
      selectedSentences,
      graphCentrality: p,
      sentenceCount: N
    };
  }
};

