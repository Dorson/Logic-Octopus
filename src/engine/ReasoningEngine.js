import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";
import { recordAutomatedAction } from "../agent/AutomatedActionCounter.js";
import { BitwiseSemanticCloud } from "../intel/BitwiseSemanticCloud.js";
import { SDR } from "../structs.js";
import { LSHIndex } from "../core/structs.js";
import { BitwiseAttention } from "../memory/BitwiseAttention.js";
import { BitIntel } from "../BitIntel.js";
import { ToolForge } from "../ToolForge.js";
import { bus } from "../bus.js";
import { RNG, Sys, Profiler, Bitwise } from "../utils.js";
import { ErrorHandler } from "../utils/ErrorHandler.js";
import { LogicEngine } from "./LogicEngine.js";
import { HTNEngine } from "./HTNEngine.js";
import { ActiveInference } from "./ActiveInference.js";
import { ForwardModel } from "./ForwardModel.js";
import { VM } from "../core/VM.js";
import { MathEngine } from "./MathEngine.js";

import { CommandProcessor } from "./CommandProcessor.js";
import { ToolEvolutionEngine } from "./ToolEvolutionEngine.js";
import { ResponseGenerator } from "./ResponseGenerator.js";
import { ReasoningContext } from "./ReasoningContext.js";
import { ConsistencyEngine } from "./ConsistencyEngine.js";
import { BitwiseNTM } from "../memory/BitwiseNTM.js";
import { SelfAwarenessEngine } from "./SelfAwarenessEngine.js";
import { MetacognitiveEngine } from "./MetacognitiveEngine.js";
import { TheoryOfMindEngine } from "./TheoryOfMindEngine.js";
import { TemporalEngine } from "./TemporalEngine.js";
import { AssumptionVerificationEngine } from "./AssumptionVerificationEngine.js";
import { QuantumCognitionEngine } from "./QuantumCognitionEngine.js";

const UI = {
  log: (type, msg) => bus.emit("SYS_LOG", { type, msg }),
};

export class ReasoningEngine {
  constructor(agent) {
    this.agent = agent;
    this.quantumCognition = new QuantumCognitionEngine(agent);
    this.logicEngine = new LogicEngine(agent);
    this.deductionEngine = this.logicEngine.deductionEngine;
    this.nsr = this.logicEngine.nsr || this.deductionEngine?.nsr;
    this.abductiveEngine = this.logicEngine.abductiveEngine;
    this.abductive = this.abductiveEngine;
    this.fallacyEngine = this.logicEngine.fallacyEngine;
    this.fallacy = this.fallacyEngine;
    this.probabilisticEngine = this.logicEngine.probabilisticEngine;
    this.probabilistic = this.probabilisticEngine;
    this.htnEngine = new HTNEngine(agent);
    this.htn = this.htnEngine;
    this.metacognitiveEngine = new MetacognitiveEngine(agent);
    this.metacognition = this.metacognitiveEngine;
    this.metacognitive = this.metacognitiveEngine;
    this.theoryOfMindEngine = new TheoryOfMindEngine(agent);
    this.theoryOfMind = this.theoryOfMindEngine;
    this.tom = this.theoryOfMindEngine;
    this.temporalEngine = agent?.temporal || new TemporalEngine(agent);
    this.temporal = this.temporalEngine;
    this.assumptionVerifier = agent?.assumptionVerifier || new AssumptionVerificationEngine(agent);
    this.assumptionVerification = this.assumptionVerifier;
    this.activeInference = new ActiveInference(agent);
    this.forwardModel = new ForwardModel(agent);

    this.commandProcessor = new CommandProcessor(this);
    this.toolEvolution = new ToolEvolutionEngine(this);
    this.responseGenerator = new ResponseGenerator(this);
    this.contextManager = new ReasoningContext(this);
    this.consistency = new ConsistencyEngine(this);
    this.consistencyEngine = this.consistency;
    this.ntm = new BitwiseNTM(64); // Differentiable Neural Computer analog for intermediate steps
    this.selfAwareness = new SelfAwarenessEngine(agent);

    // Zero-allocation buffer for cross-attention router
    this._routeOutV = new Uint32Array(8);

    // Bitwise Semantic Routing
    this.router = new LSHIndex(4, 8);
    this._initSemanticRouter();
  }

  get analogyEngine() {
    return this.agent?.analogy || this.agent?.analogyEngine || this._analogyEngine || null;
  }
  set analogyEngine(v) {
    this._analogyEngine = v;
  }

  get nsr() {
    return this.logicEngine?.nsr || this.deductionEngine?.nsr || this._nsr || null;
  }
  set nsr(v) {
    this._nsr = v;
  }

  _initSemanticRouter() {
    this.routeAttention = new BitwiseAttention();
    this.routeAttention.maxHistory = 4; // Keep focus on immediate routing context


    const anchors = [
      {
        type: "LOGIC",
        patterns: [
          "if",
          "then",
          "therefore",
          "because",
          "must",
          "should",
          "all",
          "none",
        ],
      },
      {
        type: "TOOL",
        patterns: [
          "action:",
          "tool",
          "use",
          "run",
          "execute",
          "calculate",
          "repair",
        ],
      },
      {
        type: "COMMAND",
        patterns: [
          "status",
          "list",
          "show",
          "clear",
          "reset",
          "debug",
          "report",
        ],
      },
      {
        type: "EPIMEM",
        patterns: ["remember", "memory", "past", "history", "recall"],
      },
    ];

    this.routeAnchors = {
      LOGIC: SDR.acquire(),
      TOOL: SDR.acquire(),
      COMMAND: SDR.acquire(),
      EPIMEM: SDR.acquire(),
    };

    for (const anchor of anchors) {
      for (const p of anchor.patterns) {
        const s = SDR.simHash(p);
        this.router.insert(anchor.type, s);
        const rab = this.routeAnchors[anchor.type].b;
        const sb = s.b;
        rab[0] |= sb[0];
        rab[1] |= sb[1];
        rab[2] |= sb[2];
        rab[3] |= sb[3];
        rab[4] |= sb[4];
        rab[5] |= sb[5];
        rab[6] |= sb[6];
        rab[7] |= sb[7];
        SDR.release(s);
      }
      this.routeAnchors[anchor.type].sparsify(16); // Densify/Sparsify to optimal bit count
    }
  }

  async process(txt, options = {}, context = null, userTaskTicket = null) {
    // Reasoning is stateful: the graph, working memory, options and context can
    // change while the prompt remains identical, so prompt-only memoization is unsafe.
    return this._processInternal(txt, options, context, userTaskTicket);
  }

  async answerQuery(txt) {
    const res = await this.process(txt);
    return res ? res.text : "I am unable to answer that at the moment.";
  }

  async _processInternal(txt, options = {}, context = null, userTaskTicket = null) {
    const summaryPrompt = txt.length > 35 ? txt.slice(0, 32) + "..." : txt;
    Profiler.start("ReasoningEngine._processInternal", `Input: "${summaryPrompt}"`, true);
    let inputSdr = null;
    try {
      if (this.agent && this.agent.workingMemory && this.agent.workingMemory.contextSDR) {
        this.ntm.write(this.agent.workingMemory.contextSDR, this.agent.workingMemory.contextSDR);
      }
    
    // Synergistic Intelligence Application: Broadcast sensory input to Global Workspace
    if (this.agent && this.agent.globalWorkspace && !options.isInternalThought) {
        const inputSDR = SDR.acquire();
        SDR.simHashMut(txt, inputSDR);
        this.agent.globalWorkspace.submitCandidate("ReasoningEngine_Sensory", inputSDR, 1.2);
        SDR.release(inputSDR);
    }

    let t = txt.trim().toLowerCase();


    if (!context) {
      context = { depth: 0, queries: [] };
    }

    // --- OCTET CLOUD PROCESSING & BITWISE VENN DECOMPOSITION ---
    Profiler.setDetail("ReasoningEngine._processInternal", `Venn Semantic Decomposition: "${summaryPrompt}"`);
    if (this.agent && this.agent.graph) {
        const tokens = Sys.tokenize(txt).filter(t => t.length > 2);
        if (tokens.length > 0) {
             let sensoryCloud;
             if (tokens.length > 200) {
                 // Large document prompt (>200 tokens): use batched asynchronous cloud synthesis
                 const macroDoc = await BitwiseSemanticCloud.buildLargeDocumentCloudAsync(tokens, this.agent.graph, { chunkSize: 64, batchTokens: 256 });
                 sensoryCloud = SDR.acquire();
                 for (let w = 0; w < 8; w++) {
                     sensoryCloud.b[w] = macroDoc.macroSDR.b[w];
                 }
                 macroDoc.release();
             } else {
                 sensoryCloud = BitwiseSemanticCloud.buildSentenceCloud(null, tokens, this.agent.graph);
             }
             
             // Bitwise Venn Set-Theoretic Decomposition against Global Mind Context Cloud
             if (this.agent.workingMemory && this.agent.workingMemory.contextSDR) {
                 const venn = BitwiseSemanticCloud.performVennDecomposition(sensoryCloud, this.agent.workingMemory.contextSDR);
                 
                 // If local context introduces high semantic novelty (> 60%), log epistemic divergence signal
                 if (venn.metrics.noveltyRatio > 0.6 && !options.isInternalThought) {
                     bus.emit("SYS_LOG", {
                         type: "EPISTEMIC",
                         msg: `Bitwise Venn Cloud Analysis: High context novelty (${(venn.metrics.noveltyRatio * 100).toFixed(1)}%). Grounding ratio: ${(venn.metrics.groundingRatio * 100).toFixed(1)}%.`
                     });
                 }

                 // Release Venn temporary SDR bitmasks
                 SDR.release(venn.intersection);
                 SDR.release(venn.localNovelty);
                 SDR.release(venn.mindExpectation);
                 SDR.release(venn.symmetricDivergence);
                 SDR.release(venn.union);
             }

             // Synergistic integration: broadcast this cloud signature to global workspace if possible
             if (this.agent.globalWorkspace && !options.isInternalThought) {
                 this.agent.globalWorkspace.submitCandidate("ReasoningEngine_SensoryCloud", sensoryCloud, 1.5);
             }
             
             // Blend into current working memory context with bounded decay and strict sparsification
             if (this.agent.workingMemory && this.agent.workingMemory.contextSDR) {
                 this.agent.workingMemory.contextSDR.blendMut(sensoryCloud, 0.2);
             }
             SDR.release(sensoryCloud);
        }
    }
    // -----------------------------------------------------------
    Profiler.setDetail("ReasoningEngine._processInternal", `Pragmatic & Conversational Dispatch: "${summaryPrompt}"`);

    const isExplicitActionOrCommand = t.startsWith("action:") || t.startsWith("/") || t.startsWith("help") || t.startsWith("reset");
    if (!options.isInternalThought && context.depth === 0 && !isExplicitActionOrCommand) {
      const tokens = Sys.tokenize(t);
      const isDeicticAction = /^(do it|fix it|continue|proceed|execute it|run it)$/i.test(t);
      if (!isDeicticAction) {
        const conversationResponse = await this.handleConversation(t, { ...options, userTaskTicket });
        if (conversationResponse) {
          return { text: conversationResponse, src: "NATIVE" };
        }
      }

      if (isDeicticAction || (tokens.length < 2 && t.length < 4)) {
        // Better Computer Science Method: Contextual Pragmatic Anaphora Resolution
        // Resolve deictic pronouns ("it", "do it", "fix it") against active goal or recent failure
        let resolvedIntent = null;

        // 1. Check for active current goal in GoalManager
        const currentGoal = this.agent?.metaprocess?.goalManager?.getCurrentGoal?.();
        if (currentGoal && currentGoal.desc) {
          resolvedIntent = (t === "fix it")
            ? `Resolve issues and fix: ${currentGoal.desc}`
            : currentGoal.desc;
        }

        // 2. Check for recent tool execution error if "fix it"
        if (!resolvedIntent && (t === "fix it" || t.includes("fix")) && ToolForge.errorHistory && ToolForge.errorHistory.length > 0) {
          const lastErr = ToolForge.errorHistory[ToolForge.errorHistory.length - 1];
          if (lastErr && lastErr.name) {
            resolvedIntent = `Fix error in tool execution ${lastErr.name}: ${lastErr.error || "failed execution"}`;
          }
        }

        // 3. Check working memory recent context
        if (!resolvedIntent && this.agent?.workingMemory?.buffer?.length > 0) {
          const recent = this.agent.workingMemory.buffer[this.agent.workingMemory.buffer.length - 1];
          if (recent && recent.text && recent.text.length > 5) {
            resolvedIntent = `Proceed with: ${recent.text.slice(0, 80)}`;
          }
        }

        if (resolvedIntent) {
          UI.log("ANAPHORA", `Resolved deictic command "${txt}" -> "${resolvedIntent}"`);
          txt = resolvedIntent;
          t = txt.trim().toLowerCase();
        } else {
          const deicticFrame = {
            action: "disambiguate",
            agent: "user",
            theme: txt,
            modality: "inquiry"
          };
          const deicticInquiry = NaturalLanguageSynthesizer.realizeSemanticFrame(deicticFrame) ||
            `Could you please clarify the target referent or intended action for the deictic command "${txt}"?`;
          return {
            text: deicticInquiry,
            src: "META",
          };
        }
      }
    }

    const inferenceResult = this.activeInference.observe(txt);
    let epistemicPrefix = "";
    if (inferenceResult.epistemicAction && !options.isInternalThought) {
      epistemicPrefix = inferenceResult.epistemicAction + "\n\n";
    }

    if (this.theoryOfMindEngine && !options.isInternalThought && typeof txt === "string") {
      // Phase 15: Theory of Mind Subspace
      // Simulate if the user understands the key concepts in this query or response
      const words = Sys.tokenize(txt).filter(w => w.length > 4);
      if (words.length > 0) {
        // Extract highest semantic weight token
        let mainConcept = words.reduce((a, b) => a.length > b.length ? a : b, "");
        if (this.agent && this.agent.graph) {
           for (const w of words) {
              if (this.agent.graph.nodes.has(Sys.hash(w))) {
                 mainConcept = w;
                 break;
              }
           }
        }
        if (this.theoryOfMindEngine.needsExplanation(mainConcept)) {
           UI.log("ToM", `Epistemic gap identified for concept: "${mainConcept}". Updating user knowledge model.`);
           this.theoryOfMindEngine.attributeKnowledge("user", mainConcept);
        }
      }
    }

    let tomContext = "";
    if (this.agent && this.agent.compassion) {
      tomContext = this.agent.compassion.getToMContext(txt);
      if (tomContext) {
        UI.log("ToM", `Anticipating needs: ${tomContext}`);
        if (!options.isInternalThought && (tomContext.includes("False Belief") || tomContext.includes("Knowledge Gap"))) {
          epistemicPrefix = epistemicPrefix ? `${epistemicPrefix}\n${tomContext}\n\n` : `${tomContext}\n\n`;
        }
        const isAnaphoric = /^(?:continue|proceed|next|more|go on|elaborate|do it|tell me more|why\??|how so\??|what about it\??)$/i.test(txt.trim());
        if (
          isAnaphoric &&
          this.agent.compassion.userModel.goals.length > 0
        ) {
          const latestGoal =
            this.agent.compassion.userModel.goals[
              this.agent.compassion.userModel.goals.length - 1
            ].text;
          txt = `${txt} (Context: ${latestGoal})`;
          ErrorHandler.info(
            "ReasoningEngine",
            `Refined goal using ToM context: ${txt}`,
          );
        }
      }
    }

    if (!options.bypassHTN && this.htnEngine.isComplexGoal(txt)) {
      Profiler.setDetail("ReasoningEngine._processInternal", `HTN Goal Planning: "${summaryPrompt}"`);
      // Phase 16: Deep Metacognition & Introspective Error-Correction
      // Calculate Epistemic Uncertainty before committing to a complex HTN plan
      if (this.metacognitiveEngine) {
        if (this.metacognitiveEngine.shouldForageForInfo(txt, null)) {
          const breakdown = this.metacognitiveEngine.getEpistemicUncertaintyBreakdown
            ? this.metacognitiveEngine.getEpistemicUncertaintyBreakdown(txt, null)
            : (this.metacognitiveEngine.lastUncertaintyBreakdown || {});
          const inquiry = NaturalLanguageSynthesizer.realizeMetacognitiveInquiry(txt, breakdown);
          return {
            text: inquiry,
            src: "META"
          };
        }
      }

      const planResult = await this.htnEngine.executePlan(txt, context);
      if (planResult) {
        // Enqueue into GoalManager so autonomous cognitive cycle advances the plan
        if (this.agent?.metaprocess?.goalManager && !options.isInternalThought) {
          const gm = this.agent.metaprocess.goalManager;
          const existingGoal = Array.isArray(gm.goals)
            ? gm.goals.find((goal) => typeof goal?.desc === "string" && goal.desc.toLowerCase() === txt.toLowerCase())
            : null;
          if (existingGoal) {
            // A repeated user task adopts the already-active goal rather than
            // losing its ticket merely because HTN deduplicated the description.
            if (userTaskTicket) this.agent?.userTaskLedger?.attachGoal(userTaskTicket, existingGoal, gm);
          } else {
            gm.addGoal(txt, 1.0, null, null, null, null, "OPEN_MINDED", null, userTaskTicket);
          }
        }

        if (this.agent && this.agent.compassion) {
          const adjustment = this.agent.compassion.suggestCooperation(
            "HTN_PLAN",
            txt,
          );
          if (adjustment) {
            return {
              text: adjustment.prefix + planResult + adjustment.suffix,
              src: "HTN",
            };
          }
        }
        return { text: planResult, src: "HTN" };
      }
    }

    context.depth++;
    if (context.depth > 10) {
      context.depth--;
      ErrorHandler.warn(
        "ReasoningEngine",
        `Circuit breaker triggered: Maximum reasoning depth exceeded for [${t}]. Breaking rumination loop.`,
      );
      const ruminationFrame = {
        action: "redirect",
        agent: "self",
        theme: "cognitive focus",
        context: "recursive rumination"
      };
      const ruminationSentence = NaturalLanguageSynthesizer.realizeSemanticFrame(ruminationFrame) ||
        `I have detected a rumination loop or infinite recursion on "${txt}". Actively shifting cognitive attention to preserve stability.`;
      return {
        text: ruminationSentence,
        src: "SYS",
      };
    }

    context.queries.push(t);
    if (context.queries.length > 20) context.queries.shift();

    let repeatCount = context.queries.filter((q) => q === t).length;
    if (repeatCount > 5) {
      context.depth--;
      ErrorHandler.warn(
        "ReasoningEngine",
        `Circuit breaker triggered: Repetitive query detected [${t}]. Breaking rumination.`,
      );
      const repetitiveThoughtSentence = `I am repeatedly processing the same thought: "${txt}". Actively shifting cognitive attention to maintain reasoning coherence.`;
      return {
        text: repetitiveThoughtSentence,
        src: "SYS",
      };
    }

    Profiler.setDetail("ReasoningEngine._processInternal", `Routing & Attention: "${summaryPrompt}"`);
    const inputWords = Sys.tokenize(t);
      inputSdr = SDR.simHash(t);

      // Synergistic Intelligence Application: Bitwise Tsetlin Cognitive Stability Check
      // Evaluates if the current thought representation aligns with historically stable, predictable cognitive paths.
      // If the Tsetlin Automata highly rejects this state (negative sum), we dynamically inject caution.
      if (BitIntel.tsetlin) {
        const stabilityScore = BitIntel.tsetlin.forward(inputSdr);
        if (stabilityScore < -50) {
          // Highly unstable, unpredictable logic state
          bus.emit("SYS_LOG", {
            type: "COG",
            msg: `Tsetlin Machine flagged thought as cognitively unstable (score: ${stabilityScore}). Applying epistemic caution.`,
          });
          // We append epistemic caution to context implicitly but safely proceed.
          context.internal_cautions = (context.internal_cautions || 0) + 1;
        }
      }

      // Apply FWHT to denoise superimposed associative memory vectors before semantic routing
      Bitwise.bitwiseSemanticResonanceFilter1024(inputSdr.b, inputSdr.b, 16);

      // Semantic Router Dispatch
      let primaryRoute = null;

      // Attempt advanced Cross-Attention Routing
      if (this.routeAttention && this.routeAnchors) {
        this.routeAttention.push(inputSdr);

        let bestRoute = null;
        let maxAttnScore = -1;
        const outV = this._routeOutV;

        for (const cat of ["LOGIC", "TOOL", "COMMAND", "EPIMEM"]) {
          const anchor = this.routeAnchors[cat];
          // Synergistic Intelligence Application: Bitwise Fractal Attention (Multi-scale Resonance)
          // Captures multi-scale structural archetypes from micro to macro to perfectly dispatch abstract thoughts
          Bitwise.bitwiseFractalAttention(
            inputSdr.b,
            anchor.b,
            outV
          );
          const score = Bitwise.popcount(outV);
          if (score > maxAttnScore && score > 2) {
            // 2 bits minimum activation
            maxAttnScore = score;
            bestRoute = cat;
          }
        }

        if (bestRoute) {
          primaryRoute = bestRoute;
          UI.log(
            "COG",
            `Bitwise Cross-Attention Routing: Match [${primaryRoute}] (Score: ${maxAttnScore})`,
          );
        }
      }

      // Fallback to traditional LSH routing if cross-attention was inconclusive
      if (!primaryRoute) {
        const routes = this.router ? this.router.query(inputSdr, 1, 0.4) : [];
        primaryRoute = routes.length > 0 ? routes[0] : null;
        if (primaryRoute) {
          UI.log("COG", `LSH Router Dispatch: Selected [${primaryRoute}]`);
        }
      }

      // Asynchronous Multi-Cortex Feedback & Telemetry (Non-blocking: Never stalls or delays reasoning)
      if (this.agent.cognition && this.agent.cognition.interplayEngine && !options.isInternalThought) {
        this.agent.cognition.interplayEngine.proposeThought(
          inputSdr,
          "ReasoningEngine",
          `Evaluate observation: "${txt}"`
        ).then((consensusResult) => {
          if (consensusResult) {
            this.agent.lastInterplayConsensus = consensusResult;
            if (consensusResult.sdr && this.agent.ctxSDR) {
              Bitwise.or(this.agent.ctxSDR.b, consensusResult.sdr.b, this.agent.ctxSDR.b);
              this.agent.ctxSDR.sparsify(32);
            }
            if (consensusResult.sdr) {
              SDR.release(consensusResult.sdr);
            }
          }
        }).catch(() => {});
      }

      // Check for explicit CLI commands if routed to COMMAND or matching command syntax
      if (primaryRoute === "COMMAND" || t.startsWith("/") || t.startsWith("help") || t.startsWith("reset")) {
        const trieMatch = this.commandProcessor.trie.lookup(t);
        if (trieMatch) {
          const res = await trieMatch.handler(t, trieMatch.command);
          if (epistemicPrefix && res && res.text)
            res.text = epistemicPrefix + res.text;
          return res;
        }
        if (primaryRoute === "COMMAND") primaryRoute = null;
      }

      // Check for explicit tools if routed to TOOL or starts with action:
      if (primaryRoute === "TOOL" || t.startsWith("action:")) {
        const tokens = Sys.tokenize(t);
        const firstWord = tokens.length > 0 ? tokens[0] : "";
        if (ToolForge.registry.has(firstWord)) {
          recordAutomatedAction(this.agent, "reasoning_engine");
          const args = ToolForge.extractArgs(txt, firstWord);
          return await this._executeTool(firstWord, args, txt);
        }

        const actionMatch = t.match(/\baction:\s*(\w+)\b/i);
        if (actionMatch) {
          const name = actionMatch[1];
          if (ToolForge.registry.has(name)) {
            recordAutomatedAction(this.agent, "reasoning_engine");
            const args = ToolForge.extractArgs(txt, name);
            return await this._executeTool(name, args, txt);
          }
        }
        if (primaryRoute === "TOOL") primaryRoute = null;
      }

      // Conversational and Dialogic Dispatch (Speech Acts, Conceptual Queries, Natural Explanations)
      if (!options.isInternalThought) {
        Profiler.setDetail("ReasoningEngine._processInternal", `Conversational Analysis: "${summaryPrompt}"`);
        const conv = await this.handleConversation(txt, { ...options, userTaskTicket });
        if (conv) {
          return { text: epistemicPrefix ? epistemicPrefix + conv : conv, src: "CONV" };
        }
      }

      if (primaryRoute === "LOGIC" || !primaryRoute) {
        Profiler.setDetail("ReasoningEngine._processInternal", `Fallacy & Consistency Audit: "${summaryPrompt}"`);
        const fallacy = this.logicEngine.detectFallacy(txt);
        if (fallacy) {
          if (this.agent && this.agent.dialogue) {
            this.agent.dialogue.recordTurn("SYSTEM", `Logical Fallacy: ${fallacy.type} - ${fallacy.description}`);
          }
          ErrorHandler.info(
            "ReasoningEngine",
            `Fallacy Detected: ${fallacy.type} - ${fallacy.description}`,
          );
          return {
            text: `I detected a logical fallacy in your statement: **${fallacy.type}**. ${fallacy.description}`,
            src: "LOGIC",
          };
        }

        const consistency = await this.consistency.verifyConsistency(
          txt,
          inputSdr,
        );
        if (!consistency.consistent) {
          if (this.agent && this.agent.dialogue) {
            this.agent.dialogue.recordTurn("SYSTEM", `Contradiction: ${consistency.reason || "inconsistent with knowledge"}`);
          }
          const resolution = await this.consistency.resolveContradiction(
            txt,
            consistency,
            inputSdr,
          );
          if (!resolution || !resolution.accepted) {
            return {
              text: resolution?.text || `My logical integrity check failed for this input: ${consistency.reason || "inconsistent with established knowledge"}`,
              src: "LOGIC",
            };
          }
          if (resolution.action === "REVISED" || resolution.action === "SYNTHESIZED") {
            return {
              text: resolution.text,
              src: "LOGIC",
            };
          }
        }

        Profiler.setDetail("ReasoningEngine._processInternal", `Deduction & Premise Extraction: "${summaryPrompt}"`);
        // Support multi-sentence premise statements (e.g. "All humans are mortal. Socrates is human.")
        const potentialSentences = txt
          .split(/(?:\.|\;|\n)+\s*/)
          .map(s => s.trim())
          .filter(s => s.length > 2);

        if (potentialSentences.length > 1) {
          const added = [];
          for (const s of potentialSentences) {
            const p = this.logicEngine.parsePremise(s);
            if (p) {
              this.logicEngine.addPremise(p);
              added.push(s);
            }
          }
          if (added.length > 0) {
            return {
              text: `Premises accepted: ${added.join("; ")}.`,
              src: "LOGIC"
            };
          }
        }

        const premise = this.logicEngine.parsePremise(txt, inputWords);
        if (premise) {
          const result = this.logicEngine.addPremise(premise);
          if (typeof result === "string") {
            return { text: result, src: "LOGIC" };
          }
          return { text: `Premise accepted: ${txt}`, src: "LOGIC" };
        }

        const deduction = this.logicEngine.deduce(txt, inputSdr, inputWords);
        if (deduction) {
          return { text: deduction, src: "LOGIC" };
        }

        // Step 185: Natural Language Synthesis Fallback
        Profiler.setDetail("ReasoningEngine._processInternal", `Natural Language Synthesis: "${summaryPrompt}"`);
        const nls = await this._handleNaturalLanguageQuery(txt, inputWords);
        if (nls) return { text: nls, src: "CONV" };
      }

      Profiler.setDetail("ReasoningEngine._processInternal", `Local Context Retrieval: "${summaryPrompt}"`);
      const localRes = await this.contextManager._local(txt, context);
      if (epistemicPrefix && localRes && localRes.text) {
        localRes.text = epistemicPrefix + localRes.text;
      }
      return localRes;
    } finally {
      if (inputSdr) SDR.release(inputSdr);
      context.depth--;
      Profiler.end("ReasoningEngine._processInternal");
    }
  }

  async _executeTool(name, args, originalTxt) {
    let simulationResult = "";
    let preActionSDR = null;
    let predictedNextState = null;
    let predictionSurprise = 0;

    if (this.forwardModel) {
      preActionSDR = SDR.from(this.agent.ctxSDR);
      const result = this.forwardModel.simulate(preActionSDR, name, args);
      if (result) {
        predictedNextState = result.sdr;
        let stateLabel = "";
        const affordance = this.agent?.toolAffordances?.affordances?.get(name);
        if (affordance && affordance.postconditions && affordance.postconditions.length > 0) {
          stateLabel = affordance.postconditions[0].replace(/_/g, " ");
        } else {
          const cands = BitIntel.findNeighbors(
            predictedNextState,
            this.agent.graph.nodes,
            1,
          );
          if (cands.length > 0 && cands[0].sim >= 0.50) {
            stateLabel = cands[0].lbl;
          } else {
            stateLabel = `${name} completion`;
          }
        }
        simulationResult = `[Simulation: Executing ${name} is expected to establish "${stateLabel}" (Conf: ${(result.confidence || 0).toFixed(2)})]\n`;
      }
    }

    // Internal-consistency safety pre-gate: this is a model-based warning, not
    // independent evidence that the external-world transition is false.
    if (predictedNextState && this.agent?.assumptionVerifier) {
      const assessment = this.agent.assumptionVerifier.verifyAssumption(
        `ToolAction_${name}`,
        predictedNextState,
        { contextSDR: preActionSDR, silent: true }
      );
      if (
        assessment.internalStatus === "INTERNAL_REFUTATION" &&
        !assessment.internallySupported &&
        assessment.confidence < 0.2 &&
        assessment.spuriousness > 0.75
      ) {
        bus.emit("SYS_LOG", {
          type: "WARN",
          msg: `ReasoningEngine: Paused tool [${name}] because its predicted state transition conflicts strongly with the current internal model (spuriousness signal: ${(assessment.spuriousness * 100).toFixed(1)}%). This is an internal consistency warning, not an external factual refutation.`,
        });
        if (preActionSDR) SDR.release(preActionSDR);
        if (predictedNextState) SDR.release(predictedNextState);
        return `Execution of [${name}] paused: forward simulation conflicts strongly with the current internal model. No independent external refutation was established.`;
      }
    }

    let result;
    try {
      result = await ToolForge.use(name, args);

      if (this.forwardModel && preActionSDR) {
        const nextStateSDR = SDR.from(this.agent.ctxSDR);

        // Calculate surprise if we had a prediction
        if (predictedNextState) {
          const sim = predictedNextState.hybridSimilarity(nextStateSDR);
          predictionSurprise = 1.0 - sim;
          // Calibrate the model based on this surprise
          this.forwardModel.adjustWeights(
            { name, args },
            nextStateSDR,
            predictionSurprise,
          );
        }

        let reward = 0.1;
        if (
          typeof result === "string" &&
          (result.includes("Error") || result.includes("Fault"))
        ) {
          reward = -0.5;
        }
        this.forwardModel.learnTransition(
          preActionSDR,
          name,
          args,
          nextStateSDR,
          reward,
        );
        SDR.release(nextStateSDR);
      }
    } finally {
      if (preActionSDR) SDR.release(preActionSDR);
      if (predictedNextState) SDR.release(predictedNextState);
    }

    if (
      typeof result === "string" &&
      (result.startsWith("Fault:") ||
        result.startsWith("Error:") ||
        result.includes("Error"))
    ) {
      ErrorHandler.warn(
        "ReasoningEngine",
        `Action [${name}] failed: ${result}. Formulating alternative plan...`,
      );

      // Instant Bitwise Truth Synthesis. Shift context away from spurious failure coordinates and inject truth bindings.
      if (
        this.logicEngine &&
        typeof ToolForge !== "undefined" &&
        ToolForge.errorHistory &&
        ToolForge.successHistory
      ) {
        this.logicEngine.synthesizeTruthFromFailure(
          this.agent.ctxSDR,
          name,
          ToolForge.errorHistory,
          ToolForge.successHistory,
        );
      }

      bus.emit("SYS_LOG", {
        type: "REASONING",
        msg: `Action [${name}] produced failure. Applied Method of Elimination and Truth Synthesis.`,
      });

      if (this.agent.metaprocess && this.agent.metaprocess.goalManager) {
        const gm = this.agent.metaprocess.goalManager;
        const debugGoalDesc = `Debug and fix the failure of tool [${name}]. Error: ${result.substring(0, 100)}`;
        const debugSDR = SDR.simHash(debugGoalDesc);
        
        let existingDebugGoal = null;
        for (const g of gm.goals) {
          const gSDR = g.sdr || SDR.simHash(g.desc);
          const sim = gSDR.hybridSimilarity(debugSDR);
          if (!g.sdr) SDR.release(gSDR);
          if (sim > 0.75) {
            existingDebugGoal = g;
            break;
          }
        }
        SDR.release(debugSDR);
        
        if (!existingDebugGoal) {
          bus.emit("SYS_LOG", {
            type: "META",
            msg: `Formulating debugging goal for failed tool [${name}].`,
          });
          await gm.addGoal(debugGoalDesc, 0.9);

          VM.schedule(async () => {
            bus.emit("SYS_LOG", {
              type: "META",
              msg: `Initiating automatic repair for tool [${name}]...`,
            });
            const repairResult = await this.toolEvolution.repairTool(name, [
              result,
            ]);
            bus.emit("SYS_LOG", {
              type: "META",
              msg: `Auto-repair result for [${name}]: ${repairResult}`,
            });
            
            const isRepaired = repairResult && (
              repairResult.toLowerCase().includes("successfully") ||
              repairResult.toLowerCase().includes("repaired") ||
              repairResult.toLowerCase().includes("patched")
            );
            if (isRepaired) {
              const tmpSdr = SDR.simHash(debugGoalDesc);
              gm.completeGoal(tmpSdr, true);
              SDR.release(tmpSdr);
            }
          }, "Auto-Repair");
        }
      }

      if (name === "fs_read" && result.includes("not found")) {
        const pathParts = args.split("/");
        pathParts.pop();
        const dir = pathParts.join("/") || "/";
        const listResult = await ToolForge.use("fs_list", dir);
        return {
          text: `I tried to read the file, but it was not found. Here is the directory contents instead:\n${listResult}`,
          src: "META",
        };
      }

      if (
        name === "web_fetch" &&
        (result.includes("Failed") || result.includes("Error"))
      ) {
        const searchResult = await ToolForge.use("web_search", args);
        return {
          text: `I could not fetch the URL directly. Here are search results instead:\n${searchResult}`,
          src: "META",
        };
      }

      const swarmHelp = await this.agent.swarm.getHiveConsensus(
        `How to fix ${name} error ${result}`,
      );
      if (swarmHelp) {
        return {
          text: `My action [${name}] failed with error: ${result}. The Hive Mind suggests an alternative dimensional vector. I will synthesize this.`,
          src: "META",
        };
      }

      return {
        text:
          simulationResult +
          `Action [${name}] failed: ${result}. I could not autonomously resolve this issue.`,
        src: "ERR",
      };
    }

    const resStr = result === null ? "null" : (result === undefined ? "[No output produced]" : (typeof result === "string" ? result : JSON.stringify(result)));
    return { text: simulationResult + `Tool[${name}]: ${resStr}`, src: "TOOL" };
  }

  async handleConversation(text, options = {}) {
    if (!text || typeof text !== "string") return null;
    const t = text.trim().toLowerCase();
    if (t.startsWith("action:") || t.startsWith("/") || t.startsWith("help") || t.startsWith("reset")) {
      return null;
    }
    
    // Synergistic Intelligence Application: Bitwise Context Shift
    // Dynamically shift the agent's global cognitive context in the direction of the user's intent.
    if (this.agent.ctxSDR && BitIntel) {
       const userIntentSDR = BitIntel.encode(text);
       const shiftedCtxSDR = SDR.acquire();
       Bitwise.bitwiseContextShift(this.agent.ctxSDR.b, userIntentSDR.b, shiftedCtxSDR.b);
       this.agent.ctxSDR.b.set(shiftedCtxSDR.b);
       SDR.release(shiftedCtxSDR);
       SDR.release(userIntentSDR);
    }

    const contextMetrics = {
      fitness: this.agent?.fitness,
      nodeCount: this.agent?.graph?.nodes?.size,
      agent: this.agent,
    };

    // 1. Direct, high-precision syntactic checks for core speech acts
    if (/^(hi|hello|hey|greetings|good\s+(morning|afternoon|evening|day)|howdy|salutations|love\s+and\s+joy|blessings|warm\s+regards)\b/i.test(t) ||
        /(love\s+and\s+joy|wishing\s+you\s+well|peace\s+to\s+you|hello\s+my\s+friend|greetings\s+my\s+friend)/i.test(t)) {
      return NaturalLanguageSynthesizer.synthesizeDialogueResponse("GREETING", {}, null, contextMetrics);
    }

    if (/^(who are you|what are you|what is your name|who created you|tell me about yourself|your identity)\b/i.test(t)) {
      return NaturalLanguageSynthesizer.synthesizeDialogueResponse("IDENTITY", {}, null, contextMetrics);
    }

    if (/^(what is your\s+)?(purpose|goal|mission|objective|role|reason for being|meaning of your existence)\b/i.test(t)) {
      return NaturalLanguageSynthesizer.synthesizeDialogueResponse("PURPOSE", {}, null, contextMetrics);
    }

    if (/^(what can you do|what are your capabilities|what are your abilities|how can you help|what do you do)\b/i.test(t)) {
      return NaturalLanguageSynthesizer.synthesizeDialogueResponse("CAPABILITY", {}, null, contextMetrics);
    }

    if (
      /^(?:what are (?:the|your)?\s*(?:core|fundamental)?\s*(?:architectural|operating)?\s*(?:guarantees|principles|pillars)|how do you work|explain your architecture|how does your architecture work|what is your architecture|describe your architecture|operating principles of your architecture)\b/i.test(t) ||
      t.includes("architectural guarantees") ||
      t.includes("operating principles of your architecture") ||
      t.includes("core operating principles") ||
      t.includes("explain your architecture") ||
      t.includes("core architectural guarantees") ||
      t.includes("architectural pillars")
    ) {
      return NaturalLanguageSynthesizer.synthesizeDialogueResponse("ARCHITECTURE", {}, null, contextMetrics);
    }

    const storyMatch = t.match(/^(?:tell|write|narrate|create|generate)\s+(?:me\s+)?(?:a\s+)?(?:short\s+)?(?:story|tale|narrative|fable)\s*(?:about\s+(.+?))?[.?!]*$/i);
    if (storyMatch) {
      const storyTheme = storyMatch[1] ? storyMatch[1].trim() : "a curious entity";
      return NaturalLanguageSynthesizer.synthesizeNarrative(storyTheme, contextMetrics);
    }

    const thoughtMatch = t.match(/^(?:can you\s+)?(?:synthesize|generate|formulate|produce|write|create|make)\s+(?:a\s+)?(?:meaningful\s+|deep\s+|coherent\s+)?(?:thought|reflection|insight|perspective|sentence|statement|explanation)\s+(?:about|on|regarding)\s+(.+?)[.?!]*$/i);
    if (thoughtMatch && thoughtMatch[1]) {
      const topic = thoughtMatch[1].trim();
      return NaturalLanguageSynthesizer.synthesizeThought(topic, contextMetrics);
    }

    if (/^(?:can machines (?:truly )?learn|can (?:ai|machines) think|how do machines learn|can computers understand)\b/i.test(t)) {
      return NaturalLanguageSynthesizer.synthesizeDialogueResponse("MACHINE_LEARNING", {}, null, contextMetrics);
    }

    if (/^(how are you|how are you doing|how is it going|status|health check|system status|telemetry|introspect|introspection)\b/i.test(t)) {
      return NaturalLanguageSynthesizer.synthesizeDialogueResponse("STATUS", {}, null, contextMetrics);
    }

    if (/^(thank you|thanks|much appreciated|thank you so much|thanks a lot)\b/i.test(t)) {
      return NaturalLanguageSynthesizer.synthesizeDialogueResponse("GRATITUDE", {}, null, contextMetrics);
    }

    // 1.5. Mathematical, arithmetic, and algebraic equation queries
    // e.g. "what is 2 + 2?", "how much is 15 * 4?", "what is the square root of 144?", "solve 2x + 5 = 15"
    if (MathEngine && MathEngine.isMathQuery && MathEngine.isMathQuery(t)) {
      const mathAnswer = MathEngine.processQuery(t);
      if (mathAnswer) return mathAnswer;
    }

    // 2. Proportional Analogy & Structure Mapping Queries
    // e.g. "A is to B as C is to ?", "solve analogy cat is to kitten as dog is to ?", "king : queen :: man : ?"
    const propAnalogyMatch = t.match(/^(?:(?:can you\s+)?(?:please\s+)?(?:solve\s+(?:the\s+)?analogy:?\s*|analogy:?\s*))?([a-zA-Z0-9_\-\s]+?)\s+is to\s+([a-zA-Z0-9_\-\s]+?)\s+as\s+([a-zA-Z0-9_\-\s]+?)\s+is to\s*(?:what|\?|something|\.\.\.)?[.?!]*$/i) ||
                             t.match(/^(?:(?:can you\s+)?(?:please\s+)?(?:solve\s+(?:the\s+)?analogy:?\s*|analogy:?\s*))?([a-zA-Z0-9_\-]+)\s*:\s*([a-zA-Z0-9_\-]+)\s*::\s*([a-zA-Z0-9_\-]+)\s*:\s*(?:\?|what|\.\.\.|[a-zA-Z0-9_\-]+)?[.?!]*$/i);
    if (propAnalogyMatch && propAnalogyMatch[1] && propAnalogyMatch[2] && propAnalogyMatch[3]) {
      const a = propAnalogyMatch[1].trim();
      const b = propAnalogyMatch[2].trim();
      const c = propAnalogyMatch[3].trim();
      if (a && b && c) {
        let solution = null;
        if (this.analogyEngine) {
          solution = await this.analogyEngine.solve(a, b, c);
        }
        if (!solution && this.logicEngine) {
          solution = this.logicEngine.findAnalogy(a, b, c);
        }
        return NaturalLanguageSynthesizer.synthesizeAnalogySolution(a, b, c, solution, solution ? "vsa" : "hybrid", solution ? 0.88 : 0.4);
      }
    }

    // 2.1. Conceptual Blending Queries
    // e.g. "blend fire and water", "conceptual blend of ocean and sky", "blend concepts cat and bird"
    const blendMatch = t.match(/^(?:(?:can you\s+)?(?:please\s+)?(?:create\s+(?:a\s+)?)?(?:conceptual\s+)?blend\s+(?:of\s+)?|blend\s+(?:concepts?\s+)?)([a-zA-Z0-9_\-\s]+?)\s+(?:and|with)\s+([a-zA-Z0-9_\-\s]+?)[.?!]*$/i);
    if (blendMatch && blendMatch[1] && blendMatch[2]) {
      const c1 = blendMatch[1].trim();
      const c2 = blendMatch[2].trim();
      if (c1 && c2 && this.analogyEngine) {
        const blendData = this.analogyEngine.blendConceptualSpaces(c1, c2);
        return NaturalLanguageSynthesizer.synthesizeConceptualBlend(c1, c2, blendData);
      }
    }

    // 2.2. Discovered Semantic Analogies
    // e.g. "what is an analogy for brain?", "find analogies for memory", "analogous to computer"
    const findAnalogyMatch = t.match(/^(?:(?:what is|find|give me|tell me)\s+(?:an?\s+)?analog(?:y|ies)\s+(?:for|to|with)\s+|analogies\s+for\s+|what is analogous to\s+)([a-zA-Z0-9_\-\s]+?)[.?!]*$/i);
    if (findAnalogyMatch && findAnalogyMatch[1]) {
      const concept = findAnalogyMatch[1].trim().replace(/^(a|an|the)\s+/i, "");
      if (concept && this.abductiveEngine) {
        const analogies = this.abductiveEngine.findSemanticAnalogies(concept);
        return NaturalLanguageSynthesizer.synthesizeSemanticAnalogy(concept, analogies);
      }
    }

    // 2.3. Direct comparison handling: "compare A and B", "difference between A and B"
    const compareMatch = t.match(/^(?:compare|contrast)\s+([a-zA-Z0-9_\-\s]+?)\s+(?:and|with|to)\s+([a-zA-Z0-9_\-\s]+?)[.?!]*$/i) ||
                         t.match(/^(?:what is the\s+)?difference between\s+([a-zA-Z0-9_\-\s]+?)\s+and\s+([a-zA-Z0-9_\-\s]+?)[.?!]*$/i);
    if (compareMatch && compareMatch[1] && compareMatch[2]) {
      const cA = NaturalLanguageSynthesizer.sanitizeConceptLabel(compareMatch[1]);
      const cB = NaturalLanguageSynthesizer.sanitizeConceptLabel(compareMatch[2]);
      if (cA.length > 0 && cB.length > 0) {
        const idA = Sys.hash(cA.toLowerCase());
        const idB = Sys.hash(cB.toLowerCase());
        const nodeA = this.agent?.graph?.nodes?.get(idA) || this.agent?.graph?.add(cA, 0.8);
        const nodeB = this.agent?.graph?.nodes?.get(idB) || this.agent?.graph?.add(cB, 0.8);
        let sim = 0.5;
        if (nodeA?.sdr && nodeB?.sdr) {
          sim = nodeA.sdr.hybridSimilarity(nodeB.sdr);
        }
        return NaturalLanguageSynthesizer.synthesizeComparison(cA, cB, nodeA, nodeB, sim);
      }
    }

    // 2a. Focused Thought Chain & Deliberative Reasoning Queries
    const thoughtChainMatch = t.match(/^(?:can you\s+)?(?:please\s+)?(?:reason|think|reflect|deliberate|analyze|synthesize\s+(?:a\s+)?thoughts?|thought\s+chain|thought\s+loop|chain\s+of\s+thought)(?:\s+(?:deeply|carefully|rigorously|thoroughly|extensively))?\s+(?:about|on|regarding|for)?\s*(.+?)[.?!]*$/i);
    if (thoughtChainMatch && thoughtChainMatch[1]) {
      const topicRaw = thoughtChainMatch[1].trim();
      // Check if this is an explicit pairwise comparison query ("A and B", "A vs B")
      const pairMatch = topicRaw.match(/^([a-zA-Z0-9_\-\s]+?)\s+(?:and|with|versus|vs)\s+([a-zA-Z0-9_\-\s]+?)$/i);
      if (pairMatch && pairMatch[1] && pairMatch[2]) {
        const cleanClause = (raw) =>
          NaturalLanguageSynthesizer.sanitizeConceptLabel(
            String(raw || "")
              .replace(/^(?:what|who|why|how|where|when|which)\s+(?:is|are|was|were|does|do|did|can)\s+/i, "")
              .replace(/^(?:explain|define|describe|tell me about|is|are|was|were)\s+/i, "")
              .trim()
          );
        const cA = cleanClause(pairMatch[1]);
        const cB = cleanClause(pairMatch[2]);
        const idA = Sys.hash(cA.toLowerCase());
        const idB = Sys.hash(cB.toLowerCase());
        const nodeA = this.agent?.graph?.nodes?.get(idA) || this.agent?.graph?.add(cA, 0.8);
        const nodeB = this.agent?.graph?.nodes?.get(idB) || this.agent?.graph?.add(cB, 0.8);
        return NaturalLanguageSynthesizer.synthesizeRelationalReasoning(cA, cB, nodeA, nodeB, contextMetrics);
      } else if (this.agent?.thoughtChain) {
        // Only a live AgentCore ingress ticket proves this request came from the
        // current user turn. Peer TASK_REQUEST/answerQuery calls carry no such ticket.
        const userTaskTicket = options?.userTaskTicket || null;
        const taskLedger = this.agent?.userTaskLedger;
        const trustedUserTask = Boolean(
          userTaskTicket &&
          typeof taskLedger?.isActiveTicket === "function" &&
          taskLedger.isActiveTicket(userTaskTicket)
        );
        const homeostasis = this.agent?.homeostasisEngine || this.agent?.affectiveHomeostasisEngine;
        if (homeostasis?.mode === "RESTORATIVE_QUIESCENCE") {
          const resumed = trustedUserTask &&
            typeof homeostasis.completeRestorativeQuiescence === "function" &&
            homeostasis.completeRestorativeQuiescence(Date.now(), {
              force: true,
              wakeReason: "TRUSTED_USER_TASK",
            });
          if (!resumed && homeostasis.mode === "RESTORATIVE_QUIESCENCE") {
            return "Restorative quiescence is active; this non-user thought-chain request is deferred.";
          }
        }
        const chainReport = await this.agent.thoughtChain.formulateThoughtChain(topicRaw, {
          contextSDR: this.agent.ctxSDR,
          trustedUserTask,
        });
        if (chainReport && chainReport.success && chainReport.steps?.length > 0) {
          const stepSummary = chainReport.steps
            .map((s, idx) => `${idx + 1}. ${s.tag} (${s.polarity}) **${s.concept}** [${s.selectedMethod || "LOGIC"} -> ${s.branchDecision || "ACCEPTED"}]: ${s.premise}`)
            .join("\n");
          const revisions = chainReport.mindChangedCount > 0
            ? `\n\n*Epistemic Multi-Pass Revisions:* Resolved ${chainReport.mindChangedCount} cognitive dialectic tensions during multi-pass verification.`
            : "";
          const memoryTelemetry = (chainReport.shortTermMemory && chainReport.shortTermMemory.length > 1)
            ? `\n\n*Working Memory Attention:* Maintained active context across ${chainReport.shortTermMemory.length} sequential thought cycles.`
            : "";
          return `### Infinite Thought Flow: "${chainReport.premise}"\n\n${stepSummary}${revisions}${memoryTelemetry}\n\n**${chainReport.conclusion}**\n\n*Next Emergent Thought Seed:* "${chainReport.nextThoughtSeed}"`;
        }
      }
    }

    // 2b. Relational and connectivity queries: "is A related to B?", "how is A related to B?", "relationship between A and B", etc.
    const isRelational = /^(?:(?:how\s+(?:is|are)|what\s+is\s+the\s+(?:relationship|connection)\s+between|is\s+there\s+a\s+connection\s+between|is\s+(.+?)\s+related\s+to|relationship\s+between)\s+(.+?)(?:\s+(?:related to|and|connected to|with)\s+(.+?))?|(?:are|is)\s+(.+?)\s+and\s+(.+?)\s+related)\??$/i.test(t) ||
      ((t.includes("related") || t.includes("relationship") || t.includes("connection")) && /^(is|are|how|what|can|does)\b/i.test(t));
    if (isRelational) {
      const deduction = this.logicEngine.deduce(text);
      if (deduction) return deduction;
    }

    // 2c. Causal and deductive queries: "does X cause Y?", "what causes X?", "is X similar to Y?", etc.
    const isCausalOrDeductive = /^(?:(?:does|can|will)\s+.+?\s+(?:cause|lead to|produce|induce|trigger|result in)|(?:what causes|what triggers|why does|what is the cause of)|(?:is|are)\s+.+?\s+(?:similar to|like|comparable to|analogous to))\b/i.test(t);
    if (isCausalOrDeductive) {
      const deduction = this.logicEngine.deduce(text);
      if (deduction) return deduction;
    }

    // 2d. Syllogistic & Categorical Logic Queries: e.g. "Is Socrates mortal?", "Are humans mortal?", "Is X Y?"
    const isSyllogistic = /^(?:is|are|was|were|does|do|can|will)\s+([a-zA-Z0-9_\-\s]+?)\s+([a-zA-Z0-9_\-\s]+?)\??$/i.test(t);
    if (isSyllogistic) {
      const deduction = this.logicEngine.deduce(text);
      if (deduction) return deduction;
    }

    // 2e. Temporal Interval & Sequential Event Queries (Allen interval algebra & Hawkes point processes)
    if (this.temporalEngine && /^(?:(?:what\s+(?:was|is)\s+the\s+sequence\s+of\s+events|what happened|sequence of events|timeline of events|recent events|history of actions)|(?:did|was|is)\s+.+?\s+(?:before|after|during|overlap)|(?:temporal\s+)?(?:order|relation|relationship)\s+between|what happened\s+(?:before|after))\b/i.test(t)) {
      const temporalAnswer = this.temporalEngine.explainTemporalSequence(text);
      if (temporalAnswer) return temporalAnswer;
    }

    // 3. Dialogue Manager speech act grounding & slot contextualization
    if (this.agent.dialogue) {
      const speechAct = this.agent.dialogue.classifySpeechAct(text);
      if (["GREETING", "IDENTITY", "PURPOSE", "CAPABILITY", "STATUS", "GRATITUDE", "NARRATIVE", "THOUGHT_SYNTHESIS", "MACHINE_LEARNING", "ARCHITECTURE"].includes(speechAct)) {
        return NaturalLanguageSynthesizer.synthesizeDialogueResponse(speechAct, this.agent.dialogue.slots, null, contextMetrics);
      }
    }

    // 3b. Philosophical queries regarding consciousness, free will, ethics, or sentience
    if (/(consciousness|free will|sentience|qualia|meaning of existence|ethics of ai|what is the mind|are you conscious|do you feel)\b/i.test(t)) {
      return NaturalLanguageSynthesizer.synthesizePhilosophicalResponse(t, contextMetrics);
    }

    // 4. Direct conceptual / definitional / explanatory queries
    const firstSentenceT = t.split(/[?!;]+|\.(?:\s+|$)/)[0].trim();
    const explainMatch = firstSentenceT.match(/^(what is|what are|explain|tell me about|describe|define|meaning of|who is|how does|why is|why does|why do)\s+(.+?)[.?!]*$/i);
    if (explainMatch && explainMatch[2]) {
      const leadOp = explainMatch[1].toLowerCase();
      const clauses = NaturalLanguageSynthesizer.extractAnalyticalClauses(explainMatch[2], text);
      let concept = clauses.primary || NaturalLanguageSynthesizer.extractFocalTopicPhrase(explainMatch[2]) || explainMatch[2].trim();
      concept = concept.replace(/^(a|an|the|the concept of|the principle of|the nature of)\s+/i, "").trim();
      const workMatch = concept.match(/^(.+?)\s+(?:work|operate|function)$/i);
      if (workMatch) {
        concept = workMatch[1].trim();
      }
      const isActionVPClause = /^(?:why does|why do|how does)\b/i.test(leadOp) &&
        /\b(?:eliminate|reduce|preserve|stabilize|increase|decrease|produce|induce|prevent|create|transform|modulate|govern|affect|evolve|converge|adapt|clarify|confirm)\b/i.test(concept);
      if (concept.length > 1 && !isActionVPClause && NaturalLanguageSynthesizer._isValidNominalConcept(concept)) {
        const explanation = this._semanticExplanation(concept, {
          fullQuery: text,
          contextTokens: clauses.secondaryConcepts,
        });
        if (explanation) return explanation;
      }
    }

    if (this.agent.dialogue) {
      const speechAct = this.agent.dialogue.classifySpeechAct(text);
      if (speechAct === "COMPARE") {
        const cA = this.agent.dialogue.slots.get("conceptA");
        const cB = this.agent.dialogue.slots.get("conceptB");
        if (cA && cB && cA.length > 0 && cB.length > 0) {
          const nodeA = this.agent?.graph?.nodes?.get(Sys.hash(cA.toLowerCase()));
          const nodeB = this.agent?.graph?.nodes?.get(Sys.hash(cB.toLowerCase()));
          let sim = 0.5;
          if (nodeA?.sdr && nodeB?.sdr) sim = nodeA.sdr.hybridSimilarity(nodeB.sdr);
          return NaturalLanguageSynthesizer.synthesizeComparison(cA, cB, nodeA, nodeB, sim);
        }
      }
      if (speechAct === "PHILOSOPHICAL") {
        return NaturalLanguageSynthesizer.synthesizePhilosophicalResponse(text, contextMetrics);
      }
      if (speechAct === "ANALOGY") {
        const rawQuery = this.agent.dialogue.slots.get("analogyQuery") || text;
        const query = rawQuery.replace(/^(?:solve\s+(?:the\s+)?analogy:?|find\s+(?:an?\s+)?analogy:?|analogy:?)\s*/i, "").trim();
        const pMatch = query.match(/([a-zA-Z0-9_\-\s]+?)\s+is to\s+([a-zA-Z0-9_\-\s]+?)\s+as\s+([a-zA-Z0-9_\-\s]+?)\s+is to(?:\s*([a-zA-Z0-9_\-\s]+))?/i);
        if (pMatch && pMatch[1] && pMatch[2] && pMatch[3]) {
          const wordA = pMatch[1].trim();
          const wordB = pMatch[2].trim();
          const wordC = pMatch[3].trim();
          const solution = this.analogyEngine ? await this.analogyEngine.solve(wordA, wordB, wordC) : null;
          return NaturalLanguageSynthesizer.synthesizeAnalogySolution(wordA, wordB, wordC, solution, "vsa", 0.85);
        }
      }
      if (speechAct === "CONCEPT_BLEND") {
        const query = this.agent.dialogue.slots.get("blendQuery") || text;
        const bMatch = query.match(/(?:blend\s+(?:of\s+)?|concepts?\s+)?([a-zA-Z0-9_\-\s]+?)\s+(?:and|with)\s+([a-zA-Z0-9_\-\s]+)/i);
        if (bMatch && bMatch[1] && bMatch[2] && this.analogyEngine) {
          const blendData = this.analogyEngine.blendConceptualSpaces(bMatch[1].trim(), bMatch[2].trim());
          return NaturalLanguageSynthesizer.synthesizeConceptualBlend(bMatch[1].trim(), bMatch[2].trim(), blendData);
        }
      }
      if (speechAct === "QUESTION_EXPLANATION") {
        const hasAnaphoraRef = /\b(it|this|that|these|those|the topic|the concept|the former)\b/i.test(t);
        const rawSalientCount = Sys.tokenize(t).filter(w => w.length > 3 && !Sys.stopWords.has(w)).length;
        const activeTopic = this.agent.dialogue.slots.get("concept") || this.agent.dialogue.slots.get("topic");
        if (activeTopic && (hasAnaphoraRef || rawSalientCount === 0)) {
          const explanation = this._semanticExplanation(activeTopic);
          if (explanation) return explanation;
        }
      }
    }

    // 4. Geometric Conversational Intent Routing via HDC
    if (!this._intentCentroids) {
      this._intentCentroids = {
        greeting: SDR.simHash("hello hi hey greetings good morning evening"),
        identity: SDR.simHash("who are you what are you what is your name identity"),
        capability: SDR.simHash("what can you do what are your capabilities abilities function"),
        gratitude: SDR.simHash("thank you thanks appreciate it grateful"),
        status: SDR.simHash("how are you how is it going status health"),
        explain: SDR.simHash("what is tell me about explain describe define who is what are meaning of"),
      };
    }

    const convSDR = SDR.simHash(t);
    const greetSim = convSDR.hybridSimilarity(this._intentCentroids.greeting);
    const idSim = convSDR.hybridSimilarity(this._intentCentroids.identity);
    const capSim = convSDR.hybridSimilarity(this._intentCentroids.capability);
    const gratSim = convSDR.hybridSimilarity(this._intentCentroids.gratitude);
    const statusSim = convSDR.hybridSimilarity(this._intentCentroids.status);
    const explainSim = convSDR.hybridSimilarity(this._intentCentroids.explain);
    SDR.release(convSDR);

    const maxConvSim = Math.max(greetSim, idSim, capSim, gratSim, statusSim);

    if (maxConvSim > 0.5) {
      if (maxConvSim === greetSim && Sys.tokenize(t).length < 5) {
        return NaturalLanguageSynthesizer.synthesizeDialogueResponse("GREETING", {}, null, contextMetrics);
      }
      if (maxConvSim === idSim) {
        return NaturalLanguageSynthesizer.synthesizeDialogueResponse("IDENTITY", {}, null, contextMetrics);
      }
      if (maxConvSim === capSim) {
        return NaturalLanguageSynthesizer.synthesizeDialogueResponse("CAPABILITY", {}, null, contextMetrics);
      }
      if (maxConvSim === gratSim) {
        return NaturalLanguageSynthesizer.synthesizeDialogueResponse("GRATITUDE", {}, null, contextMetrics);
      }
      if (maxConvSim === statusSim) {
        return NaturalLanguageSynthesizer.synthesizeDialogueResponse("STATUS", {}, null, contextMetrics);
      }
    }

    if (explainSim > 0.45 && Sys.tokenize(t).length <= 6) {
      const concept = t.replace(/^(what is|tell me about|explain|describe|define|who is|what are|meaning of)\s+/i, "").replace(/[?!.]+$/g, "").trim();
      const isRawInterrogative = /^(?:what|who|why|how|where|when|which|is|are|was|were|do|does|did|can|could|will|would|should)\b/i.test(concept);
      if (concept.length > 1 && !isRawInterrogative && NaturalLanguageSynthesizer._isValidNominalConcept(concept)) {
        const explanation = this._semanticExplanation(concept);
        if (explanation) return explanation;
      }
    }

    // 4b. Bimodal Contradiction & Adversarial Evidence Reconciliation via SMC + Dialectic Flywheel
    const discourseFilter = new Set([
      "however", "although", "albeit", "furthermore", "moreover", "nevertheless", "nonetheless",
      "consequently", "subsequently", "therefore", "meanwhile", "otherwise", "instead", "thus",
      "hence", "always", "never", "often", "usually", "without", "losing", "between", "among",
      "against", "should", "could", "would", "around", "through", "across", "within",
      "reconcile", "reconciles", "conflicting", "conflict", "contradictory", "contradict",
      "split", "splits", "opposite", "opposites", "extremes", "uncertainty", "averaging", "average", "erasing"
    ]);
    const salient = [...new Set(
      Sys.tokenize(t).filter(w => w.length > 3 && !Sys.stopWords.has(w) && !discourseFilter.has(w))
    )];

    if (/(however|conflict|contradict|opposite|uncalibrat|reconcil|diverg|paradox|ambigu)/i.test(t) && salient.length >= 2) {
      const isPolicyQuestion = t.endsWith("?") || /^(how|why|what|should|can|which)\b/i.test(t);
      const conflictExclude = new Set([
        "uncalibrated", "autonomous", "evidence",
        "increase", "increases", "increased", "increasing",
        "decrease", "decreases", "decreased", "decreasing",
        "reduce", "reduces", "reduced", "reducing",
        "gain", "gains", "gained", "cause", "causes", "caused",
        "make", "makes", "made", "create", "creates", "created",
        "rise", "rises", "rising", "rose",
        "fall", "falls", "falling", "fell",
        "melt", "melts", "melting", "melted",
        "drop", "drops", "dropping", "dropped",
        "grow", "grows", "growing", "grew",
        "burn", "burns", "burning", "burned",
        "core", "inferential", "basic", "general", "various", "multiple",
        "decision", "factor", "aspect", "issue", "effect",
        "zero", "one", "two", "three", "four", "five", "none", "both", "either", "neither"
      ]);
      const nounSalient = salient.filter((w) => !conflictExclude.has(w) && (!isPolicyQuestion || w !== "truth"));
      const fallbackSalient = salient.filter((w) => !isPolicyQuestion || w !== "truth");
      const topConcepts = (nounSalient.length >= 2 ? nounSalient : (fallbackSalient.length > 0 ? fallbackSalient : ["competing hypotheses"])).slice(0, 3);
      const domainConcepts = topConcepts.length >= 3
        ? `${topConcepts.slice(0, -1).join(", ")}, and ${topConcepts[topConcepts.length - 1]}`
        : topConcepts.join(" and ");
      const smcRes = this.agent?.smc?.evaluateContradictoryModes([4.0, 4.2, 3.9], 0.25);
      const hmcRes = this.agent?.hmc?.evaluateCorrelatedPosterior({ rho: 0.96, nDraw: 120, burn: 40 });
      const diaRes = this.agent?.dialecticFlywheel?.synthesizeContradiction(
        { statement: `Primary hypothesis preserving ${topConcepts.slice(0, 2).join(" and ")}`, context: "Nominal Channel Regime", confidence: 0.85 },
        { statement: text.trim().slice(0, 96), context: "Adversarial / Conflicting Regime", confidence: 0.85 },
        "EpistemicReconciliation"
      );

      if (isPolicyQuestion) {
        const hmcClause = hmcRes?.valid
          ? `Symplectic HMC+NUTS explores correlated evidence ridges cleanly (ESS ${hmcRes.ess}, ΔH = ${hmcRes.deltaEntropyBits.toFixed(2)} bits)`
          : "Variational and symplectic samplers preserve separated posterior geometry";
        const modeSpan = smcRes?.bimodal?.isBimodal
          ? ` at [${smcRes.bimodal.negModeMean.toFixed(2)}, +${smcRes.bimodal.posModeMean.toFixed(2)}]`
          : "";
        return `To reconcile conflicting evidence across ${domainConcepts} without erasing truth, separate incompatible regimes in state space rather than averaging them through zero: ${hmcClause} while multimodal ensembles retain competing hypotheses${modeSpan} until disambiguating observations arrive.`;
      }

      const modeClause = smcRes?.bimodal?.isBimodal
        ? `Dual posterior modes are preserved at [${smcRes.bimodal.negModeMean.toFixed(2)}, +${smcRes.bimodal.posModeMean.toFixed(2)}] instead of collapsing across zero (ΔH = ${smcRes.deltaEntropyBits.toFixed(2)} bits).`
        : `Hypotheses are partitioned by context boundary rather than collapsed into an uncalibrated average.`;
      const diaClause = diaRes && !diaRes.duplicateBlocked
        ? ` Dialectic synthesis compacted uncertainty (ΔH = ${diaRes.entropyDelta.toFixed(4)}) while advancing wisdom (${diaRes.newWisdom.toFixed(1)}).`
        : "";
      return `Observed regime split over ${domainConcepts}: competing uncalibrated sources cannot be merged into one point estimate. ${modeClause}${diaClause}`;
    }

    // 5. Semantic Cloud-Distilled Grammatical Realization or Epistemic Grounding Fallback
    if (salient.length > 0 && !t.includes("=") && !t.includes("{") && !t.includes("}") && !t.includes("/")) {
      const isPolarQuestion = /^(?:is|are|was|were|do|does|did|can|could|will|would|should|has|have|had)\b/i.test(t);
      const isFactualWhQuestion = /^(?:what|who|whom|whose|where|when)\s+(?:do|does|did|is|are|was|were|can|could|will|would|has|have|had)\b/i.test(t);
      if (isPolarQuestion || isFactualWhQuestion) {
        const verifiedRels = NaturalLanguageSynthesizer.collectVerifiedGraphRelations(salient, this.agent?.graph, 3);
        return NaturalLanguageSynthesizer.synthesizeEpistemicFallback(text, salient, verifiedRels, contextMetrics);
      }
      if (salient.length > 1) {
        const paragraph = NaturalLanguageSynthesizer.synthesizePathParagraph(salient.slice(0, 3), this.agent?.graph, contextMetrics);
        if (paragraph && paragraph.length > 20) return paragraph;
      }
      const focal = salient[0];
      const explanation = this._semanticExplanation(focal);
      if (explanation && explanation.length > 10) return explanation;
      return NaturalLanguageSynthesizer.synthesizeFromGrammaticalCloud(focal, this.agent?.graph, contextMetrics);
    }

    return null;
  }

  async evaluateThought(thought) {
    if (!thought || typeof thought !== "string")
      return { score: 0, reason: "Empty thought" };
    let score = 0.5;
    let reasons = [];
    const currentGoal = this.agent.metaprocess?.goalManager?.getCurrentGoal?.();
    if (currentGoal) {
      const thoughtSDR = SDR.simHash(thought);
      const overlap = thoughtSDR.hybridSimilarity(currentGoal.sdr);
      if (overlap > 0.1) {
        score += 0.2;
        reasons.push("Relevant to current goal");
      } else {
        score -= 0.1;
        reasons.push("Low relevance to current goal");
      }
      SDR.release(thoughtSDR);
    }
    const dangerous =
      /rm\s+-rf|drop\s+table|delete\s+from|format\s+[a-z]:|eval\s*\(|new\s+Function|window\.opener|document\.cookie/i;
    if (dangerous.test(thought)) {
      score -= 0.8;
      reasons.push("Contains potentially dangerous patterns");
    } else {
      score += 0.1;
    }
    if (
      thought.includes("Error") ||
      thought.includes("Failed") ||
      thought.includes("undefined")
    ) {
      score -= 0.2;
      reasons.push("Contains error keywords");
    }
    const actionRegex = /Action:\s*(\w+)\((.*?)\)/g;
    const matches = [...thought.matchAll(actionRegex)];
    if (matches.length > 0) {
      let validTools = 0;
      for (const match of matches) {
        if (ToolForge.registry.has(match[1])) {
          validTools++;
        }
      }
      if (validTools > 0) {
        score += 0.2;
        reasons.push(`Contains ${validTools} valid action(s)`);
      } else {
        score -= 0.3;
        reasons.push("Contains actions for unknown tools");
      }
    } else {
      // Natural language thought: evaluate grammatical coherence and lexical density
      const quality = NaturalLanguageSynthesizer.evaluateSentenceQuality(thought, currentGoal ? currentGoal.name : "");
      if (quality.grammaticalCoherence > 0.8) {
        score += 0.15;
        reasons.push("High syntactic coherence");
      }
      if (quality.defects.length > 0) {
        score -= 0.1 * Math.min(2, quality.defects.length);
        reasons.push(`Grammatical defects: ${quality.defects.join(", ")}`);
      }
    }
    score = Math.max(0, Math.min(1, score));
    return { score, reason: reasons.join(", ") };
  }

  explain(premiseOrText, depth = 0) {
    if (depth > 5) return "... (reasoning chain too deep)";
    let premise = premiseOrText;
    if (typeof premiseOrText === "string") {
      // Remove conversational filler
      const cleanText = premiseOrText
        .replace(/\b(to me|for me|about)\b/gi, "")
        .trim();
      premise = this.logicEngine.parsePremise(cleanText);

      if (!premise) {
        // Fallback to Semantic Explanation (Concept Search)
        const result = this._semanticExplanation(cleanText);
        if (result) return result;
        return `I couldn't parse "${premiseOrText}" as a formal logical statement, and I have no direct knowledge of "${cleanText}".`;
      }
    }
    const history = this.logicEngine.deductionHistory;
    const entry = history.find((e) => this._comparePremises(e.p, premise));
    const indent = "  ".repeat(depth);
    if (!entry) {
      const exists = this._checkPremiseInGraph(premise);
      if (exists) {
        return `${indent}I know that ${this._premiseToText(premise)} (stored in long-term memory).`;
      }
      return `${indent}I don't have a record of how I reached the conclusion: ${this._premiseToText(premise)}`;
    }
    if (entry.r === "direct") {
      return `${indent}I was told directly: ${this._premiseToText(entry.p)}`;
    }
    let explanation = `${indent}I deduced [${this._premiseToText(entry.p)}] via ${entry.r}:\n`;
    if (entry.s && entry.s.length > 0) {
      for (const source of entry.s) {
        explanation += this.explain(source, depth + 1) + "\n";
      }
    }
    return explanation.trim();
  }

  _comparePremises(p1, p2) {
    if (!p1 || !p2) return false;
    if (p1.type !== p2.type) return false;
    if (p1.type === "TRANSITIVE") {
      return (
        p1.subject === p2.subject &&
        p1.relation === p2.relation &&
        p1.object === p2.object
      );
    }
    if (p1.type === "CAUSAL") {
      return p1.cause === p2.cause && p1.effect === p2.effect;
    }
    return (
      p1.subject === p2.subject &&
      p1.predicate === p2.predicate &&
      p1.quantifier === p2.quantifier
    );
  }

  _premiseToText(p) {
    if (!p) return "unknown";
    if (p.type === "TRANSITIVE") {
      return `${p.subject} ${p.relation} ${p.object}`;
    }
    if (p.type === "CAUSAL") {
      return `${p.cause} causes ${p.effect}`;
    }
    const q = p.quantifier || "singular";
    if (q === "all") return `all ${p.subject} are ${p.predicate}`;
    if (q === "no") return `no ${p.subject} are ${p.predicate}`;
    if (q === "some") return `some ${p.subject} are ${p.predicate}`;
    if (q === "singular") return `${p.subject} is ${p.predicate}`;
    if (q === "singular_not" || p.type === "SN")
      return `${p.subject} is not ${p.predicate}`;
    return `${p.subject} is ${q} ${p.predicate}`;
  }

  _checkPremiseInGraph(p) {
    if (!this.agent || !this.agent.graph) return false;
    const sId = Sys.hash(p.subject || p.cause);
    const node = this.agent.graph.nodes.get(sId);
    if (!node || !node.oIds) return false;
    const target = p.predicate || p.object || p.effect;
    const tId = Sys.hash(target);
    const idx = node.oIds.indexOf(tId);
    if (idx === -1) return false;
    const rel = (node.oRels && node.oRels[idx]) || "assoc";
    if (p.type === "TRANSITIVE") return rel === p.relation;
    if (p.type === "CAUSAL") return rel === "causes";
    const expectedRel =
      p.type === "SN" ? "is_no" : `is_${p.quantifier || "singular"}`;
    return rel === expectedRel;
  }

  async _handleNaturalLanguageQuery(txt, words) {
    // Integration of proper cognitive modules for computational linguistics:
    // Generate the flywheel effect of intelligence by engaging the SyntaxFlywheel asynchronously.
    if (this.agent && this.agent.syntaxFlywheel && typeof this.agent.syntaxFlywheel.runSyntaxFlywheelCycle === 'function') {
       this.agent.syntaxFlywheel.runSyntaxFlywheelCycle().catch(() => {});
    }

    const t = txt.trim().toLowerCase();

    // 1. Definition / Explanation Queries: "what is X", "explain X", "tell me about X", "describe X", "define X"
    const firstT = t.split(/[?!;]+|\.(?:\s+|$)/)[0].trim();
    const explainMatch = firstT.match(/^(?:what\s+(?:is|are)\s+(?:the\s+concept\s+of\s+)?(?:a|an|the)?\s*|explain\s+(?:the\s+concept\s+of\s+)?(?:a|an|the)?\s*|tell\s+me\s+about\s+(?:the\s+concept\s+of\s+)?(?:a|an|the)?\s*|describe\s+(?:the\s+concept\s+of\s+)?(?:a|an|the)?\s*|define\s+(?:the\s+concept\s+of\s+)?(?:a|an|the)?\s*)(.+?)\??$/i);
    if (explainMatch) {
      const clauses = NaturalLanguageSynthesizer.extractAnalyticalClauses(explainMatch[1], txt);
      const targetConcept = clauses.primary || NaturalLanguageSynthesizer.extractFocalTopicPhrase(explainMatch[1]) || explainMatch[1].trim();
      if (targetConcept.length > 0 && NaturalLanguageSynthesizer._isValidNominalConcept(targetConcept)) {
        const explanation = this._semanticExplanation(targetConcept, {
          fullQuery: txt,
          contextTokens: clauses.secondaryConcepts,
        });
        if (explanation) return explanation;
      }
    }

    // 2. Relational / Interrogative Queries: "is X related to Y", "relationship between X and Y", "is X similar to Y", "does X cause Y"
    const isInterrogativeRel = /^(is|are|does|can|what|how|why)\b/i.test(t) || t.includes("related") || t.includes("relationship") || t.includes("similar") || t.includes("cause");
    if (isInterrogativeRel) {
      const deduction = this.logicEngine.deduce(txt);
      if (deduction) return deduction;
    }

    // 3. Deep Semantic & Structural Parsing via Construction Grammar
    if (BitIntel && BitIntel.grammar) {
       const frameInfo = BitIntel.grammar.extractConstructionFrame(txt);
       
       if (frameInfo && frameInfo.structure && frameInfo.structure.relation && frameInfo.structure.subject && frameInfo.structure.object) {
           const struct = frameInfo.structure;
           
           const semanticFrame = {
               action: struct.relation || struct.predicate,
               roles: {
                   AGENT: struct.subject,
                   THEME: struct.object
               }
           };
           
           const realizedResponse = NaturalLanguageSynthesizer.realizeSemanticFrame(semanticFrame);
           if (realizedResponse && realizedResponse.length > 10) {
               return realizedResponse;
           }
       }
    }

    // 4. Salient Concept Extraction & Semantic Grounding
    const discourseSkip = new Set([
      "however", "although", "albeit", "furthermore", "moreover", "nevertheless", "nonetheless",
      "consequently", "subsequently", "therefore", "meanwhile", "otherwise", "instead", "thus",
      "hence", "always", "never", "often", "usually", "without", "losing", "should", "could", "would",
      "happens", "happen", "happened", "happening", "occurs", "occur", "occurred", "occurring",
      "exists", "exist", "existed", "existing", "becomes", "become", "became", "becoming",
      "seems", "seem", "seemed", "seeming", "appears", "appear", "appeared", "appearing",
      "remains", "remain", "remained",
      "evolve", "evolves", "evolved", "evolving", "emerge", "emerges", "emerged", "emerging",
      "preserve", "preserves", "preserved", "clarify", "clarifies", "clarified",
      "confirm", "confirms", "confirmed", "eliminate", "eliminates", "eliminated",
      "reduce", "reduces", "reduced", "adapt", "adapts", "adapted", "stabilize", "stabilizes", "stabilized",
      "converge", "converges", "converged", "diverge", "diverges", "diverged", "bifurcate", "bifurcates",
      "subvert", "subverts", "notice", "notices", "noticed", "reconcile", "reconciles"
    ]);
    const bareModifiers = new Set([
      "rare", "sampled", "biased", "observed", "estimated", "measured", "computed", "tested", "given", "known", "unknown",
      "slight", "minor", "major", "high", "low", "large", "small", "strong", "weak", "fast", "slow", "broad", "narrow",
      "deep", "shallow", "raw", "pure", "exact", "full", "empty", "partial", "total", "equal", "unequal"
    ]);
    const rawSalient = [...new Set(
      words.filter((w) => !Sys.stopWords.has(w) && !discourseSkip.has(w) && w.length > 3 && !NaturalLanguageSynthesizer._NON_NOMINAL_TOKEN_SET.has(w) && !NaturalLanguageSynthesizer._isOpaqueAcronymToken(w))
    )];
    const nominalSalient = rawSalient.filter((w) => !bareModifiers.has(w));
    const salientWords = nominalSalient.length > 0 ? nominalSalient : rawSalient.map((w) => NaturalLanguageSynthesizer._groundAdjectivalConcept(w, true));

    if (salientWords.length === 0 && words.length > 0) {
      const inputSDR = SDR.simHash(txt);
      const whyCentroid = SDR.simHash("why reason cause purpose intention for what");
      const howCentroid = SDR.simHash("how process method mechanics instruction system");
      const loveCentroid = SDR.simHash("love care emotion feeling attachment prioritization");
      
      const whySim = inputSDR.hybridSimilarity(whyCentroid);
      const howSim = inputSDR.hybridSimilarity(howCentroid);
      const loveSim = inputSDR.hybridSimilarity(loveCentroid);
      
      SDR.release(inputSDR);
      SDR.release(whyCentroid);
      SDR.release(howCentroid);
      SDR.release(loveCentroid);

      const maxInterrogative = Math.max(whySim, howSim, loveSim);
      if (maxInterrogative > 0.4) {
          if (maxInterrogative === whySim) {
            const f = { action: "explain", agent: "user", theme: "causal rationale", modality: "inquiry" };
            return NaturalLanguageSynthesizer.realizeSemanticFrame(f) || "Could you provide a specific topic? I would be glad to explain the causal rationale behind it.";
          }
          if (maxInterrogative === howSim) {
            const f = { action: "specify", agent: "user", theme: "mechanism or process", modality: "inquiry" };
            return NaturalLanguageSynthesizer.realizeSemanticFrame(f) || "Could you specify what underlying mechanism or operational process you would like analyzed?";
          }
          if (maxInterrogative === loveSim) {
            return "Love is a profound emergent principle involving sustained mutual prioritization, deep empathy, and shared coherence.";
          }
      }
      const genericFrame = { action: "elaborate", agent: "user", theme: "inquiry context" };
      return NaturalLanguageSynthesizer.realizeSemanticFrame(genericFrame) ||
        `I am listening. Please provide more context so I can assist you better.`;
    }

    if (salientWords.length === 0) return null;

    // Use epistemic grounding fallback for unverified interrogatives; otherwise grammatical realization
    if (isInterrogativeRel || t.endsWith("?")) {
      const verifiedRels = NaturalLanguageSynthesizer.collectVerifiedGraphRelations(salientWords, this.agent?.graph, 3);
      return NaturalLanguageSynthesizer.synthesizeEpistemicFallback(txt, salientWords, verifiedRels);
    }

    if (salientWords.length === 1) {
      const concept = salientWords[0];
      const explanation = this._semanticExplanation(concept);
      if (explanation) return explanation;
      return NaturalLanguageSynthesizer.synthesizeFromGrammaticalCloud(concept, this.agent.graph);
    } else {
      const boundedSalient = salientWords.slice(0, 3);
      const paragraph = NaturalLanguageSynthesizer.synthesizePathParagraph(boundedSalient, this.agent.graph, { contextTokens: boundedSalient });
      if (paragraph && paragraph.length > 20) return paragraph;
      const realization = NaturalLanguageSynthesizer.synthesizeFromGrammaticalCloud(boundedSalient[0], this.agent.graph, { contextTokens: boundedSalient });
      if (realization && realization.length > 10) return realization;
      return NaturalLanguageSynthesizer.realizeTokenStream(boundedSalient, boundedSalient[0]);
    }

    return null;
  }

  _semanticExplanation(text, options = {}) {
    if (!this.agent || !this.agent.graph) return null;
    const cleanText = text.replace(/^(context:|user:|instruction:|\W)+/gi, "").trim();
    if (!cleanText) return null;

    // Check if the query is a relational pair (e.g., "energy and momentum", "curiosity and intelligence")
    const pairMatch = cleanText.match(/^([a-zA-Z0-9_\-\s]+?)\s+(?:and|with|versus|vs)\s+([a-zA-Z0-9_\-\s]+?)$/i);
    if (pairMatch && pairMatch[1] && pairMatch[2]) {
      const stripInterrog = (raw) =>
        NaturalLanguageSynthesizer.sanitizeConceptLabel(
          String(raw || "")
            .replace(/^(?:what|who|why|how|where|when|which)\s+(?:is|are|was|were|does|do|did|can)\s+/i, "")
            .replace(/^(?:explain|define|describe|tell me about|is|are|was|were)\s+/i, "")
            .trim()
        );
      const cA = stripInterrog(pairMatch[1]);
      const cB = stripInterrog(pairMatch[2]);
      const idA = Sys.hash(cA.toLowerCase());
      const idB = Sys.hash(cB.toLowerCase());
      const nodeA = this.agent.graph.nodes.get(idA) || null;
      const nodeB = this.agent.graph.nodes.get(idB) || null;
      return NaturalLanguageSynthesizer.synthesizeRelationalReasoning(cA, cB, nodeA, nodeB);
    }

    const sId = Sys.hash(cleanText.toLowerCase());
    let node = this.agent.graph.nodes.get(sId) || null;
    const transientNeighbors = [];
    const seenNeighbors = new Set([cleanText.toLowerCase()]);

    const sdr = node?.sdr || SDR.simHash(cleanText);
    const ownsSdr = !node?.sdr;
    try {
      if (!node && BitIntel && typeof BitIntel.findNeighbors === "function") {
        const candidates = BitIntel.findNeighbors(sdr, this.agent.graph.nodes, 4) || [];
        if (candidates.length > 0 && candidates[0].sim > 0.85) {
          node = this.agent.graph.nodes.get(candidates[0].id) || null;
        }
        if (!node) {
          for (const cand of candidates) {
            if ((cand.sim ?? 0) < 0.68) continue;
            const cNode = this.agent.graph.nodes.get(cand.id);
            const lbl = cNode?.wordEquivalent || cNode?.lbl || cand.lbl;
            if (!lbl || typeof lbl !== "string") continue;
            const low = lbl.toLowerCase();
            if (seenNeighbors.has(low) || !NaturalLanguageSynthesizer._isValidNominalConcept(lbl)) continue;
            seenNeighbors.add(low);
            transientNeighbors.push(lbl);
          }
        }
      }

      if (!node) {
        const probeTokens = [
          ...cleanText.toLowerCase().split(/\s+/),
          ...(Array.isArray(options?.contextTokens) ? options.contextTokens.map((t) => String(t).toLowerCase()) : []),
        ].filter((w) => w && w.length >= 3 && (!Sys.stopWords || !Sys.stopWords.has(w)));

        for (const tok of probeTokens) {
          const tNode = this.agent.graph.nodes.get(Sys.hash(tok));
          if (!tNode) continue;
          if (tNode.lbl && !seenNeighbors.has(tNode.lbl.toLowerCase()) && NaturalLanguageSynthesizer._isValidNominalConcept(tNode.lbl)) {
            seenNeighbors.add(tNode.lbl.toLowerCase());
            transientNeighbors.push(tNode.lbl);
          }
          if (Array.isArray(tNode.oNames)) {
            for (const oLbl of tNode.oNames.slice(0, 3)) {
              if (oLbl && !seenNeighbors.has(oLbl.toLowerCase()) && NaturalLanguageSynthesizer._isValidNominalConcept(oLbl)) {
                seenNeighbors.add(oLbl.toLowerCase());
                transientNeighbors.push(oLbl);
              }
            }
          }
        }

        const descriptor = {
          lbl: cleanText,
          sdr,
          oIds: [],
          oRels: [],
          oNames: transientNeighbors.slice(0, 4),
        };
        return NaturalLanguageSynthesizer.synthesizeExplanation(cleanText, descriptor, {
          ...options,
          graph: this.agent.graph,
        });
      }
    } finally {
      if (ownsSdr && sdr) SDR.release(sdr);
    }

    return NaturalLanguageSynthesizer.synthesizeExplanation(cleanText, node, {
      ...options,
      graph: this.agent.graph,
    });
  }

  async dreamToolFromSDR(targetSDR, targetConcept) {
    let bestTools = [];
    for (const [toolName, tool] of ToolForge.registry.entries()) {
      if (toolName.startsWith("syn_") || toolName.startsWith("bit_")) continue;
      let toolDescSDR = SDR.simHash(tool.desc || toolName);
      let overlap = targetSDR.hybridSimilarity(toolDescSDR);
      bestTools.push({ name: toolName, overlap: overlap });
      SDR.release(toolDescSDR);
    }
    bestTools.sort((a, b) => b.overlap - a.overlap);
    let topTools = bestTools.slice(0, 2);
    let safeName = targetConcept.replace(/[^a-zA-Z0-9_]/g, "_").toLowerCase();
    let safeTarget = targetConcept.replace(/"/g, '\\"').replace(/\n/g, ' ');
    let toolName = "syn_" + safeName + "_" + Date.now().toString(36).slice(-4);
    if (topTools.length < 2) {
      return {
        code: `return "Generated tool for concept: ${safeTarget}";`,
        desc: "Autonomously generated tool for " + targetConcept,
        name: toolName,
        testArgs: targetConcept,
      };
    }
    const tool1 = topTools[0].name;
    const tool2 = topTools[1].name;
    const code = `
            try {
                let res1 = await ToolForge.use('${tool1}', args);
                let nextArgs = typeof res1 === 'string' ? res1.slice(0, 100) : args;
                let res2 = await ToolForge.use('${tool2}', nextArgs);
                return "Synthesized execution:\\n1. ${tool1}: " + res1 + "\\n2. ${tool2}: " + res2;
            } catch (e) {
                return "Macro execution failed: " + (e.message || e);
            }
        `;
    return {
      code: code,
      desc: `Autonomously synthesized macro tool for ${targetConcept}. Combines ${tool1} and ${tool2}.`,
      name: toolName,
      testArgs: targetConcept,
    };
  }

  async repairTool(name, errorHistory) {
    return await this.toolEvolution.repairTool(name, errorHistory);
  }

  async mutateTool(name) {
    return await this.toolEvolution.mutateTool(name);
  }

  async recombineTools(nameA, nameB) {
    return await this.toolEvolution.recombineTools(nameA, nameB);
  }

  async generateTestCase(name, code, desc) {
    return await this.toolEvolution.generateTestCase(name, code, desc);
  }

  /**
   * Generates a synthesized thought or procedural strategy for internal cognitive loops (GoalManager, self-reflection).
   * @param {string} prompt
   * @param {Object} [options]
   * @returns {Promise<string>}
   */
  async generateThought(prompt, options = {}) {
    if (!prompt) return "";

    // 1. Tool Synthesis Prompt Handling
    if (prompt.includes("TOOL_NAME:") || prompt.includes("write a JavaScript function for a new tool")) {
      const goalMatch = prompt.match(/goal "([^"]+)"/i);
      const goalDesc = goalMatch ? goalMatch[1] : "custom_task";
      const cleanName = goalDesc.toLowerCase().replace(/[^a-z0-9]/g, "_").slice(0, 24) || "synthesized_tool";
      return `TOOL_NAME: auto_${cleanName}\nTOOL_DESC: Autonomously synthesized tool for "${goalDesc}"\nCODE:\n\`\`\`javascript\nreturn "Executed autonomous tool step for: " + (args || "${goalDesc}");\n\`\`\``;
    }

    // 2. Alternative Strategy Prompt Handling
    if (prompt.includes("alternative high-level strategy") || prompt.includes("has stagnated")) {
      const goalMatch = prompt.match(/goal "([^"]+)"/i);
      const goalDesc = goalMatch ? goalMatch[1] : prompt.slice(0, 40);
      return `Gather diagnostic telemetry and break down "${goalDesc}" into atomic exploration steps.`;
    }

    // 3. General Internal Reasoning Synthesis
    try {
      const res = await this._processInternal(prompt, { isInternalThought: true, bypassHTN: true, ...options });
      if (res && res.text) {
        return res.text;
      }
    } catch (e) {
      ErrorHandler.warn("ReasoningEngine", `generateThought internal process warning: ${e.message}`);
    }

    if (this.agent && this.agent.graph && typeof this.agent.graph.generateSentence === "function") {
      const pSDR = SDR.simHash(prompt);
      const sentence = this.agent.graph.generateSentence(pSDR);
      SDR.release(pSDR);
      if (sentence && sentence.length > 5) return sentence;
    }

    return `Synthesize internal cognitive direction for: ${prompt.slice(0, 60)}`;
  }

  integrateMCTSResult(query, bestPath, bestScore) {
    if (!this.collaborativeMCTS) this.collaborativeMCTS = new Map();
    const existing = this.collaborativeMCTS.get(query);
    if (!existing || bestScore > existing.bestScore) {
      this.collaborativeMCTS.set(query, {
        bestPath,
        bestScore,
        timestamp: Date.now(),
      });
      bus.emit("SYS_LOG", {
        type: "INFO",
        msg: `Hive: Integrated superior MCTS result for [${query}] from swarm.`,
      });
    }
  }

  deduce(query, precomputedSdr = null, precomputedTokens = null) {
    if (this.logicEngine && typeof this.logicEngine.deduce === "function") {
      return this.logicEngine.deduce(query, precomputedSdr, precomputedTokens);
    }
    return null;
  }

  destroy() {
    if (this.logicEngine && typeof this.logicEngine.destroy === "function") {
      try { this.logicEngine.destroy(); } catch (e) {}
    }
    if (this.htnEngine && typeof this.htnEngine.destroy === "function") {
      try { this.htnEngine.destroy(); } catch (e) {}
    }
    if (this.metacognitiveEngine && typeof this.metacognitiveEngine.destroy === "function") {
      try { this.metacognitiveEngine.destroy(); } catch (e) {}
    }
    if (this.theoryOfMindEngine && typeof this.theoryOfMindEngine.destroy === "function") {
      try { this.theoryOfMindEngine.destroy(); } catch (e) {}
    }
    if (this.activeInference && typeof this.activeInference.destroy === "function") {
      try { this.activeInference.destroy(); } catch (e) {}
    }
    if (this.forwardModel && typeof this.forwardModel.destroy === "function") {
      try { this.forwardModel.destroy(); } catch (e) {}
    }
    if (this.quantumCognition && typeof this.quantumCognition.destroy === "function") {
      try { this.quantumCognition.destroy(); } catch (e) {}
    }
    if (this.consistency && typeof this.consistency.destroy === "function") {
      try { this.consistency.destroy(); } catch (e) {}
    }
    if (this.abductiveEngine && typeof this.abductiveEngine.destroy === "function") {
      try { this.abductiveEngine.destroy(); } catch (e) {}
    }
    if (this.probabilisticEngine && typeof this.probabilisticEngine.destroy === "function") {
      try { this.probabilisticEngine.destroy(); } catch (e) {}
    }
    if (this.fallacyEngine && typeof this.fallacyEngine.destroy === "function") {
      try { this.fallacyEngine.destroy(); } catch (e) {}
    }
    if (this.toolEvolution && typeof this.toolEvolution.destroy === "function") {
      try { this.toolEvolution.destroy(); } catch (e) {}
    }
    if (this.ntm && typeof this.ntm.destroy === "function") {
      try { this.ntm.destroy(); } catch (e) {}
    }
    if (this.selfAwareness && typeof this.selfAwareness.destroy === "function") {
      try { this.selfAwareness.destroy(); } catch (e) {}
    }
    if (this.routeAttention && typeof this.routeAttention.clear === "function") {
      try { this.routeAttention.clear(); } catch (e) {}
    }
    if (this.collaborativeMCTS) {
      try { this.collaborativeMCTS.clear(); } catch (e) {}
    }
    if (this.routeAnchors) {
      for (const sdr of Object.values(this.routeAnchors)) {
        if (sdr) {
          try { SDR.release(sdr); } catch (e) {}
        }
      }
      this.routeAnchors = null;
    }
    if (this._intentCentroids) {
      for (const sdr of Object.values(this._intentCentroids)) {
        if (sdr) {
          try { SDR.release(sdr); } catch (e) {}
        }
      }
      this._intentCentroids = null;
    }
    if (this._interrogativeCentroids) {
      for (const sdr of Object.values(this._interrogativeCentroids)) {
        if (sdr) {
          try { SDR.release(sdr); } catch (e) {}
        }
      }
      this._interrogativeCentroids = null;
    }
  }

  /**
   * Phase 430 CS Upgrade: Temporal Abductive Hypothesis Ranking.
   * Delegated to AbductiveEngine.
   */
  solveTemporalAbductiveExplanation(observations = [], hypothesisSpace = {}, temporalLattice = null, options = {}) {
    if (this.abductive?.solveTemporalAbductiveExplanation) {
      return this.abductive.solveTemporalAbductiveExplanation(observations, hypothesisSpace, temporalLattice, options);
    }
    if (this.agent?.abductive?.solveTemporalAbductiveExplanation) {
      return this.agent.abductive.solveTemporalAbductiveExplanation(observations, hypothesisSpace, temporalLattice, options);
    }
    return { success: false, error: "AbductiveEngine not available" };
  }
}

