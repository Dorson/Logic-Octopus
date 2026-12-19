import { SDR } from "../core/structs.js";
import { Sys, Profiler, Bitwise } from "../core/utils.js";
import { BitIntel } from "../BitIntel.js";
import { VM } from "../core/VM.js";
import { SemanticLexicalIndex } from "./SemanticLexicalIndex.js";
import { VFS } from "../vfs.js";
import { requireVfsMutationSucceeded } from "../tools/VfsMutationContract.js";

const LEXICAL_INDEX_CACHE_PATH = "/memory/semantic_lexical_index.json";

export class SemanticDataLoader {
  constructor(agent) {
    this.agent = agent;
    this.lexicalIndex = new SemanticLexicalIndex();
    this.lexicalIndexManifestKey = null;
    this.isLoading = false;
    this.progress = 0;
    this.chunkSize = 15; // Process 15 synonym clusters per micro-batch
    this.resolvedBaseUrl = null;
    this.resolvedManifestUrl = null;
    this.manifestFileCount = 0;
    this.manifestFallbackUsed = false;
    this.manifestFetchAttempts = [];
  }

  resetState() {
    this.lexicalIndex = new SemanticLexicalIndex();
    this.lexicalIndexManifestKey = null;
    if (typeof window !== "undefined" && window.localStorage) {
      try {
        window.localStorage.removeItem("semantic_data_files_state");
        window.localStorage.removeItem("semantic_data_loaded");
      } catch (e) {}
    }
    if (this.agent && this.agent.memory) {
      this.agent.memory.loadedSemanticFilesState = {};
      this.agent.memory.loadedSemanticData = false;
    }
    this.resolvedBaseUrl = null;
    this.resolvedManifestUrl = null;
    this.manifestFileCount = 0;
    this.manifestFallbackUsed = false;
    this.manifestFetchAttempts = [];
  }

  async forceReload(onProgress = null) {
    this.resetState();
    this.isLoading = false;
    return await this.loadAll(onProgress, true);
  }

  /**
   * Exact word/sense lookup over the loaded synonym-cluster corpus.
   * One term may return multiple candidate clusters across domains.
   */
  lookupWord(query, options = {}) {
    return this.lexicalIndex.lookup(query, options);
  }

  getLexicalIndexStats() {
    return this.lexicalIndex.getStats();
  }

  _buildLexicalManifestKey(filesToLoad) {
    if (!Array.isArray(filesToLoad) || filesToLoad.length === 0) return null;
    const entries = [];
    for (const item of filesToLoad) {
      if (!item || typeof item !== "object" || typeof item.name !== "string" ||
          !Number.isFinite(item.linesCount) ||
          !Number.isFinite(item.sizeBytes) ||
          !Number.isFinite(item.mtimeMs)) {
        return null;
      }
      entries.push([
        item.name,
        item.linesCount,
        item.sizeBytes,
        item.mtimeMs
      ]);
    }
    entries.sort((left, right) => left[0].localeCompare(right[0]));
    return JSON.stringify(entries);
  }


  getLoadedState() {
    let state = {};
    if (typeof window !== "undefined" && window.localStorage) {
      try {
        const raw = window.localStorage.getItem("semantic_data_files_state");
        if (raw) state = JSON.parse(raw);
      } catch (e) {}
    } else if (this.agent && this.agent.memory && this.agent.memory.loadedSemanticFilesState) {
      state = this.agent.memory.loadedSemanticFilesState;
    }
    return state;
  }

  saveLoadedState(state) {
    if (typeof window !== "undefined" && window.localStorage) {
      try {
        window.localStorage.setItem("semantic_data_files_state", JSON.stringify(state));
        window.localStorage.setItem("semantic_data_loaded", "true");
      } catch (e) {}
    }
    if (this.agent && this.agent.memory) {
      this.agent.memory.loadedSemanticFilesState = state;
      this.agent.memory.loadedSemanticData = true;
    }
  }

  async fetchManifest() {
    const isNode = typeof process !== 'undefined' && process.release && process.release.name === 'node';
    this.resolvedBaseUrl = null;
    this.resolvedManifestUrl = null;
    this.manifestFileCount = 0;
    this.manifestFallbackUsed = false;
    this.manifestFetchAttempts = [];
    let fallbackList = [
      "dictionary_actions.txt",
      "dictionary_additive_manufacturing_3d_printing.txt",
      "dictionary_advanced_database_internals.txt",
      "dictionary_architecture_urbanism.txt",
      "dictionary_artificial_intelligence.txt",
      "dictionary_astrobiology_exoplanets.txt",
      "dictionary_astronomy_radio_interferometry.txt",
      "dictionary_astrophysics_space.txt",
      "dictionary_autonomous_driving_perception.txt",
      "dictionary_behavioral_economics_nudge.txt",
      "dictionary_bioinformatics_phylogenetics.txt",
      "dictionary_causality.txt",
      "dictionary_cellular_immunology_immunotherapy.txt",
      "dictionary_cognitive_architecture_soar_actr.txt",
      "dictionary_cognitive_linguistics.txt",
      "dictionary_cognitive_neuroscience.txt",
      "dictionary_cognitive_psychology_memory.txt",
      "dictionary_cognitive_robotics_affective.txt",
      "dictionary_cognitive_science.txt",
      "dictionary_compiler_design_ir.txt",
      "dictionary_computational_fluid_dynamics.txt",
      "dictionary_computational_geometry_mesh.txt",
      "dictionary_computational_linguistics_nlp.txt",
      "dictionary_computational_neuroscience_models.txt",
      "dictionary_computer_graphics.txt",
      "dictionary_core.txt",
      "dictionary_cryptography_post_quantum.txt",
      "dictionary_cyber_physical_systems_iot.txt",
      "dictionary_cybernetics_systems.txt",
      "dictionary_cybersecurity_cryptanalysis.txt",
      "dictionary_deep_reinforcement_learning.txt",
      "dictionary_discourse.txt",
      "dictionary_distributed_systems_consensus.txt",
      "dictionary_economics.txt",
      "dictionary_emotions.txt",
      "dictionary_energy_power_systems.txt",
      "dictionary_environmental_climate.txt",
      "dictionary_epigenetics_chromatin_biology.txt",
      "dictionary_epistemics.txt",
      "dictionary_finance_fintech.txt",
      "dictionary_full.txt",
      "dictionary_game_design_mechanics.txt",
      "dictionary_genomics_biotechnology.txt",
      "dictionary_geophysics_seismology.txt",
      "dictionary_glaciology_cryosphere.txt",
      "dictionary_hierarchies.txt",
      "dictionary_high_performance_computing_hpc.txt",
      "dictionary_history_archaeology.txt",
      "dictionary_hydrodynamics_coastal_engineering.txt",
      "dictionary_law_governance.txt",
      "dictionary_linguistic_pragmatics_rhetoric.txt",
      "dictionary_linguistics.txt",
      "dictionary_logic_proof.txt",
      "dictionary_marine_oceanography.txt",
      "dictionary_materials_characterization.txt",
      "dictionary_mathematics.txt",
      "dictionary_medicine_health.txt",
      "dictionary_meteorology_atmosphere.txt",
      "dictionary_microbiology_virology.txt",
      "dictionary_microfluidics_lab_on_a_chip.txt",
      "dictionary_molecular_biology_biophysics.txt",
      "dictionary_music_acoustics.txt",
      "dictionary_nanotechnology_materials.txt",
      "dictionary_network_science_graph_theory.txt",
      "dictionary_neuroengineering_bci.txt",
      "dictionary_neuroscience.txt",
      "dictionary_non_linear_dynamics_chaos.txt",
      "dictionary_ocean_circulation_climate_dynamics.txt",
      "dictionary_operating_systems_kernel.txt",
      "dictionary_optics_photonics.txt",
      "dictionary_paleontology_evolution.txt",
      "dictionary_particle_physics_accelerators.txt",
      "dictionary_perception.txt",
      "dictionary_pharmacology_drug_discovery.txt",
      "dictionary_philosophy.txt",
      "dictionary_planetary_geology_geomorphology.txt",
      "dictionary_pragmatics.txt",
      "dictionary_psychology_mental_health.txt",
      "dictionary_quantum_computing_algorithms.txt",
      "dictionary_quantum_electrodynamics_field_theory.txt",
      "dictionary_quantum_gravity_string_theory.txt",
      "dictionary_quantum_optics_cavity_qed.txt",
      "dictionary_quantum_physics.txt",
      "dictionary_quantum_thermodynamics_information.txt",
      "dictionary_renewable_battery_chemistry.txt",
      "dictionary_robotics_control.txt",
      "dictionary_robotics_kinematics.txt",
      "dictionary_science.txt",
      "dictionary_society.txt",
      "dictionary_space_plasma_heliophysics.txt",
      "dictionary_spatial_computing_xr.txt",
      "dictionary_spatial.txt",
      "dictionary_structural_biology_protein_folding.txt",
      "dictionary_structural_geology_tectonics.txt",
      "dictionary_synthetic_biology_genomics.txt",
      "dictionary_tech.txt",
      "dictionary_temporal.txt",
      "dictionary_theoretical_computer_science.txt",
      "dictionary_topology_differential_geometry.txt",
      "synonyms_generated.txt"
    ];
    try {
      if (!isNode) {
        const candidateUrls = [];
        if (typeof window !== "undefined" && window.location) {
          try {
            if (document.baseURI) {
              // Source-branch Pages exposes the repository public/ folder; a Vite build copies it to the site root.
              candidateUrls.push(new URL("public/semantic_data/manifest.json", document.baseURI).href);
              candidateUrls.push(new URL("semantic_data/manifest.json", document.baseURI).href);
            }

          } catch (e) {}
        }

        // Avoid retrying the same relative path after it was already resolved
        // against document.baseURI above.
        if (candidateUrls.length === 0) {
          candidateUrls.push("semantic_data/manifest.json");
        }

        const uniqueCandidates = [...new Set(candidateUrls)];
        for (const url of uniqueCandidates) {
          let loaded = false;
          for (let attempt = 1; attempt <= 2 && !loaded; attempt += 1) {
            let response = null;
            try {
              response = await fetch(url, attempt === 1 ? {} : { cache: "no-store" });
              this.manifestFetchAttempts.push({
                url,
                attempt,
                status: response.status,
              });
            } catch (error) {
              this.manifestFetchAttempts.push({
                url,
                attempt,
                error: String(error?.message || error).slice(0, 240),
              });
              if (attempt < 2) {
                await new Promise((resolve) => setTimeout(resolve, 150 * attempt));
              }
              continue;
            }

            if (!response.ok) {
              const transient = [408, 425, 429, 500, 502, 503, 504].includes(response.status);
              if (transient && attempt < 2) {
                await new Promise((resolve) => setTimeout(resolve, 150 * attempt));
                continue;
              }
              break;
            }

            const contentType = response.headers.get("content-type") || "";
            if (contentType.includes("html")) {
              this.manifestFetchAttempts.push({ url, attempt, error: "html-response" });
              break;
            }

            let data = null;
            try {
              const text = await response.text();
              if (!text || text.trim().startsWith("<") || text.trim().toLowerCase().startsWith("<!doctype")) {
                this.manifestFetchAttempts.push({ url, attempt, error: "non-json-response" });
                break;
              }
              data = JSON.parse(text);
            } catch (error) {
              this.manifestFetchAttempts.push({
                url,
                attempt,
                error: "invalid-json: " + String(error?.message || error).slice(0, 180),
              });
              break;
            }

            if (data && Array.isArray(data.files) && data.files.length > 0) {
              const lastSlash = url.lastIndexOf("/");
              if (lastSlash !== -1) {
                this.resolvedBaseUrl = url.substring(0, lastSlash + 1);
              }
              this.resolvedManifestUrl = url;
              this.manifestFileCount = data.files.length;
              this.manifestFallbackUsed = false;
              loaded = true;
              return data.files;
            }
            this.manifestFetchAttempts.push({ url, attempt, error: "manifest-files-missing" });
            break;
          }
        }
      } else {
        const fs = await import("fs");
        const path = await import("path");
        const manifestPath = path.join(process.cwd(), "public", "semantic_data", "manifest.json");
        if (fs.existsSync(manifestPath)) {
          const raw = fs.readFileSync(manifestPath, "utf-8");
          const data = JSON.parse(raw);
          if (data && Array.isArray(data.files)) {
            return data.files;
          }
        }
      }
    } catch (e) {
      console.warn("SemanticDataLoader: Could not read manifest.json, using fallback dictionary file list.", e);
    }
    this.manifestFallbackUsed = true;
    return fallbackList.map(name => ({ name }));
  }

  async fetchFileContent(fileItem) {
    const fileName = typeof fileItem === "string" ? fileItem : (fileItem && fileItem.name ? fileItem.name : String(fileItem));
    const isNode = typeof process !== 'undefined' && process.release && process.release.name === 'node';
    try {
      if (!isNode) {
        if (this.resolvedBaseUrl) {
          try {
            const res = await fetch(`${this.resolvedBaseUrl}${fileName}`);
            if (res.ok) {
              const contentType = res.headers.get("content-type") || "";
              if (!contentType.includes("html")) {
                const text = await res.text();
                if (text && !text.trim().startsWith("<") && !text.trim().toLowerCase().startsWith("<!doctype")) {
                  return text;
                }
              }
            }
          } catch (e) {}
        }

        const candidateUrls = [];
        if (typeof window !== "undefined" && window.location) {
          try {
            if (document.baseURI) {
              // Support both raw source-branch hosting and Vite publicDir output.
              candidateUrls.push(new URL(`public/semantic_data/${fileName}`, document.baseURI).href);
              candidateUrls.push(new URL(`semantic_data/${fileName}`, document.baseURI).href);
            }

          } catch (e) {}
        }

        // Avoid repeating the baseURI-resolved root path.
        if (candidateUrls.length === 0) {
          candidateUrls.push(`semantic_data/${fileName}`);
        }

        // Direct fetch with HTML detection
        for (const url of candidateUrls) {
          try {
            const res = await fetch(url);
            if (res.ok) {
              const contentType = res.headers.get("content-type") || "";
              if (contentType.includes("html")) continue;
              const text = await res.text();
              if (text && !text.trim().startsWith("<") && !text.trim().toLowerCase().startsWith("<!doctype")) {
                const lastSlash = url.lastIndexOf("/");
                if (lastSlash !== -1) {
                  this.resolvedBaseUrl = url.substring(0, lastSlash + 1);
                }
                return text;
              }
            }
          } catch (e) {}
        }

        // Second pass: Cache-busting query parameter
        const ts = Date.now();
        for (const url of candidateUrls) {
          try {
            const separator = url.includes("?") ? "&" : "?";
            const res = await fetch(`${url}${separator}t=${ts}`, { cache: "no-store" });
            if (res.ok) {
              const contentType = res.headers.get("content-type") || "";
              if (contentType.includes("html")) continue;
              const text = await res.text();
              if (text && !text.trim().startsWith("<") && !text.trim().toLowerCase().startsWith("<!doctype")) {
                return text;
              }
            }
          } catch (e) {}
        }

        console.warn(`SemanticDataLoader: Failed to fetch file ${fileName} across browser paths.`);
      } else {
        const fs = await import("fs");
        const path = await import("path");
        const p = path.join(process.cwd(), "public", "semantic_data", fileName);
        if (fs.existsSync(p)) {
          return fs.readFileSync(p, "utf-8");
        }
      }
    } catch (e) {
      console.warn(`SemanticDataLoader: Exception reading file ${fileName}`, e);
    }
    return null;
  }

  async loadAll(onProgress = null, forceReload = false) {
    if (this.isLoading) return;
    this.isLoading = true;

    if (forceReload || (this.agent && this.agent.graph && this.agent.graph.nodes.size < 100)) {
      this.resetState();
    }

    console.log(`SemanticDataLoader: Checking multi-file semantic data (forceReload=${forceReload})...`);
    Profiler.start("SemanticDataLoader.loadAll", "Checking & ingesting multi-dictionary semantic data", true);
    const filesToLoad = await this.fetchManifest();
    const lexicalManifestKey = this._buildLexicalManifestKey(filesToLoad);
    let lexicalIndexReady = false;

    if (!forceReload && lexicalManifestKey) {
      if (this.lexicalIndexManifestKey === lexicalManifestKey && this.lexicalIndex.clusterCount > 0) {
        lexicalIndexReady = true;
      } else {
        // Manifest changes invalidate the whole cached corpus. Do not mix stale
        // source clusters with a partially rebuilt newer dictionary.
        this.lexicalIndex = new SemanticLexicalIndex();
        this.lexicalIndexManifestKey = null;
        try {
          const cachedIndex = await VFS.read(LEXICAL_INDEX_CACHE_PATH);
          if (typeof cachedIndex === "string" &&
              this.lexicalIndex.loadSerialized(cachedIndex, lexicalManifestKey)) {
            lexicalIndexReady = true;
            this.lexicalIndexManifestKey = lexicalManifestKey;
            console.log("SemanticDataLoader: Restored versioned lexical index from VFS cache.");
          }
        } catch (cacheError) {
          console.warn("SemanticDataLoader: Could not restore lexical index cache; rebuilding from source dictionaries.", cacheError);
        }
      }
    } else if (!lexicalManifestKey) {
      // A fallback file list has no trustworthy source version; avoid reusing
      // an unverifiable cache across sessions.
      this.lexicalIndex = new SemanticLexicalIndex();
      this.lexicalIndexManifestKey = null;
    }

    const loadedState = forceReload ? {} : this.getLoadedState();
    let totalLoadedSynonyms = 0;
    let anyFileUpdated = false;

    // Filter which files actually need to be fetched based on manifest metadata
    const fetchPromises = filesToLoad.map(async (fileItem, fIdx) => {
      const fileName = typeof fileItem === "string" ? fileItem : (fileItem && fileItem.name ? fileItem.name : String(fileItem));
      const prevState = forceReload ? null : loadedState[fileName];

      // Process Flow Optimization: Check manifest metadata BEFORE network fetch
      if (!forceReload && prevState && typeof fileItem === "object" && fileItem !== null) {
        const metaLines = fileItem.linesCount;
        const metaBytes = fileItem.sizeBytes;
        const metaMtime = fileItem.mtimeMs;
        const sameContentVersion =
          metaLines !== undefined &&
          metaBytes !== undefined &&
          prevState.linesCount === metaLines &&
          prevState.sizeBytes === metaBytes &&
          (metaMtime === undefined || prevState.mtimeMs === metaMtime);
        // Graph state may already be persisted, but the lexical Map is RAM-only.
        // Never skip an unchanged source until this loader instance has indexed it.
        if (sameContentVersion && this.lexicalIndex.hasSource(fileName)) {
          return { fileItem, fileName, content: null, isSkipped: true, fIdx };
        }
      }

      const content = await this.fetchFileContent(fileItem);
      return { fileItem, fileName, content, isSkipped: false, fIdx };
    });

    // Concurrent parallel fetch across all dictionary assets in a single flight
    const fetchedResults = await Promise.all(fetchPromises);

    for (let rIdx = 0; rIdx < fetchedResults.length; rIdx++) {
      const { fileItem, fileName, content, isSkipped, fIdx } = fetchedResults[rIdx];
      Profiler.setDetail("SemanticDataLoader.loadAll", `Processing dictionary ${fIdx + 1}/${filesToLoad.length}: ${fileName}`);

      if (isSkipped) {
        continue;
      }

      if (!content) {
        console.warn(`SemanticDataLoader: Skipping [${fileName}] because content could not be fetched.`);
        continue;
      }

      const prevState = forceReload ? null : loadedState[fileName];
      const lines = content.split(/\r?\n/)
        .map((text, index) => ({ text, lineNumber: index + 1 }))
        .filter(line => line.text.trim() && !line.text.startsWith("#"));
      const totalLines = lines.length;
      const sizeBytes = content.length;
      const sourceMtime = typeof fileItem === "object" && fileItem !== null && Number.isFinite(fileItem.mtimeMs)
        ? fileItem.mtimeMs
        : null;

      const isNew = forceReload || !prevState;
      const shapeChanged = Boolean(prevState) &&
        (totalLines !== prevState.linesCount || sizeBytes !== prevState.sizeBytes);
      const manifestVersionChanged = Boolean(
        prevState &&
        sourceMtime !== null &&
        prevState.mtimeMs !== undefined &&
        prevState.mtimeMs !== sourceMtime
      );
      const shouldUpdateGraph = isNew || shapeChanged || manifestVersionChanged;
      const indexNeedsBuild = !this.lexicalIndex.hasSource(fileName);

      // A fresh loader must reconstruct its RAM-only lexical index even when
      // persistent graph state says that synonym ingestion already completed.
      if (!shouldUpdateGraph && !indexNeedsBuild) {
        continue;
      }

      anyFileUpdated = anyFileUpdated || shouldUpdateGraph;
      const isAppendOnlyExpansion = Boolean(
        !forceReload &&
        prevState &&
        totalLines > prevState.linesCount &&
        sizeBytes >= prevState.sizeBytes
      );
      const graphStartLine = isAppendOnlyExpansion ? prevState.linesCount : 0;
      // Rebuild this source's lexical postings from the complete file version.
      // Graph ingestion can still process only the appended suffix; the Map
      // rebuild is a source-update operation, never part of exact lookup.
      if (!lexicalIndexReady) this.lexicalIndex.clearSource(fileName);
      const linesToProcess = lines;
      const subTotal = linesToProcess.length;
      let lastYieldTime = performance.now();

      const offDomainSynonymStop = new Set([
        "immoral", "abominable", "awful", "deplorable", "evil", "miserable", "reprehensible", "vile", "wicked",
        "nefarious", "atrocious", "heinous", "despicable", "profligate", "degraded", "degenerate", "sordid", "sinister",
        "horrible", "foul", "nasty", "lousy", "obscene", "bawdy", "profane", "wishy-washy", "namby-pamby",
        "wimpy", "wimpish", "shoddy", "puny", "spineless", "nerveless", "adynamic", "asthenic", "impotent",
        "enfeeble", "debilitate", "debilitated", "sap", "enervate", "enervated", "feeble", "dastard", "dastardly",
        "craven", "poltroon", "pusillanimous",
        "paltry", "meager", "scant", "teensy", "petite", "minuscule", "microscopic", "pocket", "slender",
        "frail", "flimsy", "decrepit", "diminutive", "infinitesimal",
        "yolo", "fomo", "tbh", "imo",
        "express", "league", "pace", "club", "troupe", "biz", "hon", "seance", "townhall", "fellowship",
        "comradeship", "guild", "lodge", "gild", "parliamentary", "conspire",
        "dawdling", "sluggish", "tardily", "dilatory", "laggard", "slothful", "plodding", "ho-hum", "irksome",
        "atrium", "courtyard", "motel", "woo", "solicit", "porch", "patio", "bedroom", "backyard",
        "vestibule", "foyer", "rotunda", "corridor", "hallway", "clerestory", "portico", "veranda",
        "pergola", "balustrade", "colonnade", "pilaster", "entablature", "cornice", "fenestration",
        "facade", "façade", "parapet", "gable", "dormer", "gazebo", "alcove", "mezzanine", "breezeway",
        "buckler", "breastplate", "overcoat", "masquerade", "vizard", "mascara",
        "ventricle", "auricle", "aorta", "sternum", "femur", "thorax", "cranium", "pelvis",
        "esophagus", "trachea", "duodenum", "pancreas", "clavicle", "scapula", "patella",
        "mixolydian", "dorian", "phrygian", "lydian", "ionian", "aeolian", "locrian",
        "boiling", "baking", "frying", "simmering", "roasting", "braising", "steaming", "poaching", "grilling", "broiling", "sauteing", "marinating", "kneading", "whisking",
        "arpeggio", "staccato", "legato", "pizzicato", "crescendo", "diminuendo", "rubato", "vibrato", "tremolo", "ostinato", "solfege",
        "wainscot", "transom", "lintel", "spandrel", "waistcoat", "corset", "bodice", "bonnet", "petticoat", "cravat", "doublet", "pantaloons",
        "pistil", "stamen", "sepal", "rhizome", "petiole", "stalactite", "stalagmite",
        "irl", "gail", "ppo", "trpo", "ddpg", "td3", "sac", "dqn", "a2c", "a3c", "ucb", "her",
        "cql", "dhar", "rl2", "d4rl", "marl", "maddpg", "mdp", "pomdp",
        "minus", "plus", "equals", "versus", "vla", "academy", "conservatory", "seminary", "monastery", "convent", "abbey",
        "socrates", "plato", "aristotle", "sheldon", "allah", "fulfill", "fulfil", "pander",
        "fermi", "kepler", "hubble", "chandra", "tisagenlecleucel", "axicabtagene", "scfv", "modify", "modifies", "modified", "pitch-black",
        "amoc", "aabw", "enso", "daft", "gigantic", "oversized", "regard", "talk",
        "recreant", "gutless", "fainthearted", "cringing", "timorous", "skittish"
      ]);
      for (let i = 0; i < subTotal; i++) {
        const lineEntry = linesToProcess[i];
        const line = lineEntry.text;
        const words = line
          .split(",")
          .map(w => w.trim().toLowerCase())
          .filter(w => !offDomainSynonymStop.has(w) && !w.split(/[\s_-]+/).some(part => offDomainSynonymStop.has(part)) && Sys.isNaturalLanguageToken(w));
        if (words.length > 1) {
          if (!lexicalIndexReady) {
            this.lexicalIndex.addCluster({
              sourceFile: fileName,
              domain: fileName.replace(/^dictionary_/, "").replace(/\.txt$/i, ""),
              lineNumber: lineEntry.lineNumber,
              terms: words
            });
          }
          totalLoadedSynonyms += words.length;
          if (shouldUpdateGraph && i >= graphStartLine) {
            this.processCluster(words);
          }
        }

        // Cooperative time slicing: yield every ~10ms to maintain 60fps UI responsiveness without freezing
        const now = performance.now();
        if (now - lastYieldTime >= 10 || i === subTotal - 1) {
          Profiler.setDetail("SemanticDataLoader.loadAll", `Ingesting ${fileName} (${i + 1}/${subTotal} clusters)`);
          const currentOverallProgress = (fIdx + (i + 1) / subTotal) / filesToLoad.length;
          this.progress = Math.min(1.0, currentOverallProgress);
          if (onProgress) onProgress(this.progress, totalLoadedSynonyms);
          await this.yieldControl();
          lastYieldTime = performance.now();
        }
      }

      // Record updated state for this file
      loadedState[fileName] = {
        linesCount: totalLines,
        sizeBytes,
        mtimeMs: sourceMtime,
        lastLoadedAt: Date.now()
      };
      this.saveLoadedState(loadedState);
    }

    if (lexicalManifestKey && !lexicalIndexReady) {
      try {
        requireVfsMutationSucceeded(
          await VFS.write(
            LEXICAL_INDEX_CACHE_PATH,
            this.lexicalIndex.serialize(lexicalManifestKey),
            { origin: "self", isScratchpad: false, generatedBySelf: true }
          ),
          "write",
          LEXICAL_INDEX_CACHE_PATH
        );
        if (typeof VFS.save === "function") {
          await VFS.save();
          if (VFS._dirtySet?.has(LEXICAL_INDEX_CACHE_PATH)) {
            throw new Error("Lexical index cache persistence remains pending.");
          }
        }
        console.log("SemanticDataLoader: Persisted one versioned lexical index cache to VFS.");
      } catch (cacheError) {
        console.warn("SemanticDataLoader: Lexical index is ready in memory but could not be cached in VFS.", cacheError);
      }
      // Keep using the valid in-memory index for this session even if storage
      // rejected the cache write; the next session may rebuild it from sources.
      this.lexicalIndexManifestKey = lexicalManifestKey;
    }

    if (anyFileUpdated && this.agent && this.agent.graph && typeof this.agent.graph.incrementalUpdate === "function") {
      // Allow GraphManager to handle insertion incrementally in the background
      VM.schedule(() => this.agent.graph.incrementalUpdate(), "SemanticData.LSH_Incremental");
    }

    Profiler.end("SemanticDataLoader.loadAll");

    if (anyFileUpdated) {
      console.log(`SemanticDataLoader: Successfully loaded/updated ${totalLoadedSynonyms} semantic synonyms across multi-dictionary files.`);
    } else {
      console.log("SemanticDataLoader: All semantic dictionaries are fully up-to-date with digital mind state.");
    }
    this.isLoading = false;
  }

  async yieldControl() {
    return new Promise((resolve) => {
      if (typeof MessageChannel !== "undefined") {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => resolve();
        channel.port2.postMessage(null);
      } else {
        setTimeout(resolve, 0);
      }
    });
  }

  processCluster(words) {
    if (!words || words.length < 2) return;
    const nodes = [];
    for (const word of words) {
      let hash = Sys.hash(word);
      let node = this.agent.graph.nodes.get(hash);
      if (!node) {
        node = this.agent.graph.add(word, 0.5);
      }
      BitIntel.trackConcept(node.lbl);
      nodes.push(node);
    }

    const validNodes = nodes.filter(n => n && n.sdr);
    if (validNodes.length < 2) return;

    // Cognitive Linguistics: Compute Structural Centroid of the Semantic Cluster
    const centroidSDR = SDR.centroid(validNodes.map(n => n.sdr));

    // Identify Semantic Prototype (Hyperbolic Fréchet Mean / closest semantic node to the structural centroid)
    let maxSim = -1;
    let prototypeNode = validNodes[0];
    for (const n of validNodes) {
      const sim = n.sdr.hybridSimilarity(centroidSDR);
      if (sim > maxSim) {
        maxSim = sim;
        prototypeNode = n;
      }
    }

    // Connect cluster via a Semantic Prototype (Star Graph topology for efficiency & hierarchy)
    for (const node of validNodes) {
      if (node !== prototypeNode) {
        // Continuous linguistic alignment towards the cluster centroid (Homeostasis)
        node.sdr.moveTowards(centroidSDR, 0.12);
        this.agent.graph.refreshNodeECC?.(node);

        this.agent.graph.addNeighbor(node, prototypeNode.id, prototypeNode.lbl, "semantic_prototype");
        this.agent.graph.addNeighbor(prototypeNode, node.id, node.lbl, "synonymous_octet");
        
        BitIntel.adjMatrix.addDirectedEdge(node.id, prototypeNode.id);
        BitIntel.adjMatrix.addDirectedEdge(prototypeNode.id, node.id);
      } else {
        // Prototype itself slightly anchors to the centroid
        node.sdr.moveTowards(centroidSDR, 0.05);
        this.agent.graph.refreshNodeECC?.(node);
      }
    }
    SDR.release(centroidSDR);
  }

  hasLoaded() {
    const loadedState = this.getLoadedState();
    return Object.keys(loadedState).length > 0;
  }

  markAsLoaded() {
    const loadedState = this.getLoadedState();
    this.saveLoadedState(loadedState);
  }

  /**
   * Evaluates semantic drift in non-blocking asynchronous chunks
   */
  async evaluateSemanticDrift() {
    console.log("SemanticDataLoader: Evaluating semantic drift across dictionaries...");
    let driftScore = 0;
    let clusterCount = 0;
    const filesToLoad = await this.fetchManifest();

    for (const fileName of filesToLoad) {
      const content = await this.fetchFileContent(fileName);
      if (!content) continue;
      const lines = content.split(/\r?\n/).filter(l => l.trim() && !l.startsWith("#"));

      for (let k = 0; k < lines.length; k += this.chunkSize) {
        const chunk = lines.slice(k, k + this.chunkSize);
        for (const line of chunk) {
          const words = line
            .split(",")
            .map(w => w.trim().toLowerCase())
            .filter(w => Sys.isNaturalLanguageToken(w));
          if (words.length > 1) {
            let clusterSimilarity = 0;
            let pairs = 0;
            for (let i = 0; i < words.length; i++) {
              for (let j = i + 1; j < words.length; j++) {
                const nodeA = this.agent.graph.nodes.get(Sys.hash(words[i]));
                const nodeB = this.agent.graph.nodes.get(Sys.hash(words[j]));
                if (nodeA && nodeB && nodeA.sdr && nodeB.sdr) {
                  const sim = nodeA.sdr.hybridSimilarity(nodeB.sdr);
                  clusterSimilarity += sim;
                  pairs++;
                }
              }
            }
            if (pairs > 0) {
              const avgSim = clusterSimilarity / pairs;
              if (avgSim < 0.6) {
                driftScore += (0.6 - avgSim);
                
                const clusterNodes = words.map(w => this.agent.graph.nodes.get(Sys.hash(w))).filter(n => n && n.sdr);
                if (clusterNodes.length >= 2) {
                  const centroid = SDR.centroid(clusterNodes.map(n => n.sdr));
                  for (const n of clusterNodes) {
                    // Slight belief reduction on drift
                    n.blf = Math.max(0.1, n.blf * 0.95);
                    // Continuous semantic improvement: Active homeostasis alignment
                    n.sdr.moveTowards(centroid, 0.08);
                    this.agent.graph.refreshNodeECC?.(n);
                  }
                  SDR.release(centroid);
                }
              }
              clusterCount++;
            }
          }
        }
        await this.yieldControl();
      }
    }
    const avgDrift = clusterCount > 0 ? driftScore / clusterCount : 0;
    console.log(`SemanticDataLoader: Multi-dictionary drift evaluation complete. Average drift score: ${avgDrift.toFixed(4)}`);
    return avgDrift;
  }
}
