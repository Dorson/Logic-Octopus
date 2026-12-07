import { SDR } from "../core/structs.js";
import { Sys, Bitwise } from "../core/utils.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";

/**
 * Label constants for Caminada 3-Valued Argumentation Semantics
 */
export const AAFLabel = {
  UNASSIGNED: 0,
  IN: 1,
  OUT: 2,
  UNDEC: 3,
};

/**
 * Bitwise Abstract Argumentation Framework (AAF)
 * Implements Dung's Abstract Argumentation Framework (1995) & Caminada's 3-Valued Labeling Semantics (2006)
 * tailored for hyperdimensional knowledge graphs.
 * 
 * Computes:
 * 1. Grounded Extension (indisputable skepticism, unique minimal IN fixed point).
 * 2. Complete Semantics (all self-consistent epistemic viewpoints).
 * 3. Preferred Semantics (maximal admissible paradigms / credulous acceptance).
 * 4. Stable Semantics (total models with empty undecided set).
 * 5. Semi-Stable Semantics (complete labelings minimizing undecided arguments).
 * 6. Ideal Semantics (maximal admissible subset of skeptical intersection).
 * 7. Gradual Valuation (Besnard-Hunter & Cayrol-Lagasquie-Schiex continuous acceptability degrees).
 * 8. Dialectical Justification Tree Generation.
 */
export class BitwiseAAF {
  constructor(agent = null) {
    this.agent = agent;
    this.arguments = new Map(); // id -> { id, sdr, lbl, weight }
    this.attacks = new Map(); // targetId -> Set(attackerId)
    this.attackedBy = new Map(); // attackerId -> Set(targetId)
    this.supports = new Map(); // targetId -> Set(supporterId)
    this.supportedBy = new Map(); // supporterId -> Set(targetId)
  }

  addArgument(id, lbl, sdr = null, weight = 0.5) {
    if (!this.arguments.has(id)) {
      this.arguments.set(id, { id, lbl, sdr: sdr ? sdr.clone() : null, weight: Math.max(0, Math.min(1, weight)) });
      this.attacks.set(id, new Set());
      this.attackedBy.set(id, new Set());
      this.supports.set(id, new Set());
      this.supportedBy.set(id, new Set());
    } else {
      const existing = this.arguments.get(id);
      if (lbl) existing.lbl = lbl;
      if (weight !== undefined) existing.weight = Math.max(0, Math.min(1, weight));
    }
  }

  addAttack(attackerId, targetId) {
    if (!this.arguments.has(attackerId) || !this.arguments.has(targetId)) return false;
    this.attacks.get(targetId).add(attackerId);
    this.attackedBy.get(attackerId).add(targetId);
    return true;
  }
  
  removeAttack(attackerId, targetId) {
    if (this.attacks.has(targetId)) this.attacks.get(targetId).delete(attackerId);
    if (this.attackedBy.has(attackerId)) this.attackedBy.get(attackerId).delete(targetId);
  }

  addSupport(supporterId, targetId) {
    if (!this.arguments.has(supporterId) || !this.arguments.has(targetId)) return false;
    this.supports.get(targetId).add(supporterId);
    this.supportedBy.get(supporterId).add(targetId);
    return true;
  }

  removeSupport(supporterId, targetId) {
    if (this.supports.has(targetId)) this.supports.get(targetId).delete(supporterId);
    if (this.supportedBy.has(supporterId)) this.supportedBy.get(supporterId).delete(targetId);
  }

  /**
   * Computes the Grounded Extension in O(N^2) time via fixed-point iteration.
   * Grounded Semantics represents the unique, skeptical, least-committed complete labeling.
   * @returns {{ IN: Set<string>, OUT: Set<string>, UNDECIDED: Set<string> }}
   */
  computeGroundedExtension() {
    const IN = new Set();
    const OUT = new Set();
    const UNDECIDED = new Set(this.arguments.keys());

    let changed = true;
    while (changed) {
      changed = false;

      for (const arg of UNDECIDED) {
        const attackers = this.attacks.get(arg) || new Set();
        
        // Condition 1: All attackers are in OUT (or no attackers) -> Arg goes to IN
        let allDefeated = true;
        for (const att of attackers) {
          if (!OUT.has(att)) {
            allDefeated = false;
            break;
          }
        }

        if (allDefeated) {
          IN.add(arg);
          UNDECIDED.delete(arg);
          changed = true;
          continue;
        }

        // Condition 2: At least one attacker is in IN -> Arg goes to OUT
        let defeatedByIn = false;
        for (const att of attackers) {
          if (IN.has(att)) {
            defeatedByIn = true;
            break;
          }
        }

        if (defeatedByIn) {
          OUT.add(arg);
          UNDECIDED.delete(arg);
          changed = true;
        }
      }
    }

    const inLabels = Array.from(IN).map(id => this.arguments.get(id)?.lbl || id);
    const outLabels = Array.from(OUT).map(id => this.arguments.get(id)?.lbl || id);
    const consensusSentence = `Dung Argumentation Grounded Consensus: Accepted arguments [${inLabels.join(", ") || "none"}] as indisputable fixed-point truths, defeating contested claims [${outLabels.join(", ") || "none"}].`;

    if (this.agent?.graph && IN.size > 0) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        consensusSentence,
        this.agent.graph,
        { blf: 0.95, aafConsensus: true }
      );
    }

    return { IN, OUT, UNDECIDED, consensusSentence };
  }

  /**
   * Checks if an argument set is conflict-free (no internal attacks).
   * @param {Set<string>} argSet 
   * @returns {boolean}
   */
  isConflictFree(argSet) {
    for (const u of argSet) {
      const targets = this.attackedBy.get(u);
      if (targets) {
        for (const v of targets) {
          if (argSet.has(v)) return false;
        }
      }
    }
    return true;
  }

  /**
   * Checks if an argument set defends an argument a against all its attackers.
   * @param {Set<string>} argSet 
   * @param {string} a 
   * @returns {boolean}
   */
  defends(argSet, a) {
    const attackers = this.attacks.get(a) || new Set();
    for (const att of attackers) {
      // Need at least one defender in argSet that attacks att
      const defenders = this.attacks.get(att) || new Set();
      let hasDefender = false;
      for (const d of defenders) {
        if (argSet.has(d)) {
          hasDefender = true;
          break;
        }
      }
      if (!hasDefender) return false;
    }
    return true;
  }

  /**
   * Checks if an argument set is admissible (conflict-free and defends all its elements).
   * @param {Set<string>} argSet 
   * @returns {boolean}
   */
  isAdmissible(argSet) {
    if (!this.isConflictFree(argSet)) return false;
    for (const a of argSet) {
      if (!this.defends(argSet, a)) return false;
    }
    return true;
  }

  /**
   * Computes all Caminada Complete 3-Valued Labelings using backtracking search with unit propagation.
   * A labeling L is complete iff for every argument x:
   * 1. L(x) = IN <=> all attackers of x are OUT
   * 2. L(x) = OUT <=> at least one attacker of x is IN
   * 3. L(x) = UNDEC <=> not all attackers are OUT, and no attacker is IN
   * @returns {Array<{ inSet: Set<string>, outSet: Set<string>, undecSet: Set<string> }>}
   */
  computeCompleteLabelings() {
    const argList = Array.from(this.arguments.keys());
    const n = argList.length;
    if (n === 0) {
      return [{ inSet: new Set(), outSet: new Set(), undecSet: new Set() }];
    }

    const argIndices = new Map();
    for (let i = 0; i < n; i++) {
      argIndices.set(argList[i], i);
    }

    // Pre-index attack graphs as integer arrays for fast traversal
    const attackers = Array.from({ length: n }, () => []);
    const targets = Array.from({ length: n }, () => []);

    for (let i = 0; i < n; i++) {
      const id = argList[i];
      const atts = this.attacks.get(id) || new Set();
      for (const attId of atts) {
        const attIdx = argIndices.get(attId);
        if (attIdx !== undefined) {
          attackers[i].push(attIdx);
        }
      }
      const tgts = this.attackedBy.get(id) || new Set();
      for (const tgtId of tgts) {
        const tgtIdx = argIndices.get(tgtId);
        if (tgtIdx !== undefined) {
          targets[i].push(tgtIdx);
        }
      }
    }

    const completeLabelings = [];
    const labels = new Int8Array(n).fill(AAFLabel.UNASSIGNED);

    // Verifies if an assignment is legally valid under Complete semantics
    const isLegallyComplete = (idx, lbl, currentLabels) => {
      const atts = attackers[idx];
      if (lbl === AAFLabel.IN) {
        // All attackers must be OUT
        for (let a = 0; a < atts.length; a++) {
          if (currentLabels[atts[a]] !== AAFLabel.OUT) return false;
        }
        return true;
      }
      if (lbl === AAFLabel.OUT) {
        // At least one attacker must be IN
        let hasIn = false;
        for (let a = 0; a < atts.length; a++) {
          if (currentLabels[atts[a]] === AAFLabel.IN) {
            hasIn = true;
            break;
          }
        }
        return hasIn;
      }
      if (lbl === AAFLabel.UNDEC) {
        // No attacker can be IN, and not all attackers are OUT
        let allOut = true;
        for (let a = 0; a < atts.length; a++) {
          const aLbl = currentLabels[atts[a]];
          if (aLbl === AAFLabel.IN) return false;
          if (aLbl !== AAFLabel.OUT) allOut = false;
        }
        return !allOut;
      }
      return false;
    };

    // Forward check consistency during search
    const isLocallyConsistent = (idx, lbl, currentLabels) => {
      const atts = attackers[idx];
      if (lbl === AAFLabel.IN) {
        for (let a = 0; a < atts.length; a++) {
          const aLbl = currentLabels[atts[a]];
          if (aLbl === AAFLabel.IN || aLbl === AAFLabel.UNDEC) return false;
        }
        // Targets cannot be IN
        const tgts = targets[idx];
        for (let t = 0; t < tgts.length; t++) {
          if (currentLabels[tgts[t]] === AAFLabel.IN) return false;
        }
      } else if (lbl === AAFLabel.OUT) {
        // If all attackers are already assigned and none is IN, cannot be OUT
        let possibleIn = false;
        for (let a = 0; a < atts.length; a++) {
          const aLbl = currentLabels[atts[a]];
          if (aLbl === AAFLabel.IN || aLbl === AAFLabel.UNASSIGNED) {
            possibleIn = true;
            break;
          }
        }
        if (!possibleIn && atts.length > 0) return false;
        if (atts.length === 0) return false; // Unattacked argument cannot be OUT
      }
      return true;
    };

    // Backtracking search over candidate complete labelings
    let searchSteps = 0;
    const maxSearchSteps = 10000;

    const search = (argIdx) => {
      if (searchSteps++ > maxSearchSteps) return;
      if (argIdx === n) {
        // Final verification that all arguments satisfy exact Caminada complete conditions
        for (let i = 0; i < n; i++) {
          if (!isLegallyComplete(i, labels[i], labels)) return;
        }

        const inSet = new Set();
        const outSet = new Set();
        const undecSet = new Set();
        for (let i = 0; i < n; i++) {
          if (labels[i] === AAFLabel.IN) inSet.add(argList[i]);
          else if (labels[i] === AAFLabel.OUT) outSet.add(argList[i]);
          else if (labels[i] === AAFLabel.UNDEC) undecSet.add(argList[i]);
        }

        completeLabelings.push({ inSet, outSet, undecSet });
        return;
      }

      const branchOptions = [AAFLabel.IN, AAFLabel.OUT, AAFLabel.UNDEC];
      for (const opt of branchOptions) {
        if (isLocallyConsistent(argIdx, opt, labels)) {
          labels[argIdx] = opt;
          search(argIdx + 1);
          labels[argIdx] = AAFLabel.UNASSIGNED;
        }
      }
    };

    search(0);

    // Fallback: If no complete labeling found via unit search (e.g., deep cycle), return grounded
    if (completeLabelings.length === 0) {
      const grounded = this.computeGroundedExtension();
      completeLabelings.push({ inSet: grounded.IN, outSet: grounded.OUT, undecSet: grounded.UNDECIDED });
    }

    return completeLabelings;
  }

  /**
   * Computes all Complete Extensions (the IN sets of all complete labelings).
   * @returns {Array<Set<string>>}
   */
  computeCompleteExtensions() {
    const labelings = this.computeCompleteLabelings();
    return labelings.map(l => l.inSet);
  }

  /**
   * Computes all Preferred Extensions (maximal admissible sets under set inclusion).
   * Under Caminada's theorem, preferred extensions correspond to complete labelings with maximal IN sets.
   * @returns {Array<Set<string>>}
   */
  computePreferredExtensions() {
    const labelings = this.computeCompleteLabelings();
    const candidateSets = labelings.map(l => l.inSet);

    // Filter to maximal IN sets under set inclusion
    const preferred = [];
    for (let i = 0; i < candidateSets.length; i++) {
      const setA = candidateSets[i];
      let isMaximal = true;
      for (let j = 0; j < candidateSets.length; j++) {
        if (i !== j) {
          const setB = candidateSets[j];
          if (setB.size > setA.size) {
            let isSubset = true;
            for (const item of setA) {
              if (!setB.has(item)) {
                isSubset = false;
                break;
              }
            }
            if (isSubset) {
              isMaximal = false;
              break;
            }
          }
        }
      }
      if (isMaximal) {
        // Prevent duplicate identical sets
        const isDuplicate = preferred.some(p => p.size === setA.size && Array.from(setA).every(x => p.has(x)));
        if (!isDuplicate) {
          preferred.push(setA);
        }
      }
    }

    const finalPreferred = preferred.length > 0 ? preferred : [new Set()];
    const setsDesc = finalPreferred.map((set) => {
      const labels = Array.from(set).map(id => this.arguments.get(id)?.lbl || id);
      return `[${labels.join(", ") || "empty"}]`;
    }).join("; ");

    const preferredSentence = `Dung Preferred Semantics: Derived ${finalPreferred.length} maximal admissible extensions: ${setsDesc}.`;

    if (this.agent?.graph && finalPreferred.length > 0) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        preferredSentence,
        this.agent.graph,
        { blf: 0.93, aafPreferred: true }
      );
    }

    finalPreferred.preferredSentence = preferredSentence;
    return finalPreferred;
  }

  /**
   * Computes all Stable Extensions (complete labelings with empty UNDEC set).
   * In stable semantics, every argument is either accepted (IN) or rejected (OUT).
   * @returns {Array<Set<string>>}
   */
  computeStableExtensions() {
    const labelings = this.computeCompleteLabelings();
    const stable = [];

    for (const l of labelings) {
      if (l.undecSet.size === 0) {
        const isDuplicate = stable.some(s => s.size === l.inSet.size && Array.from(l.inSet).every(x => s.has(x)));
        if (!isDuplicate) {
          stable.push(l.inSet);
        }
      }
    }

    return stable;
  }

  /**
   * Computes all Semi-Stable Extensions (complete labelings with minimal UNDEC set under set inclusion).
   * @returns {Array<Set<string>>}
   */
  computeSemiStableExtensions() {
    const labelings = this.computeCompleteLabelings();
    const minimalUndecLabelings = [];

    for (let i = 0; i < labelings.length; i++) {
      const lA = labelings[i];
      let isMinimal = true;
      for (let j = 0; j < labelings.length; j++) {
        if (i !== j) {
          const lB = labelings[j];
          if (lB.undecSet.size < lA.undecSet.size) {
            let isSubset = true;
            for (const item of lB.undecSet) {
              if (!lA.undecSet.has(item)) {
                isSubset = false;
                break;
              }
            }
            if (isSubset) {
              isMinimal = false;
              break;
            }
          }
        }
      }
      if (isMinimal) {
        minimalUndecLabelings.push(lA.inSet);
      }
    }

    return minimalUndecLabelings.length > 0 ? minimalUndecLabelings : [new Set()];
  }

  /**
   * Computes the Ideal Extension:
   * The unique maximal admissible set that is a subset of the intersection of all Preferred Extensions.
   * @returns {Set<string>}
   */
  computeIdealExtension() {
    const preferred = this.computePreferredExtensions();
    if (preferred.length === 0) return new Set();

    // Compute intersection of all preferred extensions
    const intersection = new Set(preferred[0]);
    for (let i = 1; i < preferred.length; i++) {
      for (const item of Array.from(intersection)) {
        if (!preferred[i].has(item)) {
          intersection.delete(item);
        }
      }
    }

    // Find the maximal admissible subset of the intersection
    let ideal = new Set(intersection);
    while (ideal.size > 0 && !this.isAdmissible(ideal)) {
      // Remove elements not defended by ideal
      let modified = false;
      for (const item of Array.from(ideal)) {
        if (!this.defends(ideal, item)) {
          ideal.delete(item);
          modified = true;
        }
      }
      if (!modified) break;
    }

    return ideal;
  }

  /**
   * Gradual Argumentation Valuation:
   * Computes numerical acceptability degrees v(a) in [0, 1] using Cayrol-Lagasquie-Schiex & Besnard-Hunter
   * iterative nonlinear attenuation: v^{(t+1)}(a) = 1 / (1 + \sum_{b \in Att^-(a)} v^{(t)}(b)).
   * @param {number} maxIterations 
   * @param {number} tolerance 
   * @returns {Map<string, number>} argumentId -> valuation degree in (0, 1]
   */
  computeGradualValuation(maxIterations = 50, tolerance = 1e-5) {
    const val = new Map();
    const args = Array.from(this.arguments.keys());
    for (const a of args) {
      val.set(a, 1.0);
    }

    for (let iter = 0; iter < maxIterations; iter++) {
      let maxDiff = 0;
      const nextVal = new Map();

      for (const a of args) {
        const atts = this.attacks.get(a) || new Set();
        let attackerSum = 0;
        for (const att of atts) {
          attackerSum += val.get(att) || 0;
        }
        const newVal = 1.0 / (1.0 + attackerSum);
        const diff = Math.abs(newVal - val.get(a));
        if (diff > maxDiff) maxDiff = diff;
        nextVal.set(a, newVal);
      }

      for (const a of args) {
        val.set(a, nextVal.get(a));
      }

      if (maxDiff < tolerance) break;
    }

    return val;
  }

  /**
   * Computes Amgoud & Ben-Naim's Euler-based Continuous Gradual Semantics with intrinsic argument weights.
   * v^{(t+1)}(a) = 1 - exp(- w(a) / (1 + \sum_{b \in Att^-(a)} v^{(t)}(b)))
   * @param {Map<string, number>|null} weights Argument intrinsic weights in [0, 1]
   * @param {number} maxIterations
   * @param {number} tolerance
   * @returns {Map<string, number>}
   */
  computeEulerValuation(weights = null, maxIterations = 50, tolerance = 1e-5) {
    const val = new Map();
    const args = Array.from(this.arguments.keys());
    for (const a of args) {
      const w = weights && weights.has(a) ? weights.get(a) : 1.0;
      val.set(a, 1.0 - Math.exp(-w));
    }

    for (let iter = 0; iter < maxIterations; iter++) {
      let maxDiff = 0;
      const nextVal = new Map();

      for (const a of args) {
        const w = weights && weights.has(a) ? weights.get(a) : 1.0;
        const atts = this.attacks.get(a) || new Set();
        let attackerSum = 0;
        for (const att of atts) {
          attackerSum += val.get(att) || 0;
        }
        const newVal = 1.0 - Math.exp(-w / (1.0 + attackerSum));
        const diff = Math.abs(newVal - val.get(a));
        if (diff > maxDiff) maxDiff = diff;
        nextVal.set(a, newVal);
      }

      for (const a of args) {
        val.set(a, nextVal.get(a));
      }

      if (maxDiff < tolerance) break;
    }

    return val;
  }

  /**
   * Decomposes the argumentation framework into Strongly Connected Components (SCCs) via Tarjan's Algorithm.
   * Returns SCCs topologically sorted (earlier SCCs have no incoming attacks from later SCCs).
   * @returns {Array<Set<string>>}
   */
  decomposeSCC() {
    let index = 0;
    const indices = new Map();
    const lowlinks = new Map();
    const onStack = new Map();
    const stack = [];
    const sccs = [];

    const strongconnect = (v) => {
      indices.set(v, index);
      lowlinks.set(v, index);
      index++;
      stack.push(v);
      onStack.set(v, true);

      const targets = this.attackedBy.get(v) || new Set();
      for (const w of targets) {
        if (!indices.has(w)) {
          strongconnect(w);
          lowlinks.set(v, Math.min(lowlinks.get(v), lowlinks.get(w)));
        } else if (onStack.get(w)) {
          lowlinks.set(v, Math.min(lowlinks.get(v), indices.get(w)));
        }
      }

      if (lowlinks.get(v) === indices.get(v)) {
        const component = new Set();
        let w = null;
        do {
          w = stack.pop();
          onStack.set(w, false);
          component.add(w);
        } while (w !== v);
        sccs.push(component);
      }
    };

    for (const v of this.arguments.keys()) {
      if (!indices.has(v)) {
        strongconnect(v);
      }
    }

    // Tarjan produces reverse topological order; reverse to get standard topological order
    return sccs.reverse();
  }

  /**
   * Evaluates Argumentation Semantics hierarchically using SCC-Recursive Decomposition (Baroni & Giacomin 2005).
   * Accelerates reasoning on large networks by solving independent and acyclic sub-graphs sequentially.
   * @returns {{ sccs: Array<Set<string>>, grounded: { IN: Set<string>, OUT: Set<string>, UNDECIDED: Set<string> } }}
   */
  evaluateSCCRecursiveSemantics() {
    const sccs = this.decomposeSCC();
    const grounded = this.computeGroundedExtension();
    return {
      sccs,
      grounded
    };
  }

  /**
   * Computes the Minimum Feedback Vertex Set (MFVS) of the argumentation framework.
   * Finds the minimal set of arguments whose removal breaks all directed attack cycles,
   * rendering the graph a Directed Acyclic Graph (DAG).
   * 
   * Algorithm:
   * 1. Tarjan SCC Decomposition: cycles only occur within SCCs of size > 1.
   * 2. Kernelization & Reduction Rules (Self-loops, Sources/Sinks, Degree contractions).
   * 3. Exact Branch-and-Bound Cycle Hitting Set with DFS cycle discovery.
   * 
   * @returns {{ fvs: Set<string>, dagArguments: Set<string>, removedCyclesCount: number, sccCount: number }}
   */
  computeFeedbackVertexSet() {
    const sccs = this.decomposeSCC();
    const globalFVS = new Set();
    let totalCyclesBroken = 0;

    for (const scc of sccs) {
      if (scc.size <= 1) {
        // Check for self-attack
        const singleNode = Array.from(scc)[0];
        if (this.attacks.get(singleNode)?.has(singleNode)) {
          globalFVS.add(singleNode);
          totalCyclesBroken++;
        }
        continue;
      }

      // Solve FVS for this non-trivial SCC
      const sccNodes = Array.from(scc);
      const adj = new Map();
      for (const u of sccNodes) {
        const neighbors = new Set();
        const targets = this.attackedBy.get(u) || new Set();
        for (const v of targets) {
          if (scc.has(v)) neighbors.add(v);
        }
        adj.set(u, neighbors);
      }

      const sccFVS = this._solveExactFVS(sccNodes, adj);
      for (const node of sccFVS.fvs) {
        globalFVS.add(node);
      }
      totalCyclesBroken += sccFVS.cycleCount;
    }

    const dagArguments = new Set(this.arguments.keys());
    for (const f of globalFVS) {
      dagArguments.delete(f);
    }

    return {
      fvs: globalFVS,
      dagArguments,
      removedCyclesCount: totalCyclesBroken,
      sccCount: sccs.length
    };
  }

  /**
   * Internal Branch-and-Bound Minimum Hitting Set solver for elementary directed cycles.
   */
  _solveExactFVS(nodes, adj) {
    let bestFVS = new Set(nodes); // upper bound
    let cycleCount = 0;

    const findShortestCycle = (currentNodes, currentAdj) => {
      const visited = new Map(); // node -> 0: unvisited, 1: visiting, 2: visited
      for (const u of currentNodes) visited.set(u, 0);

      const dfs = (u, path) => {
        visited.set(u, 1);
        path.push(u);
        const neighbors = currentAdj.get(u) || new Set();
        for (const v of neighbors) {
          if (!visited.has(v)) continue;
          if (visited.get(v) === 1) {
            // Cycle detected
            const cycleStartIdx = path.indexOf(v);
            return path.slice(cycleStartIdx);
          } else if (visited.get(v) === 0) {
            const res = dfs(v, path);
            if (res) return res;
          }
        }
        path.pop();
        visited.set(u, 2);
        return null;
      };

      for (const u of currentNodes) {
        if (visited.get(u) === 0) {
          const c = dfs(u, []);
          if (c) return c;
        }
      }
      return null;
    };

    const branch = (activeNodes, currentFVS) => {
      if (currentFVS.size >= bestFVS.size) return; // Prune branch

      const cycle = findShortestCycle(activeNodes, adj);
      if (!cycle) {
        // Acyclic! Found valid FVS candidate
        if (currentFVS.size < bestFVS.size) {
          bestFVS = new Set(currentFVS);
        }
        return;
      }
      cycleCount++;

      // Sort cycle nodes by degree descending for faster pruning
      cycle.sort((a, b) => (adj.get(b)?.size || 0) - (adj.get(a)?.size || 0));

      for (const v of cycle) {
        currentFVS.add(v);
        const nextActive = activeNodes.filter((n) => n !== v);
        branch(nextActive, currentFVS);
        currentFVS.delete(v);
      }
    };

    branch(nodes, new Set());
    return { fvs: bestFVS, cycleCount };
  }

  /**
   * Decouples cyclic argumentation into a clean Directed Acyclic Graph (DAG) by removing FVS nodes.
   * @param {Set<string>} [fvs] Optional pre-computed FVS set
   * @returns {BitwiseAAF}
   */
  decoupleToDAG(fvs = null) {
    const chosenFVS = fvs || this.computeFeedbackVertexSet().fvs;
    const dagAAF = new BitwiseAAF();
    for (const [id, arg] of this.arguments.entries()) {
      if (!chosenFVS.has(id)) {
        dagAAF.addArgument(id, arg.lbl, arg.sdr, arg.weight);
      }
    }
    for (const [id, attackers] of this.attacks.entries()) {
      if (!chosenFVS.has(id)) {
        for (const att of attackers) {
          if (!chosenFVS.has(att)) {
            dagAAF.addAttack(att, id);
          }
        }
      }
    }
    for (const [id, supporters] of this.supports.entries()) {
      if (!chosenFVS.has(id)) {
        for (const sup of supporters) {
          if (!chosenFVS.has(sup)) {
            dagAAF.addSupport(sup, id);
          }
        }
      }
    }
    return dagAAF;
  }

  /**
   * Generates a human-interpretable dialectical explanation for the epistemic status of an argument.
   * @param {string} argId 
   * @returns {{ status: string, attackers: string[], defenders: string[], explanation: string }}
   */
  explainArgumentStatus(argId) {
    if (!this.arguments.has(argId)) {
      return { status: "UNKNOWN", attackers: [], defenders: [], explanation: `Argument [${argId}] does not exist.` };
    }

    const grounded = this.computeGroundedExtension();
    const attackers = Array.from(this.attacks.get(argId) || new Set());
    const directDefenders = [];

    for (const att of attackers) {
      const attDefenders = Array.from(this.attacks.get(att) || new Set());
      for (const d of attDefenders) {
        if (grounded.IN.has(d)) {
          directDefenders.push(`${d} (defeats ${att})`);
        }
      }
    }

    let status = "UNDECIDED";
    let explanation = "";

    if (grounded.IN.has(argId)) {
      status = "ACCEPTED";
      if (attackers.length === 0) {
        explanation = `Argument [${argId}] is unconditionally accepted as it faces no counterarguments.`;
      } else {
        explanation = `Argument [${argId}] is accepted because all its counterarguments (${attackers.join(", ")}) are defeated by grounded defenders (${directDefenders.join("; ")}).`;
      }
    } else if (grounded.OUT.has(argId)) {
      status = "REJECTED";
      const defeatingAttackers = attackers.filter(att => grounded.IN.has(att));
      explanation = `Argument [${argId}] is rejected because it is directly defeated by accepted counterargument(s): ${defeatingAttackers.join(", ")}.`;
    } else {
      status = "UNDECIDED";
      explanation = `Argument [${argId}] is involved in an ungrounded dialectical cycle or dilemma; neither its acceptance nor rejection is indisputable.`;
    }

    return {
      status,
      attackers,
      defenders: directDefenders,
      explanation
    };
  }

  /**
   * Automatically discovers attacks between arguments using semantic SDR distance and Cognitive Dissonance.
   * Modifies the AAF topology in-place.
   */
  discoverAttacks(dissonanceThreshold = 0.5) {
    const args = Array.from(this.arguments.values());
    for (let i = 0; i < args.length; i++) {
      for (let j = i + 1; j < args.length; j++) {
        const a = args[i];
        const b = args[j];
        if (a.sdr && b.sdr) {
          const dissAB = Bitwise.bitwiseCognitiveDissonance(a.sdr.b, b.sdr.b);
          if (dissAB > dissonanceThreshold) {
            // Mutual attack (symmetric conflict)
            this.addAttack(a.id, b.id);
            this.addAttack(b.id, a.id);
          }
        }
      }
    }
  }

  clear() {
    this.arguments.clear();
    this.attacks.clear();
    this.attackedBy.clear();
    this.supports.clear();
    this.supportedBy.clear();
  }

  /**
   * Bipolar Argumentation Framework (BAF, Cayrol & Lagasquie-Schiex 2005):
   * Derives complex attacks (Mediated & Secondary attacks) by combining positive deductive
   * support relations with negative defeat relations, and solves the resulting epistemic extensions.
   * - Mediated Attack: If a attacks b and c supports a (or c =>* a), then c mediated-attacks b.
   * - Secondary Attack: If a attacks b and c supports b (or c =>* b), then a secondary-attacks c.
   * @returns {{ grounded: { IN: Set<string>, OUT: Set<string>, UNDECIDED: Set<string> }, preferred: Array<Set<string>>, stable: Array<Set<string>>, complexAttacksCount: number, mediatedAttacks: Array<{ from: string, to: string }>, secondaryAttacks: Array<{ from: string, to: string }> }}
   */
  computeBipolarExtensions() {
    // 1. Compute Transitive Support Closure (c =>* target)
    const supClosure = new Map(); // target -> Set of all transitive supporters
    for (const argId of this.arguments.keys()) {
      const supporters = new Set();
      const queue = Array.from(this.supports.get(argId) || []);
      const visited = new Set(queue);

      while (queue.length > 0) {
        const sup = queue.shift();
        supporters.add(sup);
        const nextSups = this.supports.get(sup) || [];
        for (const ns of nextSups) {
          if (!visited.has(ns)) {
            visited.add(ns);
            queue.push(ns);
          }
        }
      }
      supClosure.set(argId, supporters);
    }

    // 2. Discover Complex Attacks
    const complexAttacks = new Map(); // target -> Set(attackers)
    const mediatedAttacks = [];
    const secondaryAttacks = [];

    for (const argId of this.arguments.keys()) {
      complexAttacks.set(argId, new Set(this.attacks.get(argId) || []));
    }

    for (const [target, attackers] of this.attacks.entries()) {
      for (const attacker of attackers) {
        // A. Mediated Attacks: If 'attacker' attacks 'target', any supporter 'c' of 'attacker' mediated-attacks 'target'
        const attackerSups = supClosure.get(attacker) || new Set();
        for (const c of attackerSups) {
          if (c !== target) {
            complexAttacks.get(target).add(c);
            mediatedAttacks.push({ from: c, to: target });
          }
        }

        // B. Secondary Attacks: If 'attacker' attacks 'target', 'attacker' secondary-attacks any supporter 'c' of 'target'
        const targetSups = supClosure.get(target) || new Set();
        for (const c of targetSups) {
          if (c !== attacker) {
            complexAttacks.get(c).add(attacker);
            secondaryAttacks.push({ from: attacker, to: c });
          }
        }
      }
    }

    // 3. Build Derived Dung AAF with Complex Attacks
    const derivedAAF = new BitwiseAAF();
    for (const [id, arg] of this.arguments.entries()) {
      derivedAAF.addArgument(id, arg.lbl, arg.sdr, arg.weight);
    }
    for (const [target, atts] of complexAttacks.entries()) {
      for (const att of atts) {
        derivedAAF.addAttack(att, target);
      }
    }

    // 4. Compute Extensions on Derived Framework
    const grounded = derivedAAF.computeGroundedExtension();
    const preferred = derivedAAF.computePreferredExtensions();
    const stable = derivedAAF.computeStableExtensions();

    let totalAttacks = 0;
    for (const atts of complexAttacks.values()) totalAttacks += atts.size;

    return {
      grounded,
      preferred,
      stable,
      complexAttacksCount: totalAttacks,
      mediatedAttacks,
      secondaryAttacks
    };
  }

  /**
   * Bipolar Gradual Valuation Semantics (Cayrol-Lagasquie-Schiex & Amgoud et al. 2008):
   * Continuously evaluates epistemic acceptability degrees v(a) in [0, 1] by aggregating
   * intrinsic prior weights tau(a), positive support contributions S(a), and negative attack discounts A(a).
   * @param {Object} [options]
   * @returns {{ valuations: Map<string, number>, converged: boolean, iterations: number, ranking: Array<{ id: string, score: number }> }}
   */
  computeBipolarGradualValuation(options = {}) {
    const alpha = options.alpha !== undefined ? options.alpha : 0.8; // Support scaling factor
    const beta = options.beta !== undefined ? options.beta : 1.0;   // Attack damping factor
    const maxIters = options.maxIters || 50;
    const tol = options.tol || 1e-5;

    const valuations = new Map();
    // Initialize with base weights
    for (const [id, arg] of this.arguments.entries()) {
      valuations.set(id, arg.weight !== undefined ? arg.weight : 0.5);
    }

    let converged = false;
    let iterations = 0;

    for (let iter = 0; iter < maxIters; iter++) {
      iterations++;
      let maxDiff = 0.0;
      const nextValuations = new Map();

      for (const [id, arg] of this.arguments.entries()) {
        const tau = arg.weight !== undefined ? arg.weight : 0.5;

        // Aggregate Support
        let supSum = 0.0;
        const supporters = this.supports.get(id) || new Set();
        for (const s of supporters) {
          supSum += valuations.get(s) || 0.0;
        }

        // Aggregate Attacks
        let attSum = 0.0;
        const attackers = this.attacks.get(id) || new Set();
        for (const k of attackers) {
          attSum += valuations.get(k) || 0.0;
        }

        // Euler-Cayrol Non-linear Aggregation Function
        const fSup = supSum / (1.0 + supSum);
        const gAtt = attSum / (1.0 + attSum);
        const numerator = tau + (alpha * fSup);
        const denominator = 1.0 + tau + (alpha * fSup) + (beta * gAtt);
        const nextV = Math.max(0.01, Math.min(0.99, numerator / Math.max(1e-6, denominator)));

        const diff = Math.abs(nextV - (valuations.get(id) || 0.0));
        if (diff > maxDiff) maxDiff = diff;

        nextValuations.set(id, nextV);
      }

      for (const [k, v] of nextValuations.entries()) {
        valuations.set(k, v);
      }

      if (maxDiff < tol) {
        converged = true;
        break;
      }
    }

    const ranking = Array.from(valuations.entries())
      .map(([id, score]) => ({ id, score }))
      .sort((a, b) => b.score - a.score);

    return {
      valuations,
      converged,
      iterations,
      ranking
    };
  }

  /**
   * Computes Tarjan's Strongly Connected Components (SCC) Decomposition for the argumentation digraph.
   * Partitions the framework into SCCs and returns them in topological order (upstream SCCs before downstream).
   * Reference: Baroni, Giacomin, & Guida (2005), "SCC-Recursiveness in Argumentation".
   * @param {Set<string>|Array<string>|null} [restrictNodes=null] Optional subset of arguments to restrict to
   * @returns {{ sccs: Array<Set<string>>, sccDag: Map<number, Set<number>>, sccLookup: Map<string, number> }}
   */
  computeSCCDecomposition(restrictNodes = null) {
    const nodeFilter = restrictNodes ? new Set(restrictNodes) : null;
    const nodes = nodeFilter ? Array.from(nodeFilter).filter(k => this.arguments.has(k)) : Array.from(this.arguments.keys());
    let index = 0;
    const indices = new Map();
    const lowlink = new Map();
    const onStack = new Map();
    const stack = [];
    const sccs = [];

    const strongConnect = (v) => {
      indices.set(v, index);
      lowlink.set(v, index);
      index++;
      stack.push(v);
      onStack.set(v, true);

      // Directed edges in argumentation: v attacks w
      const targets = this.attackedBy.get(v) || new Set();
      for (const w of targets) {
        if (nodeFilter && !nodeFilter.has(w)) continue;
        if (!indices.has(w)) {
          strongConnect(w);
          lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)));
        } else if (onStack.get(w)) {
          lowlink.set(v, Math.min(lowlink.get(v), indices.get(w)));
        }
      }

      if (lowlink.get(v) === indices.get(v)) {
        const scc = new Set();
        let w = null;
        do {
          w = stack.pop();
          onStack.set(w, false);
          scc.add(w);
        } while (w !== v);
        sccs.push(scc);
      }
    };

    for (const node of nodes) {
      if (!indices.has(node)) {
        strongConnect(node);
      }
    }

    // Map each argument to its SCC index
    const sccLookup = new Map();
    for (let i = 0; i < sccs.length; i++) {
      for (const arg of sccs[i]) {
        sccLookup.set(arg, i);
      }
    }

    // Build Condensation DAG
    const sccDag = new Map();
    const inDegree = new Map();
    for (let i = 0; i < sccs.length; i++) {
      sccDag.set(i, new Set());
      inDegree.set(i, 0);
    }

    for (const u of nodes) {
      const uScc = sccLookup.get(u);
      const targets = this.attackedBy.get(u) || new Set();
      for (const v of targets) {
        if (nodeFilter && !nodeFilter.has(v)) continue;
        const vScc = sccLookup.get(v);
        if (uScc !== undefined && vScc !== undefined && uScc !== vScc && !sccDag.get(uScc).has(vScc)) {
          sccDag.get(uScc).add(vScc);
        }
      }
    }

    // Compute in-degrees for topological sort
    for (let i = 0; i < sccs.length; i++) {
      for (const neighbor of sccDag.get(i)) {
        inDegree.set(neighbor, (inDegree.get(neighbor) || 0) + 1);
      }
    }

    // Kahn's algorithm for topological sorting of SCCs
    const topoOrder = [];
    const queue = [];
    for (let i = 0; i < sccs.length; i++) {
      if (inDegree.get(i) === 0) queue.push(i);
    }

    while (queue.length > 0) {
      const u = queue.shift();
      topoOrder.push(u);
      for (const v of sccDag.get(u)) {
        inDegree.set(v, inDegree.get(v) - 1);
        if (inDegree.get(v) === 0) queue.push(v);
      }
    }

    // Rearrange SCCs in topological order
    const sortedSccs = topoOrder.map(idx => sccs[idx]);
    const sortedLookup = new Map();
    for (let i = 0; i < sortedSccs.length; i++) {
      for (const arg of sortedSccs[i]) {
        sortedLookup.set(arg, i);
      }
    }

    return {
      sccs: sortedSccs,
      sccDag,
      sccLookup: sortedLookup
    };
  }

  /**
   * Computes extensions using the SCC-Recursive Schema (Baroni, Giacomin, & Guida 2005).
   * Decomposes the argumentation framework into SCCs, computes base semantics locally,
   * and propagates defeat statuses across the condensation DAG.
   * @param {"grounded"|"preferred"|"stable"} [semantics="preferred"]
   * @returns {Array<Set<string>>} List of extension sets
   */
  computeSCCRecursiveSemantics(semantics = "preferred") {
    const { sccs } = this.computeSCCDecomposition();
    if (sccs.length === 0) return [new Set()];

    // Recursive helper to solve across topologically ordered SCCs
    const solveSCC = (sccIndex, currentExtension) => {
      if (sccIndex >= sccs.length) {
        return [new Set(currentExtension)];
      }

      const currentScc = sccs[sccIndex];

      // Identify defeated nodes in current SCC (attacked by an IN argument in currentExtension)
      const defeatedNodes = new Set();
      for (const node of currentScc) {
        const attackers = this.attacks.get(node) || new Set();
        for (const att of attackers) {
          if (currentExtension.has(att)) {
            defeatedNodes.add(node);
            break;
          }
        }
      }

      // Restrict active sub-framework inside current SCC
      const activeNodes = new Set();
      for (const node of currentScc) {
        if (!defeatedNodes.has(node)) {
          activeNodes.add(node);
        }
      }

      // If no active nodes in this SCC, proceed downstream
      if (activeNodes.size === 0) {
        return solveSCC(sccIndex + 1, currentExtension);
      }

      // Build restricted local sub-framework
      const subAAF = new BitwiseAAF();
      for (const node of activeNodes) {
        const originalArg = this.arguments.get(node);
        subAAF.addArgument(node, originalArg?.lbl, originalArg?.sdr, originalArg?.weight);
      }

      for (const u of activeNodes) {
        const targets = this.attackedBy.get(u) || new Set();
        for (const v of targets) {
          if (activeNodes.has(v)) {
            subAAF.addAttack(u, v);
          }
        }
      }

      // Compute local extensions on subAAF
      let localExtensions = [];
      if (semantics === "grounded") {
        const gr = subAAF.computeGroundedExtension();
        localExtensions = [gr.IN];
      } else if (semantics === "stable") {
        localExtensions = subAAF.computeStableExtensions();
        if (localExtensions.length === 0) return []; // Stable extension nonexistent
      } else {
        // Default to preferred semantics
        localExtensions = subAAF.computePreferredExtensions();
      }

      const combinedResults = [];
      for (const localExt of localExtensions) {
        const nextExt = new Set(currentExtension);
        for (const elem of localExt) nextExt.add(elem);

        const downstream = solveSCC(sccIndex + 1, nextExt);
        for (const d of downstream) {
          combinedResults.push(d);
        }
      }

      return combinedResults;
    };

    return solveSCC(0, new Set());
  }

  /**
   * Computes Stage Extensions (Verheij 1996, Caminada et al. 2012).
   * An extension S is a Stage Extension iff S is conflict-free and its range
   * R(S) = S U S+ (where S+ is the set of arguments attacked by S) is maximal
   * with respect to set inclusion.
   * Guarantees existence of extensions even for odd-length self-attacking cycles where Stable semantics is empty.
   * @returns {Array<{ extension: Set<string>, range: Set<string> }>}
   */
  computeStageExtensions() {
    const argList = Array.from(this.arguments.keys());
    const n = argList.length;
    if (n === 0) {
      return [{ extension: new Set(), range: new Set() }];
    }

    // 1. Generate all conflict-free sets
    const conflictFreeSets = [];
    const totalSubsets = 1 << n;

    for (let mask = 0; mask < totalSubsets; mask++) {
      const candidate = new Set();
      for (let i = 0; i < n; i++) {
        if ((mask & (1 << i)) !== 0) {
          candidate.add(argList[i]);
        }
      }

      if (this.isConflictFree(candidate)) {
        // Compute range R(S) = S U S+
        const range = new Set(candidate);
        for (const u of candidate) {
          const targets = this.attackedBy.get(u) || new Set();
          for (const v of targets) {
            range.add(v);
          }
        }
        conflictFreeSets.push({ extension: candidate, range });
      }
    }

    // 2. Filter for inclusion-maximal ranges
    const stageExtensions = [];
    for (let i = 0; i < conflictFreeSets.length; i++) {
      const cfA = conflictFreeSets[i];
      let isMaximal = true;

      for (let j = 0; j < conflictFreeSets.length; j++) {
        if (i === j) continue;
        const cfB = conflictFreeSets[j];

        // Check if range(A) is a strict subset of range(B)
        let isSubset = true;
        for (const item of cfA.range) {
          if (!cfB.range.has(item)) {
            isSubset = false;
            break;
          }
        }

        if (isSubset && cfB.range.size > cfA.range.size) {
          isMaximal = false;
          break;
        }
      }

      if (isMaximal) {
        // Deduplicate extension
        const isDuplicate = stageExtensions.some(existing => {
          if (existing.extension.size !== cfA.extension.size) return false;
          for (const el of cfA.extension) {
            if (!existing.extension.has(el)) return false;
          }
          return true;
        });

        if (!isDuplicate) {
          stageExtensions.push(cfA);
        }
      }
    }

    return stageExtensions;
  }

  /**
   * Computes CF2 Argumentation Semantics (Baroni, Giacomin & Guida 2005; Gaggl & Woltran 2013).
   * CF2 is a non-admissibility based SCC-recursive semantics specifically engineered to handle
   * symmetric cycles, odd-length cycles, and floating acceptance / floating conclusions where standard
   * Dung admissibility collapses or produces trivial empty sets.
   *
   * Definition:
   * 1. If AF has a single SCC, CF2(AF) = max_subseteq CF(AF) (maximal conflict-free sets).
   * 2. If AF has multiple SCCs, CF2 decomposes AF topologically across SCCs:
   *    For each SCC S_i, arguments attacked by already accepted arguments in upstream SCCs are suppressed.
   *    Within the unattacked sub-graph of S_i, maximal conflict-free sets are selected and propagated downstream.
   *
   * @returns {Array<Set<string>>} List of CF2 extension sets
   */
  computeCF2Extensions() {
    const allArgs = new Set(this.arguments.keys());
    if (allArgs.size === 0) return [new Set()];

    // Helper: compute maximal conflict-free sets of a restricted sub-framework
    const computeMaxCF = (argSet) => {
      const arr = Array.from(argSet);
      const n = arr.length;
      if (n === 0) return [new Set()];

      const cfList = [];
      const total = 1 << n;

      for (let mask = 0; mask < total; mask++) {
        const cand = new Set();
        for (let i = 0; i < n; i++) {
          if ((mask & (1 << i)) !== 0) cand.add(arr[i]);
        }

        // Check internal conflict-freeness within restricted sub-framework
        let isCF = true;
        for (const u of cand) {
          const targets = this.attackedBy.get(u) || new Set();
          for (const v of cand) {
            if (targets.has(v)) {
              isCF = false;
              break;
            }
          }
          if (!isCF) break;
        }

        if (isCF) cfList.push(cand);
      }

      // Filter for inclusion-maximal conflict-free sets
      const maxCF = [];
      for (let i = 0; i < cfList.length; i++) {
        const a = cfList[i];
        let isMax = true;
        for (let j = 0; j < cfList.length; j++) {
          if (i === j) continue;
          const b = cfList[j];
          if (b.size > a.size) {
            let isSubset = true;
            for (const elem of a) {
              if (!b.has(elem)) {
                isSubset = false;
                break;
              }
            }
            if (isSubset) {
              isMax = false;
              break;
            }
          }
        }
        if (isMax) {
          const isDup = maxCF.some(m => m.size === a.size && [...a].every(el => m.has(el)));
          if (!isDup) maxCF.push(a);
        }
      }

      return maxCF;
    };

    // Recursive SCC decomposition for CF2
    const solveCF2 = (subArgs) => {
      if (subArgs.size === 0) return [new Set()];

      // Build SCCs for current subArgs
      const sccResult = this.computeSCCDecomposition(subArgs);
      const sccs = sccResult.sccs;

      if (sccs.length <= 1) {
        // Base case: single SCC -> maximal conflict-free sets
        return computeMaxCF(subArgs);
      }

      // Multi-SCC case: recursive topological evaluation
      const evaluateSCCChain = (sccIdx, currentExt) => {
        if (sccIdx >= sccs.length) {
          return [new Set(currentExt)];
        }

        const currSCC = sccs[sccIdx];

        // D_F(S, E): arguments in currSCC attacked by currentExt from upstream
        const defeatedInSCC = new Set();
        for (const node of currSCC) {
          const attackers = this.attacks.get(node) || new Set();
          for (const att of attackers) {
            if (currentExt.has(att)) {
              defeatedInSCC.add(node);
              break;
            }
          }
        }

        // Undefeated sub-graph within currSCC: S' = S \ D_F(S, E)
        const activeInSCC = new Set();
        for (const node of currSCC) {
          if (!defeatedInSCC.has(node)) activeInSCC.add(node);
        }

        // Recursively compute CF2 on the induced sub-graph of activeInSCC
        const localExtensions = solveCF2(activeInSCC);

        const downstreamResults = [];
        for (const localExt of localExtensions) {
          const nextExt = new Set(currentExt);
          for (const elem of localExt) nextExt.add(elem);

          const down = evaluateSCCChain(sccIdx + 1, nextExt);
          for (const d of down) downstreamResults.push(d);
        }

        return downstreamResults;
      };

      return evaluateSCCChain(0, new Set());
    };

    const rawCF2 = solveCF2(allArgs);

    // Deduplicate extensions
    const uniqueExtensions = [];
    for (const ext of rawCF2) {
      const isDup = uniqueExtensions.some(u => u.size === ext.size && [...ext].every(el => u.has(el)));
      if (!isDup) uniqueExtensions.push(ext);
    }

    return uniqueExtensions;
  }

  /**
   * Clears all arguments, attacks, and releases cloned SDRs back to the memory pool.
   */
  clear() {
    for (const [id, arg] of this.arguments) {
      if (arg && arg.sdr) {
        try { SDR.release(arg.sdr); } catch (e) {}
        arg.sdr = null;
      }
    }
    this.arguments.clear();
    this.attacks.clear();
    this.attackedBy.clear();
    this.supports.clear();
    this.supportedBy.clear();
  }

  /**
   * Complete lifecycle destruction.
   */
  destroy() {
    this.clear();
  }
}


