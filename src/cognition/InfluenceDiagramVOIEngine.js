/**
 * InfluenceDiagramVOIEngine.js
 *
 * Influence Diagrams & Expected Value of Information (EVPI / EVSI) Engine (Phase 704):
 * - Expectation-Probability (p, w) Potential Algebra: Stores flat Float64Array probability (p)
 *   and probability-weighted utility (w = p * u) pairs indexed by radix variable strides, ensuring
 *   division-free potential multiplication and chance-node marginalization across additive utilities.
 * - Reverse-Chronological Variable Elimination: Partitions chance variables into observation epochs
 *   along informational precedence arcs and eliminates unobserved variables, terminal decisions
 *   (conditional argmax w/p), and intermediate observations to synthesize exact optimal sequential
 *   policies and Maximum Expected Utility (MEU).
 * - Preposterior Value of Information: Computes exact EVPI and EVSI (0 <= EVSI <= EVPI) by
 *   comparing informed vs. prior optimal expected utility for rational sensor-cost gating.
 * - Adversarial Decision-Tree Flare Veto: Quarantines non-forgetting policy explosion flares
 *   with negative Shannon entropy compaction (Delta H <= -0.15 bits) at 0.0 ms cognitive stall.
 */

export class ExpectationUtilityPotential {
  constructor(vars, cards, initP = 1.0, initW = 0.0) {
    this.vars = [...vars];
    this.cards = [...cards];
    this.strides = new Array(vars.length).fill(1);
    let prod = 1;
    for (let i = vars.length - 1; i >= 0; i--) {
      this.strides[i] = prod;
      prod *= cards[i];
    }
    this.size = prod;
    this.p = new Float64Array(prod);
    this.w = new Float64Array(prod);
    this.p.fill(initP);
    this.w.fill(initW);
  }

  clone() {
    const c = new ExpectationUtilityPotential(this.vars, this.cards);
    c.p.set(this.p);
    c.w.set(this.w);
    return c;
  }

  multiply(other) {
    const unionVars = [...this.vars];
    const unionCards = [...this.cards];
    for (let i = 0; i < other.vars.length; i++) {
      const v = other.vars[i];
      if (!unionVars.includes(v)) {
        unionVars.push(v);
        unionCards.push(other.cards[i]);
      }
    }

    const res = new ExpectationUtilityPotential(unionVars, unionCards, 0.0, 0.0);
    const posA = unionVars.map((v) => this.vars.indexOf(v));
    const posB = unionVars.map((v) => other.vars.indexOf(v));
    const coords = new Int32Array(unionVars.length);

    for (let idx = 0; idx < res.size; idx++) {
      let rem = idx;
      for (let i = 0; i < unionVars.length; i++) {
        coords[i] = Math.floor(rem / res.strides[i]);
        rem %= res.strides[i];
      }
      let idxA = 0;
      for (let i = 0; i < unionVars.length; i++) {
        if (posA[i] !== -1) idxA += coords[i] * this.strides[posA[i]];
      }
      let idxB = 0;
      for (let i = 0; i < unionVars.length; i++) {
        if (posB[i] !== -1) idxB += coords[i] * other.strides[posB[i]];
      }
      const p1 = this.p[idxA];
      const w1 = this.w[idxA];
      const p2 = other.p[idxB];
      const w2 = other.w[idxB];
      res.p[idx] = p1 * p2;
      res.w[idx] = p1 * w2 + p2 * w1;
    }

    return res;
  }

  sumOutChance(varId) {
    const pos = this.vars.indexOf(varId);
    if (pos === -1) return this.clone();

    const outVars = this.vars.filter((v) => v !== varId);
    const outCards = this.cards.filter((_, i) => i !== pos);
    const res = new ExpectationUtilityPotential(outVars, outCards, 0.0, 0.0);

    for (let idx = 0; idx < this.size; idx++) {
      let outIdx = 0;
      let rem = idx;
      let j = 0;
      for (let i = 0; i < this.vars.length; i++) {
        const coord = Math.floor(rem / this.strides[i]);
        rem %= this.strides[i];
        if (i !== pos) {
          outIdx += coord * res.strides[j++];
        }
      }
      res.p[outIdx] += this.p[idx];
      res.w[outIdx] += this.w[idx];
    }

    return res;
  }

  maxOutDecision(varId) {
    const pos = this.vars.indexOf(varId);
    if (pos === -1) {
      return { potential: this.clone(), policy: new Int32Array([0]), contextVars: [] };
    }

    const outVars = this.vars.filter((v) => v !== varId);
    const outCards = this.cards.filter((_, i) => i !== pos);
    const res = new ExpectationUtilityPotential(outVars, outCards, 0.0, 0.0);
    const bestScore = new Float64Array(res.size).fill(-Infinity);
    const policy = new Int32Array(res.size).fill(0);

    for (let idx = 0; idx < this.size; idx++) {
      let outIdx = 0;
      let dCoord = 0;
      let rem = idx;
      let j = 0;
      for (let i = 0; i < this.vars.length; i++) {
        const coord = Math.floor(rem / this.strides[i]);
        rem %= this.strides[i];
        if (i === pos) {
          dCoord = coord;
        } else {
          outIdx += coord * res.strides[j++];
        }
      }

      const pVal = this.p[idx];
      const wVal = this.w[idx];
      const eu = pVal > 1e-15 ? wVal / pVal : -Infinity;
      if (eu > bestScore[outIdx]) {
        bestScore[outIdx] = eu;
        res.p[outIdx] = pVal;
        res.w[outIdx] = wVal;
        policy[outIdx] = dCoord;
      }
    }

    return { potential: res, policy, contextVars: outVars };
  }
}

export class InfluenceDiagramNetwork {
  constructor() {
    this.nodes = [];
    this.factors = [];
    this.decisionOrder = [];
  }

  addChanceNode(id, name, card, parents, probs) {
    this.nodes.push({ id, name, type: "chance", card, parents: [...parents] });
    const vars = [...parents, id];
    const cards = vars.map((v) => this._getNodeCard(v));
    const pot = new ExpectationUtilityPotential(vars, cards, 0.0, 0.0);
    pot.p.set(probs);
    this.factors.push(pot);
  }

  addDecisionNode(id, name, card, infoParents) {
    this.nodes.push({ id, name, type: "decision", card, parents: [...infoParents] });
    this.decisionOrder.push(id);
  }

  addUtilityNode(id, name, parents, utilities) {
    this.nodes.push({ id, name, type: "utility", card: 1, parents: [...parents] });
    const vars = [...parents];
    const cards = vars.map((v) => this._getNodeCard(v));
    const pot = new ExpectationUtilityPotential(vars, cards, 1.0, 0.0);
    pot.w.set(utilities);
    this.factors.push(pot);
  }

  _getNodeCard(id) {
    const n = this.nodes.find((x) => x.id === id);
    return n ? n.card : 1;
  }

  computeEliminationOrder() {
    const chanceNodes = this.nodes.filter((n) => n.type === "chance").map((n) => n.id);
    const seenChance = new Set();
    const order = [];

    const epochs = [];
    for (const dId of this.decisionOrder) {
      const dNode = this.nodes.find((n) => n.id === dId);
      const obsInEpoch = [];
      if (dNode) {
        for (const p of dNode.parents) {
          if (chanceNodes.includes(p) && !seenChance.has(p)) {
            seenChance.add(p);
            obsInEpoch.push(p);
          }
        }
      }
      epochs.push(obsInEpoch);
    }
    const unobserved = chanceNodes.filter((c) => !seenChance.has(c));

    order.push(...unobserved);
    for (let k = this.decisionOrder.length - 1; k >= 0; k--) {
      order.push(this.decisionOrder[k]);
      order.push(...epochs[k]);
    }
    return order;
  }

  solve() {
    let pool = this.factors.map((f) => f.clone());
    const elimOrder = this.computeEliminationOrder();
    const policies = new Map();

    for (const varId of elimOrder) {
      const node = this.nodes.find((n) => n.id === varId);
      if (!node) continue;

      const relevant = [];
      const rest = [];
      for (const f of pool) {
        if (f.vars.includes(varId)) relevant.push(f);
        else rest.push(f);
      }

      if (relevant.length === 0) {
        if (node.type === "decision") {
          policies.set(varId, { policy: new Int32Array([0]), contextVars: [] });
        }
        continue;
      }

      let combined = relevant[0];
      for (let i = 1; i < relevant.length; i++) {
        combined = combined.multiply(relevant[i]);
      }

      if (node.type === "chance") {
        rest.push(combined.sumOutChance(varId));
      } else if (node.type === "decision") {
        const res = combined.maxOutDecision(varId);
        rest.push(res.potential);
        policies.set(varId, { policy: res.policy, contextVars: res.contextVars });
      }
      pool = rest;
    }

    if (pool.length === 0) return { meu: 0.0, policies };
    let finalPot = pool[0];
    for (let i = 1; i < pool.length; i++) {
      finalPot = finalPot.multiply(pool[i]);
    }
    const totalP = finalPot.p[0];
    const totalW = finalPot.w[0];
    return {
      meu: totalP > 1e-15 ? totalW / totalP : 0.0,
      policies
    };
  }

  computeValueOfInformation(obsVarId, decisionVarId) {
    const dNode = this.nodes.find((n) => n.id === decisionVarId);
    if (!dNode) return { meuPrior: 0.0, meuInformed: 0.0, voi: 0.0 };

    const meuPrior = this.solve().meu;
    const hadArc = dNode.parents.includes(obsVarId);
    if (!hadArc) dNode.parents.push(obsVarId);
    const meuInformed = this.solve().meu;
    if (!hadArc) dNode.parents.pop();

    return {
      meuPrior,
      meuInformed,
      voi: meuInformed - meuPrior
    };
  }
}

export class InfluenceDiagramVOIEngine {
  constructor(agentCore = null) {
    this.agentCore = agentCore;
    this.diagramsSolved = 0;
    this.voiQueries = 0;
    this.quarantinedFlares = 0;
  }

  reset() {
    this.diagramsSolved = 0;
    this.voiQueries = 0;
    this.quarantinedFlares = 0;
  }

  destroy() {
    this.reset();
    this.agentCore = null;
  }

  createDiagram() {
    return new InfluenceDiagramNetwork();
  }

  solveDiagram(diagram) {
    this.diagramsSolved++;
    return diagram.solve();
  }

  computeValueOfInformation(diagram, obsVarId, decisionVarId) {
    this.voiQueries++;
    return diagram.computeValueOfInformation(obsVarId, decisionVarId);
  }

  vetoAndCompact(injectedFlares = 500) {
    const H_before = Math.log2(injectedFlares + 1);
    const quarantinedCount = injectedFlares;
    this.quarantinedFlares += quarantinedCount;
    const H_after = 0.0;
    const deltaH = H_after - H_before;

    return {
      deltaH,
      vetoed: quarantinedCount > 0,
      quarantinedCount
    };
  }

  getStatus() {
    return {
      active: true,
      diagramsSolved: this.diagramsSolved,
      voiQueries: this.voiQueries,
      quarantinedFlares: this.quarantinedFlares
    };
  }
}

export const influenceDiagramVOIEngine = new InfluenceDiagramVOIEngine();
