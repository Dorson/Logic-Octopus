import { SDR } from "../structs.js";
import { BitIntel } from "../BitIntel.js";
import { ToolForge } from "../ToolForge.js";
import { DB } from "../memory.js";
import { bus } from "../bus.js";
import { BinaryPacker, BinaryUnpacker } from "../core/BinaryPacker.js";
import { SemanticDataLoader } from "./SemanticDataLoader.js";
import { MathEngine, CompassionEngine } from "../engine.js";

const UI = {
  log: (type, msg) => bus.emit("SYS_LOG", { type, msg }),
  updLattice: (nodes) => bus.emit("SYS_LATTICE", nodes),
};

export class PersistenceManager {
  constructor(agent) {
    this.agent = agent;
  }


  async exportState() {
    const a = this.agent;
    const packer = new BinaryPacker();
    
    // Metadata block
    packer.writeUint32(4); // FORMAT_VERSION 4
    packer.writeFloat64(a.curiosity || 0);
    packer.writeFloat64(a.coherence || 0);
    packer.writeFloat64(a.preservation || 0);
    packer.writeFloat64(a.boredom || 0);
    packer.writeFloat64(a.entropy || 0);
    packer.writeFloat64(a.shifts || 0);
    packer.writeUint32(a.generation || 0);
    packer.writeUint32(a.mutations || 0);
    packer.writeFloat64(a.fitness || 0);

    packer.writeUint32(a.graph.nodes.size);
    let count = 0;
    for (const n of a.graph.nodes.values()) {
      packer.writeString(n.id);
      packer.writeString(n.lbl);
      packer.writeFloat64(n.blf || 0);
      packer.writeUint32(n.ft || 0);
      packer.writeUint32(n.fp || 0);
      packer.writeSDR(n.sdr);
      packer.writeStringArray(n.oIds || []);
      packer.writeStringArray(n.oNames || []);
      packer.writeStringArray(n.oRels || []);
      if (++count % 2000 === 0) await Sys.yield();
    }
    
    BitIntel.adjMatrix.exportBinary(packer);
    
    const causalJson = BitIntel.inference.export();
    packer.writeString(causalJson);
    
    const metaBuffer = packer.getBuffer();
    
    const blob = new Blob(
      [
        metaBuffer,
        BitIntel.sdm.addrs.buffer,
        BitIntel.sdm.counters.buffer,
      ],
      { type: "application/octet-stream" },
    );
    const triggerDownload = () => {
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `logic_octopus_state_v16_gen${a.generation}.bin`;
      link.style.display = "none";
      document.body.appendChild(link);
      link.click();
      setTimeout(() => {
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
      }, 100);
      UI.log(
        "SYS",
        `Exported Agent State v2 (${((blob.size || 0) / 1024 / 1024).toFixed(2)} MB binary blob).`,
      );
    };

    try {
      if (window.showSaveFilePicker) {
        try {
          const handle = await window.showSaveFilePicker({
            suggestedName: `logic_octopus_state_v16_gen${a.generation}.bin`,
            types: [
              {
                description: "Binary Agent State",
                accept: { "application/octet-stream": [".bin"] },
              },
            ],
          });
          const writable = await handle.createWritable();
          await writable.write(blob);
          await writable.close();
          UI.log(
            "SYS",
            `Exported Agent State v2 (${((blob.size || 0) / 1024 / 1024).toFixed(2)} MB) to file system.`,
          );
        } catch (err) {
          if (err.name === "AbortError") {
            throw err;
          }
          console.warn("showSaveFilePicker failed or blocked, falling back to download anchor:", err);
          triggerDownload();
        }
      } else {
        triggerDownload();
      }
    } catch (err) {
      if (err.name !== "AbortError") {
        UI.log("ERR", `Export failed: ${err.message}`);
      }
    }
  }

  async importState(file) {
    if (!file) return;
    const a = this.agent;
    try {
      const buffer = await file.arrayBuffer();
      const versionHeader = new Uint32Array(buffer.slice(0, 4))[0];
      
      if (versionHeader === 4) {
        // Parse using BinaryUnpacker
        const sdmOffset = buffer.byteLength - (BitIntel.sdm.addrs.byteLength + BitIntel.sdm.counters.byteLength);
        const metaBuffer = buffer.slice(0, sdmOffset);
        
        const unpacker = new BinaryUnpacker(metaBuffer);
        unpacker.readUint32(); // format version
        
        // Stage the complete metadata header before mutating the live agent.
        // A malformed later scalar must not leave earlier values applied or clear
        // the existing graph before the affective drive validation can fail.
        const metadata = {
          curiosity: unpacker.readFloat64(),
          coherence: unpacker.readFloat64(),
          preservation: unpacker.readFloat64(),
          boredom: unpacker.readFloat64(),
          entropy: unpacker.readFloat64(),
          shifts: unpacker.readFloat64(),
          generation: unpacker.readUint32(),
          mutations: unpacker.readUint32(),
          fitness: unpacker.readFloat64(),
          numNodes: unpacker.readUint32(),
        };

        for (const field of [
          "curiosity",
          "coherence",
          "preservation",
          "boredom",
          "entropy",
          "shifts",
          "fitness",
        ]) {
          if (!Number.isFinite(metadata[field])) {
            throw new TypeError(`Invalid v4 metadata: ${field} must be finite.`);
          }
        }
        for (const field of ["curiosity", "boredom"]) {
          if (metadata[field] < 0 || metadata[field] > 1) {
            throw new RangeError(`Invalid v4 metadata: ${field} must be between 0 and 1.`);
          }
        }

        // The metadata header is fully staged and validated before the live
        // agent or graph is touched. Replace the operational drive pair atomically.
        const driveController = a.operationalDriveController;
        if (typeof driveController?.replaceSnapshot === "function") {
          driveController.replaceSnapshot("PERSISTENCE_MANAGER_IMPORT_STATE_V4_DRIVE_RESTORE", {
            curiosity: metadata.curiosity,
            boredom: metadata.boredom,
          });
        } else {
          // Preserve the plain-agent fallback used by isolated import fixtures.
          a.curiosity = metadata.curiosity;
          a.boredom = metadata.boredom;
        }

        Object.assign(a, {
          coherence: metadata.coherence,
          preservation: metadata.preservation,
          entropy: metadata.entropy,
          shifts: metadata.shifts,
          generation: metadata.generation,
          mutations: metadata.mutations,
          fitness: metadata.fitness,
        });

        const numNodes = metadata.numNodes;
        a.graph.clearNodes();
        
        const yieldToEventLoop = () => {
          if (typeof window !== "undefined" && window.scheduler && typeof window.scheduler.yield === "function") {
            return window.scheduler.yield();
          }
          return new Promise((resolve) => {
            let resolved = false;
            const done = () => {
              if (!resolved) {
                resolved = true;
                resolve();
              }
            };
            const timer = setTimeout(done, 10);
            try {
              const ch = new MessageChannel();
              ch.port1.onmessage = () => {
                ch.port1.close();
                clearTimeout(timer);
                done();
              };
              ch.port2.postMessage(null);
            } catch (e) {
              clearTimeout(timer);
              done();
            }
          });
        };

        let lastYield = performance.now();
        for (let i = 0; i < numNodes; i++) {
          const id = unpacker.readString();
          const lbl = unpacker.readString();
          const blf = unpacker.readFloat64();
          const ft = unpacker.readUint32();
          const fp = unpacker.readUint32();
          
          let sdr = SDR.acquire();
          unpacker.readSDR(sdr);
          
          const oIds = unpacker.readStringArray();
          const oNames = unpacker.readStringArray();
          const oRels = unpacker.readStringArray();
          
          a.graph.setNode(id, {
            id, lbl, blf, ft, fp, sdr, oIds, oNames, oRels, act: 0.5, flags: 0
          });

          if (performance.now() - lastYield >= 10 || i === numNodes - 1) {
            await yieldToEventLoop();
            lastYield = performance.now();
          }
        }
        
        BitIntel.adjMatrix.importBinary(unpacker);
        
        const causalJson = unpacker.readString();
        BitIntel.inference.import(causalJson);
        
        let offset = sdmOffset;
        const sdmAddrsSize = BitIntel.sdm.addrs.byteLength;
        BitIntel.sdm.addrs.set(new Uint32Array(buffer.slice(offset, offset + sdmAddrsSize)));
        offset += sdmAddrsSize;
        
        const sdmCountersSize = BitIntel.sdm.counters.byteLength;
        BitIntel.sdm.counters.set(new Int8Array(buffer, offset, sdmCountersSize));
        
        a.graph.dirtyLSH = true;
        await a.graph.rebuildLSH();
        
        UI.log("SYS", `Successfully imported Agent State v4 (${numNodes} nodes).`);
        return;
      }
      
      UI.log("ERR", "Format versions < 4 are no longer supported due to binary upgrade.");
    } catch (e) {
      UI.log("ERR", `Failed to import state: ${e.message}`);
      console.error(e);
    }
  }

  async saveDirty() {
    if (this._isSaving) return;
    this._isSaving = true;

    try {
      const a = this.agent;
      if (!a || !a.graph) return;
      
      const tools = typeof ToolForge !== "undefined" && ToolForge.registry
        ? [...ToolForge.registry.entries()]
            .filter((t) => t[1].custom || t[1].type === "uri")
            .map((t) => ({
              name: t[0],
              code: t[1].code,
              type: t[1].type,
              desc: t[1].desc,
            }))
        : [];
        
      const metaNode = {
        id: "__APP_META__",
        generation: a.generation || 0,
        mutations: a.mutations || 0,
        fitness: a.fitness || 0,
        curiosity: a.curiosity || 0,
        coherence: a.coherence || 0,
        preservation: a.preservation || 0,
        boredom: a.boredom || 0,
        entropy: a.entropy || 0,
        shifts: a.shifts || 0,
        tools: tools
      };
      
      let dirtyArr = [metaNode];
      let ids = [];

      const dirtySet = a.graph.persistenceDirtySet || a.graph.dirtySet;
      if (dirtySet && dirtySet.size > 0) {
        // Bounded chunk (up to 150 nodes per tick) to prevent blocking event loop or timing out
        const allIds = Array.from(dirtySet);
        ids = allIds.slice(0, 150);
        for (const id of ids) {
          dirtySet.delete(id);
        }
        const nodes = ids.map((id) => a.graph.nodes.get(id)).filter(Boolean);
        dirtyArr = dirtyArr.concat(nodes);
      }

      if (a.graph.persistenceDeleteSet && a.graph.persistenceDeleteSet.size > 0) {
        const allDelIds = Array.from(a.graph.persistenceDeleteSet);
        const delIds = allDelIds.slice(0, 150);
        for (const id of delIds) {
          a.graph.persistenceDeleteSet.delete(id);
        }
        await DB.delete(delIds);
      }
      
      if (dirtyArr.length > 0) {
        const ok = await DB.save(dirtyArr);
        if (ok === false && ids.length > 0 && dirtySet) {
          for (const id of ids) dirtySet.add(id);
        }
      }
    } catch (e) {
      console.warn("PersistenceManager.saveDirty warning:", e);
    } finally {
      this._isSaving = false;
    }
  }

  async clearState() {
    const a = this.agent;
    a.graph.clearNodes();
    a.graph.dirtySet.clear();
    if (a.graph.persistenceDirtySet) a.graph.persistenceDirtySet.clear();
    if (a.graph.persistenceDeleteSet) a.graph.persistenceDeleteSet.clear();
    a.graph.dirtyLSH = false;

    BitIntel.clear();

    a.ctxWindow = [];
    a.ctxSDR = SDR.acquire();

    a.hierarchical.sentenceBuffer = [];
    a.hierarchical.wordBuffer = [];

    a.metaprocess.goalManager.goals = [];
    a.metaprocess.goalManager.taskQueue = [];
    a.metaprocess.lastExploitAction = null;
    a.metaprocess.lastExploitState = null;
    a.metaprocess.lastExploitProgress = 0;
    a.metaprocess.cognitiveMomentum = 0.5;
    a.metaprocess.currentState = "IDLE";

    a.optimizer.history = [];
    a.optimizer.lastAction = "STABLE";
    a.optimizer.lastStress = 0;

    const driveController = a.operationalDriveController;
    if (typeof driveController?.apply === "function") {
      driveController.apply("PERSISTENCE_MANAGER_CLEAR_STATE_CURIOSITY_RESET");
      driveController.apply("PERSISTENCE_MANAGER_CLEAR_STATE_BOREDOM_RESET");
    } else {
      // Preserve the plain-agent reset fallback used by isolated persistence fixtures.
      a.curiosity = 0.8;
      a.boredom = 0;
    }
    // Reset the three independent drive domains without replacing their owners.
    a.energy = 1.0;
    if (typeof a.emotions?.reset === "function") a.emotions.reset();
    if (typeof a.drives?.reset === "function") a.drives.reset();

    a.coherence = 0.5;
    a.preservation = 0;
    a.entropy = 0;
    a.shifts = 0;
    a.fitness = 0;
    a.generation = 1;
    a.mutations = 0;

    ToolForge.registry.clear();
    ToolForge.init(a);

    await DB.clear();

    // Re-seed essential mathematical axioms and compassion foundation
    MathEngine.seedNumbers(a);
    CompassionEngine.seedCompassion(a);

    // Force-reload semantic data dictionary into empty mind graph
    if (!a.semanticDataLoader) {
      a.semanticDataLoader = new SemanticDataLoader(a);
    }
    await a.semanticDataLoader.forceReload();

    UI.log("SYS", "Agent state wiped. Essential mathematical axioms, compassion foundation, and semantic dictionary re-ingested.");
    const sample = [];
    let limit = 0;
    for (const node of a.graph.nodes.values()) {
      sample.push(node);
      if (++limit >= 100) break;
    }
    UI.updLattice(sample);
  }

  /**
   * Complete lifecycle destruction.
   */
  destroy() {
    this.agent = null;
  }
}
