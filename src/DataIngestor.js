import "../vendor/jszip.min.js";
import { BitwiseSemanticCloud } from "./intel/BitwiseSemanticCloud.js";
// Dynamic access avoids circular ESM module initialization loops
const getOctopus = () => (typeof window !== "undefined" ? window.Octopus : null);
import { Sys, UIUtils, Profiler, Bitwise, RNG } from "./utils.js";
import { FastBitSet, SDR } from "./structs.js";
import { BitIntel } from "./BitIntel.js";
import { semanticSpace } from "./core/SemanticSpace.js";
import { bus } from "./bus.js";
import { VFS } from "./vfs.js";
import { MODALITY } from "./constants.js";
import { SemanticDataLoader } from "./agent/SemanticDataLoader.js";
import { INGEST_PROVENANCE } from "./cognition/ProvenanceGate.js";
async function getJSZip() {
  if (typeof window !== "undefined" && window.JSZip) return window.JSZip;
  try {
    const mod = await import("jszip");
    return mod.default || mod;
  } catch (e) {
    return typeof window !== "undefined" ? window.JSZip : null;
  }
}

const UI = {
  log: (type, msg) => bus.emit("SYS_LOG", { type, msg }),
  updLattice: (nodes) => bus.emit("SYS_LATTICE", nodes),
};

export const DataIngestor = {
  files: new Map(),
  _isDirty: false,
  stats: { processed: 0 },
  STATE: {
    INIT: 1,
    PARSING: 2,
    STUDYING: 4,
    EXHAUSTED: 8,
    STRUCTURED: 16,
    BINARY: 32,
  },
  _loopTimeout: null,
  _adaptiveInterval: 1500,

  init() {
    if (this._initialized) return;
    this._initialized = true;
    if (typeof window !== "undefined") window.DataIngestor = this;
    const drop = document.getElementById("vfs-dropzone");
    const inp = document.getElementById("vfs-file-input");
    if (!drop || !inp) return;
    drop.onclick = () => inp.click();
    drop.ondragover = (e) => {
      e.preventDefault();
      drop.style.borderColor = "var(--blue)";
      drop.style.backgroundColor = "var(--surface)";
    };
    drop.ondragleave = (e) => {
      e.preventDefault();
      drop.style.borderColor = "var(--border2)";
      drop.style.backgroundColor = "transparent";
    };
    drop.ondrop = (e) => {
      e.preventDefault();
      drop.style.borderColor = "var(--border2)";
      drop.style.backgroundColor = "transparent";
      if (e.dataTransfer.files.length) this.handleFiles(e.dataTransfer.files);
    };
    inp.onchange = (e) => {
      if (e.target.files.length) this.handleFiles(e.target.files);
      inp.value = "";
    };
    bus.on("VFS_FILE_WRITTEN", ({ path, content, origin, generatedBySelf, isScratchpad }) => {
      if (this.isSelfGeneratedOrScratchpad(path, { origin, generatedBySelf, isScratchpad })) {
        // Silently exclude internal scratchpads, cognitive logs, and self-generated files
        // without polluting the event bus or triggering DOM UI thrashing during reasoning.
        return;
      }
      // User Directive: Avoid automatic VFS ingestion.
      // Files will be scanned on-demand (e.g., via search or explicit agent request).
      UI.log("VFS", `File saved to VFS: [${path}]. Available for on-demand chunk scanning and search.`);
    });
    this.syncWithVFS();
    this.startLoop();
  },
  isSelfGeneratedOrScratchpad(filePathOrName, metadata = {}) {
    if (!filePathOrName) return true;
    if (metadata.origin === 'self' || metadata.generatedBySelf || metadata.isScratchpad) {
      return true;
    }
    const lower = filePathOrName.toLowerCase();
    if (
      lower.startsWith("/scratch/") ||
      lower.startsWith("/tmp/") ||
      lower.startsWith("/cache/") ||
      lower.startsWith("/memory/") ||
      lower.startsWith("/goals/") ||
      lower.startsWith("/logs/") ||
      lower.startsWith("/audits/") ||
      lower.startsWith("/temp/")
    ) {
      return true;
    }
    const filename = lower.split("/").pop();
    if (
      filename.includes("scratch") ||
      filename.includes("tmp") ||
      filename.includes("temp") ||
      filename.includes("self_") ||
      filename.includes("tools_audit") ||
      filename.includes("system_log") ||
      filename.endsWith(".tmp") ||
      filename.endsWith(".scratch")
    ) {
      return true;
    }
    return false;
  },
  markFileDigestedInVFS(pathOrName) {
    if (!VFS || !VFS.files) return;
    let targetPath = null;
    if (VFS.files.has(pathOrName)) {
      targetPath = pathOrName;
    } else {
      for (const [p] of VFS.files.entries()) {
        if (p === pathOrName || p.endsWith("/" + pathOrName)) {
          targetPath = p;
          break;
        }
      }
    }
    if (targetPath) {
      const vfile = VFS.files.get(targetPath);
      if (vfile) {
        vfile.digested = true;
        vfile.digestedAt = Date.now();
        VFS._dirtySet.add(targetPath);
        VFS.scheduleSave();
      }
    }
  },
  async syncWithVFS() {
    try {
      if (!VFS || !VFS.files) return;
      let skippedCount = 0;
      let queuedCount = 0;
      for (const [path, fileInfo] of VFS.files.entries()) {
        if (!fileInfo) continue;
        if (this.isSelfGeneratedOrScratchpad(path, fileInfo)) {
          continue; // Skip self-generated and scratchpad files from epistemic learning
        }
        if (fileInfo.digested) {
          skippedCount++;
          continue; // Already 100% learned and retained in Knowledge Graph
        }
        // User Directive: Avoid automatic VFS ingestion on boot which causes stalling.
        // Instead, files will be scanned on-demand (e.g., via search or explicit agent request).
        skippedCount++;
      }
      if (skippedCount > 0) {
        UI.log("VFS", `Restored Knowledge Graph index for ${skippedCount} VFS file(s). Ingestion is now on-demand.`);
      }
    } catch (e) {
      console.error("DataIngestor VFS sync error:", e);
    }
  },
  startLoop() {
    if (this._loopTimeout) clearTimeout(this._loopTimeout);
    const tick = () => {
      try {
        const queueDepth = BitIntel.batcher.queueDepth;
        if (queueDepth > 150) {
          this._adaptiveInterval = Math.min(800, this._adaptiveInterval + 50);
        } else if (queueDepth > 50) {
          this._adaptiveInterval = Math.min(400, this._adaptiveInterval + 25);
        } else if (queueDepth < 20) {
          this._adaptiveInterval = Math.max(100, this._adaptiveInterval - 25);
        }

        if (this.files.size > 0) {
          if (typeof window !== "undefined" && window.requestIdleCallback) {
            window.requestIdleCallback(() => this.processLoop(), { timeout: 200 });
          } else {
            this.processLoop();
          }
        }
      } catch (e) {
        console.error("DataIngestor loop error:", e);
      }
      this._loopTimeout = setTimeout(tick, this._adaptiveInterval);
    };
    tick();
  },
  async handleFiles(fileList) {
    for (let f of fileList) {
      try {
        if (f.name.toLowerCase().endsWith('.zip')) {
          UI.log("SYS", `Unzipping ${f.name}...`);
          const JSZipLib = await getJSZip();
          if (!JSZipLib) {
            UI.log("ERR", `Cannot unzip ${f.name}: JSZip library unavailable.`);
            continue;
          }
          const zip = new JSZipLib();
          const zipContent = await zip.loadAsync(f);
          
          let count = 0;
          for (const [relativePath, zipEntry] of Object.entries(zipContent.files)) {
             if (!zipEntry.dir) {
                // only text files for now
                if (relativePath.match(/\.(txt|md|csv|json|js|html|css|ts)$/i)) {
                   const txt = await zipEntry.async("text");
                   const baseName = relativePath.split('/').pop();
                   await VFS.write(`/uploads/${baseName}`, txt);
                   this.addFile(baseName, txt, { path: `/uploads/${baseName}` });
                   count++;
                   await Sys.yield();
                }
             }
          }
          UI.log("SYS", `Extracted ${count} files from ${f.name}.`);
        } else {
          const txt = await f.text();
          await VFS.write(`/uploads/${f.name}`, txt);
          this.addFile(f.name, txt, { path: `/uploads/${f.name}` });
          await Sys.yield();
        }
      } catch (e) {
         console.error("File ingest error", e);
         UI.log("ERR", `Failed to ingest ${f.name}`);
      }
    }
  },
  async ingestFile(path) {
    const fileInfo = VFS ? VFS.files.get(path) : null;
    if (this.isSelfGeneratedOrScratchpad(path, fileInfo || {})) {
      UI.log("WARN", `Ingest skipped: [${path}] is self-generated or scratchpad.`);
      return `Skipped ${path}: Self-generated and scratchpad files are excluded from epistemic learning to prevent wisdom degradation loops.`;
    }
    let content = await VFS.read(path);
    if (!content) {
      UI.log("ERR", `Ingest failed: File not found [${path}]`);
      return `File not found: ${path}`;
    }

    if (content instanceof ArrayBuffer || content instanceof Uint8Array) {
      try {
        content = new TextDecoder().decode(content);
      } catch (e) {
        content = String(content || "");
      }
    }

    const filename = path.split("/").pop();
    this.addFile(filename, content, { path, ...fileInfo });
    return `Ingested ${filename} (${content.length} bytes) into working memory.`;
  },
  async addFile(name, text, options = {}) {
    if (this.isSelfGeneratedOrScratchpad(options.path || name, options)) {
      UI.log("VFS", `[DataIngestor Guard] Refused learning queue for self-generated file [${name}].`);
      return;
    }
    if (text instanceof ArrayBuffer || text instanceof Uint8Array) {
      try {
        text = new TextDecoder().decode(text);
      } catch (e) {
        text = String(text || "");
      }
    }
    if (typeof text !== "string") {
      text = String(text || "");
    }
    if (!text || text.trim().length < 5) return;
    const id = Sys.hash(name.toLowerCase());

    if (this.files.has(id)) {
      UI.log("VFS", `Re-ingesting updated file: ${name}`);
      this.files.delete(id);
    }

    const ext = name.split(".").pop().toLowerCase();
    let isStructured =
      ext === "json" ||
      ext === "csv" ||
      ext === "html" ||
      ext === "htm" ||
      ext === "xml";
    let isBinary = ["png", "jpg", "jpeg", "gif", "mp3", "wav", "bin"].includes(
      ext,
    );

    // Initialize file entry
    this.files.set(id, {
      id,
      name,
      path: options.path || name,
      size: text.length,
      chunks: [],
      bitset: new FastBitSet(0),
      stateMask: isStructured
        ? this.STATE.PARSING | this.STATE.STRUCTURED
        : isBinary
          ? this.STATE.PARSING | this.STATE.BINARY
          : this.STATE.PARSING,
      passes: 0,
    });
    this._isDirty = true;
    this.updateUI();

    if (isStructured) {
      this.processStructured(id, name, text, ext);
      return;
    }

    if (isBinary) {
      const file = this.files.get(id);
      const metadata = `File: ${name}. Type: ${ext}. Size: ${text.length} bytes. Modality: BINARY.`;
      file.chunks.push({ id: 0, text: metadata, reads: 0, novelTokens: -1 });
      file.stateMask = this.STATE.STUDYING | this.STATE.BINARY;
      file.bitset = new FastBitSet(1);
      UI.log("VFS", `Ingested binary metadata for ${name}.`);
      this._isDirty = true;
      this.updateUI();
      return;
    }

    // Process text in chunks to avoid freezing UI
    const CHUNK_SIZE = 50000; // 50KB per tick
    let offset = 0;
    let leftover = "";

    const processNext = async () => {
      if (offset >= text.length) {
        // Finalize
        const file = this.files.get(id);
        if (file) {
          if (leftover.trim().length > 0) {
            file.chunks.push({
              id: file.chunks.length,
              text: leftover,
              reads: 0,
              novelTokens: -1,
            });
          }
          file.stateMask = this.STATE.STUDYING;
          file.bitset = new FastBitSet(file.chunks.length);
          UI.log("VFS", `Parsed ${name}: ${file.chunks.length} chunks.`);
          this._isDirty = true;
          this.updateUI();
        }
        return;
      }

      const end = Math.min(offset + CHUNK_SIZE, text.length);
      const slice = leftover + text.substring(offset, end);

      // Find safe boundary (sentence, newline, space, or max 2000 chars)
      let cut = -1;
      if (end < text.length) {
        const lastDot = slice.lastIndexOf(".");
        const lastEx = slice.lastIndexOf("!");
        const lastQ = slice.lastIndexOf("?");
        const lastNL = slice.lastIndexOf("\n");
        const lastSpace = slice.lastIndexOf(" ");
        cut = Math.max(lastDot, lastEx, lastQ);
        if (cut === -1) cut = lastNL;
        if (cut === -1) cut = lastSpace;
        if (cut === -1 && slice.length > 2000) cut = 2000;
      }

      let toProcess = slice;
      if (cut !== -1) {
        toProcess = slice.substring(0, cut + 1);
        leftover = slice.substring(cut + 1);
      } else if (end < text.length) {
        leftover = slice;
        toProcess = "";
      } else {
        leftover = "";
      }

      const file = this.files.get(id);
      if (!file) return; // File deleted during parsing

      if (toProcess.trim().length > 0) {
        let sentences = toProcess.match(/[^.!?\r\n]+[.!?\r\n]*/g);
        if (!sentences && toProcess.trim()) sentences = [toProcess];

        if (sentences) {
          let currentChunk = "";
          for (let s of sentences) {
            if (currentChunk.length + s.length > 600) {
              if (currentChunk.length > 0) {
                file.chunks.push({
                  id: file.chunks.length,
                  text: currentChunk,
                  reads: 0,
                  novelTokens: -1,
                });
              }
              currentChunk = s;
            } else {
              currentChunk += " " + s;
            }
          }
          if (currentChunk.trim().length > 0) {
            file.chunks.push({
              id: file.chunks.length,
              text: currentChunk,
              reads: 0,
              novelTokens: -1,
            });
          }
        }
      }

      offset += CHUNK_SIZE;
      this._isDirty = true;
      this.updateUI(); // Show progress?
      setTimeout(processNext, 10); // Yield to event loop
    };

    processNext();
  },
  async processStructured(id, name, text, ext) {
    const file = this.files.get(id);
    if (!file) return;

    try {
      // Step 27: Multi-modal Sensory Integration
      // Add metadata chunk to ground the AI's knowledge about the format
      file.chunks.push({
        id: 0,
        text: `This is a structured file of type ${ext.toUpperCase()}. Name: ${name}.`,
        reads: 0,
        novelTokens: -1,
      });

      if (ext === "json") {
        const data = JSON.parse(text);
        const flattened = this.flattenObject(data);
        for (const [key, val] of Object.entries(flattened)) {
          file.chunks.push({
            id: file.chunks.length,
            text: `JSON Property [${key}]: ${val}`,
            reads: 0,
            novelTokens: -1,
          });
        }
      } else if (ext === "csv") {
        const lines = text.split(/\r?\n/);
        if (lines.length > 1) {
          const headers = lines[0].split(",").map((h) => h.trim());
          for (let i = 1; i < lines.length; i++) {
            if (!lines[i].trim()) continue;
            const values = lines[i].split(",").map((v) => v.trim());
            let rowText = `CSV Row ${i}: `;
            for (let j = 0; j < headers.length; j++) {
              if (values[j]) rowText += `${headers[j]} is ${values[j]}. `;
            }
            if (rowText)
              file.chunks.push({
                id: file.chunks.length,
                text: rowText,
                reads: 0,
                novelTokens: -1,
              });
          }
        }
      } else if (ext === "html" || ext === "htm" || ext === "xml") {
        // Basic HTML/XML stripping and semantic extraction
        // Remove scripts and styles
        let cleanText = text.replace(
          /<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi,
          " ",
        );
        cleanText = cleanText.replace(
          /<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi,
          " ",
        );

        // Extract some structure like headings or title
        const titleMatch = cleanText.match(/<title[^>]*>([^<]+)<\/title>/i);
        if (titleMatch) {
          file.chunks.push({
            id: file.chunks.length,
            text: `Document Title: ${titleMatch[1].trim()}`,
            reads: 0,
            novelTokens: -1,
          });
        }

        // Strip all remaining tags
        cleanText = cleanText.replace(/<[^>]+>/g, " ");
        // Decode basic HTML entities
        cleanText = cleanText
          .replace(/&nbsp;/g, " ")
          .replace(/&amp;/g, "&")
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">");

        // Process as text chunks
        let sentences = cleanText.match(/[^.!?]+[.!?]+/g);
        if (!sentences && cleanText.trim()) sentences = [cleanText];

        if (sentences) {
          let currentChunk = "";
          for (let s of sentences) {
            s = s.trim();
            if (!s) continue;
            if (currentChunk.length + s.length > 600) {
              if (currentChunk.length > 0) {
                file.chunks.push({
                  id: file.chunks.length,
                  text: `HTML Content: ${currentChunk}`,
                  reads: 0,
                  novelTokens: -1,
                });
              }
              currentChunk = s;
            } else {
              currentChunk += " " + s;
            }
          }
          if (currentChunk.trim().length > 0) {
            file.chunks.push({
              id: file.chunks.length,
              text: `HTML Content: ${currentChunk}`,
              reads: 0,
              novelTokens: -1,
            });
          }
        }
      }

      file.stateMask = this.STATE.STUDYING | this.STATE.STRUCTURED;
      file.bitset = new FastBitSet(file.chunks.length);
      UI.log(
        "VFS",
        `Parsed structured ${name}: ${file.chunks.length} entries.`,
      );
      this._isDirty = true;
      this.updateUI();
    } catch (e) {
      UI.log("ERR", `Failed to parse structured file ${name}: ${e.message}`);
      this.deleteFile(id);
    }
  },
  flattenObject(obj, prefix = "") {
    let result = {};
    for (let key in obj) {
      const newKey = prefix ? `${prefix}.${key}` : key;
      if (typeof obj[key] === "object" && obj[key] !== null) {
        Object.assign(result, this.flattenObject(obj[key], newKey));
      } else {
        result[newKey] = obj[key];
      }
    }
    return result;
  },
  processLoop() {
    Profiler.start("DataIngestor.processLoop");
    const Octopus = getOctopus();
    if (!Octopus || BitIntel.batcher.queueDepth > 150) {
      Profiler.end("DataIngestor.processLoop");
      return;
    }
    let didWork = false;
    let totalOpsPushed = 0;
    const MAX_OPS_PER_TICK = BitIntel.batcher.queueDepth < 50 ? 12 : 4;

    const now = Date.now();
    const toEvict = [];

    for (let [id, file] of this.files) {
      if ((file.stateMask & this.STATE.EXHAUSTED) === this.STATE.EXHAUSTED) {
        if (!file.completedAt) {
          file.completedAt = now;
        } else if (now - file.completedAt > 3000) {
          toEvict.push(id);
        }
        continue;
      }
      if (file.stateMask & this.STATE.STUDYING) {
        let pending = [];
        file.nextSearchIdx = file.nextSearchIdx || 0;
        let idx = file.bitset.nextClear(file.nextSearchIdx);
        while (
          idx !== -1 &&
          pending.length < 5 &&
          totalOpsPushed + pending.length < MAX_OPS_PER_TICK
        ) {
          if (!file.chunks[idx].queued || (file.chunks[idx].queued && (Date.now() - (file.chunks[idx].queuedAt || 0) > 30000))) {
            pending.push(file.chunks[idx]);
            file.chunks[idx].queued = true;
            file.chunks[idx].queuedAt = Date.now();
          }
          idx = file.bitset.nextClear(idx + 1);
        }
        
        // Fast-forward the search index to avoid O(N^2) search times on large files
        if (pending.length > 0) {
          const lastChunk = pending[pending.length - 1];
          file.nextSearchIdx = ((lastChunk.id !== undefined ? lastChunk.id : lastChunk.idx) || 0) + 1;
        } else if (idx === -1) {
           file.nextSearchIdx = 0; // Reset if we hit the end
        }
        if (pending.length === 0) {
          if (file.chunks.length > 0 && file.bitset.popcount() === file.chunks.length) {
            if (!(file.stateMask & this.STATE.EXHAUSTED)) {
              file.stateMask |= this.STATE.EXHAUSTED;
              file.completedAt = Date.now();
              didWork = true;
              if (Octopus.knowledge && typeof Octopus.knowledge.clusterKnowledge === "function") {
                Octopus.knowledge.clusterKnowledge();
              }
              UI.log("VFS", `[${file.name}] 100% learned & distilled into Knowledge Graph Axioms.`);
            }
          }
          continue;
        }
        totalOpsPushed += pending.length;
        let ops = pending.map((chunk) => () => {
          let chunkSdr = null;
          try {
            chunk.queued = false;
            chunk.reads++;

            // Grounding: Ingest chunk text into Agent Core Knowledge Manager
            let ingested = false;
            if (Octopus.knowledge && typeof Octopus.knowledge.ingest === "function") {
              Octopus.knowledge.ingest(chunk.text, 0.8, 0, {
                provenance: INGEST_PROVENANCE.USER_INPUT,
              });
              ingested = true;
            }

            let tokens = Sys.filterNaturalLanguageTokens(Sys.tokenize(chunk.text));

            // Semantic Grounding: Observe sentence web and global context if not already done via ingest
            if (!ingested && tokens.length > 0) {
              semanticSpace.observe(tokens, Octopus.ctxSDR || null);
            }

            let activeTokens = 0;
            let concepts = [...tokens];
            for (let i = 0; i < tokens.length - 1; i++) {
              if (tokens[i].length >= 2 && tokens[i + 1].length >= 2)
                concepts.push(tokens[i] + " " + tokens[i + 1]);
            }

            let tf = new Map();
            let maxTf = 0;
            for (let t of concepts) {
              if (t.length >= 2) {
                let c = (tf.get(t) || 0) + 1;
                tf.set(t, c);
                if (c > maxTf) maxTf = c;
                activeTokens++;
              }
            }

            let novel = 0;
            let scored = [];
            for (let [t, count] of tf) {
              let isNew = BitIntel.isNovel(t);
              if (isNew) {
                novel++;
              }
              BitIntel.trackConcept(t);

              let df = BitIntel.cms.query(t);
              let sTF = ((count * 1000) / (maxTf || 1)) | 0;
              let bitLen = Sys.fastLog2_32((df + 1) >>> 0);
              let sIDF = (1000 / (1 + bitLen)) | 0;
              let tfidf = (sTF * sIDF) >> 10;
              scored.push({ t, tfidf, isNew });
            }
            scored.sort((a, b) => b.tfidf - a.tfidf);

            chunk.novelTokens = novel;

            chunkSdr = SDR.simHash(chunk.text);
            chunkSdr.modality =
              file.stateMask & this.STATE.STRUCTURED
                ? MODALITY.STRUCTURED
                : file.stateMask & this.STATE.BINARY
                  ? MODALITY.BINARY
                  : MODALITY.TEXT;

            let neighbors = BitIntel.findNeighbors(
              chunkSdr,
              Octopus.graph.nodes,
              1,
            );
            let chunkTruth = 0.6;
            if (neighbors.length > 0) {
              chunkTruth = Math.max(0.3, Math.min(0.95, neighbors[0].sim));
            }

            // Ensure file node exists in Knowledge Graph AND Working Memory
            const fileLbl = file.name.startsWith("file:")
              ? file.name
              : `file:${file.name}`;
            let fileGraphNode = Octopus.graph.nodes.get(Sys.hash(fileLbl));
            if (!fileGraphNode) {
              fileGraphNode = Octopus.graph.add(fileLbl, 0.9, true);
            }
            const fileWMNode = Octopus.workingMemory.add(fileLbl, 0.9);

            // Ground top salient concepts into persistent Knowledge Graph AND Working Memory (bounded top 4 to prevent quadratic graph churn)
            let top = scored.slice(0, 4);
            for (let i = 0; i < top.length; i++) {
              let item = top[i];
              // Add concept to Knowledge Graph
              let gNode = Octopus.graph.nodes.get(Sys.hash(item.t));
              if (!gNode) {
                gNode = Octopus.graph.add(item.t, chunkTruth);
              }
              BitIntel.sdm.write(gNode.sdr);
              BitIntel.sdmWrites++;

              // Add concept to Working Memory
              const wmNode = Octopus.workingMemory.add(
                item.t,
                chunkTruth,
                false,
                chunkSdr.modality,
              );

              // Explicitly link file node <-> concept node in Knowledge Graph
              Octopus.graph.addNeighbor(
                fileGraphNode,
                gNode.id,
                gNode.lbl,
                "contains",
              );
              Octopus.graph.addNeighbor(
                gNode,
                fileGraphNode.id,
                fileGraphNode.lbl,
                "in_file",
              );

              // Link in Working Memory
              Octopus.workingMemory.addNeighbor(
                fileWMNode,
                wmNode.id,
                wmNode.lbl,
              );
              Octopus.workingMemory.addNeighbor(
                wmNode,
                fileWMNode.id,
                fileWMNode.lbl,
              );

              // Bounded sequential linking: connect to the immediate prior context item only
              let ctx = Octopus.workingMemory.contextWindow;
              if (ctx && ctx.length > 0) {
                const prior = ctx[ctx.length - 1];
                if (prior && prior.id !== wmNode.id) {
                  Octopus.workingMemory.addNeighbor(wmNode, prior.id, prior.lbl);
                  Octopus.workingMemory.addNeighbor(prior, wmNode.id, wmNode.lbl);
                  BitIntel.adjMatrix.addEdge(wmNode.id, prior.id);
                }
              }
              Octopus.workingMemory.trackSequence(wmNode);
            }

            // Feed chunk into the agent's main cognitive pipeline (KnowledgeManager, etc.)
            // (Already ingested at the start of the chunk processing)

            // Logical Deduction Layer
            const propositions = BitIntel.deductor.extract(chunk.text);
            for (const prop of propositions) {
              let subGNode = Octopus.graph.nodes.get(Sys.hash(prop.subject));
              if (!subGNode)
                subGNode = Octopus.graph.add(prop.subject, chunkTruth);

              let objGNode = Octopus.graph.nodes.get(Sys.hash(prop.object));
              if (!objGNode)
                objGNode = Octopus.graph.add(prop.object, chunkTruth);

              const subWMNode = Octopus.workingMemory.add(
                prop.subject,
                chunkTruth,
                false,
                chunkSdr.modality,
              );
              const objWMNode = Octopus.workingMemory.add(
                prop.object,
                chunkTruth,
                false,
                chunkSdr.modality,
              );

              const relMap = {
                is_a: "is_a",
                has_a: "has_a",
                all_are: "all_are",
                inverse: "not_a",
              };
              const graphRel = relMap[prop.type] || "assoc";

              Octopus.graph.addNeighbor(
                subGNode,
                objGNode.id,
                objGNode.lbl,
                graphRel,
              );
              Octopus.workingMemory.addNeighbor(
                subWMNode,
                objWMNode.id,
                objWMNode.lbl,
                graphRel,
              );

              // Link file to subject & object
              Octopus.graph.addNeighbor(
                fileGraphNode,
                subGNode.id,
                subGNode.lbl,
                "contains",
              );
              Octopus.graph.addNeighbor(
                fileGraphNode,
                objGNode.id,
                objGNode.lbl,
                "contains",
              );

              if (subGNode.isCore || (subGNode.act > 0.8 && RNG.next() < 0.2)) {
                BitIntel.batcher.pushKeyed(`flywheel_${subGNode.id}`, async () => {
                  if (BitIntel.deductor && typeof BitIntel.deductor.runEpistemicFlywheel === "function") {
                    await BitIntel.deductor.runEpistemicFlywheel(subGNode.id, 2);
                    if (objGNode && objGNode.isCore) await BitIntel.deductor.runEpistemicFlywheel(objGNode.id, 2);
                  } else {
                    const inferences = await BitIntel.deductor.deduce(subGNode.id);
                    for (const inf of inferences) {
                      const targetNode = Octopus.graph.nodes.get(inf.object);
                      if (targetNode) {
                        Octopus.graph.addNeighbor(
                          subGNode,
                          targetNode.id,
                          targetNode.lbl,
                          inf.relation,
                        );
                        Octopus.workingMemory.addNeighbor(
                          subWMNode,
                          targetNode.id,
                          targetNode.lbl,
                          inf.relation,
                        );
                        UI.log(
                          "ACT",
                          `Autonomous Inference from file [${file.name}]: ${inf.evidence}`,
                        );
                      }
                    }
                  }
                });
              }

              const cleanRelLbl = "rel_" + (Sys.cleanConceptLabel(`${prop.subject}_${prop.type}_${prop.object}`) || `${subGNode.lbl}_${objGNode.lbl}`);
              let relGNode = Octopus.graph.nodes.get(Sys.hash(cleanRelLbl));
              if (!relGNode) relGNode = Octopus.graph.add(cleanRelLbl, chunkTruth, true);

              const relWMNode = Octopus.workingMemory.add(
                cleanRelLbl,
                chunkTruth,
                false,
                chunkSdr.modality,
              );

              Octopus.graph.addNeighbor(
                relGNode,
                subGNode.id,
                subGNode.lbl,
                "subject",
              );
              Octopus.graph.addNeighbor(
                relGNode,
                objGNode.id,
                objGNode.lbl,
                "object",
              );
              Octopus.workingMemory.addNeighbor(
                relWMNode,
                subWMNode.id,
                subWMNode.lbl,
                "subject",
              );
              Octopus.workingMemory.addNeighbor(
                relWMNode,
                objWMNode.id,
                objWMNode.lbl,
                "object",
              );

              BitIntel.adjMatrix.addDirectedEdge(subGNode.id, relGNode.id);
              BitIntel.adjMatrix.addDirectedEdge(relGNode.id, objGNode.id);
            }



            for (let i = 0; i < tokens.length - 1; i++) {
              let t1 = tokens[i],
                t2 = tokens[i + 1];
              if (t1.length >= 2 && t2.length >= 2) {
                let n1 = Octopus.graph.nodes.get(Sys.hash(t1));
                let n2 = Octopus.graph.nodes.get(Sys.hash(t2));
                if (!n1) n1 = Octopus.graph.add(t1, chunkTruth);
                if (!n2) n2 = Octopus.graph.add(t2, chunkTruth);
                Octopus.graph.addNeighbor(n1, n2.id, n2.lbl, "followed_by");
                BitIntel.adjMatrix.addDirectedEdge(n1.id, n2.id);
              }
            }
            
            // --- OCTET CLOUD & LARGE DOCUMENT SEMANTIC CLOUD PROCESSING ---
            let validTokens_cloud = tokens.filter(t => t.length > 2);
            if (validTokens_cloud.length > 0) {
               if (validTokens_cloud.length > 200) {
                  // Asynchronous Batched Processing for large multi-page document clouds
                  BitwiseSemanticCloud.buildLargeDocumentCloudAsync(validTokens_cloud, Octopus.graph, {
                     chunkSize: 64,
                     batchTokens: 256
                  }).then(macroCloud => {
                     if (Octopus.workingMemory && Octopus.workingMemory.contextSDR) {
                        Bitwise.or(Octopus.workingMemory.contextSDR.b, macroCloud.macroSDR.b, Octopus.workingMemory.contextSDR.b);
                     }
                     UI.log("VFS", `Batched Bitwise Cloud: Synthesized macro cloud across ${macroCloud.totalTokens} tokens (${macroCloud.totalChunks} chunks).`);
                     macroCloud.release();
                  }).catch(err => {
                     console.error("Large Document Cloud Error:", err);
                  });
               } else {
                  // Synchronous Processing for short text chunks
                  const chunkCloudSDR = BitwiseSemanticCloud.buildSentenceCloud(null, validTokens_cloud, Octopus.graph);
                  for (const t of validTokens_cloud) {
                     const hash = Sys.hash(t);
                     const node = Octopus.graph.nodes.get(hash);
                     if (node && node.sdr) {
                        const alignment = BitwiseSemanticCloud.evaluateContextualAlignment(hash, validTokens_cloud, Octopus.graph);
                        if (alignment > 0.4) {
                           node.blf = Math.min(1.0, node.blf + 0.05);
                        }
                     }
                  }
                  if (chunkCloudSDR) SDR.release(chunkCloudSDR);
               }
            }
            // ----------------------------------------------------------------

            
            


            UI.log(
              "VFS",
              `Learned ${top.length} concepts & ${propositions.length} facts from [${file.name}].`,
            );
          } catch (e) {
            console.error(`Chunk ${chunk.id} ingest error:`, e);
          } finally {
            if (chunkSdr) SDR.release(chunkSdr);
            chunk.queued = false;
            file.bitset.set(chunk.id);
            this._isDirty = true;
          }
        });
        BitIntel.batcher.pushAll(ops);
        file.passes++;
        didWork = true;
      }
    }

    for (const id of toEvict) {
      const f = this.files.get(id);
      if (f) {
        this.stats.processed++;
        this.files.delete(id);
        didWork = true;
        this.markFileDigestedInVFS(f.path || f.name);
        UI.log("VFS", `Auto-cleared 100% digested file [${f.name}] from RAM queue (knowledge retained in RAM/IndexedDB).`);
      }
    }

    if (didWork) {
      this._isDirty = true;
      this.updateUI();
    }
    Profiler.end("DataIngestor.processLoop");
  },
  deleteFile(id) {
    const file = this.files.get(id);
    if (!file) return;
    this.stats.processed++;
    UI.log("VFS", `Removed ${file.name} from RAM queue.`);
    this.files.delete(id);
    this._isDirty = true;
    this.updateUI();
  },
  updateUI() {
    this._isDirty = true;
    if (!window.requestAnimationFrame) return;
    if (this._uiUpdatePending) return;
    this._uiUpdatePending = true;

    requestAnimationFrame(() => {
      this._uiUpdatePending = false;
      this._isDirty = false;
      try {
        const el = document.getElementById("vfs-file-list");
        const bdg = document.getElementById("badge-ingestion");
        if (bdg) {
          bdg.textContent = this.files.size;
          bdg.style.display = this.files.size > 0 ? "inline-flex" : "none";
        }
        if (
          !document
            .getElementById("view-ingestion")
            ?.classList.contains("active") ||
          !el
        )
          return;
        if (this.files.size === 0) {
          el.innerHTML = `<div class="text-sm text-fg3 text-center p-lg mt-lg">Virtual RAM System is empty.</div>`;
          return;
        }
        const frag = document.createDocumentFragment();
        const filesArray = Array.from(this.files.entries());
        const visibleFiles = filesArray.slice(0, 50);
        for (let [id, f] of visibleFiles) {
          const studiedChunks = Math.min(f.bitset.popcount(), f.chunks.length);
          const isFinished =
            (f.stateMask & this.STATE.EXHAUSTED) === this.STATE.EXHAUSTED ||
            (f.chunks.length > 0 && studiedChunks === f.chunks.length);
          const pct = f.chunks.length
            ? Math.round((studiedChunks / f.chunks.length) * 100)
            : 100;

          const displayChunks = f.chunks.slice(0, 60);
          let chunksHtml = displayChunks
            .map(
              (c) =>
                `<div class="w-[8px] h-[8px] rounded-[1px] transition-all ${
                  f.bitset.has(c.id)
                    ? "bg-green"
                    : c.queued || c.reads > 0
                      ? "bg-yellow opacity-80"
                      : "bg-purple opacity-40"
                }"></div>`,
            )
            .join("");
          if (f.chunks.length > 60)
            chunksHtml += `<div class="text-[10px] text-fg3 self-center ml-xs">+${f.chunks.length - 60}</div>`;

          const card = UIUtils.clone("tpl-vfs-card");
          UIUtils.setText(
            card,
            ".vfs-title",
            f.name + (this.files.size > 100 ? "..." : ""),
          );
          const badgeEl = card.querySelector(".vfs-badge");
          if (badgeEl) {
            badgeEl.textContent = isFinished ? "100% LEARNED" : `${pct}% STUDIED`;
            badgeEl.className = `vfs-badge badge ${
              isFinished ? "badge-green" : "badge-purple"
            }`;
          }
          UIUtils.setText(
            card,
            ".vfs-status",
            `${((f.size || 0) / 1024).toFixed(1)} KB · ${f.chunks.length} chunks · ${studiedChunks}/${f.chunks.length} learned · Pass ${f.passes}`,
          );
          UIUtils.setHtml(card, ".vfs-chunks", chunksHtml);
          frag.appendChild(card);
        }
        if (this.files.size > 100) {
          const more = document.createElement("div");
          more.className = "text-sm text-fg3 text-center p-md";
          more.textContent = `... and ${this.files.size - 100} more files.`;
          frag.appendChild(more);
        }
        el.innerHTML = "";
        el.appendChild(frag);
      } catch (e) {
        console.error("DataIngestor updateUI error:", e);
      }
    });
  },
  clearCompleted() {
    let count = 0;
    for (const [id, f] of this.files) {
      const studiedChunks = Math.min(f.bitset.popcount(), f.chunks.length);
      const isFinished =
        (f.stateMask & this.STATE.EXHAUSTED) === this.STATE.EXHAUSTED ||
        (f.chunks.length > 0 && studiedChunks === f.chunks.length);
      if (isFinished) {
        this.stats.processed++;
        this.files.delete(id);
        count++;
      }
    }
    if (count > 0) {
      UI.log("VFS", `Cleared ${count} completed files from RAM ingestion queue.`);
      this._isDirty = true;
      this.updateUI();
    }
  },
  clear() {
    this.files.clear();
    UI.log(
      "VFS",
      "RAM Ingestion Queue cleared manually. (VFS storage remains intact)",
    );
    this._isDirty = true;
    this.updateUI();
  },
  async reloadSemanticData() {
    if (!window.Octopus) {
      UI.log("ERR", "Agent core (Octopus) is not ready.");
      return;
    }
    UI.log("VFS", "Initiating manual forced re-read of all semantic data dictionary files from /public/semantic_data...");
    if (!window.Octopus.semanticDataLoader) {
      window.Octopus.semanticDataLoader = new SemanticDataLoader(window.Octopus);
    }
    try {
      await window.Octopus.semanticDataLoader.forceReload((progress, count) => {
        const pct = Math.round(progress * 100);
        if (pct % 20 === 0) {
          UI.log("VFS", `Re-reading semantic dictionaries... ${pct}% (${count} synonyms processed)`);
        }
      });
      const totalNodes = window.Octopus.graph ? window.Octopus.graph.nodes.size : 0;
      UI.log("VFS", `Successfully re-read and ingested all semantic dictionaries! Total mind graph nodes: ${totalNodes}`);
      const sample = [];
      let limit = 0;
      for (const node of window.Octopus.graph.nodes.values()) {
        sample.push(node);
        if (++limit >= 100) break;
      }
      UI.updLattice(sample);
    } catch (e) {
      console.error("Failed to reload semantic data:", e);
      UI.log("ERR", `Failed to re-read semantic data: ${e.message}`);
    }
  },
};
