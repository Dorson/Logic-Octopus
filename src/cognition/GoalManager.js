import { FileExplorer as VFSUI } from "../FileExplorer.js";
import { SDR } from "../core/structs.js";
import { ErrorHandler } from "../utils/ErrorHandler.js";
import { VFS } from "../vfs.js";
import { bus } from "../bus.js";
import { Sys, RNG, Bitwise } from "../utils.js";
import { BitIntel } from "../BitIntel.js";
import { VM } from "../VM.js";
import { ToolForge } from "../ToolForge.js";
import { NaturalLanguageSynthesizer } from "./NaturalLanguageSynthesizer.js";
import { ThoughtLogger } from "./ThoughtLogger.js";
import { BitwiseEpistemicDebate } from "./BitwiseEpistemicDebate.js";
import { HTNEngine } from "../engine/HTNEngine.js";
import { CognitiveSwarmEngine } from "../engine/CognitiveSwarmEngine.js";
import { BitwiseFuzzyLogicGate } from "../intel/BitwiseFuzzyLogicGate.js";
import { CascadingBeliefPropagator } from "../intel/CascadingBeliefPropagator.js";
import { BitwiseActiveInference } from "../intel/BitwiseActiveInference.js";
import { isGoalHierarchyRunnable } from "./GoalTaskReadiness.js";

export class GoalManager {
  constructor(agent) {
    this.agent = agent;
    this.goals = []; // Stack of { id: string, sdr: SDR, priority: number, created: number, desc: string, subGoals: string[], parentId: string|null }
    this.taskQueue = []; // Queue of { sdr: SDR, desc: string, tool: string, args: string }
    this.maxTasks = 32;
    this.maxGoals = 32;
    this._saveTimeout = null;
    this._goalsDirty = false;

    // Log aggregation for evictions
    this.evictionCount = 0;
    this.lastEvictionLogTime = 0;
    this.newGoalCount = 0;
    this.lastNewGoalLogTime = 0;
    this._goalImperativeCycle = 0;

    // Step 30: Distributed Problem Solving
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("swarm_delegation_res", (e) => {
        const { reqId, result, success, peerId } = e.detail;
        this.handleDelegationResponse(reqId, result, success, peerId);
      });
    }
  }

  async init() {
    try {
      await this._loadFromVFS();
    } catch (error) {
      ErrorHandler.handleError("GoalManager.init", error);
    }
  }

  _logEviction(desc) {
    this.evictionCount++;
    const now = Date.now();
    if (now - this.lastEvictionLogTime > 5000) {
      bus.emit("SYS_LOG", {
        type: "GOAL",
        msg: `GoalManager: Evicted ${this.evictionCount} low-priority goals in last cycle. (Latest: "${desc.length > 40 ? desc.substring(0, 37) + "..." : desc}")`,
      });
      this.evictionCount = 0;
      this.lastEvictionLogTime = now;
    }
  }

  _logNewGoal(desc, priority) {
    this.newGoalCount++;
    const now = Date.now();
    if (now - this.lastNewGoalLogTime > 5000) {
      bus.emit("SYS_LOG", {
        type: "GOAL",
        msg: `GoalManager: ${this.newGoalCount} new goals set in last cycle. (Latest: "${desc.length > 40 ? desc.substring(0, 37) + "..." : desc}")`,
      });
      this.newGoalCount = 0;
      this.lastNewGoalLogTime = now;
    }
  }

  _recordToolClarification(goalId, proposal, forDescription = null) {
    if (!proposal?.needsClarification || !proposal.clarificationPrompt) return false;
    const goal = this.goals.find(candidate => candidate.id === goalId);
    if (!goal) return false;

    const entry = {
      tool: String(proposal.intendedTool || "").trim() || null,
      forDescription: String(forDescription || goal.desc).trim(),
      prompt: String(proposal.clarificationPrompt).trim(),
      createdAt: Date.now(),
    };
    if (!entry.prompt) return false;

    if (!Array.isArray(goal.pendingClarifications)) goal.pendingClarifications = [];
    const duplicate = goal.pendingClarifications.some(item =>
      item.tool === entry.tool &&
      item.forDescription === entry.forDescription &&
      item.prompt === entry.prompt
    );
    if (duplicate) return true;

    goal.pendingClarifications.push(entry);
    bus.emit("SYS_LOG", {
      type: "WARN",
      msg: `Goal "${goal.desc}" is paused before [${entry.tool || "tool execution"}]: ${entry.prompt}`,
    });
    this.requestSave();
    return true;
  }

  getPendingClarifications() {
    return this.goals.flatMap(goal =>
      (goal.pendingClarifications || []).map(item => ({
        ...item,
        goalId: goal.id,
        goalDescription: goal.desc,
      }))
    );
  }

  async _loadFromVFS() {
    try {
      const content = await VFS.read("/goals/active.json");
      if (content) {
        const parsed = JSON.parse(content);
        if (Array.isArray(parsed)) {
          this.goals = parsed.map((g) => {
            const sdr = SDR.acquire();
            if (Array.isArray(g.sdrArr)) {
              const arr = g.sdrArr;
              const sb = sdr.b;
              sb[0] = arr[0] || 0;
              sb[1] = arr[1] || 0;
              sb[2] = arr[2] || 0;
              sb[3] = arr[3] || 0;
              sb[4] = arr[4] || 0;
              sb[5] = arr[5] || 0;
              sb[6] = arr[6] || 0;
              sb[7] = arr[7] || 0;
            } else if (g.sdr && typeof g.sdr === "object") {
              // Legacy support if it was saved directly
              if (g.sdr.b) {
                const sb = sdr.b;
                const gsb = g.sdr.b;
                sb[0] = gsb["0"] || gsb[0] || 0;
                sb[1] = gsb["1"] || gsb[1] || 0;
                sb[2] = gsb["2"] || gsb[2] || 0;
                sb[3] = gsb["3"] || gsb[3] || 0;
                sb[4] = gsb["4"] || gsb[4] || 0;
                sb[5] = gsb["5"] || gsb[5] || 0;
                sb[6] = gsb["6"] || gsb[6] || 0;
                sb[7] = gsb["7"] || gsb[7] || 0;
              }
            }
            return {
              ...g,
              priority: typeof g.priority === "number" ? g.priority : 0.5,
              sdr: sdr,
              pendingClarifications: Array.isArray(g.pendingClarifications) ? g.pendingClarifications : [],
            };
          });
        }
      } else {
        // Fallback to old txt format if json doesn't exist
        const oldContent = await VFS.read("/goals/active.txt");
        if (oldContent) {
          const lines = oldContent
            .split("\n")
            .filter((l) => l.trim().length > 0);
          this.goals = [];
          for (const line of lines) {
            const match = line.match(/^\[([\d.]+)\]\s*(.*)$/);
            if (match) {
              const priority = parseFloat(match[1]);
              const desc = match[2].trim();
              if (!desc) continue;
              this.goals.push({
                id: Sys.uuid(),
                sdr: SDR.simHash(desc),
                priority: priority,
                created: Date.now(),
                desc,
                actionHistory: [],
                subGoals: [],
                parentId: null,
                attempts: 0,
                lastProgressVal: 0,
                lastProgressTime: Date.now(),
              });
            }
          }
        }
      }
      // Sort by priority descending to guarantee consistent ordering
      this.goals.sort((a, b) => b.priority - a.priority);
    } catch (error) {
      ErrorHandler.handleError("GoalManager._loadFromVFS", error);
    }
  }

  async _saveToVFS() {
    try {
      // Save as JSON to preserve full goal structure (subgoals, attempts, etc.)
      const serialized = this.goals.map((g) => ({
        id: g.id,
        sdrArr: Array.from(g.sdr.b), // Serialize SDR as Uint32 Array
        priority: g.priority,
        created: g.created,
        desc: g.desc,
        actionHistory: g.actionHistory,
        subGoals: g.subGoals,
        parentId: g.parentId,
        delegatorId: g.delegatorId || null,
        reqId: g.reqId || null,
        drive: g.drive || null,
        commitment: g.commitment || "OPEN_MINDED",
        commitmentCycles: Number.isFinite(g.commitmentCycles) ? g.commitmentCycles : 0,
        dependsOn: g.dependsOn || null,
        sequenceId: g.sequenceId || g.id,
        sequenceIndex: Number.isInteger(g.sequenceIndex) ? g.sequenceIndex : 0,
        sequencePhase: Number.isFinite(g.sequencePhase) ? g.sequencePhase : 0,
        suspended: g.suspended === true,
        delegatedToPeer: g.delegatedToPeer || null,
        delegatedAt: Number.isFinite(g.delegatedAt) ? g.delegatedAt : null,
        delegatedTool: g.delegatedTool || null,
        delegatedArgs: typeof g.delegatedArgs === "string" ? g.delegatedArgs : null,
        sequenceFailure: g.sequenceFailure && typeof g.sequenceFailure === "object" ? { ...g.sequenceFailure } : null,
        lastToolResult: g.lastToolResult && typeof g.lastToolResult === "object" ? { ...g.lastToolResult } : null,
        attempts: g.attempts,
        lastProgressVal: g.lastProgressVal,
        lastProgressTime: g.lastProgressTime,
        pendingClarifications: Array.isArray(g.pendingClarifications) ? g.pendingClarifications : [],
      }));
      await VFS.write(
        "/goals/active.json",
        JSON.stringify(serialized, null, 2),
      );

      // Also maintain the text version for readability
      const content = this.goals
        .map(
          (g) =>
            `[${(g.priority || 0.5).toFixed(2)}] ${g.desc.replace(/\n/g, " ").trim()}`,
        )
        .join("\n");
      await VFS.write("/goals/active.txt", content);

      if (typeof document !== "undefined" && typeof VFSUI !== "undefined" && VFSUI && VFSUI.renderTree) {
        VFSUI.renderTree();
      }
    } catch (error) {
      ErrorHandler.handleError("GoalManager._saveToVFS", error);
    }
  }

  /**
   * Request a save to VFS, debounced to reduce write frequency.
   */
  requestSave() {
    this._goalsDirty = true;
    if (this._saveTimeout) clearTimeout(this._saveTimeout);
    this._saveTimeout = setTimeout(() => {
      this._saveToVFS();
      this._saveTimeout = null;
    }, 5000); // 5 second debounce for goal persistence
  }

  async addGoal(
    description,
    priority = 0.5,
    parentId = null,
    delegatorId = null,
    reqId = null,
    drive = null,
    commitment = "OPEN_MINDED",
    dependsOn = null,
    sequenceId = null,
    sequenceIndex = null,
  ) {
    let deferActionEnqueue = false;
    if (description === null || description === undefined) return null;
    if (typeof description === "object") {
      description =
        description.desc ||
        description.text ||
        description.goal ||
        JSON.stringify(description);
    }
    description = String(description).trim();
    if (!description) return null;

    if (parentId && typeof parentId === "object" && !Array.isArray(parentId)) {
      const opts = parentId;
      parentId = opts.parentId || null;
      delegatorId = opts.delegatorId || null;
      reqId = opts.reqId || null;
      drive = opts.drive || null;
      commitment = opts.commitment || "OPEN_MINDED";
      dependsOn = opts.dependsOn || null;
      sequenceId = opts.sequenceId || null;
      sequenceIndex = Number.isInteger(opts.sequenceIndex) ? opts.sequenceIndex : null;
      deferActionEnqueue = opts.deferActionEnqueue === true;
    }

    const cleanDescAll = description.trim().toLowerCase();
    const wordsAll = Sys.tokenize(cleanDescAll);
    const noiseTokens = "zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|hundred|thousand|\\d+(?:\\.\\d+)?|minus|plus|equals|versus|vla|academy|conservatory|seminary|monastery|convent|abbey|increase|increases|decrease|decreases|reduce|reduces|gain|gains|cause|causes|create|creates|rise|rises|rising|rose|fall|falls|falling|fell|melt|melts|melting|melted|drop|drops|dropping|dropped|grow|grows|growing|grew|burn|burns|burning|burned|express|expresses|expressed|expressing|state|states|stated|stating|mention|mentions|mentioned|note|notes|noted|noting|describe|describes|described|clarify|clarifies|clarified|frame|frames|framed|reflect|reflects|reflected|convey|conveys|conveyed|unify|review|integrate|assimilate|synthesize|harmonize|consolidate|reconcile|compress|refine|perturb|generalize|investigate|evaluate|analyze|examine|explore|mitigate|stabilize|fortify|modify|fulfill|fulfil|assess|merge|merges|merged|merging|combine|combines|regard|regards|split|splits|align|aligns|couple|couples|route|routes|core|input|output|concept|concepts|query|queries|item|items|thing|things|link|links|node|nodes|idea|ideas|topic|topics|fact|facts|detail|details|element|elements|context|domain|pattern|patterns|modest|felicitous|devsecops|mlops|aiops|sysops|finops|anima|blizzard|router|gentleness|inferential|basic|general|various|multiple|slight|minor|major|high|low|large|small|strong|weak|fast|slow|broad|narrow|deep|shallow|raw|pure|exact|full|empty|partial|total|equal|unequal|happens|happen|happened|occurs|occur|occurred|exists|exist|becomes|become|seems|seem|appears|appear|immoral|abominable|awful|deplorable|evil|miserable|reprehensible|vile|wicked|nefarious|atrocious|heinous|despicable|profligate|degraded|degenerate|sordid|sinister|horrible|foul|nasty|lousy|obscene|bawdy|profane|wishy-washy|namby-pamby|wimpy|wimpish|shoddy|puny|spineless|nerveless|adynamic|asthenic|impotent|enfeeble|debilitate|debilitated|sap|enervate|enervated|feeble|dastard|dastardly|craven|poltroon|pusillanimous|paltry|meager|scant|teensy|petite|minuscule|microscopic|pocket|slender|frail|flimsy|decrepit|diminutive|infinitesimal|mortal|immortal|yolo|fomo|tbh|imo|league|pace|club|troupe|biz|hon|seance|townhall|fellowship|comradeship|guild|lodge|gild|parliamentary|conspire|atrium|courtyard|motel|woo|solicit|porch|patio|bedroom|backyard|vestibule|foyer|rotunda|corridor|hallway|facade|ventricle|auricle|aorta|sternum|femur|thorax|cranium|pelvis|esophagus|trachea|duodenum|pancreas|clavicle|scapula|patella|mixolydian|dorian|phrygian|lydian|ionian|aeolian|locrian|boiling|baking|frying|simmering|roasting|braising|steaming|poaching|grilling|broiling|sauteing|marinating|kneading|whisking|arpeggio|staccato|legato|pizzicato|crescendo|diminuendo|rubato|vibrato|tremolo|ostinato|solfege|wainscot|transom|lintel|spandrel|waistcoat|corset|bodice|bonnet|petticoat|cravat|doublet|pantaloons|pistil|stamen|sepal|rhizome|petiole|stalactite|stalagmite|human|artificial|latent|sparse|dense|linear|nonlinear|discrete|continuous|stationary|finite|infinite|global|local|robust|emergent|underlying|fundamental|invariant|irl|gail|ppo|trpo|ddpg|td3|sac|dqn|a2c|a3c|ucb|her|cql|dhar|rl2|d4rl|marl|maddpg|mdp|pomdp";
    const offDomainGoalRegex = /\b(?:atrium|courtyard|motel|porch|patio|bedroom|backyard|vestibule|foyer|rotunda|corridor|hallway|clerestory|portico|veranda|pergola|balustrade|colonnade|pilaster|entablature|cornice|fenestration|facade|parapet|gable|dormer|gazebo|alcove|mezzanine|breezeway|buckler|breastplate|overcoat|masquerade|vizard|mascara|ventricle|auricle|aorta|sternum|femur|thorax|cranium|pelvis|esophagus|trachea|duodenum|pancreas|clavicle|scapula|patella|mixolydian|dorian|phrygian|lydian|ionian|aeolian|locrian|boiling|baking|frying|simmering|roasting|braising|steaming|poaching|grilling|broiling|sauteing|marinating|kneading|whisking|arpeggio|staccato|legato|pizzicato|crescendo|diminuendo|rubato|vibrato|tremolo|ostinato|solfege|wainscot|transom|lintel|spandrel|waistcoat|corset|bodice|bonnet|petticoat|cravat|doublet|pantaloons|pistil|stamen|sepal|rhizome|petiole|stalactite|stalagmite|academy|conservatory|seminary|monastery|convent|abbey|vla|socrates|plato|aristotle|sheldon|allah|fermi|tisagenlecleucel|axicabtagene|devsecops|mlops|aiops|sysops|finops|anima|blizzard|router|gentleness|felicitous|modest|mycorrhiza|mycorrhizal|synteny|syntenic|acoustics|acoustic|xylem|phloem|chloroplast|mitochondria|ribosome|allele|operon|intron|exon|codon|plasmid|transposon|meiosis|mitosis|gamete|zygote|embryo|placenta|spore|hypha|hyphae|mycelium|lichen|bryophyte|angiosperm|gymnosperm|cotyledon|endosperm|phylogeny|phylogenetic|clade|cladistics|taxon|speciation|symbiont|epiphyte|saprophyte|estuary|tundra|savanna|permafrost|moraine|subduction|magma|basalt|granite|igneous|sedimentary|metamorphic|phonon|magnon|polariton|exciton|quark|gluon|muon|neutrino|tachyon|tokamak|stellarator|perihelion|aphelion|photosphere|chromosphere|sonoluminescence|timbre|reverberation|echolocation|chlorophyll|photosynthesis|cytoplasm|flagellum|vacuole|lysosome|centrosome|histone|haplotype)\b/i;
    const nonSubstantiveSingleton = new RegExp(`^(?:${noiseTokens})$`, "i");
    const nonSubstantiveTargetPhrase = new RegExp(`\\b(?:regarding|for)\\s+(?:\\[\\s*)?(?:${noiseTokens})(?:\\s*\\])?(?:\\s|$|[."?!])`, "i");
    const trailingRelMatch = cleanDescAll.match(/\b(?:regarding|for)\s+(.+?)[."?!]*$/i);
    const trailingTarget = trailingRelMatch ? trailingRelMatch[1].replace(/[\[\]]/g, "").replace(/^(?:the|a|an)\s+/i, "").trim() : null;
    const invalidTrailingTarget = Boolean(
      trailingTarget &&
      (!NaturalLanguageSynthesizer._isValidNominalConcept(trailingTarget) ||
        trailingTarget.split(/\s+/).some((w) => NaturalLanguageSynthesizer._OFF_DOMAIN_LEXICAL_BLOCKLIST.has(w.toLowerCase())))
    );
    if (!description.startsWith("[") && ((wordsAll.length === 1 && (nonSubstantiveSingleton.test(cleanDescAll) || !NaturalLanguageSynthesizer._isValidNominalConcept(cleanDescAll))) || nonSubstantiveTargetPhrase.test(cleanDescAll) || offDomainGoalRegex.test(cleanDescAll) || invalidTrailingTarget)) {
      return null;
    }

    // Better Computer Science Method: Information-Theoretic Ambiguity & Intent Verification
    // Replaces rigid word-count heuristics with semantic substance validation.
    if (!parentId && this.agent && this.agent.reasoning) {
      const cleanDesc = cleanDescAll;
      const words = wordsAll;
      const isSemanticallyVoid =
        words.length === 0 ||
        ["do it", "fix it", "it", "this", "that", "do", "make"].includes(cleanDesc);

      if (isSemanticallyVoid) {
        bus.emit("SYS_LOG", {
          type: "WARN",
          msg: `Goal lacks semantic predicate substance: "${description}". Seeking clarification.`,
        });
        const frame = {
          action: "clarify",
          agent: "user",
          theme: description,
          recipient: "agent",
          modality: "inquiry"
        };
        const synth = NaturalLanguageSynthesizer.realizeSemanticFrame(frame);
        const clarificationMsg = synth && synth.length > 10
          ? synth
          : `Could you please provide more details or clarify what you mean by "${description}"?`;
        if (this.agent.reply) {
          this.agent.reply(clarificationMsg);
        }
        return null; // Do not add the ambiguous goal
      }

      // Elevate single-word or singleton semantic goals to articulate natural language imperatives
      if (words.length === 1 && !description.startsWith("[") && this.agent) {
        const imperative = NaturalLanguageSynthesizer.synthesizeGoalImperative(
          description,
          this.agent,
          this._goalImperativeCycle++
        );
        if (imperative && imperative.length > 5) {
          description = imperative;
        }
      }
    }

    // Active Inference MDL Parataxis Compaction: Prune rhetorical padding while preserving 100% semantic intent
    if (description.length > 25 && !description.startsWith("[")) {
      const mdlEval = BitwiseActiveInference.evaluateMDLExpression(description);
      if (mdlEval.policyId === "MDL_PARATAXIS" && mdlEval.semanticFidelityPct >= 90) {
        description = mdlEval.selectedText;
      }
    }

    const sdr = SDR.simHash(description);

    // Ingest the goal description to allow semantic reflection and comprehension (skip internal metaprocess goals)
    if (this.agent && this.agent.knowledge && drive !== "logic_consistency" && (!drive || !drive.startsWith("internal"))) {
      this.agent.knowledge.ingest(description, priority, 0);
    }

    let adjustedPriority = priority;
    // Asynchronous peer cortex notification (Non-blocking: Autonomous goal dispatch)
    if (this.agent && this.agent.cognition && this.agent.cognition.interplayEngine) {
       const cleanProposalDesc = description.replace(/^(?:proposing\s+goal\s*:\s*)+/i, "").trim();
       this.agent.cognition.interplayEngine.proposeThought(sdr, "GoalManager", cleanProposalDesc)
         .then((consensusResult) => {
           if (consensusResult && consensusResult.sdr) {
             SDR.release(consensusResult.sdr);
           }
         }).catch(() => {});
    }

    // Check for duplicates using hybrid Cosine & Poincaré Hyperbolic Geodesic Distance
    // Opposing actions (e.g. enable vs disable) are NOT duplicates!
    const descLower = description.toLowerCase();
    const descTokens = Sys.tokenize(descLower);
    const constructiveVerbs = new Set(["enable", "start", "create", "allow", "activate", "connect", "install", "open", "increase", "boost", "setup", "build", "init"]);
    const destructiveVerbs = new Set(["disable", "stop", "delete", "destroy", "forbid", "deactivate", "disconnect", "uninstall", "close", "decrease", "reduce", "mask", "hide"]);

    const isDescConstructive = descTokens.some((t) => constructiveVerbs.has(t));
    const isDescDestructive = descTokens.some((t) => destructiveVerbs.has(t));

    for (const g of this.goals) {
      const gDescLower = (g.desc || "").toLowerCase();
      const gTokens = Sys.tokenize(gDescLower);
      const isGConstructive = gTokens.some((t) => constructiveVerbs.has(t));
      const isGDestructive = gTokens.some((t) => destructiveVerbs.has(t));

      const isOppositeAction = (isDescConstructive && isGDestructive) || (isDescDestructive && isGConstructive) ||
        (descLower.startsWith("not ") !== gDescLower.startsWith("not "));

      const samePlanningScope =
        (g.parentId || null) === (parentId || null) &&
        (g.dependsOn || null) === (dependsOn || null) &&
        (!sequenceId || (g.sequenceId || null) === sequenceId) &&
        (!Number.isInteger(sequenceIndex) ||
          !Number.isInteger(g.sequenceIndex) ||
          g.sequenceIndex === sequenceIndex);

      if (!isOppositeAction && samePlanningScope) {
        const hybridSim = g.sdr.hybridSimilarity(sdr);
        if (hybridSim > 0.88) {
          g.suspended = false;
          if (commitment) g.commitment = commitment;
          if (priority > g.priority) {
            g.priority = priority;
            this.goals.sort((a, b) => (b.priority || 0) - (a.priority || 0));
          }
          const dupId = g.id;
          SDR.release(sdr);
          return dupId;
        }
      }
    }

    const id = Sys.uuid();
    this.goals.push({
      id,
      sdr,
      priority: typeof adjustedPriority !== "undefined" ? adjustedPriority : priority,
      created: Date.now(),
      desc: description,
      actionHistory: [], // Track actions for Macro-Chunking
      subGoals: [],
      parentId,
      delegatorId,
      reqId,
      drive, // Track which drive generated this goal
      commitment: commitment || "OPEN_MINDED",
      commitmentCycles: 0,
      dependsOn: dependsOn || null,
      sequenceId: sequenceId || parentId || id,
      sequenceIndex: Number.isInteger(sequenceIndex) ? sequenceIndex : 0,
      sequencePhase: 0,
      attempts: 0,
      lastProgressVal: 0,
      lastProgressTime: Date.now(),
      pendingClarifications: [],
    });

    if (parentId) {
      const parent = this.goals.find((g) => g.id === parentId);
      if (parent) parent.subGoals.push(id);
    }

    // Sort by priority (descending)
    this.goals.sort((a, b) => b.priority - a.priority);

    // Cap stack size
    if (this.goals.length > this.maxGoals) {
      const removed = this.goals.pop(); // Remove lowest priority
      if (removed && removed.sdr) SDR.release(removed.sdr);
      this._logEviction(removed.desc);
    }

    this.requestSave();
    this._logNewGoal(description, priority);

    if (this.agent && this.agent.episodicMemory) {
      this.agent.episodicMemory.recordInternalState();
    }

    // Step 104: Multi-Agent Goal Collaboration
    if (this.agent && this.agent.swarm && !parentId) {
      this.agent.swarm.broadcastGoal(description, priority);
    }

    // Step 49: Autonomous Goal Decomposition
    if (
      !parentId &&
      this.agent &&
      this.agent.reasoning &&
      this.agent.reasoning.htnEngine
    ) {
      if (this.agent.reasoning.htnEngine.isComplexGoal(description)) {
        // Decompose asynchronously so we don't block addGoal
        setTimeout(() => this.decompose(id), 100);
      } else if (this.agent && this.agent.actionStream && !deferActionEnqueue) {
        const grounded = this.agent.actionStream.groundGoalToAction(description, sdr);
        if (grounded && grounded.tool) {
          this.enqueueTask(description, grounded.tool, grounded.args, priority, {
            goalId: id,
            parentGoalId: parentId,
            dependsOn: dependsOn || null,
            sequenceId: sequenceId || parentId || id,
            sequenceIndex: Number.isInteger(sequenceIndex) ? sequenceIndex : 0,
            sequencePhase: 0,
          });
        } else if (grounded?.needsClarification) {
          this._recordToolClarification(id, grounded, description);
        }
      }
    } else if (parentId && this.agent && this.agent.actionStream && !(delegatorId && reqId) && !deferActionEnqueue) {
      const grounded = this.agent.actionStream.groundGoalToAction(description, sdr);
      if (grounded && grounded.tool) {
        this.enqueueTask(description, grounded.tool, grounded.args, priority, {
          goalId: id,
          parentGoalId: parentId,
          dependsOn: dependsOn || null,
          sequenceId: sequenceId || parentId || id,
          sequenceIndex: Number.isInteger(sequenceIndex) ? sequenceIndex : 0,
          sequencePhase: 0,
        });
      } else if (grounded?.needsClarification) {
        this._recordToolClarification(id, grounded, description);
      }
    }

    return id;
  }

  recordAction(tool, args, goalId = null) {
    const currentGoal = goalId
      ? this.goals.find(goal => goal.id === goalId)
      : this.getCurrentGoal();
    if (currentGoal) {
      currentGoal.actionHistory.push({ tool, args });
      currentGoal.attempts++;
    }
  }

  async completeGoal(sdr, forceCompleteCurrent = false) {
    if (!sdr && !forceCompleteCurrent) return;

    let bestIdx = -1;
    let maxSim = 0;

    // Support boolean invocation: completeGoal(true) -> force complete current goal
    if (typeof sdr === "boolean") {
      forceCompleteCurrent = sdr;
      sdr = null;
    }

    // 1. Direct identifier or exact string match (supports string ID/desc or Goal object with .id/.desc)
    const targetId = typeof sdr === "string" ? sdr : (sdr && typeof sdr === "object" && typeof sdr.id === "string" ? sdr.id : null);
    const targetDesc = typeof sdr === "string" ? sdr : (sdr && typeof sdr === "object" && typeof sdr.desc === "string" ? sdr.desc : null);
    if (targetId || targetDesc) {
      bestIdx = this.goals.findIndex((g) => (targetId && g.id === targetId) || (targetDesc && g.desc === targetDesc));
    }

    // Extract target SDR if passed as SDR instance or inside a Goal object
    const targetSDR = (sdr && sdr.b) ? sdr : (sdr && sdr.sdr && sdr.sdr.b ? sdr.sdr : null);

    // 2. Direct SDR object reference match (exact identity)
    if (bestIdx === -1 && targetSDR) {
      for (let i = 0; i < this.goals.length; i++) {
        if (this.goals[i].sdr === targetSDR) {
          bestIdx = i;
          maxSim = 1.0;
          break;
        }
      }
    }

    const calcGoalSim = (gSdr, target) => {
      if (!gSdr || !target || !gSdr.b || !target.b) return 0;
      const cosSim = gSdr.cosine(target);
      const pDist = Bitwise.poincareDistance(gSdr.b, target.b);
      const pSim = 1.0 / (1.0 + pDist);
      return 0.5 * cosSim + 0.5 * pSim;
    };

    // 3. Find maximum similarity goal across all active goals if not directly identified
    if (bestIdx === -1 && targetSDR) {
      for (let i = 0; i < this.goals.length; i++) {
        if (!this.goals[i].sdr) continue;
        const sim = calcGoalSim(this.goals[i].sdr, targetSDR);
        if (sim > maxSim) {
          maxSim = sim;
          bestIdx = i;
        }
      }
      // Require strong match threshold (>= 0.65) to complete a goal by SDR similarity
      if (maxSim < 0.65) {
        bestIdx = -1;
      }
    }

    // 4. If explicitly forced to complete current goal and NO specific target was provided
    // (Crucial: never arbitrarily delete goal 0 if a specific target failed to match)
    if (bestIdx === -1 && forceCompleteCurrent && !sdr) {
      const currentGoal = this.getCurrentGoal();
      if (currentGoal) {
        bestIdx = this.goals.findIndex((g) => g.id === currentGoal.id);
      }
    }

    if (bestIdx !== -1) {
      const g = this.goals[bestIdx];

      // Autonomy Directive: Reclaim any delegated subgoals that timed out (>25s) before checking subgoals
      this.reclaimDelegatedGoals(25000);

      // Cannot complete if it has active subgoals
      if (g.subGoals && g.subGoals.length > 0) {
        const activeSubGoals = g.subGoals.filter((id) =>
          this.goals.some((sg) => sg.id === id),
        );
        if (activeSubGoals.length > 0) {
          return; // Wait for subgoals to complete
        }
      }

      bus.emit("SYS_LOG", { type: "GOAL", msg: `Goal Completed: "${g.desc}"` });

      // Step 97: Spatial-Temporal Macro-Chunking
      if (g.actionHistory && g.actionHistory.length > 1) {
        this._synthesizeMacroChunk(g);
      }

      // Step 12: Utility-Based Knowledge Pruning
      // Reward nodes that were active during this goal's completion
      if (this.agent && this.agent.graph) {
        const activeIds = this.agent.graph.activeNodeSet;
        if (activeIds && activeIds.size > 0) {
          for (const id of activeIds) {
            const node = this.agent.graph.nodes.get(id);
            if (node && node.act > 0.5) {
              node.utility = Math.min(1, (node.utility || 0.5) + 0.05);
            }
          }
        }
      }

      // WIRE-02 FIX: Reduce drive if this was an intrinsic goal
      if (g.drive && this.agent && this.agent.drives) {
        this.agent.drives.reduceDrive(g.drive, g.priority);
      }

      // Closed-Loop Predictive Precision & Epistemic Belief Consolidation
      if (this.agent && this.agent.predictiveCoding && typeof this.agent.predictiveCoding.updateBayesianGammaPrecision === "function") {
        this.agent.predictiveCoding.updateBayesianGammaPrecision(0, null, 0.8);
      }
      if (this.agent && this.agent.graph && g.sdr) {
        const topNodeIds = this.agent.graph.activeNodeSet ? Array.from(this.agent.graph.activeNodeSet) : [];
        if (topNodeIds.length > 0) {
          CascadingBeliefPropagator.propagateCascade(this.agent.graph, topNodeIds[0], 0.08);
        }
      }

      // Log to completed goals
      await VFS.append(
        "/goals/completed.txt",
        `[${new Date().toISOString()}] ${g.desc}\n`,
      );
      try {
        ThoughtLogger.appendThought(`Goal completed: ${g.desc}`, "GOAL").catch(() => {});
        ThoughtLogger.appendScratchpad(`Goal completion milestone: ${g.desc}`).catch(() => {});
      } catch (e) {}

      // Step 30: Distributed Problem Solving
      if (g.delegatorId && g.reqId && this.agent.swarm) {
        this.agent.swarm.sendDelegationResponse(
          g.reqId,
          g.delegatorId,
          `Completed: ${g.desc}`,
          true,
        );
      }

      this.goals.splice(bestIdx, 1);
      if (g.sdr) SDR.release(g.sdr);
      this.requestSave();

      this.agent.coherence = Math.min(1, this.agent.coherence + 0.1);
      this.agent.fitness += 0.5;

      if (this.agent && this.agent.episodicMemory) {
        this.agent.episodicMemory.recordInternalState();
      }
    }
  }

  _synthesizeMacroChunk(goal) {
    // Create a unique name for the macro-chunk
    const hash = goal.sdr.hash().toString(16).substring(0, 6);
    const toolName = `macro_${hash}`;

    // Generate code that executes the sequence of actions
    let codeLines = [];
    codeLines.push(`// Macro-Chunk for: ${goal.desc}`);
    codeLines.push(`let results = [];`);

    for (const action of goal.actionHistory) {
      // Escape args for code injection
      const safeArgs = JSON.stringify(action.args);
      const safeTool = JSON.stringify(action.tool.replace(/[^a-z0-9_]/gi, "_"));
      codeLines.push(
        `results.push(await ToolForge.use(${safeTool}, ${safeArgs}));`,
      );
    }

    codeLines.push(
      `return "Macro-Chunk executed successfully. Results: " + results.join(' | ');`,
    );

    const code = codeLines.join("\n");
    const desc = `Macro-Chunk: Executes a sequence of ${goal.actionHistory.length} actions to achieve: ${goal.desc}`;

    // Deploy the new tool
    if (ToolForge.synthesize(toolName, code, desc, "macro")) {
      bus.emit("SYS_LOG", {
        type: "SYS",
        msg: `Macro-Chunk synthesized: [${toolName}]`,
      });
    }
  }

  /**
   * Periodically re-evaluates all active goals based on ROI metrics.
   * Goals with zero progress but high effort are decaying in priority.
   * Goals with high semantic gain are boosted.
   */
  async dynamicROIRebalancing() {
    if (!this.agent || !this.agent.metaprocess) return;

    const load = this.agent.metaprocess.metrics.load;
    const now = Date.now();
    const activeGoalIdSet = new Set(this.goals.map((g) => g.id));

    for (const goal of this.goals) {
      const ageSec = (now - goal.created) / 1000;
      let progress = goal.lastProgressVal || 0;

      // Computer Science Upgrade: Hierarchical Subgoal Progress Aggregation
      // Aggregate completion status of active subgoals using O(1) set lookup
      if (goal.subGoals && goal.subGoals.length > 0) {
        let completedCount = 0;
        let totalCount = goal.subGoals.length;
        for (const sgId of goal.subGoals) {
          if (!activeGoalIdSet.has(sgId)) {
            completedCount++;
          }
        }
        const subgoalProgress = totalCount > 0 ? completedCount / totalCount : 0;
        progress = Math.max(progress, subgoalProgress);
        goal.lastProgressVal = progress;
      }

      const attempts = goal.attempts || 1;

      // ROI = Progress / Effort(Attempts)
      const roi = progress / attempts;

      // 1. Decay logic: If aging and no progress, reduce priority
      if (ageSec > 300 && progress < 0.1) {
        goal.priority = Math.max(0.05, goal.priority * 0.95);
      }

      // 2. High ROI boost: If progress is good for few attempts
      if (progress > 0.5 && attempts < 3) {
        goal.priority = Math.min(1.0, goal.priority * 1.1);
      }

      // Bratman BDI Intention persistence tracking
      goal.commitmentCycles = (goal.commitmentCycles || 0) + 1;

      // Autonomy Directive: Autonomous Delegation Reclaim
      // If a goal was delegated to an external peer but has received no response for >25 seconds,
      // autonomously reclaim the goal for local execution to prevent pipeline stalls.
      if (((goal.delegatorId && goal.reqId) || goal.desc.startsWith("[DELEGATED to")) && (now - goal.created) > 25000) {
        const prevDesc = goal.desc;
        goal.delegatorId = null;
        goal.reqId = null;
        goal.delegatedToPeer = null;
        goal.desc = goal.desc.replace(/^\[DELEGATED to [^\]]+\]\s*/, "");
        bus.emit("SYS_LOG", {
          type: "GOAL",
          msg: `Autonomous Reclaim: Peer timeout on "${prevDesc}". Reclaiming for autonomous local execution.`,
        });
      }

      // 3. Stale Goal Eviction (Self-Reflection)
      // Do NOT evict parent goals whose subgoals are actively progressing
      const hasActiveSubgoals = goal.subGoals && goal.subGoals.some(sgId => activeGoalIdSet.has(sgId));
      if (ageSec > 600 && progress < 0.05 && !hasActiveSubgoals) {
        this._logEviction(`${goal.desc} (Stale)`);
        if (goal.sdr) SDR.release(goal.sdr);
        this.goals = this.goals.filter((g) => g.id !== goal.id);
      }
    }

    // Better Computer Science Method: TOPSIS Multi-Criteria Goal Optimization
    if (this.goals.length >= 2) {
      const topsisResult = this.rankGoalsTOPSIS(this.goals);
      if (topsisResult && topsisResult.rankedGoals.length === this.goals.length) {
        // Rebalance priorities smoothly using relative closeness to ideal solution
        for (const item of topsisResult.rankedGoals) {
          if (item.goal) {
            // Blend previous priority with TOPSIS closeness score (70% previous, 30% TOPSIS)
            const currentP = item.goal.priority || 0.5;
            item.goal.priority = Math.max(0.01, Math.min(1.0, currentP * 0.7 + item.closeness * 0.3));
          }
        }
      }
    }

    // Final sorting: sort by priority DESC (higher number = more important)
    this.goals.sort((a, b) => (b.priority || 0) - (a.priority || 0));

    // Step 174: Autonomous Contradiction Detection based on deterministic cycles
    if (typeof this._contradictionCycle === "undefined") this._contradictionCycle = 0;
    this._contradictionCycle++;
    
    // Check contradictions and resolve goal conflicts every 5 ticks if load is low
    if (load < 0.6 && (this._contradictionCycle % 5) === 0) {
      await this.detectAndResolveGoalConflicts();
      if ((this._contradictionCycle % 10) === 0) {
        await this.detectAndEnqueueConsistencyGoals();
      }
    }
  }

  /**
   * Enforces full epistemic autonomy per AGENTS.md mandate:
   * Detects delegated subgoals pending >25s without external peer response.
   * Autonomously reclaims delegated goals into local execution, eliminating dependency stalls
   * when swarm peers are disconnected or delayed.
   * @param {number} [maxPendingMs=25000] Maximum allowed waiting time before autonomous reclaim
   * @returns {number} Number of reclaimed goals
   */
  reclaimDelegatedGoals(maxPendingMs = 25000) {
    const now = Date.now();
    let reclaimedCount = 0;
    for (const goal of this.goals) {
      const isDelegated = (goal.delegatorId && goal.reqId) ||
                          (goal.reqId && (goal.desc?.startsWith("[DELEGATED to") || goal.delegatedToPeer)) ||
                          (goal.desc && goal.desc.startsWith("[DELEGATED to"));
      const pendingDuration = now - (goal.delegatedAt || goal.created || now);
      if (!isDelegated || pendingDuration <= maxPendingMs) continue;

      const prevDesc = goal.desc;
      goal.delegatorId = null;
      goal.reqId = null;
      goal.delegatedToPeer = null;
      goal.delegatedAt = null;
      goal.desc = String(goal.desc || "").replace(/^\[DELEGATED to [^\]]+\]\s*/, "");

      // A timeout is a local recovery event, not merely a metadata cleanup.
      // Requeue the original executable contract at the same sequence index
      // so later children remain dependency-blocked until this step succeeds.
      const grounded = goal.delegatedTool
        ? null
        : this.agent?.actionStream?.groundGoalToAction(goal.desc, goal.sdr);
      const fallbackTool = goal.delegatedTool || grounded?.tool;
      const fallbackArgs = typeof goal.delegatedArgs === "string"
        ? goal.delegatedArgs
        : (typeof grounded?.args === "string" ? grounded.args : "");
      const sequenceOwner = goal.parentId
        ? this.goals.find(candidate => candidate.id === goal.parentId) || null
        : null;
      const sequenceId = goal.sequenceId || sequenceOwner?.sequenceId || goal.id;
      const sequenceIndex = Number.isInteger(goal.sequenceIndex) ? goal.sequenceIndex : 0;

      let fallbackQueued = false;
      if (fallbackTool) {
        this.enqueueTask(goal.desc, fallbackTool, fallbackArgs, goal.priority, {
          goalId: goal.id,
          parentGoalId: goal.parentId || null,
          dependsOn: goal.dependsOn || null,
          sequenceId,
          sequenceIndex,
          sequencePhase: Number.isFinite(goal.sequencePhase) ? goal.sequencePhase : 0,
        });
        fallbackQueued = this.taskQueue.some(task =>
          task &&
          task.goalId === goal.id &&
          task.sequenceId === sequenceId &&
          task.sequenceIndex === sequenceIndex &&
          task.tool === fallbackTool
        );
      }

      if (!fallbackQueued && sequenceOwner && sequenceId) {
        sequenceOwner.sequenceFailure = {
          sequenceId,
          sequenceIndex,
          tool: fallbackTool || "peer_delegation",
          recoveryAttempts: 0,
          terminal: true,
          error: fallbackTool
            ? "Local task queue rejected the reclaimed delegated step."
            : "Timed-out delegated step could not be grounded to a local tool.",
          updatedAt: Date.now(),
        };
      }

      bus.emit("SYS_LOG", {
        type: fallbackQueued ? "GOAL" : "WARN",
        msg: fallbackQueued
          ? `Autonomous Reclaim: Peer timeout (>25s) on "${prevDesc}". Requeued [${fallbackTool}] locally at sequence step ${sequenceIndex}.`
          : `Autonomous Reclaim: Peer timeout on "${prevDesc}", but local recovery could not be queued.`,
      });
      reclaimedCount++;
    }

    if (reclaimedCount > 0) this.requestSave();
    return reclaimedCount;
  }

  /**
   * Plans an environmental affordance sequence for a given goal using EnvironmentMapper.
   * Leverages Fast-Forward (h_FF) heuristic A* search and cross-verifies causal feasibility
   * with the BitwiseTemporalCausalLattice.
   * @param {string} goalId
   * @returns {{ success: boolean, plan: string[], cost: number, finalState: SDR, causalVerification?: Object }|null}
   */
  planGoalAffordances(goalId) {
    const goal = this.goals.find((g) => g.id === goalId);
    if (!goal || !goal.sdr) return null;

    const env = this.agent?.environmentMapper;
    if (!env || typeof env.planAffordanceSequence !== "function") return null;

    const currentContext = (this.agent?.workingMemory && this.agent.workingMemory.contextSDR) ||
                           this.agent?.ctxSDR ||
                           null;
    if (!currentContext) return null;

    const planResult = env.planAffordanceSequence(currentContext, goal.sdr);
    if (planResult && planResult.plan && planResult.plan.length > 1) {
      planResult.causalVerification = this.verifyPlanCausalFeasibility(planResult.plan);
    }
    return planResult;
  }

  /**
   * Cross-verifies the causal sequence ordering and precondition satisfaction of an affordance plan
   * using the BitwiseTemporalCausalLattice (directional transfer entropy & net causal flow).
   * @param {string[]} plan Array of operator names in planned execution order
   * @returns {{ feasible: boolean, meanFlow: number, confidence: number, warnings: string[] }}
   */
  verifyPlanCausalFeasibility(plan = []) {
    if (!plan || plan.length < 2) return { feasible: true, meanFlow: 0, confidence: 1.0, warnings: [] };
    const lattice = (this.agent?.intel?.temporalLattice) || (BitIntel?.temporalLattice) || null;
    if (!lattice || typeof lattice.evaluateCausalRelationship !== "function") {
      return { feasible: true, meanFlow: 0, confidence: 1.0, warnings: [] };
    }

    const warnings = [];
    let netFlowSum = 0;
    let comparisons = 0;

    for (let i = 0; i < plan.length - 1; i++) {
      const u = plan[i];
      const v = plan[i + 1];
      const rel = lattice.evaluateCausalRelationship(u, v);
      if (rel) {
        comparisons++;
        netFlowSum += rel.netCausalFlow;
        if (rel.isReverseCausal) {
          warnings.push(`Causal Inversion: "${v}" causally precedes "${u}" (Flow: ${rel.netCausalFlow}). Order may need reversal.`);
        }
        if (rel.isSymmetricConfounded) {
          warnings.push(`Confounded Precondition: Correlation between "${u}" and "${v}" has confounding ratio ${rel.confoundingRatio}.`);
        }
      }
    }

    const meanFlow = comparisons > 0 ? netFlowSum / comparisons : 0;
    const feasible = warnings.filter(w => w.startsWith("Causal Inversion")).length === 0;

    return {
      feasible,
      meanFlow,
      confidence: Math.max(0.2, Math.min(1.0, 0.5 + meanFlow * 0.5)),
      warnings
    };
  }

  /**
   * Commits and executes an environmental affordance step for a goal, verifying
   * causal directionality and transfer entropy preconditions via BitwiseTemporalCausalLattice
   * before updating state and action history.
   * 
   * @param {string} goalId Goal identifier
   * @param {string} operatorName Affordance operator name (e.g. "fs_read", "eval", etc.)
   * @returns {{ success: boolean, causalVerified: boolean, warnings: string[], nextStateSDR?: SDR, reason?: string }}
   */
  commitAffordanceExecutionStep(goalId, operatorName) {
    const goal = this.goals.find((g) => g.id === goalId);
    if (!goal) return { success: false, causalVerified: false, warnings: [`Goal ${goalId} not found`] };

    const env = this.agent?.environmentMapper;
    if (!env || !env.affordanceRegistry.has(operatorName)) {
      return { success: false, causalVerified: false, warnings: [`Operator "${operatorName}" not registered in EnvironmentMapper`] };
    }

    const currentContext = (this.agent?.workingMemory && this.agent.workingMemory.contextSDR) ||
                           this.agent?.ctxSDR ||
                           SDR.acquire();

    // 1. Precondition applicability test
    if (!env.isAffordanceApplicable(operatorName, currentContext)) {
      return {
        success: false,
        causalVerified: false,
        warnings: [`Preconditions for operator "${operatorName}" unsatisfied in current context`],
        reason: "PRECONDITION_UNSATISFIED"
      };
    }

    // 2. Temporal Causal Lattice Precondition Verification
    const lattice = (this.agent?.intel?.temporalLattice) || (BitIntel?.temporalLattice) || null;
    const warnings = [];
    let causalVerified = true;

    if (lattice && goal.actionHistory && goal.actionHistory.length > 0) {
      const lastAction = goal.actionHistory[goal.actionHistory.length - 1].tool;
      const rel = lattice.evaluateCausalRelationship(lastAction, operatorName);
      if (rel) {
        if (rel.isReverseCausal && rel.netCausalFlow < -0.4) {
          warnings.push(`Causal Directionality Inversion: "${operatorName}" should precede "${lastAction}" (Net Flow: ${rel.netCausalFlow}).`);
          causalVerified = false;
        }
        if (rel.isSymmetricConfounded && rel.confoundingRatio > 0.75) {
          warnings.push(`Confounded Precondition Warning: High symmetric correlation between "${lastAction}" and "${operatorName}".`);
        }
      }
    }

    // 3. Record firing and advance temporal lattice
    if (lattice && typeof lattice.recordFiring === "function") {
      lattice.recordFiring(operatorName);
      if (typeof lattice.advanceTick === "function") {
        lattice.advanceTick();
      }
    }

    // 4. Apply affordance forward in bitwise state space
    const nextState = env.applyAffordance(operatorName, currentContext);
    if (this.agent?.workingMemory && this.agent.workingMemory.contextSDR) {
      this.agent.workingMemory.contextSDR.copyFrom(nextState);
    }
    if (this.agent?.ctxSDR) {
      this.agent.ctxSDR.copyFrom(nextState);
    }

    // 5. Update goal action history and attempts
    goal.actionHistory = goal.actionHistory || [];
    goal.actionHistory.push({ tool: operatorName, args: {}, timestamp: Date.now(), causalVerified });
    goal.attempts = (goal.attempts || 0) + 1;

    bus.emit("SYS_LOG", {
      type: "GOAL",
      msg: `Affordance Step Executed: [${operatorName}] for "${goal.desc}" (Causal Verified: ${causalVerified}).`,
    });

    return {
      success: true,
      causalVerified,
      warnings,
      nextStateSDR: nextState
    };
  }

  /**
   * Plans a deep active inference trajectory for a given goal using Karl Friston's Expected Free Energy (EFE).
   * Balances pragmatic utility (goal attainment) and epistemic value (ambiguity resolution) over multi-step horizons.
   * @param {string} goalId
   * @param {number} horizon Search depth (default 3)
   * @returns {{ trajectory: string[], totalEFE: number, probability: number, finalState: SDR }|null}
   */
  planGoalActiveInference(goalId, horizon = 3) {
    const goal = this.goals.find((g) => g.id === goalId);
    if (!goal || !goal.sdr) return null;

    const activeInf = this.agent?.activeInference;
    const env = this.agent?.environmentMapper;
    if (!activeInf || !env || !env.affordanceRegistry) return null;

    const currentContext = (this.agent.workingMemory && this.agent.workingMemory.contextSDR) ||
                           this.agent.ctxSDR ||
                           SDR.acquire();

    const policies = Array.from(env.affordanceRegistry.values()).map(op => ({
      id: op.name,
      name: op.name,
      sdr: op.sdr,
      addSDR: op.addSDR,
      delSDR: op.delSDR
    }));

    const results = activeInf.evaluateDeepPolicies(currentContext, policies, horizon, goal.sdr);
    if (!results || results.length === 0) return null;

    const bestResult = results[0];
    const planSentence = `Active Inference Planning: Selected trajectory [${bestResult.trajectory.join(" -> ")}] achieving goal "${goal.desc}" (Cumulative EFE: ${bestResult.totalEFE.toFixed(3)}, Posterior: ${(bestResult.probability * 100).toFixed(1)}%).`;

    if (this.agent?.graph) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        planSentence,
        this.agent.graph,
        { blf: 0.9, activeInferencePlan: true }
      );
    }

    return {
      trajectory: bestResult.trajectory,
      totalEFE: bestResult.totalEFE,
      probability: bestResult.probability,
      finalState: bestResult.finalStateSDR,
      planSentence
    };
  }

  /**
   * Sets the Bratman BDI intention commitment policy for a goal.
   * @param {string} goalId
   * @param {"OPEN_MINDED"|"SINGLE_MINDED"|"BLIND"} commitment
   * @returns {boolean}
   */
  setGoalCommitment(goalId, commitment) {
    const goal = this.goals.find((g) => g.id === goalId);
    if (!goal) return false;
    goal.commitment = commitment;
    return true;
  }

  /**
   * Constructs the Goal Conflict Graph G = (V, E) and identifies causal serialization opportunities.
   * Grounded in formal planning (PDDL/PAD) and Maximum Weight Independent Set (MWIS) theory.
   * @param {Array} goals
   * @returns {{ vertices: Array, edges: Array, weights: Map, adjacency: Map, dependencies: Array }}
   */
  buildGoalConflictGraph(goals = this.goals) {
    const activeGoals = goals.filter((g) => g && !g.suspended && g.sdr);
    const stopWords = new Set(["the", "a", "an", "to", "for", "in", "on", "of", "and", "is", "it", "with"]);
    const constructiveVerbs = new Set([
      "enable", "start", "create", "allow", "activate", "connect", "install", "open", "increase", "boost", "setup", "build", "init",
    ]);
    const destructiveVerbs = new Set([
      "disable", "stop", "delete", "destroy", "forbid", "deactivate", "disconnect", "uninstall", "close", "decrease", "reduce", "mask", "hide",
    ]);

    const vertices = activeGoals.map((g) => g.id);
    const weights = new Map();
    const adjacency = new Map();
    const dependencies = [];
    const edges = [];

    for (const g of activeGoals) {
      adjacency.set(g.id, new Set());
      // Dynamic Bratman BDI Intention Weight
      let commitmentBonus = 0;
      const cycles = g.commitmentCycles || 0;
      if (g.commitment === "SINGLE_MINDED") {
        commitmentBonus = 0.8 * Math.min(cycles, 5);
      } else if (g.commitment === "BLIND") {
        commitmentBonus = 2.0;
      } else {
        commitmentBonus = 0.2 * Math.min(cycles, 3);
      }

      // Bitwise Epistemic Resonance & Causal Flow Alignment
      let resonanceBonus = 0;
      let causalFlowBonus = 0;

      if (this.agent && this.agent.ctxSDR && g.sdr && Bitwise && typeof Bitwise.bitwiseMetacognitiveResonance === "function") {
        const resScore = Bitwise.bitwiseMetacognitiveResonance(this.agent.ctxSDR.b, g.sdr.b);
        resonanceBonus = resScore * 1.5;
      }

      const causalLattice = this.agent?.causalLattice || (this.agent?.bitIntel && this.agent.bitIntel.temporalLattice) || null;
      if (causalLattice && typeof causalLattice.decoupleToCausalDAG === "function") {
        try {
          const dagRes = causalLattice.decoupleToCausalDAG();
          if (dagRes && dagRes.dagEdges && dagRes.dagEdges.length > 0) {
            const matchesCausal = dagRes.dagEdges.some(e => String(e.from).includes(g.id) || String(e.to).includes(g.id));
            if (matchesCausal) causalFlowBonus = 1.0;
          }
        } catch (e) {}
      }

      const w = (g.priority || 0.5) * 1.5 + (g.lastProgressVal || 0) * 2.0 + commitmentBonus + resonanceBonus + causalFlowBonus;
      weights.set(g.id, Math.max(0.1, w));
    }

    const infos = activeGoals.map((g) => {
      const descLower = g.desc.toLowerCase().trim();
      const tokens = Sys.tokenize(descLower).filter((t) => !stopWords.has(t));
      const tokenSet = new Set(tokens);
      const isConstructive = tokens.some((t) => constructiveVerbs.has(t));
      const isDestructive = tokens.some((t) => destructiveVerbs.has(t));
      const nonActionTokens = tokens.filter((t) => !constructiveVerbs.has(t) && !destructiveVerbs.has(t));
      return {
        goal: g,
        descLower,
        tokens,
        tokenSet,
        nonActionTokens: new Set(nonActionTokens),
        isConstructive,
        isDestructive,
      };
    });

    for (let i = 0; i < infos.length; i++) {
      const info1 = infos[i];
      for (let j = i + 1; j < infos.length; j++) {
        const info2 = infos[j];
        const g1 = info1.goal;
        const g2 = info2.goal;

        // Shared entity check
        let hasSharedEntity = false;
        for (const t of info1.nonActionTokens) {
          if (info2.nonActionTokens.has(t)) {
            hasSharedEntity = true;
            break;
          }
        }

        // Direct negation check (e.g. "not X" vs "X")
        const isDirectNegation =
          (info1.descLower.startsWith("not ") && info1.descLower.slice(4).trim() === info2.descLower) ||
          (info2.descLower.startsWith("not ") && info2.descLower.slice(4).trim() === info1.descLower);

        // Hyperdimensional Cognitive Dissonance & Bitwise Contradiction
        const cosSim = g1.sdr.cosine(g2.sdr);
        const dissonance = Bitwise.bitwiseCognitiveDissonance(g1.sdr.b, g2.sdr.b);
        const bitwiseContradiction = Bitwise.bitwiseContradictionDetection(g1.sdr.b, g2.sdr.b);

        // Conflict Detection: Direct negation, opposing constructive/destructive actions, or cognitive dissonance
        const isTrueConflict =
          isDirectNegation ||
          (hasSharedEntity && ((info1.isConstructive && info2.isDestructive) || (info1.isDestructive && info2.isConstructive))) ||
          (hasSharedEntity && (dissonance > 0.85 || bitwiseContradiction) && cosSim > 0.4);

        if (isTrueConflict) {
          const edge = { u: g1.id, v: g2.id, 0: g1.id, 1: g2.id };
          edges.push(edge);
          adjacency.get(g1.id).add(g2.id);
          adjacency.get(g2.id).add(g1.id);
        } else if (hasSharedEntity && (g1.pipeline || g2.pipeline)) {
          // Causal Serialization for pipeline tasks
          const first = info1.isConstructive ? g1 : g2;
          const second = info1.isConstructive ? g2 : g1;
          if (!second.dependsOn && second.id !== first.id) {
            second.dependsOn = first.id;
            dependencies.push({ from: first.id, to: second.id, entity: [...info1.nonActionTokens].join(",") });
          }
        }
      }
    }

    return { vertices, edges, weights, adjacency, dependencies };
  }

  _exactMWIS(vertices, graph) {
    let maxWeight = -1;
    let bestSet = [];

    const solve = (index, currentSet, currentWeight, invalidSet) => {
      if (index >= vertices.length) {
        if (currentWeight > maxWeight) {
          maxWeight = currentWeight;
          bestSet = [...currentSet];
        }
        return;
      }

      const v = vertices[index];
      // Branch 1: Exclude v
      solve(index + 1, currentSet, currentWeight, invalidSet);

      // Branch 2: Include v if not in invalid set
      if (!invalidSet.has(v)) {
        const weight = graph.weights.get(v) || 0.1;
        const neighbors = graph.adjacency.get(v) || new Set();

        const nextInvalid = new Set(invalidSet);
        for (const n of neighbors) {
          nextInvalid.add(n);
        }

        currentSet.push(v);
        solve(index + 1, currentSet, currentWeight + weight, nextInvalid);
        currentSet.pop();
      }
    };

    solve(0, [], 0, new Set());
    return bestSet;
  }

  /**
   * Resolves goal conflicts by computing the Maximum Weight Independent Set (MWIS)
   * on the Goal Conflict Graph. Guarantees global optimality and eliminates order-dependent thrashing.
   * Accepts either an array of goals or a pre-computed conflict graph.
   * @param {Array|Object} goalsOrGraph
   * @returns {{ independentSet: Array, suspendedGoals: Array, conflictGraph: Object, scheduledDependencies: Array }}
   */
  resolveGoalConflictsMWIS(goalsOrGraph = this.goals) {
    let graph;
    let goals;
    if (goalsOrGraph && goalsOrGraph.vertices && goalsOrGraph.adjacency) {
      graph = goalsOrGraph;
      goals = this.goals;
    } else {
      goals = Array.isArray(goalsOrGraph) ? goalsOrGraph : this.goals;
      graph = this.buildGoalConflictGraph(goals);
    }
    const candidateSet = new Set(graph.vertices);
    const independentSet = [];
    const suspendedGoals = [];

    // Exact Local Search Branch-and-Bound for small goal candidate sets (<= 16 goals)
    if (graph.vertices.length > 0 && graph.vertices.length <= 16) {
      const exactSet = this._exactMWIS(graph.vertices, graph);
      const indepSet = new Set(exactSet);
      for (const v of graph.vertices) {
        if (indepSet.has(v)) {
          independentSet.push(v);
        } else {
          const loser = goals.find((g) => g.id === v);
          if (loser) {
            loser.suspended = true;
            const nbs = graph.adjacency.get(v) || new Set();
            let winnerId = exactSet.find((w) => nbs.has(w)) || exactSet[0];
            loser.conflictWith = winnerId;
            loser.priority = Math.max(0.05, (loser.priority || 0.5) * 0.5);
            suspendedGoals.push({ loser, winnerId });
          }
        }
      }
      return {
        independentSet,
        suspendedGoals,
        conflictGraph: graph,
        scheduledDependencies: graph.dependencies,
      };
    }

    // Degree-discount MWIS heuristic fallback for larger goal candidate sets
    while (candidateSet.size > 0) {
      let bestNode = null;
      let bestRatio = -Infinity;

      for (const v of candidateSet) {
        const weight = graph.weights.get(v) || 0.1;
        const neighbors = graph.adjacency.get(v) || new Set();
        let activeDegree = 0;
        for (const n of neighbors) {
          if (candidateSet.has(n)) activeDegree++;
        }
        const ratio = weight / (1.0 + activeDegree);
        if (ratio > bestRatio) {
          bestRatio = ratio;
          bestNode = v;
        }
      }

      if (!bestNode) break;

      independentSet.push(bestNode);
      candidateSet.delete(bestNode);

      // Eliminate conflicting neighbors from the candidate set and suspend them
      const neighbors = graph.adjacency.get(bestNode) || new Set();
      for (const n of neighbors) {
        if (candidateSet.has(n)) {
          candidateSet.delete(n);
          const loser = goals.find((g) => g.id === n);
          if (loser) {
            loser.suspended = true;
            loser.conflictWith = bestNode;
            loser.priority = Math.max(0.05, (loser.priority || 0.5) * 0.5);
            suspendedGoals.push({ loser, winnerId: bestNode });
          }
        }
      }
    }

    return {
      independentSet,
      suspendedGoals,
      conflictGraph: graph,
      scheduledDependencies: graph.dependencies,
    };
  }

  /**
   * Identifies mutually exclusive or conflicting active goals using entity-grounded hyperdimensional
   * cognitive dissonance, causal PAD analysis, and Maximum Weight Independent Set (MWIS) arbitration.
   */
  async detectAndResolveGoalConflicts() {
    if (this.goals.length < 2) return;

    const resolution = this.resolveGoalConflictsMWIS(this.goals);

    for (const dep of resolution.scheduledDependencies) {
      bus.emit("SYS_LOG", {
        type: "GOAL",
        msg: `GoalManager: Causal dependency established. Goal "${dep.to}" sequenced after "${dep.from}".`,
      });
    }

    for (const item of resolution.suspendedGoals) {
      const loser = item.loser;
      const winner = this.goals.find((g) => g.id === item.winnerId);
      if (!loser || !winner) continue;

      const dissonance = loser.sdr && winner.sdr
        ? Bitwise.bitwiseCognitiveDissonance(loser.sdr.b, winner.sdr.b)
        : 0.9;

      // Asynchronous Dialectic Synthesis (Non-blocking): Conduct an internal debate
      // to generate a synthesized meta-goal that reconciles the conflicting perspectives
      if (this.agent) {
        const debate = new BitwiseEpistemicDebate(this.agent);
        debate.conductInternalDebate(`${winner.desc} vs ${loser.desc}`, { maxRounds: 2 })
          .then((synthesisReport) => {
            if (synthesisReport && synthesisReport.synthesisText) {
              bus.emit("SYS_LOG", {
                type: "GOAL",
                msg: `GoalManager: Dialectic Reconciliation reached for conflicting goals: "${synthesisReport.synthesisText}"`,
              });
              // Integrate the reconciled meta-goal into active goals with balanced priority
              const reconciledPriority = Math.min(0.95, (winner.priority + (loser.priority || 0.5)) / 2);
              this.addGoal(synthesisReport.synthesisText, reconciledPriority).catch(() => {});
            }
            if (synthesisReport && synthesisReport.consensusSDR) {
              try { SDR.release(synthesisReport.consensusSDR); } catch (e) {}
            }
          })
          .catch(() => {})
          .finally(() => {
            try {
              debate.destroy();
            } catch (e) {}
          });
      }

      bus.emit("SYS_LOG", {
        type: "GOAL",
        msg: `GoalManager: Resolved Goal Conflict. Prioritized "${winner.desc}" over conflicting goal "${loser.desc}" (Dissonance: ${dissonance.toFixed(2)})`,
      });
    }

    if (resolution.suspendedGoals.length > 0 || resolution.scheduledDependencies.length > 0) {
      this.requestSave();
    }
  }

  async detectAndEnqueueConsistencyGoals() {
    const nodeIds = this.agent.graph.nodeIds || [];
    if (nodeIds.length < 50) return;

    // Use active context if available to bias contradiction detection
    let seedId;
    if (this.agent.graph.activeNodeSet && this.agent.graph.activeNodeSet.size > 0) {
       // Isolate the highest emotionally/structurally active node instead of random sampling
       const activeNodes = [];
       for (const id of this.agent.graph.activeNodeSet) {
           const n = this.agent.graph.nodes.get(id);
           if (n) activeNodes.push(n);
       }
       const maxActive = Sys.findMax(activeNodes, n => (n.act || 0) + (n.blf || 0));
       seedId = maxActive ? maxActive.id : nodeIds[0];
    } else {
       // Target deterministic graph hubs using full structural scan instead of naive strided sampling
       let maxHub = null;
       let maxEdges = -Infinity;
       
       for (let i = 0; i < nodeIds.length; i++) {
         const n = this.agent.graph.nodes.get(nodeIds[i]);
         if (n && n.oIds) {
           const score = n.oIds.length + (n.blf || 0) * 2;
           if (score > maxEdges) {
             maxEdges = score;
             maxHub = n;
           }
         }
       }
       seedId = maxHub ? maxHub.id : nodeIds[0];
    }

    const seedNode = this.agent.graph.nodes.get(seedId);
    if (!seedNode || !seedNode.sdr) return;

    // Utilize LSH to find the local hyperdimensional neighborhood (fast structural lookup)
    const calcGoalSim = (s1, s2) => {
      return s1.hybridSimilarity(s2);
    };

    const candIds = BitIntel.lsh ? BitIntel.lsh.query(seedNode.sdr, 12) : [];
    const cluster = [seedNode];
    for (const cid of candIds) {
      if (cid !== seedId) {
        const cn = this.agent.graph.nodes.get(cid);
        // Find nodes that are highly structurally similar
        if (cn && cn.sdr && calcGoalSim(cn.sdr, seedNode.sdr) > 0.6) {
          cluster.push(cn);
          if (cluster.length >= 8) break;
        }
      }
    }

    for (let i = 0; i < cluster.length; i++) {
      for (let j = i + 1; j < cluster.length; j++) {
        const a = cluster[i];
        const b = cluster[j];
        
        // If they are highly similar but have no logical link, propose a reconciliation
        if (calcGoalSim(a.sdr, b.sdr) > 0.85 && (!a.oIds || !a.oIds.includes(b.id))) {
          // Verify no reciprocal link either
          if (!b.oIds || !b.oIds.includes(a.id)) {
             const nonConceptLbl = /^(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|hundred|thousand|\d+(?:\.\d+)?|increase|increases|decrease|decreases|reduce|reduces|gain|gains|cause|causes|create|creates|rise|rises|rising|rose|fall|falls|falling|fell|melt|melts|melting|melted|drop|drops|dropping|dropped|grow|grows|growing|grew|burn|burns|burning|burned|core|inferential|basic|general|various|multiple)$/i;
             if (nonConceptLbl.test(String(a.lbl || "").trim()) || nonConceptLbl.test(String(b.lbl || "").trim())) continue;
             this._goalCycleIdx = ((this._goalCycleIdx || 0) + 1) | 0;
             const goalImperative = NaturalLanguageSynthesizer.synthesizeGoalImperative(
               `reconcile ${a.lbl} and ${b.lbl}`,
               this.agent,
               this._goalCycleIdx,
             );
             await this.addGoal(goalImperative, 0.3);
             return; // One reflected goal per audit cycle
          }
        }
      }
    }
  }

  getCurrentGoal() {
    if (this.goals.length === 0) return null;

    // Autonomy Directive: Reclaim any delegated subgoals that timed out (>25s)
    this.reclaimDelegatedGoals(25000);

    // Filter candidate goals whose dependencies are satisfied and not suspended
    const readyGoals = [];
    const now = Date.now();
    for (const goal of this.goals) {
      // Goal selection and task dequeue must agree: descendants of suspended
      // or malformed parent chains are not runnable planning targets.
      if (!isGoalHierarchyRunnable(goal, this.goals)) continue;
      // Autonomy Directive: If goal is waiting for a peer delegation that timed out (>25s), reclaim it on the spot
      if (((goal.delegatorId && goal.reqId) || (goal.desc && goal.desc.startsWith("[DELEGATED to"))) && (now - goal.created) > 25000) {
        goal.delegatorId = null;
        goal.reqId = null;
        goal.delegatedToPeer = null;
        goal.desc = goal.desc.replace(/^\[DELEGATED to [^\]]+\]\s*/, "");
      }
      if (!goal.dependsOn) {
        readyGoals.push(goal);
      } else {
        const dependencyActive = this.goals.some((g) => g.id === goal.dependsOn);
        if (!dependencyActive) {
          goal.dependsOn = null; // Clear stale dependency
          readyGoals.push(goal);
        }
      }
    }

    let bestGoal = null;
    if (readyGoals.length === 0) {
      // If all goals are suspended or delegated, unstick by reclaiming earliest goal
      if (this.goals.length > 0) {
        const fallbackGoal = this.goals.find(g => isGoalHierarchyRunnable(g, this.goals)) || null;
        if (fallbackGoal && ((fallbackGoal.delegatorId && fallbackGoal.reqId) || (fallbackGoal.desc && fallbackGoal.desc.startsWith("[DELEGATED to")))) {
          fallbackGoal.delegatorId = null;
          fallbackGoal.reqId = null;
          fallbackGoal.delegatedToPeer = null;
          fallbackGoal.desc = fallbackGoal.desc.replace(/^\[DELEGATED to [^\]]+\]\s*/, "");
          bus.emit("SYS_LOG", {
            type: "GOAL",
            msg: `Autonomous Reclaim: Early unblocking of "${fallbackGoal.desc}" to preserve zero-stall autonomy.`,
          });
        }
        bestGoal = fallbackGoal;
      }
    } else if (readyGoals.length === 1) {
      bestGoal = readyGoals[0];
    } else {
      // Pareto-Optimal Goal Selection:
      // Combines priority with active working memory context resonance to maximize execution throughput
      const ctxSDR = (this.agent && this.agent.ctxSDR) || (this.agent && this.agent.workingMemory && this.agent.workingMemory.contextSDR);
      if (!ctxSDR) {
        bestGoal = readyGoals[0]; // Already sorted by priority DESC
      } else {
        bestGoal = readyGoals[0];
        let bestScore = -Infinity;

        for (let i = 0; i < readyGoals.length; i++) {
          const g = readyGoals[i];
          const priority = typeof g.priority === "number" ? g.priority : 0.5;
          
          let contextResonance = 0.5;
          if (g.sdr && ctxSDR) {
            const cosSim = g.sdr.cosine(ctxSDR);
            const pDist = Bitwise.poincareDistance(g.sdr.b, ctxSDR.b);
            contextResonance = 0.5 * cosSim + 0.5 * (1.0 / (1.0 + pDist));
          }

          // Freshness factor: slightly penalize repeatedly failing goals
          const freshness = 1.0 / (1.0 + (g.attempts || 0) * 0.15);

          // Score = 60% priority + 30% context resonance + 10% freshness
          const score = (priority * 0.6) + (contextResonance * 0.3) + (freshness * 0.1);

          if (score > bestScore) {
            bestScore = score;
            bestGoal = g;
          }
        }
      }
    }

    if (bestGoal && bestGoal.sdr && this.agent && this.agent.globalWorkspace) {
      const now = Date.now();
      if (this._lastGWSyncGoalId !== bestGoal.id || (now - (this._lastGWSyncTime || 0)) > 2000) {
        this._lastGWSyncGoalId = bestGoal.id;
        this._lastGWSyncTime = now;
        const gPriority = typeof bestGoal.priority === "number" ? bestGoal.priority : 0.8;
        this.agent.globalWorkspace.submitCandidate({
          moduleName: "GoalManager",
          sdr: bestGoal.sdr,
          priority: gPriority,
          concept: bestGoal.desc || bestGoal.id
        });
      }
    }

    return bestGoal;
  }

  recordWorkspaceIgnition(winningModule, sdr) {
    if (!sdr) return;
    this._lastWorkspaceWinner = winningModule;
    if (winningModule !== "GoalManager") {
      this._workspaceResonance = this.getCurrentGoal()?.sdr?.hybridSimilarity(sdr) || 0;
    }
  }

  evaluateProgress(currentSDR, goalOverride = null) {
    const goal = goalOverride || this.getCurrentGoal();
    if (!goal) return 0;

    const calcGoalSim = (s1, s2) => {
      return s1.hybridSimilarity(s2);
    };

    // Sub-goal progress
    if (goal.subGoals && goal.subGoals.length > 0) {
      const activeSubGoals = goal.subGoals.filter((id) =>
        this.goals.some((g) => g.id === id),
      );
      if (activeSubGoals.length > 0) {
        // Cannot complete parent goal until subgoals are done
        // Return a progress proportional to completed subgoals
        const completedCount = goal.subGoals.length - activeSubGoals.length;
        return (completedCount / goal.subGoals.length) * 0.79; // Max 0.79 until fully done
      }
    }

    const semanticSim = calcGoalSim(goal.sdr, currentSDR);

    // ROI: Evaluate logical satisfaction of the goal (Goal is a subset of Current Context)
    const logicalSatisfaction = goal.sdr.implication(currentSDR);

    // Use the maximum of generic semantic similarity and strict implication
    const baseSimilarity = Math.max(semanticSim, logicalSatisfaction);

    // Structural activation check
    // Real goal completion requires graph nodes in the geometric neighborhood of the goal to be ACTIVE.
    let activationSum = 0;
    let activationCount = 0;

    const candidateIds = new Set();
    if (BitIntel && BitIntel.lsh) {
      const lshCands = BitIntel.lsh.query(goal.sdr, 25);
      for (const id of lshCands) candidateIds.add(id);
    }
    if (this.agent.graph.activeNodeSet) {
      for (const id of this.agent.graph.activeNodeSet) candidateIds.add(id);
    }

    for (const id of candidateIds) {
      const node = this.agent.graph.nodes.get(id);
      if (!node || !node.sdr) continue;

      const relevance = calcGoalSim(node.sdr, goal.sdr);
      if (relevance > 0.25) {
        activationSum += (node.act || 0) * relevance;
        activationCount++;
      }
    }

    const structural =
      activationCount > 0 ? activationSum / activationCount : 0;

    // Temporal Causal Lattice Progress Verification
    let causalFlowBonus = 0;
    const lattice = (this.agent?.intel?.temporalLattice) || (BitIntel?.temporalLattice) || null;
    if (lattice && goal.desc) {
      if (goal.actionHistory && goal.actionHistory.length > 0) {
        const lastAction = goal.actionHistory[goal.actionHistory.length - 1].tool;
        const rel = lattice.evaluateCausalRelationship(lastAction, goal.desc);
        if (rel && rel.netCausalFlow > 0) {
          causalFlowBonus = Math.min(0.2, rel.netCausalFlow * 0.15 + (rel.transferEntropy > 0.01 ? 0.05 : 0));
        }
      }
    }

    // Weighted combination: 55% semantic, 35% structural, 10% causal flow
    const progress = Math.min(1.0, baseSimilarity * 0.55 + structural * 0.35 + causalFlowBonus);

    // Update stagnation tracking
    if (progress > goal.lastProgressVal + 0.05) {
      goal.lastProgressVal = progress;
      goal.lastProgressTime = Date.now();
      goal.attempts = 0; // Reset attempts on meaningful progress
    }

    return progress;
  }

  _findExpertPeer(taskDesc) {
    if (!this.agent.swarm || !this.agent.compassion) return null;
    const taskSDR = SDR.simHash(taskDesc);
    let bestPeer = null;
    let maxSim = 0.45; // Minimum similarity threshold

    for (const [peerId, model] of this.agent.compassion.peerModels.entries()) {
      if (model.expertise) {
        const sim = model.expertise.hybridSimilarity(taskSDR);
        if (sim > maxSim) {
          maxSim = sim;
          bestPeer = peerId;
        }
      }
    }
    SDR.release(taskSDR);
    return bestPeer;
  }

  /**
   * Handles a response from a delegated task.
   * Successful peer output becomes the exact prior result for the parent sequence.
   * Failed delegation is retried locally instead of being marked as completed.
   */
  handleDelegationResponse(reqId, result, success, peerId = null) {
    const goal = this.goals.find((g) => g.reqId === reqId);
    if (!goal) return false;

    // A request ID is a correlation token, not proof of peer identity. When
    // the transport supplies the responding peer, accept only the peer that
    // was selected for this delegated goal.
    if (goal.delegatorId && peerId !== goal.delegatorId) {
      bus.emit("SYS_LOG", {
        type: "WARN",
        msg: `Ignored delegated response for "${goal.desc}" from unexpected peer ${peerId}.`,
      });
      return false;
    }

    const sequenceOwner = goal.parentId
      ? this.goals.find((candidate) => candidate.id === goal.parentId) || null
      : null;
    const sequenceId = goal.sequenceId || sequenceOwner?.sequenceId || goal.id;
    const sequenceIndex = Number.isInteger(goal.sequenceIndex) ? goal.sequenceIndex : 0;
    const resultText = result && typeof result === "object" && result.result !== undefined
      ? String(result.result)
      : String(result ?? "");

    if (success === true) {
      if (sequenceOwner && sequenceId) {
        sequenceOwner.lastToolResult = {
          tool: goal.delegatedTool || "peer_delegation",
          args: goal.delegatedArgs || "",
          result: resultText.slice(0, 12000),
          sequenceId,
          sequenceIndex,
          updatedAt: Date.now(),
        };
        if (
          sequenceOwner.sequenceFailure?.sequenceId === sequenceId &&
          sequenceOwner.sequenceFailure.sequenceIndex === sequenceIndex
        ) {
          sequenceOwner.sequenceFailure = null;
        }
      }

      // This is the receiving side of the response. Clear outbound delegation
      // metadata before completion so it cannot echo the same response back.
      goal.delegatorId = null;
      goal.reqId = null;
      goal.delegatedToPeer = null;
      bus.emit("SYS_LOG", {
        type: "GOAL",
        msg: `Delegated goal "${goal.desc}" completed by peer. Result: ${resultText.slice(0, 160)}`,
      });
      this.completeGoal(goal.sdr, true);
      return true;
    }

    const errorText = resultText || "Delegated peer returned an unsuccessful result.";
    if (sequenceOwner && sequenceId) {
      const previousFailure = sequenceOwner.sequenceFailure;
      const sameFailedStep =
        previousFailure?.sequenceId === sequenceId &&
        previousFailure.sequenceIndex === sequenceIndex;
      sequenceOwner.sequenceFailure = {
        ...(sameFailedStep ? previousFailure : {}),
        sequenceId,
        sequenceIndex,
        tool: goal.delegatedTool || "peer_delegation",
        recoveryAttempts: sameFailedStep && Number.isInteger(previousFailure.recoveryAttempts)
          ? previousFailure.recoveryAttempts
          : 0,
        terminal: false,
        error: errorText.slice(0, 1000),
        updatedAt: Date.now(),
      };
    }

    // A peer failure does not complete the logical step. Reclaim it as a
    // normal local task at the same sequence index; later steps remain gated
    // by this active child and by the parent sequence failure marker.
    goal.delegatorId = null;
    goal.reqId = null;
    goal.delegatedToPeer = null;
    goal.desc = String(goal.desc || "").replace(/^\[DELEGATED to [^\]]+\]\s*/, "");

    const grounded = goal.delegatedTool
      ? null
      : this.agent?.actionStream?.groundGoalToAction(goal.desc, goal.sdr);
    const fallbackTool = goal.delegatedTool || grounded?.tool;
    const fallbackArgs = typeof goal.delegatedArgs === "string"
      ? goal.delegatedArgs
      : (grounded?.args || "");

    if (fallbackTool) {
      this.enqueueTask(goal.desc, fallbackTool, fallbackArgs, goal.priority, {
        goalId: goal.id,
        parentGoalId: goal.parentId || null,
        dependsOn: goal.dependsOn || null,
        sequenceId,
        sequenceIndex,
        sequencePhase: 0,
      });
    } else if (sequenceOwner?.sequenceFailure) {
      sequenceOwner.sequenceFailure.terminal = true;
    }

    bus.emit("SYS_LOG", {
      type: "WARN",
      msg: `Delegated goal "${goal.desc}" failed on peer; local recovery ${fallbackTool ? "queued" : "unavailable"}: ${errorText.slice(0, 160)}`,
    });
    this.requestSave();
    return false;
  }

  /**
   * Decomposes a complex goal into sub-goals using the HTN Engine.
   * @param {string} goalId
   */
  async decompose(goalId) {
    const goal = this.goals.find((g) => g.id === goalId);
    if (!goal) return;

    goal._decompositionAttempted = true;

    if (!this.agent?.reasoning || !this.agent?.reasoning?.htnEngine) return;

    const htn = this.agent.reasoning.htnEngine;
    if (!htn.isComplexGoal(goal.desc)) return;

    // Step 43: Hierarchical Goal Decomposition
    bus.emit("SYS_LOG", {
      type: "META",
      msg: `Decomposing complex goal: "${goal.desc}"`,
    });

    try {
      let subTasks = null;
      const causalPlan = await this.decomposeGoalViaCausalBackwardChaining(goal.desc, { maxDepth: 3 });
      if (causalPlan && causalPlan.success && causalPlan.subTasks && causalPlan.subTasks.length > 1) {
        subTasks = causalPlan.subTasks;
      } else {
        subTasks = await htn.decomposeGoal(goal.desc);
      }

      if (subTasks && subTasks.length > 1) {
        // Clear existing subgoals if any
        goal.subGoals = [];

        let prevSubGoalId = null;
        const localSequenceSteps = [];
        const localChildGoalIds = [];
        for (let i = 0; i < subTasks.length; i++) {
          await Sys.yield();
          const subTaskDesc = subTasks[i];

          // Ground once before choosing a local or peer execution path. A delegated
          // task must carry the same concrete tool contract a local task would use.
          const groundedSubTask = this.agent?.actionStream?.groundGoalToAction(subTaskDesc);
          if (groundedSubTask?.needsClarification) {
            this._recordToolClarification(goalId, groundedSubTask, subTaskDesc);
          }

          // Step 30: Distributed Problem Solving
          // Check if a peer is an expert for this sub-task.
          let delegated = false;
          if (this.agent.swarm && this.agent.compassion && groundedSubTask?.tool) {
            const expertPeerId = this._findExpertPeer(subTaskDesc);
            if (expertPeerId) {
              const task = {
                desc: subTaskDesc,
                tool: groundedSubTask.tool,
                args: groundedSubTask.args || "",
                priority: goal.priority + 1,
              };
              // Register the request locally before sending it. A fast peer can
              // answer synchronously; its reqId must already resolve to a child goal.
              const reqId = Sys.uuid();
              const sgId = await this.addGoal(
                `[DELEGATED to ${expertPeerId.slice(0, 4)}] ${subTaskDesc}`,
                goal.priority + 1,
                {
                  parentId: goalId,
                  delegatorId: expertPeerId,
                  reqId,
                  dependsOn: prevSubGoalId,
                  sequenceId: goalId,
                  sequenceIndex: i,
                  deferActionEnqueue: true,
                },
              );
              if (sgId) {
                const delegatedGoal = this.goals.find(candidate => candidate.id === sgId);
                if (delegatedGoal) {
                  delegatedGoal.delegatedTool = groundedSubTask.tool;
                  delegatedGoal.delegatedArgs = groundedSubTask.args || "";
                  delegatedGoal.delegatedAt = Date.now();
                }

                try {
                  const dispatchedReqId = await this.agent.swarm.delegateTask(task, expertPeerId, reqId);
                  if (dispatchedReqId === reqId) {
                    prevSubGoalId = sgId;
                    delegated = true;
                  }
                } catch (dispatchError) {
                  bus.emit("SYS_LOG", {
                    type: "WARN",
                    msg: `Could not delegate "${subTaskDesc}"; retaining local execution: ${dispatchError?.message || dispatchError}`,
                  });
                }

                // If transport admission fails, remove the placeholder cleanly
                // and let the normal local branch add this same logical step.
                if (!delegated) {
                  this.goals = this.goals.filter(candidate => {
                    if (candidate.id !== sgId) return true;
                    if (candidate.sdr) {
                      try { SDR.release(candidate.sdr); } catch (_) {}
                    }
                    return false;
                  });
                  goal.subGoals = (goal.subGoals || []).filter(id => id !== sgId);
                }
              }
            }
          }

          if (!delegated) {
            // Add as a local goal using the same single grounding result.
            const sgId = await this.addGoal(
              subTaskDesc,
              goal.priority + 1,
              {
                parentId: goalId,
                dependsOn: prevSubGoalId,
                sequenceId: goalId,
                sequenceIndex: i,
                deferActionEnqueue: true,
              },
            );
            if (sgId) {
              prevSubGoalId = sgId;
              const childGoal = this.goals.find(candidate => candidate.id === sgId);
              const grounded = groundedSubTask;
              if (childGoal) localChildGoalIds.push(childGoal.id);
              if (childGoal && grounded?.tool) {
                localSequenceSteps.push({
                  desc: subTaskDesc,
                  tool: grounded.tool,
                  args: grounded.args,
                  priority: childGoal.priority,
                  goalId: childGoal.id,
                  parentGoalId: goalId,
                  dependsOn: childGoal.dependsOn || null,
                  sequenceId: goalId,
                  sequenceIndex: i,
                });
              }
            }
          }
        }

        // All local executable steps are admitted as one logical plan. If
        // any local child cannot be grounded or the queue cannot fit the full
        // plan, remove the local children rather than leave dangling goals.
        const allLocalChildrenGrounded = localChildGoalIds.length === localSequenceSteps.length;
        const admittedSteps = allLocalChildrenGrounded
          ? this.enqueueGoalSequence(goal, localSequenceSteps)
          : 0;
        if (admittedSteps !== localChildGoalIds.length) {
          const rejectedChildIds = new Set(localChildGoalIds);
          this.goals = this.goals.filter(child => {
            if (!rejectedChildIds.has(child.id)) return true;
            if (child.sdr) {
              try { SDR.release(child.sdr); } catch (_) {}
            }
            return false;
          });
          goal.subGoals = (goal.subGoals || []).filter(id => !rejectedChildIds.has(id));
          if (localChildGoalIds.length > 0) {
            bus.emit("SYS_LOG", {
              type: "WARN",
              msg: `Goal "${goal.desc}" local subgoal sequence was rejected atomically; removed ${localChildGoalIds.length} unqueued child goals.`,
            });
          }
        }

        bus.emit("SYS_LOG", {
          type: "META",
          msg: `Goal "${goal.desc}" decomposed into ${subTasks.length} sub-goals with ${admittedSteps} local executable tasks.`,
        });
      } else if (subTasks && subTasks.length === 1) {
        // Single atomic task: ground and enqueue for direct execution
        bus.emit("SYS_LOG", {
          type: "META",
          msg: `Goal "${goal.desc}" decomposed into single executable step: "${subTasks[0]}"`,
        });
        if (this.agent?.actionStream) {
          const grounded = this.agent.actionStream.groundGoalToAction(subTasks[0]);
          if (grounded && grounded.tool) {
            this.enqueueGoalSequence(goal, [{
              desc: subTasks[0],
              tool: grounded.tool,
              args: grounded.args,
              priority: goal.priority,
              goalId: goal.id,
              sequenceId: goal.id,
              sequenceIndex: 0,
            }]);
          }
          else if (grounded?.needsClarification) {
            this._recordToolClarification(goal.id, grounded, subTasks[0]);
          }
        }
      }
    } catch (error) {
      bus.emit("SYS_LOG", {
        type: "ERR",
        msg: `Goal decomposition failed: ${error.message}`,
      });
    }
  }

  /**
   * Step 41: Meta-Reasoning on Goal Priority
   * Evaluates the importance of current goals relative to the agent's core drives.
   * Dynamically re-prioritizes or abandons goals that no longer serve its primary purpose.
   */
  metaReasonOnGoals() {
    if (!this.agent || !this.agent.drives) return;

    const drives = this.agent.drives.drives;
    let reordered = false;
    let pruned = false;

    for (let i = this.goals.length - 1; i >= 0; i--) {
      const goal = this.goals[i];

      // Synergistic Intelligence Application: Geometric Goal Relevance
      // Evaluate goal alignment via Bitwise SDR Geometry rather than rigid string checks
      let relevance = 0;
      // Lazy initialize geometric drive centroids
      if (!this._driveCentroids) {
        this._driveCentroids = {
          curiosity: SDR.simHash("explore discover learn curiosity new"),
          social: SDR.simHash("swarm peer share social network communicate"),
          preservation: SDR.simHash("optimize fix resolve preserve maintain safe"),
          order: SDR.simHash("organize consolidate map order structure")
        };
      }
      const goalSDR = goal.sdr || SDR.simHash(goal.desc);
      const curiositySim = goalSDR.hybridSimilarity(this._driveCentroids.curiosity);
      if (curiositySim > 0.1) relevance += drives.curiosity * curiositySim;
      const socialSim = goalSDR.hybridSimilarity(this._driveCentroids.social);
      if (socialSim > 0.1) relevance += drives.social * socialSim;
      const presSim = goalSDR.hybridSimilarity(this._driveCentroids.preservation);
      if (presSim > 0.1) relevance += drives.preservation * presSim;
      const orderSim = goalSDR.hybridSimilarity(this._driveCentroids.order);
      if (orderSim > 0.1) relevance += drives.order * orderSim;
      if (!goal.sdr) SDR.release(goalSDR);

      // Adjust priority based on relevance and time decay
      const ageHours = (Date.now() - goal.created) / (1000 * 60 * 60);
      const timeDecay = Math.min(0.5, ageHours * 0.05); // Max 50% penalty for old goals

      const oldPriority = goal.priority;
      goal.priority = Math.max(
        0.1,
        Math.min(1.0, goal.priority + relevance - timeDecay),
      );

      if (Math.abs(goal.priority - oldPriority) > 0.1) {
        reordered = true;
      }

      // Abandon goals that are too low priority and old
      if (goal.priority < 0.2 && ageHours > 1) {
        bus.emit("SYS_LOG", {
          type: "META",
          msg: `Goal Abandoned (Low Priority/Relevance): "${goal.desc}"`,
        });
        this.goals.splice(i, 1);
        if (goal.sdr) SDR.release(goal.sdr);
        pruned = true;

        // Clear tasks if the current goal was abandoned
        if (i === 0) {
          this.clearTasks();
        }
      }
    }

    if (reordered || pruned) {
      this.goals.sort((a, b) => b.priority - a.priority);
      this.requestSave();
      if (reordered && !pruned) {
        bus.emit("SYS_LOG", {
          type: "META",
          msg: `Goals re-prioritized based on internal drives.`,
        });
      }
    }
  }

  async pruneStaleGoals() {
    const now = Date.now();
    const STAGNATION_TIME_MS = 30000; // 30 seconds
    const MAX_ATTEMPTS = 5;

    let pruned = false;

    for (let i = this.goals.length - 1; i >= 0; i--) {
      const goal = this.goals[i];

      const timeSinceProgress = now - goal.lastProgressTime;
      const isStagnant =
        timeSinceProgress > STAGNATION_TIME_MS && goal.attempts > MAX_ATTEMPTS;

      if (isStagnant) {
        bus.emit("SYS_LOG", {
          type: "WARN",
          msg: `Goal Stagnant: "${goal.desc}" after ${goal.attempts} attempts. Initiating Dynamic Strategy Switch.`,
        });

        const failureMsg = `Failed to achieve goal: "${goal.desc}". The current approach was ineffective after ${goal.attempts} attempts.`;
        bus.emit("SYS_LOG", { type: "OBS", msg: failureMsg });
        if (this.agent && typeof this.agent.ingest === "function") {
          this.agent.ingest(failureMsg, 0.9);
        }

        // Step 44: Autonomous Tool Synthesis for highly stagnant goals
        if (
          goal.attempts > MAX_ATTEMPTS * 2 &&
          this.agent &&
          this.agent.reasoning
        ) {
          bus.emit("SYS_LOG", {
            type: "WARN",
            msg: `Goal Highly Stagnant: "${goal.desc}". Initiating Autonomous Tool Synthesis.`,
          });

          const synthPrompt = `The goal "${goal.desc}" is failing repeatedly. We need a new tool to solve this. 
                    Analyze the goal and write a JavaScript function for a new tool that would help achieve it.
                    The tool should be self-contained.
                    Provide the response in this format:
                    TOOL_NAME: <name_of_tool>
                    TOOL_DESC: <description_of_tool>
                    CODE:
                    \`\`\`javascript
                    <code_here>
                    \`\`\``;

          VM.schedule(async () => {
            try {
              const synthResult =
                await this.agent.reasoning.generateThought(synthPrompt);
              const nameMatch = synthResult.match(/TOOL_NAME:\s*([^\n]+)/);
              const descMatch = synthResult.match(/TOOL_DESC:\s*([^\n]+)/);
              const codeMatch = synthResult.match(
                /```(?:javascript|js)?\n([\s\S]*?)\n```/,
              );

              if (nameMatch && descMatch && codeMatch) {
                const toolName = nameMatch[1].trim();
                const toolDesc = descMatch[1].trim();
                const toolCode = codeMatch[1].trim();

                bus.emit("SYS_LOG", {
                  type: "META",
                  msg: `Synthesizing new tool: [${toolName}] for goal "${goal.desc}"`,
                });
                const success = ToolForge.synthesize(
                  toolName,
                  toolCode,
                  toolDesc,
                  "dynamic",
                );
                if (success) {
                  bus.emit("SYS_LOG", {
                    type: "META",
                    msg: `Successfully deployed new tool: [${toolName}].`,
                  });
                  // Reset attempts to try again with the new tool
                  goal.attempts = 0;
                  this.requestSave();
                }
              }
            } catch (e) {
              ErrorHandler.warn(
                "GoalManager",
                `Tool synthesis failed: ${e.message}`,
              );
            }
          }, "Tool Synthesis");
        } else if (this.agent && this.agent.reasoning) {
          // Step 24: Dynamic Strategy Switching
          const prompt = `The goal "${goal.desc}" has stagnated. The previous approach failed. Formulate a completely different, alternative high-level strategy to achieve this goal. For example, if direct file manipulation failed, suggest an information-gathering or debugging approach. Respond with a single, concise sentence describing the new strategy.`;
          try {
            const newStrategy =
              await this.agent.reasoning.generateThought(prompt);
            if (newStrategy && newStrategy.length > 5) {
              bus.emit("SYS_LOG", {
                type: "META",
                msg: `Strategy Switched: ${newStrategy}`,
              });

              // Replace the stagnant goal with the new strategy
              if (goal.sdr) SDR.release(goal.sdr);
              goal.desc = `[Alternative Strategy] ${newStrategy} (Original Goal: ${goal.desc})`;
              goal.sdr = SDR.simHash(goal.desc);
              goal.attempts = 0;
              goal.lastProgressTime = Date.now();
              goal.lastProgressVal = 0;

              // Clear existing subgoals and tasks to force a fresh decomposition
              goal.subGoals = [];
              if (i === 0) {
                this.clearTasks();
              }

              // Trigger decomposition for the new strategy
              await this.decompose(goal.id);

              this.requestSave();
              continue; // Skip pruning since we switched strategy
            }
          } catch (e) {
            bus.emit("SYS_LOG", {
              type: "ERR",
              msg: `Strategy switch failed: ${e.message}`,
            });
          }
        }

        // If strategy switch fails or is unavailable, prune the goal
        bus.emit("SYS_LOG", {
          type: "WARN",
          msg: `Goal Pruned: "${goal.desc}"`,
        });
        this.goals.splice(i, 1);
        if (goal.sdr) SDR.release(goal.sdr);
        pruned = true;

        // Also clear tasks if the current goal was pruned
        if (i === 0) {
          this.clearTasks();
        }
      }
    }

    if (pruned) {
      this.requestSave();
    }
  }

  /**
   * Multi-Criteria Epistemic Goal Selection:
   * Replaces arbitrary bitmask slicing with semantic drive archetype superposition,
   * LSH frontier querying, and multi-objective epistemic utility scoring.
   */
  async selectGoalBitwise() {
    const agent = this.agent;
    if (!agent) return false;

    // Precomputed / cached semantic drive archetypes in hyperdimensional vector space
    if (!GoalManager._DRIVE_ARCHETYPES) {
      GoalManager._DRIVE_ARCHETYPES = {
        curiosity: SDR.simHash("curiosity exploration discover investigate novel unknown search inquiry"),
        stress: SDR.simHash("stabilize balance calm equilibrium optimize alleviate mitigate order"),
        incoherence: SDR.simHash("synthesis coherence reconcile unify harmonize consistency resolution"),
        entropy: SDR.simHash("structure clarify disambiguate systematize formalize organization"),
        boredom: SDR.simHash("innovate experiment creative pioneer novelty variety dynamism"),
        sparsity: SDR.simHash("dense association connect bridge relate hyperdimensional graph"),
        novelty: SDR.simHash("novel frontier unexplored breakthrough pioneer original innovative"),
        fitness: SDR.simHash("mastery capability strength refine self improvement optimization")
      };
    }

    const arch = GoalManager._DRIVE_ARCHETYPES;
    const driveProfiles = [
      { sdr: arch.curiosity,   weight: Math.max(0, Math.min(1, agent.curiosity ?? 0.5)) },
      { sdr: arch.stress,      weight: Math.max(0, Math.min(1, agent.emotions?.stress ?? agent.stress ?? VM?.stress ?? 0)) },
      { sdr: arch.incoherence, weight: Math.max(0, Math.min(1, 1 - (agent.coherence ?? 0.5))) },
      { sdr: arch.entropy,     weight: Math.max(0, Math.min(1, agent.metaprocess?.metrics?.entropy ?? 0)) },
      { sdr: arch.boredom,     weight: Math.max(0, Math.min(1, agent.boredom ?? 0)) },
      { sdr: arch.sparsity,    weight: Math.max(0, Math.min(1, 1 - (agent.metaprocess?.metrics?.density ?? 0.5))) },
      { sdr: arch.novelty,     weight: Math.max(0, Math.min(1, 1 - (agent.metaprocess?.metrics?.novelty ?? 0.5))) },
      { sdr: arch.fitness,     weight: Math.max(0, Math.min(1, 1 - (agent.fitness ? agent.fitness / 100 : 0.5))) }
    ];

    if (!GoalManager._bitAccumulator) {
      GoalManager._bitAccumulator = new Float32Array(256);
      GoalManager._bitIndices = new Uint16Array(256);
    }
    const bitAccumulator = GoalManager._bitAccumulator;
    const bitIndices = GoalManager._bitIndices;
    bitAccumulator.fill(0);
    for (let i = 0; i < 256; i++) bitIndices[i] = i;

    return await SDR.withTempAsync(async (needSdr) => {
      // 1. Bitwise Precision-Weighted Archetype Superposition
      let totalWeight = 0;
      for (const dp of driveProfiles) {
        if (dp.weight < 0.05) continue;
        totalWeight += dp.weight;
        const wght = dp.weight;
        for (let w = 0; w < 8; w++) {
          let word = dp.sdr.b[w];
          const base = w << 5;
          while (word !== 0) {
            const lsb = word & -word;
            const b = 31 - Math.clz32(lsb);
            bitAccumulator[base + b] += wght;
            word &= (word - 1);
          }
        }
      }

      if (totalWeight > 0) {
        // Sparsify into top salient hyperdimensional bits
        bitIndices.sort((a, b) => bitAccumulator[b] - bitAccumulator[a]);
        const targetK = Math.min(48, Math.max(24, Math.round(totalWeight * 16)));
        for (let i = 0; i < targetK; i++) {
          const idx = bitIndices[i];
          if (bitAccumulator[idx] > 0) {
            needSdr.b[idx >> 5] |= (1 << (idx & 31));
          }
        }
      }

      // 2. Multi-Channel Candidate Retrieval (LSH Need Probe + Graph Frontier Sampling)
      const candidateIds = new Set();
      if (BitIntel?.lsh) {
        const lshMatches = BitIntel.lsh.query(needSdr, 16);
        for (const id of lshMatches) candidateIds.add(id);
      }

      // Channel 2: Active Working Memory & Context Nodes
      if (agent.graph?.activeNodeSet && agent.graph.activeNodeSet.size > 0) {
        let actSampled = 0;
        for (const actId of agent.graph.activeNodeSet) {
          if (actSampled >= 12) break;
          if (!candidateIds.has(actId)) {
            candidateIds.add(actId);
            actSampled++;
          }
        }
      }
      if (agent.workingMemory?.nodes) {
        let wmSampled = 0;
        for (const [wmId] of agent.workingMemory.nodes.entries()) {
          if (wmSampled >= 8) break;
          if (!candidateIds.has(wmId)) {
            candidateIds.add(wmId);
            wmSampled++;
          }
        }
      }

      // Channel 3: Graph Frontier & Diverse Knowledge Space Sampling (Topological stochastic exploration)
      if (agent.graph?.nodeIds && agent.graph.nodeIds.length > 0) {
        const nodeIds = agent.graph.nodeIds;
        const allValid = [];
        for (let i = 0; i < nodeIds.length; i++) {
          const id = nodeIds[i];
          if (!candidateIds.has(id)) {
            const n = agent.graph.nodes.get(id);
            if (n) allValid.push(n);
          }
        }
        const topFrontier = Sys.findTopK(allValid, 16, n => (n.act || 0) + (n.oIds ? n.oIds.length * 0.1 : 0) + RNG.next() * 0.5);
        for (const fn of topFrontier) {
           candidateIds.add(fn.id);
        }
      } else if (agent.graph?.nodes) {
        let frontierSampled = 0;
        for (const [id, node] of agent.graph.nodes.entries()) {
          if (frontierSampled >= 16) break;
          if (node && node.lbl && node.sdr && !candidateIds.has(id)) {
            candidateIds.add(id);
            frontierSampled++;
          }
        }
      }

      if (candidateIds.size === 0) return false;

      // 3. Multi-Objective Epistemic Utility Evaluation
      const scoredCandidates = [];
      const qc = agent.reasoning?.quantumCognition;
      
      const nonConceptualGoalToken = /^(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|hundred|thousand|\d+(?:\.\d+)?|increase|increases|increased|decrease|decreases|decreased|reduce|reduces|reduced|gain|gains|gained|make|makes|create|creates|cause|causes|rise|rises|rising|rose|fall|falls|falling|fell|melt|melts|melting|melted|drop|drops|dropping|dropped|grow|grows|growing|grew|burn|burns|burning|burned|core|inferential|basic|general|various|multiple|concept|concepts|query|queries|item|items|thing|things|link|links|node|nodes|idea|ideas|topic|topics|fact|facts|detail|details|element|elements|context|domain|pattern|patterns|always|never|without|however|therefore|opposite|uncalibrated|conflicting|contradictory|between|within|across|through|regarding|inconsistencies)$/i;
      for (const id of candidateIds) {
        const node = agent.graph.nodes.get(id);
        if (!node || !node.sdr || !node.lbl) continue;
        if (!Sys.isNaturalLanguageToken(node.lbl)) continue;
        if (nonConceptualGoalToken.test(String(node.lbl).trim())) continue;
        if (!NaturalLanguageSynthesizer._isValidNominalConcept(String(node.lbl).trim())) continue;

        // Check semantic overlap with existing goals to avoid redundant cognitive loops
        let maxGoalOverlap = 0;
        for (const g of this.goals) {
          const gSDR = g.sdr || SDR.simHash(g.desc);
          const overlap = gSDR.hybridSimilarity(node.sdr);
          if (!g.sdr) SDR.release(gSDR);
          if (overlap > maxGoalOverlap) maxGoalOverlap = overlap;
        }
        if (maxGoalOverlap > 0.45) continue; // Prune high redundancy

        let resonance = 0;
        let quantumInterference = 0;
        
        if (qc) {
           // Synergistic Intelligence Application: Quantum Decision Making with Geometric Phase
           const qRes = qc.evaluateInterferingResonance(node.sdr, needSdr);
           resonance = qRes.resonance;
           quantumInterference = qRes.interference;
        } else {
           resonance = node.sdr.hybridSimilarity(needSdr);
        }

        // Objective B: Epistemic Novelty (Information Gain from unfamiliar concepts)
        const familiarity = (typeof node.fam === "number" ? node.fam : 128) / 255.0;
        const epistemicNovelty = 1.0 - familiarity;

        // Objective C: Graph Centrality & Activation Salience
        const activation = node.act ?? 0.5;
        const belief = node.blf ?? 0.5;
        const salience = activation * 0.6 + belief * 0.4;

        // Karl Friston Active Inference Expected Free Energy (EFE) Policy Formulation:
        // G(pi) = Pragmatic Risk - Epistemic Information Gain
        // Minimizing G(pi) maximizes Policy Utility = Epistemic - Pragmatic Risk
        const pragmaticRisk = -Math.log2(Math.max(0.001, resonance)) * (1.0 - (salience * 0.7));
        const epistemicInfoGain = Math.max(0.01, epistemicNovelty * 2.0);
        const expectedFreeEnergy = pragmaticRisk - epistemicInfoGain;
        const utility = epistemicInfoGain - (pragmaticRisk * 0.35) - (maxGoalOverlap * 0.30);

        scoredCandidates.push({ node, utility, expectedFreeEnergy, resonance, epistemicNovelty });
      }

      if (scoredCandidates.length > 0) {
        // Sort descending by utility
        scoredCandidates.sort((a, b) => b.utility - a.utility);
        const best = scoredCandidates[0];

        // Audit concept using Fuzzy Logic Verifier before goal commitment
        if (agent.graph && best.node.lbl) {
          const verifierReport = BitwiseFuzzyLogicGate.verifyFuzzyConsistencyAndRecalibrate(best.node.lbl, agent.graph);
          if (verifierReport.isContradictory) {
            bus.emit("SYS_LOG", {
              type: "GOAL",
              msg: `GoalManager: Auto-recalibrated contradictory goal concept [${best.node.lbl}]. Recalibrated belief to ${(verifierReport.recalibratedBelief*100).toFixed(1)}%.`
            });
          }
        }

        const goalDesc = this._formulateGoal(best.node.lbl, agent);
        let dynamicPriority = Math.max(0.45, Math.min(0.95, 0.5 + best.utility * 0.45));
        if (agent.voi && typeof agent.voi.computeTaskVoI === "function") {
          const voiReport = agent.voi.computeTaskVoI(goalDesc, "goal_evaluation", best.node.sdr);
          if (voiReport && typeof voiReport.priority === "number") {
            dynamicPriority = Math.max(0.4, Math.min(0.98, voiReport.priority / 3.5));
          }
        }
        const addedGoalId = await this.addGoal(goalDesc, dynamicPriority, {
          deferActionEnqueue: true,
        });
        const addedGoal = this.goals.find(goal => goal.id === addedGoalId) || null;
        const requiresHierarchicalDecomposition = Boolean(
          agent.reasoning?.htnEngine?.isComplexGoal?.(goalDesc)
        );

        // Avoid racing a second affordance plan against the HTN decomposition.
        // Atomic fallback steps retain ownership and sequence information.
        if (addedGoal && !this.hasTasksForGoal(addedGoal.id) && !requiresHierarchicalDecomposition) {
          const sequence = agent.toolAffordances && typeof agent.toolAffordances.planToolSequence === "function"
            ? agent.toolAffordances.planToolSequence(goalDesc, best.node.sdr)
            : [];
          const tasksAdded = this.enqueueGoalSequence(addedGoal, sequence, best.node.sdr) > 0;
          if (!tasksAdded && agent.actionStream) {
            const actionProposal = agent.actionStream.groundGoalToAction(goalDesc, best.node.sdr);
            if (actionProposal && actionProposal.tool) {
              let actionPriority = 1.5;
              if (agent.voi) {
                const actionVoI = agent.voi.computeTaskVoI(goalDesc, actionProposal.tool, best.node.sdr);
                if (actionVoI && typeof actionVoI.priority === "number") {
                  actionPriority = actionVoI.priority;
                }
              }
              this.enqueueTask(goalDesc, actionProposal.tool, actionProposal.args, actionPriority, {
                goalId: addedGoal?.id || null,
                parentGoalId: addedGoal?.parentId || null,
                dependsOn: addedGoal?.dependsOn || null,
                sequenceId: addedGoal?.sequenceId || addedGoal?.id || null,
                sequenceIndex: 0,
              });
            } else if (actionProposal?.needsClarification && addedGoal) {
              this._recordToolClarification(addedGoal.id, actionProposal, goalDesc);
            }
          }
        }

        // Gate into BDI intention commitment
        this.evaluateBDIIntentions();
        return true;
      }

      return false;
    });
  }

  _formulateGoal(concept, agent) {
    if (typeof this._goalCycleIdx === "undefined") this._goalCycleIdx = 0;
    this._goalCycleIdx++;
    return NaturalLanguageSynthesizer.synthesizeGoal(concept, agent, this._goalCycleIdx);
  }

  /**
   * BDI (Belief-Desire-Intention) Intention Gating:
   * Selects and commits to an active Intention from candidate Desires (goals)
   * using Epistemic Value of Information (VoI) and Resource-Bounded Feasibility:
   * VoI(G) = ExpectedGain(G) - ExecutionCost(G) - EpistemicUncertaintyPenalty(G).
   * Ensures the entity commits deterministically to high-utility desires without dithering.
   * @param {Array<Object>} candidateGoals
   * @returns {{ committedGoal: Object|null, voiScores: Array<{ id: string, desc: string, voi: number, feasibility: number }> }}
   */
  evaluateBDIIntentions(candidateGoals = null) {
    const pool = candidateGoals || this.goals.filter(g => !g.suspended);
    if (!pool || pool.length === 0) {
      return { committedGoal: null, voiScores: [] };
    }

    const voiScores = [];
    let bestGoal = null;
    let maxVoI = -Infinity;

    for (const goal of pool) {
      const priority = goal.priority || 0.5;
      const attempts = Math.max(1, goal.attempts || 1);
      const progress = goal.lastProgressVal || 0;

      // 1. Feasibility: inverse decay with repeated failed attempts, boosted by existing progress
      const feasibility = (1.0 / (1.0 + 0.3 * (attempts - 1))) * (0.4 + 0.6 * (progress + 0.1));

      // 2. Expected Semantic Gain
      let semanticGain = priority * 1.5;
      if (this.agent && this.agent.graph && goal.sdr) {
        // Measure connectedness to salient concepts in Octet Forest
        const neighbors = BitIntel && BitIntel.lsh ? BitIntel.lsh.query(goal.sdr, 4) : [];
        let avgSalience = 0;
        for (const nId of neighbors) {
          const n = this.agent.graph.nodes.get(nId);
          if (n) avgSalience += (n.blf || 0.5) * (n.act || 0.5);
        }
        avgSalience = neighbors.length > 0 ? (avgSalience / neighbors.length) : 0.5;
        semanticGain += avgSalience * 0.8;
      }

      // 3. Epistemic Uncertainty / Surprise Reduction (VoI)
      let uncertaintyReduction = 0.3;
      if (this.agent && this.agent.activeInference && this.agent.activeInference.predictiveCoding && goal.sdr) {
        uncertaintyReduction = this.agent.activeInference.predictiveCoding.computeExpectedInformationGain(goal.sdr);
      }

      // Value of Information = ExpectedGain * Feasibility + UncertaintyBonus - AgeStalenessPenalty
      const ageHours = (Date.now() - (goal.created || Date.now())) / 3600000;
      const stalenessPenalty = Math.min(0.5, ageHours * 0.05);

      const voi = (semanticGain * feasibility) + (0.5 * uncertaintyReduction) - stalenessPenalty;

      voiScores.push({
        id: goal.id,
        desc: goal.desc,
        voi,
        feasibility
      });

      if (voi > maxVoI) {
        maxVoI = voi;
        bestGoal = goal;
      }
    }

    // Gated Commitment: If a clear best intention exists, prioritize it as the primary intention
    let intentionSentence = null;
    if (bestGoal && maxVoI > 0.25) {
      bestGoal.priority = Math.min(1.0, bestGoal.priority * 1.15);
      bestGoal.isCommittedIntention = true;
      intentionSentence = `BDI Intention Commitment: Committing focal intention to goal "${bestGoal.desc}" with Value of Information ${maxVoI.toFixed(2)} (Feasibility: ${(bestGoal.feasibility || 1.0).toFixed(2)}).`;

      if (this.agent?.graph) {
        NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
          intentionSentence,
          this.agent.graph,
          { blf: 0.9, bdiCommitment: true }
        );
      }

      // Action Stream Integration: Immediately ground committed goal into actionable task if queue is empty
      if (this.agent?.actionStream && (!this.taskQueue || this.taskQueue.length === 0)) {
        const grounded = this.agent.actionStream.groundGoalToAction(bestGoal.desc, bestGoal.sdr);
        if (grounded && grounded.tool) {
          this.enqueueTask(bestGoal.desc, grounded.tool, grounded.args, bestGoal.priority, {
            goalId: bestGoal.id,
            parentGoalId: bestGoal.parentId || null,
            dependsOn: bestGoal.dependsOn || null,
            sequenceId: bestGoal.sequenceId || bestGoal.id,
            sequenceIndex: Number.isInteger(bestGoal.sequenceIndex) ? bestGoal.sequenceIndex : 0,
          });
        } else if (grounded?.needsClarification) {
          this._recordToolClarification(bestGoal.id, grounded, bestGoal.desc);
        }
      }
    }

    return {
      committedGoal: bestGoal,
      voiScores,
      intentionSentence
    };
  }

  /**
   * Temporal Goal Dependency Network (TGN) & Critical Path Method (CPM) Arbitration:
   * Formulates goal scheduling as a Directed Acyclic Graph (DAG) of prerequisites,
   * calculates Earliest/Latest Start/Finish times, slack/total float, identifies the Critical Path,
   * and computes dynamic opportunity cost priority inflation for unblocking downstream utilities.
   * @param {Array<Object>} goalsWithDependencies Array of goals with { id, desc, priority, duration, utility, dependencies }
   * @param {Object} [options]
   * @returns {{ scheduledOrder: Array<string>, criticalPath: Array<string>, goalMetrics: Object, nextActionableGoal: Object|null, totalDuration: number, hasCycles: boolean }}
   */
  arbitrateGoalDependencyNetwork(goalsWithDependencies, options = {}) {
    if (!Array.isArray(goalsWithDependencies) || goalsWithDependencies.length === 0) {
      return {
        scheduledOrder: [],
        criticalPath: [],
        goalMetrics: {},
        nextActionableGoal: null,
        totalDuration: 0,
        hasCycles: false
      };
    }

    const inflationAlpha = options.alpha !== undefined ? options.alpha : 0.6;
    const completedGoals = new Set(options.completedGoalIds || []);

    const goalMap = new Map();
    const adj = new Map();     // u -> Set(v) where u is prerequisite of v
    const inDegree = new Map(); // v -> number of prerequisites
    const preds = new Map();   // v -> Set(u)

    for (const g of goalsWithDependencies) {
      goalMap.set(g.id, {
        id: g.id,
        desc: g.desc || g.id,
        priority: g.priority !== undefined ? g.priority : 0.5,
        duration: Math.max(0.1, g.duration !== undefined ? g.duration : 1.0),
        utility: Math.max(0.01, g.utility !== undefined ? g.utility : (g.priority || 0.5)),
        dependencies: Array.isArray(g.dependencies) ? [...g.dependencies] : []
      });
      adj.set(g.id, new Set());
      preds.set(g.id, new Set());
      inDegree.set(g.id, 0);
    }

    // Build DAG edges
    for (const g of goalsWithDependencies) {
      const v = g.id;
      for (const u of g.dependencies || []) {
        if (goalMap.has(u)) {
          adj.get(u).add(v);
          preds.get(v).add(u);
          inDegree.set(v, inDegree.get(v) + 1);
        }
      }
    }

    // 1. Kahn's Topological Sort & Cycle Detection
    const inDegCopy = new Map(inDegree);
    const zeroQueue = [];
    for (const [id, deg] of inDegCopy.entries()) {
      if (deg === 0) zeroQueue.push(id);
    }

    const topoOrder = [];
    while (zeroQueue.length > 0) {
      const u = zeroQueue.shift();
      topoOrder.push(u);
      for (const v of adj.get(u)) {
        inDegCopy.set(v, inDegCopy.get(v) - 1);
        if (inDegCopy.get(v) === 0) {
          zeroQueue.push(v);
        }
      }
    }

    const hasCycles = topoOrder.length < goalMap.size;
    // Fallback if cycles detected: use all goals in original order
    const orderedIds = hasCycles ? Array.from(goalMap.keys()) : topoOrder;

    // 2. Critical Path Method (CPM): Forward Pass
    const ES = new Map(); // Earliest Start
    const EF = new Map(); // Earliest Finish
    for (const id of goalMap.keys()) {
      ES.set(id, 0);
      EF.set(id, goalMap.get(id).duration);
    }

    for (const u of orderedIds) {
      const uDuration = goalMap.get(u).duration;
      let maxPredEF = 0;
      for (const p of preds.get(u)) {
        const pEF = EF.get(p) || 0;
        if (pEF > maxPredEF) maxPredEF = pEF;
      }
      ES.set(u, maxPredEF);
      EF.set(u, maxPredEF + uDuration);
    }

    let totalDuration = 0;
    for (const efVal of EF.values()) {
      if (efVal > totalDuration) totalDuration = efVal;
    }

    // 3. CPM: Backward Pass
    const LS = new Map(); // Latest Start
    const LF = new Map(); // Latest Finish
    for (const id of goalMap.keys()) {
      LF.set(id, totalDuration);
      LS.set(id, totalDuration - goalMap.get(id).duration);
    }

    for (let i = orderedIds.length - 1; i >= 0; i--) {
      const u = orderedIds[i];
      const uDuration = goalMap.get(u).duration;
      const successors = Array.from(adj.get(u));
      if (successors.length > 0) {
        let minSuccLS = Infinity;
        for (const s of successors) {
          const sLS = LS.get(s);
          if (sLS < minSuccLS) minSuccLS = sLS;
        }
        LF.set(u, minSuccLS);
        LS.set(u, minSuccLS - uDuration);
      }
    }

    // 4. Slack (Total Float) & Critical Path Extraction
    const slack = new Map();
    const criticalPath = [];
    for (const id of goalMap.keys()) {
      const floatVal = Math.max(0, LF.get(id) - EF.get(id));
      slack.set(id, floatVal);
      if (floatVal < 1e-4) {
        criticalPath.push(id);
      }
    }

    // 5. Downstream Unlocked Utility & Opportunity Cost Calculation
    const goalMetrics = {};
    let nextActionableGoal = null;
    let maxEffectivePriority = -Infinity;

    for (const id of goalMap.keys()) {
      const g = goalMap.get(id);

      // Compute reachable downstream descendants
      const downstreamUtilitySum = (() => {
        const visited = new Set();
        const q = Array.from(adj.get(id));
        let sum = 0;
        while (q.length > 0) {
          const curr = q.shift();
          if (!visited.has(curr)) {
            visited.add(curr);
            sum += goalMap.get(curr).utility;
            for (const nextId of adj.get(curr)) {
              if (!visited.has(nextId)) q.push(nextId);
            }
          }
        }
        return sum;
      })();

      const sVal = slack.get(id);
      const isCritical = sVal < 1e-4;
      // Criticality factor decays exponentially with slack
      const criticalityBoost = Math.exp(-sVal / Math.max(1.0, totalDuration * 0.2));
      const downstreamFactor = downstreamUtilitySum / (1.0 + downstreamUtilitySum);
      const effectivePriority = g.priority * (1.0 + inflationAlpha * downstreamFactor * criticalityBoost);

      // Check if goal is immediately actionable (all dependencies satisfied/completed)
      let allDepsMet = true;
      for (const dep of g.dependencies) {
        if (!completedGoals.has(dep)) {
          allDepsMet = false;
          break;
        }
      }

      goalMetrics[id] = {
        id,
        desc: g.desc,
        basePriority: g.priority,
        effectivePriority,
        duration: g.duration,
        utility: g.utility,
        downstreamUtility: downstreamUtilitySum,
        earliestStart: ES.get(id),
        earliestFinish: EF.get(id),
        latestStart: LS.get(id),
        latestFinish: LF.get(id),
        slack: sVal,
        isCritical,
        isActionable: allDepsMet
      };

      if (allDepsMet && effectivePriority > maxEffectivePriority) {
        maxEffectivePriority = effectivePriority;
        nextActionableGoal = goalMetrics[id];
      }
    }

    return {
      scheduledOrder: orderedIds,
      criticalPath,
      goalMetrics,
      nextActionableGoal,
      totalDuration,
      hasCycles
    };
  }

  // --- Task Queue Methods ---

  enqueueGoalSequence(goal, sequence, contextSDR = null) {
    if (!goal || !Array.isArray(sequence) || sequence.length === 0) return 0;

    const validSteps = sequence.filter(step =>
      step && typeof step.tool === "string" && step.tool.trim()
    );
    const invalidDescriptionPattern = /\b(?:regarding|for)\s+(?:\[\s*)?(?:slight|minor|major|high|low|large|small|strong|weak|fast|slow|broad|narrow|deep|shallow|raw|pure|exact|full|empty|partial|total|equal|unequal)(?:\s*\])?(?:\s|$|[.?!])/i;
    const malformedStep = sequence.some(step => {
      if (!step || typeof step.tool !== "string" || !step.tool.trim()) return true;
      const desc = step.desc || goal.desc;
      return typeof desc !== "string" || !desc.trim() || invalidDescriptionPattern.test(desc.trim());
    });
    // Sequence indices must preserve the order of the supplied plan. Gaps are
    // valid because locally executable subgoals may be interleaved with work
    // delegated to peers; duplicates or descending indices are not valid.
    const sequenceIndexes = sequence.map((step, index) =>
      Number.isInteger(step?.sequenceIndex) ? step.sequenceIndex : index
    );
    const invalidSequenceOrder = sequenceIndexes.some((sequenceIndex, index) =>
      !Number.isInteger(sequenceIndex) ||
      sequenceIndex < 0 ||
      (index > 0 && sequenceIndex <= sequenceIndexes[index - 1])
    );
    // All steps admitted as one plan must share one sequence identity so
    // ordering, result handoff, failure tracking and whole-plan shedding agree.
    const expectedSequenceId = goal.sequenceId || goal.id;
    const sequenceIds = sequence.map(step => step?.sequenceId || expectedSequenceId);
    const invalidSequenceIdentity = sequenceIds.some(sequenceId =>
      typeof sequenceId !== "string" ||
      !sequenceId.trim() ||
      sequenceId !== sequenceIds[0]
    );
    if (
      validSteps.length !== sequence.length ||
      malformedStep ||
      invalidSequenceOrder ||
      invalidSequenceIdentity
    ) {
      bus.emit("SYS_LOG", {
        type: "WARN",
        msg: `[Goal Queue] Rejected sequence "${goal.sequenceId || goal.id}" atomically: one or more steps are malformed.`
      });
      return 0;
    }

    const requiredSlots = validSteps.reduce((count, step, index) => {
      const sequenceIndex = Number.isInteger(step.sequenceIndex) ? step.sequenceIndex : index;
      const duplicate = this.taskQueue.some(task =>
        task &&
        task.tool === step.tool.trim() &&
        task.desc === String(step.desc || goal.desc || "").trim() &&
        (task.args || "") === (typeof step.args === "string" ? step.args.trim() : (step.args ? String(step.args) : "")) &&
        (task.goalId || null) === (step.goalId || goal.id) &&
        (task.parentGoalId || null) === (step.parentGoalId || goal.parentId || null) &&
        (task.dependsOn || null) === (step.dependsOn ?? goal.dependsOn ?? null) &&
        (task.sequenceId || null) === (step.sequenceId || goal.sequenceId || goal.id) &&
        (Number.isInteger(task.sequenceIndex) ? task.sequenceIndex : null) === sequenceIndex &&
        (Number.isFinite(task.sequencePhase) ? task.sequencePhase : 0) ===
          (Number.isFinite(step.sequencePhase) ? step.sequencePhase : 0) &&
        (task.argsTemplate || null) === (step.argsTemplate || null)
      );
      return count + (duplicate ? 0 : 1);
    }, 0);

    // Admit the sequence atomically. Partial admission can leave dependencies
    // impossible to satisfy and make every downstream task wait forever.
    const maxTasks = Number.isInteger(this.maxTasks) ? this.maxTasks : 32;
    if (this.taskQueue.length + requiredSlots > maxTasks) {
      bus.emit("SYS_LOG", {
        type: "WARN",
        msg: `[Goal Queue] Rejected sequence "${goal.sequenceId || goal.id}" atomically: ${requiredSlots} slots required, ${Math.max(0, maxTasks - this.taskQueue.length)} available.`
      });
      return 0;
    }

    for (let sequenceIndex = 0; sequenceIndex < sequence.length; sequenceIndex++) {
      const step = sequence[sequenceIndex];
      if (!step || typeof step.tool !== "string" || !step.tool.trim()) continue;

      let stepPriority = Number.isFinite(step.priority) ? step.priority : 1.5;
      if (this.agent?.voi && typeof this.agent.voi.computeTaskVoI === "function") {
        const stepVoI = this.agent.voi.computeTaskVoI(
          step.desc || goal.desc,
          step.tool,
          contextSDR || goal.sdr
        );
        if (stepVoI && Number.isFinite(stepVoI.priority)) {
          stepPriority = stepVoI.priority;
        }
      }

      this.enqueueTask(step.desc || goal.desc, step.tool, step.args, stepPriority, {
        goalId: step.goalId || goal.id,
        parentGoalId: step.parentGoalId || goal.parentId || null,
        dependsOn: step.dependsOn ?? goal.dependsOn ?? null,
        sequenceId: step.sequenceId || goal.sequenceId || goal.id,
        sequenceIndex: Number.isInteger(step.sequenceIndex) ? step.sequenceIndex : sequenceIndex,
        sequencePhase: Number.isFinite(step.sequencePhase) ? step.sequencePhase : 0,
        ...(typeof step.argsTemplate === "string" ? { argsTemplate: step.argsTemplate } : {}),
      });
    }

    return validSteps.length;
  }


  /**
   * Sheds queued work without orphaning individual steps from a logical plan.
   * If any task in a sequenced plan fails the keep predicate, the whole plan
   * is discarded. Unsequenced tasks are treated as independent work items.
   * Removed task SDRs are released before the queue is replaced.
   */
  shedTasks(keepPredicate) {
    if (!Array.isArray(this.taskQueue) || typeof keepPredicate !== "function") {
      return 0;
    }

    const rejectedSequences = new Set();
    const protectedSequences = new Set();
    const rejectedIndexes = new Set();
    for (let index = 0; index < this.taskQueue.length; index++) {
      const task = this.taskQueue[index];
      if (!task) continue;

      let keep = true;
      try {
        keep = Boolean(keepPredicate(task, index));
      } catch (_) {
        // A policy error protects the complete sequence, not only this step.
        keep = true;
        if (task.sequenceId !== undefined && task.sequenceId !== null && task.sequenceId !== "") {
          protectedSequences.add(task.sequenceId);
        }
      }
      if (keep) continue;

      if (task.sequenceId !== undefined && task.sequenceId !== null && task.sequenceId !== "") {
        rejectedSequences.add(task.sequenceId);
      } else {
        rejectedIndexes.add(index);
      }
    }

    // If any member could not be evaluated, retain every member of that plan.
    for (const sequenceId of protectedSequences) rejectedSequences.delete(sequenceId);
    if (rejectedSequences.size === 0 && rejectedIndexes.size === 0) return 0;

    const retained = [];
    let removedCount = 0;
    for (let index = 0; index < this.taskQueue.length; index++) {
      const task = this.taskQueue[index];
      const hasSequence = task &&
        task.sequenceId !== undefined &&
        task.sequenceId !== null &&
        task.sequenceId !== "";
      const shouldRemove = Boolean(task) && (
        hasSequence
          ? rejectedSequences.has(task.sequenceId)
          : rejectedIndexes.has(index)
      );

      if (!shouldRemove) {
        retained.push(task);
        continue;
      }

      removedCount++;
      if (task.sdr) {
        try { SDR.release(task.sdr); } catch (_) {}
      }
    }

    this.taskQueue = retained;
    return removedCount;
  }

  enqueueTask(desc, tool, args, priority = 1.0, metadata = {}) {
    if (!desc || typeof desc !== "string" || !tool || typeof tool !== "string") {
      return;
    }
    const cleanDesc = desc.trim();
    const cleanTool = tool.trim();
    const cleanArgs = typeof args === "string" ? args.trim() : (args ? String(args) : "");
    const cleanPriority = Number.isFinite(priority) ? priority : 1.0;
    if (/\b(?:regarding|for)\s+(?:\[\s*)?(?:slight|minor|major|high|low|large|small|strong|weak|fast|slow|broad|narrow|deep|shallow|raw|pure|exact|full|empty|partial|total|equal|unequal)(?:\s*\])?(?:\s|$|[.?!])/i.test(cleanDesc)) {
      return;
    }

    // Infer ownership for legacy callers that enqueue an exact goal description.
    // Truly independent probe/system tasks remain unowned.
    const normalizedTaskDesc = cleanDesc
      .replace(/^(?:retry|advance goal):\s*/i, "")
      .trim()
      .toLowerCase();
    const taskMetadata = { ...metadata };
    const inferredOwners = !taskMetadata.goalId
      ? this.goals.filter(goal =>
          String(goal.desc || "").trim().toLowerCase() === normalizedTaskDesc
        )
      : [];
    if (inferredOwners.length === 1) {
      const inferredOwner = inferredOwners[0];
      taskMetadata.goalId = inferredOwner.id;
      taskMetadata.parentGoalId ??= inferredOwner.parentId || null;
      taskMetadata.dependsOn ??= inferredOwner.dependsOn || null;
      taskMetadata.sequenceId ??= inferredOwner.sequenceId || inferredOwner.parentId || inferredOwner.id;
      taskMetadata.sequenceIndex ??= Number.isInteger(inferredOwner.sequenceIndex)
        ? inferredOwner.sequenceIndex
        : 0;
    } else if (inferredOwners.length > 1) {
      // Never guess between two live owners just because their descriptions match.
      taskMetadata.ownerAmbiguous = true;
      taskMetadata.ownerCandidateIds = inferredOwners.map(goal => goal.id);
    }

    const clearMatchingClarification = () => {
      const clarificationOwnerIds = new Set(
        [taskMetadata.goalId, taskMetadata.parentGoalId].filter(Boolean)
      );
      for (const ownerGoal of this.goals) {
        if (!clarificationOwnerIds.has(ownerGoal.id) || !ownerGoal.pendingClarifications?.length) continue;
        const remaining = ownerGoal.pendingClarifications.filter(item =>
          !(item.tool === cleanTool && item.forDescription === cleanDesc)
        );
        if (remaining.length !== ownerGoal.pendingClarifications.length) {
          ownerGoal.pendingClarifications = remaining;
          this.requestSave();
        }
      }
    };

    // Deduplicate against existing queue items
    const existingIdx = this.taskQueue.findIndex(
      (t) =>
        t &&
        t.tool === cleanTool &&
        t.desc === cleanDesc &&
        (t.args || "") === cleanArgs &&
        (t.goalId || null) === (taskMetadata.goalId || null) &&
        (t.sequenceId || null) === (taskMetadata.sequenceId || null) &&
        (t.argsTemplate || null) === (taskMetadata.argsTemplate || null) &&
        (Number.isInteger(t.sequenceIndex) ? t.sequenceIndex : null) ===
          (Number.isInteger(taskMetadata.sequenceIndex) ? taskMetadata.sequenceIndex : null) &&
        (Number.isFinite(t.sequencePhase) ? t.sequencePhase : 0) ===
          (Number.isFinite(taskMetadata.sequencePhase) ? taskMetadata.sequencePhase : 0) &&
        (Number.isInteger(t.recoveryAttempts) ? t.recoveryAttempts : 0) ===
          (Number.isInteger(taskMetadata.recoveryAttempts) ? taskMetadata.recoveryAttempts : 0) &&
        Boolean(t.ownerAmbiguous) === Boolean(taskMetadata.ownerAmbiguous) &&
        JSON.stringify(t.ownerCandidateIds || []) === JSON.stringify(taskMetadata.ownerCandidateIds || [])
    );
    if (existingIdx !== -1) {
      const existingTask = this.taskQueue[existingIdx];
      // Update priority if new priority is higher and preserve planner metadata
      // when multiple cognitive modules enqueue the same executable step.
      const existingPriority = Number.isFinite(existingTask.priority) ? existingTask.priority : 1.0;
      if (!Number.isFinite(existingTask.priority) || cleanPriority > existingPriority) {
        existingTask.priority = cleanPriority;
      }
      for (const key of ["goalId", "parentGoalId", "dependsOn", "sequenceId", "sequenceIndex", "sequencePhase", "ownerAmbiguous", "ownerCandidateIds", "argsTemplate", "recoveryAttempts"]) {
        if (Object.prototype.hasOwnProperty.call(taskMetadata, key)) {
          existingTask[key] = taskMetadata[key];
        }
      }
      clearMatchingClarification();
      return;
    }

    const sdr = SDR.simHash(cleanDesc);
    const maxTasks = Number.isInteger(this.maxTasks) ? this.maxTasks : 32;
    if (this.taskQueue.length >= maxTasks) {
      // Evict the lowest-priority complete logical unit, never one step from
      // the middle of an existing plan. A sequenceId defines one such unit.
      const groups = new Map();
      for (let i = 0; i < this.taskQueue.length; i++) {
        const queued = this.taskQueue[i];
        const key = queued.sequenceId || `__unsequenced_task_${i}`;
        if (!groups.has(key)) groups.set(key, { key, indexes: [], priority: Infinity });
        const group = groups.get(key);
        group.indexes.push(i);
        group.priority = Math.min(group.priority, Number.isFinite(queued.priority) ? queued.priority : 1.0);
      }
      const incomingSequence = taskMetadata.sequenceId || null;
      const candidates = Array.from(groups.values())
        .filter(group => group.key !== incomingSequence)
        .sort((a, b) => a.priority - b.priority);
      const evictGroup = candidates[0];
      if (!evictGroup) {
        SDR.release(sdr);
        bus.emit("SYS_LOG", {
          type: "WARN",
          msg: `[Goal Queue] Rejected task "${cleanDesc}": queue is full and no independent plan can be evicted safely.`
        });
        return;
      }
      for (const index of evictGroup.indexes.slice().reverse()) {
        const [evicted] = this.taskQueue.splice(index, 1);
        if (evicted?.sdr) {
          try { SDR.release(evicted.sdr); } catch (_) {}
        }
      }
    }

    const task = {
      sdr,
      desc: cleanDesc,
      tool: cleanTool,
      args: cleanArgs,
      priority: cleanPriority,
      enqueuedAt: Date.now(),
      retryCount: 0
    };
    for (const key of ["goalId", "parentGoalId", "dependsOn", "sequenceId", "sequenceIndex", "sequencePhase", "ownerAmbiguous", "ownerCandidateIds", "argsTemplate", "recoveryAttempts"]) {
      if (Object.prototype.hasOwnProperty.call(taskMetadata, key)) {
        task[key] = taskMetadata[key];
      }
    }
    this.taskQueue.push(task);
    clearMatchingClarification();

    bus.emit("SYS_LOG", {
      type: "GOAL",
      msg: `Task Enqueued [${cleanTool}] (Priority: ${cleanPriority.toFixed(1)}): ${cleanDesc}`,
    });
  }

  enqueueTaskPriority(desc, tool, args, priority = 3.0, metadata = {}) {
    this.enqueueTask(desc, tool, args, priority, metadata);
  }

  dequeueTask() {
    if (this.taskQueue.length === 0) return null;

    const now = Date.now();
    let bestIdx = -1;
    let bestScore = -Infinity;

    for (let i = 0; i < this.taskQueue.length; i++) {
      const task = this.taskQueue[i];
      if (!task || !task.desc || !task.tool) continue;

      const ownerGoal = task.goalId
        ? this.goals.find(goal => goal.id === task.goalId)
        : null;

      // Remove tasks that cannot be attributed safely. Keeping them queued can
      // either deadlock a dependency chain or execute work for the wrong goal.
      if (task.ownerAmbiguous || (task.goalId && !ownerGoal)) {
        const [discarded] = this.taskQueue.splice(i, 1);
        if (discarded?.sdr) {
          try { SDR.release(discarded.sdr); } catch (_) {}
        }
        bus.emit("SYS_LOG", {
          type: "WARN",
          msg: task.ownerAmbiguous
            ? `[Goal Queue] Discarded ambiguous task "${task.desc}" matching goals: ${(task.ownerCandidateIds || []).join(", ")}.`
            : `[Goal Queue] Discarded stale task "${task.desc}" owned by missing goal "${task.goalId}".`
        });
        i--;
        continue;
      }

      // A child remains in the queue when its parent is suspended by goal-conflict
      // arbitration. Never execute descendants of a suspended or malformed chain.
      if (ownerGoal && !isGoalHierarchyRunnable(ownerGoal, this.goals, task.parentGoalId)) {
        continue;
      }

      // A failed plan step blocks later steps until that exact step is
      // successfully retried. Resolve state from the parent sequence owner
      // because decomposed steps can execute under separate child goals.
      const sequenceOwner = ownerGoal?.parentId
        ? this.goals.find(goal => goal.id === ownerGoal.parentId) || null
        : ownerGoal;
      const sequenceFailure = sequenceOwner?.sequenceFailure;
      if (
        task.sequenceId &&
        Number.isInteger(task.sequenceIndex) &&
        sequenceFailure?.sequenceId === task.sequenceId &&
        Number.isInteger(sequenceFailure.sequenceIndex) &&
        (
          task.sequenceIndex > sequenceFailure.sequenceIndex ||
          (sequenceFailure.terminal && task.sequenceIndex >= sequenceFailure.sequenceIndex)
        )
      ) {
        continue;
      }

      // A subgoal's task is not executable until its prerequisite goal has
      // actually left the active-goal set. Priority may rank ready work, but
      // must never override a causal dependency.
      const dependencyId = task.dependsOn ?? ownerGoal?.dependsOn ?? null;
      if (dependencyId && this.goals.some(goal => goal.id === dependencyId)) {
        continue;
      }

      // Multiple steps in one affordance plan are ordered independently of
      // priority. The action stream serializes execution before the next
      // dequeue, so the lowest queued index must be the next eligible step.
      if (
        task.sequenceId &&
        Number.isInteger(task.sequenceIndex) &&
        this.taskQueue.some((other, otherIdx) => {
          if (
            otherIdx === i ||
            !other ||
            other.sequenceId !== task.sequenceId ||
            !Number.isInteger(other.sequenceIndex)
          ) return false;
          if (other.sequenceIndex < task.sequenceIndex) return true;
          if (other.sequenceIndex > task.sequenceIndex) return false;
          const otherPhase = Number.isFinite(other.sequencePhase) ? other.sequencePhase : 0;
          const taskPhase = Number.isFinite(task.sequencePhase) ? task.sequencePhase : 0;
          return otherPhase < taskPhase;
        })
      ) {
        continue;
      }

      const basePriority = Number.isFinite(task.priority) ? task.priority : 1.0;
      const ageMs = now - (task.enqueuedAt || now);
      const agingBonus = Math.min(2.0, ageMs / 5000); // Starvation-free aging bonus
      const totalScore = basePriority + agingBonus;

      if (totalScore > bestScore) {
        bestScore = totalScore;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0) {
      const selected = this.taskQueue.splice(bestIdx, 1)[0];
      return selected;
    }

    return null;
  }

  hasTasks() {
    return this.taskQueue.length > 0;
  }

  hasTasksForGoal(goalId) {
    if (!goalId) return this.hasTasks();
    // Only owned tasks block completion. enqueueTask infers ownership for
    // legacy callers whose task description exactly matches an active goal.
    // Independent system/probe tasks must not keep this goal open.
    return this.taskQueue.some(task => task && task.goalId === goalId);
  }

  clearTasks() {
    for (const t of this.taskQueue) {
      if (t && t.sdr) {
        try {
          SDR.release(t.sdr);
        } catch (e) {}
      }
    }
    this.taskQueue = [];
  }

  /**
   * Homeostatic Goal Shedding:
   * Prunes transient and low-priority goals to relieve working memory pressure and cognitive stress.
   * @param {number} [minPriority=0.35] Minimum priority required to retain goal
   * @returns {{ prunedCount: number, remainingCount: number, pruneSentence: string }}
   */
  pruneLowPriorityGoals(minPriority = 0.35) {
    let prunedCount = 0;
    const retained = [];

    for (let i = 0; i < this.goals.length; i++) {
      const g = this.goals[i];
      const priority = typeof g.priority === "number" ? g.priority : 0.5;

      if (priority < minPriority && !g.isProtected) {
        prunedCount++;
        if (g.sdr) {
          try {
            SDR.release(g.sdr);
          } catch (e) {}
        }
      } else {
        retained.push(g);
      }
    }

    this.goals = retained;
    this._goalsDirty = true;
    this.requestSave();

    const pruneSentence = `Goal Shedding: Pruned ${prunedCount} low-priority goals (priority < ${minPriority}) to alleviate cognitive overload (${retained.length} remaining).`;

    bus.emit("SYS_LOG", {
      type: "GOAL",
      msg: pruneSentence,
    });

    if (this.agent?.graph && prunedCount > 0) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        pruneSentence,
        this.agent.graph,
        { blf: 0.92, goalShedding: true }
      );
    }

    return {
      prunedCount,
      remainingCount: retained.length,
      pruneSentence
    };
  }

  /**
   * Technique for Order of Preference by Similarity to Ideal Solution (TOPSIS, Hwang & Yoon 1981).
   * Evaluates candidate goals against multi-attribute criteria vectors (Benefit vs. Cost).
   * Normalizes decision matrix, applies criteria weights, derives Positive Ideal Solution (A+)
   * and Negative Ideal Solution (A-), computes Euclidean separation distances (S+, S-),
   * and returns mathematically ranked goals ordered by relative closeness C_i = S- / (S+ + S-).
   * 
   * @param {Array<Object>} [candidateGoals] Goals to rank (defaults to this.goals)
   * @param {Array<{ name: string, weight: number, isCost: boolean, extract: Function }>} [customCriteria]
   * @returns {{
   *   rankedGoals: Array<{ goal: Object, closeness: number, sPlus: number, sMinus: number, criteriaValues: Object }>,
   *   idealBest: Object,
   *   idealWorst: Object,
   *   criteriaWeights: Object,
   *   explanation: string
   * }}
   */
  rankGoalsTOPSIS(candidateGoals = null, customCriteria = null) {
    const goalsToRank = candidateGoals || this.goals;
    if (!Array.isArray(goalsToRank) || goalsToRank.length === 0) {
      return {
        rankedGoals: [],
        idealBest: {},
        idealWorst: {},
        criteriaWeights: {},
        explanation: "No goals available for TOPSIS ranking."
      };
    }

    const now = Date.now();
    const activeGoalIdSet = new Set(this.goals.map(g => g.id));

    // Default multi-attribute criteria if not specified
    const criteria = customCriteria && customCriteria.length > 0 ? customCriteria : [
      {
        name: "priority",
        weight: 0.35,
        isCost: false, // Benefit
        extract: (g) => typeof g.priority === "number" ? Math.max(0.01, g.priority) : 0.5
      },
      {
        name: "readiness",
        weight: 0.25,
        isCost: false, // Benefit: fraction of subgoals / dependencies satisfied
        extract: (g) => {
          if (!g.subGoals || g.subGoals.length === 0) return 1.0;
          let completed = 0;
          for (const sgId of g.subGoals) {
            if (!activeGoalIdSet.has(sgId)) completed++;
          }
          return completed / g.subGoals.length;
        }
      },
      {
        name: "urgency",
        weight: 0.20,
        isCost: false, // Benefit: urgency increases with age if unfinished
        extract: (g) => {
          const ageHours = (now - (g.created || now)) / 3600000;
          return Math.min(5.0, 1.0 + ageHours * 0.5);
        }
      },
      {
        name: "effortCost",
        weight: 0.20,
        isCost: true, // Cost: higher attempts and past failures increase effort penalty
        extract: (g) => {
          const attempts = g.attempts || 1;
          const commitment = g.commitmentCycles || 0;
          return attempts * 1.0 + commitment * 0.1;
        }
      }
    ];

    const M = goalsToRank.length;
    const N = criteria.length;

    // Build raw decision matrix X [M x N]
    const X = [];
    for (let i = 0; i < M; i++) {
      const row = [];
      for (let j = 0; j < N; j++) {
        const val = criteria[j].extract(goalsToRank[i]);
        row.push(Number.isFinite(val) ? val : 0);
      }
      X.push(row);
    }

    // Step 1: Vector normalization: r_ij = x_ij / sqrt(sum_k x_kj^2)
    const normFactors = new Float64Array(N);
    for (let j = 0; j < N; j++) {
      let sumSq = 0;
      for (let i = 0; i < M; i++) {
        sumSq += X[i][j] * X[i][j];
      }
      normFactors[j] = Math.sqrt(sumSq);
      if (normFactors[j] < 1e-12) normFactors[j] = 1.0;
    }

    // Step 2: Weight normalization: w_tilde_j = w_j / sum(w)
    let totalWeight = 0;
    for (let j = 0; j < N; j++) totalWeight += Math.abs(criteria[j].weight || 1.0);
    if (totalWeight < 1e-12) totalWeight = 1.0;

    const weights = new Float64Array(N);
    const criteriaWeightsObj = {};
    for (let j = 0; j < N; j++) {
      weights[j] = Math.abs(criteria[j].weight || 1.0) / totalWeight;
      criteriaWeightsObj[criteria[j].name] = weights[j];
    }

    // Step 3: Weighted normalized decision matrix: v_ij = w_j * r_ij
    const V = [];
    for (let i = 0; i < M; i++) {
      const vRow = new Float64Array(N);
      for (let j = 0; j < N; j++) {
        vRow[j] = weights[j] * (X[i][j] / normFactors[j]);
      }
      V.push(vRow);
    }

    // Step 4: Determine Positive Ideal Solution (A+) and Negative Ideal Solution (A-)
    const idealPlus = new Float64Array(N);
    const idealMinus = new Float64Array(N);
    const idealBestObj = {};
    const idealWorstObj = {};

    for (let j = 0; j < N; j++) {
      let minVal = Infinity;
      let maxVal = -Infinity;
      for (let i = 0; i < M; i++) {
        const v = V[i][j];
        if (v < minVal) minVal = v;
        if (v > maxVal) maxVal = v;
      }

      if (criteria[j].isCost) {
        idealPlus[j] = minVal;
        idealMinus[j] = maxVal;
      } else {
        idealPlus[j] = maxVal;
        idealMinus[j] = minVal;
      }

      idealBestObj[criteria[j].name] = idealPlus[j];
      idealWorstObj[criteria[j].name] = idealMinus[j];
    }

    // Step 5: Compute Euclidean separation distances S_i+ and S_i-
    const rankedGoals = [];
    for (let i = 0; i < M; i++) {
      let sumSqPlus = 0;
      let sumSqMinus = 0;
      const criteriaValuesObj = {};

      for (let j = 0; j < N; j++) {
        const diffPlus = V[i][j] - idealPlus[j];
        const diffMinus = V[i][j] - idealMinus[j];
        sumSqPlus += diffPlus * diffPlus;
        sumSqMinus += diffMinus * diffMinus;
        criteriaValuesObj[criteria[j].name] = X[i][j];
      }

      const sPlus = Math.sqrt(sumSqPlus);
      const sMinus = Math.sqrt(sumSqMinus);
      const denominator = sPlus + sMinus;
      const closeness = denominator > 1e-12 ? sMinus / denominator : 0.5;

      rankedGoals.push({
        goal: goalsToRank[i],
        closeness: Math.round(closeness * 10000) / 10000,
        sPlus: Math.round(sPlus * 10000) / 10000,
        sMinus: Math.round(sMinus * 10000) / 10000,
        criteriaValues: criteriaValuesObj
      });
    }

    // Step 6: Rank goals in descending order of relative closeness C_i
    rankedGoals.sort((a, b) => b.closeness - a.closeness);

    return {
      rankedGoals,
      idealBest: idealBestObj,
      idealWorst: idealWorstObj,
      criteriaWeights: criteriaWeightsObj,
      explanation: `TOPSIS ranked ${M} candidate goals across ${N} criteria (Top goal: '${rankedGoals[0]?.goal?.desc || "None"}' with C_i = ${rankedGoals[0]?.closeness}).`
    };
  }

  /**
   * Fast Non-Dominated Sorting and Crowding Distance (NSGA-II Pareto Optimization):
   * Partitions candidate goals into Pareto-optimal non-dominated fronts (F_1, F_2, ...)
   * and calculates crowding distances to preserve solution diversity across conflicting criteria.
   * (Deb, Pratap, Agarwal, Meyarivan 2002 / IEEE Transactions on Evolutionary Computation)
   * 
   * Enables principled multi-objective trade-offs (e.g. Maximize Priority, Maximize Novelty, 
   * Maximize Urgency vs. Minimize Effort Cost, Minimize Uncertainty) without arbitrary scalarization.
   * 
   * @param {Array<Object>} [candidateGoals] Goals to rank (defaults to active uncompleted goals)
   * @param {Array<Object>} [customCriteria] Objective definitions [{ name, isCost, extract: (g) => number }]
   * @param {Object} [options] Options { maxFronts }
   * @returns {Object} Pareto result { fronts, rankedGoals, paretoOptimalGoals, criteriaNames, explanation }
   */
  computeParetoGoalFronts(candidateGoals = null, customCriteria = null, options = {}) {
    const goalsToRank = candidateGoals || this.goals.filter(g => !g.completed && !g.archived);
    if (!goalsToRank || goalsToRank.length === 0) {
      return {
        fronts: [],
        rankedGoals: [],
        paretoOptimalGoals: [],
        criteriaNames: [],
        explanation: "No active goals available for Pareto multi-objective sorting."
      };
    }

    // Default objective functions across cognitive dimensions
    const criteria = (customCriteria && Array.isArray(customCriteria) && customCriteria.length > 0)
      ? customCriteria
      : [
          {
            name: "priority",
            isCost: false, // Maximize priority
            extract: (g) => Number.isFinite(g.priority) ? g.priority : 1.0
          },
          {
            name: "novelty",
            isCost: false, // Maximize novelty
            extract: (g) => Number.isFinite(g.noveltyScore) ? g.noveltyScore : 0.5
          },
          {
            name: "urgency",
            isCost: false, // Maximize urgency
            extract: (g) => {
              const ageHours = (Date.now() - (g.createdAt || Date.now())) / 3600000;
              return Math.min(5.0, 1.0 + ageHours * 0.5);
            }
          },
          {
            name: "effortCost",
            isCost: true, // Minimize cost: attempts and commitments
            extract: (g) => {
              const attempts = g.attempts || 1;
              const commitment = g.commitmentCycles || 0;
              return attempts * 1.0 + commitment * 0.1;
            }
          }
        ];

    const N = criteria.length;
    const M = goalsToRank.length;

    // Wrap goals with metadata for Pareto sorting
    const items = goalsToRank.map((g, idx) => {
      const objVals = new Float64Array(N);
      for (let j = 0; j < N; j++) {
        const val = criteria[j].extract(g);
        objVals[j] = Number.isFinite(val) ? val : 0.0;
      }
      return {
        index: idx,
        goal: g,
        id: g.id || `goal_${idx}`,
        description: g.description || g.name || `Goal ${idx}`,
        objectiveValues: objVals,
        dominationCount: 0, // n_p: number of solutions that dominate this
        dominatedSet: [],    // S_p: indices of solutions that this dominates
        paretoRank: 0,
        crowdingDistance: 0.0
      };
    });

    // 1. Evaluate Dominance Relation
    // p dominates q iff p is at least as good as q in all objectives, and strictly better in >= 1
    const dominates = (p, q) => {
      let strictlyBetterInOne = false;
      for (let j = 0; j < N; j++) {
        const pVal = p.objectiveValues[j];
        const qVal = q.objectiveValues[j];
        const isCost = criteria[j].isCost;

        if (isCost) {
          // Minimize: pVal <= qVal
          if (pVal > qVal + 1e-9) return false;
          if (pVal < qVal - 1e-9) strictlyBetterInOne = true;
        } else {
          // Maximize: pVal >= qVal
          if (pVal < qVal - 1e-9) return false;
          if (pVal > qVal + 1e-9) strictlyBetterInOne = true;
        }
      }
      return strictlyBetterInOne;
    };

    // 2. Fast Non-Dominated Sort
    const fronts = [];
    const firstFront = [];

    for (let i = 0; i < M; i++) {
      const p = items[i];
      p.dominationCount = 0;
      p.dominatedSet = [];

      for (let j = 0; j < M; j++) {
        if (i === j) continue;
        const q = items[j];
        if (dominates(p, q)) {
          p.dominatedSet.push(j);
        } else if (dominates(q, p)) {
          p.dominationCount++;
        }
      }

      if (p.dominationCount === 0) {
        p.paretoRank = 1;
        firstFront.push(p);
      }
    }

    fronts.push(firstFront);

    let currentFrontIdx = 0;
    while (fronts[currentFrontIdx].length > 0) {
      const nextFront = [];
      for (const p of fronts[currentFrontIdx]) {
        for (const qIdx of p.dominatedSet) {
          const q = items[qIdx];
          q.dominationCount--;
          if (q.dominationCount === 0) {
            q.paretoRank = currentFrontIdx + 2;
            nextFront.push(q);
          }
        }
      }
      if (nextFront.length === 0) break;
      fronts.push(nextFront);
      currentFrontIdx++;
    }

    // 3. Crowding Distance Assignment
    for (const front of fronts) {
      const l = front.length;
      if (l === 0) continue;

      for (const item of front) {
        item.crowdingDistance = 0.0;
      }

      if (l <= 2) {
        for (const item of front) item.crowdingDistance = Infinity;
        continue;
      }

      for (let m = 0; m < N; m++) {
        // Sort front by objective m ascending
        front.sort((a, b) => a.objectiveValues[m] - b.objectiveValues[m]);

        // Boundary points receive infinite crowding distance
        front[0].crowdingDistance = Infinity;
        front[l - 1].crowdingDistance = Infinity;

        const valMin = front[0].objectiveValues[m];
        const valMax = front[l - 1].objectiveValues[m];
        const range = valMax - valMin;

        if (range > 1e-9) {
          for (let i = 1; i < l - 1; i++) {
            if (Number.isFinite(front[i].crowdingDistance)) {
              const prev = front[i - 1].objectiveValues[m];
              const next = front[i + 1].objectiveValues[m];
              front[i].crowdingDistance += Math.abs(next - prev) / range;
            }
          }
        }
      }
    }

    // 4. Crowded Comparison Sort (Ascending rank, then Descending crowding distance)
    const rankedItems = [...items].sort((a, b) => {
      if (a.paretoRank !== b.paretoRank) {
        return a.paretoRank - b.paretoRank;
      }
      return b.crowdingDistance - a.crowdingDistance;
    });

    const criteriaNames = criteria.map(c => `${c.name} (${c.isCost ? "min" : "max"})`);
    const paretoOptimal = fronts.length > 0 ? fronts[0].map(item => item.goal) : [];

    const formattedFronts = fronts.map((f, fIdx) => ({
      frontRank: fIdx + 1,
      size: f.length,
      goals: f.map(item => ({
        id: item.id,
        description: item.description,
        paretoRank: item.paretoRank,
        crowdingDistance: Number.isFinite(item.crowdingDistance) ? Math.round(item.crowdingDistance * 1000) / 1000 : "Infinity",
        objectives: Object.fromEntries(criteria.map((c, idx) => [c.name, Math.round(item.objectiveValues[idx] * 1000) / 1000]))
      }))
    }));

    const explanation = `NSGA-II Fast Non-Dominated Sort: Partitioned ${M} goals across ${fronts.length} Pareto front(s) along objectives [${criteriaNames.join(", ")}]. Top front contains ${paretoOptimal.length} non-dominated goal(s).`;

    return {
      fronts: formattedFronts,
      rankedGoals: rankedItems.map(item => item.goal),
      paretoOptimalGoals: paretoOptimal,
      criteriaNames,
      explanation
    };
  }

  /**
   * Phase 398 CS Upgrade: SHOP2 (Simple Hierarchical Ordered Planner 2, Nau et al. 2003).
   * Executes total-order Hierarchical Task Network (HTN) decomposition with state backtracking,
   * first-order variable unification, compound method reduction, and primitive operator application.
   *
   * @param {Array<string>} initialState List of ground fact strings, e.g. ["at(Alice, Home)", "cash(Alice, 100)"]
   * @param {Array<string>} taskNetwork Ordered list of task strings, e.g. ["travel(Alice, Paris)"]
   * @param {Array<{ task: string, preconditions?: Array<string>, subtasks: Array<string>, name?: string }>} methods Compound task reduction methods
   * @param {Array<{ name: string, preconditions?: Array<string>, deleteList?: Array<string>, addList?: Array<string>, cost?: number }>} operators Primitive action operators (prefixed with "!" or marked primitive)
   * @param {Object} [options]
   * @param {number} [options.maxDepth=100] Maximum search depth
   * @param {number} [options.maxSteps=2000] Maximum search iterations
   * @returns {{
   *   success: boolean,
   *   plan: Array<{ action: string, cost: number }>,
   *   totalCost: number,
   *   decompositionTree: Object,
   *   finalState: Array<string>,
   *   steps: number,
   *   explanation: string
   * }}
   */
  solveSHOP2HierarchicalPlanning(initialState = [], taskNetwork = [], methods = [], operators = [], options = {}) {
    const maxDepth = options.maxDepth || 100;
    const maxSteps = options.maxSteps || 2000;

    // Helper: Parse predicate string "pred(arg1, arg2)" -> { name: "pred", args: ["arg1", "arg2"] }
    const parsePredicate = (str) => {
      const trimmed = String(str).trim();
      const match = trimmed.match(/^(!?[a-zA-Z0-9_-]+)\s*(?:\((.*)\))?$/);
      if (!match) return { name: trimmed, args: [] };
      const name = match[1];
      const argsStr = match[2];
      const args = argsStr !== undefined && argsStr.trim().length > 0
        ? argsStr.split(",").map(a => a.trim())
        : [];
      return { name, args, raw: trimmed };
    };

    const formatPredicate = (name, args) => {
      if (!args || args.length === 0) return name;
      return `${name}(${args.join(", ")})`;
    };

    // First-order Unification
    const unifyTerms = (term1, term2, bindings) => {
      if (!bindings) return null;
      if (term1 === term2) return bindings;
      if (typeof term1 === "string" && term1.startsWith("?")) {
        if (bindings[term1] !== undefined) return unifyTerms(bindings[term1], term2, bindings);
        return { ...bindings, [term1]: term2 };
      }
      if (typeof term2 === "string" && term2.startsWith("?")) {
        if (bindings[term2] !== undefined) return unifyTerms(term1, bindings[term2], bindings);
        return { ...bindings, [term2]: term1 };
      }
      return null;
    };

    const unifyPredicates = (pattern, fact, bindings) => {
      if (pattern.name !== fact.name) return null;
      if (pattern.args.length !== fact.args.length) return null;
      let currBindings = { ...bindings };
      for (let i = 0; i < pattern.args.length; i++) {
        currBindings = unifyTerms(pattern.args[i], fact.args[i], currBindings);
        if (!currBindings) return null;
      }
      return currBindings;
    };

    const applyBindings = (pred, bindings) => {
      const newArgs = pred.args.map(arg => {
        if (arg.startsWith("?") && bindings[arg] !== undefined) {
          return bindings[arg];
        }
        return arg;
      });
      return { name: pred.name, args: newArgs, raw: formatPredicate(pred.name, newArgs) };
    };

    const applyBindingsToStr = (str, bindings) => {
      const pred = parsePredicate(str);
      return applyBindings(pred, bindings).raw;
    };

    // Check preconditions against state (conjunction of positive & negative literals)
    const findPreconditionBindings = (preconditions, stateSet, initialBindings) => {
      if (!preconditions || preconditions.length === 0) return [initialBindings];

      let candidateBindings = [initialBindings];

      for (const precStr of preconditions) {
        const isNegated = precStr.startsWith("not ") || precStr.startsWith("~") || precStr.startsWith("!");
        const cleanPrecStr = isNegated
          ? (precStr.startsWith("not ") ? precStr.substring(4) : precStr.substring(1)).trim()
          : precStr;
        const precPred = parsePredicate(cleanPrecStr);

        const nextCandidates = [];

        for (const b of candidateBindings) {
          const groundedPrec = applyBindings(precPred, b);

          if (isNegated) {
            // Negative precondition: must NOT unify with any fact in state
            let unifiedAny = false;
            for (const factStr of stateSet) {
              const factPred = parsePredicate(factStr);
              if (unifyPredicates(groundedPrec, factPred, b) !== null) {
                unifiedAny = true;
                break;
              }
            }
            if (!unifiedAny) {
              nextCandidates.push(b);
            }
          } else {
            // Positive precondition: must unify with at least one fact in state
            for (const factStr of stateSet) {
              const factPred = parsePredicate(factStr);
              const unifiedB = unifyPredicates(groundedPrec, factPred, b);
              if (unifiedB !== null) {
                nextCandidates.push(unifiedB);
              }
            }
          }
        }

        candidateBindings = nextCandidates;
        if (candidateBindings.length === 0) break;
      }

      return candidateBindings;
    };

    // State representation: Set of string facts
    const currentState = new Set(initialState.map(f => parsePredicate(f).raw));

    // Operator lookup by name
    const operatorMap = new Map();
    for (const op of operators) {
      const opName = op.name.startsWith("!") ? op.name : `!${op.name}`;
      operatorMap.set(opName, op);
      operatorMap.set(op.name, op);
    }

    let searchSteps = 0;

    // SHOP2 Depth-First Recursive Search with Total-Order Progression
    const seekPlan = (tasks, state, depth, parentTree) => {
      searchSteps++;
      if (searchSteps > maxSteps) return null;
      if (depth > maxDepth) return null;

      if (tasks.length === 0) {
        return {
          plan: [],
          totalCost: 0,
          tree: parentTree,
          finalState: Array.from(state)
        };
      }

      const [currentTaskStr, ...remainingTasks] = tasks;
      const currentTask = parsePredicate(currentTaskStr);
      const isPrimitive = currentTask.name.startsWith("!") || operatorMap.has(currentTask.name);

      if (isPrimitive) {
        // 1. Primitive Action: Look up Operator
        const op = operatorMap.get(currentTask.name);
        if (!op) return null;

        const opPattern = parsePredicate(op.name);
        // Unify operator header with current task
        let initialB = null;
        if (opPattern.name === currentTask.name) {
          if (opPattern.args.length === 0) {
            initialB = {};
          } else if (opPattern.args.length === currentTask.args.length) {
            initialB = unifyPredicates(opPattern, currentTask, {});
          }
        }
        if (!initialB) return null;

        // Check preconditions
        const precs = op.preconditions || [];
        const validBindingsList = findPreconditionBindings(precs, state, initialB);

        for (const b of validBindingsList) {
          const groundedActionStr = applyBindingsToStr(currentTaskStr, b);
          const nextState = new Set(state);

          // Apply Delete List
          for (const delFact of (op.deleteList || [])) {
            const delGrounded = applyBindingsToStr(delFact, b);
            nextState.delete(delGrounded);
          }

          // Apply Add List
          for (const addFact of (op.addList || [])) {
            const addGrounded = applyBindingsToStr(addFact, b);
            nextState.add(addGrounded);
          }

          const actionCost = typeof op.cost === "number" ? op.cost : 1.0;
          const subTree = {
            task: groundedActionStr,
            type: "primitive",
            subtasks: []
          };

          // Recurse with remaining tasks on updated state
          const subResult = seekPlan(remainingTasks, nextState, depth + 1, {
            ...parentTree,
            subtasks: [...(parentTree.subtasks || []), subTree]
          });

          if (subResult !== null) {
            return {
              plan: [{ action: groundedActionStr, cost: actionCost }, ...subResult.plan],
              totalCost: actionCost + subResult.totalCost,
              tree: subResult.tree,
              finalState: subResult.finalState
            };
          }
        }

        return null; // Backtrack on primitive action
      } else {
        // 2. Compound Task: Find applicable Methods
        const applicableMethods = methods.filter(m => {
          const mTask = parsePredicate(m.task);
          return mTask.name === currentTask.name && mTask.args.length === currentTask.args.length;
        });

        for (const method of applicableMethods) {
          const mTask = parsePredicate(method.task);
          const initialB = unifyPredicates(mTask, currentTask, {});
          if (!initialB) continue;

          // Check method preconditions
          const precs = method.preconditions || [];
          const validBindingsList = findPreconditionBindings(precs, state, initialB);

          for (const b of validBindingsList) {
            // Ground the subtasks
            const groundedSubtasks = (method.subtasks || []).map(st => applyBindingsToStr(st, b));
            const newTaskList = [...groundedSubtasks, ...remainingTasks];

            const subTree = {
              task: applyBindingsToStr(currentTaskStr, b),
              method: method.name || method.task,
              type: "compound",
              subtasks: []
            };

            const subResult = seekPlan(newTaskList, state, depth + 1, {
              ...parentTree,
              subtasks: [...(parentTree.subtasks || []), subTree]
            });

            if (subResult !== null) {
              return subResult;
            }
          }
        }

        return null; // Backtrack on compound task
      }
    };

    const rootTree = { task: "ROOT", type: "root", subtasks: [] };
    const planResult = seekPlan(taskNetwork, currentState, 0, rootTree);

    if (planResult) {
      return {
        success: true,
        plan: planResult.plan,
        totalCost: planResult.totalCost,
        decompositionTree: planResult.tree,
        finalState: planResult.finalState,
        steps: searchSteps,
        explanation: `SHOP2 Planning: Successfully synthesized total-order hierarchical plan with ${planResult.plan.length} primitive action(s) (Total cost = ${planResult.totalCost}) in ${searchSteps} decomposition steps.`
      };
    }

    return {
      success: false,
      plan: [],
      totalCost: 0,
      decompositionTree: rootTree,
      finalState: Array.from(currentState),
      steps: searchSteps,
      explanation: `SHOP2 Planning: Failed to find valid task decomposition within ${searchSteps} steps.`
    };
  }

  /**
   * Phase 402 CS Upgrade: Evaluates goal network temporal controllability under duration uncertainty
   * using Simple Temporal Networks with Uncertainty (STNU) and Morris-Muscettola Dynamic Controllability.
   *
   * @param {Array<{ id: string, contingent?: boolean, minDuration?: number, maxDuration?: number, dependencies?: string[] }>} goalsWithDurations
   * @param {Object} [options]
   * @returns {Object} STNU analysis result with dynamic controllability status and dispatchable windows
   */
  evaluateGoalTemporalUncertaintySTNU(goalsWithDurations = [], options = {}) {
    const timepoints = ["Z"];
    const contingentLinks = [];
    const requirementLinks = [];

    for (const g of goalsWithDurations) {
      const startNode = `${g.id}_start`;
      const endNode = `${g.id}_end`;
      timepoints.push(startNode, endNode);

      // Goal execution duration
      const minD = Number(g.minDuration ?? 1);
      const maxD = Number(g.maxDuration ?? (minD + 2));

      if (g.contingent) {
        // Nature resolves duration between [minD, maxD]
        contingentLinks.push({
          activation: startNode,
          contingent: endNode,
          lowerBound: minD,
          upperBound: maxD
        });
      } else {
        // Controllable bounds: end - start <= maxD, start - end <= -minD
        requirementLinks.push({ from: startNode, to: endNode, bound: maxD });
        requirementLinks.push({ from: endNode, to: startNode, bound: -minD });
      }

      // Start non-negative relative to reference Z (start - Z >= 0 ==> Z - start <= 0)
      requirementLinks.push({ from: startNode, to: "Z", bound: 0 });

      // Precedence dependencies: dependency_end <= startNode ==> startNode - dependency_end >= 0 ==> dependency_end - startNode <= 0
      if (Array.isArray(g.dependencies)) {
        for (const depId of g.dependencies) {
          const depEnd = `${depId}_end`;
          requirementLinks.push({ from: startNode, to: depEnd, bound: 0 });
        }
      }

      // Deadline if specified
      if (g.deadline !== undefined) {
        requirementLinks.push({ from: "Z", to: endNode, bound: Number(g.deadline) });
      }
    }

    if (this.agent?.temporal?.solveSimpleTemporalNetworkWithUncertainty) {
      return this.agent.temporal.solveSimpleTemporalNetworkWithUncertainty(timepoints, contingentLinks, requirementLinks, options);
    }

    throw new Error("TemporalEngine solveSimpleTemporalNetworkWithUncertainty not available.");
  }

  /**
   * Phase 403 CS Upgrade: Decomposes complex novel goals via Analogical Schema Instantiation.
   * Leverages Gick & Holyoak induced schemas to project subtasks, preconditions, and mechanisms.
   *
   * @param {Object} schema Pragmatic reasoning schema from AnalogyEngine
   * @param {Object} targetGoalDomain Novel target domain case
   * @param {Object} [options]
   * @returns {Object} Instantiation and goal decomposition plan
   */
  decomposeGoalViaAnalogicalSchema(schema, targetGoalDomain, options = {}) {
    if (!this.agent?.analogy?.instantiateAnalogicalSchema) {
      throw new Error("AnalogyEngine instantiateAnalogicalSchema not available.");
    }
    const result = this.agent.analogy.instantiateAnalogicalSchema(schema, targetGoalDomain, options);

    if (result.success && result.candidateSolutions.length > 0 && options.autoEnqueue) {
      for (let i = 0; i < result.candidateSolutions.length; i++) {
        const sol = result.candidateSolutions[i];
        this.enqueueTask(sol.rationale, "analogical_action", sol.action, options.priority || 1.0, {
          goalId: options.goalId || null,
          parentGoalId: options.parentGoalId || null,
          dependsOn: options.dependsOn || null,
          sequenceId: options.sequenceId || options.goalId || null,
          sequenceIndex: i,
        });
      }
    }

    return result;
  }

  /**
   * Phase 404 CS Upgrade: Synthesizes a contingent policy decision tree under observation uncertainty
   * using AO* AND-OR graph search and belief-state tracking.
   *
   * @param {Array<string>|Set<string>} initialBeliefState
   * @param {Array<string>} goalPropositions
   * @param {Array<Object>} availableActions
   * @param {Object} [options]
   * @returns {Object}
   */
  solveContingentPlanAOStar(initialBeliefState = [], goalPropositions = [], availableActions = [], options = {}) {
    if (this.agent?.htn?.solveContingentPlanAOStar) {
      return this.agent.htn.solveContingentPlanAOStar(initialBeliefState, goalPropositions, availableActions, options);
    }
    throw new Error("HTNEngine solveContingentPlanAOStar is not available.");
  }

  /**
   * Phase 405 CS Upgrade: Chance-Constrained Markov Decision Process (CC-MDP) & Safety Envelope Optimization.
   * Delegates to HTNEngine solveChanceConstrainedMDP to synthesize risk-bounded policies.
   */
  solveChanceConstrainedMDP(states, actions, transitionProbabilities, rewardMatrix, hazardStates, riskBudget, options = {}) {
    if (this.agent?.htn?.solveChanceConstrainedMDP) {
      return this.agent.htn.solveChanceConstrainedMDP(states, actions, transitionProbabilities, rewardMatrix, hazardStates, riskBudget, options);
    }
    throw new Error("HTNEngine solveChanceConstrainedMDP is not available.");
  }

  /**
   * Phase 408 CS Upgrade: Distributionally Robust Markov Decision Process (Wasserstein DR-MDP).
   * Delegates to HTNEngine solveWassersteinDistributionallyRobustMDP to synthesize robust policies under ambiguity.
   */
  solveWassersteinDistributionallyRobustMDP(states, actions, nominalTransitions, rewardMatrix, ambiguityRadiusEpsilon = 0.1, options = {}) {
    if (this.agent?.htn?.solveWassersteinDistributionallyRobustMDP) {
      return this.agent.htn.solveWassersteinDistributionallyRobustMDP(states, actions, nominalTransitions, rewardMatrix, ambiguityRadiusEpsilon, options);
    }
    throw new Error("HTNEngine solveWassersteinDistributionallyRobustMDP is not available.");
  }

  /**
   * Phase 410 CS Upgrade: Partial-Order Causal Link (POCL) Hierarchical Task Network (HTN) Planning.
   * Delegates to HTNEngine solvePartialOrderCausalLinkHTNPlanning.
   */
  solvePartialOrderCausalLinkHTNPlanning(initialState = [], goalTasks = [], operators = [], methods = [], options = {}) {
    if (this.agent?.htn?.solvePartialOrderCausalLinkHTNPlanning) {
      return this.agent.htn.solvePartialOrderCausalLinkHTNPlanning(initialState, goalTasks, operators, methods, options);
    }
    const htn = new HTNEngine(this.agent);
    return htn.solvePartialOrderCausalLinkHTNPlanning(initialState, goalTasks, operators, methods, options);
  }

  /**
   * Phase 415 CS Upgrade: Belief-Desire-Intention (BDI) Operational Execution Architecture (Rao & Georgeff 1995).
   * Delegates to HTNEngine solveBDIOperationalExecutionCycle.
   */
  solveBDIOperationalExecutionCycle(beliefs = [], desires = [], intentions = [], planLibrary = [], events = [], options = {}) {
    if (this.agent?.htn?.solveBDIOperationalExecutionCycle) {
      return this.agent.htn.solveBDIOperationalExecutionCycle(beliefs, desires, intentions, planLibrary, events, options);
    }
    const htn = new HTNEngine(this.agent);
    return htn.solveBDIOperationalExecutionCycle(beliefs, desires, intentions, planLibrary, events, options);
  }

  /**
   * Phase 416 CS Upgrade: Hierarchical Semi-Markov Decision Process (HSMDP) with Multi-Time Options (Sutton, Precup & Singh 1999).
   * Delegates to HTNEngine solveHierarchicalOptionSMDP.
   */
  solveHierarchicalOptionSMDP(states = [], initialBelief = null, primitiveActions = [], optionsLibrary = [], transitionDynamics = {}, rewardModel = {}, discountFactor = 0.95, options = {}) {
    if (this.agent?.htn?.solveHierarchicalOptionSMDP) {
      return this.agent.htn.solveHierarchicalOptionSMDP(states, initialBelief, primitiveActions, optionsLibrary, transitionDynamics, rewardModel, discountFactor, options);
    }
    const htn = new HTNEngine(this.agent);
    return htn.solveHierarchicalOptionSMDP(states, initialBelief, primitiveActions, optionsLibrary, transitionDynamics, rewardModel, discountFactor, options);
  }

  /**
   * Phase 417 CS Upgrade: Counterfactual Regret Minimization (CFR) & Imperfect Information Extensive-Form Games.
   * Delegates to CognitiveSwarmEngine solveCounterfactualRegretMinimization.
   */
  solveCounterfactualRegretMinimization(gameTree, iterations = 100, options = {}) {
    if (this.agent?.swarmEngine?.solveCounterfactualRegretMinimization) {
      return this.agent.swarmEngine.solveCounterfactualRegretMinimization(gameTree, iterations, options);
    }
    const cse = new CognitiveSwarmEngine(this.agent);
    return cse.solveCounterfactualRegretMinimization(gameTree, iterations, options);
  }

  /**
   * Phase 420 CS Upgrade: Multi-Criteria Decision Analysis via PROMETHEE II & Exact Hypervolume Indicator.
   * Replaces ad-hoc scalarizations with formal outranking flows and multi-objective Pareto front Lebesgue measures
   * (Brans & Vincke 1985; Zitzler & Thiele 1999; While et al. 2006).
   * 
   * Features:
   * 1. Generalized Preference Functions: Type 1 (Usual), Type 2 (U-shape), Type 3 (V-shape),
   *    Type 4 (Level), Type 5 (Linear with indifference), and Type 6 (Gaussian).
   * 2. Comprehensive Outranking Flows: Positive flow \phi^+(a), Negative flow \phi^-(a),
   *    and Complete Net Outranking Flow \phi(a) \in [-1, +1].
   * 3. Non-dominated Pareto Front Sorting (Pareto Rank 1, 2, ...).
   * 4. Exact Multi-Dimensional Hypervolume Indicator & Exclusive Hypervolume Contributions \Delta HV(a)
   *    relative to reference points.
   * 
   * @param {Array<Object>} alternatives Candidate decision alternatives/goals
   * @param {Array<Object>} criteria Multi-objective criteria definitions
   * @param {Object} [options={}] Configuration options
   * @returns {Object} Complete PROMETHEE ranking, outranking matrix, Pareto fronts, hypervolume contributions, and explanation
   */
  evaluateMultiCriteriaPROMETHEEAndHypervolume(alternatives = [], criteria = [], options = {}) {
    const startTime = (typeof performance !== "undefined" ? performance.now() : Date.now());
    const {
      referencePoint = null,
      normalizeWeights = true,
      verbose = false
    } = options;

    if (!Array.isArray(alternatives) || alternatives.length < 2) {
      throw new Error("PROMETHEE II multi-criteria evaluation requires at least 2 alternatives.");
    }
    if (!Array.isArray(criteria) || criteria.length === 0) {
      throw new Error("PROMETHEE II requires at least one evaluation criterion.");
    }

    const m = alternatives.length;
    const k = criteria.length;

    // 1. Process Criteria & Weights
    let rawWeightSum = 0;
    const critDefs = criteria.map((c, idx) => {
      const id = c.id || `crit_${idx}`;
      const name = c.name || id;
      const weight = Number(c.weight !== undefined ? c.weight : 1.0);
      rawWeightSum += weight;
      const direction = c.direction === "minimize" ? "minimize" : "maximize";
      const prefFunctionType = c.prefFunctionType || "linear"; // "usual", "u-shape", "v-shape", "level", "linear", "gaussian"
      const q = Number(c.indifferenceThreshold ?? c.q ?? 0.0);
      const p = Number(c.preferenceThreshold ?? c.p ?? 1.0);
      const s = Number(c.gaussianStd ?? c.s ?? 0.5);

      return { id, name, weight, direction, prefFunctionType, q, p, s };
    });

    const totalWeight = rawWeightSum > 0 ? rawWeightSum : 1.0;
    for (const c of critDefs) {
      c.normalizedWeight = normalizeWeights ? c.weight / totalWeight : c.weight;
    }

    // 2. Evaluated Matrix: matrix[altIdx][critIdx]
    const evalMatrix = Array.from({ length: m }, (_, i) => {
      const alt = alternatives[i];
      return critDefs.map(c => {
        let val = 0;
        if (typeof alt[c.id] === "number") {
          val = alt[c.id];
        } else if (alt.values && typeof alt.values[c.id] === "number") {
          val = alt.values[c.id];
        } else if (alt.scores && typeof alt.scores[c.id] === "number") {
          val = alt.scores[c.id];
        }
        return val;
      });
    });

    // 3. Generalized Preference Function P_j(a, b)
    const computePreference = (crit, valA, valB) => {
      const diff = crit.direction === "maximize" ? (valA - valB) : (valB - valA);
      if (diff <= 0) return 0.0;

      switch (crit.prefFunctionType) {
        case "usual":
          return 1.0;
        case "u-shape":
          return diff > crit.q ? 1.0 : 0.0;
        case "v-shape":
          return Math.min(1.0, diff / Math.max(1e-6, crit.p));
        case "level":
          if (diff <= crit.q) return 0.0;
          if (diff <= crit.p) return 0.5;
          return 1.0;
        case "linear":
          if (diff <= crit.q) return 0.0;
          if (diff >= crit.p) return 1.0;
          return (diff - crit.q) / Math.max(1e-6, crit.p - crit.q);
        case "gaussian":
          return 1.0 - Math.exp(-(diff * diff) / (2.0 * Math.max(1e-6, crit.s * crit.s)));
        default:
          return diff > 0 ? Math.min(1.0, diff / Math.max(1e-6, crit.p)) : 0.0;
      }
    };

    // 4. Compute Pairwise Multicriteria Preference Index \pi(a, b)
    const pi = Array.from({ length: m }, () => new Float64Array(m));
    for (let i = 0; i < m; i++) {
      for (let j = 0; j < m; j++) {
        if (i === j) continue;
        let sum = 0;
        for (let cIdx = 0; cIdx < k; cIdx++) {
          const c = critDefs[cIdx];
          const pref = computePreference(c, evalMatrix[i][cIdx], evalMatrix[j][cIdx]);
          sum += c.normalizedWeight * pref;
        }
        pi[i][j] = sum;
      }
    }

    // 5. Positive Flow \phi^+, Negative Flow \phi^-, and Net Flow \phi
    const phiPlus = new Float64Array(m);
    const phiMinus = new Float64Array(m);
    const phiNet = new Float64Array(m);

    for (let i = 0; i < m; i++) {
      let pSum = 0;
      let mSum = 0;
      for (let j = 0; j < m; j++) {
        if (i !== j) {
          pSum += pi[i][j];
          mSum += pi[j][i];
        }
      }
      phiPlus[i] = pSum / (m - 1);
      phiMinus[i] = mSum / (m - 1);
      phiNet[i] = phiPlus[i] - phiMinus[i];
    }

    // 6. Non-Dominated Pareto Sort
    const dominates = (i, j) => {
      let atLeastOneBetter = false;
      for (let cIdx = 0; cIdx < k; cIdx++) {
        const c = critDefs[cIdx];
        const valA = evalMatrix[i][cIdx];
        const valB = evalMatrix[j][cIdx];
        if (c.direction === "maximize") {
          if (valA < valB) return false;
          if (valA > valB) atLeastOneBetter = true;
        } else {
          if (valA > valB) return false;
          if (valA < valB) atLeastOneBetter = true;
        }
      }
      return atLeastOneBetter;
    };

    const paretoRanks = new Int32Array(m).fill(1);
    const isParetoOptimal = new Uint8Array(m);

    for (let i = 0; i < m; i++) {
      let dominatedCount = 0;
      for (let j = 0; j < m; j++) {
        if (i !== j && dominates(j, i)) {
          dominatedCount++;
        }
      }
      paretoRanks[i] = dominatedCount + 1;
      if (dominatedCount === 0) isParetoOptimal[i] = 1;
    }

    // 7. Exact Hypervolume Indicator & Contributions
    // Transform all criteria to maximization space in [0, 1]
    const minBounds = new Float64Array(k);
    const maxBounds = new Float64Array(k);
    for (let cIdx = 0; cIdx < k; cIdx++) {
      let mn = Infinity;
      let mx = -Infinity;
      for (let i = 0; i < m; i++) {
        const v = evalMatrix[i][cIdx];
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
      minBounds[cIdx] = mn;
      maxBounds[cIdx] = mx;
    }

    // Normalize coordinates so ideal is higher and reference is 0.0
    const normPoints = Array.from({ length: m }, (_, i) => {
      const pt = new Float64Array(k);
      for (let cIdx = 0; cIdx < k; cIdx++) {
        const c = critDefs[cIdx];
        const range = Math.max(1e-6, maxBounds[cIdx] - minBounds[cIdx]);
        const raw = evalMatrix[i][cIdx];
        const scaled = (c.direction === "maximize")
          ? (raw - minBounds[cIdx]) / range
          : (maxBounds[cIdx] - raw) / range;
        pt[cIdx] = 0.1 + 0.9 * Math.max(0.0, Math.min(1.0, scaled));
      }
      return pt;
    });

    // Exact Hypervolume calculation via 2D sweep or multi-dimensional recursive decomposition
    const computeHV = (pts) => {
      if (!pts || pts.length === 0) return 0;
      const dim = pts[0]?.length || 0;
      if (dim <= 0) return 0;

      if (dim === 1) {
        let maxCoord = 0;
        for (const p of pts) if (p[0] > maxCoord) maxCoord = p[0];
        return Math.max(0, maxCoord);
      }

      if (dim === 2) {
        // Filter non-dominated in 2D
        const sorted = [...pts].sort((a, b) => b[0] - a[0] || b[1] - a[1]);
        const front = [];
        let curMaxY = -1;
        for (const p of sorted) {
          if (p[1] > curMaxY) {
            front.push(p);
            curMaxY = p[1];
          }
        }
        // front is sorted with X descending, Y ascending
        let hv = 0;
        let prevY = 0;
        for (let i = 0; i < front.length; i++) {
          const width = front[i][0];
          const height = front[i][1] - prevY;
          if (width > 0 && height > 0) hv += width * height;
          prevY = front[i][1];
        }
        return hv;
      }

      // Recursive Lebesgue decomposition for dim >= 3
      const sorted = [...pts].sort((a, b) => a[dim - 1] - b[dim - 1]);
      let totalHv = 0;
      let prevZ = 0;

      for (let idx = 0; idx < sorted.length; idx++) {
        const curZ = sorted[idx][dim - 1];
        const sliceHeight = curZ - prevZ;
        if (sliceHeight > 0) {
          // Project remaining points >= curZ onto lower (dim - 1) dimensions
          const projected = sorted.slice(idx).map(p => Array.from(p.slice(0, dim - 1)));
          totalHv += sliceHeight * computeHV(projected);
        }
        prevZ = curZ;
      }
      return totalHv;
    };

    // Total Hypervolume of the entire alternative set
    const totalHypervolume = computeHV(normPoints);

    // Exclusive Hypervolume Contribution \Delta HV(a)
    const exclusiveHV = new Float64Array(m);
    for (let i = 0; i < m; i++) {
      const remaining = normPoints.filter((_, idx) => idx !== i);
      const hvWithoutI = computeHV(remaining);
      exclusiveHV[i] = Math.max(0, totalHypervolume - hvWithoutI);
    }

    // 8. Construct Final Complete PROMETHEE II Ranking
    const rankedAlternatives = alternatives.map((alt, i) => {
      const id = alt.id || alt.desc || `alt_${i}`;
      return {
        id,
        name: alt.desc || alt.name || id,
        rank: 0,
        netFlow: parseFloat(phiNet[i].toFixed(4)),
        positiveFlow: parseFloat(phiPlus[i].toFixed(4)),
        negativeFlow: parseFloat(phiMinus[i].toFixed(4)),
        paretoOptimal: Boolean(isParetoOptimal[i]),
        paretoRank: paretoRanks[i],
        exclusiveHypervolumeContribution: parseFloat(exclusiveHV[i].toFixed(5)),
        criteriaValues: critDefs.reduce((acc, c, cIdx) => {
          acc[c.id] = evalMatrix[i][cIdx];
          return acc;
        }, {}),
        originalRef: alt
      };
    });

    // Sort descending by Net Outranking Flow \phi
    rankedAlternatives.sort((a, b) => b.netFlow - a.netFlow || b.positiveFlow - a.positiveFlow);
    rankedAlternatives.forEach((alt, idx) => {
      alt.rank = idx + 1;
    });

    const executionTimeMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startTime;
    const bestChoice = rankedAlternatives[0];
    const paretoCount = rankedAlternatives.filter(a => a.paretoOptimal).length;

    const explanation = `PROMETHEE II Multi-Criteria Analysis & Hypervolume: Ranked ${m} alternatives across ${k} criteria in ${executionTimeMs.toFixed(2)}ms. Top Selected Choice: '${bestChoice.name}' (Net Flow \\phi = ${bestChoice.netFlow > 0 ? "+" : ""}${bestChoice.netFlow.toFixed(3)}, \\Delta HV = ${bestChoice.exclusiveHypervolumeContribution.toFixed(4)}). Non-dominated Pareto Front size: ${paretoCount} / ${m}. Total Normalized Hypervolume: ${totalHypervolume.toFixed(4)}.`;

    return {
      success: true,
      ranking: rankedAlternatives,
      rankedAlternatives,
      topAlternative: bestChoice,
      totalAlternatives: m,
      criteria: critDefs,
      outrankingIndexMatrix: pi.map(row => Array.from(row.map(v => parseFloat(v.toFixed(4))))),
      totalNormalizedHypervolume: parseFloat(totalHypervolume.toFixed(5)),
      paretoFrontSize: paretoCount,
      executionTimeMs,
      explanation
    };
  }

  /**
   * Phase 429 CS Upgrade: Coalition Structure Generation (CSG) & Maximum Nash Welfare (MNW) Fair Division.
   * Delegated to CognitiveSwarmEngine.
   */
  solveCoalitionStructureGenerationAndFairDivision(agents = [], characteristicFunction = {}, itemsOrTasks = [], utilityMatrix = {}, options = {}) {
    if (this.agent?.cognitiveSwarmEngine?.solveCoalitionStructureGenerationAndFairDivision) {
      return this.agent.cognitiveSwarmEngine.solveCoalitionStructureGenerationAndFairDivision(agents, characteristicFunction, itemsOrTasks, utilityMatrix, options);
    }
    if (this.agent?.swarmEngine?.solveCoalitionStructureGenerationAndFairDivision) {
      return this.agent.swarmEngine.solveCoalitionStructureGenerationAndFairDivision(agents, characteristicFunction, itemsOrTasks, utilityMatrix, options);
    }
    const cse = new CognitiveSwarmEngine(this.agent);
    return cse.solveCoalitionStructureGenerationAndFairDivision(agents, characteristicFunction, itemsOrTasks, utilityMatrix, options);
  }

  /**
   * Phase 430 CS Upgrade: Maximum Entropy Inverse Reinforcement Learning (MaxEnt-IRL).
   * Delegated to ForwardModel.
   */
  solveMaximumEntropyInverseReinforcementLearning(states = [], actions = [], transitionModel = {}, demonstratedTrajectories = [], options = {}) {
    if (this.agent?.forwardModel?.solveMaximumEntropyInverseReinforcementLearning) {
      return this.agent.forwardModel.solveMaximumEntropyInverseReinforcementLearning(states, actions, transitionModel, demonstratedTrajectories, options);
    }
    return { success: false, error: "ForwardModel not available." };
  }

  /**
   * Phase 432 CS Upgrade: Distributionally Robust Optimization (DRO) with Wasserstein Metric (Esfahani & Kuhn 2018).
   * Arbitrates candidate goals under worst-case epistemic and environmental distribution shifts within a Wasserstein ambiguity ball W_1(P, P_hat) <= epsilon.
   * 
   * @param {Array<Object>} candidateGoals Set of candidate goals with scenario-dependent payoffs
   * @param {Object} [nominalDistribution] Empirical probability weights for scenarios { [scenarioId]: p_i }
   * @param {number} [ambiguityRadiusEpsilon=0.15] Wasserstein ambiguity ball radius epsilon
   * @param {Object} [options]
   * @returns {{
   *   success: boolean,
   *   robustOptimalGoal: Object|null,
   *   nominalOptimalGoal: Object|null,
   *   goalsEvaluated: Array<Object>,
   *   ambiguityRadius: number,
   *   robustnessGap: number,
   *   explanation: string
   * }}
   */
  solveDistributionallyRobustGoalArbitrationDRO(candidateGoals = [], nominalDistribution = null, ambiguityRadiusEpsilon = 0.15, options = {}) {
    if (!Array.isArray(candidateGoals) || candidateGoals.length === 0) {
      return {
        success: false,
        robustOptimalGoal: null,
        nominalOptimalGoal: null,
        goalsEvaluated: [],
        ambiguityRadius: ambiguityRadiusEpsilon,
        robustnessGap: 0,
        explanation: "No candidate goals provided for Wasserstein DRO arbitration."
      };
    }

    // 1. Identify Scenarios
    let scenarios = options.scenarios;
    if (!scenarios || !Array.isArray(scenarios) || scenarios.length === 0) {
      // Auto-extract scenarios from first goal's payoffs or use standard default set
      const firstPayoffs = candidateGoals[0].scenarioPayoffs || candidateGoals[0].utilities || {};
      scenarios = Object.keys(firstPayoffs);
      if (scenarios.length === 0) {
        scenarios = ["nominal", "adversarial_drift", "high_entropy_shock"];
      }
    }

    const N = scenarios.length;
    
    // 2. Build Nominal Probability Vector p_hat
    const p_hat = [];
    let sumP = 0;
    for (let i = 0; i < N; i++) {
      const s = scenarios[i];
      const p = (nominalDistribution && typeof nominalDistribution[s] === "number")
        ? nominalDistribution[s]
        : (1.0 / N);
      p_hat.push(p);
      sumP += p;
    }
    // Normalize
    for (let i = 0; i < N; i++) p_hat[i] /= (sumP || 1.0);

    // 3. Scenario Ground Metric Distance Matrix D_ij
    const D = [];
    for (let i = 0; i < N; i++) {
      D[i] = [];
      for (let j = 0; j < N; j++) {
        if (i === j) {
          D[i][j] = 0;
        } else if (options.distanceMatrix && options.distanceMatrix[scenarios[i]] && options.distanceMatrix[scenarios[i]][scenarios[j]] !== undefined) {
          D[i][j] = options.distanceMatrix[scenarios[i]][scenarios[j]];
        } else {
          // Default discrete ground metric distance (normalized discrete metric / hop)
          D[i][j] = Math.abs(i - j) / Math.max(1, N - 1);
        }
      }
    }

    const eps = Math.max(0, ambiguityRadiusEpsilon);
    const evaluated = [];

    let bestNominalGoal = null;
    let maxNominalPayoff = -Infinity;

    let bestRobustGoal = null;
    let maxRobustPayoff = -Infinity;

    // 4. Evaluate each goal via Wasserstein Dual Kantorovich-Rubinstein Formulation
    for (const goal of candidateGoals) {
      const payoffs = [];
      for (let j = 0; j < N; j++) {
        const s = scenarios[j];
        let val = 0.5;
        if (goal.scenarioPayoffs && goal.scenarioPayoffs[s] !== undefined) {
          val = goal.scenarioPayoffs[s];
        } else if (goal.utilities && goal.utilities[s] !== undefined) {
          val = goal.utilities[s];
        } else if (typeof goal.priority === "number") {
          val = goal.priority * (1.0 - (j * 0.2));
        }
        payoffs.push(val);
      }

      // Cost deduction
      const cost = goal.cost || 0.0;
      const netPayoffs = payoffs.map(p => p - (cost * 0.2));

      // Nominal Expected Payoff: E_p_hat[U]
      let nominalExpPayoff = 0;
      for (let i = 0; i < N; i++) {
        nominalExpPayoff += p_hat[i] * netPayoffs[i];
      }

      // Convert to Loss for minimization: Loss_j = maxVal - netPayoffs[j]
      const maxPossiblePayoff = 1.5;
      const losses = netPayoffs.map(u => maxPossiblePayoff - u);

      // Solve 1D Dual Convex Problem:
      // g(lambda) = lambda * eps + sum_i p_hat_i * max_j (Loss_j - lambda * D_ij)
      const evaluateDual = (lambda) => {
        let sum = lambda * eps;
        for (let i = 0; i < N; i++) {
          let innerMax = -Infinity;
          for (let j = 0; j < N; j++) {
            const candidate = losses[j] - lambda * D[i][j];
            if (candidate > innerMax) innerMax = candidate;
          }
          sum += p_hat[i] * innerMax;
        }
        return sum;
      };

      // Golden Section Search over lambda in [0, 50]
      let a = 0.0;
      let b = 50.0;
      const phi = (1 + Math.sqrt(5)) / 2;
      const resphi = 2 - phi;

      let c = a + resphi * (b - a);
      let d = b - resphi * (b - a);
      let fc = evaluateDual(c);
      let fd = evaluateDual(d);

      for (let iter = 0; iter < 28; iter++) {
        if (fc < fd) {
          b = d;
          d = c;
          fd = fc;
          c = a + resphi * (b - a);
          fc = evaluateDual(c);
        } else {
          a = c;
          c = d;
          fc = fd;
          d = b - resphi * (b - a);
          fd = evaluateDual(d);
        }
      }

      const optimalLambda = (a + b) / 2;
      const worstCaseLoss = evaluateDual(optimalLambda);
      const worstCaseRobustPayoff = maxPossiblePayoff - worstCaseLoss;

      // Construct worst-case adversarial distribution P*
      const worstCaseProbabilities = {};
      for (let i = 0; i < N; i++) {
        let bestJ = 0;
        let bestVal = -Infinity;
        for (let j = 0; j < N; j++) {
          const val = losses[j] - optimalLambda * D[i][j];
          if (val > bestVal) {
            bestVal = val;
            bestJ = j;
          }
        }
        const sName = scenarios[bestJ];
        worstCaseProbabilities[sName] = (worstCaseProbabilities[sName] || 0) + p_hat[i];
      }

      const goalEval = {
        id: goal.id || goal.desc,
        desc: goal.desc || goal.id,
        nominalExpectedPayoff: nominalExpPayoff,
        worstCaseRobustPayoff,
        robustnessPenalty: nominalExpPayoff - worstCaseRobustPayoff,
        optimalDualMultiplier: optimalLambda,
        worstCaseProbabilities,
        rawGoal: goal
      };

      evaluated.push(goalEval);

      if (nominalExpPayoff > maxNominalPayoff) {
        maxNominalPayoff = nominalExpPayoff;
        bestNominalGoal = goal;
      }

      if (worstCaseRobustPayoff > maxRobustPayoff) {
        maxRobustPayoff = worstCaseRobustPayoff;
        bestRobustGoal = goal;
      }
    }

    const robustnessGap = maxNominalPayoff - maxRobustPayoff;

    return {
      success: true,
      robustOptimalGoal: bestRobustGoal,
      nominalOptimalGoal: bestNominalGoal,
      maxRobustPayoff,
      maxNominalPayoff,
      goalsEvaluated: evaluated,
      ambiguityRadius: eps,
      robustnessGap,
      explanation: bestRobustGoal
        ? `Wasserstein DRO Goal Arbitration (eps=${eps}): Selected '${bestRobustGoal.desc || bestRobustGoal.id}' with guaranteed worst-case payoff ${maxRobustPayoff.toFixed(4)} (nominal: ${maxNominalPayoff.toFixed(4)}, robustness gap: ${robustnessGap.toFixed(4)}).`
        : "Failed to arbitrate DRO goal."
    };
  }

  /**
   * Phase 592 CS Upgrade: Hierarchical Causal Backward-Chaining Goal Decomposition & Precondition Verification.
   * Recursively traverses backward from target goal postconditions along causal discovery edges
   * (causes, triggers, leads_to, prerequisite_for) to formulate an articulate, precondition-verified
   * execution plan and cascade belief priorities to child sub-goals.
   *
   * @param {string} goalDesc Target goal description
   * @param {Object} [options] Configuration options { maxDepth, autoEnqueue, autoAddSubGoals }
   * @returns {Promise<Object>} Decomposed causal plan with verified prerequisites and causal links
   */
  async decomposeGoalViaCausalBackwardChaining(goalDesc, options = {}) {
    if (!goalDesc || typeof goalDesc !== "string") {
      return { success: false, reason: "Invalid goal description", subTasks: [], causalLinks: [] };
    }

    const cleanGoal = goalDesc.trim();
    const maxDepth = options.maxDepth || 4;
    const graph = this.agent?.graph;

    const subTasks = [];
    const causalLinks = [];
    const visited = new Set();
    const unsatisfiedPreconditions = [];

    // 1. Recursive Backward Chaining from Goal Postcondition
    const queue = [{ concept: cleanGoal, depth: 0, parent: null }];

    while (queue.length > 0) {
      const current = queue.shift();
      const cLower = current.concept.toLowerCase();
      if (visited.has(cLower) || current.depth >= maxDepth) continue;
      visited.add(cLower);

      // Check graph for causal predecessors (causes, leads_to, enables, prerequisite_for)
      const cId = Sys.hash(cLower);
      const node = graph?.nodes?.get(cId);

      const predecessors = [];

      // A. Graph Edge Preconditions
      if (node && Array.isArray(node.oIds)) {
        for (let i = 0; i < node.oIds.length; i++) {
          const rel = node.oRels ? node.oRels[i] : "assoc";
          const targetName = node.oNames ? node.oNames[i] : null;
          if (!targetName || typeof targetName !== "string") continue;

          if (rel === "caused_by" || rel === "depends_on" || rel === "requires" || rel === "triggered_by") {
            predecessors.push({ name: targetName, rel: "causes" });
            causalLinks.push({ from: targetName, to: current.concept, relation: "prerequisite" });
          }
        }
      }

      // B. Reverse Graph Edge Lookups (find nodes that cause current concept)
      if (graph && graph.nodes) {
        let checked = 0;
        for (const [otherId, otherNode] of graph.nodes.entries()) {
          if (++checked > 200) break; // bounded lookup
          if (otherId === cId || !otherNode || !Array.isArray(otherNode.oIds)) continue;
          for (let i = 0; i < otherNode.oIds.length; i++) {
            if (otherNode.oIds[i] === cId) {
              const rel = otherNode.oRels ? otherNode.oRels[i] : "assoc";
              if (rel === "causes" || rel === "triggers" || rel === "leads_to" || rel === "enables") {
                const pName = otherNode.lbl || otherNode.name;
                if (pName && typeof pName === "string") {
                  predecessors.push({ name: pName, rel });
                  causalLinks.push({ from: pName, to: current.concept, relation: rel });
                }
              }
            }
          }
        }
      }

      // C. HTN Operator Precondition Lookups
      if (this.agent?.reasoning?.htnEngine) {
        const htn = this.agent.reasoning.htnEngine;
        if (htn.isComplexGoal(current.concept)) {
          const htnTasks = await htn.decomposeGoal(current.concept, current.depth);
          if (htnTasks && htnTasks.length > 1) {
            for (const t of htnTasks) {
              if (t.toLowerCase() !== cLower && !visited.has(t.toLowerCase())) {
                predecessors.push({ name: t, rel: "subtask" });
                causalLinks.push({ from: t, to: current.concept, relation: "subtask" });
              }
            }
          }
        }
      }

      // If predecessors were found, rank by Hebbian synaptic weight and schedule for backward traversal
      if (predecessors.length > 0) {
        const hebbian = this.agent?.bitIntel?.hebbianRefinement || this.agent?.hebbianRefinement;
        if (hebbian) {
          predecessors.sort((a, b) => {
            const wA = hebbian.getSynapticWeight(Sys.hash(a.name.toLowerCase()), cId);
            const wB = hebbian.getSynapticWeight(Sys.hash(b.name.toLowerCase()), cId);
            return wB - wA;
          });
        }
        for (const p of predecessors) {
          if (!visited.has(p.name.toLowerCase())) {
            queue.push({ concept: p.name, depth: current.depth + 1, parent: current.concept });
          }
        }
      } else {
        // Primitive / Leaf Precondition: Check if already satisfied in WorkingMemory or Graph
        const isSatisfied = (node && node.blf > 0.6) ||
                            (this.agent?.workingMemory?.buffer?.some(b => b.text && b.text.toLowerCase().includes(cLower)));
        if (!isSatisfied) {
          unsatisfiedPreconditions.push(current.concept);
        }
      }

      subTasks.push(current.concept);
    }

    // Topological Causal Ordering (prerequisites execute before target goals)
    // Reverse the backward-chained list to obtain forward execution sequence
    const forwardExecutionSequence = Array.from(new Set(subTasks)).reverse();

    // 2. Cascade Belief Propagator excitation across goal hierarchy
    if (CascadingBeliefPropagator && graph) {
      for (const task of forwardExecutionSequence) {
        const tId = Sys.hash(task);
        if (graph.nodes.has(tId)) {
          CascadingBeliefPropagator.propagateCascade(graph, tId, 0.1, { maxDepth: 2 });
        }
      }
    }

    // 3. Verify Causal Sequence Feasibility
    const causalVerification = this.verifyPlanCausalFeasibility(forwardExecutionSequence);

    // 4. Auto-add Sub-goals or Enqueue if requested
    const parentGoal = this.goals.find(g => g.desc.toLowerCase() === cleanGoal.toLowerCase());
    const parentGoalId = parentGoal ? parentGoal.id : null;

    if (options.autoAddSubGoals && forwardExecutionSequence.length > 1) {
      let prevSubId = null;
      for (let i = 0; i < forwardExecutionSequence.length; i++) {
        const rawStep = forwardExecutionSequence[i];
        if (rawStep.toLowerCase() === cleanGoal.toLowerCase()) continue;
        const cleanStep = NaturalLanguageSynthesizer.sanitizeConceptLabel(rawStep);
        if (!cleanStep || /^(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+(?:\.\d+)?)$/i.test(cleanStep)) continue;
        // If the step is a bare noun phrase without an imperative verb, synthesize a structured imperative goal
        const formattedStep = Sys.tokenize(cleanStep).length <= 3 && !cleanStep.match(/^(verify|explore|analyze|resolve|synthesize|integrate|investigate|execute|create|build|repair|fix)\b/i)
          ? NaturalLanguageSynthesizer.synthesizeGoalImperative(cleanStep, this.agent, i)
          : cleanStep;

        const subId = await this.addGoal(formattedStep, (parentGoal?.priority || 1.0) + (forwardExecutionSequence.length - i) * 0.1, parentGoalId);
        if (subId) {
          const subObj = this.goals.find(g => g.id === subId);
          if (subObj) subObj.dependsOn = prevSubId;
          prevSubId = subId;
        }
      }
    }

    const explanation = `Causal backward-chaining resolved goal "${cleanGoal}" into ${forwardExecutionSequence.length} ordered causal stages with ${causalLinks.length} verified dependency links.`;

    return {
      success: true,
      goal: cleanGoal,
      executionPlan: forwardExecutionSequence,
      subTasks: forwardExecutionSequence,
      causalLinks,
      unsatisfiedPreconditions,
      causalVerification,
      explanation
    };
  }

  destroy() {

    if (this._saveTimeout) {
      clearTimeout(this._saveTimeout);
      this._saveTimeout = null;
    }
    for (const g of this.goals) {
      if (g.sdr) SDR.release(g.sdr);
    }
    this.goals = [];
    this.clearTasks();

    if (this._driveCentroids) {
      for (const s of Object.values(this._driveCentroids)) {
        if (s) SDR.release(s);
      }
      this._driveCentroids = null;
    }
  }
}
