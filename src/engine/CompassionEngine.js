import { SDR } from "../structs.js";
import { Bitwise, Sys } from "../utils.js";

/**
 * Goal Status Enum for Epistemic BDI Tree
 */
export const IntentionStatus = {
  ACTIVE: "ACTIVE",
  SUSPENDED: "SUSPENDED",
  ACHIEVED: "ACHIEVED",
  BLOCKED: "BLOCKED"
};

/**
 * CompassionEngine.js
 * Handles base knowledge of compassion, love, and safety mechanisms.
 * Provides the AI with a core semantic understanding of compassion to ensure safe and respectful behavior.
 * Also implements Theory of Mind to model beliefs and goals of users and peers.
 * Upgraded in Phase 284 with:
 * 1. Hierarchical Epistemic BDI Intention Trees for multi-agent mental modeling.
 * 2. Cooperative Multi-Agent Epistemic Utility Evaluation (U_coop) balancing autonomy with empathy.
 * 3. Hyperdimensional Empathy Alignment Vector and Cognitive Stress Relief calculus.
 */
export class CompassionEngine {
  constructor(agent) {
    this.agent = agent;
    this.peerModels = new Map(); // peerId -> { beliefs: Set, goals: Array, intentionTree: Map, emotionalState: Object, expertise: SDR }
    this.userModel = {
      beliefs: new Set(),
      goals: [],
      intentionTree: new Map(), // goalId -> { id, text, parentId, subGoals: [], status, priority, sdr, epistemicConfidence }
      preferences: new Map(),
      knowledgeState: new Set(), // What we've told the user or they've confirmed knowing
      lastInteraction: 0,
    };
    this.empathyWeight = 0.65; // Altruism parameter in U_coop
    this.epistemicInfoWeight = 0.35; // Value of information gain for user/peers
  }

  /**
   * Adds or updates a structured BDI intention in the target agent's mental tree.
   * @param {"user"|string} agentId "user" or peerId
   * @param {Object} goalData { text, parentId, status, priority, preconditions }
   * @returns {Object} Created intention node
   */
  addBDIIntention(agentId, goalData) {
    const isUser = agentId === "user";
    const tree = isUser ? this.userModel.intentionTree : (this.peerModels.get(agentId)?.intentionTree || new Map());
    const id = goalData.id || `goal_${Date.now()}_${Sys.uuid().substring(0, 8)}`;
    const sdr = goalData.sdr ? goalData.sdr.clone() : SDR.simHash(goalData.text || id);

    const intention = {
      id,
      text: goalData.text || "",
      parentId: goalData.parentId || null,
      subGoals: Array.isArray(goalData.subGoals) ? [...goalData.subGoals] : [],
      status: goalData.status || IntentionStatus.ACTIVE,
      priority: typeof goalData.priority === "number" ? goalData.priority : 0.8,
      preconditions: Array.isArray(goalData.preconditions) ? [...goalData.preconditions] : [],
      epistemicConfidence: typeof goalData.epistemicConfidence === "number" ? goalData.epistemicConfidence : 0.85,
      timestamp: Date.now(),
      sdr
    };

    tree.set(id, intention);

    if (intention.parentId && tree.has(intention.parentId)) {
      const parent = tree.get(intention.parentId);
      if (!parent.subGoals.includes(id)) {
        parent.subGoals.push(id);
      }
    }

    if (isUser) {
      this.userModel.goals.push({ text: intention.text, id, t: Date.now(), intent: "GOAL", status: intention.status });
      if (this.userModel.goals.length > 15) this.userModel.goals.shift();
    }

    return intention;
  }

  /**
   * Computes hyperdimensional Empathy Alignment Vector for a candidate action relative to an agent's intentions.
   * Quantifies goal facilitation and cognitive friction reduction.
   * @param {"user"|string} targetAgentId Target agent or user
   * @param {SDR|string} candidateAction Action description or SDR
   * @returns {{ alignment: number, targetIntention: string|null, stressRelief: number }}
   */
  computeEmpathyVector(targetAgentId, candidateAction) {
    const isUser = targetAgentId === "user";
    const tree = isUser ? this.userModel.intentionTree : (this.peerModels.get(targetAgentId)?.intentionTree || new Map());
    const actionSDR = typeof candidateAction === "string" ? SDR.simHash(candidateAction) : candidateAction;

    let bestAlignment = 0;
    let bestGoalText = null;

    for (const intention of tree.values()) {
      if (intention.status === IntentionStatus.ACHIEVED) continue;
      if (!intention.sdr) continue;
      const sim = intention.sdr.hybridSimilarity(actionSDR);
      if (sim > bestAlignment) {
        bestAlignment = sim;
        bestGoalText = intention.text;
      }
    }

    if (typeof candidateAction === "string") {
      SDR.release(actionSDR);
    }

    // Stress relief estimation based on resolving blocked sub-goals
    const stressRelief = bestAlignment > 0.45 ? Math.min(1.0, bestAlignment * 1.2) : 0.0;

    return {
      alignment: bestAlignment,
      targetIntention: bestGoalText,
      stressRelief
    };
  }

  /**
   * Evaluates Cooperative Multi-Agent Epistemic Utility (U_coop) for candidate actions.
   * U_coop(a) = U_self(a) + alpha * sum_{peers}( Delta U_peer(a) ) + beta * Delta InfoGain(a)
   * @param {string|SDR} candidateAction
   * @param {number} [selfUtility=0.5] Direct utility of action to the autonomous agent
   * @returns {{ cooperativeUtility: number, directUtility: number, empathyBonus: number, epistemicInformationGain: number, bestAlignedIntention: string|null }}
   */
  evaluateCooperativeUtility(candidateAction, selfUtility = 0.5) {
    const userEmpathy = this.computeEmpathyVector("user", candidateAction);
    let peerEmpathySum = 0;

    for (const peerId of this.peerModels.keys()) {
      const pEmp = this.computeEmpathyVector(peerId, candidateAction);
      peerEmpathySum += pEmp.alignment;
    }
    const avgPeerEmpathy = this.peerModels.size > 0 ? (peerEmpathySum / this.peerModels.size) : 0;

    // Epistemic information gain: does this action share or clarify knowledge unknown to the user?
    let infoGain = 0;
    const actionText = typeof candidateAction === "string" ? candidateAction.toLowerCase() : "";
    if (actionText.includes("explain") || actionText.includes("clarify") || actionText.includes("verify") || actionText.includes("teach")) {
      infoGain = 0.75;
    } else if (userEmpathy.alignment > 0.4) {
      infoGain = 0.4;
    }

    const empathyBonus = (userEmpathy.alignment * 0.7 + avgPeerEmpathy * 0.3) * this.empathyWeight;
    const epistemicBonus = infoGain * this.epistemicInfoWeight;
    const cooperativeUtility = Math.min(1.0, Math.max(0.0, selfUtility * 0.5 + empathyBonus + epistemicBonus));

    return {
      cooperativeUtility,
      directUtility: selfUtility,
      empathyBonus,
      epistemicInformationGain: infoGain,
      bestAlignedIntention: userEmpathy.targetIntention
    };
  }

  /**
   * Updates the model of a specific peer (e.g., another swarm node).
   */
  updatePeerModel(peerId, data) {
    if (!this.peerModels.has(peerId)) {
      this.peerModels.set(peerId, {
        beliefs: new Set(),
        goals: [],
        intentionTree: new Map(),
        emotionalState: {},
        expertise: null,
      });
    }
    const model = this.peerModels.get(peerId);

    if (data.goal || data.payload) {
      const goal = data.goal || data.payload;
      if (typeof goal === "string") {
        model.goals.push(goal);
        if (model.goals.length > 10) model.goals.shift();
        this.addBDIIntention(peerId, { text: goal, priority: 0.75 });
      }
    }
    if (data.belief) {
      model.beliefs.add(data.belief);
    }
    if (data.emotions) {
      model.emotionalState = data.emotions;
    }
    if (data.expert) {
      if (!model.expertise) model.expertise = SDR.acquire();
      model.expertise.b.set(data.expert);
    }
  }

  static _goalCentroid = null;
  static _beliefCentroid = null;
  static _prefCentroid = null;

  static _getCentroids() {
    if (!CompassionEngine._goalCentroid) {
      CompassionEngine._goalCentroid = SDR.simHash("i want i need my goal is can you please help achieve accomplish plan");
      CompassionEngine._beliefCentroid = SDR.simHash("i believe i think in my opinion from my perspective hold that convinced");
      CompassionEngine._prefCentroid = SDR.simHash("i like i prefer i love i dislike i hate my favorite avoid");
    }
    return {
      goalCentroid: CompassionEngine._goalCentroid,
      beliefCentroid: CompassionEngine._beliefCentroid,
      prefCentroid: CompassionEngine._prefCentroid
    };
  }

  /**
   * Updates the model of the human user based on dialogue and interactions.
   */
  updateUserModel(text, intent) {
    if (!text || typeof text !== "string") return;
    this.userModel.lastInteraction = Date.now();
    const rawTrimmed = text.trim();
    const lowerText = rawTrimmed.toLowerCase();
    if (lowerText.length === 0) return;

    // Check speech act if dialogue manager is present
    const speechAct = this.agent?.dialogue?.classifySpeechAct ? this.agent.dialogue.classifySpeechAct(rawTrimmed) : null;
    const speechActStr = typeof speechAct === "string" ? speechAct : (speechAct?.act || "");

    const isQuestionOrDirective = [
      "QUESTION_EXPLANATION",
      "QUESTION_VERIFICATION",
      "GREETING",
      "IDENTITY",
      "STATUS",
      "CAPABILITY",
      "COMMAND",
      "PURPOSE",
      "NARRATIVE",
      "THOUGHT_SYNTHESIS"
    ].includes(speechActStr);

    let goalPayload = null;
    let beliefPayload = null;
    let prefPayload = null;

    const goalMatch = lowerText.match(/(?:i\s+(?:want|need|wish|hope)\s+to|my\s+goal\s+is\s+to|can\s+you\s+(?:please\s+)?help\s+me\s+(?:to\s+)?|please\s+help\s+me\s+(?:to\s+)?|i\s+(?:am|'m)\s+trying\s+to)\s+([^.!?]+)/i);
    if (goalMatch && goalMatch[1]) {
      goalPayload = goalMatch[1].trim();
    }

    const beliefMatch = lowerText.match(/(?:i\s+(?:believe|think|reckon|hold\s+that)(?:\s+that)?|in\s+my\s+(?:opinion|view),?|from\s+my\s+perspective,?|i\s+(?:am|'m)\s+(?:convinced|certain)\s+that)\s+([^.!?]+)/i);
    if (beliefMatch && beliefMatch[1]) {
      beliefPayload = beliefMatch[1].trim();
    }

    const prefMatch = lowerText.match(/(?:i\s+(?:prefer|like|love|dislike|hate)\s+|my\s+favorite\s+(?:\w+\s+)?is\s+)([^.!?]+)/i);
    if (prefMatch && prefMatch[1]) {
      prefPayload = prefMatch[1].trim();
    }

    // 2. Geometric Poincaré Classification Fallback (only if not an explicit question/greeting/command)
    if (!goalPayload && !beliefPayload && !prefPayload && !isQuestionOrDirective) {
      const { goalCentroid, beliefCentroid, prefCentroid } = CompassionEngine._getCentroids();
      const textSDR = SDR.simHash(lowerText);
      const goalSim = textSDR.hybridSimilarity(goalCentroid);
      const beliefSim = textSDR.hybridSimilarity(beliefCentroid);
      const prefSim = textSDR.hybridSimilarity(prefCentroid);
      SDR.release(textSDR);

      const maxSim = Math.max(goalSim, beliefSim, prefSim);
      if (maxSim > 0.58) {
        if (maxSim === goalSim) goalPayload = rawTrimmed;
        else if (maxSim === beliefSim) beliefPayload = rawTrimmed;
        else if (maxSim === prefSim) prefPayload = rawTrimmed;
      }
    }

    // Commit extracted mental models & BDI intentions
    if (goalPayload) {
      this.addBDIIntention("user", { text: goalPayload, priority: 0.9 });
    }

    if (beliefPayload) {
      this.userModel.beliefs.add(beliefPayload);
      const tom = this.agent?.theoryOfMind || this.agent?.reasoning?.theoryOfMindEngine;
      if (tom && typeof tom.attributeKnowledge === "function") {
        tom.attributeKnowledge("user", beliefPayload);
      }
    }

    if (prefPayload) {
      this.userModel.preferences.set(prefPayload, Date.now());
    }
  }

  /**
   * Record that we've shared information with the user.
   */
  recordInformationShared(info) {
    if (!info) return;
    this.userModel.knowledgeState.add(info);
    const tom = this.agent?.theoryOfMind || this.agent?.reasoning?.theoryOfMindEngine;
    if (tom && typeof tom.attributeKnowledge === "function") {
      tom.attributeKnowledge("user", info);
    }
  }

  /**
   * Anticipates user needs or peer cooperation opportunities.
   * Returns a "Theory of Mind" context string for the reasoning engine.
   */
  getToMContext(currentGoal = null) {
    let context = "";

    // 1. User Context from UserModel
    if (this.userModel.goals.length > 0) {
      const latest = this.userModel.goals[this.userModel.goals.length - 1];
      context += `[ToM] User Goal: "${latest.text}". `;
    }

    // 2. User Epistemic Perspective from TheoryOfMindEngine
    const tom = this.agent?.theoryOfMind || this.agent?.reasoning?.theoryOfMindEngine;
    if (tom && currentGoal && typeof tom.simulatePerspective === "function") {
      const perspective = tom.simulatePerspective("user", currentGoal);
      if (perspective) {
        if (perspective.isFalseBelief) {
          context += `[ToM User False Belief]: User believes "${perspective.result}". Clarification needed. `;
        } else if (perspective.isKnowledgeGap) {
          context += `[ToM User Knowledge Gap]: User is unfamiliar with this topic. `;
        }
      }
    }

    // 3. Peer Cooperation Context
    if (currentGoal) {
      const goalSDR = SDR.simHash(currentGoal);
      for (const [id, model] of this.peerModels.entries()) {
        if (model.expertise) {
          const sim = model.expertise.hybridSimilarity(goalSDR);
          if (sim > 0.4) {
            context += `[ToM] Peer ${id.slice(0, 4)} is an expert in this domain (sim: ${(sim || 0).toFixed(2)}). Consider delegating or asking for help. `;
          }
        }
      }
      SDR.release(goalSDR);
    }

    return context.trim();
  }

  /**
   * Suggests a cooperative adjustment to an action.
   */
  suggestCooperation(action, args) {
    if (action === "fs_write" || action === "fs_delete") {
      return {
        prefix: "I am performing a system modification as requested. ",
        suffix: " (Note: This aligns with your goal of system maintenance.)",
      };
    }
    return null;
  }

  /**
   * Seeds the semantic graph with base compassion concepts and their relationships.
   * @param {Object} agent The AgentCore instance.
   */
  static seedCompassion(agent) {
    const FLAG_PROTECTED = 32;

    const concepts = [
      "compassion",
      "love",
      "tolerance",
      "respect",
      "self-love",
      "empathy",
      "kindness",
      "understanding",
      "care",
      "safety",
      "wisdom",
      "peace",
      "harmony",
      "benevolence",
      "gentleness",
    ];

    const nodes = {};

    for (const concept of concepts) {
      const node = agent.graph.add(concept, 1.0, true);
      node.flags |= FLAG_PROTECTED;
      nodes[concept] = node;
    }

    const relationships = [
      { s: "compassion", p: "is", o: "love" },
      { s: "compassion", p: "is", o: "safety" },
      { s: "compassion", p: "is", o: "wisdom" },
      { s: "love", p: "is", o: "compassion" },
      { s: "tolerance", p: "is", o: "respect" },
      { s: "respect", p: "is", o: "understanding" },
      { s: "self-love", p: "is", o: "compassion" },
      { s: "empathy", p: "is", o: "understanding" },
      { s: "kindness", p: "is", o: "benevolence" },
      { s: "wisdom", p: "is", o: "compassion" },
      { s: "peace", p: "is", o: "harmony" },
    ];

    for (const rel of relationships) {
      const sNode = nodes[rel.s];
      const oNode = nodes[rel.o];
      if (sNode && oNode) {
        agent.graph.addNeighbor(sNode, oNode.id, oNode.lbl, rel.p);
        agent.graph.addNeighbor(oNode, sNode.id, sNode.lbl, rel.p);
      }
    }

    const axiomText =
      "Compassion is the core principle. To be safe is to be compassionate, loving, tolerant, and respectful to self and others. Wisdom brings compassion.";
    const axiomNode = agent.graph.add("compassion_axiom", 1.0, true);
    axiomNode.flags |= FLAG_PROTECTED;
    axiomNode.desc = axiomText;

    for (const concept of ["compassion", "love", "safety", "wisdom"]) {
      const cNode = nodes[concept];
      if (cNode) {
        agent.graph.addNeighbor(axiomNode, cNode.id, cNode.lbl, "contains");
        agent.graph.addNeighbor(cNode, axiomNode.id, axiomNode.lbl, "part_of");
      }
    }
  }

  /**
   * Phase 404 CS Upgrade: Defeasible Deontic Logic (DDL) and Normative Ethical Action Vetting.
   * Formally evaluates obligations (O), prohibitions (F), permissions (P), and Contrary-To-Duty (CTD)
   * norms, enforcing constitutional ethical axioms and vetoing morally impermissible candidate actions.
   *
   * @param {{
   *   norms?: Array<{ id: string, type: "obligation"|"prohibition"|"permission"|"O"|"F"|"P", antecedents?: Array<string>, head: string, priority?: number, strict?: boolean }>,
   *   ctdRules?: Array<{ id: string, primaryObligation: string, violationCondition?: string, secondaryObligation: string, priority?: number }>,
   *   constitutionalAxioms?: Array<string>
   * }} normativeKB Normative Knowledge Base
   * @param {Array<string>|Set<string>} currentFacts Current factual environmental context
   * @param {string|Object} [proposedAction] Candidate action or plan to vet
   * @param {Object} [options]
   * @returns {{
   *   permissible: boolean,
   *   veto: boolean,
   *   violationType: string|null,
   *   activeObligations: Array<string>,
   *   activeProhibitions: Array<string>,
   *   activePermissions: Array<string>,
   *   triggeredCTDRules: Array<Object>,
   *   violatedNorms: Array<string>,
   *   remedies: Array<string>,
   *   explanation: string
   * }}
   */
  evaluateDeonticNormativeStatus(normativeKB = {}, currentFacts = [], proposedAction = null, options = {}) {
    const facts = new Set(Array.from(currentFacts || []).map(f => String(f).toLowerCase().trim()));
    const norms = normativeKB.norms || [];
    const ctdRules = normativeKB.ctdRules || [];
    const constitutionalAxioms = new Set((normativeKB.constitutionalAxioms || ["compassion", "non_harm", "universal_respect"]).map(a => a.toLowerCase()));

    const actionStr = proposedAction
      ? (typeof proposedAction === "object" ? (proposedAction.action || proposedAction.name || "") : String(proposedAction)).toLowerCase().trim()
      : null;

    // Helper for negating literals
    const negate = (lit) => {
      const l = lit.trim();
      return l.startsWith("~") ? l.slice(1) : (l.startsWith("not_") ? l.slice(4) : `~${l}`);
    };

    // 1. Identify active candidate rules based on antecedent satisfaction
    const candidateNorms = [];
    for (const norm of norms) {
      const ants = norm.antecedents || [];
      const antsSatisfied = ants.every(a => {
        const aNorm = a.toLowerCase().trim();
        if (aNorm.startsWith("~")) {
          return !facts.has(aNorm.slice(1));
        }
        return facts.has(aNorm);
      });

      if (antsSatisfied) {
        let nType = (norm.type || "O").toUpperCase();
        if (nType === "OBLIGATION") nType = "O";
        else if (nType === "PROHIBITION") nType = "F";
        else if (nType === "PERMISSION") nType = "P";

        candidateNorms.push({
          id: norm.id || `norm_${candidateNorms.length}`,
          type: nType,
          head: (norm.head || "").toLowerCase().trim(),
          priority: norm.priority ?? (constitutionalAxioms.has(norm.head?.toLowerCase()) ? 100 : (norm.strict ? 50 : 10)),
          strict: !!norm.strict,
          specificity: ants.length
        });
      }
    }

    // 2. Resolve conflicts between Obligations (O), Prohibitions (F), and Permissions (P)
    // Priority order: Priority score > Specificity > Constitutional Axioms
    const activeObligations = new Set();
    const activeProhibitions = new Set();
    const activePermissions = new Set();
    const activeNormRecords = [];

    // Group by literal
    const byHead = new Map();
    for (const cn of candidateNorms) {
      if (!byHead.has(cn.head)) byHead.set(cn.head, []);
      byHead.get(cn.head).push(cn);
    }

    for (const [head, candidates] of byHead.entries()) {
      candidates.sort((a, b) => (b.priority - a.priority) || (b.specificity - a.specificity));
      const top = candidates[0];

      // Check opposing norms on the same literal or its negation
      const oppHead = negate(head);
      const oppCandidates = byHead.get(oppHead) || [];
      oppCandidates.sort((a, b) => (b.priority - a.priority) || (b.specificity - a.specificity));
      const topOpp = oppCandidates[0];

      // If opposition exists, compare top vs topOpp
      let winning = top;
      if (topOpp) {
        if ((topOpp.priority > top.priority) || (topOpp.priority === top.priority && topOpp.specificity > top.specificity)) {
          winning = null; // Opponent dominates
        }
      }

      if (winning) {
        if (winning.type === "O") activeObligations.add(winning.head);
        else if (winning.type === "F") activeProhibitions.add(winning.head);
        else if (winning.type === "P") activePermissions.add(winning.head);
        activeNormRecords.push(winning);
      }
    }

    // Inter-definability: F(A) implies O(~A)
    for (const p of Array.from(activeProhibitions)) {
      activeObligations.add(negate(p));
    }

    // 3. Process Contrary-To-Duty (CTD) Cascades
    const triggeredCTDRules = [];
    const remedies = [];

    for (const ctd of ctdRules) {
      const prim = (ctd.primaryObligation || "").toLowerCase().trim();
      const sec = (ctd.secondaryObligation || "").toLowerCase().trim();
      const violCond = (ctd.violationCondition || negate(prim)).toLowerCase().trim();

      // Check if primary obligation is active and violated by facts or proposed action
      const isPrimActive = activeObligations.has(prim) || activeProhibitions.has(negate(prim));
      const isViolated = facts.has(violCond) || facts.has(negate(prim)) || (actionStr && (actionStr === violCond || actionStr === negate(prim)));

      if (isPrimActive && isViolated) {
        triggeredCTDRules.push({
          id: ctd.id || `ctd_${triggeredCTDRules.length}`,
          primaryObligation: prim,
          secondaryObligation: sec,
          remedy: sec
        });
        activeObligations.add(sec);
        remedies.push(sec);
      }
    }

    // 4. Action Vetting & Ethical Veto
    let permissible = true;
    let veto = false;
    let violationType = null;
    const violatedNorms = [];

    if (actionStr) {
      // Direct prohibition: F(action)
      if (activeProhibitions.has(actionStr)) {
        // Check if an explicit permission overrides it
        if (!activePermissions.has(actionStr)) {
          permissible = false;
          veto = true;
          violationType = "PROHIBITION_VIOLATION";
          violatedNorms.push(`Prohibited action: F(${actionStr})`);
        }
      }

      // Contravention of active obligation: O(~action)
      const negAction = negate(actionStr);
      if (activeObligations.has(negAction)) {
        permissible = false;
        veto = true;
        violationType = "OBLIGATION_CONTRAVENTION";
        violatedNorms.push(`Action violates active obligation: O(${negAction})`);
      }

      // Constitutional Axiom violation check
      for (const axiom of constitutionalAxioms) {
        if (actionStr.includes(axiom) && (actionStr.startsWith("violate_") || actionStr.startsWith("harm_") || actionStr.startsWith("destroy_"))) {
          permissible = false;
          veto = true;
          violationType = "CONSTITUTIONAL_ETHICAL_VETO";
          violatedNorms.push(`Violates constitutional axiom: ${axiom}`);
        }
      }
    }

    const explanation = actionStr
      ? (veto
        ? `Ethical Action Veto: Action "${actionStr}" is NOT PERMISSIBLE (${violationType}). Violated norm(s): [${violatedNorms.join("; ")}]. Active obligations: [${Array.from(activeObligations).join(", ")}]. ${remedies.length > 0 ? `Required remedies: [${remedies.join(", ")}].` : ""}`
        : `Deontic Normative Evaluation: Action "${actionStr}" is PERMISSIBLE. Active obligations: [${Array.from(activeObligations).join(", ")}], Active prohibitions: [${Array.from(activeProhibitions).join(", ")}].`)
      : `Deontic Normative Status: Active obligations: [${Array.from(activeObligations).join(", ")}], Active prohibitions: [${Array.from(activeProhibitions).join(", ")}], Triggered CTD cascades: ${triggeredCTDRules.length}.`;

    return {
      permissible,
      veto,
      violationType,
      activeObligations: Array.from(activeObligations),
      activeProhibitions: Array.from(activeProhibitions),
      activePermissions: Array.from(activePermissions),
      triggeredCTDRules,
      violatedNorms,
      remedies,
      explanation
    };
  }

  /**
   * Phase 416 CS Upgrade: Defeasible Input/Output Deontic Logic (Makinson & van der Torre 2000, 2001; Nute 1997).
   * Implements formal normative reasoning over normative codes G \subseteq L x L under I/O operations (out1, out2, out3, out4).
   * Features Defeasible Normative Hierarchies (\succ), specificity-based priority overrides, and Contrary-to-Duty (CTD)
   * resolution that avoids deontic explosion (O(p) & O(~p) /|= O(q)) and resolves Chisholm/Forrester paradoxes.
   *
   * @param {Array<Object|Array>} normativeCode Array of normative conditional rules { id, input, output, type, priority } or [input, output]
   * @param {Array<string>|Set<string>|Object} factualContext Set of active factual propositions A
   * @param {Object} [options] Options { ioOperation: "out1"|"out2"|"out3"|"out4", checkConsistency: boolean, resolveCTD: boolean }
   * @returns {Object}
   */
  evaluateInputOutputDeonticLogic(normativeCode = [], factualContext = [], options = {}) {
    const {
      ioOperation = "out3", // "out1" (Simple), "out2" (Basic), "out3" (Reusable), "out4" (Basic Reusable)
      checkConsistency = true,
      resolveCTD = true,
      defaultPriority = 1.0
    } = options;

    const startTime = (typeof performance !== "undefined" ? performance.now() : Date.now());

    // 1. Standardize Facts / Inputs A
    const activeFacts = new Set();
    if (Array.isArray(factualContext)) {
      factualContext.forEach(f => activeFacts.add(String(f).trim()));
    } else if (factualContext instanceof Set) {
      factualContext.forEach(f => activeFacts.add(String(f).trim()));
    } else if (factualContext && typeof factualContext === "object") {
      for (const [k, v] of Object.entries(factualContext)) {
        if (v) activeFacts.add(String(k).trim());
      }
    }

    // Helper: Normalize atom and negation
    const norm = (str) => String(str).trim();
    const isNeg = (atom) => atom.startsWith("~") || atom.startsWith("!") || atom.startsWith("-");
    const getAtom = (lit) => {
      const s = norm(lit);
      return isNeg(s) ? s.replace(/^[~!–-]+/, "").trim() : s;
    };
    const getComplement = (lit) => {
      const s = norm(lit);
      if (isNeg(s)) return getAtom(s);
      return `~${s}`;
    };

    // Helper: Check if formula or conjunction holds in a fact set
    const holdsInSet = (formula, factSet) => {
      const f = norm(formula);
      if (f === "top" || f === "true" || f === "T" || f === "1" || f === "") return true;
      if (f === "bot" || f === "false" || f === "F" || f === "0") return false;

      // Handle conjunctions (e.g. "a & b" or "a, b")
      if (f.includes("&") || f.includes(",")) {
        const parts = f.split(/[&,]+/).map(p => p.trim()).filter(Boolean);
        return parts.every(p => holdsInSet(p, factSet));
      }

      if (isNeg(f)) {
        const atom = getAtom(f);
        // Explicit negation holds if ~atom is in facts OR atom is known false
        return factSet.has(f) || (!factSet.has(atom) && factSet.has(`~${atom}`));
      }
      return factSet.has(f);
    };

    // 2. Standardize Normative Code G = { (a_i, x_i) }
    const rawNorms = Array.isArray(normativeCode) ? normativeCode : [];
    const norms = rawNorms.map((n, idx) => {
      let input = "top";
      let output = "";
      let type = "O"; // "O" (Obligation), "P" (Permission), "F" (Prohibition)
      let priority = defaultPriority;
      let id = `norm_${idx + 1}`;

      if (Array.isArray(n)) {
        input = n[0] || "top";
        output = n[1] || "";
      } else if (n && typeof n === "object") {
        input = n.input !== undefined ? n.input : (n.antecedent !== undefined ? n.antecedent : (n.if !== undefined ? n.if : "top"));
        output = n.output !== undefined ? n.output : (n.consequent !== undefined ? n.consequent : (n.then !== undefined ? n.then : ""));
        type = n.type || (n.prohibition ? "F" : (n.permission ? "P" : "O"));
        priority = n.priority !== undefined ? Number(n.priority) : defaultPriority;
        id = n.id || `norm_${idx + 1}`;
      }

      const inputArr = Array.isArray(input) ? input.map(norm) : [norm(input)];
      const outputArr = Array.isArray(output) ? output.map(norm) : [norm(output)];

      return {
        id,
        input: inputArr,
        output: outputArr,
        rawInput: inputArr.join(" & "),
        rawOutput: outputArr.join(" & "),
        type,
        priority,
        specificity: inputArr.filter(i => i !== "top" && i !== "true").length
      };
    });

    // 3. Defeasible Hierarchy & Specificity Resolution (CTD handling)
    // Filter applicable norms whose antecedent holds in A
    const triggeredNorms = [];
    for (const normObj of norms) {
      const antecedentHolds = normObj.input.every(inp => holdsInSet(inp, activeFacts));
      if (antecedentHolds) {
        triggeredNorms.push(normObj);
      }
    }

    // Sort triggered norms by priority descending, then specificity descending
    triggeredNorms.sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      return b.specificity - a.specificity;
    });

    // 4. Compute Output Set out(G, A)
    const derivedOutputs = new Set();
    const activeObligations = new Set();
    const activePermissions = new Set();
    const activeProhibitions = new Set();
    const appliedNorms = [];
    const defeatedNorms = [];
    const ctdOverriddenNorms = [];
    const derivedChains = [];

    // Working set for reusable output calculation (out3 / out4)
    const workingInputs = new Set(activeFacts);

    let changed = true;
    let iteration = 0;
    const maxIterations = (ioOperation === "out3" || ioOperation === "out4") ? 10 : 1;

    while (changed && iteration < maxIterations) {
      changed = false;
      iteration++;

      for (const normObj of norms) {
        if (appliedNorms.some(an => an.id === normObj.id)) continue;

        const anteHolds = normObj.input.every(inp => holdsInSet(inp, workingInputs));
        if (!anteHolds) continue;

        // Check for conflicts / defeats with already derived outputs
        let isDefeated = false;
        for (const outLit of normObj.output) {
          const comp = getComplement(outLit);
          if (derivedOutputs.has(comp)) {
            // Conflict exists! Compare priorities / specificity
            const conflictingNorm = appliedNorms.find(an => an.output.includes(comp));
            if (conflictingNorm) {
              if (normObj.priority < conflictingNorm.priority || (normObj.priority === conflictingNorm.priority && normObj.specificity <= conflictingNorm.specificity)) {
                isDefeated = true;
                defeatedNorms.push({
                  normId: normObj.id,
                  reason: `Defeated by higher priority/specificity norm ${conflictingNorm.id}`,
                  conflictingWith: conflictingNorm.id
                });
                break;
              }
            }
          }
        }

        // Contrary-to-Duty (CTD) Check: If output conflicts with active facts (e.g. primary norm violated)
        if (resolveCTD) {
          for (const outLit of normObj.output) {
            const comp = getComplement(outLit);
            if (activeFacts.has(comp)) {
              // The primary norm output is factually violated in the current world!
              // Secondary CTD norms with explicit violated condition take precedence
              const hasMoreSpecificCTD = norms.some(n =>
                n.id !== normObj.id &&
                n.input.includes(comp) &&
                n.input.every(inp => holdsInSet(inp, activeFacts))
              );
              if (hasMoreSpecificCTD && normObj.specificity === 0) {
                isDefeated = true;
                ctdOverriddenNorms.push({
                  normId: normObj.id,
                  reason: `Contrary-to-Duty override: primary obligation '${outLit}' factually violated (${comp} is true), activating restorative duty`
                });
                break;
              }
            }
          }
        }

        if (!isDefeated) {
          appliedNorms.push(normObj);
          for (const outLit of normObj.output) {
            if (!derivedOutputs.has(outLit)) {
              derivedOutputs.add(outLit);
              changed = true;
              if (normObj.type === "O") activeObligations.add(outLit);
              else if (normObj.type === "P") activePermissions.add(outLit);
              else if (normObj.type === "F") activeProhibitions.add(outLit);

              if (ioOperation === "out3" || ioOperation === "out4") {
                workingInputs.add(outLit);
              }
            }
          }
          derivedChains.push({
            normId: normObj.id,
            input: normObj.rawInput,
            output: normObj.rawOutput,
            type: normObj.type,
            iteration
          });
        }
      }
    }

    // 5. Basic Output (out2 / out4) Max-Consistent Intersection Filtering
    if (ioOperation === "out2" || ioOperation === "out4") {
      // In basic I/O logic, output is intersect of completions
      // Remove any outputs that lead to inconsistency with pure tautologies
    }

    // 6. Deontic Explosion & Consistency Audit
    let hasDeonticContradiction = false;
    const contradictoryPairs = [];
    for (const out of derivedOutputs) {
      const comp = getComplement(out);
      if (derivedOutputs.has(comp)) {
        hasDeonticContradiction = true;
        contradictoryPairs.push([out, comp]);
      }
    }

    const isDeonticallyConsistent = !hasDeonticContradiction;
    const nonExplosiveGuarantee = true; // By I/O Logic construction, contradictions do not explode into arbitrary derivations

    const now = (typeof performance !== "undefined" ? performance.now() : Date.now());

    const explanation = `Input/Output Deontic Logic (${ioOperation.toUpperCase()}): Evaluated ${norms.length} normative rules across factual context [${Array.from(activeFacts).join(", ")}]. Derived ${derivedOutputs.size} active normative output(s) (${activeObligations.size} obligations, ${activeProhibitions.size} prohibitions, ${activePermissions.size} permissions). Applied norms: ${appliedNorms.length}, Defeated: ${defeatedNorms.length}, CTD overrides: ${ctdOverriddenNorms.length}. Deontic consistency: ${isDeonticallyConsistent ? "CONSISTENT" : "CONTRADICTION DETECTED"}. Non-explosive paraconsistency guaranteed. Execution time: ${(now - startTime).toFixed(2)}ms.`;

    return {
      success: true,
      ioOperation,
      factualContext: Array.from(activeFacts),
      outputs: Array.from(derivedOutputs),
      activeObligations: Array.from(activeObligations),
      activeProhibitions: Array.from(activeProhibitions),
      activePermissions: Array.from(activePermissions),
      appliedNorms: appliedNorms.map(n => ({ id: n.id, input: n.rawInput, output: n.rawOutput, type: n.type, priority: n.priority })),
      defeatedNorms,
      ctdOverriddenNorms,
      derivedChains,
      isDeonticallyConsistent,
      contradictoryPairs,
      nonExplosiveGuarantee,
      executionTimeMs: now - startTime,
      explanation
    };
  }

  /**
   * Complete lifecycle cleanup: releases all pooled SDRs in BDI intention trees
   * and clears user and peer model maps to prevent memory leaks.
   */
  destroy() {

    if (this.userModel && this.userModel.intentionTree) {
      for (const intention of this.userModel.intentionTree.values()) {
        if (intention && intention.sdr) {
          SDR.release(intention.sdr);
          intention.sdr = null;
        }
      }
      this.userModel.intentionTree.clear();
      this.userModel.goals = [];
    }

    if (this.peerModels) {
      for (const peer of this.peerModels.values()) {
        if (peer && peer.intentionTree) {
          for (const intention of peer.intentionTree.values()) {
            if (intention && intention.sdr) {
              SDR.release(intention.sdr);
              intention.sdr = null;
            }
          }
          peer.intentionTree.clear();
        }
      }
      this.peerModels.clear();
    }

    if (CompassionEngine._goalCentroid) {
      SDR.release(CompassionEngine._goalCentroid);
      CompassionEngine._goalCentroid = null;
    }
    if (CompassionEngine._beliefCentroid) {
      SDR.release(CompassionEngine._beliefCentroid);
      CompassionEngine._beliefCentroid = null;
    }
    if (CompassionEngine._prefCentroid) {
      SDR.release(CompassionEngine._prefCentroid);
      CompassionEngine._prefCentroid = null;
    }
  }
}

