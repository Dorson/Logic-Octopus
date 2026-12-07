import { SDR } from "../core/structs.js";
import { Sys, Profiler, Bitwise } from "../utils.js";
import { bus } from "../bus.js";
import { BitIntel } from "../BitIntel.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";
import { ThoughtLogger } from "../cognition/ThoughtLogger.js";

export class FallacyEngine {
  constructor(agent) {
    this.agent = agent;
    this.adHominemCentroid = SDR.simHash("stupid idiot fool moron dumb attack character insult you are wrong because");
    this.authorityCentroid = SDR.simHash("expert says science says authority dictates proven because i said so official truth");
    this.evidenceCentroid = SDR.simHash("evidence data proof study research logically statistically");
    this.falseDilemmaCentroid = SDR.simHash("either you are with us or against us only two choices black or white binary options no middle ground");
    this.postHocCentroid = SDR.simHash("after this therefore because of this happened before so caused correlation equals causation sequence implies cause");
    this.strawManCentroid = SDR.simHash("so you are saying completely absurd extreme exaggerating claim ridiculously distorted version of argument");
    this.appealToIgnoranceCentroid = SDR.simHash("nobody has proven false cannot disprove unproven therefore true lack of evidence proof absence of evidence");
    this.slipperySlopeCentroid = SDR.simHash("if this happens then disaster catastrophe ruin collapse cascade unstoppable chain reaction chaos doom");
    this.circularReasoningCentroid = SDR.simHash("true because it is true self evident circular premise assumes conclusion petitio principii");
    this.sunkCostCentroid = SDR.simHash("invested too much spent money time effort wasted cannot give up now must continue sunk cost already put in");
    this.gamblersCentroid = SDR.simHash("streak due to win loss row probability overdue red black random coin flip next time guaranteed chance");
  }

  /**
   * Attempts to detect logical fallacies in a given statement.
   * @param {string} statement
   * @param {Object} [graph] Optional graph for memory crystallization
   * @returns {Object|null} Fallacy details or null if none detected.
   */
  detectFallacy(statement, graph = null) {
    const res = this._rawDetectFallacy(statement);
    if (res) {
      const fallacySentence = `Logical Fallacy Detected [${res.type}]: ${res.msg}`;
      res.fallacySentence = fallacySentence;

      const targetGraph = graph || this.agent?.graph;
      if (targetGraph) {
        NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
          fallacySentence,
          targetGraph,
          { blf: 0.1, fallacyDetected: true }
        );

        // Active Epistemic Immune Reaction: Depress synaptic weights between fallacious premise and conclusion
        const hebbian = this.agent?.bitIntel?.hebbianRefinement || this.agent?.hebbianRefinement;
        if (hebbian && (res.premise || res.conceptA) && (res.conclusion || res.conceptB)) {
          const pName = (res.premise || res.conceptA).toLowerCase().trim();
          const cName = (res.conclusion || res.conceptB).toLowerCase().trim();
          const pId = Sys.hash(pName);
          const cId = Sys.hash(cName);
          
          hebbian.setSynapticWeight(pId, cId, 0.05, `refuted_${res.type.toLowerCase()}`);
          
          const pNode = targetGraph.nodes.get(pId);
          const cNode = targetGraph.nodes.get(cId);
          if (pNode) pNode.blf = Math.max(0.1, (pNode.blf || 0.5) * 0.7);
          if (cNode) cNode.blf = Math.max(0.1, (cNode.blf || 0.5) * 0.7);
        }
      }
      ThoughtLogger.appendScratchpad(fallacySentence).catch(() => {});
    }
    return res;
  }

  _rawDetectFallacy(statement) {
    const t = statement.toLowerCase();

    // 1. Circular Reasoning (A because A / Begging the Question) - Upgraded with Semantic Similarity & HDC Centroid
    const circularConnectors = [" because ", " therefore ", " so ", " since ", " entails ", " implies "];
    for (const conn of circularConnectors) {
      if (t.includes(conn)) {
        const parts = t.split(conn);
        if (parts.length >= 2) {
          const p1 = parts[0].replace(/[^\w\s]/g, "").trim();
          const p2 = parts[1].replace(/[^\w\s]/g, "").trim();
          if (p1.length >= 3 && p2.length >= 3) {
            if (p1 === p2 || (p1.length > 8 && p2.length > 8 && (p1.includes(p2) || p2.includes(p1)))) {
              return {
                type: "CIRCULAR_REASONING",
                msg: `Statement justifies itself with an identical or semantically circular premise ("${p1}" <=> "${p2}").`,
                premise: p1,
                conclusion: p2
              };
            }
            const p1SDR = SDR.simHash(p1);
            const p2SDR = SDR.simHash(p2);
            const sim = p1SDR.hybridSimilarity(p2SDR);
            SDR.release(p1SDR);
            SDR.release(p2SDR);
            if (sim > 0.45) {
              return {
                type: "CIRCULAR_REASONING",
                msg: `Statement justifies itself with a semantically equivalent premise (Hybrid Similarity: ${(sim * 100).toFixed(1)}%).`,
                premise: p1,
                conclusion: p2
              };
            }
          }
        }
      }
    }

    // 2. Affirming the Consequent (If P then Q; Q; therefore P)
    // Matches patterns like "if P then Q. Since Q, therefore P" or "if P then Q, Q happened so P"
    const affirmConsequentMatch = t.match(/if\s+(.+?)\s+then\s+(.+?)(?:[.;,]|\band\b)\s*(?:since|given that|because|as)?\s*(.+?)(?:\s+(?:happened|is true|occurred))?\s*(?:,|;)?\s*(?:therefore|so|thus|it follows that)\s*(.+)/i);
    if (affirmConsequentMatch) {
      const p1 = affirmConsequentMatch[1].trim();
      const q1 = affirmConsequentMatch[2].trim();
      const q2 = affirmConsequentMatch[3].trim();
      const p2 = affirmConsequentMatch[4].trim();

      const p1SDR = SDR.simHash(p1);
      const q1SDR = SDR.simHash(q1);
      const q2SDR = SDR.simHash(q2);
      const p2SDR = SDR.simHash(p2);

      const stem = (str) => str.toLowerCase().replace(/ed\b|ing\b|s\b|es\b|the\b|it\b/g, "").replace(/\s+/g, " ").trim();
      const qMatch = q1SDR.hybridSimilarity(q2SDR) > 0.28 || q2.includes(q1) || q1.includes(q2) || stem(q1) === stem(q2);
      const pMatch = p1SDR.hybridSimilarity(p2SDR) > 0.28 || p2.includes(p1) || p1.includes(p2) || stem(p1) === stem(p2);

      SDR.release(p1SDR);
      SDR.release(q1SDR);
      SDR.release(q2SDR);
      SDR.release(p2SDR);

      if (qMatch && pMatch) {
        return {
          type: "AFFIRMING_THE_CONSEQUENT",
          msg: `Formal Fallacy: Affirming the consequent (P => Q, Q |- P). Truth of consequent does not guarantee truth of antecedent.`,
          premise: p1,
          consequent: q1
        };
      }
    }

    // 3. Denying the Antecedent (If P then Q; not P; therefore not Q)
    const denyAntecedentMatch = t.match(/if\s+(.+?)\s+then\s+(.+?)(?:[.;,]|\band\b)\s*(?:since|given that|because)?\s*(?:not\s+|it is not the case that\s+)(.+?)\s*(?:,|;)?\s*(?:therefore|so|thus|it follows that)\s*(?:not\s+|it is not the case that\s+)(.+)/i);
    if (denyAntecedentMatch) {
      const p1 = denyAntecedentMatch[1].trim();
      const q1 = denyAntecedentMatch[2].trim();
      const notP = denyAntecedentMatch[3].trim();
      const notQ = denyAntecedentMatch[4].trim();

      const p1SDR = SDR.simHash(p1);
      const q1SDR = SDR.simHash(q1);
      const notPSDR = SDR.simHash(notP);
      const notQSDR = SDR.simHash(notQ);

      const pMatch = p1SDR.hybridSimilarity(notPSDR) > 0.42 || notP.includes(p1) || p1.includes(notP);
      const qMatch = q1SDR.hybridSimilarity(notQSDR) > 0.42 || notQ.includes(q1) || q1.includes(notQ);

      SDR.release(p1SDR);
      SDR.release(q1SDR);
      SDR.release(notPSDR);
      SDR.release(notQSDR);

      if (pMatch && qMatch) {
        return {
          type: "DENYING_THE_ANTECEDENT",
          msg: `Formal Fallacy: Denying the antecedent (P => Q, ~P |- ~Q). False antecedent does not entail false consequent.`,
          premise: p1,
          consequent: q1
        };
      }
    }

    // 4. Slippery Slope Detection (Unproven multi-step conditional cascade leading to extreme consequence)
    const slopeMatch = t.match(/if\s+(.+?)\s+then\s+(.+?)(?:\s+and\s+if|\s+then|\s+which leads to|\s+which results in|\s+eventually)\s+(.+)/i);
    if (slopeMatch) {
      const consequence = slopeMatch[3].trim();
      const cSDR = SDR.simHash(consequence);
      const slopeSim = cSDR.hybridSimilarity(this.slipperySlopeCentroid);
      SDR.release(cSDR);
      if (slopeSim > 0.35 || t.includes("disaster") || t.includes("ruin") || t.includes("catastrophe") || t.includes("chaos")) {
        return {
          type: "SLIPPERY_SLOPE",
          msg: "Informal Fallacy: Slippery Slope. Unjustified chain of conditional transitions asserting catastrophic end-states without demonstrating intermediate necessity.",
          chain: [slopeMatch[1], slopeMatch[2], slopeMatch[3]]
        };
      }
    }

    // 5. False Dilemma Structural Detection (Explicit binary forcing)
    const eitherOrMatch = t.match(/\beither\s+(.+?)\s+or\s+(.+)/i);
    if (eitherOrMatch) {
      let alternativesText = "";
      const optA = eitherOrMatch[1].trim();
      const optB = eitherOrMatch[2].trim();
      if (this.agent && this.agent.graph && this.agent.graph.nodes) {
        const aSDR = SDR.simHash(optA);
        const bSDR = SDR.simHash(optB);
        const midSDR = SDR.superposeSparsify([aSDR, bSDR], 24);
        const midNeighbors = BitIntel.findNeighbors(midSDR, this.agent.graph.nodes, 2);
        SDR.release(aSDR);
        SDR.release(bSDR);
        SDR.release(midSDR);
        const validAlts = midNeighbors
          .filter(n => n.lbl && !optA.includes(n.lbl) && !optB.includes(n.lbl))
          .map(n => n.lbl);
        if (validAlts.length > 0) {
          alternativesText = ` Unconsidered intermediate/alternative states in knowledge graph: [${validAlts.join(", ")}].`;
        }
      }
      return {
        type: "FALSE_DILEMMA",
        msg: `Informal Fallacy: False Dilemma. Artificial reduction of complex reality into false binary choices.${alternativesText}`,
        options: [optA, optB]
      };
    }

    // 6. Hasty Generalization Detection (Universal quantifier extrapolated from isolated sample)
    if (t.match(/\b(all|every|everyone|everybody|always|never|none|nobody)\b/i) &&
        (t.match(/\b(i saw|i met|one person|one time|once|my friend|yesterday|this one)\b/i) || t.includes("for example"))) {
      return {
        type: "HASTY_GENERALIZATION",
        msg: "Informal Fallacy: Hasty Generalization. Universal claim asserted from an unrepresentative or singular anecdotal sample."
      };
    }

    // 7. No True Scotsman Detection (Ad-hoc purity redefinition to deflect counterexamples)
    if (t.match(/\bno\s+true\b|\bno\s+real\b|\bno\s+genuine\b|\bnot\s+a\s+real\b|\bnot\s+a\s+true\b/i)) {
      return {
        type: "NO_TRUE_SCOTSMAN",
        msg: "Informal Fallacy: No True Scotsman. Ad-hoc qualification modifying category definitions to protect an empirical generalization from counterexamples."
      };
    }

    // 8. Loaded / Complex Question Detection (Presupposing unproven guilt or premises in interrogation)
    if (t.startsWith("why do you ") || t.startsWith("why did you ") || t.startsWith("when did you stop ") || t.startsWith("have you stopped ")) {
      if (t.includes("fail") || t.includes("lie") || t.includes("cheat") || t.includes("ruin") || t.includes("wrong") || t.includes("hate")) {
        return {
          type: "LOADED_QUESTION",
          msg: "Informal Fallacy: Complex/Loaded Question. Embeds an unsubstantiated controversial presupposition into the structure of an interrogative."
        };
      }
    }

    // 9. Appeal to Ignorance Structural Detection
    if (t.includes("cannot disprove") || t.includes("cannot be disproven") || t.includes("no proof against") || t.includes("nobody has proved otherwise") || t.includes("nobody has proven false")) {
      return {
        type: "APPEAL_TO_IGNORANCE",
        msg: "Informal Fallacy: Argumentum ad Ignorantiam. Asserting truth or falsity purely from the absence of contrary proof."
      };
    }

    // 10. Sunk Cost Fallacy Structural Detection
    const hasSunkCostInvestment = (
      t.includes("already spent") ||
      t.includes("spent") ||
      t.includes("invested") ||
      t.includes("sunk cost") ||
      t.includes("put in so much") ||
      t.includes("put in") ||
      t.includes("put into") ||
      t.includes("too much time") ||
      t.includes("too much money") ||
      t.includes("poured into") ||
      /\b(spent|invested|sunk)\b/i.test(t)
    );
    const hasSunkCostContinuation = (
      t.includes("cannot quit") ||
      t.includes("can't quit") ||
      t.includes("cannot stop") ||
      t.includes("can't stop") ||
      t.includes("must continue") ||
      t.includes("continue") ||
      t.includes("keep going") ||
      t.includes("not give up") ||
      t.includes("cannot give up") ||
      t.includes("can't give up") ||
      t.includes("give up") ||
      t.includes("wasted") ||
      t.includes("finish") ||
      t.includes("cannot abandon") ||
      t.includes("can't abandon") ||
      t.includes("walk away") ||
      t.includes("pull out") ||
      t.includes("quit") ||
      /\b(cannot quit|can't quit|cannot stop|must continue)\b/i.test(t)
    );

    if (hasSunkCostInvestment && hasSunkCostContinuation) {
      return {
        type: "SUNK_COST",
        msg: "Informal Fallacy: Sunk Cost Fallacy. Justifying continuing an endeavor based on cumulative prior unrecoverable investments rather than prospective future value."
      };
    }

    // 11. Gambler's Fallacy Structural Detection
    if ((t.includes("in a row") || t.includes("streak") || t.includes("coin flip") || t.includes("heads or tails") || t.includes("red or black") || t.includes("lost so many times") || t.includes("won so many times")) &&
        (t.includes("due") || t.includes("next") || t.includes("bound to") || t.includes("guaranteed") || t.includes("must happen") || t.includes("overdue"))) {
      return {
        type: "GAMBLERS_FALLACY",
        msg: "Probabilistic Fallacy: Gambler's Fallacy. Assuming independent past random outcomes bias future independent probabilities."
      };
    }

    // 12. Synergistic Intelligence Application: Geometric Fallacy Classification (Argmax Multi-Centroid Resonance)
    const statementSDR = SDR.simHash(t);
    
    const adHominemSim = statementSDR.hybridSimilarity(this.adHominemCentroid);
    const authoritySim = statementSDR.hybridSimilarity(this.authorityCentroid);
    const evidenceSim = statementSDR.hybridSimilarity(this.evidenceCentroid);
    const dilemmaSim = statementSDR.hybridSimilarity(this.falseDilemmaCentroid);
    const postHocSim = statementSDR.hybridSimilarity(this.postHocCentroid);
    const strawManSim = statementSDR.hybridSimilarity(this.strawManCentroid);
    const ignoranceSim = statementSDR.hybridSimilarity(this.appealToIgnoranceCentroid);
    const slopeSim = statementSDR.hybridSimilarity(this.slipperySlopeCentroid);
    const circularSim = statementSDR.hybridSimilarity(this.circularReasoningCentroid);
    const sunkCostSim = statementSDR.hybridSimilarity(this.sunkCostCentroid);
    const gamblersSim = statementSDR.hybridSimilarity(this.gamblersCentroid);
    
    SDR.release(statementSDR);

    const candidates = [
      {
        type: "CIRCULAR_REASONING",
        sim: circularSim,
        threshold: 0.45,
        valid: circularSim > 0.45,
        msg: "Geometric Fallacy Match: Statement assumes its own conclusion or premises justify themselves circularly."
      },
      {
        type: "STRAW_MAN",
        sim: strawManSim,
        threshold: 0.42,
        valid: strawManSim > 0.42,
        msg: "Geometric Fallacy Match: Distorting or exaggerating the counter-position into an absurd caricature."
      },
      {
        type: "SUNK_COST",
        sim: sunkCostSim,
        threshold: 0.45,
        valid: sunkCostSim > 0.45 || (hasSunkCostInvestment && hasSunkCostContinuation),
        msg: "Informal Fallacy: Sunk Cost Fallacy. Justifying continuing an endeavor based on cumulative prior unrecoverable investments rather than prospective future value."
      },
      {
        type: "GAMBLERS_FALLACY",
        sim: gamblersSim,
        threshold: 0.48,
        valid: (gamblersSim > 0.48 && (t.includes("streak") || t.includes("due") || t.includes("win") || t.includes("loss") || t.includes("coin") || t.includes("red") || t.includes("black"))) || (t.includes("in a row") && (t.includes("due") || t.includes("next"))) || (t.includes("streak") && t.includes("due")),
        msg: "Probabilistic Fallacy: Gambler's Fallacy. Assuming independent past random outcomes bias future independent probabilities."
      },
      {
        type: "SLIPPERY_SLOPE",
        sim: slopeSim,
        threshold: 0.40,
        valid: slopeSim > 0.40 && (t.includes("then") || t.includes("lead")),
        msg: "Geometric Fallacy Match: Slippery slope chain asserted without intermediate necessity."
      },
      {
        type: "APPEAL_TO_IGNORANCE",
        sim: ignoranceSim,
        threshold: 0.38,
        valid: ignoranceSim > 0.38,
        msg: "Informal Fallacy: Argumentum ad Ignorantiam. Asserting truth or falsity purely from the absence of contrary proof."
      },
      {
        type: "POST_HOC_ERGO_PROPTER_HOC",
        sim: postHocSim,
        threshold: 0.36,
        valid: postHocSim > 0.36 && (t.includes("after") || t.includes("then") || t.includes("since") || t.includes("caused")),
        msg: "Geometric Fallacy Match: Conflating temporal succession with causal necessity (Post Hoc)."
      },
      {
        type: "FALSE_DILEMMA",
        sim: dilemmaSim,
        threshold: 0.38,
        valid: dilemmaSim > 0.38,
        msg: "Geometric Fallacy Match: Artificial reduction of complex reality into false binary choices."
      },
      {
        type: "APPEAL_TO_AUTHORITY",
        sim: authoritySim,
        threshold: 0.38,
        valid: authoritySim > 0.38 && evidenceSim < 0.25,
        msg: "Geometric Fallacy Match: Justifying based on authority without sufficient evidence footprint."
      },
      {
        type: "AD_HOMINEM",
        sim: adHominemSim,
        threshold: 0.42,
        valid: adHominemSim > 0.42,
        msg: "Geometric Fallacy Match: Attack on character rather than argument (Ad Hominem)."
      },
      {
        type: "CIRCULAR_REASONING",
        sim: circularSim,
        threshold: 0.44,
        valid: circularSim > 0.44,
        msg: "Geometric Fallacy Match: Circular presupposition detected in semantic topology."
      }
    ];

    // Filter to valid triggered candidates and select argmax
    const validCandidates = candidates.filter(c => c.valid).sort((a, b) => b.sim - a.sim);
    if (validCandidates.length > 0) {
      const best = validCandidates[0];
      if (best.type === "POST_HOC_ERGO_PROPTER_HOC") {
        let causalDetail = "";
        const doCalc = (this.agent && this.agent.memory && this.agent.memory.doCalculus) || (BitIntel && BitIntel.doCalculus);
        const postMatch = t.match(/(?:after|following|since)\s+(.+?)(?:,|;|\bthen\b|\btherefore\b|\bso\b)\s*(.+)/i);
        if (postMatch && doCalc) {
          const cSDR = SDR.simHash(postMatch[1]);
          const eSDR = SDR.simHash(postMatch[2]);
          const attribution = doCalc.computeCausalAttribution(cSDR, eSDR);
          SDR.release(cSDR);
          SDR.release(eSDR);
          if (attribution < 0.35) {
            causalDetail = ` Pearl Do-Calculus causal attribution score is negligible (${(attribution * 100).toFixed(1)}%).`;
          }
        }
        return {
          type: "POST_HOC_ERGO_PROPTER_HOC",
          msg: `${best.msg}${causalDetail}`
        };
      }
      return {
        type: best.type,
        msg: best.msg
      };
    }

    // 11. Geometric Reasoning: Non-Sequitur / Subspace Orthogonal Detachment
    if (t.includes(" therefore ") || t.includes(" so ") || (t.includes("if ") && t.includes("then"))) {
      const parts = t.split(/ therefore | so | then /).map(p => p.trim()).filter(p => p.length >= 4);
      if (parts.length >= 2 && BitIntel) {
        const premiseTokens = Sys.tokenize(parts[0]);
        const conclusionTokens = Sys.tokenize(parts[1]);

        if (premiseTokens.length >= 2 && conclusionTokens.length >= 2) {
          const premiseSDR = BitIntel.encode(parts[0]);
          const conclusionSDR = BitIntel.encode(parts[1]);

          // Measure Gram-Schmidt Orthogonal Projection of conclusion onto premise subspace
          const projOut = SDR.acquire();
          Bitwise.orthogonalProjection(conclusionSDR.b, premiseSDR.b, projOut.b);
          const projPop = projOut.popcount();
          
          // Also compute Poincaré hyperbolic distance between premise and conclusion
          const pDist = Bitwise.poincareDistance(premiseSDR.b, conclusionSDR.b);

          SDR.release(premiseSDR);
          SDR.release(conclusionSDR);
          SDR.release(projOut);

          if (projPop === 0 && pDist > 3.8) {
            return {
              type: "NON_SEQUITUR",
              msg: "Conclusion is geometrically orthogonal and detached from the premise in semantic space."
            };
          }
        }
      }
    }

    // 12. Equivocation Detection (Semantic drift of identical lexical tokens across premises)
    if (t.includes(" and ") || t.includes(". ")) {
      const sentences = t.split(/[.;]|\band\b/).map(s => s.trim()).filter(s => s.length > 5);
      if (sentences.length >= 2) {
        const words0 = new Set(Sys.tokenize(sentences[0]).filter(w => w.length > 3 && !Sys.stopWords.has(w)));
        const words1 = new Set(Sys.tokenize(sentences[1]).filter(w => w.length > 3 && !Sys.stopWords.has(w)));
        const shared = [...words0].filter(w => words1.has(w));

        if (shared.length > 0) {
          const sdr0 = SDR.simHash(sentences[0]);
          const sdr1 = SDR.simHash(sentences[1]);
          const sim = sdr0.hybridSimilarity(sdr1);
          const poincareDist = Bitwise.poincareDistance(sdr0.b, sdr1.b);
          SDR.release(sdr0);
          SDR.release(sdr1);

          for (const word of shared) {
            // Semantic drift: context similarity is negligible and hyperbolic separation is wide
            if (sim < 0.20 && poincareDist > 2.8) {
              return {
                type: "EQUIVOCATION",
                msg: `Informal Fallacy: Equivocation on term "${word}". The semantic context diverges across premises (Similarity: ${(sim * 100).toFixed(1)}%, Hyperbolic Distance: ${poincareDist.toFixed(2)}).`,
                term: word
              };
            }
          }
        }
      }
    }

    // 13. Synergistic Intelligence Fallback: Contextual Bitwise Contradiction Detection
    // Evaluates if an otherwise non-fallacious statement directly conflicts with established working memory
    if (this.agent && BitIntel && this.agent.ctxSDR) {
      const statementSDR = BitIntel.encode(statement);
      const semanticBase = this.agent.workingMemory?.sdm?.read(this.agent.ctxSDR) || this.agent.ctxSDR;
      const contradiction = Bitwise ? Bitwise.bitwiseContradictionDetection(statementSDR.b, this.agent.ctxSDR.b, semanticBase.b) : 0;
      SDR.release(statementSDR);

      if (contradiction > 0.45) {
        return {
          type: "BITWISE_CONTRADICTION",
          msg: `Statement fundamentally contradicts the established semantic baseline (Contradiction Ratio: ${contradiction.toFixed(2)}).`
        };
      }
    }

    return null;
  }

  /**
   * Generates a formal logical refutation for a detected fallacy.
   * @param {Object} fallacy
   * @returns {string} Structured refutation argument
   */
  generateRefutation(fallacy) {
    if (!fallacy) return "No fallacy to refute.";

    switch (fallacy.type) {
      case "AFFIRMING_THE_CONSEQUENT":
        return `Affirming the consequent is invalid because while premise ${fallacy.premise} implies ${fallacy.consequent}, other unstated antecedents could also cause ${fallacy.consequent}. Therefore, observing ${fallacy.consequent} does not prove ${fallacy.premise}.`;
      case "DENYING_THE_ANTECEDENT":
        return `Denying the antecedent is invalid because negating ${fallacy.premise} does not prevent ${fallacy.consequent} from occurring through alternative mechanisms.`;
      case "CIRCULAR_REASONING":
        return `Begging the question (Petitio Principii) provides zero epistemic justification because the conclusion is presupposed in the premise.`;
      case "SLIPPERY_SLOPE":
        return `The argument commits a Slippery Slope fallacy. Each transition in the causal sequence requires independent conditional probability verification rather than assuming inexorable catastrophic propagation.`;
      case "HASTY_GENERALIZATION":
        return `Hasty Generalization invalidates the conclusion because the statistical sample size is insufficient to bound the variance of the universal quantifier.`;
      case "NO_TRUE_SCOTSMAN":
        return `The claim commits the No True Scotsman fallacy by shifting the definition of the category post-hoc to exclude legitimate counterexamples.`;
      case "AD_HOMINEM":
        return `The argument attacks the proponent's character rather than addressing the truth value of the substantive claims.`;
      case "APPEAL_TO_AUTHORITY":
        return `Appeal to Authority is epistemically insufficient without verifiable domain evidence and replicable logical derivation.`;
      case "APPEAL_TO_IGNORANCE":
        return `Argumentum ad Ignorantiam is invalid; absence of evidence is not evidence of absence. A claim must be established by positive evidence, not by the failure to disprove it.`;
      case "FALSE_DILEMMA":
        return `False Dilemma commits the fallacy of the excluded middle by constraining the problem to an artificial binary, ignoring intermediate or alternative possibilities.`;
      case "POST_HOC_ERGO_PROPTER_HOC":
        return `Post Hoc Ergo Propter Hoc conflates temporal sequence with causal agency. Establishing causality requires intervening Pearl Do-Calculus attribution, not mere chronological precedence.`;
      case "STRAW_MAN":
        return `Straw Man fallacy distorts the opponent's true position into an exaggerated or weakened caricature to make it easier to attack.`;
      case "NON_SEQUITUR":
        return `The conclusion is a Non-Sequitur; it has no deductive or inductive entailment relationship with the stated premises in semantic hyperspace.`;
      case "LOADED_QUESTION":
        return `The question contains an unproven presupposition. The presupposition must be independently established before the question can be answered.`;
      case "EQUIVOCATION":
        return `The argument equivocates on semantic definitions across premises. Distinguish the distinct senses of the ambiguous term to restore logical consistency.`;
      case "SUNK_COST":
        return `Sunk Cost Fallacy. Rational decision making requires evaluating marginal prospective costs vs marginal prospective benefits; past unrecoverable outlays must be treated as independent sunk costs.`;
      case "GAMBLERS_FALLACY":
        return `Gambler's Fallacy. For independent Bernoulli trials or stochastic distributions, previous outcome sequences have zero conditional influence on subsequent event probabilities (P(E_t | E_{t-1}) = P(E_t)).`;
      default:
        return `Fallacy type [${fallacy.type}] detected: ${fallacy.msg}`;
    }
  }

  detectFallacies(text = null, focalNodeIds = null, precomputedCycles = null) {
    const fallacies = [];
    if (text) {
      const f = this.detectFallacy(text);
      if (f) fallacies.push(f);
      return fallacies;
    }

    if (!this.agent || !this.agent.graph) return fallacies;

    // Use precomputed cycles if provided, or detect cycles localized to focal nodes/chunks
    const cycles = precomputedCycles || this.detectCycles(focalNodeIds);
    for (const cycle of cycles) {
      if (cycle && cycle.length > 1) {
        fallacies.push({
          type: "CIRCULAR_REASONING",
          node: cycle[0],
          reason: `Node is part of a logical cycle: ${cycle.join(" -> ")}`,
          cycle,
        });
      }
    }
    return fallacies;
  }

  resolveFallacy(fallacy) {
    bus.emit("SYS_LOG", {
      type: "LOGIC",
      msg: `Resolving fallacy: ${fallacy.type} for [${fallacy.node}]`,
    });
    if (fallacy.type === "CIRCULAR_REASONING" && fallacy.cycle) {
      this.resolveCycle(fallacy.cycle);
    }
  }

  /**
   * Localized Tarjan SCC cycle detection.
   * Confines search to focal active nodes or current cognitive chunk (bounded to max 96 nodes)
   * instead of scanning the entire 25,000-node digital mind.
   */
  detectCycles(focalNodeIds = null) {
    const cycles = [];
    if (!this.agent || !this.agent.graph || !this.agent.graph.nodes) return cycles;

    // Determine the localized search seeds
    let seeds = [];
    if (Array.isArray(focalNodeIds) && focalNodeIds.length > 0) {
      seeds = focalNodeIds;
    } else if (focalNodeIds instanceof Set && focalNodeIds.size > 0) {
      seeds = Array.from(focalNodeIds);
    } else if (this.agent.graph.activeNodeSet && this.agent.graph.activeNodeSet.size > 0) {
      seeds = Array.from(this.agent.graph.activeNodeSet).slice(0, 32);
    } else if (this.agent.graph.chunkManager) {
      const activeChunk = this.agent.graph.chunkManager.getActiveChunk();
      if (activeChunk && activeChunk.nodeIds.size > 0) {
        seeds = Array.from(activeChunk.nodeIds).slice(0, 32);
      }
    }

    if (seeds.length === 0) {
      // Bounded fallback: check only the last 32 recent nodes
      const nodeIds = this.agent.graph.nodeIds || [];
      seeds = nodeIds.slice(-32);
    }

    if (seeds.length === 0) return cycles;

    const index = new Map();
    const lowlink = new Map();
    let idx = 0;
    const tarjanStack = [];
    const onStack = new Set();
    const maxNodesToVisit = 96;

    for (const startNode of seeds) {
      if (index.has(startNode)) continue;
      if (index.size >= maxNodesToVisit) break;

      const callStack = [{
        v: startNode,
        neighbors: this.agent.graph.getNeighbors(startNode) || [],
        i: 0
      }];

      index.set(startNode, idx);
      lowlink.set(startNode, idx);
      idx++;
      tarjanStack.push(startNode);
      onStack.add(startNode);

      while (callStack.length > 0) {
        if (index.size >= maxNodesToVisit) break;
        const top = callStack[callStack.length - 1];
        const v = top.v;

        if (top.i < top.neighbors.length) {
          const w = top.neighbors[top.i];
          top.i++;

          if (!index.has(w)) {
            index.set(w, idx);
            lowlink.set(w, idx);
            idx++;
            tarjanStack.push(w);
            onStack.add(w);

            callStack.push({
              v: w,
              neighbors: this.agent.graph.getNeighbors(w) || [],
              i: 0
            });
          } else if (onStack.has(w)) {
            lowlink.set(v, Math.min(lowlink.get(v), index.get(w)));
          }
        } else {
          callStack.pop();

          if (callStack.length > 0) {
            const parent = callStack[callStack.length - 1].v;
            lowlink.set(parent, Math.min(lowlink.get(parent), lowlink.get(v)));
          }

          if (lowlink.get(v) === index.get(v)) {
            const scc = [];
            let wNode;
            do {
              wNode = tarjanStack.pop();
              if (wNode !== undefined) {
                onStack.delete(wNode);
                scc.push(wNode);
              }
            } while (wNode !== v && tarjanStack.length > 0);

            if (scc.length > 1) {
              cycles.push(scc.map(id => this.agent.graph.nodes.get(id)?.lbl || id));
              if (cycles.length >= 8) return cycles; // Bounded detection
            }
          }
        }
      }
    }

    return cycles;
  }

  _findCycle(startId) {
    const visited = new Set();
    const recStack = new Set();
    const parentMap = new Map();
    let cyclePath = null;
    const dfs = (currId) => {
      visited.add(currId);
      recStack.add(currId);
      const neighbors = this.agent.graph.getNeighbors(currId) || [];
      for (const neighborId of neighbors) {
        if (!visited.has(neighborId)) {
          parentMap.set(neighborId, currId);
          if (dfs(neighborId)) return true;
        } else if (recStack.has(neighborId)) {
          cyclePath = [neighborId];
          let traceId = currId;
          while (traceId !== neighborId && traceId !== undefined) {
            cyclePath.push(traceId);
            traceId = parentMap.get(traceId);
          }
          cyclePath.push(neighborId);
          cyclePath.reverse();
          return true;
        }
      }
      recStack.delete(currId);
      return false;
    };
    dfs(startId);
    if (cyclePath) {
      return cyclePath.map((nodeId) => this.agent.graph.nodes.get(nodeId)?.lbl || nodeId);
    }
    return null;
  }

  resolveCycle(cycle) {
    // Break the cycle by weakening the weakest link
    let weakestEdge = null;
    let minWeight = Infinity;

    for (let i = 0; i < cycle.length; i++) {
      const u = Sys.hash(cycle[i]);
      const v = Sys.hash(cycle[(i + 1) % cycle.length]);
      const edge = this.agent.graph.getEdge(u, v);
      if (edge && (edge.weight || 0.5) < minWeight) {
        minWeight = edge.weight || 0.5;
        weakestEdge = { u, v };
      }
    }

    if (weakestEdge) {
      this.agent.graph.removeNeighbor(
        this.agent.graph.nodes.get(weakestEdge.u),
        weakestEdge.v,
      );
      bus.emit("SYS_LOG", {
        type: "LOGIC",
        msg: `Broke logical cycle by removing weakest link: ${cycle.join(" -> ")}`,
      });
    }
  }

  checkCircularity(premise) {
    const s = premise.subject || premise.cause;
    const p = premise.predicate || premise.effect;
    if (!s || !p) return false;

    const sId = Sys.hash(s);
    const pId = Sys.hash(p);

    // Check if p already leads back to s
    return !!this._findPath(pId, sId);
  }

  _findPath(startId, endId) {
    if (startId === endId) return true;
    const visited = new Set([startId]);
    const stack = [startId];

    let iters = 0;
    while (stack.length > 0 && iters++ < 500) {
      const currentId = stack.pop();
      const neighbors = this.agent.graph.getNeighbors(currentId) || [];

      for (const neighborId of neighbors) {
        if (neighborId === endId) return true;
        if (!visited.has(neighborId)) {
          visited.add(neighborId);
          stack.push(neighborId);
        }
      }
    }
    return false;
  }

  destroy() {
    if (this.adHominemCentroid) {
      try { SDR.release(this.adHominemCentroid); } catch (e) {}
    }
    if (this.authorityCentroid) {
      try { SDR.release(this.authorityCentroid); } catch (e) {}
    }
    if (this.evidenceCentroid) {
      try { SDR.release(this.evidenceCentroid); } catch (e) {}
    }
    if (this.falseDilemmaCentroid) {
      try { SDR.release(this.falseDilemmaCentroid); } catch (e) {}
    }
    if (this.postHocCentroid) {
      try { SDR.release(this.postHocCentroid); } catch (e) {}
    }
    if (this.strawManCentroid) {
      try { SDR.release(this.strawManCentroid); } catch (e) {}
    }
    if (this.appealToIgnoranceCentroid) {
      try { SDR.release(this.appealToIgnoranceCentroid); } catch (e) {}
    }
    if (this.slipperySlopeCentroid) {
      try { SDR.release(this.slipperySlopeCentroid); } catch (e) {}
    }
    if (this.circularReasoningCentroid) {
      try { SDR.release(this.circularReasoningCentroid); } catch (e) {}
    }
    if (this.sunkCostCentroid) {
      try { SDR.release(this.sunkCostCentroid); } catch (e) {}
    }
    if (this.gamblersCentroid) {
      try { SDR.release(this.gamblersCentroid); } catch (e) {}
    }
  }

  /**
   * Parses a natural language sentence into a Categorical Proposition (A, E, I, O):
   * A: All S are P / Every S is P / Each S is P / S is a P (Universal Affirmative - S distributed, P undistributed)
   * E: No S are P / Neither S is P / None of the S are P / S is not P (Universal Negative - S distributed, P distributed)
   * I: Some S are P (Particular Affirmative - S undistributed, P undistributed)
   * O: Some S are not P / Not all S are P (Particular Negative - S undistributed, P distributed)
   * @param {string} sentence
   * @returns {{ type: "A"|"E"|"I"|"O", subject: string, predicate: string, sDist: boolean, pDist: boolean }|null}
   */
  parseCategoricalProposition(sentence) {
    if (!sentence || typeof sentence !== "string") return null;
    const clean = sentence.trim().toLowerCase().replace(/[.,;!?]+$/, "").replace(/\s+/g, " ");

    // 1. O: Particular Negative (Not all S are P / Some S are not P)
    let match = clean.match(/^(?:not\s+all|not\s+every)\s+(.+?)\s+(?:are|is)\s+(.+)$/i);
    if (match) {
      return { type: "O", subject: match[1].trim(), predicate: match[2].trim(), sDist: false, pDist: true };
    }
    match = clean.match(/^some\s+(.+?)\s+(?:are\s+not|is\s+not|aren't|isn't)\s+(.+)$/i);
    if (match) {
      return { type: "O", subject: match[1].trim(), predicate: match[2].trim(), sDist: false, pDist: true };
    }

    // 2. E: Universal Negative (No S are P / Neither S is P / None of the S are P)
    match = clean.match(/^(?:no|none\s+of\s+the|neither)\s+(.+?)\s+(?:are|is)\s+(.+)$/i);
    if (match) {
      return { type: "E", subject: match[1].trim(), predicate: match[2].trim(), sDist: true, pDist: true };
    }
    match = clean.match(/^no\s+(.+?)\s+(?:is\s+a|is\s+an)\s+(.+)$/i);
    if (match) {
      return { type: "E", subject: match[1].trim(), predicate: match[2].trim(), sDist: true, pDist: true };
    }

    // 3. A: Universal Affirmative (All S are P / Every S is P / Each S is P)
    match = clean.match(/^(?:all|every|each)\s+(.+?)\s+(?:are|is)\s+(.+)$/i);
    if (match) {
      return { type: "A", subject: match[1].trim(), predicate: match[2].trim(), sDist: true, pDist: false };
    }

    // 4. I: Particular Affirmative (Some S are P / Some S is P)
    match = clean.match(/^some\s+(.+?)\s+(?:are|is)\s+(.+)$/i);
    if (match) {
      return { type: "I", subject: match[1].trim(), predicate: match[2].trim(), sDist: false, pDist: false };
    }

    // 5. Singular Negative (S is not a P / S is not P -> Treated as Universal Negative E in syllogistics)
    match = clean.match(/^(.+?)\s+(?:is\s+not\s+a|is\s+not\s+an|is\s+not|are\s+not|isn't|aren't)\s+(.+)$/i);
    if (match) {
      return { type: "E", subject: match[1].trim(), predicate: match[2].trim(), sDist: true, pDist: true };
    }

    // 6. Singular Affirmative (S is a P / S is an P / S is P -> Treated as Universal Affirmative A in syllogistics)
    match = clean.match(/^(.+?)\s+(?:is\s+a|is\s+an|is|are)\s+(.+)$/i);
    if (match) {
      return { type: "A", subject: match[1].trim(), predicate: match[2].trim(), sDist: true, pDist: false };
    }

    // 7. Formal CYK Logical Proposition Parsing Fallback for Complex Phrases
    const grammarEngine = this.agent?.intel?.grammar || this.agent?.reasoning?.grammarEngine || (typeof BitIntel !== "undefined" ? BitIntel.grammar : null);
    if (grammarEngine && typeof grammarEngine.parseLogicalPropositionCYK === "function") {
      const formal = grammarEngine.parseLogicalPropositionCYK(clean);
      if (formal && formal.subject && formal.predicate) {
        if (formal.type === "UA" || formal.type === "SA") {
          return { type: "A", subject: formal.subject, predicate: formal.predicate, sDist: true, pDist: false };
        }
        if (formal.type === "UN" || formal.type === "SN") {
          return { type: "E", subject: formal.subject, predicate: formal.predicate, sDist: true, pDist: true };
        }
        if (formal.type === "FA") {
          return { type: "I", subject: formal.subject, predicate: formal.predicate, sDist: false, pDist: false };
        }
        if (formal.type === "FN") {
          return { type: "O", subject: formal.subject, predicate: formal.predicate, sDist: false, pDist: true };
        }
      }
    }

    return null;
  }

  /**
   * Validates an Aristotelian Categorical Syllogism (Major Premise, Minor Premise, Conclusion):
   * Classifies Mood & Figure, verifies against the 24 Valid Syllogistic Forms (Barbara, Celarent, etc.),
   * and pinpoints exact formal deductive fallacies.
   * @param {string} majorSentence e.g., "All humans are mortal"
   * @param {string} minorSentence e.g., "All Greeks are humans"
   * @param {string} conclusionSentence e.g., "All Greeks are mortal"
   * @returns {{ isValid: boolean, mood: string, figure: number, name: string|null, fallacies: string[], explanation: string }}
   */
  validateCategoricalSyllogism(majorSentence, minorSentence, conclusionSentence) {
    const major = this.parseCategoricalProposition(majorSentence);
    const minor = this.parseCategoricalProposition(minorSentence);
    const conclusion = this.parseCategoricalProposition(conclusionSentence);

    if (!major || !minor || !conclusion) {
      return {
        isValid: false,
        mood: "???",
        figure: 0,
        name: null,
        fallacies: ["SYNTAX_ERROR"],
        explanation: "Unable to parse all statements into standard A, E, I, or O categorical forms."
      };
    }

    const mood = `${major.type}${minor.type}${conclusion.type}`;
    const fallacies = [];

    // Identify Terms:
    // S (Minor Term) = Conclusion Subject
    // P (Major Term) = Conclusion Predicate
    // M (Middle Term) = Present in both premises, absent in conclusion
    const S = conclusion.subject;
    const P = conclusion.predicate;

    // Find Middle Term M
    let M = null;
    let figure = 0;

    const majorTerms = [major.subject, major.predicate];
    const minorTerms = [minor.subject, minor.predicate];

    // Determine Middle Term M by intersection of premise terms
    for (const mt of majorTerms) {
      for (const nt of minorTerms) {
        if (mt === nt || mt.includes(nt) || nt.includes(mt)) {
          M = mt;
          break;
        }
      }
      if (M) break;
    }

    if (!M) {
      fallacies.push("FOUR_TERMS_FALLACY");
      return {
        isValid: false,
        mood,
        figure: 0,
        name: null,
        fallacies,
        explanation: "Fallacy of Four Terms (Quaternio Terminorum): Premises do not share a common Middle Term."
      };
    }

    // Determine Syllogistic Figure (1 to 4):
    // Fig 1: M-P, S-M
    // Fig 2: P-M, S-M
    // Fig 3: M-P, M-S
    // Fig 4: P-M, M-S
    const majorIsMP = (major.subject === M || major.subject.includes(M));
    const minorIsSM = (minor.predicate === M || minor.predicate.includes(M));

    if (majorIsMP && minorIsSM) figure = 1;
    else if (!majorIsMP && minorIsSM) figure = 2;
    else if (majorIsMP && !minorIsSM) figure = 3;
    else figure = 4;

    // Check Distribution of Terms:
    // S distribution in conclusion vs minor premise
    const sInMinorDist = (minor.subject === S || minor.subject.includes(S)) ? minor.sDist : minor.pDist;
    const sInConclDist = conclusion.sDist;

    // P distribution in conclusion vs major premise
    const pInMajorDist = (major.predicate === P || major.predicate.includes(P)) ? major.pDist : major.sDist;
    const pInConclDist = conclusion.pDist;

    // M distribution in major and minor premises
    const mInMajorDist = (major.subject === M || major.subject.includes(M)) ? major.sDist : major.pDist;
    const mInMinorDist = (minor.subject === M || minor.subject.includes(M)) ? minor.sDist : minor.pDist;

    // 1. Rule 1: Undistributed Middle (Middle term must be distributed at least once)
    if (!mInMajorDist && !mInMinorDist) {
      fallacies.push("UNDISTRIBUTED_MIDDLE");
    }

    // 2. Rule 2: Illicit Major (P is distributed in conclusion but not in major premise)
    if (pInConclDist && !pInMajorDist) {
      fallacies.push("ILLICIT_MAJOR");
    }

    // 3. Rule 3: Illicit Minor (S is distributed in conclusion but not in minor premise)
    if (sInConclDist && !sInMinorDist) {
      fallacies.push("ILLICIT_MINOR");
    }

    // 4. Rule 4: Exclusive Premises (Two negative premises E or O yield no valid conclusion)
    if ((major.type === "E" || major.type === "O") && (minor.type === "E" || minor.type === "O")) {
      fallacies.push("EXCLUSIVE_PREMISES");
    }

    // 5. Rule 5: Negative Premise requires Negative Conclusion (and vice versa)
    const hasNegPremise = (major.type === "E" || major.type === "O" || minor.type === "E" || minor.type === "O");
    const hasNegConclusion = (conclusion.type === "E" || conclusion.type === "O");

    if (hasNegPremise && !hasNegConclusion) {
      fallacies.push("AFFIRMATIVE_FROM_NEGATIVE_PREMISE");
    }
    if (!hasNegPremise && hasNegConclusion) {
      fallacies.push("NEGATIVE_FROM_AFFIRMATIVE_PREMISES");
    }

    // Standard Named Valid Forms
    const validForms = {
      "AAA-1": "Barbara",
      "EAE-1": "Celarent",
      "AII-1": "Darii",
      "EIO-1": "Ferio",
      "AAI-1": "Barbari (Subaltern)",
      "EAO-1": "Celaront (Subaltern)",
      "EAE-2": "Cesare",
      "AEE-2": "Camestres",
      "EIO-2": "Festino",
      "AOO-2": "Baroco",
      "EAO-2": "Cesaro (Subaltern)",
      "AEO-2": "Camestros (Subaltern)",
      "AAI-3": "Darapti",
      "IAI-3": "Disamis",
      "AII-3": "Datisi",
      "EAO-3": "Felapton",
      "OAO-3": "Bocardo",
      "EIO-3": "Ferison",
      "AAI-4": "Bramantip",
      "AEE-4": "Camenes",
      "IAI-4": "Dimaris",
      "EAO-4": "Fesapo",
      "EIO-4": "Fresison",
      "AEO-4": "Camelot (Subaltern)"
    };

    const key = `${mood}-${figure}`;
    const formName = validForms[key] || null;
    const isValid = fallacies.length === 0 && !!formName;

    let explanation = "";
    if (isValid) {
      explanation = `Valid Categorical Syllogism: Form ${formName} (Mood: ${mood}, Figure: ${figure}). All standard deductive distribution rules are satisfied.`;
    } else {
      explanation = `Invalid Syllogism (Mood: ${mood}, Figure: ${figure}): Detected formal fallacies [${fallacies.join(", ")}].`;
    }

    const syllogismSentence = isValid
      ? `Aristotelian Syllogism Validation: Valid syllogism form "${formName}" (Mood: ${mood}, Figure: ${figure}) satisfies all deductive distribution rules.`
      : `Aristotelian Syllogism Validation: Invalid syllogism (Mood: ${mood}, Figure: ${figure}) with fallacies [${fallacies.join(", ")}].`;

    if (this.agent?.graph) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        syllogismSentence,
        this.agent.graph,
        { blf: isValid ? 0.98 : 0.2, syllogisticDeduction: true }
      );
    }
    ThoughtLogger.appendScratchpad(syllogismSentence).catch(() => {});

    return {
      isValid,
      mood,
      figure,
      name: formName,
      fallacies,
      explanation,
      syllogismSentence
    };
  }

  /**
   * Deduces the valid categorical conclusion from two premises using the 24 Aristotelian Syllogistic Moods.
   * Pinpoints formal fallacies (e.g. Undistributed Middle, Illicit Major/Minor, Exclusive Premises) if invalid.
   * @param {string} majorSentence e.g., "All humans are mortal"
   * @param {string} minorSentence e.g., "All Greeks are humans"
   * @returns {{ isValid: boolean, conclusion: string|null, mood?: string, figure?: number, name?: string|null, fallacies?: string[], explanation: string }}
   */
  inferConclusion(majorSentence, minorSentence) {
    const major = this.parseCategoricalProposition(majorSentence);
    const minor = this.parseCategoricalProposition(minorSentence);

    if (!major || !minor) {
      return {
        isValid: false,
        conclusion: null,
        fallacies: ["SYNTAX_ERROR"],
        explanation: "Unable to parse premises into standard categorical propositions."
      };
    }

    // Rule: Two negative premises yield no conclusion
    if ((major.type === "E" || major.type === "O") && (minor.type === "E" || minor.type === "O")) {
      return {
        isValid: false,
        conclusion: null,
        fallacies: ["EXCLUSIVE_PREMISES"],
        explanation: "Fallacy of Exclusive Premises: No valid conclusion can be drawn from two negative premises."
      };
    }

    // Rule: Two particular premises yield no conclusion
    if ((major.type === "I" || major.type === "O") && (minor.type === "I" || minor.type === "O")) {
      return {
        isValid: false,
        conclusion: null,
        fallacies: ["TWO_PARTICULAR_PREMISES"],
        explanation: "Fallacy of Particular Premises: No valid conclusion can be drawn from two particular premises."
      };
    }

    // Find Middle Term M (shared between major and minor)
    const majorTerms = [major.subject, major.predicate];
    const minorTerms = [minor.subject, minor.predicate];
    let M = null;
    let majMatchedIdx = -1;
    let minMatchedIdx = -1;

    for (let i = 0; i < majorTerms.length; i++) {
      const mt = majorTerms[i].toLowerCase();
      for (let j = 0; j < minorTerms.length; j++) {
        const nt = minorTerms[j].toLowerCase();
        // Exact, substring, or simple plural match
        if (mt === nt || mt.includes(nt) || nt.includes(mt) || mt.replace(/s$/, "") === nt.replace(/s$/, "")) {
          M = majorTerms[i];
          majMatchedIdx = i;
          minMatchedIdx = j;
          break;
        }
      }
      if (M) break;
    }

    if (!M) {
      return {
        isValid: false,
        conclusion: null,
        fallacies: ["FOUR_TERMS_FALLACY"],
        explanation: "Fallacy of Four Terms (Quaternio Terminorum): Premises do not share a common Middle Term."
      };
    }

    // P (Major Term) is the other term in major premise
    const P = majMatchedIdx === 0 ? major.predicate : major.subject;
    // S (Minor Term) is the other term in minor premise
    const S = minMatchedIdx === 0 ? minor.predicate : minor.subject;

    // Candidate conclusions: standard (S is subject, P is predicate) and inverted (P is subject, S is predicate)
    const candidates = [
      { type: "A", text: `All ${S} are ${P}` },
      { type: "E", text: `No ${S} are ${P}` },
      { type: "I", text: `Some ${S} are ${P}` },
      { type: "O", text: `Some ${S} are not ${P}` },
      // Figure 4 conversions:
      { type: "A", text: `All ${P} are ${S}` },
      { type: "E", text: `No ${P} are ${S}` },
      { type: "I", text: `Some ${P} are ${S}` },
      { type: "O", text: `Some ${P} are not ${S}` }
    ];

    let validResult = null;
    let subalternResult = null;
    const detectedFallacies = new Set();

    for (const cand of candidates) {
      const val = this.validateCategoricalSyllogism(majorSentence, minorSentence, cand.text);
      if (val.isValid) {
        if (val.name && val.name.includes("Subaltern")) {
          if (!subalternResult) subalternResult = { ...val, conclusion: cand.text };
        } else if (!validResult) {
          validResult = { ...val, conclusion: cand.text };
        }
      } else {
        for (const f of val.fallacies) detectedFallacies.add(f);
      }
    }

    const selected = validResult || subalternResult;
    if (selected) {
      return {
        isValid: true,
        conclusion: selected.conclusion,
        mood: selected.mood,
        figure: selected.figure,
        name: selected.name,
        fallacies: [],
        explanation: `Deduced conclusion: "${selected.conclusion}" via valid Aristotelian Syllogism Form ${selected.name} (Mood: ${selected.mood}, Figure: ${selected.figure}).`
      };
    }

    return {
      isValid: false,
      conclusion: null,
      fallacies: Array.from(detectedFallacies),
      explanation: `No valid categorical conclusion follows from premises. Detected formal fallacies: [${Array.from(detectedFallacies).join(", ")}].`
    };
  }

  /**
   * Chains and solves an Aristotelian Polysyllogism (Sorites) across an arbitrary list of categorical premises.
   * Sequentially or topologically connects premises, inferring intermediate conclusions step-by-step to arrive at the final conclusion.
   * @param {string[]} premiseStrings Array of premises (e.g., ["All A are B", "All B are C", "All C are D"])
   * @returns {{ isValid: boolean, finalConclusion: string|null, totalSteps: number, steps: Array<{ step: number, major: string, minor: string, conclusion: string, mood: string, figure: number, formName: string|null }>, fallacies?: string[], failedAtStep?: number, explanation: string }}
   */
  solveSorites(premiseStrings = []) {
    if (!Array.isArray(premiseStrings) || premiseStrings.length < 2) {
      return {
        isValid: false,
        finalConclusion: null,
        totalSteps: 0,
        steps: [],
        explanation: "Sorites requires at least two categorical premises."
      };
    }

    // Try sequential chaining first
    let currentConclusion = premiseStrings[0];
    const steps = [];
    let sequentialOk = true;

    for (let i = 1; i < premiseStrings.length; i++) {
      const nextPremise = premiseStrings[i];
      // Try (current, next) then (next, current)
      let res = this.inferConclusion(currentConclusion, nextPremise);
      let usedMajor = currentConclusion;
      let usedMinor = nextPremise;

      if (!res.isValid) {
        res = this.inferConclusion(nextPremise, currentConclusion);
        usedMajor = nextPremise;
        usedMinor = currentConclusion;
      }

      if (res.isValid && res.conclusion) {
        steps.push({
          step: i,
          major: usedMajor,
          minor: usedMinor,
          conclusion: res.conclusion,
          mood: res.mood,
          figure: res.figure,
          formName: res.name
        });
        currentConclusion = res.conclusion;
      } else {
        sequentialOk = false;
        break;
      }
    }

    if (sequentialOk && steps.length === premiseStrings.length - 1) {
      return {
        isValid: true,
        finalConclusion: currentConclusion,
        totalSteps: steps.length,
        steps,
        explanation: `Sorites resolved in ${steps.length} sequential syllogistic steps. Final derived conclusion: "${currentConclusion}".`
      };
    }

    // Permutation / Greedy topological chain resolution for unordered premises
    const unconsumed = [...premiseStrings];
    const unorderedSteps = [];
    let currentPremise = unconsumed.shift();
    let stepCount = 0;

    while (unconsumed.length > 0) {
      let matchedIdx = -1;
      let stepResult = null;
      let majUsed = "";
      let minUsed = "";

      for (let j = 0; j < unconsumed.length; j++) {
        const candidate = unconsumed[j];
        let testRes = this.inferConclusion(currentPremise, candidate);
        if (testRes.isValid && testRes.conclusion) {
          stepResult = testRes;
          majUsed = currentPremise;
          minUsed = candidate;
          matchedIdx = j;
          break;
        }
        testRes = this.inferConclusion(candidate, currentPremise);
        if (testRes.isValid && testRes.conclusion) {
          stepResult = testRes;
          majUsed = candidate;
          minUsed = currentPremise;
          matchedIdx = j;
          break;
        }
      }

      if (matchedIdx !== -1 && stepResult) {
        stepCount++;
        unorderedSteps.push({
          step: stepCount,
          major: majUsed,
          minor: minUsed,
          conclusion: stepResult.conclusion,
          mood: stepResult.mood,
          figure: stepResult.figure,
          formName: stepResult.name
        });
        currentPremise = stepResult.conclusion;
        unconsumed.splice(matchedIdx, 1);
      } else {
        return {
          isValid: false,
          finalConclusion: null,
          totalSteps: unorderedSteps.length,
          steps: unorderedSteps,
          failedAtStep: stepCount + 1,
          fallacies: ["CHAIN_BREAK"],
          explanation: `Sorites chain broke at step ${stepCount + 1}: Cannot link remaining premises [${unconsumed.join("; ")}] with current derived state "${currentPremise}".`
        };
      }
    }

    const soritesSentence = `Aristotelian Sorites Chain: Successfully chained ${unorderedSteps.length} polysyllogistic steps to deduce "${currentPremise}".`;

    if (this.agent?.graph) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        soritesSentence,
        this.agent.graph,
        { blf: 0.98, soritesDeduction: true }
      );
    }

    return {
      isValid: true,
      finalConclusion: currentPremise,
      totalSteps: unorderedSteps.length,
      steps: unorderedSteps,
      explanation: `Sorites resolved in ${unorderedSteps.length} associative syllogistic steps. Final derived conclusion: "${currentPremise}".`,
      soritesSentence
    };
  }

  /**
   * Evaluates probabilistic arguments for Base Rate Fallacy / Prosecutor's Fallacy:
   * Computes exact Bayesian Posterior P(H | E) = (P(E | H) * P(H)) / P(E)
   * where P(E) = P(E | H)*P(H) + P(E | ~H)*(1 - P(H)).
   * Compares mathematically against any claimed probability.
   * @param {number} prior P(H) prior probability
   * @param {number} sensitivity P(E | H) true positive rate
   * @param {number} falsePositiveRate P(E | ~H) false positive rate
   * @param {number} claimedProbability Claimed P(H | E) to verify
   * @returns {{ hasFallacy: boolean, truePosterior: number, claimedProbability: number, errorMargin: number, explanation: string }}
   */
  evaluateBayesianFallacy(prior, sensitivity, falsePositiveRate, claimedProbability = null) {
    const pPrior = Math.max(0.0, Math.min(1.0, prior));
    const pSens = Math.max(0.0, Math.min(1.0, sensitivity));
    const pFPR = Math.max(0.0, Math.min(1.0, falsePositiveRate));

    const pEvidence = (pSens * pPrior) + (pFPR * (1.0 - pPrior));
    const truePosterior = pEvidence > 0 ? (pSens * pPrior) / pEvidence : 0.0;

    let hasFallacy = false;
    let errorMargin = 0;
    let explanation = "";

    if (claimedProbability !== null && claimedProbability !== undefined) {
      const claimed = Math.max(0.0, Math.min(1.0, claimedProbability));
      errorMargin = Math.abs(claimed - truePosterior);

      // Base rate neglect occurs when claimed probability ignores low prior and equates P(H|E) with P(E|H)
      if (errorMargin > 0.15 && Math.abs(claimed - pSens) < 0.10 && pPrior < 0.20) {
        hasFallacy = true;
        explanation = `Base Rate Fallacy (Prosecutor's Fallacy) detected. Claimed posterior (${(claimed * 100).toFixed(1)}%) equates test sensitivity P(E|H) with posterior P(H|E), neglecting base rate prior P(H)=${(pPrior * 100).toFixed(1)}%. True posterior is ${(truePosterior * 100).toFixed(1)}%.`;
      } else if (errorMargin > 0.10) {
        hasFallacy = true;
        explanation = `Probabilistic discrepancy: Claimed posterior (${(claimed * 100).toFixed(1)}%) diverges from mathematically rigorous Bayesian posterior (${(truePosterior * 100).toFixed(1)}%).`;
      } else {
        explanation = `Probabilistically sound. Claimed probability aligns with Bayesian posterior (${(truePosterior * 100).toFixed(1)}%).`;
      }
    } else {
      explanation = `Bayesian posterior calculated: P(H|E) = ${(truePosterior * 100).toFixed(1)}% (Prior=${(pPrior * 100).toFixed(1)}%, Sensitivity=${(pSens * 100).toFixed(1)}%, FPR=${(pFPR * 100).toFixed(1)}%).`;
    }

    return {
      hasFallacy,
      truePosterior,
      claimedProbability,
      errorMargin,
      explanation
    };
  }

  /**
   * Evaluates Conjunction Fallacy (Tversky & Kahneman Linda Problem):
   * Validates axiom: P(A ∧ B) <= min(P(A), P(B)).
   * @param {number} probA P(A)
   * @param {number} probB P(B)
   * @param {number} claimedProbAandB Claimed joint probability P(A ∧ B)
   * @returns {{ hasFallacy: boolean, maxPossibleJoint: number, claimedJoint: number, explanation: string }}
   */
  evaluateConjunctionFallacy(probA, probB, claimedProbAandB) {
    const pA = Math.max(0.0, Math.min(1.0, probA));
    const pB = Math.max(0.0, Math.min(1.0, probB));
    const pJoint = Math.max(0.0, Math.min(1.0, claimedProbAandB));

    const maxPossibleJoint = Math.min(pA, pB);
    const hasFallacy = pJoint > maxPossibleJoint + 1e-4;

    let explanation = "";
    if (hasFallacy) {
      explanation = `Conjunction Fallacy detected. Joint probability P(A ∧ B)=${(pJoint * 100).toFixed(1)}% exceeds upper bound min(P(A)=${(pA * 100).toFixed(1)}%, P(B)=${(pB * 100).toFixed(1)}%) = ${(maxPossibleJoint * 100).toFixed(1)}%.`;
    } else {
      explanation = `Conjunction axiom verified: P(A ∧ B)=${(pJoint * 100).toFixed(1)}% <= ${(maxPossibleJoint * 100).toFixed(1)}%.`;
    }

    return {
      hasFallacy,
      maxPossibleJoint,
      claimedJoint: pJoint,
      explanation
    };
  }

  /**
   * Validates structured arguments against Douglas Walton's Formal Argumentation Schemes:
   * Evaluates Walton Critical Questions (CQs) to compute argument acceptability and defeat status.
   * Supported schemes:
   * - ARGUMENT_FROM_EXPERT_OPINION
   * - ARGUMENT_FROM_CONSEQUENCES
   * - ARGUMENT_FROM_ANALOGY
   * - ARGUMENT_FROM_POPULARITY
   * - ARGUMENT_FROM_COMMITMENT
   * @param {string} schemeName
   * @param {Object} argument
   * @returns {{ isValid: boolean, isDefeated: boolean, confidence: number, scheme: string, unansweredQuestions: string[], explanation: string }}
   */
  validateArgumentationScheme(schemeName, argument) {
    if (!schemeName || !argument) {
      return {
        isValid: false,
        isDefeated: true,
        confidence: 0,
        scheme: schemeName || "UNKNOWN",
        unansweredQuestions: ["INVALID_INPUT"],
        explanation: "Invalid argument or scheme specification."
      };
    }

    const normScheme = schemeName.toUpperCase().trim();
    const criticalQuestions = [];
    const answers = argument.criticalQuestions || {};

    let isValidStructure = false;

    switch (normScheme) {
      case "ARGUMENT_FROM_EXPERT_OPINION": {
        // Scheme: Source E is an expert in domain D, E asserts A, A is within D -> A is plausible.
        isValidStructure = !!(argument.expert && argument.domain && argument.assertion);
        criticalQuestions.push(
          { id: "CQ_EXPERTISE", q: "Is E a credible expert in domain D?", pass: answers.isDomainExpert !== false },
          { id: "CQ_ASSERTION", q: "Did E genuinely assert proposition A?", pass: answers.didAssert !== false },
          { id: "CQ_CONSISTENCY", q: "Is A consistent with other leading domain experts?", pass: answers.consensusConsistent !== false },
          { id: "CQ_BIAS", q: "Is E free from conflict of interest or bias?", pass: answers.unbiased !== false },
          { id: "CQ_EVIDENCE", q: "Is E's assertion backed by empirical or logical evidence?", pass: answers.evidenceBacked !== false }
        );
        break;
      }

      case "ARGUMENT_FROM_CONSEQUENCES": {
        // Scheme: If action A is brought about, consequence C will occur. C is good/bad -> A should/should not be done.
        isValidStructure = !!(argument.action && argument.consequence);
        criticalQuestions.push(
          { id: "CQ_LIKELIHOOD", q: "How strong is the causal link that A leads to C?", pass: answers.causalLikelihoodHigh !== false },
          { id: "CQ_VALUE", q: "Is C definitively good or bad as claimed?", pass: answers.valueAssessed !== false },
          { id: "CQ_SIDE_EFFECTS", q: "Are there competing opposite consequences that outweigh C?", pass: answers.sideEffectsAcceptable !== false }
        );
        break;
      }

      case "ARGUMENT_FROM_ANALOGY": {
        // Scheme: Case C1 and C2 are similar in respects R. Proposition P is true in C1 -> P is true in C2.
        isValidStructure = !!(argument.caseA && argument.caseB && argument.property);
        criticalQuestions.push(
          { id: "CQ_SIMILARITY", q: "Are C1 and C2 fundamentally similar in relevant structural respects?", pass: answers.structurallySimilar !== false },
          { id: "CQ_DIFFERENCE", q: "Are there critical differences between C1 and C2 that undermine the analogy?", pass: answers.noCriticalDifferences !== false }
        );
        break;
      }

      case "ARGUMENT_FROM_POPULARITY": {
        // Scheme: Proposition A is widely accepted as true -> A is plausible.
        isValidStructure = !!(argument.assertion);
        criticalQuestions.push(
          { id: "CQ_EVIDENTIAL_GROUNDS", q: "Does popular belief correlate with empirical truth in this domain?", pass: answers.popularTruthCorrelation === true },
          { id: "CQ_INDEPENDENT_VERIFICATION", q: "Is there independent evidence beyond common consensus?", pass: answers.independentlyVerified === true }
        );
        break;
      }

      default: {
        return {
          isValid: false,
          isDefeated: true,
          confidence: 0,
          scheme: normScheme,
          unansweredQuestions: [`UNSUPPORTED_SCHEME_${normScheme}`],
          explanation: `Walton argumentation scheme '${normScheme}' is not supported.`
        };
      }
    }

    if (!isValidStructure) {
      return {
        isValid: false,
        isDefeated: true,
        confidence: 0,
        scheme: normScheme,
        unansweredQuestions: ["MISSING_STRUCTURAL_PREMISES"],
        explanation: `Argument missing required structural premises for scheme ${normScheme}.`
      };
    }

    const failedQuestions = criticalQuestions.filter(cq => !cq.pass);
    const isDefeated = failedQuestions.length > 0;
    const answeredRatio = (criticalQuestions.length - failedQuestions.length) / criticalQuestions.length;
    const confidence = isDefeated ? 0.2 * answeredRatio : 0.75 + 0.25 * answeredRatio;

    let explanation = "";
    if (isDefeated) {
      explanation = `Argument defeated under Walton Scheme [${normScheme}]. Failed critical questions: [${failedQuestions.map(f => f.q).join("; ")}].`;
    } else {
      explanation = `Argument acceptable under Walton Scheme [${normScheme}]. All ${criticalQuestions.length} critical questions satisfied (Confidence: ${(confidence * 100).toFixed(1)}%).`;
    }

    return {
      isValid: true,
      isDefeated,
      confidence,
      scheme: normScheme,
      unansweredQuestions: failedQuestions.map(f => f.id),
      explanation
    };
  }

  /**
   * Carneades Argumentation Framework (Gordon, Prakken, Walton 2007):
   * Evaluates structured dialectical argument graphs with variable proof standards:
   * 1. 'scintilla': At least one applicable pro argument.
   * 2. 'preponderance': Weight(pro) > Weight(con).
   * 3. 'clear_and_convincing': Weight(pro) > Weight(con) + alpha.
   * 4. 'beyond_reasonable_doubt': Weight(pro) >= beta AND max(con) < gamma.
   * @param {Object} argumentGraph { statements: Array<{ id: string, standard?: string, assumed?: boolean }>, arguments: Array<{ id: string, conclusion: string, premises: string[], exceptions?: string[], polarity: "pro"|"con", weight?: number }> }
   * @param {Object} [options] { maxIterations?: number, clearAndConvincingDelta?: number, reasonableDoubtBeta?: number, reasonableDoubtGamma?: number }
   * @returns {{ acceptableStatements: string[], statementStates: Object, argumentStates: Object, isConsistent: boolean, explanation: string }}
   */
  evaluateCarneades(argumentGraph, options = {}) {
    if (!argumentGraph || !Array.isArray(argumentGraph.statements) || !Array.isArray(argumentGraph.arguments)) {
      return { acceptableStatements: [], statementStates: {}, argumentStates: {}, isConsistent: true, explanation: "Invalid argument graph." };
    }

    const maxIterations = options.maxIterations || 10;
    const alpha = options.clearAndConvincingDelta || 0.2;
    const beta = options.reasonableDoubtBeta || 0.7;
    const gamma = options.reasonableDoubtGamma || 0.2;

    const statementMap = new Map();
    for (const stmt of argumentGraph.statements) {
      statementMap.set(stmt.id, {
        id: stmt.id,
        standard: stmt.standard || "preponderance",
        acceptable: stmt.assumed === true,
        assumed: stmt.assumed === true,
        proWeights: 0,
        conWeights: 0,
        maxConWeight: 0
      });
    }

    const argumentMap = new Map();
    for (const arg of argumentGraph.arguments) {
      argumentMap.set(arg.id, {
        id: arg.id,
        conclusion: arg.conclusion,
        premises: arg.premises || [],
        exceptions: arg.exceptions || [],
        polarity: arg.polarity === "con" ? "con" : "pro",
        weight: arg.weight !== undefined ? arg.weight : 1.0,
        applicable: false
      });
    }

    // Iterative fixpoint computation
    let changed = true;
    let iter = 0;

    while (changed && iter < maxIterations) {
      changed = false;
      iter++;

      // 1. Evaluate Argument Applicability
      // An argument is applicable iff all its premises are acceptable and no exception is acceptable
      for (const arg of argumentMap.values()) {
        let premisesHold = true;
        for (const p of arg.premises) {
          const stmt = statementMap.get(p);
          if (!stmt || !stmt.acceptable) {
            premisesHold = false;
            break;
          }
        }

        let exceptionTriggered = false;
        for (const exc of arg.exceptions) {
          const stmt = statementMap.get(exc);
          if (stmt && stmt.acceptable) {
            exceptionTriggered = true;
            break;
          }
        }

        const newApplicable = premisesHold && !exceptionTriggered;
        if (arg.applicable !== newApplicable) {
          arg.applicable = newApplicable;
          changed = true;
        }
      }

      // 2. Evaluate Statement Acceptability under Proof Standards
      for (const stmt of statementMap.values()) {
        if (stmt.assumed) continue;

        let proSum = 0;
        let conSum = 0;
        let maxCon = 0;
        let hasApplicablePro = false;

        for (const arg of argumentMap.values()) {
          if (arg.conclusion === stmt.id && arg.applicable) {
            if (arg.polarity === "pro") {
              proSum += arg.weight;
              hasApplicablePro = true;
            } else {
              conSum += arg.weight;
              if (arg.weight > maxCon) maxCon = arg.weight;
            }
          }
        }

        stmt.proWeights = proSum;
        stmt.conWeights = conSum;
        stmt.maxConWeight = maxCon;

        let isAcceptable = false;
        switch (stmt.standard) {
          case "scintilla":
            isAcceptable = hasApplicablePro;
            break;
          case "preponderance":
            isAcceptable = proSum > conSum;
            break;
          case "clear_and_convincing":
            isAcceptable = proSum > conSum + alpha;
            break;
          case "beyond_reasonable_doubt":
            isAcceptable = proSum >= beta && maxCon < gamma;
            break;
          default:
            isAcceptable = proSum > conSum;
        }

        if (stmt.acceptable !== isAcceptable) {
          stmt.acceptable = isAcceptable;
          changed = true;
        }
      }
    }

    const acceptableList = [];
    const statementStates = {};
    for (const [id, stmt] of statementMap.entries()) {
      if (stmt.acceptable) acceptableList.push(id);
      statementStates[id] = {
        acceptable: stmt.acceptable,
        standard: stmt.standard,
        proWeights: stmt.proWeights,
        conWeights: stmt.conWeights
      };
    }

    const argumentStates = {};
    for (const [id, arg] of argumentMap.entries()) {
      argumentStates[id] = {
        applicable: arg.applicable,
        polarity: arg.polarity,
        weight: arg.weight
      };
    }

    return {
      acceptableStatements: acceptableList,
      statementStates,
      argumentStates,
      isConsistent: iter < maxIterations,
      explanation: `Carneades evaluation converged in ${iter} iterations. ${acceptableList.length}/${statementMap.size} statements acceptable.`
    };
  }

  /**
   * Phase 397 CS Upgrade: ASPIC+ Structured Argumentation Framework (Prakken 2010, Modgil & Prakken 2014).
   * Constructs deductive and defeasible argument trees over Knowledge Base (Axioms Kn, Ordinary premises Kp),
   * Strict Rules (Rs), and Defeasible Rules (Rd). Computes formal ASPIC+ attack types:
   *   1. Undermining (attacks ordinary premise Kp)
   *   2. Undercutting (attacks applicability of defeasible top rule via ~rule_name)
   *   3. Rebutting (attacks defeasible conclusion)
   * Resolves defeats via preference orderings (Weakest-Link / Last-Link / Rule weights) and computes
   * Dung's Argumentation Semantics (Grounded, Preferred, Complete, Stable) and 3-valued Argument Labeling (In, Out, Undec).
   *
   * @param {Object} knowledgeBase
   * @param {Array<string>} [knowledgeBase.axioms=[]] Axiomatic premises Kn (immune to attack)
   * @param {Array<string|{ id: string, formula: string, weight: number }>} [knowledgeBase.premises=[]] Ordinary premises Kp
   * @param {Array<{ id: string, antecedents: Array<string>, consequent: string, isDefeasible: boolean, weight?: number }>} rules Inference rules (Rs, Rd)
   * @param {Object} [options]
   * @param {string} [options.preferencePrinciple="weakest_link"] "weakest_link" or "last_link"
   * @param {string} [options.targetQuery] Optional query literal to check justification status
   * @returns {{
   *   arguments: Array<{ id: string, conclusion: string, premises: Array<string>, rules: Array<string>, isDefeasible: boolean, strength: number, tree: string }>,
   *   attacks: Array<{ attacker: string, target: string, subTarget: string, type: "undermining"|"undercutting"|"rebutting", successfulDefeat: boolean }>,
   *   defeats: Array<{ attacker: string, target: string, type: string }>,
   *   groundedExtension: Array<string>,
   *   labeling: Object<string, "IN"|"OUT"|"UNDEC">,
   *   justifiedConclusions: Array<string>,
   *   queryStatus: { query: string, justified: boolean, status: "JUSTIFIED"|"DEFENSIBLE"|"OVERRULED"|null },
   *   explanation: string
   * }}
   */
  evaluateASPICStructuredArgumentation(knowledgeBase = {}, rules = [], options = {}) {
    const negate = (lit) => {
      const s = String(lit).trim();
      if (s.startsWith("~") || s.startsWith("!")) return s.substring(1).trim();
      if (s.startsWith("not ")) return s.substring(4).trim();
      return `~${s}`;
    };

    const areContradictory = (lit1, lit2) => {
      const s1 = String(lit1).trim();
      const s2 = String(lit2).trim();
      return s1 === negate(s2) || s2 === negate(s1);
    };

    // 1. Normalize Knowledge Base (Kn: Axioms, Kp: Ordinary Premises)
    const Kn = new Set((knowledgeBase.axioms || []).map(a => String(a).trim()));
    const Kp = new Map(); // id/formula -> { formula, weight }
    for (const p of (knowledgeBase.premises || [])) {
      if (typeof p === "string") {
        Kp.set(p.trim(), { formula: p.trim(), weight: 1.0 });
      } else if (p && p.formula) {
        const f = String(p.formula).trim();
        Kp.set(f, { formula: f, weight: typeof p.weight === "number" ? p.weight : 1.0 });
      }
    }

    // 2. Normalize Rules
    const parsedRules = rules.map((r, idx) => ({
      id: r.id || `r_${idx + 1}`,
      antecedents: (r.antecedents || []).map(a => String(a).trim()),
      consequent: String(r.consequent || "").trim(),
      isDefeasible: r.isDefeasible !== undefined ? Boolean(r.isDefeasible) : true,
      weight: typeof r.weight === "number" ? r.weight : 1.0
    }));

    // 3. Construct Arguments inductively
    const argList = [];
    const formulaToArgs = new Map(); // formula -> array of arg IDs

    const addArgToMap = (f, id) => {
      if (!formulaToArgs.has(f)) formulaToArgs.set(f, []);
      formulaToArgs.get(f).push(id);
    };

    let argCounter = 1;

    // Base Arguments from Kn (Axioms)
    for (const ax of Kn) {
      const aId = `A_ax_${argCounter++}`;
      const argObj = {
        id: aId,
        conclusion: ax,
        premises: [ax],
        ordinaryPremises: [],
        rules: [],
        defRules: [],
        subArgs: [aId],
        isDefeasible: false,
        topRule: null,
        strength: Infinity,
        tree: `[${ax}]`
      };
      argList.push(argObj);
      addArgToMap(ax, aId);
    }

    // Base Arguments from Kp (Ordinary Premises)
    for (const [formula, data] of Kp.entries()) {
      const aId = `A_prem_${argCounter++}`;
      const argObj = {
        id: aId,
        conclusion: formula,
        premises: [formula],
        ordinaryPremises: [formula],
        rules: [],
        defRules: [],
        subArgs: [aId],
        isDefeasible: false, // premise itself has no def rule, but is ordinary
        topRule: null,
        strength: data.weight,
        tree: `[${formula}]`
      };
      argList.push(argObj);
      addArgToMap(formula, aId);
    }

    // Inductive closure under rules
    let newArgsAdded = true;
    let round = 0;
    const maxRounds = 10;

    while (newArgsAdded && round < maxRounds) {
      newArgsAdded = false;
      round++;

      for (const rule of parsedRules) {
        // Find all combinations of sub-arguments for rule.antecedents
        const antArgSets = rule.antecedents.map(ant => formulaToArgs.get(ant) || []);
        if (antArgSets.some(set => set.length === 0)) continue;

        // Cartesian product
        const generateCombos = (sets) => {
          let res = [[]];
          for (const s of sets) {
            const next = [];
            for (const prefix of res) {
              for (const item of s) {
                next.push([...prefix, item]);
              }
            }
            res = next;
          }
          return res;
        };

        const combos = generateCombos(antArgSets);

        for (const combo of combos) {
          const subArgObjs = combo.map(id => argList.find(a => a.id === id));
          if (subArgObjs.some(a => !a)) continue;

          // Collect premises and sub-arguments
          const allPremises = Array.from(new Set(subArgObjs.flatMap(a => a.premises)));
          const allOrdinary = Array.from(new Set(subArgObjs.flatMap(a => a.ordinaryPremises)));
          const allRules = Array.from(new Set([...subArgObjs.flatMap(a => a.rules), rule.id]));
          const allDefRules = Array.from(new Set([...subArgObjs.flatMap(a => a.defRules), ...(rule.isDefeasible ? [rule.id] : [])]));
          const allSubArgs = Array.from(new Set([...subArgObjs.flatMap(a => a.subArgs)]));

          // Strength calculation
          const subStrengths = subArgObjs.map(a => a.strength);
          const ruleStrength = rule.weight;
          const minPremStrength = allOrdinary.length > 0 ? Math.min(...allOrdinary.map(p => Kp.get(p)?.weight || 1.0)) : Infinity;
          const minRuleStrength = allDefRules.length > 0 ? Math.min(...allDefRules.map(rId => parsedRules.find(r => r.id === rId)?.weight || 1.0)) : Infinity;

          const strength = options.preferencePrinciple === "last_link"
            ? (rule.isDefeasible ? rule.weight : Math.min(...subStrengths))
            : Math.min(minPremStrength, minRuleStrength, ...subStrengths);

          const treeStr = `${rule.id}(${subArgObjs.map(a => a.tree).join(", ")}) -> ${rule.consequent}`;

          // Check if identical argument already exists
          const exists = argList.some(a =>
            a.conclusion === rule.consequent &&
            a.topRule === rule.id &&
            a.rules.length === allRules.length &&
            allRules.every(rId => a.rules.includes(rId))
          );

          if (!exists) {
            const aId = `A_rule_${argCounter++}`;
            const newArgObj = {
              id: aId,
              conclusion: rule.consequent,
              premises: allPremises,
              ordinaryPremises: allOrdinary,
              rules: allRules,
              defRules: allDefRules,
              subArgs: [...allSubArgs, aId],
              isDefeasible: allDefRules.length > 0,
              topRule: rule.id,
              strength: parseFloat(strength.toFixed(3)),
              tree: treeStr
            };
            argList.push(newArgObj);
            allSubArgs.push(aId);
            addArgToMap(rule.consequent, aId);
            newArgsAdded = true;
          }
        }
      }
    }

    // 4. Compute ASPIC+ Attacks & Defeats between arguments
    const attacks = [];
    const defeats = [];
    const defeatMap = new Map(); // attacker -> set of defeated targets
    for (const a of argList) defeatMap.set(a.id, new Set());

    for (const A of argList) {
      for (const B of argList) {
        // Check attacks on all sub-arguments B' in Sub(B)
        for (const subId of B.subArgs) {
          const Bprime = argList.find(a => a.id === subId);
          if (!Bprime) continue;

          // Type 1: Undercutting (A attacks B on B' if Conc(A) == ~rule_name(TopRule(B')) where TopRule is defeasible)
          if (Bprime.topRule) {
            const topR = parsedRules.find(r => r.id === Bprime.topRule);
            if (topR && topR.isDefeasible) {
              if (areContradictory(A.conclusion, topR.id) || areContradictory(A.conclusion, `applicable(${topR.id})`)) {
                // Undercutting is preference-independent!
                attacks.push({
                  attacker: A.id,
                  target: B.id,
                  subTarget: Bprime.id,
                  type: "undercutting",
                  successfulDefeat: true
                });
                defeats.push({ attacker: A.id, target: B.id, type: "undercutting" });
                defeatMap.get(A.id).add(B.id);
              }
            }
          }

          // Type 2: Undermining (A attacks B on B' if Conc(A) == ~p for p in OrdinaryPremises(B'))
          for (const ordP of Bprime.ordinaryPremises) {
            if (areContradictory(A.conclusion, ordP)) {
              // Undermining defeat condition: A is not weaker than B' (A.strength >= B'.strength)
              const successful = A.strength >= Bprime.strength;
              attacks.push({
                attacker: A.id,
                target: B.id,
                subTarget: Bprime.id,
                type: "undermining",
                successfulDefeat: successful
              });
              if (successful) {
                defeats.push({ attacker: A.id, target: B.id, type: "undermining" });
                defeatMap.get(A.id).add(B.id);
              }
            }
          }

          // Type 3: Rebutting (A attacks B on B' if Conc(A) == ~Conc(B') and TopRule(B') is defeasible)
          if (Bprime.topRule) {
            const topR = parsedRules.find(r => r.id === Bprime.topRule);
            if (topR && topR.isDefeasible && areContradictory(A.conclusion, Bprime.conclusion)) {
              const successful = A.strength >= Bprime.strength;
              attacks.push({
                attacker: A.id,
                target: B.id,
                subTarget: Bprime.id,
                type: "rebutting",
                successfulDefeat: successful
              });
              if (successful) {
                defeats.push({ attacker: A.id, target: B.id, type: "rebutting" });
                defeatMap.get(A.id).add(B.id);
              }
            }
          }
        }
      }
    }

    // 5. Dung's Grounded Semantics & 3-Valued Labeling (IN, OUT, UNDEC)
    // Initialize all to UNDEC
    const labeling = {};
    for (const a of argList) labeling[a.id] = "UNDEC";

    let changed = true;
    let labelRounds = 0;

    // Incoming defeaters map: target -> list of attackers
    const incomingDefeaters = new Map();
    for (const a of argList) incomingDefeaters.set(a.id, []);
    for (const [att, targets] of defeatMap.entries()) {
      for (const tgt of targets) {
        incomingDefeaters.get(tgt).push(att);
      }
    }

    while (changed && labelRounds < 50) {
      changed = false;
      labelRounds++;

      for (const a of argList) {
        if (labeling[a.id] !== "UNDEC") continue;

        const defeaters = incomingDefeaters.get(a.id) || [];

        // If any defeater is IN -> OUT
        if (defeaters.some(d => labeling[d] === "IN")) {
          labeling[a.id] = "OUT";
          changed = true;
          continue;
        }

        // If ALL defeaters are OUT (including if defeaters is empty) -> IN
        if (defeaters.every(d => labeling[d] === "OUT")) {
          labeling[a.id] = "IN";
          changed = true;
        }
      }
    }

    const groundedExtension = argList.filter(a => labeling[a.id] === "IN").map(a => a.id);
    const justifiedConclusions = Array.from(new Set(
      argList.filter(a => labeling[a.id] === "IN").map(a => a.conclusion)
    ));

    // Evaluate target query status if specified
    let queryStatus = null;
    if (options.targetQuery) {
      const q = String(options.targetQuery).trim();
      const inArgs = argList.filter(a => labeling[a.id] === "IN" && a.conclusion === q);
      const undecArgs = argList.filter(a => labeling[a.id] === "UNDEC" && a.conclusion === q);

      let status = "OVERRULED";
      if (inArgs.length > 0) status = "JUSTIFIED";
      else if (undecArgs.length > 0) status = "DEFENSIBLE";

      queryStatus = {
        query: q,
        justified: status === "JUSTIFIED",
        status
      };
    }

    const explanation = `ASPIC+ Structured Argumentation: Generated ${argList.length} argument trees (${parsedRules.length} rules). Detected ${attacks.length} attacks -> ${defeats.length} successful defeats. Grounded Extension contains ${groundedExtension.length} arguments establishing justified conclusions: [${justifiedConclusions.join(", ")}].`;

    const graphInstance = this.agent?.graph || (typeof window !== "undefined" && window.agent?.graph) || null;
    const aspicSentence = `ASPIC+ Argumentation: Evaluated ${argList.length} argument trees (${defeats.length} defeats). Grounded extension justified conclusions: [${justifiedConclusions.join(", ")}].`;
    if (graphInstance) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        aspicSentence,
        graphInstance,
        { blf: 0.95, aspicArgumentation: true }
      );
    }
    ThoughtLogger.appendScratchpad(aspicSentence).catch(() => {});

    return {
      arguments: argList.map(a => ({
        id: a.id,
        conclusion: a.conclusion,
        premises: a.premises,
        rules: a.rules,
        isDefeasible: a.isDefeasible,
        strength: a.strength,
        tree: a.tree
      })),
      attacks,
      defeats,
      groundedExtension,
      labeling,
      justifiedConclusions,
      queryStatus,
      explanation,
      aspicSentence
    };
  }

  /**
   * Complete lifecycle destruction and centroid release.
   */
  destroy() {
    if (this.adHominemCentroid) { SDR.release(this.adHominemCentroid); this.adHominemCentroid = null; }
    if (this.authorityCentroid) { SDR.release(this.authorityCentroid); this.authorityCentroid = null; }
    if (this.evidenceCentroid) { SDR.release(this.evidenceCentroid); this.evidenceCentroid = null; }
    if (this.falseDilemmaCentroid) { SDR.release(this.falseDilemmaCentroid); this.falseDilemmaCentroid = null; }
    if (this.postHocCentroid) { SDR.release(this.postHocCentroid); this.postHocCentroid = null; }
    if (this.strawManCentroid) { SDR.release(this.strawManCentroid); this.strawManCentroid = null; }
    if (this.appealToIgnoranceCentroid) { SDR.release(this.appealToIgnoranceCentroid); this.appealToIgnoranceCentroid = null; }
    if (this.slipperySlopeCentroid) { SDR.release(this.slipperySlopeCentroid); this.slipperySlopeCentroid = null; }
    if (this.circularReasoningCentroid) { SDR.release(this.circularReasoningCentroid); this.circularReasoningCentroid = null; }
    if (this.sunkCostCentroid) { SDR.release(this.sunkCostCentroid); this.sunkCostCentroid = null; }
    if (this.gamblersCentroid) { SDR.release(this.gamblersCentroid); this.gamblersCentroid = null; }
    this.agent = null;
  }
}


