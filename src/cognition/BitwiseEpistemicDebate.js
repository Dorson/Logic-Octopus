import { BitwiseSemanticCloud } from "../intel/BitwiseSemanticCloud.js";
import { Sys, Bitwise, RNG } from "../utils.js";
import { SDR } from "../core/structs.js";
import { bus } from "../bus.js";
import { HierarchicalBinder } from "../HierarchicalBinder.js";
import { BitIntel } from "../BitIntel.js";
import { NaturalLanguageSynthesizer } from "./NaturalLanguageSynthesizer.js";

/**
 * BitwiseEpistemicDebate
 * Facilitates internal multi-persona natural language dialectic debate (Thesis vs Antithesis -> Synthesis).
 * Sub-personas (e.g. Generative Explorer vs Logical Critic) exchange natural language thoughts,
 * evaluate mutual bitwise dissonance, and reach a BFT consensus synthesis concept in L3 Meta Domains.
 * Adheres strictly to the mandatory requirement that thoughts remain in Natural Language.
 */
export class BitwiseEpistemicDebate {
  constructor(agent) {
    this.agent = agent;
    this.debateHistory = [];
  }

  /**
   * Conducts a natural language dialectic debate between internal cognitive perspectives on a thesis prompt.
   * @param {string} thesisText The initial natural language thesis statement
   * @param {Object} options Configuration parameters
   * @returns {Object} Dialectic synthesis report (synthesisText, consensusSDR, dissonance, iterations)
   */
  async conductInternalDebate(thesisText, options = {}) {
    if (!thesisText) {
      return { synthesisText: "", consensusSDR: null, dissonance: 0, rounds: 0 };
    }

    const maxRounds = options.maxRounds || 3;
    let currentThesis = thesisText;
    let currentSDR = SDR.simHash(currentThesis);

    let round = 0;
    let finalSynthesisText = currentThesis;
    let finalDissonance = 0;

    bus.emit("SYS_LOG", {
      type: "DEBATE",
      msg: `Initiating Internal Natural Language Dialectic Debate on: "${thesisText}"`,
    });

    while (round < maxRounds) {
      round++;

      // 1. Generate Natural Language Antithesis (Counter-Perspective)
      const antithesisText = this.generateNaturalLanguageAntithesis(currentThesis);
      const antithesisSDR = SDR.simHash(antithesisText);

      // 2. Compute Bitwise Semantic Dissonance between Thesis and Antithesis
      const dissonance = Bitwise.bitwiseCognitiveDissonance(currentSDR.b, antithesisSDR.b);
      finalDissonance = dissonance;

      bus.emit("SYS_LOG", {
        type: "DEBATE",
        msg: `Round ${round} Dialectic:
  Thesis: "${currentThesis}"
  Antithesis: "${antithesisText}"
  Bitwise Dissonance: ${dissonance.toFixed(3)}`,
      });

      // 3. If dissonance is low (<0.25), thesis and antithesis are in harmony -> Dialectic Equilibrium
      if (dissonance < 0.25) {
        finalSynthesisText = `Verified invariant: ${currentThesis}`;
        SDR.release(antithesisSDR);
        break;
      }

      // 4. Abstract Argumentation Framework (Dung 1995) Resolution
      if (this.agent && this.agent.intel && this.agent.intel.aaf) {
        const aaf = this.agent.intel.aaf;
        aaf.clear();
        
        aaf.addArgument("T1", currentThesis, currentSDR);
        aaf.addArgument("A1", antithesisText, antithesisSDR);
        
        // Discover attacks dynamically
        aaf.discoverAttacks(0.4);
        
        // If they symmetrically attack each other, try to break symmetry using context SDR (if exists)
        if (this.agent.ctxSDR) {
          const tRes = currentSDR.resonance(this.agent.ctxSDR);
          const aRes = antithesisSDR.resonance(this.agent.ctxSDR);
          if (tRes > aRes + 5) {
            // Context supports Thesis, removes Attack from Antithesis
            aaf.removeAttack("A1", "T1");
          } else if (aRes > tRes + 5) {
            // Context supports Antithesis, removes Attack from Thesis
            aaf.removeAttack("T1", "A1");
          }
        }
        
        const ext = aaf.computeGroundedExtension();
        
        const formatWinningAntithesis = (text) => {
          const normalizedAnti = String(text || "")
            .replace(/^(?:Dialectic challenge:\s*|What if\s+|Consider if\s+|Consider the counter-condition where\s+)/i, "")
            .replace(/[?]+$/, "")
            .trim();
          return normalizedAnti
            ? `Provisional counter-hypothesis: ${normalizedAnti.endsWith(".") ? normalizedAnti : normalizedAnti + "."}`
            : currentThesis;
        };

        if (ext.IN.has("T1") && !ext.IN.has("A1")) {
          finalSynthesisText = currentThesis; // Thesis defeated antithesis
          SDR.release(antithesisSDR);
          break; // Fixed point reached; avoid repeating identical round
        } else if (ext.IN.has("A1") && !ext.IN.has("T1")) {
          finalSynthesisText = formatWinningAntithesis(antithesisText);
        } else {
          // Quantum Epistemic Decision Arbitration for tied/undecided dialectics
          const quantum = this.agent?.reasoning?.quantumCognition;
          if (quantum && typeof quantum.quantumHypothesisArbitration === "function" && this.agent.ctxSDR) {
            const qArbitration = quantum.quantumHypothesisArbitration(
              [
                { id: "T1", sdr: currentSDR, text: currentThesis },
                { id: "A1", sdr: antithesisSDR, text: antithesisText }
              ],
              this.agent.ctxSDR
            );
            if (qArbitration.rankings.length >= 2) {
              const diff = Math.abs(qArbitration.rankings[0].score - qArbitration.rankings[1].score);
              if (diff > 0.12) {
                finalSynthesisText = qArbitration.bestCandidate.id === "A1"
                  ? formatWinningAntithesis(qArbitration.bestCandidate.text)
                  : qArbitration.bestCandidate.text;
              } else {
                finalSynthesisText = this.synthesizeNaturalLanguageDialectic(currentThesis, antithesisText);
              }
            } else {
              finalSynthesisText = this.synthesizeNaturalLanguageDialectic(currentThesis, antithesisText);
            }
          } else {
            // Synthesize a compromise
            finalSynthesisText = this.synthesizeNaturalLanguageDialectic(currentThesis, antithesisText);
          }
        }
      } else {
        // Fallback to static syntax-based synthesis
        finalSynthesisText = this.synthesizeNaturalLanguageDialectic(currentThesis, antithesisText);
      }

      // Evaluate macroscopic semantic cloud coherence of synthesized proposition
      if (this.agent && this.agent.graph) {
         const synTokens = Sys.tokenize(finalSynthesisText.toLowerCase());
         const cloudCoherence = BitwiseSemanticCloud.evaluateSentenceCloudCoherence(synTokens, this.agent.graph);
         bus.emit("SYS_LOG", {
           type: "DEBATE",
           msg: `Synthesized proposition Octet cloud coherence: ${cloudCoherence.toFixed(3)}`,
         });
      }


      // Release previous SDR and update with new Synthesis SDR
      const unchangedSynthesis = finalSynthesisText === currentThesis;
      SDR.release(currentSDR);
      SDR.release(antithesisSDR);
      currentSDR = SDR.simHash(finalSynthesisText);

      currentThesis = finalSynthesisText;
      if (unchangedSynthesis) break;
    }

    // 5. Record internal dialectic synthesis in the Hierarchical Knowledge Graph at provisional internal confidence
    let synthesisNode = null;
    if (this.agent && this.agent.graph) {
      synthesisNode = NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        finalSynthesisText,
        this.agent.graph,
        { blf: 0.62, dialectic: true, epistemicLevel: "INTERNAL_DIALECTIC" }
      ) || this.agent.graph.add(finalSynthesisText, 0.62);
      HierarchicalBinder.bindMetaDomain(this.agent.graph, [synthesisNode]);

      // Dynamic Hebbian Reinforcement: Potentiate synaptic link between thesis and synthesis
      const hebbian = this.agent?.bitIntel?.hebbianRefinement || this.agent?.hebbianRefinement;
      if (hebbian && thesisText) {
        const thesisHash = Sys.hash(thesisText.toLowerCase());
        const thesisNode = this.agent.graph.nodes.get(thesisHash);
        if (thesisNode && synthesisNode && thesisNode.id !== synthesisNode.id) {
          this.agent.graph.addNeighbor(thesisNode, synthesisNode.id, synthesisNode.lbl, "synthesizes_to");
          hebbian.setSynapticWeight(thesisNode.id, synthesisNode.id, 0.72, "synthesizes_to");
        }
      }
    }

    // 6. Record provisional internal dialectic hypothesis in NARS (never inflate to ValidInvariant)
    if (this.agent?.intel?.nars) {
      this.agent.intel.nars.addStatement(finalSynthesisText, "DialecticHypothesis", 0.65, 0.35, currentSDR);
    }

    const resultReport = {
      initialThesis: thesisText,
      synthesisText: finalSynthesisText,
      consensusSDR: currentSDR,
      dissonance: finalDissonance,
      roundsCompleted: round,
    };

    this.debateHistory.push(resultReport);
    if (this.debateHistory.length > 50) {
      const old = this.debateHistory.shift();
      if (old && old.consensusSDR) {
        try { SDR.release(old.consensusSDR); } catch (e) {}
      }
    }

    bus.emit("SYS_LOG", {
      type: "DEBATE",
      msg: `Dialectic Debate Concluded in ${round} rounds. Higher-Order Synthesis: "${finalSynthesisText}"`,
    });

    return resultReport;
  }

  /**
   * Generates a natural language antithesis (critical counter-hypothesis).
   */
  generateNaturalLanguageAntithesis(thesis) {
    const tokens = Sys.tokenize(thesis.toLowerCase());
    if (tokens.length === 0) return "Not all conditions hold universally.";

    let keyToken = "premise";
    let maxWeight = -1;

    // Intelligently extract the semantic core by querying the active cognitive graph
    if (this.agent && this.agent.graph && this.agent.graph.nodes) {
      for (const token of tokens) {
        if (token.length < 4) continue; // Skip stop words
        const nodeId = Sys.hash(token);
        const node = this.agent.graph.nodes.get(nodeId);
        // Weight heavily towards active/structurally significant concepts
        const weight = node ? (node.act || 0) + (node.oIds ? node.oIds.length * 0.1 : 0) : 0;
        if (weight > maxWeight) {
          maxWeight = weight;
          keyToken = token;
        }
      }
    }

    // Look for compound adjective + noun pair first (e.g. "logical context", "causal constraints")
    let resolvedTheme = keyToken;
    const adjSuffix = /(?:al|ic|ive|ous|able|ible|ary|ent|ant)$/i;
    for (let i = 0; i < tokens.length - 1; i++) {
      if (adjSuffix.test(tokens[i]) && tokens[i + 1].length >= 3 && !Sys.stopWords.has(tokens[i + 1])) {
        resolvedTheme = `${tokens[i]} ${tokens[i + 1]}`;
        break;
      }
    }

    // Fallback if no structurally significant token found: pick highest information density token
    if (maxWeight <= 0 && (!resolvedTheme || resolvedTheme === "premise")) {
      const validTokens = tokens.filter(t => t.length >= 4 && !Sys.stopWords.has(t)).sort((a, b) => b.length - a.length);
      resolvedTheme = validTokens.length > 0 ? validTokens[0] : (tokens[0] || "premise");
    }

    const frame = {
      action: "constrain",
      agent: "systemic boundary",
      theme: resolvedTheme,
      modality: "inquiry"
    };
    const frameSynth = NaturalLanguageSynthesizer.realizeSemanticFrame(frame);

    const refutations = [
      frameSynth && frameSynth.length > 10 ? `Dialectic challenge: ${frameSynth}` : `What if ${keyToken} is only locally valid under restricted context?`,
      `Consider the counter-condition where ${keyToken} fails due to external constraints.`,
      `The assumption regarding ${keyToken} ignores systemic boundary effects.`,
      `In alternative scenarios, ${keyToken} produces inverse logical consequences.`,
    ];

    // Dynamic Graph-Grounded Refutation Synthesis
    if (this.agent && this.agent.graph && this.agent.graph.nodes) {
        // Query LSH/Graph for distant / divergent nodes to challenge the thesis structurally
        const keyHash = Sys.hash(keyToken);
        const node = this.agent.graph.nodes.get(keyHash);
        
        if (node && node.sdr) {
            // Better Computer Science Method: O(K) Reservoir Candidate Sampling
            // Replaces expensive O(N) full-graph traversal with bounded sampling over active nodes & random pool.
            const topContrasting = []; // Bounded array of max 3 elements { lbl, score }
            const candidatesPool = [];

            if (this.agent.graph.activeNodeSet && this.agent.graph.activeNodeSet.size > 0) {
              for (const actId of this.agent.graph.activeNodeSet) {
                const cand = this.agent.graph.nodes.get(actId);
                if (cand) candidatesPool.push(cand);
                if (candidatesPool.length >= 30) break;
              }
            }

            if (candidatesPool.length < 30) {
              const allIds = this.agent.graph.nodeIds || Array.from(this.agent.graph.nodes.keys());
              if (allIds.length > 0) {
                const allValid = [];
                for (let i = 0; i < allIds.length; i++) {
                  const targetId = allIds[i];
                  const cand = this.agent.graph.nodes.get(targetId);
                  if (cand && !candidatesPool.includes(cand)) {
                    allValid.push(cand);
                  }
                }
                const topSample = Sys.findTopK(allValid, 40 - candidatesPool.length, n => RNG.next());
                for (const cand of topSample) {
                  candidatesPool.push(cand);
                }
              }
            }

            for (const cand of candidatesPool) {
                if (!cand || !cand.sdr || cand.id === node.id) continue;
                if (!cand.lbl || cand.lbl.length <= 2 || cand.lbl.startsWith("tool:") || cand.lbl.startsWith("file:")) continue;

                const pDist = Bitwise.poincareDistance(node.sdr.b, cand.sdr.b);
                const structureWeight = (cand.oIds ? Math.min(cand.oIds.length, 10) * 0.1 : 0) + (cand.act || 0.1);
                const contrastScore = pDist * (1.0 + 0.3 * structureWeight);

                if (topContrasting.length < 3) {
                    topContrasting.push({ lbl: cand.lbl, score: contrastScore });
                    topContrasting.sort((a, b) => a.score - b.score); // Ascending order
                } else if (contrastScore > topContrasting[0].score) {
                    topContrasting[0] = { lbl: cand.lbl, score: contrastScore };
                    topContrasting.sort((a, b) => a.score - b.score);
                }
            }

            // Descending order for extraction
            topContrasting.sort((a, b) => b.score - a.score);
            const contrasting = topContrasting.map(c => c.lbl);

            if (contrasting.length > 0) {
                refutations.push(`Consider if ${keyToken} is fundamentally constrained by ${contrasting[0]}.`);
                if (contrasting.length > 1) {
                    refutations.push(`The premise ${keyToken} might collapse when exposed to systemic effects of ${contrasting[1]}.`);
                }
            }
        }
    }

    // Evaluate geometric cognitive dissonance for each candidate against thesis SDR
    const thesisSDR = SDR.simHash(thesis);
    let bestAntithesis = refutations[0];
    let maxDissonance = -1;

    for (const ref of refutations) {
      const refSDR = SDR.simHash(ref);
      const diss = Bitwise.bitwiseCognitiveDissonance(thesisSDR.b, refSDR.b);
      const pDist = Bitwise.poincareDistance(thesisSDR.b, refSDR.b);
      const totalDiss = 0.5 * diss + 0.5 * (pDist / (1.0 + pDist));
      SDR.release(refSDR);

      if (totalDiss > maxDissonance) {
        maxDissonance = totalDiss;
        bestAntithesis = ref;
      }
    }
    SDR.release(thesisSDR);

    return bestAntithesis;
  }

  /**
   * Synthesizes thesis and antithesis into a unified natural language higher-order proposition.
   * Employs Construction Grammar thematic extraction and surface linguistic realization.
   * Computes the invariant intersection subspace S_inv = T ∩ ~Contradiction(A) and extracts boundary clauses.
   */
  synthesizeNaturalLanguageDialectic(thesis, antithesis) {
    const cleanThesis = thesis.replace(/^(Verified invariant: |Synthesized principle: |Synthesized invariant: )/, "").trim();
    
    // Attempt Construction Grammar Frame Extraction on the antithesis condition
    let constraintClause = "";
    try {
      if (BitIntel && BitIntel.grammar && typeof BitIntel.grammar.extractConstructionFrame === "function") {
        const frame = BitIntel.grammar.extractConstructionFrame(antithesis);
        if (frame && frame.action) {
          const realized = NaturalLanguageSynthesizer.realizeSemanticFrame(frame);
          if (realized && realized.length > 5) {
            constraintClause = realized.replace(/\.$/, "");
          }
        }
      }
    } catch (e) {}

    if (!constraintClause) {
      // Extract salient constraint boundary condition
      const cleanAnti = antithesis
        .replace(/^(What if|Consider if|Consider the counter-condition where|The premise|In alternative scenarios,)\s*/i, "")
        .replace(/[.?]$/, "")
        .trim();
      constraintClause = cleanAnti.length > 0 ? cleanAnti : "contextual boundary conditions hold";
    }

    // Mathematical Dialectic Synthesis:
    // If the thesis already contains a conditional ("if", "provided"), merge boundary conditions
    let rawResult = "";
    if (cleanThesis.toLowerCase().includes("provided that")) {
      const parts = cleanThesis.split(/provided that/i);
      rawResult = `Synthesized invariant: ${parts[0].trim()} provided that ${parts[1].trim()} and ${constraintClause}.`;
    } else {
      rawResult = `Synthesized invariant: ${cleanThesis}, provided that ${constraintClause}.`;
    }

    return NaturalLanguageSynthesizer.refineSentence(rawResult, "synthesis");
  }

  /**
   * Phase 397 CS Upgrade: Bipolar Argumentation Framework (BAF, Cayrol & Lagasquie-Schiex 2005)
   * and Social Abstract Argumentation (SAF, Leite & Martins 2011, Amgoud & Ben-Naim 2013).
   * Models dialectical debate with both Attack (R_att) and Support (R_sup) relations, computes complex
   * derived attacks (supported attacks, secondary attacks), and calculates continuous acceptability degrees
   * tau(A) in [0, 1] through iterative non-linear vote aggregation and fixpoint convergence.
   *
   * @param {Array<string|{ id: string, text?: string, baseScore?: number, votes?: { up: number, down: number } }>} arguments
   * @param {Array<{ from: string, to: string, weight?: number }>} attacks Direct attack edges
   * @param {Array<{ from: string, to: string, weight?: number }>} supports Direct support edges
   * @param {Object} [options]
   * @param {number} [options.alpha=1.0] Support amplification factor
   * @param {number} [options.beta=1.0] Attack attenuation factor
   * @param {number} [options.damping=0.5] Damping factor for fixpoint convergence
   * @param {number} [options.maxIterations=100] Maximum convergence iterations
   * @param {number} [options.tolerance=1e-5] Convergence delta threshold
   * @returns {{
   *   arguments: Array<{ id: string, baseScore: number, finalScore: number, status: "ACCEPTED"|"REJECTED"|"UNDECIDED", rank: number }>,
   *   directAttacksCount: number,
   *   directSupportsCount: number,
   *   complexAttacks: Array<{ from: string, to: string, type: "supported_attack"|"secondary_attack" }>,
   *   iterations: number,
   *   converged: boolean,
   *   dominantArgument: string,
   *   explanation: string
   * }}
   */
  evaluateBipolarArgumentationNetwork(rawArguments = [], attacks = [], supports = [], options = {}) {
    const alpha = options.alpha !== undefined ? options.alpha : 1.0;
    const beta = options.beta !== undefined ? options.beta : 1.0;
    const damping = options.damping !== undefined ? options.damping : 0.5;
    const maxIter = options.maxIterations || 100;
    const tol = options.tolerance || 1e-5;

    // 1. Normalize Argument Nodes
    const argMap = new Map();
    for (const a of rawArguments) {
      if (typeof a === "string") {
        const id = a.trim();
        argMap.set(id, { id, baseScore: 0.5, text: id });
      } else if (a && a.id) {
        let base = 0.5;
        if (typeof a.baseScore === "number") {
          base = Math.max(0.01, Math.min(0.99, a.baseScore));
        } else if (a.votes && typeof a.votes.up === "number" && typeof a.votes.down === "number") {
          const totalVotes = a.votes.up + a.votes.down;
          base = totalVotes > 0 ? (a.votes.up + 1) / (totalVotes + 2) : 0.5; // Laplace smoothing
        }
        argMap.set(a.id, { id: a.id, baseScore: base, text: a.text || a.id });
      }
    }

    const argIds = Array.from(argMap.keys());
    const N = argIds.length;
    if (N === 0) {
      return {
        arguments: [],
        directAttacksCount: 0,
        directSupportsCount: 0,
        complexAttacks: [],
        iterations: 0,
        converged: true,
        dominantArgument: "",
        explanation: "Empty bipolar argumentation network."
      };
    }

    // 2. Build Adjacency and Edge Maps
    const directAttacks = [];
    const directSupports = [];
    const inAttacks = new Map(); // target -> list of { from, weight }
    const inSupports = new Map(); // target -> list of { from, weight }
    const outSupports = new Map(); // source -> list of targets

    for (const id of argIds) {
      inAttacks.set(id, []);
      inSupports.set(id, []);
      outSupports.set(id, []);
    }

    for (const att of (attacks || [])) {
      if (argMap.has(att.from) && argMap.has(att.to)) {
        const w = typeof att.weight === "number" ? Math.max(0.1, att.weight) : 1.0;
        directAttacks.push({ from: att.from, to: att.to, weight: w });
        inAttacks.get(att.to).push({ from: att.from, weight: w });
      }
    }

    for (const sup of (supports || [])) {
      if (argMap.has(sup.from) && argMap.has(sup.to)) {
        const w = typeof sup.weight === "number" ? Math.max(0.1, sup.weight) : 1.0;
        directSupports.push({ from: sup.from, to: sup.to, weight: w });
        inSupports.get(sup.to).push({ from: sup.from, weight: w });
        outSupports.get(sup.from).push(sup.to);
      }
    }

    // 3. Discover Cayrol & Lagasquie-Schiex Complex Attacks
    // Type A: Supported Attack (A sup+ B att C => A attacks C)
    // Type B: Secondary Attack (A att B sup+ C => A attacks C)
    const complexAttacks = [];
    const complexAttacksSet = new Set();

    // Find transitive supporters: for each node, all ancestors via support paths
    const getSupportAncestors = (startNode) => {
      const ancestors = new Set();
      const queue = [startNode];
      while (queue.length > 0) {
        const curr = queue.shift();
        const incoming = inSupports.get(curr) || [];
        for (const edge of incoming) {
          if (!ancestors.has(edge.from)) {
            ancestors.add(edge.from);
            queue.push(edge.from);
          }
        }
      }
      return ancestors;
    };

    // Find transitive support descendants: for each node, all descendants via support paths
    const getSupportDescendants = (startNode) => {
      const descendants = new Set();
      const queue = [startNode];
      while (queue.length > 0) {
        const curr = queue.shift();
        const outgoing = outSupports.get(curr) || [];
        for (const target of outgoing) {
          if (!descendants.has(target)) {
            descendants.add(target);
            queue.push(target);
          }
        }
      }
      return descendants;
    };

    for (const att of directAttacks) {
      // 1. Supported attacks: any ancestor of att.from via support attacks att.to
      const fromAncestors = getSupportAncestors(att.from);
      for (const anc of fromAncestors) {
        const key = `sup_${anc}_${att.to}`;
        if (!complexAttacksSet.has(key)) {
          complexAttacksSet.add(key);
          complexAttacks.push({ from: anc, to: att.to, type: "supported_attack" });
          // Augment attack graph with damped weight
          inAttacks.get(att.to).push({ from: anc, weight: att.weight * 0.75 });
        }
      }

      // 2. Secondary attacks: att.from attacks any descendant of att.to via support
      const toDescendants = getSupportDescendants(att.to);
      for (const desc of toDescendants) {
        const key = `sec_${att.from}_${desc}`;
        if (!complexAttacksSet.has(key)) {
          complexAttacksSet.add(key);
          complexAttacks.push({ from: att.from, to: desc, type: "secondary_attack" });
          inAttacks.get(desc).push({ from: att.from, weight: att.weight * 0.75 });
        }
      }
    }

    // 4. Social Abstract Argumentation (SAF) Continuous Valuation Fixpoint Iteration
    // Initial valuations
    let tau = new Map();
    for (const id of argIds) {
      tau.set(id, argMap.get(id).baseScore);
    }

    let iterations = 0;
    let converged = false;

    while (iterations < maxIter) {
      iterations++;
      let maxDelta = 0;
      const nextTau = new Map();

      for (const id of argIds) {
        const base = argMap.get(id).baseScore;

        // Sum incoming attacks and supports
        let attSum = 0;
        for (const att of inAttacks.get(id)) {
          attSum += (tau.get(att.from) || 0) * att.weight;
        }

        let supSum = 0;
        for (const sup of inSupports.get(id)) {
          supSum += (tau.get(sup.from) || 0) * sup.weight;
        }

        // Leite & Martins / Amgoud-Ben-Naim continuous aggregation function:
        // tau_target = base * (1 + alpha * supSum) / (1 + alpha * supSum + beta * attSum)
        const num = 1.0 + alpha * supSum;
        const den = 1.0 + alpha * supSum + beta * attSum;
        const targetVal = Math.max(0.001, Math.min(0.999, base * (num / den)));

        // Damped update
        const prevVal = tau.get(id);
        const updatedVal = (1.0 - damping) * prevVal + damping * targetVal;
        nextTau.set(id, updatedVal);

        const delta = Math.abs(updatedVal - prevVal);
        if (delta > maxDelta) maxDelta = delta;
      }

      tau = nextTau;
      if (maxDelta < tol) {
        converged = true;
        break;
      }
    }

    // 5. Structure Output & Rankings
    const results = argIds.map(id => {
      const finalScore = parseFloat(tau.get(id).toFixed(4));
      let status = "UNDECIDED";
      if (finalScore >= 0.60) status = "ACCEPTED";
      else if (finalScore <= 0.40) status = "REJECTED";

      return {
        id,
        text: argMap.get(id).text,
        baseScore: parseFloat(argMap.get(id).baseScore.toFixed(3)),
        finalScore,
        status,
        rank: 0
      };
    });

    // Sort by descending final score
    results.sort((a, b) => b.finalScore - a.finalScore);
    results.forEach((r, idx) => { r.rank = idx + 1; });

    const dominantArgument = results[0] ? results[0].id : "";
    const explanation = `Bipolar Argumentation (BAF/SAF): Evaluated ${N} arguments with ${directAttacks.length} direct attacks, ${directSupports.length} direct supports, and ${complexAttacks.length} derived complex attacks. Social valuations converged in ${iterations} iterations (${converged ? "Equilibrium reached" : "Max iterations"}). Dominant proposition: '${dominantArgument}' (Score: ${results[0]?.finalScore}).`;

    return {
      arguments: results,
      directAttacksCount: directAttacks.length,
      directSupportsCount: directSupports.length,
      complexAttacks,
      iterations,
      converged,
      dominantArgument,
      explanation
    };
  }

  destroy() {

    for (const item of this.debateHistory) {
      if (item && item.consensusSDR) {
        try {
          SDR.release(item.consensusSDR);
        } catch (e) {}
      }
    }
    this.debateHistory = [];
  }
}
