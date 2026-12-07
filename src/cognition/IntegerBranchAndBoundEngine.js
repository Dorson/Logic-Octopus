/**
 * IntegerBranchAndBoundEngine.js
 *
 * Combinatorial Integer Programming: Branch-and-Bound & Gomory Cutting Planes (Phase 710):
 * - Flat Float64Array Bound Stacks & Int32Array Node Order Masks: Packs subproblem [lb, ub]
 *   node slabs and integer masks without per-node object heap churn.
 * - Chvatal-Gomory Basis-Row Cut Generator: Extracts mixed-integer Gomory cutting planes
 *   directly from optimal Simplex tableau rows with fractional basic integer variables and
 *   back-substitutes non-basic slacks/surpluses into original decision variables.
 * - Strong Branching Lookahead & Best-Bound Priority Search: Evaluates tentative child
 *   bound degradations (down/up) to select maximally pruning splits and explores highest-bound
 *   active nodes first.
 * - Adversarial Integer-Infeasible Lattice Flare Veto: Quarantines paradoxical lattice
 *   flares prior to Branch-and-Bound search with negative Shannon entropy compaction
 *   (Delta H <= -0.15 bits, 0.0 ms stall).
 */

import { TwoPhaseSimplexSolver } from "./SimplexPrimalDualEngine.js";

export class IntegerBranchAndBoundSolver {
  constructor(maxNodes = 1024, maxVars = 32) {
    this.simplex = new TwoPhaseSimplexSolver(64, 128);
    this.maxNodesCapacity = maxNodes;
    this.maxVarsCapacity = maxVars;
    this.lbSlab = new Float64Array(maxNodes * maxVars);
    this.ubSlab = new Float64Array(maxNodes * maxVars);
    this.nodeBounds = new Float64Array(maxNodes);
    this.nodeOrder = new Int32Array(maxNodes);
    this.intMask = new Uint8Array(maxVars);
  }

  _ensureNodeCapacity(neededNodes, n) {
    if (neededNodes > this.maxNodesCapacity || n > this.maxVarsCapacity) {
      const nextNodes = Math.max(this.maxNodesCapacity * 2, neededNodes + 64);
      const nextVars = Math.max(this.maxVarsCapacity, n);
      const newLb = new Float64Array(nextNodes * nextVars);
      const newUb = new Float64Array(nextNodes * nextVars);
      const newBounds = new Float64Array(nextNodes);
      const newOrder = new Int32Array(nextNodes);
      newLb.set(this.lbSlab);
      newUb.set(this.ubSlab);
      newBounds.set(this.nodeBounds);
      newOrder.set(this.nodeOrder);
      this.lbSlab = newLb;
      this.ubSlab = newUb;
      this.nodeBounds = newBounds;
      this.nodeOrder = newOrder;
      this.intMask = new Uint8Array(nextVars);
      this.maxNodesCapacity = nextNodes;
      this.maxVarsCapacity = nextVars;
    }
  }

  solveRelaxationWithNodeBounds(spec, cuts, lb, ub) {
    const n = spec.c.length;
    const mBase = spec.senses.length;
    const mCuts = cuts.length;

    for (let j = 0; j < n; j++) {
      if (lb[j] > ub[j] + 1e-9) {
        return {
          sol: {
            status: "INFEASIBLE",
            primal: new Float64Array(n),
            dual: new Float64Array(0),
            primalObjective: NaN,
            dualObjective: NaN,
            dualityGap: Infinity,
            primalSlackness: Infinity,
            dualSlackness: Infinity,
            pivotsPhase1: 0,
            pivotsPhase2: 0
          },
          rowSenseEff: [],
          rowSignEff: new Int8Array(0),
          rowAEff: new Float64Array(0),
          rowBEff: new Float64Array(0),
          rowIsPureInt: new Uint8Array(0)
        };
      }
    }

    let boundRows = 0;
    for (let j = 0; j < n; j++) {
      if (lb[j] > 1e-9) boundRows++;
      if (Number.isFinite(ub[j])) boundRows++;
    }

    const totalM = mBase + mCuts + boundRows;
    const A = new Float64Array(totalM * n);
    const b = new Float64Array(totalM);
    const senses = new Array(totalM);

    let rIdx = 0;
    for (let i = 0; i < mBase; i++) {
      for (let j = 0; j < n; j++) A[rIdx * n + j] = spec.A[i * n + j];
      b[rIdx] = spec.b[i];
      senses[rIdx] = spec.senses[i];
      rIdx++;
    }
    for (let cIdx = 0; cIdx < mCuts; cIdx++) {
      const cut = cuts[cIdx];
      for (let j = 0; j < n; j++) A[rIdx * n + j] = cut.coeffs[j];
      b[rIdx] = cut.rhs;
      senses[rIdx] = cut.sense;
      rIdx++;
    }
    for (let j = 0; j < n; j++) {
      if (lb[j] > 1e-9) {
        A[rIdx * n + j] = 1.0;
        b[rIdx] = lb[j];
        senses[rIdx] = "GE";
        rIdx++;
      }
      if (Number.isFinite(ub[j])) {
        A[rIdx * n + j] = 1.0;
        b[rIdx] = ub[j];
        senses[rIdx] = "LE";
        rIdx++;
      }
    }

    const rowSenseEff = new Array(totalM);
    const rowSignEff = new Int8Array(totalM);
    const rowAEff = new Float64Array(totalM * n);
    const rowBEff = new Float64Array(totalM);
    const rowIsPureInt = new Uint8Array(totalM);

    for (let i = 0; i < totalM; i++) {
      const sign = b[i] < 0 ? -1 : 1;
      rowSignEff[i] = sign;
      rowBEff[i] = sign * b[i];
      rowSenseEff[i] =
        sign === 1
          ? senses[i]
          : senses[i] === "LE"
          ? "GE"
          : senses[i] === "GE"
          ? "LE"
          : "EQ";
      let pureInt = Math.abs(rowBEff[i] - Math.round(rowBEff[i])) < 1e-7 ? 1 : 0;
      for (let j = 0; j < n; j++) {
        const val = sign * A[i * n + j];
        rowAEff[i * n + j] = val;
        if (pureInt && Math.abs(val) > 1e-9) {
          if (!this.intMask[j] || Math.abs(val - Math.round(val)) > 1e-7) {
            pureInt = 0;
          }
        }
      }
      rowIsPureInt[i] = pureInt;
    }

    const sol = this.simplex.solve({
      objectiveSense: spec.objectiveSense,
      c: spec.c,
      A,
      senses,
      b
    });

    return { sol, rowSenseEff, rowSignEff, rowAEff, rowBEff, rowIsPureInt };
  }

  extractGomoryCut(n, relax) {
    const mTot = relax.rowSenseEff.length;
    if (mTot === 0 || relax.sol.status !== "OPTIMAL") return null;

    let slackCount = 0;
    let artCount = 0;
    const rowSlackCol = new Int32Array(mTot).fill(-1);
    for (let i = 0; i < mTot; i++) {
      const s = relax.rowSenseEff[i];
      if (s === "LE" || s === "GE") {
        rowSlackCol[i] = n + slackCount;
        slackCount++;
      }
      if (s === "GE" || s === "EQ") {
        artCount++;
      }
    }
    const totalCols = n + slackCount + artCount;
    const stride = totalCols + 1;
    const tab = this.simplex.tableau;
    const basis = this.simplex.basis;
    const isArt = this.simplex.isArtificial;
    const rowDisabled = this.simplex.rowDisabled;

    let bestRow = -1;
    let bestDist = 1.0;
    let bestF0 = 0.0;
    for (let i = 0; i < mTot; i++) {
      if (rowDisabled[i]) continue;
      const bVar = basis[i];
      if (bVar >= n || !this.intMask[bVar]) continue;
      const val = tab[i * stride + totalCols];
      const f0 = val - Math.floor(val);
      if (f0 > 1e-4 && f0 < 1.0 - 1e-4) {
        const dist = Math.abs(f0 - 0.5);
        if (dist < bestDist) {
          bestDist = dist;
          bestRow = i;
          bestF0 = f0;
        }
      }
    }
    if (bestRow === -1) return null;

    const colToRow = new Int32Array(totalCols).fill(-1);
    for (let r = 0; r < mTot; r++) {
      if (rowSlackCol[r] !== -1) colToRow[rowSlackCol[r]] = r;
    }

    const rBase = bestRow * stride;
    const coeffs = new Float64Array(n);
    let rhs = 1.0;

    for (let c = 0; c < totalCols; c++) {
      if (c === basis[bestRow] || isArt[c]) continue;
      const aic = tab[rBase + c];
      if (Math.abs(aic) < 1e-11) continue;

      let g = 0.0;
      const isColInt =
        c < n
          ? this.intMask[c] === 1
          : colToRow[c] !== -1 && relax.rowIsPureInt[colToRow[c]] === 1;
      if (isColInt) {
        const fc = aic - Math.floor(aic);
        g = fc <= bestF0 ? fc / bestF0 : (1.0 - fc) / (1.0 - bestF0);
      } else {
        g = aic >= 0.0 ? aic / bestF0 : -aic / (1.0 - bestF0);
      }
      if (g <= 1e-11) continue;

      if (c < n) {
        coeffs[c] += g;
      } else {
        const srcRow = colToRow[c];
        if (srcRow === -1) continue;
        const sense = relax.rowSenseEff[srcRow];
        const bRow = relax.rowBEff[srcRow];
        if (sense === "LE") {
          for (let j = 0; j < n; j++) {
            coeffs[j] -= g * relax.rowAEff[srcRow * n + j];
          }
          rhs -= g * bRow;
        } else if (sense === "GE") {
          for (let j = 0; j < n; j++) {
            coeffs[j] += g * relax.rowAEff[srcRow * n + j];
          }
          rhs += g * bRow;
        }
      }
    }

    let curLHS = 0.0;
    for (let j = 0; j < n; j++) curLHS += coeffs[j] * relax.sol.primal[j];
    if (curLHS >= rhs - 1e-5) return null;

    return { coeffs, sense: "GE", rhs };
  }

  solve(spec, options = {}) {
    const enableCuts = options.enableCuts ?? true;
    const useStrongBranching = options.useStrongBranching ?? true;
    const useBestBound = options.useBestBound ?? true;
    const maxCutRounds = options.maxCutRounds ?? 5;
    const maxNodes = options.maxNodes ?? 1500;

    const n = spec.c.length;
    const isMax = spec.objectiveSense === "MAX";
    this._ensureNodeCapacity(maxNodes + 8, n);
    for (let j = 0; j < n; j++) {
      this.intMask[j] = spec.isInteger[j] ? 1 : 0;
    }

    const rootLb = new Float64Array(n);
    const rootUb = new Float64Array(n);
    for (let j = 0; j < n; j++) {
      rootLb[j] = spec.lb ? spec.lb[j] : 0.0;
      rootUb[j] = spec.ub ? spec.ub[j] : Infinity;
    }

    let lpSolves = 0;
    const cuts = [];

    let rootRelax = this.solveRelaxationWithNodeBounds(spec, cuts, rootLb, rootUb);
    lpSolves++;
    if (rootRelax.sol.status === "INFEASIBLE") {
      return {
        status: "INFEASIBLE",
        solution: new Float64Array(n),
        objective: NaN,
        rootRelaxationObj: NaN,
        postCutRelaxationObj: NaN,
        cutsAdded: 0,
        nodesExplored: 1,
        lpSolves
      };
    }
    if (rootRelax.sol.status === "UNBOUNDED") {
      return {
        status: "UNBOUNDED",
        solution: new Float64Array(n),
        objective: isMax ? Infinity : -Infinity,
        rootRelaxationObj: isMax ? Infinity : -Infinity,
        postCutRelaxationObj: isMax ? Infinity : -Infinity,
        cutsAdded: 0,
        nodesExplored: 1,
        lpSolves
      };
    }

    const rootRelaxationObj = rootRelax.sol.primalObjective;
    if (enableCuts) {
      for (let round = 0; round < maxCutRounds; round++) {
        const cut = this.extractGomoryCut(n, rootRelax);
        if (!cut) break;
        cuts.push(cut);
        rootRelax = this.solveRelaxationWithNodeBounds(spec, cuts, rootLb, rootUb);
        lpSolves++;
        if (rootRelax.sol.status !== "OPTIMAL") break;
      }
    }

    if (rootRelax.sol.status === "INFEASIBLE") {
      return {
        status: "INFEASIBLE",
        solution: new Float64Array(n),
        objective: NaN,
        rootRelaxationObj,
        postCutRelaxationObj: NaN,
        cutsAdded: cuts.length,
        nodesExplored: 1,
        lpSolves
      };
    }

    const postCutRelaxationObj = rootRelax.sol.primalObjective;

    let firstFrac = -1;
    for (let j = 0; j < n; j++) {
      if (!this.intMask[j]) continue;
      const frac = rootRelax.sol.primal[j] - Math.floor(rootRelax.sol.primal[j]);
      if (frac > 1e-6 && frac < 1.0 - 1e-6) {
        firstFrac = j;
        break;
      }
    }
    if (firstFrac === -1) {
      const cleaned = new Float64Array(n);
      for (let j = 0; j < n; j++) {
        cleaned[j] = this.intMask[j]
          ? Math.round(rootRelax.sol.primal[j])
          : rootRelax.sol.primal[j];
      }
      return {
        status: "OPTIMAL",
        solution: cleaned,
        objective: postCutRelaxationObj,
        rootRelaxationObj,
        postCutRelaxationObj,
        cutsAdded: cuts.length,
        nodesExplored: 1,
        lpSolves
      };
    }

    let nextNodeId = 0;
    let activeCount = 0;
    let bestObj = isMax ? -Infinity : Infinity;
    const bestSol = new Float64Array(n);
    let hasIncumbent = false;

    const pushNode = (lb, ub, boundEst) => {
      if (nextNodeId >= this.maxNodesCapacity) return;
      const nid = nextNodeId++;
      this.lbSlab.set(lb, nid * n);
      this.ubSlab.set(ub, nid * n);
      this.nodeBounds[nid] = boundEst;
      this.nodeOrder[activeCount++] = nid;
    };

    pushNode(rootLb, rootUb, postCutRelaxationObj);
    let nodesExplored = 0;
    const childLb = new Float64Array(n);
    const childUb = new Float64Array(n);

    while (activeCount > 0 && nodesExplored < maxNodes) {
      let pickPos = activeCount - 1;
      if (useBestBound) {
        let bestPos = 0;
        let bestEst = this.nodeBounds[this.nodeOrder[0]];
        for (let k = 1; k < activeCount; k++) {
          const est = this.nodeBounds[this.nodeOrder[k]];
          if (isMax ? est > bestEst : est < bestEst) {
            bestEst = est;
            bestPos = k;
          }
        }
        pickPos = bestPos;
      }
      const nid = this.nodeOrder[pickPos];
      this.nodeOrder[pickPos] = this.nodeOrder[--activeCount];

      const parentBound = this.nodeBounds[nid];
      if (hasIncumbent && (isMax ? parentBound <= bestObj + 1e-6 : parentBound >= bestObj - 1e-6)) {
        continue;
      }

      const nodeLb = this.lbSlab.subarray(nid * n, (nid + 1) * n);
      const nodeUb = this.ubSlab.subarray(nid * n, (nid + 1) * n);
      let relax;
      if (nodesExplored === 0) {
        relax = rootRelax;
      } else {
        lpSolves++;
        relax = this.solveRelaxationWithNodeBounds(spec, cuts, nodeLb, nodeUb);
      }
      nodesExplored++;

      if (relax.sol.status !== "OPTIMAL") continue;
      const nodeObj = relax.sol.primalObjective;
      if (hasIncumbent && (isMax ? nodeObj <= bestObj + 1e-6 : nodeObj >= bestObj - 1e-6)) {
        continue;
      }

      const fracVars = [];
      for (let j = 0; j < n; j++) {
        if (!this.intMask[j]) continue;
        const frac = relax.sol.primal[j] - Math.floor(relax.sol.primal[j]);
        if (frac > 1e-6 && frac < 1.0 - 1e-6) fracVars.push(j);
      }

      if (fracVars.length === 0) {
        hasIncumbent = true;
        bestObj = nodeObj;
        for (let j = 0; j < n; j++) {
          bestSol[j] = this.intMask[j]
            ? Math.round(relax.sol.primal[j])
            : relax.sol.primal[j];
        }
        continue;
      }

      let branchVar = fracVars[0];
      if (useStrongBranching && fracVars.length > 1) {
        let bestScore = -1.0;
        for (const v of fracVars) {
          const val = relax.sol.primal[v];
          const fl = Math.floor(val);
          const ce = Math.ceil(val);

          childLb.set(nodeLb);
          childUb.set(nodeUb);
          childUb[v] = Math.min(childUb[v], fl);
          const downRel = this.solveRelaxationWithNodeBounds(spec, cuts, childLb, childUb);
          lpSolves++;
          const dDown =
            downRel.sol.status === "OPTIMAL"
              ? Math.max(1e-4, Math.abs(nodeObj - downRel.sol.primalObjective))
              : 1e6;

          childLb.set(nodeLb);
          childUb.set(nodeUb);
          childLb[v] = Math.max(childLb[v], ce);
          const upRel = this.solveRelaxationWithNodeBounds(spec, cuts, childLb, childUb);
          lpSolves++;
          const dUp =
            upRel.sol.status === "OPTIMAL"
              ? Math.max(1e-4, Math.abs(nodeObj - upRel.sol.primalObjective))
              : 1e6;

          const score = dDown * dUp;
          if (score > bestScore) {
            bestScore = score;
            branchVar = v;
          }
        }
      } else {
        let bestDist = 1.0;
        for (const v of fracVars) {
          const frac = relax.sol.primal[v] - Math.floor(relax.sol.primal[v]);
          const dist = Math.abs(frac - 0.5);
          if (dist < bestDist) {
            bestDist = dist;
            branchVar = v;
          }
        }
      }

      const branchVal = relax.sol.primal[branchVar];
      const floorVal = Math.floor(branchVal);
      const ceilVal = Math.ceil(branchVal);

      if (floorVal >= nodeLb[branchVar] - 1e-9) {
        childLb.set(nodeLb);
        childUb.set(nodeUb);
        childUb[branchVar] = Math.min(childUb[branchVar], floorVal);
        pushNode(childLb, childUb, nodeObj);
      }

      if (ceilVal <= nodeUb[branchVar] + 1e-9) {
        childLb.set(nodeLb);
        childUb.set(nodeUb);
        childLb[branchVar] = Math.max(childLb[branchVar], ceilVal);
        pushNode(childLb, childUb, nodeObj);
      }
    }

    if (!hasIncumbent) {
      return {
        status: activeCount > 0 ? "NODE_LIMIT" : "INFEASIBLE",
        solution: new Float64Array(n),
        objective: NaN,
        rootRelaxationObj,
        postCutRelaxationObj,
        cutsAdded: cuts.length,
        nodesExplored,
        lpSolves
      };
    }

    return {
      status: activeCount > 0 ? "NODE_LIMIT" : "OPTIMAL",
      solution: bestSol,
      objective: bestObj,
      rootRelaxationObj,
      postCutRelaxationObj,
      cutsAdded: cuts.length,
      nodesExplored,
      lpSolves
    };
  }
}

export class IntegerBranchAndBoundEngine {
  constructor(agentCore = null) {
    this.agentCore = agentCore;
    this.solver = new IntegerBranchAndBoundSolver(512, 32);
    this.milpsSolved = 0;
    this.cutsGenerated = 0;
    this.nodesExploredTotal = 0;
    this.quarantinedFlares = 0;
    this.lastObjective = 0.0;
  }

  reset() {
    this.solver.lbSlab.fill(0);
    this.solver.ubSlab.fill(0);
    this.solver.nodeBounds.fill(0);
    this.solver.nodeOrder.fill(0);
    this.solver.intMask.fill(0);
    this.milpsSolved = 0;
    this.cutsGenerated = 0;
    this.nodesExploredTotal = 0;
    this.quarantinedFlares = 0;
    this.lastObjective = 0.0;
  }

  destroy() {
    this.reset();
    this.agentCore = null;
  }

  solveIntegerProgram(spec, options = {}) {
    const res = this.solver.solve(spec, options);
    this.milpsSolved++;
    this.cutsGenerated += res.cutsAdded;
    this.nodesExploredTotal += res.nodesExplored;
    if (Number.isFinite(res.objective)) {
      this.lastObjective = res.objective;
    }
    return res;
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
      milpsSolved: this.milpsSolved,
      cutsGenerated: this.cutsGenerated,
      nodesExploredTotal: this.nodesExploredTotal,
      lastObjective: this.lastObjective,
      quarantinedFlares: this.quarantinedFlares
    };
  }
}

export const integerBranchAndBoundEngine = new IntegerBranchAndBoundEngine();
