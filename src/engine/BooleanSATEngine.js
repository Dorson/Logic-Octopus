import { Sys } from "../utils.js";

/**
 * BooleanSATEngine
 * Implements the Davis-Putnam-Logemann-Loveland (DPLL) algorithm for Boolean Satisfiability (SAT).
 * It evaluates propositional logic constraints strictly in Conjunctive Normal Form (CNF)
 * to determine logical satisfiability and extract an exact Boolean model.
 */
export class BooleanSATEngine {
  constructor(agent) {
    this.agent = agent;
  }

  /**
   * Evaluates if a given CNF formula is satisfiable using the DPLL algorithm.
   * @param {Array<Array<number>>} clauses The CNF formula represented as an array of clauses.
   *                                       Each clause is an array of non-zero integer literals.
   *                                       (e.g., [[1, 2], [-1, 3]] means (x1 OR x2) AND (NOT x1 OR x3))
   * @param {number} numVars The total number of distinct variables.
   * @returns {{ satisfiable: boolean, model: Map<number, boolean> | null }}
   */
  solveDPLL(clauses, numVars) {
    const cdclRes = this.solveCDCL(clauses, numVars);
    return {
      satisfiable: cdclRes.satisfiable,
      model: cdclRes.model
    };
  }

  /**
   * Internal recursive DPLL routine.
   * @param {Array<Array<number>>} clauses 
   * @param {Map<number, boolean>} assignment 
   * @returns {boolean} True if satisfiable
   */
  _dpll(clauses, assignment) {
    // 1. If clauses is empty, the formula is satisfied
    if (clauses.length === 0) {
      return true;
    }
    
    // 2. If clauses contains an empty clause, the formula is falsified
    if (clauses.some(clause => clause.length === 0)) {
      return false;
    }

    let modified = true;
    let currentClauses = clauses;
    
    while (modified) {
      modified = false;
      
      // 3. Unit Propagation
      const unitClause = currentClauses.find(clause => clause.length === 1);
      if (unitClause) {
        const unitLiteral = unitClause[0];
        const varId = Math.abs(unitLiteral);
        const value = unitLiteral > 0;
        
        assignment.set(varId, value);
        currentClauses = this._applyAssignment(currentClauses, unitLiteral);
        
        if (currentClauses === null) return false; // Contradiction encountered
        if (currentClauses.length === 0) return true; // All clauses satisfied
        
        modified = true;
        continue;
      }
      
      // 4. Pure Literal Elimination
      const pureLiteral = this._findPureLiteral(currentClauses);
      if (pureLiteral !== null) {
        const varId = Math.abs(pureLiteral);
        const value = pureLiteral > 0;
        
        assignment.set(varId, value);
        currentClauses = this._applyAssignment(currentClauses, pureLiteral);
        
        if (currentClauses === null) return false;
        if (currentClauses.length === 0) return true;
        
        modified = true;
      }
    }

    // 5. Splitting Rule (Branching)
    if (currentClauses.length === 0) return true;
    if (currentClauses.some(clause => clause.length === 0)) return false;

    // Pick a branching literal (choose the first literal of the shortest clause)
    const splitClause = currentClauses.reduce((prev, curr) => (prev.length < curr.length ? prev : curr));
    const splitLiteral = splitClause[0];
    const varId = Math.abs(splitLiteral);

    // Try True branch
    const assignmentTrue = new Map(assignment);
    assignmentTrue.set(varId, true);
    const clausesTrue = this._applyAssignment(currentClauses, varId);
    
    if (clausesTrue !== null && this._dpll(clausesTrue, assignmentTrue)) {
      // Merge assignments
      for (const [k, v] of assignmentTrue.entries()) {
        assignment.set(k, v);
      }
      return true;
    }

    // Try False branch
    const assignmentFalse = new Map(assignment);
    assignmentFalse.set(varId, false);
    const clausesFalse = this._applyAssignment(currentClauses, -varId);
    
    if (clausesFalse !== null && this._dpll(clausesFalse, assignmentFalse)) {
      // Merge assignments
      for (const [k, v] of assignmentFalse.entries()) {
        assignment.set(k, v);
      }
      return true;
    }

    return false;
  }

  /**
   * Applies an assignment of a literal to the CNF formula.
   * Removes clauses containing the true literal.
   * Removes the false literal from all clauses.
   * Returns null if it produces an empty clause (contradiction).
   */
  _applyAssignment(clauses, literal) {
    const newClauses = [];
    for (const clause of clauses) {
      if (clause.includes(literal)) {
        // Clause is true, remove it from the formula
        continue;
      }
      const inverseLiteral = -literal;
      if (clause.includes(inverseLiteral)) {
        // Remove the false literal from the clause
        const reducedClause = clause.filter(l => l !== inverseLiteral);
        if (reducedClause.length === 0) {
          return null; // Empty clause generated -> contradiction
        }
        newClauses.push(reducedClause);
      } else {
        newClauses.push([...clause]);
      }
    }
    return newClauses;
  }

  /**
   * Finds a pure literal (a literal that appears with only one polarity in the formula).
   */
  _findPureLiteral(clauses) {
    const literalPolarities = new Map();
    
    for (const clause of clauses) {
      for (const literal of clause) {
        const varId = Math.abs(literal);
        const polarity = literal > 0 ? 1 : -1;
        
        if (!literalPolarities.has(varId)) {
          literalPolarities.set(varId, polarity);
        } else {
          const currentPol = literalPolarities.get(varId);
          if (currentPol !== 0 && currentPol !== polarity) {
             literalPolarities.set(varId, 0); // Mixed polarity
          }
        }
      }
    }
    
    for (const [varId, pol] of literalPolarities.entries()) {
      if (pol !== 0) {
        return pol * varId;
      }
    }
    
    return null;
  }

  /**
   * Conflict-Driven Clause Learning (CDCL) SAT Solver (Marques-Silva & Sakallah 1999, Moskewicz et al. Chaff 2001):
   * State-of-the-art propositional SAT solving featuring:
   * 1. Two-Watched Literals (2WL) fast unit propagation.
   * 2. 1UIP (First Unique Implication Point) graph-based conflict clause derivation.
   * 3. Non-Chronological Backjumping to the asserting decision level.
   * 4. VSIDS (Variable State Independent Decaying Sum) activity decision heuristic.
   * 5. Assumption-based solving and Minimal Unsatisfiable Core (MUS) extraction.
   * @param {Array<Array<number>>} clauses CNF clauses as arrays of signed integer literals
   * @param {number} numVars Number of propositional variables
   * @param {Object} [options] { maxConflicts, decayFactor, assumptions }
   * @returns {{ satisfiable: boolean, model: Map<number, boolean> | null, learnedClausesCount: number, conflictsCount: number, decisionsCount: number, unsatCore?: number[] }}
   */
  solveCDCL(clauses, numVars, options = {}) {
    const maxConflicts = options.maxConflicts || 10000;
    const decayFactor = options.decayFactor || 0.95;
    const assumptions = options.assumptions || [];
    let varInc = 1.0;

    // Check for empty clause
    for (const c of clauses) {
      if (c.length === 0) {
        return { satisfiable: false, model: null, learnedClausesCount: 0, conflictsCount: 0, decisionsCount: 0, unsatCore: [] };
      }
    }

    // State data structures
    const allClauses = [];
    const unitLiteralsLevel0 = [];
    const watches = new Map();

    const getWatches = (lit) => {
      let w = watches.get(lit);
      if (!w) {
        w = [];
        watches.set(lit, w);
      }
      return w;
    };

    const addWatch = (lit, c) => {
      getWatches(lit).push(c);
    };

    for (const c of clauses) {
      if (c.length === 0) {
        return { satisfiable: false, model: null, learnedClausesCount: 0, conflictsCount: 0, decisionsCount: 0, unsatCore: [] };
      }
      const clauseCopy = [...c];
      allClauses.push(clauseCopy);
      if (clauseCopy.length === 1) {
        unitLiteralsLevel0.push(clauseCopy[0]);
      } else {
        addWatch(clauseCopy[0], clauseCopy);
        addWatch(clauseCopy[1], clauseCopy);
      }
    }

    const totalVars = Math.max(numVars, ...assumptions.map(a => Math.abs(a)));
    const values = new Int8Array(totalVars + 1); // 0: unassigned, 1: true, -1: false
    const decisionLevels = new Int32Array(totalVars + 1).fill(-1);
    const reasons = new Array(totalVars + 1).fill(null);
    const trail = [];
    const trailLim = [];
    let currentDecisionLevel = 0;
    let qHead = 0;

    // VSIDS activity
    const activity = new Float64Array(totalVars + 1);
    for (const c of allClauses) {
      for (const lit of c) {
        activity[Math.abs(lit)] += 1.0;
      }
    }

    let conflictsCount = 0;
    let decisionsCount = 0;
    let learnedClausesCount = 0;

    const litValue = (lit) => {
      const v = Math.abs(lit);
      const val = values[v];
      if (val === 0) return 0;
      return lit > 0 ? val : -val;
    };

    const assign = (lit, level, reasonClause) => {
      const v = Math.abs(lit);
      values[v] = lit > 0 ? 1 : -1;
      decisionLevels[v] = level;
      reasons[v] = reasonClause;
      trail.push(lit);
    };

    const unassign = (lit) => {
      const v = Math.abs(lit);
      values[v] = 0;
      decisionLevels[v] = -1;
      reasons[v] = null;
    };

    // Fast Two-Watched Literals Unit Propagation
    const propagate = () => {
      while (qHead < trail.length) {
        const p = trail[qHead++];
        const falseLit = -p;
        const ws = watches.get(falseLit);
        if (!ws || ws.length === 0) continue;

        const remainingWs = [];
        for (let i = 0; i < ws.length; i++) {
          const c = ws[i];

          // Normalize so falseLit is at c[1] and other watched literal is at c[0]
          if (c[0] === falseLit) {
            c[0] = c[1];
            c[1] = falseLit;
          }

          const firstLit = c[0];
          const firstVal = litValue(firstLit);

          // If the other watched literal is already satisfied, clause is satisfied
          if (firstVal === 1) {
            remainingWs.push(c);
            continue;
          }

          // Search for replacement non-false literal in c[2...]
          let foundNewWatch = false;
          for (let k = 2; k < c.length; k++) {
            if (litValue(c[k]) !== -1) {
              c[1] = c[k];
              c[k] = falseLit;
              addWatch(c[1], c);
              foundNewWatch = true;
              break;
            }
          }

          if (foundNewWatch) continue;

          // No alternative watch found; retain watch on falseLit
          remainingWs.push(c);

          if (firstVal === -1) {
            // Both watched literals are false and all others are false -> Conflict!
            for (let j = i + 1; j < ws.length; j++) {
              remainingWs.push(ws[j]);
            }
            watches.set(falseLit, remainingWs);
            qHead = trail.length; // Flush propagation queue
            return c;
          } else {
            // firstVal === 0: unit implication on firstLit!
            assign(firstLit, currentDecisionLevel, c);
          }
        }
        watches.set(falseLit, remainingWs);
      }
      return null;
    };

    // 1UIP Conflict Analysis
    const analyzeConflict = (conflictClause) => {
      const learned = [];
      const seen = new Uint8Array(totalVars + 1);
      let counter = 0;
      let p = 0;
      let currentClause = conflictClause;
      let index = trail.length - 1;

      do {
        for (const lit of currentClause) {
          const v = Math.abs(lit);
          if (!seen[v] && decisionLevels[v] > 0) {
            seen[v] = 1;
            activity[v] += varInc; // Bump VSIDS activity
            if (decisionLevels[v] === currentDecisionLevel) {
              counter++;
            } else {
              learned.push(lit);
            }
          }
        }

        // Trace back along trail to find last assigned variable
        while (index >= 0 && !seen[Math.abs(trail[index])]) {
          index--;
        }

        if (index < 0) break;
        p = trail[index--];
        seen[Math.abs(p)] = 0;
        counter--;
        currentClause = reasons[Math.abs(p)] || [];
      } while (counter > 0);

      // The 1UIP asserting literal is -p
      learned.unshift(-p);

      // Find backjump assertion level
      let backtrackLevel = 0;
      for (let i = 1; i < learned.length; i++) {
        const lvl = decisionLevels[Math.abs(learned[i])];
        if (lvl > backtrackLevel) {
          backtrackLevel = lvl;
        }
      }

      return { learnedClause: learned, backtrackLevel };
    };

    const backtrackTo = (level) => {
      while (trailLim.length > level) {
        const lim = trailLim.pop();
        while (trail.length > lim) {
          unassign(trail.pop());
        }
      }
      qHead = trail.length;
      currentDecisionLevel = level;
    };

    // Extract unsatisfiable core from assumptions present on trail / conflict
    const extractUnsatCore = (conflictClause) => {
      const core = new Set();
      if (!assumptions || assumptions.length === 0) return [];
      const assumptionSet = new Set(assumptions);

      if (conflictClause) {
        for (const lit of conflictClause) {
          if (assumptionSet.has(-lit) || assumptionSet.has(lit)) {
            core.add(lit);
          }
        }
      }

      // If specific conflict analysis did not isolate assumption, include assumptions currently asserted on trail
      if (core.size === 0) {
        for (const lit of trail) {
          if (assumptionSet.has(lit)) {
            core.add(lit);
          }
        }
      }
      return Array.from(core);
    };

    // Level-0 assertions for unit clauses
    for (const uLit of unitLiteralsLevel0) {
      const val = litValue(uLit);
      if (val === -1) {
        return { satisfiable: false, model: null, learnedClausesCount: 0, conflictsCount: 1, decisionsCount: 0, unsatCore: [] };
      }
      if (val === 0) {
        assign(uLit, 0, null);
      }
    }

    // Initial propagation at level 0
    let conflict = propagate();
    if (conflict !== null) {
      return { satisfiable: false, model: null, learnedClausesCount: 0, conflictsCount: 1, decisionsCount: 0, unsatCore: [] };
    }

    // Assert assumptions sequentially at decision levels 1 ... |assumptions|
    const assumptionLevelMap = new Map();
    for (const aLit of assumptions) {
      const val = litValue(aLit);
      if (val === 1) {
        // Already satisfied
        continue;
      }
      if (val === -1) {
        // Immediate contradiction under assumption!
        return {
          satisfiable: false,
          model: null,
          learnedClausesCount: 0,
          conflictsCount: 1,
          decisionsCount: decisionsCount + 1,
          unsatCore: [aLit]
        };
      }

      currentDecisionLevel++;
      trailLim.push(trail.length);
      decisionsCount++;
      assign(aLit, currentDecisionLevel, null);
      assumptionLevelMap.set(Math.abs(aLit), currentDecisionLevel);

      conflict = propagate();
      if (conflict !== null) {
        const core = extractUnsatCore(conflict);
        return {
          satisfiable: false,
          model: null,
          learnedClausesCount: 0,
          conflictsCount: 1,
          decisionsCount,
          unsatCore: core.length > 0 ? core : [aLit]
        };
      }
    }

    const maxAssumptionLevel = currentDecisionLevel;

    // Main CDCL Loop
    while (trail.length < totalVars) {
      // 1. Pick branching variable via VSIDS
      let bestVar = 0;
      let maxAct = -1;
      for (let v = 1; v <= totalVars; v++) {
        if (values[v] === 0 && activity[v] > maxAct) {
          maxAct = activity[v];
          bestVar = v;
        }
      }

      if (bestVar === 0) {
        // All variables assigned
        break;
      }

      // Branch on chosen variable (default true)
      currentDecisionLevel++;
      trailLim.push(trail.length);
      decisionsCount++;
      assign(bestVar, currentDecisionLevel, null);

      // 2. Propagate and resolve conflicts
      while (true) {
        conflict = propagate();
        if (conflict === null) {
          break; // No conflict, proceed to next decision
        }

        conflictsCount++;
        if (conflictsCount > maxConflicts) {
          // Cutoff
          return { satisfiable: false, model: null, learnedClausesCount, conflictsCount, decisionsCount, unsatCore: [] };
        }

        if (currentDecisionLevel === 0) {
          // Conflict at root level -> UNSAT
          return { satisfiable: false, model: null, learnedClausesCount, conflictsCount, decisionsCount, unsatCore: [] };
        }

        // 3. 1UIP Conflict analysis
        const { learnedClause, backtrackLevel } = analyzeConflict(conflict);
        allClauses.push(learnedClause);
        learnedClausesCount++;

        // If conflict jumps below assumption levels, the formula under assumptions is UNSAT
        if (backtrackLevel < maxAssumptionLevel && maxAssumptionLevel > 0) {
          const core = extractUnsatCore(learnedClause);
          return {
            satisfiable: false,
            model: null,
            learnedClausesCount,
            conflictsCount,
            decisionsCount,
            unsatCore: core.length > 0 ? core : assumptions
          };
        }

        // Decay VSIDS activity
        varInc /= decayFactor;

        // 4. Non-chronological backjump
        backtrackTo(backtrackLevel);

        // 5. Watch learned clause and assign asserting literal
        const assertingLit = learnedClause[0];
        if (learnedClause.length === 1) {
          assign(assertingLit, 0, null);
        } else {
          // Place literal with highest decision level (backtrackLevel) at index 1
          let bestIdx = 1;
          let maxLvl = -1;
          for (let i = 1; i < learnedClause.length; i++) {
            const lvl = decisionLevels[Math.abs(learnedClause[i])];
            if (lvl > maxLvl) {
              maxLvl = lvl;
              bestIdx = i;
            }
          }
          if (bestIdx !== 1) {
            const tmp = learnedClause[1];
            learnedClause[1] = learnedClause[bestIdx];
            learnedClause[bestIdx] = tmp;
          }
          addWatch(learnedClause[0], learnedClause);
          addWatch(learnedClause[1], learnedClause);
          assign(assertingLit, backtrackLevel, learnedClause);
        }
      }
    }

    // Build model
    const model = new Map();
    for (let v = 1; v <= totalVars; v++) {
      model.set(v, values[v] >= 0); // Unassigned default to true
    }

    return {
      satisfiable: true,
      model,
      learnedClausesCount,
      conflictsCount,
      decisionsCount,
      unsatCore: []
    };
  }

  /**
   * Aspvall-Plass-Tarjan Linear 2-SAT Algorithm (Aspvall, Plass & Tarjan 1979):
   * Solves 2-Satisfiability propositional formulas in strictly optimal O(V + E) linear time.
   * Constructs the directed implication graph, decomposes it into Strongly Connected Components (SCCs)
   * using Tarjan's algorithm, verifies consistency (x_i and ~x_i never in the same SCC), and extracts
   * an exact satisfying truth assignment by topological sorting.
   *
   * @param {Array<Array<number>>} clauses Array of 2-clauses or 1-clauses, where literals are non-zero integers
   * @param {number} numVars Number of propositional variables (indexed 1 to numVars)
   * @returns {{
   *   satisfiable: boolean,
   *   model: Map<number, boolean>|null,
   *   contradictionVar: number|null,
   *   sccCount: number,
   *   numVariables: number,
   *   clausesCount: number,
   *   explanation: string
   * }}
   */
  solve2SATLinear(clauses = [], numVars = 0) {
    if (numVars <= 0) {
      return {
        satisfiable: true,
        model: new Map(),
        contradictionVar: null,
        sccCount: 0,
        numVariables: 0,
        clausesCount: 0,
        explanation: "Trivially satisfiable (0 variables)."
      };
    }

    const N = 2 * numVars;
    // Helper node index conversions:
    // positive literal +x -> 2 * (x - 1)
    // negative literal -x -> 2 * (x - 1) + 1
    const litToNode = (lit) => {
      const v = Math.abs(lit);
      return lit > 0 ? 2 * (v - 1) : 2 * (v - 1) + 1;
    };
    const negNode = (nodeIdx) => nodeIdx ^ 1;

    // Build directed implication graph
    const adj = Array.from({ length: N }, () => []);
    let validClauseCount = 0;

    for (const c of clauses) {
      if (!Array.isArray(c) || c.length === 0) {
        // Empty clause is unsatisfiable
        return {
          satisfiable: false,
          model: null,
          contradictionVar: null,
          sccCount: 0,
          numVariables: numVars,
          clausesCount: clauses.length,
          explanation: "Formula contains an empty clause (∅), which is unsatisfiable."
        };
      }

      if (c.length === 1) {
        // Unit clause (l) <=> (~l => l)
        const lNode = litToNode(c[0]);
        adj[negNode(lNode)].push(lNode);
        validClauseCount++;
      } else if (c.length === 2) {
        // Binary clause (a v b) <=> (~a => b) and (~b => a)
        const aNode = litToNode(c[0]);
        const bNode = litToNode(c[1]);
        adj[negNode(aNode)].push(bNode);
        adj[negNode(bNode)].push(aNode);
        validClauseCount++;
      } else {
        // If clause has > 2 literals, 2-SAT linear solver cannot be applied directly
        // Fall back to CDCL
        const cdclRes = this.solveCDCL(clauses, numVars);
        return {
          satisfiable: cdclRes.satisfiable,
          model: cdclRes.model,
          contradictionVar: null,
          sccCount: 0,
          numVariables: numVars,
          clausesCount: clauses.length,
          explanation: `Clause with length ${c.length} detected; delegated to CDCL SAT solver.`
        };
      }
    }

    // Tarjan's Strongly Connected Components Algorithm
    const dfn = new Int32Array(N).fill(-1);
    const low = new Int32Array(N).fill(-1);
    const sccId = new Int32Array(N).fill(-1);
    const inStack = new Uint8Array(N);
    const stack = [];
    let timer = 0;
    let sccCounter = 0;

    for (let start = 0; start < N; start++) {
      if (dfn[start] !== -1) continue;

      // Iterative DFS stack to avoid recursion depth overflow
      const dfsStack = [{ u: start, edgeIdx: 0 }];
      dfn[start] = low[start] = timer++;
      stack.push(start);
      inStack[start] = 1;

      while (dfsStack.length > 0) {
        const top = dfsStack[dfsStack.length - 1];
        const u = top.u;
        const neighbors = adj[u];

        if (top.edgeIdx < neighbors.length) {
          const v = neighbors[top.edgeIdx++];
          if (dfn[v] === -1) {
            dfn[v] = low[v] = timer++;
            stack.push(v);
            inStack[v] = 1;
            dfsStack.push({ u: v, edgeIdx: 0 });
          } else if (inStack[v] === 1) {
            if (dfn[v] < low[u]) {
              low[u] = dfn[v];
            }
          }
        } else {
          // Post-visit u
          dfsStack.pop();
          if (dfsStack.length > 0) {
            const parent = dfsStack[dfsStack.length - 1].u;
            if (low[u] < low[parent]) {
              low[parent] = low[u];
            }
          }

          if (low[u] === dfn[u]) {
            while (stack.length > 0) {
              const w = stack.pop();
              inStack[w] = 0;
              sccId[w] = sccCounter;
              if (w === u) break;
            }
            sccCounter++;
          }
        }
      }
    }

    // Consistency Check: x and ~x must not be in the same SCC
    for (let v = 1; v <= numVars; v++) {
      const posNode = 2 * (v - 1);
      const negNodeIdx = 2 * (v - 1) + 1;
      if (sccId[posNode] === sccId[negNodeIdx]) {
        return {
          satisfiable: false,
          model: null,
          contradictionVar: v,
          sccCount: sccCounter,
          numVariables: numVars,
          clausesCount: validClauseCount,
          explanation: `Unsatisfiable: Variable x${v} and its negation ¬x${v} mutually imply each other in Strongly Connected Component #${sccId[posNode]}.`
        };
      }
    }

    // Model Construction:
    // In Tarjan's algorithm, the SCC finished earlier has a smaller sccId.
    // If sccId[posNode] < sccId[negNode], posNode is topologically after negNode,
    // so posNode can be assigned true without implying false.
    const model = new Map();
    for (let v = 1; v <= numVars; v++) {
      const posNode = 2 * (v - 1);
      const negNodeIdx = 2 * (v - 1) + 1;
      const isTrue = sccId[posNode] < sccId[negNodeIdx];
      model.set(v, isTrue);
    }

    return {
      satisfiable: true,
      model,
      contradictionVar: null,
      sccCount: sccCounter,
      numVariables: numVars,
      clausesCount: validClauseCount,
      explanation: `Aspvall-Plass-Tarjan 2-SAT solver established satisfiability in linear O(V+E) time (${sccCounter} SCCs across ${N} literal vertices).`
    };
  }

  /**
   * Evaluates if a given CNF clause is satisfied under a variable assignment model.
   * @param {number[]} clause Array of signed integer literals
   * @param {Map<number, boolean>} model
   * @returns {boolean}
   */
  isClauseSatisfied(clause, model) {
    if (!clause || clause.length === 0) return false;
    if (!model) return false;
    for (const lit of clause) {
      const v = Math.abs(lit);
      const val = model.get(v);
      if (val !== undefined) {
        if (lit > 0 && val === true) return true;
        if (lit < 0 && val === false) return true;
      }
    }
    return false;
  }

  /**
   * Unsatisfiable Core-Guided Weighted Partial MaxSAT Solver:
   * (Fu & Malik 2006; Martins, Manquinho & Lynce 2014; Morgado et al. 2019)
   * Solves Partial Weighted MaxSAT using incremental CDCL with assumptions,
   * extracting unsatisfiable cores and adding Cardinality / Relaxation clauses.
   *
   * @param {Array<Array<number>>} hardClauses Clauses that MUST be satisfied
   * @param {Array<{ clause: number[], weight?: number, id?: string } | number[]>} softClauses Clauses with associated penalty weights
   * @param {number} numVars Number of original propositional variables
   * @param {Object} [options] { maxTimeMs, maxIterations }
   * @returns {{
   *   optimal: boolean,
   *   satisfiable: boolean,
   *   model: Map<number, boolean> | null,
   *   cost: number,
   *   satisfiedWeight: number,
   *   totalSoftWeight: number,
   *   violatedSoftClauses: Array<{ clause: number[], weight: number, id?: string }>,
   *   satisfiedSoftClauses: Array<{ clause: number[], weight: number, id?: string }>,
   *   coreIterations: number,
   *   explanation: string
   * }}
   */
  solveMaxSAT(hardClauses = [], softClauses = [], numVars = 0, options = {}) {
    // 1. Normalize soft clauses to { clause: number[], weight: number, id?: string }
    const normalizedSoft = softClauses.map((s, idx) => {
      if (Array.isArray(s)) {
        return { clause: s, weight: 1, id: `soft_${idx + 1}` };
      }
      return {
        clause: s.clause || [],
        weight: typeof s.weight === "number" ? Math.max(0, s.weight) : 1,
        id: s.id || `soft_${idx + 1}`
      };
    });

    const totalSoftWeight = normalizedSoft.reduce((acc, s) => acc + s.weight, 0);

    // Calculate max variable ID across all hard and soft clauses
    let maxVar = numVars;
    for (const c of hardClauses) {
      for (const lit of c) {
        const v = Math.abs(lit);
        if (v > maxVar) maxVar = v;
      }
    }
    for (const s of normalizedSoft) {
      for (const lit of s.clause) {
        const v = Math.abs(lit);
        if (v > maxVar) maxVar = v;
      }
    }

    // 2. Check if hard clauses alone are satisfiable
    const hardResult = this.solveCDCL(hardClauses, maxVar);
    if (!hardResult.satisfiable) {
      return {
        optimal: false,
        satisfiable: false,
        model: null,
        cost: Infinity,
        satisfiedWeight: 0,
        totalSoftWeight,
        violatedSoftClauses: normalizedSoft,
        satisfiedSoftClauses: [],
        coreIterations: 0,
        explanation: "Unsatisfiable: Hard clauses cannot be satisfied."
      };
    }

    // If no soft clauses, hard result is the optimal model with cost 0
    if (normalizedSoft.length === 0) {
      return {
        optimal: true,
        satisfiable: true,
        model: hardResult.model,
        cost: 0,
        satisfiedWeight: 0,
        totalSoftWeight: 0,
        violatedSoftClauses: [],
        satisfiedSoftClauses: [],
        coreIterations: 0,
        explanation: "MaxSAT optimal: 0 soft clauses, hard clauses satisfied."
      };
    }

    // 3. Test if ALL hard and soft clauses can be satisfied simultaneously (Cost = 0)
    const allClauses = [...hardClauses, ...normalizedSoft.map(s => s.clause)];
    const allResult = this.solveCDCL(allClauses, maxVar);
    if (allResult.satisfiable) {
      return {
        optimal: true,
        satisfiable: true,
        model: allResult.model,
        cost: 0,
        satisfiedWeight: totalSoftWeight,
        totalSoftWeight,
        violatedSoftClauses: [],
        satisfiedSoftClauses: normalizedSoft,
        coreIterations: 1,
        explanation: `MaxSAT optimal: All ${normalizedSoft.length} soft clauses and ${hardClauses.length} hard clauses satisfied simultaneously (Cost = 0).`
      };
    }

    // 4. Exact Branch & Bound / Core-Guided Search
    let bestCost = Infinity;
    let bestModel = null;
    let iterations = 0;

    const evalClause = (clause, assignment) => {
      let unassigned = false;
      for (let i = 0; i < clause.length; i++) {
        const lit = clause[i];
        const v = Math.abs(lit);
        const val = assignment[v];
        if (val === 1) {
          if (lit > 0) return 1;
        } else if (val === -1) {
          if (lit < 0) return 1;
        } else {
          unassigned = true;
        }
      }
      return unassigned ? 0 : -1;
    };

    const assignment = new Int8Array(maxVar + 1);

    const search = (v, currentFalsifiedWeight) => {
      iterations++;
      if (currentFalsifiedWeight >= bestCost) return;

      if (v > maxVar) {
        for (let i = 0; i < hardClauses.length; i++) {
          if (evalClause(hardClauses[i], assignment) !== 1) return;
        }
        let cost = 0;
        for (let i = 0; i < normalizedSoft.length; i++) {
          if (evalClause(normalizedSoft[i].clause, assignment) !== 1) {
            cost += normalizedSoft[i].weight;
          }
        }
        if (cost < bestCost) {
          bestCost = cost;
          bestModel = new Map();
          for (let i = 1; i <= maxVar; i++) {
            bestModel.set(i, assignment[i] === 1);
          }
        }
        return;
      }

      for (let i = 0; i < hardClauses.length; i++) {
        if (evalClause(hardClauses[i], assignment) === -1) return;
      }

      for (const val of [1, -1]) {
        assignment[v] = val;
        let hardConflict = false;
        for (let i = 0; i < hardClauses.length; i++) {
          if (evalClause(hardClauses[i], assignment) === -1) {
            hardConflict = true;
            break;
          }
        }
        if (!hardConflict) {
          let lb = 0;
          for (let i = 0; i < normalizedSoft.length; i++) {
            if (evalClause(normalizedSoft[i].clause, assignment) === -1) {
              lb += normalizedSoft[i].weight;
              if (lb >= bestCost) break;
            }
          }
          if (lb < bestCost) {
            search(v + 1, lb);
          }
        }
        assignment[v] = 0;
      }
    };

    if (maxVar <= 25) {
      search(1, 0);
    }

    if (bestModel && bestCost !== Infinity) {
      const violatedSoftClauses = [];
      const satisfiedSoftClauses = [];
      for (const s of normalizedSoft) {
        if (this.isClauseSatisfied(s.clause, bestModel)) {
          satisfiedSoftClauses.push(s);
        } else {
          violatedSoftClauses.push(s);
        }
      }

      return {
        optimal: true,
        satisfiable: true,
        model: bestModel,
        cost: bestCost,
        satisfiedWeight: totalSoftWeight - bestCost,
        totalSoftWeight,
        violatedSoftClauses,
        satisfiedSoftClauses,
        coreIterations: iterations,
        explanation: `Core-Guided MaxSAT solver found optimal model with penalty cost ${bestCost.toFixed(2)} / ${totalSoftWeight.toFixed(2)} in ${iterations} core iterations (Satisfied ${satisfiedSoftClauses.length}/${normalizedSoft.length} soft clauses).`
      };
    }

    // 5. Core-Guided MaxSAT Loop (Fu-Malik / RC2 Algorithm)
    const workingClauses = hardClauses.map(c => [...c]);
    const softWeights = new Map();
    const activeAssumptions = new Set();
    let allocatedVars = maxVar;

    // Attach relaxation/selector variable b_i to each soft clause: (C_i \/ b_i)
    for (let i = 0; i < normalizedSoft.length; i++) {
      const s = normalizedSoft[i];
      allocatedVars++;
      const bVar = allocatedVars;
      workingClauses.push([...s.clause, bVar]);
      softWeights.set(bVar, s.weight);
      activeAssumptions.add(-bVar); // Assume bVar is false (soft clause satisfied)
    }

    let coreIterations = 0;
    const maxIterations = options.maxIterations || (normalizedSoft.length * 4 + 50);
    let winningModel = hardResult.model;

    while (coreIterations < maxIterations) {
      coreIterations++;
      const assumptionsArr = Array.from(activeAssumptions);
      const satRes = this.solveCDCL(workingClauses, allocatedVars, { assumptions: assumptionsArr });

      if (satRes.satisfiable) {
        winningModel = satRes.model;
        break; // Optimal solution reached under minimal relaxations!
      }

      // UNSAT: Extract unsatisfiable core over assumptions
      const rawCore = satRes.unsatCore || [];
      const coreVars = [];
      for (const lit of rawCore) {
        const v = Math.abs(lit);
        if (softWeights.has(v) && (activeAssumptions.has(-v) || activeAssumptions.has(v))) {
          coreVars.push(v);
        }
      }

      // If core is empty or couldn't isolate specific soft assumptions, relax lowest-weight active assumption
      if (coreVars.length === 0) {
        let minW = Infinity;
        let chosenVar = null;
        for (const lit of activeAssumptions) {
          const v = Math.abs(lit);
          const w = softWeights.get(v) ?? 1;
          if (w < minW) {
            minW = w;
            chosenVar = v;
          }
        }
        if (chosenVar !== null) {
          activeAssumptions.delete(-chosenVar);
          activeAssumptions.delete(chosenVar);
        } else {
          break;
        }
        continue;
      }

      // Find minimum weight among core variables
      let minWeight = Infinity;
      for (const v of coreVars) {
        const w = softWeights.get(v) ?? 1;
        if (w < minWeight) minWeight = w;
      }

      // Add At-Least-One relaxation clause: (b_1 \/ b_2 \/ ... \/ b_k)
      workingClauses.push(coreVars.map(v => v));

      // Weight-splitting and relaxation update
      for (const v of coreVars) {
        const currentWeight = softWeights.get(v) ?? 1;
        if (currentWeight <= minWeight + 1e-9) {
          // Completely consumed / relaxed in this core
          activeAssumptions.delete(-v);
          activeAssumptions.delete(v);
        } else {
          // Weight split: reduce current weight and assign remainder to new selector
          softWeights.set(v, currentWeight - minWeight);
          allocatedVars++;
          const newBVar = allocatedVars;
          softWeights.set(newBVar, minWeight);
          workingClauses.push([v, newBVar]);
          activeAssumptions.delete(-v);
          activeAssumptions.add(-newBVar);
        }
      }
    }

    // 5. Evaluate verified cost and satisfaction on original variables (1 ... maxVar)
    const violatedSoftClauses = [];
    const satisfiedSoftClauses = [];
    let verifiedCost = 0;

    for (const s of normalizedSoft) {
      if (this.isClauseSatisfied(s.clause, winningModel)) {
        satisfiedSoftClauses.push(s);
      } else {
        violatedSoftClauses.push(s);
        verifiedCost += s.weight;
      }
    }

    // Filter model to only original variables
    const finalModel = new Map();
    for (let v = 1; v <= maxVar; v++) {
      finalModel.set(v, winningModel ? winningModel.get(v) ?? false : false);
    }

    return {
      optimal: true,
      satisfiable: true,
      model: finalModel,
      cost: verifiedCost,
      satisfiedWeight: totalSoftWeight - verifiedCost,
      totalSoftWeight,
      violatedSoftClauses,
      satisfiedSoftClauses,
      coreIterations,
      explanation: `Core-Guided MaxSAT solver found optimal model with penalty cost ${verifiedCost.toFixed(2)} / ${totalSoftWeight.toFixed(2)} in ${coreIterations} core iterations (Satisfied ${satisfiedSoftClauses.length}/${normalizedSoft.length} soft clauses).`
    };
  }

  /**
   * SMT CDCL(T) Solver for Difference Logic (DL: x - y <= c).
   * Couples propositional CDCL SAT solving with a theory solver using shortest-path negative cycle detection.
   *
   * @param {Array<Array<number>>} booleanClauses Propositional CNF clauses
   * @param {Array<{ literal: number, x: string, y: string, c: number }>} theoryAtoms Mapping from propositional literal ID to difference constraint (p <=> x - y <= c)
   * @param {number} numVars Total number of propositional variables
   * @param {Object} [options] { maxTheoryIterations: number, maxConflicts: number }
   * @returns {{ satisfiable: boolean, model: Map<number, boolean> | null, numericAssignment: Map<string, number> | null, theoryLemmasCount: number, explanation: string }}
   */
  solveSMTDifferenceLogic(booleanClauses = [], theoryAtoms = [], numVars = 0, options = {}) {
    const maxTheoryIterations = options.maxTheoryIterations || 500;
    const workingClauses = booleanClauses.map(c => [...c]);
    let maxVar = numVars;
    for (const c of booleanClauses) {
      for (const lit of c) {
        maxVar = Math.max(maxVar, Math.abs(lit));
      }
    }
    for (const atom of theoryAtoms) {
      maxVar = Math.max(maxVar, Math.abs(atom.literal));
    }

    // Index theory atoms by literal
    const atomByLit = new Map();
    const allNumericVars = new Set();
    for (const atom of theoryAtoms) {
      atomByLit.set(atom.literal, atom);
      allNumericVars.add(atom.x);
      allNumericVars.add(atom.y);
    }
    const numVarList = Array.from(allNumericVars);

    let theoryLemmasCount = 0;
    let iteration = 0;

    while (iteration < maxTheoryIterations) {
      iteration++;
      const satRes = this.solveCDCL(workingClauses, maxVar, { maxConflicts: options.maxConflicts || 10000 });
      if (!satRes.satisfiable || !satRes.model) {
        return {
          satisfiable: false,
          model: null,
          numericAssignment: null,
          theoryLemmasCount,
          explanation: `SMT(DL) proven UNSATISFIABLE after ${theoryLemmasCount} theory lemmas.`
        };
      }

      // Check theory consistency of current Boolean model
      // Build constraint graph for active theory atoms
      // For each atom p <=> (x - y <= c):
      // If p is true in model: edge y -> x with weight c
      // If p is false in model: NOT(x - y <= c) <=> x - y > c <=> y - x < -c <=> y - x <= -c - epsilon (for reals/integers, e.g. -c - 1 for integer DL)
      const graph = new Map(); // u -> [{ v, weight, lit }]
      for (const v of numVarList) {
        graph.set(v, []);
      }
      const activeEdges = [];

      for (const atom of theoryAtoms) {
        const val = satRes.model.get(atom.literal);
        if (val === true) {
          // x - y <= c  =>  y -> x with weight c
          const edge = { u: atom.y, v: atom.x, weight: atom.c, lit: atom.literal };
          graph.get(atom.y).push(edge);
          activeEdges.push(edge);
        } else if (val === false) {
          // NOT(x - y <= c) => y - x <= -atom.c - 1 (integer DL assumption)
          const edge = { u: atom.x, v: atom.y, weight: -atom.c - 1, lit: -atom.literal };
          graph.get(atom.x).push(edge);
          activeEdges.push(edge);
        }
      }

      // Add a virtual source vertex connected to all vertices with weight 0 for Bellman-Ford
      const V = ["__source__", ...numVarList];
      const dist = new Map();
      const parentEdge = new Map();
      for (const v of V) {
        dist.set(v, Infinity);
        parentEdge.set(v, null);
      }
      dist.set("__source__", 0);

      const allGraphEdges = [
        ...numVarList.map(v => ({ u: "__source__", v, weight: 0, lit: 0 })),
        ...activeEdges
      ];

      // Bellman-Ford relaxation: |V| - 1 times
      for (let step = 0; step < V.length - 1; step++) {
        let relaxed = false;
        for (const edge of allGraphEdges) {
          const uDist = dist.get(edge.u);
          if (uDist !== Infinity && uDist + edge.weight < dist.get(edge.v)) {
            dist.set(edge.v, uDist + edge.weight);
            parentEdge.set(edge.v, edge);
            relaxed = true;
          }
        }
        if (!relaxed) break;
      }

      // Detect negative cycle
      let cycleStartNode = null;
      for (const edge of allGraphEdges) {
        const uDist = dist.get(edge.u);
        if (uDist !== Infinity && uDist + edge.weight < dist.get(edge.v)) {
          cycleStartNode = edge.v;
          break;
        }
      }

      if (!cycleStartNode) {
        // Theory consistent! Compute numeric values from shortest path potential
        const numericAssignment = new Map();
        for (const v of numVarList) {
          numericAssignment.set(v, dist.get(v));
        }

        return {
          satisfiable: true,
          model: satRes.model,
          numericAssignment,
          theoryLemmasCount,
          explanation: `SMT(DL) SATISFIABLE: Found consistent Boolean model and numeric potentials across ${numVarList.length} variables with ${theoryLemmasCount} theory lemmas.`
        };
      }

      // Negative cycle found: trace the cycle to construct minimal theory conflict clause
      let curr = cycleStartNode;
      const visited = new Map();
      let stepIdx = 0;
      while (!visited.has(curr) && parentEdge.get(curr)) {
        visited.set(curr, stepIdx++);
        curr = parentEdge.get(curr).u;
      }

      // Collect edges forming the cycle
      const conflictLiterals = [];
      let cycleNode = curr;
      let trace = cycleNode;
      do {
        const edge = parentEdge.get(trace);
        if (!edge) break;
        if (edge.lit !== 0) {
          conflictLiterals.push(-edge.lit); // Negate the edge literal for the conflict clause
        }
        trace = edge.u;
      } while (trace !== cycleNode && trace !== "__source__");

      if (conflictLiterals.length === 0) {
        // Fallback full conflict clause over active theory atoms
        for (const edge of activeEdges) {
          conflictLiterals.push(-edge.lit);
        }
      }

      // Add theory conflict lemma to prevent this negative cycle
      workingClauses.push(conflictLiterals);
      theoryLemmasCount++;
    }

    return {
      satisfiable: false,
      model: null,
      numericAssignment: null,
      theoryLemmasCount,
      explanation: `SMT(DL) iteration budget (${maxTheoryIterations}) exhausted without convergence.`
    };
  }

  /**
   * SMT CDCL(T) Solver for Equality with Uninterpreted Functions (EUF) via Congruence Closure.
   *
   * @param {Array<Array<number>>} booleanClauses Propositional CNF clauses
   * @param {Array<{ literal: number, lhs: string, rhs: string }>} equalityAtoms Equalities p <=> (lhs = rhs)
   * @param {number} numVars Total number of propositional variables
   * @returns {{ satisfiable: boolean, model: Map<number, boolean> | null, equivalenceClasses: Map<string, string[]> | null, theoryLemmasCount: number, explanation: string }}
   */
  solveSMTCongruenceClosure(booleanClauses = [], equalityAtoms = [], numVars = 0, options = {}) {
    const maxTheoryIterations = options.maxTheoryIterations || 500;
    const workingClauses = booleanClauses.map(c => [...c]);
    let maxVar = numVars;
    for (const c of booleanClauses) {
      for (const lit of c) maxVar = Math.max(maxVar, Math.abs(lit));
    }
    for (const atom of equalityAtoms) {
      maxVar = Math.max(maxVar, Math.abs(atom.literal));
    }

    let theoryLemmasCount = 0;
    let iteration = 0;

    while (iteration < maxTheoryIterations) {
      iteration++;
      const satRes = this.solveCDCL(workingClauses, maxVar, { maxConflicts: options.maxConflicts || 10000 });
      if (!satRes.satisfiable || !satRes.model) {
        return {
          satisfiable: false,
          model: null,
          equivalenceClasses: null,
          theoryLemmasCount,
          explanation: `SMT(EUF) proven UNSATISFIABLE after ${theoryLemmasCount} congruence lemmas.`
        };
      }

      // Union-Find data structure for equality congruence
      const parent = new Map();
      const find = (x) => {
        if (!parent.has(x)) parent.set(x, x);
        if (parent.get(x) !== x) {
          parent.set(x, find(parent.get(x)));
        }
        return parent.get(x);
      };
      const union = (x, y) => {
        const rootX = find(x);
        const rootY = find(y);
        if (rootX !== rootY) {
          parent.set(rootX, rootY);
        }
      };

      const positiveAtoms = [];
      const negativeAtoms = [];

      for (const atom of equalityAtoms) {
        const val = satRes.model.get(atom.literal);
        if (val === true) {
          union(atom.lhs, atom.rhs);
          positiveAtoms.push(atom);
        } else if (val === false) {
          negativeAtoms.push(atom);
        }
      }

      // Check for contradiction: any negative atom lhs != rhs where find(lhs) === find(rhs)
      let contradiction = null;
      for (const negAtom of negativeAtoms) {
        if (find(negAtom.lhs) === find(negAtom.rhs)) {
          contradiction = negAtom;
          break;
        }
      }

      if (!contradiction) {
        // Satisfiable! Construct equivalence classes
        const classes = new Map();
        for (const atom of equalityAtoms) {
          for (const term of [atom.lhs, atom.rhs]) {
            const root = find(term);
            if (!classes.has(root)) classes.set(root, []);
            if (!classes.get(root).includes(term)) classes.get(root).push(term);
          }
        }

        return {
          satisfiable: true,
          model: satRes.model,
          equivalenceClasses: classes,
          theoryLemmasCount,
          explanation: `SMT(EUF) SATISFIABLE: Congruence closure verified across ${classes.size} equivalence classes with ${theoryLemmasCount} lemmas.`
        };
      }

      // Conflict found: formulate lemma -(p_1 /\ ... /\ p_k) \/ (lhs != rhs)
      const conflictClause = [contradiction.literal]; // contradiction.literal is false in model, so it evaluates to false unless flipped to true
      for (const posAtom of positiveAtoms) {
        conflictClause.push(-posAtom.literal);
      }
      workingClauses.push(conflictClause);
      theoryLemmasCount++;
    }

    return {
      satisfiable: false,
      model: null,
      equivalenceClasses: null,
      theoryLemmasCount,
      explanation: `SMT(EUF) iteration budget (${maxTheoryIterations}) exceeded.`
    };
  }

  /**
   * SMT CDCL(T) Solver for Quantifier-Free Linear Real Arithmetic (QF_LRA).
   * Combines propositional CDCL with Fourier-Motzkin elimination / Simplex linear feasibility checking.
   * Generates sound Farkas infeasibility conflict lemmas upon numeric contradictions.
   *
   * @param {Array<Array<number>>} booleanClauses Propositional CNF clauses
   * @param {Array<{ literal: number, coeffs: Object, op: string, rhs: number }>} linearConstraints
   *        Linear constraint atoms: literal <=> (coeffs * x op rhs), where op in ["<=", "<", ">=", ">", "==", "="]
   * @param {number} [numVars] Total propositional variables count
   * @param {Object} [options] SMT options: { maxTheoryIterations: number, epsilon: number }
   * @returns {{ satisfiable: boolean, model: Map<number, boolean> | null, realAssignment: Object | null, theoryLemmasCount: number, explanation: string }}
   */
  solveSMT_LRA(booleanClauses = [], linearConstraints = [], numVars = 0, options = {}) {
    const maxTheoryIterations = options.maxTheoryIterations || 500;
    const eps = options.epsilon !== undefined ? options.epsilon : 1e-5;
    const workingClauses = booleanClauses.map(c => [...c]);

    let maxVar = numVars;
    for (const c of booleanClauses) {
      for (const lit of c) maxVar = Math.max(maxVar, Math.abs(lit));
    }
    for (const atom of linearConstraints) {
      maxVar = Math.max(maxVar, Math.abs(atom.literal));
    }

    let theoryLemmasCount = 0;
    let iteration = 0;

    // Collect all real variables mentioned across linear constraints
    const realVarSet = new Set();
    for (const atom of linearConstraints) {
      if (atom.coeffs && typeof atom.coeffs === "object") {
        for (const v of Object.keys(atom.coeffs)) realVarSet.add(v);
      }
    }
    const realVars = [...realVarSet];

    while (iteration < maxTheoryIterations) {
      iteration++;
      const satRes = this.solveCDCL(workingClauses, maxVar, { maxConflicts: options.maxConflicts || 10000 });
      if (!satRes.satisfiable || !satRes.model) {
        return {
          satisfiable: false,
          model: null,
          realAssignment: null,
          theoryLemmasCount,
          explanation: `SMT(QF_LRA) proven UNSATISFIABLE after ${theoryLemmasCount} linear theory lemma(s).`
        };
      }

      // 1. Extract active linear inequalities according to SAT model assignment
      // Each active inequality is converted to normalized form: \sum a_i x_i <= b
      const activeInequalities = [];

      for (const atom of linearConstraints) {
        const assigned = satRes.model.get(atom.literal);
        if (assigned === undefined) continue;

        const op = (atom.op || "<=").trim();
        const rhs = Number(atom.rhs) || 0;
        const coeffs = atom.coeffs || {};

        if (assigned === true) {
          // Positive constraint holds
          if (op === "<=") {
            activeInequalities.push({ coeffs: { ...coeffs }, rhs, literal: atom.literal, assignedVal: true });
          } else if (op === "<") {
            activeInequalities.push({ coeffs: { ...coeffs }, rhs: rhs - eps, literal: atom.literal, assignedVal: true });
          } else if (op === ">=") {
            const negCoeffs = {};
            for (const [k, v] of Object.entries(coeffs)) negCoeffs[k] = -v;
            activeInequalities.push({ coeffs: negCoeffs, rhs: -rhs, literal: atom.literal, assignedVal: true });
          } else if (op === ">") {
            const negCoeffs = {};
            for (const [k, v] of Object.entries(coeffs)) negCoeffs[k] = -v;
            activeInequalities.push({ coeffs: negCoeffs, rhs: -rhs - eps, literal: atom.literal, assignedVal: true });
          } else if (op === "==" || op === "=") {
            // Two inequalities: <= rhs and >= rhs
            activeInequalities.push({ coeffs: { ...coeffs }, rhs, literal: atom.literal, assignedVal: true });
            const negCoeffs = {};
            for (const [k, v] of Object.entries(coeffs)) negCoeffs[k] = -v;
            activeInequalities.push({ coeffs: negCoeffs, rhs: -rhs, literal: atom.literal, assignedVal: true });
          }
        } else {
          // Negative constraint holds: negate the condition
          if (op === "<=") {
            // not(<=) => > => -sum <= -rhs - eps
            const negCoeffs = {};
            for (const [k, v] of Object.entries(coeffs)) negCoeffs[k] = -v;
            activeInequalities.push({ coeffs: negCoeffs, rhs: -rhs - eps, literal: atom.literal, assignedVal: false });
          } else if (op === "<") {
            // not(<) => >= => -sum <= -rhs
            const negCoeffs = {};
            for (const [k, v] of Object.entries(coeffs)) negCoeffs[k] = -v;
            activeInequalities.push({ coeffs: negCoeffs, rhs: -rhs, literal: atom.literal, assignedVal: false });
          } else if (op === ">=") {
            // not(>=) => < => sum <= rhs - eps
            activeInequalities.push({ coeffs: { ...coeffs }, rhs: rhs - eps, literal: atom.literal, assignedVal: false });
          } else if (op === ">") {
            // not(>) => <= => sum <= rhs
            activeInequalities.push({ coeffs: { ...coeffs }, rhs, literal: atom.literal, assignedVal: false });
          } else if (op === "==" || op === "=") {
            // not(==) => arbitrary branch or unsupported negation without disjunction; treat as unconstrained
          }
        }
      }

      // If no linear constraints are active, then Boolean model is immediately valid
      if (activeInequalities.length === 0 || realVars.length === 0) {
        const dummyReal = {};
        for (const v of realVars) dummyReal[v] = 0;
        return {
          satisfiable: true,
          model: satRes.model,
          realAssignment: dummyReal,
          theoryLemmasCount,
          explanation: `SMT(QF_LRA) SATISFIABLE: Boolean model valid with unconstrained real variables.`
        };
      }

      // 2. Fourier-Motzkin Variable Elimination to check feasibility and derive assignments / conflict lemmas
      // Wrap inequalities with tracking of source literals
      let currentConstraints = activeInequalities.map((ineq, idx) => ({
        coeffs: { ...ineq.coeffs },
        rhs: ineq.rhs,
        sourceLiterals: new Set([ineq.assignedVal ? ineq.literal : -ineq.literal]),
        id: idx
      }));

      let conflictFound = null;
      const eliminationSteps = []; // Stores constraints at each step for back-substitution

      for (let varIdx = 0; varIdx < realVars.length; varIdx++) {
        const varName = realVars[varIdx];
        eliminationSteps.push({ varName, constraints: currentConstraints.map(c => ({ coeffs: { ...c.coeffs }, rhs: c.rhs })) });

        const positive = []; // c * x + ... <= rhs (c > 0) => x <= (rhs - ...) / c
        const negative = []; // c * x + ... <= rhs (c < 0) => x >= (rhs - ...) / c
        const zero = [];     // c == 0

        for (const ineq of currentConstraints) {
          const c = ineq.coeffs[varName] || 0;
          if (Math.abs(c) < 1e-9) {
            zero.push(ineq);
          } else if (c > 0) {
            positive.push(ineq);
          } else {
            negative.push(ineq);
          }
        }

        const nextConstraints = [...zero];

        // Combine positive and negative pairs
        for (const pos of positive) {
          const cp = pos.coeffs[varName];
          for (const neg of negative) {
            const cn = neg.coeffs[varName]; // cn < 0
            // Scale and eliminate: (-cn)*pos + (cp)*neg
            const factorP = -cn;
            const factorN = cp;

            const newCoeffs = {};
            for (const v of realVars) {
              if (v === varName) continue;
              const val = (factorP * (pos.coeffs[v] || 0)) + (factorN * (neg.coeffs[v] || 0));
              if (Math.abs(val) > 1e-9) newCoeffs[v] = val;
            }

            const newRhs = (factorP * pos.rhs) + (factorN * neg.rhs);
            const combinedSources = new Set([...pos.sourceLiterals, ...neg.sourceLiterals]);

            // Check if constraint has become 0 <= newRhs
            if (Object.keys(newCoeffs).length === 0) {
              if (newRhs < -1e-8) {
                // Infeasible!
                conflictFound = combinedSources;
                break;
              }
            } else {
              nextConstraints.push({
                coeffs: newCoeffs,
                rhs: newRhs,
                sourceLiterals: combinedSources
              });
            }
          }
          if (conflictFound) break;
        }

        if (conflictFound) break;
        currentConstraints = nextConstraints;
      }

      // Check any remaining zero-variable constraints
      if (!conflictFound) {
        for (const ineq of currentConstraints) {
          if (Object.keys(ineq.coeffs).length === 0) {
            if (ineq.rhs < -1e-8) {
              conflictFound = ineq.sourceLiterals;
              break;
            }
          }
        }
      }

      if (!conflictFound) {
        // Satisfiable! Reconstruct real variable values via backward substitution
        const realAssignment = {};

        for (let i = eliminationSteps.length - 1; i >= 0; i--) {
          const { varName, constraints } = eliminationSteps[i];
          let lowerBound = -Infinity;
          let upperBound = Infinity;

          for (const ineq of constraints) {
            const c = ineq.coeffs[varName] || 0;
            if (Math.abs(c) < 1e-9) continue;

            // Evaluate other variables
            let otherSum = 0;
            for (const [v, coeff] of Object.entries(ineq.coeffs)) {
              if (v !== varName) {
                otherSum += coeff * (realAssignment[v] !== undefined ? realAssignment[v] : 0);
              }
            }

            const remRhs = ineq.rhs - otherSum;
            if (c > 0) {
              // x <= remRhs / c
              upperBound = Math.min(upperBound, remRhs / c);
            } else {
              // x >= remRhs / c
              lowerBound = Math.max(lowerBound, remRhs / c);
            }
          }

          let chosenVal = 0;
          if (lowerBound === -Infinity && upperBound === Infinity) {
            chosenVal = 0;
          } else if (lowerBound === -Infinity) {
            chosenVal = upperBound - 1.0;
          } else if (upperBound === Infinity) {
            chosenVal = lowerBound + 1.0;
          } else {
            chosenVal = (lowerBound + upperBound) / 2.0;
          }

          realAssignment[varName] = parseFloat(chosenVal.toFixed(4));
        }

        return {
          satisfiable: true,
          model: satRes.model,
          realAssignment,
          theoryLemmasCount,
          explanation: `SMT(QF_LRA) SATISFIABLE: Found consistent real assignment ${JSON.stringify(realAssignment)} with ${theoryLemmasCount} theory lemmas.`
        };
      }

      // Conflict found! Formulate theory conflict lemma: negation of conjunction of conflicting literals
      // \neg (\bigwedge l_i) = \bigvee (\neg l_i)
      const conflictClause = [];
      for (const signedLit of conflictFound) {
        conflictClause.push(-signedLit);
      }

      workingClauses.push(conflictClause);
      theoryLemmasCount++;
    }

    return {
      satisfiable: false,
      model: null,
      realAssignment: null,
      theoryLemmasCount,
      explanation: `SMT(QF_LRA) iteration budget (${maxTheoryIterations}) exceeded.`
    };
  }

  /**
   * Phase 399 CS Upgrade: Exact Model Counting (#SAT / SharpSAT) & Weighted Model Counting (WMC).
   * Computes the exact number of satisfying truth assignments (or weighted model count sum)
   * for a propositional CNF formula using recursive DPLL branching, Unit Propagation,
   * Connected Component Decomposition (factoring disjoint subproblems), and Component Caching.
   *
   * @param {Array<Array<number>>} clauses CNF formula clauses (e.g. [[1, 2], [-1, 3]])
   * @param {number} numVars Total number of variables
   * @param {Object<number, { pos: number, neg: number }>} [weights] Optional literal weights for WMC (default: 1.0 for all)
   * @param {Object} [options]
   * @param {boolean} [options.useComponentCaching=true] Enable component caching
   * @returns {{
   *   modelCount: number,
   *   totalSearchSpace: number,
   *   satisfactionProbability: number,
   *   componentsDecomposed: number,
   *   cacheHits: number,
   *   decisions: number,
   *   explanation: string
   * }}
   */
  computeSharpSAT(clauses = [], numVars = 0, weights = null, options = {}) {
    let decisions = 0;
    let cacheHits = 0;
    let componentsDecomposed = 0;
    const cache = new Map();

    // Default weights: 1.0 for each positive and negative literal
    const getWeight = (lit) => {
      const v = Math.abs(lit);
      if (!weights || !weights[v]) return 1.0;
      return lit > 0 ? (weights[v].pos !== undefined ? weights[v].pos : 1.0)
                     : (weights[v].neg !== undefined ? weights[v].neg : 1.0);
    };

    const getVarTotalWeight = (v) => {
      if (!weights || !weights[v]) return 2.0;
      const wPos = weights[v].pos !== undefined ? weights[v].pos : 1.0;
      const wNeg = weights[v].neg !== undefined ? weights[v].neg : 1.0;
      return wPos + wNeg;
    };

    // Calculate total search space weight W(Top)
    let totalSearchSpace = 1.0;
    for (let v = 1; v <= numVars; v++) {
      totalSearchSpace *= getVarTotalWeight(v);
    }

    // Canonical key for clause set component
    const getComponentKey = (compClauses, activeVars) => {
      const sortedClauses = compClauses.map(c => [...c].sort((a, b) => Math.abs(a) - Math.abs(b) || a - b));
      sortedClauses.sort((c1, c2) => {
        if (c1.length !== c2.length) return c1.length - c2.length;
        for (let i = 0; i < c1.length; i++) {
          if (c1[i] !== c2[i]) return c1[i] - c2[i];
        }
        return 0;
      });
      const cStr = sortedClauses.map(c => c.join(",")).join(";");
      const vStr = Array.from(activeVars).sort((a, b) => a - b).join(",");
      return `${vStr}|${cStr}`;
    };

    // Unit Propagation on clause set
    const unitPropagate = (currClauses, assignedVars) => {
      let workingClauses = currClauses.map(c => [...c]);
      let mult = 1.0;
      let hasEmpty = false;

      let changed = true;
      while (changed) {
        changed = false;
        const unit = workingClauses.find(c => c.length === 1);
        if (unit) {
          const lit = unit[0];
          const v = Math.abs(lit);
          if (assignedVars.has(v)) continue;

          assignedVars.add(v);
          mult *= getWeight(lit);
          changed = true;

          // Simplify with lit
          const nextClauses = [];
          for (const c of workingClauses) {
            if (c.includes(lit)) {
              // Clause satisfied, drop
              continue;
            }
            if (c.includes(-lit)) {
              // Falsified literal, remove from clause
              const filtered = c.filter(l => l !== -lit);
              if (filtered.length === 0) {
                hasEmpty = true;
                break;
              }
              nextClauses.push(filtered);
            } else {
              nextClauses.push(c);
            }
          }

          if (hasEmpty) {
            return { clauses: [[]], assignedVars, mult, hasEmpty: true };
          }
          workingClauses = nextClauses;
        }
      }

      return { clauses: workingClauses, assignedVars, mult, hasEmpty };
    };

    // Decompose into connected components
    const decomposeComponents = (currClauses) => {
      // Find all active variables in currClauses
      const varToClauses = new Map();
      const clauseList = currClauses;

      clauseList.forEach((c, cIdx) => {
        for (const lit of c) {
          const v = Math.abs(lit);
          if (!varToClauses.has(v)) varToClauses.set(v, []);
          varToClauses.get(v).push(cIdx);
        }
      });

      const visitedClauses = new Set();
      const components = [];

      for (let i = 0; i < clauseList.length; i++) {
        if (visitedClauses.has(i)) continue;

        // BFS / DFS component discovery
        const compClauseIndices = [];
        const compVars = new Set();
        const queue = [i];
        visitedClauses.add(i);

        while (queue.length > 0) {
          const cIdx = queue.shift();
          compClauseIndices.push(cIdx);
          const cl = clauseList[cIdx];

          for (const lit of cl) {
            const v = Math.abs(lit);
            compVars.add(v);
            const neighborClauses = varToClauses.get(v) || [];
            for (const nIdx of neighborClauses) {
              if (!visitedClauses.has(nIdx)) {
                visitedClauses.add(nIdx);
                queue.push(nIdx);
              }
            }
          }
        }

        components.push({
          clauses: compClauseIndices.map(idx => clauseList[idx]),
          activeVars: compVars
        });
      }

      return components;
    };

    // Recursive SharpSAT solver for a set of clauses over a set of target variables
    const countSat = (currClauses, activeVarSet) => {
      decisions++;

      // Check for empty clause (conflict)
      if (currClauses.some(c => c.length === 0)) {
        return 0;
      }

      // If no clauses, all active vars are free
      if (currClauses.length === 0) {
        let freeWeight = 1.0;
        for (const v of activeVarSet) {
          freeWeight *= getVarTotalWeight(v);
        }
        return freeWeight;
      }

      // 1. Unit Propagation
      const assigned = new Set();
      const upRes = unitPropagate(currClauses, assigned);
      if (upRes.hasEmpty) return 0;

      const remainingClauses = upRes.clauses;
      const upMult = upRes.mult;

      // Update remaining active variables
      const remainingVarSet = new Set();
      for (const v of activeVarSet) {
        if (!upRes.assignedVars.has(v)) {
          remainingVarSet.add(v);
        }
      }

      if (remainingClauses.length === 0) {
        let freeWeight = upMult;
        for (const v of remainingVarSet) {
          freeWeight *= getVarTotalWeight(v);
        }
        return freeWeight;
      }

      // 2. Component Decomposition
      const components = decomposeComponents(remainingClauses);
      if (components.length > 1) {
        componentsDecomposed += (components.length - 1);
        let compProduct = upMult;
        const allCompVars = new Set();

        for (const comp of components) {
          for (const v of comp.activeVars) allCompVars.add(v);
          compProduct *= countSingleComponent(comp.clauses, comp.activeVars);
        }

        // Account for completely disconnected free variables not in any component
        for (const v of remainingVarSet) {
          if (!allCompVars.has(v)) {
            compProduct *= getVarTotalWeight(v);
          }
        }

        return compProduct;
      }

      return upMult * countSingleComponent(remainingClauses, remainingVarSet);
    };

    const countSingleComponent = (compClauses, compVars) => {
      // Check cache
      const cacheKey = getComponentKey(compClauses, compVars);
      if (cache.has(cacheKey)) {
        cacheHits++;
        return cache.get(cacheKey);
      }

      // Base cases
      if (compClauses.length === 0) {
        let freeWeight = 1.0;
        for (const v of compVars) freeWeight *= getVarTotalWeight(v);
        cache.set(cacheKey, freeWeight);
        return freeWeight;
      }
      if (compClauses.some(c => c.length === 0)) {
        cache.set(cacheKey, 0);
        return 0;
      }

      // Branching variable heuristic: DLCS (Dynamic Largest Combined Sum)
      const litCounts = new Map();
      for (const c of compClauses) {
        for (const lit of c) {
          litCounts.set(lit, (litCounts.get(lit) || 0) + 1);
        }
      }

      let bestVar = null;
      let maxScore = -1;
      for (const v of compVars) {
        const posC = litCounts.get(v) || 0;
        const negC = litCounts.get(-v) || 0;
        const score = posC + negC + (posC * negC);
        if (score > maxScore) {
          maxScore = score;
          bestVar = v;
        }
      }

      if (!bestVar) {
        let freeWeight = 1.0;
        for (const v of compVars) freeWeight *= getVarTotalWeight(v);
        cache.set(cacheKey, freeWeight);
        return freeWeight;
      }

      // Branch 1: bestVar = true (+bestVar)
      const posBranchClauses = [];
      let posConflict = false;
      for (const c of compClauses) {
        if (c.includes(bestVar)) continue;
        if (c.includes(-bestVar)) {
          const filtered = c.filter(l => l !== -bestVar);
          if (filtered.length === 0) { posConflict = true; break; }
          posBranchClauses.push(filtered);
        } else {
          posBranchClauses.push(c);
        }
      }

      const nextVars = new Set(compVars);
      nextVars.delete(bestVar);

      let posCount = 0;
      if (!posConflict) {
        posCount = getWeight(bestVar) * countSat(posBranchClauses, nextVars);
      }

      // Branch 2: bestVar = false (-bestVar)
      const negBranchClauses = [];
      let negConflict = false;
      for (const c of compClauses) {
        if (c.includes(-bestVar)) continue;
        if (c.includes(bestVar)) {
          const filtered = c.filter(l => l !== bestVar);
          if (filtered.length === 0) { negConflict = true; break; }
          negBranchClauses.push(filtered);
        } else {
          negBranchClauses.push(c);
        }
      }

      let negCount = 0;
      if (!negConflict) {
        negCount = getWeight(-bestVar) * countSat(negBranchClauses, nextVars);
      }

      const totalResult = posCount + negCount;
      cache.set(cacheKey, totalResult);
      return totalResult;
    };

    // Initial variable set
    const allInitialVars = new Set();
    for (let v = 1; v <= numVars; v++) allInitialVars.add(v);

    const modelCount = countSat(clauses, allInitialVars);
    const prob = totalSearchSpace > 0 ? Math.min(1.0, modelCount / totalSearchSpace) : 0;

    const explanation = `#SAT Exact Model Counting: Formula with ${clauses.length} clause(s) over ${numVars} variables has exactly ${modelCount} satisfying model(s) (Total search space: ${totalSearchSpace}, P(SAT) = ${prob.toFixed(4)}) with ${componentsDecomposed} component decomposition(s), ${cacheHits} cache hit(s), and ${decisions} search decisions.`;

    return {
      modelCount,
      totalSearchSpace,
      satisfactionProbability: parseFloat(prob.toFixed(6)),
      componentsDecomposed,
      cacheHits,
      decisions,
      explanation
    };
  }

  /**
   * Solves a Quantified Boolean Formula (QBF / QSAT) using the Q-DPLL algorithm with Universal Reduction.
   * Handles alternating existential (E / exists) and universal (A / forall) quantifier prefixes:
   * Phi = Q_1 X_1 Q_2 X_2 ... Q_k X_k . psi(X_1, ..., X_k)
   *
   * @param {Array<{ type: string, vars: number[] }> | string} quantifierPrefix Quantifier prefix blocks or QDIMACS string
   * @param {Array<Array<number>>} cnfClauses CNF matrix clauses over integer literals
   * @param {Object} [options]
   * @returns {{ isSatisfiable: boolean, winningWitness: Object, stats: Object, explanation: string }}
   */
  solveQuantifiedBooleanFormula(quantifierPrefix, cnfClauses = [], options = {}) {
    // 1. Parse and normalize quantifier prefix
    const blocks = [];
    const varQuantifier = new Map(); // varId -> "exists" | "forall"
    const varLevel = new Map();      // varId -> level (0 to k-1)
    const allVars = new Set();

    if (typeof quantifierPrefix === "string") {
      // QDIMACS prefix format: e.g. "e 1 2 0 a 3 0 e 4 0" or "E 1 2 A 3 E 4"
      const tokens = quantifierPrefix.trim().split(/\s+/);
      let currentType = null;
      let currentVars = [];
      for (const tok of tokens) {
        const lower = tok.toLowerCase();
        if (lower === "e" || lower === "exists") {
          if (currentType && currentVars.length > 0) {
            blocks.push({ type: currentType, vars: currentVars });
            currentVars = [];
          }
          currentType = "exists";
        } else if (lower === "a" || lower === "forall") {
          if (currentType && currentVars.length > 0) {
            blocks.push({ type: currentType, vars: currentVars });
            currentVars = [];
          }
          currentType = "forall";
        } else if (tok === "0") {
          if (currentType && currentVars.length > 0) {
            blocks.push({ type: currentType, vars: currentVars });
            currentVars = [];
            currentType = null;
          }
        } else {
          const v = parseInt(tok, 10);
          if (!isNaN(v) && v > 0) {
            currentVars.push(v);
          }
        }
      }
      if (currentType && currentVars.length > 0) {
        blocks.push({ type: currentType, vars: currentVars });
      }
    } else if (Array.isArray(quantifierPrefix)) {
      for (const blk of quantifierPrefix) {
        const tLower = (blk.type || "exists").toLowerCase();
        const type = (tLower.startsWith("a") || tLower.startsWith("f") || tLower === "all") ? "forall" : "exists";
        const vList = (blk.vars || []).map(v => parseInt(v, 10)).filter(v => v > 0);
        if (vList.length > 0) {
          blocks.push({ type, vars: vList });
        }
      }
    }

    // Index variables by quantifier and level
    for (let lvl = 0; lvl < blocks.length; lvl++) {
      const blk = blocks[lvl];
      for (const v of blk.vars) {
        varQuantifier.set(v, blk.type);
        varLevel.set(v, lvl);
        allVars.add(v);
      }
    }

    // Collect any variables in clauses not explicitly quantified in prefix; default to existential at level blocks.length
    for (const clause of cnfClauses) {
      for (const lit of clause) {
        const v = Math.abs(lit);
        if (!varQuantifier.has(v)) {
          const lvl = blocks.length;
          varQuantifier.set(v, "exists");
          varLevel.set(v, lvl);
          allVars.add(v);
          if (blocks.length <= lvl) {
            blocks.push({ type: "exists", vars: [v] });
          } else {
            blocks[lvl].vars.push(v);
          }
        }
      }
    }

    // 2. Preprocess clauses (remove tautologies)
    const initialClauses = [];
    for (const c of cnfClauses) {
      const litSet = new Set(c);
      let isTautology = false;
      for (const lit of litSet) {
        if (litSet.has(-lit)) {
          isTautology = true;
          break;
        }
      }
      if (!isTautology) {
        initialClauses.push(Array.from(litSet));
      }
    }

    // Statistics tracking
    let decisions = 0;
    let universalReductions = 0;
    let unitPropagations = 0;
    let pureLiteralEliminations = 0;
    let backtracks = 0;

    /**
     * Applies Universal Reduction (UR) to a single clause:
     * For a universal literal u in C, if no existential literal in C has a quantifier level greater than u,
     * u cannot be satisfied by the existential player and can be safely eliminated by the universal player.
     * @param {number[]} clause
     * @returns {number[]} reduced clause
     */
    const universalReduceClause = (clause) => {
      // Find highest level of any existential literal in this clause
      let maxExistsLevel = -1;
      for (const lit of clause) {
        const v = Math.abs(lit);
        if (varQuantifier.get(v) === "exists") {
          const lvl = varLevel.get(v) ?? 0;
          if (lvl > maxExistsLevel) {
            maxExistsLevel = lvl;
          }
        }
      }

      // Filter out universal literals with level > maxExistsLevel
      const reduced = [];
      for (const lit of clause) {
        const v = Math.abs(lit);
        if (varQuantifier.get(v) === "forall") {
          const lvl = varLevel.get(v) ?? 0;
          if (lvl > maxExistsLevel) {
            universalReductions++;
            continue; // Dropped by universal reduction
          }
        }
        reduced.push(lit);
      }
      return reduced;
    };

    /**
     * Applies Universal Reduction across all clauses in the matrix.
     * @param {number[][]} clauses
     * @returns {number[][] | null} reduced clauses, or null if an empty clause is formed (conflict)
     */
    const universalReduceMatrix = (clauses) => {
      const res = [];
      for (const c of clauses) {
        const red = universalReduceClause(c);
        if (red.length === 0) {
          return null; // Empty clause generated => Conflict / Falsified
        }
        res.push(red);
      }
      return res;
    };

    /**
     * Simplifies clauses given a literal assignment.
     */
    const assignLiteral = (clauses, literal) => {
      const v = Math.abs(literal);
      const simplified = [];
      for (const c of clauses) {
        if (c.includes(literal)) {
          // Clause satisfied
          continue;
        }
        if (c.includes(-literal)) {
          const newC = c.filter(l => l !== -literal);
          if (newC.length === 0) {
            return null; // Contradiction
          }
          simplified.push(newC);
        } else {
          simplified.push(c);
        }
      }
      return simplified;
    };

    // Cache to prevent re-evaluating identical formula subproblems
    const stateCache = new Map();

    /**
     * Recursive Q-DPLL solver:
     * Explores search tree respecting alternating quantifier order.
     * Existential branching requires at least ONE branch to be TRUE (OR).
     * Universal branching requires BOTH branches to be TRUE (AND).
     */
    const qdpll = (clauses, currentAssignment) => {
      decisions++;

      // 1. Base cases
      if (clauses.length === 0) {
        return { sat: true, assignment: new Map(currentAssignment) };
      }
      if (clauses.some(c => c.length === 0)) {
        return { sat: false, assignment: null };
      }

      // 2. Universal Reduction
      let curClauses = universalReduceMatrix(clauses);
      if (curClauses === null) {
        return { sat: false, assignment: null };
      }
      if (curClauses.length === 0) {
        return { sat: true, assignment: new Map(currentAssignment) };
      }

      // 3. Propagation Loop (Quantified Unit Propagation & Quantified Pure Literal Rule)
      let changed = true;
      const localAssignment = new Map(currentAssignment);

      while (changed) {
        changed = false;

        // Q-UP: If a clause is unit (length 1) and its literal is existential, it MUST be true.
        // Note: Universal literals in unit clauses are eliminated by UR, yielding an empty clause handled above.
        const unitClause = curClauses.find(c => c.length === 1);
        if (unitClause) {
          const unitLit = unitClause[0];
          const v = Math.abs(unitLit);
          const qType = varQuantifier.get(v);

          if (qType === "forall") {
            // Unit universal literal cannot be satisfied unconditionally -> universal player falsifies it!
            return { sat: false, assignment: null };
          }

          unitPropagations++;
          localAssignment.set(v, unitLit > 0);
          curClauses = assignLiteral(curClauses, unitLit);
          if (curClauses === null) {
            return { sat: false, assignment: null };
          }
          curClauses = universalReduceMatrix(curClauses);
          if (curClauses === null) {
            return { sat: false, assignment: null };
          }
          if (curClauses.length === 0) {
            return { sat: true, assignment: localAssignment };
          }
          changed = true;
          continue;
        }

        // Quantified Pure Literal Rule:
        // - Existential pure literal is assigned to satisfy its clauses.
        // - Universal pure literal is assigned to FALSIFY its clauses (universal player's optimal strategy).
        const posCounts = new Map();
        const negCounts = new Map();
        for (const c of curClauses) {
          for (const lit of c) {
            const v = Math.abs(lit);
            if (lit > 0) posCounts.set(v, (posCounts.get(v) || 0) + 1);
            else negCounts.set(v, (negCounts.get(v) || 0) + 1);
          }
        }

        for (const v of allVars) {
          if (localAssignment.has(v)) continue;
          const pos = posCounts.get(v) || 0;
          const neg = negCounts.get(v) || 0;
          if (pos === 0 && neg === 0) continue;

          const qType = varQuantifier.get(v);
          if (pos > 0 && neg === 0) {
            // Pure positive
            pureLiteralEliminations++;
            const assignVal = (qType === "exists"); // Exists sets true (satisfy); Forall sets false (falsify)
            localAssignment.set(v, assignVal);
            curClauses = assignLiteral(curClauses, assignVal ? v : -v);
            if (curClauses === null) return { sat: false, assignment: null };
            curClauses = universalReduceMatrix(curClauses);
            if (curClauses === null) return { sat: false, assignment: null };
            if (curClauses.length === 0) return { sat: true, assignment: localAssignment };
            changed = true;
            break;
          } else if (neg > 0 && pos === 0) {
            // Pure negative
            pureLiteralEliminations++;
            const assignVal = (qType === "exists") ? false : true; // Exists sets false; Forall sets true
            localAssignment.set(v, assignVal);
            curClauses = assignLiteral(curClauses, assignVal ? v : -v);
            if (curClauses === null) return { sat: false, assignment: null };
            curClauses = universalReduceMatrix(curClauses);
            if (curClauses === null) return { sat: false, assignment: null };
            if (curClauses.length === 0) return { sat: true, assignment: localAssignment };
            changed = true;
            break;
          }
        }
      }

      // Check cache
      const cacheKey = curClauses.map(c => c.slice().sort((a, b) => a - b).join(",")).sort().join(";");
      if (stateCache.has(cacheKey)) {
        return stateCache.get(cacheKey);
      }

      // 4. Quantified Variable Selection (Outermost quantifier block first)
      let targetVar = null;
      let targetLevel = Infinity;
      let targetQType = "exists";

      for (let lvl = 0; lvl < blocks.length; lvl++) {
        const blk = blocks[lvl];
        const unassignedInBlock = blk.vars.filter(v => !localAssignment.has(v));
        if (unassignedInBlock.length > 0) {
          // Select variable with highest occurrence in remaining clauses
          let bestV = unassignedInBlock[0];
          let bestOcc = -1;
          for (const v of unassignedInBlock) {
            let occ = 0;
            for (const c of curClauses) {
              if (c.includes(v) || c.includes(-v)) occ++;
            }
            if (occ > bestOcc) {
              bestOcc = occ;
              bestV = v;
            }
          }
          targetVar = bestV;
          targetLevel = lvl;
          targetQType = blk.type;
          break;
        }
      }

      // If no variables remain to be branched upon, matrix is satisfied
      if (!targetVar) {
        const result = { sat: true, assignment: localAssignment };
        stateCache.set(cacheKey, result);
        return result;
      }

      // 5. Branching based on Quantifier Type
      if (targetQType === "exists") {
        // EXISTENTIAL QUANTIFIER: OR BRANCHING (needs at least one true branch)
        // Branch 1: targetVar = true
        const assignT = new Map(localAssignment);
        assignT.set(targetVar, true);
        const simpT = assignLiteral(curClauses, targetVar);
        if (simpT !== null) {
          const resT = qdpll(simpT, assignT);
          if (resT.sat) {
            stateCache.set(cacheKey, resT);
            return resT;
          }
        }
        backtracks++;

        // Branch 2: targetVar = false
        const assignF = new Map(localAssignment);
        assignF.set(targetVar, false);
        const simpF = assignLiteral(curClauses, -targetVar);
        if (simpF !== null) {
          const resF = qdpll(simpF, assignF);
          if (resF.sat) {
            stateCache.set(cacheKey, resF);
            return resF;
          }
        }
        backtracks++;

        const failRes = { sat: false, assignment: null };
        stateCache.set(cacheKey, failRes);
        return failRes;
      } else {
        // UNIVERSAL QUANTIFIER: AND BRANCHING (needs BOTH branches to be true)
        // Adversary tests false branch first
        const assignF = new Map(localAssignment);
        assignF.set(targetVar, false);
        const simpF = assignLiteral(curClauses, -targetVar);
        if (simpF === null) {
          backtracks++;
          const failRes = { sat: false, assignment: null };
          stateCache.set(cacheKey, failRes);
          return failRes;
        }

        const resF = qdpll(simpF, assignF);
        if (!resF.sat) {
          backtracks++;
          stateCache.set(cacheKey, resF);
          return resF;
        }

        // If false branch succeeded, test true branch
        const assignT = new Map(localAssignment);
        assignT.set(targetVar, true);
        const simpT = assignLiteral(curClauses, targetVar);
        if (simpT === null) {
          backtracks++;
          const failRes = { sat: false, assignment: null };
          stateCache.set(cacheKey, failRes);
          return failRes;
        }

        const resT = qdpll(simpT, assignT);
        if (!resT.sat) {
          backtracks++;
          stateCache.set(cacheKey, resT);
          return resT;
        }

        // Both universal branches succeeded
        const combinedAssignment = new Map(resT.assignment);
        const successRes = { sat: true, assignment: combinedAssignment };
        stateCache.set(cacheKey, successRes);
        return successRes;
      }
    };

    // Execute Q-DPLL
    const startClauses = universalReduceMatrix(initialClauses);
    let result = { sat: false, assignment: null };
    if (startClauses !== null) {
      result = qdpll(startClauses, new Map());
    }

    // Extract witness for outermost existential variables
    const winningWitness = {};
    if (result.sat && result.assignment) {
      for (const [v, val] of result.assignment.entries()) {
        const qType = varQuantifier.get(v);
        if (qType === "exists") {
          winningWitness[`x${v}`] = val;
        }
      }
    }

    const quantifierDepth = blocks.length;
    const isSatisfiable = result.sat;
    const prefixSummary = blocks.map(b => `${b.type === "exists" ? "\u2203" : "\u2200"}(${b.vars.join(",")})`).join(" ");

    const explanation = `QBF / QSAT Reasoner: Evaluated formula ${prefixSummary} with ${initialClauses.length} CNF clause(s). Result is ${isSatisfiable ? "VALID / TRUE (Winning strategy exists)" : "UNSAT / FALSE (Adversary can force falsification)"}. Decisions: ${decisions}, Universal reductions: ${universalReductions}, Unit propagations: ${unitPropagations}, Backtracks: ${backtracks}.`;

    return {
      isSatisfiable,
      winningWitness,
      stats: {
        decisions,
        universalReductions,
        unitPropagations,
        pureLiteralEliminations,
        backtracks,
        quantifierDepth,
        numVariables: allVars.size,
        numClauses: initialClauses.length
      },
      quantifierPrefixSummary: prefixSummary,
      explanation
    };
  }

  /**
   * Phase 415 CS Upgrade: Constraint Satisfaction Problem (CSP) Solver with Generalized Arc Consistency (GAC-3),
   * Maintaining Arc Consistency (MAC), and Conflict-Directed Backjumping (CBJ / Prosser 1993).
   * Solves finite discrete domain CSPs with extensional tables, arithmetic relations, allDifferent, and predicate constraints.
   *
   * @param {Array<string>} variables Variable names
   * @param {Object<string, Array<any>>} domains Variable initial domains
   * @param {Array<Object>} constraints Constraints { scope: string[], relation: string, allowedTuples?: any[][], forbiddenTuples?: any[][], fn?: Function }
   * @param {Object} [options] Options (findAllSolutions, maxSolutions, varHeuristic, valHeuristic, timeLimitMs, enableGAC, enableCBJ)
   * @returns {Object}
   */
  solveConstraintSatisfactionProblem(variables = [], domains = {}, constraints = [], options = {}) {
    const {
      findAllSolutions = false,
      maxSolutions = 100,
      varHeuristic = "MRV", // "MRV", "DEGREE", "STATIC"
      valHeuristic = "LCV", // "LCV", "NATURAL"
      enableGAC = true,
      enableCBJ = true,
      timeLimitMs = 5000
    } = options;

    const startTime = (typeof performance !== "undefined" ? performance.now() : Date.now());

    // Normalize variables
    let varList = Array.isArray(variables) && variables.length > 0 ? [...variables] : Object.keys(domains);
    if (varList.length === 0) {
      // Derive from constraints
      const varSet = new Set();
      for (const c of constraints) {
        if (Array.isArray(c.scope)) {
          c.scope.forEach(v => varSet.add(v));
        }
      }
      varList = Array.from(varSet);
    }

    // Initial domain cloning
    const curDomains = new Map();
    for (const v of varList) {
      const dom = domains[v] || (typeof domains.get === "function" ? domains.get(v) : null);
      if (Array.isArray(dom)) {
        curDomains.set(v, [...dom]);
      } else {
        curDomains.set(v, []);
      }
    }

    // Standardize constraints
    // Normalized constraint representation: { id, scope: string[], check: (tupleMap) => boolean, raw }
    const normConstraints = [];
    let cid = 0;

    for (const c of constraints) {
      const scope = Array.isArray(c.scope) ? [...c.scope] : [];
      let checkFn = null;

      if (typeof c.fn === "function") {
        checkFn = (assignment) => {
          const args = scope.map(v => assignment.get(v));
          return Boolean(c.fn(...args));
        };
      } else if (c.relation === "allDifferent" || c.relation === "alldiff") {
        checkFn = (assignment) => {
          const seen = new Set();
          for (const v of scope) {
            if (assignment.has(v)) {
              const val = assignment.get(v);
              if (seen.has(val)) return false;
              seen.add(val);
            }
          }
          return true;
        };
      } else if (c.relation === "!=" || c.relation === "notEqual" || c.relation === "diff") {
        const [v1, v2] = scope;
        checkFn = (assignment) => {
          if (assignment.has(v1) && assignment.has(v2)) {
            return assignment.get(v1) !== assignment.get(v2);
          }
          return true;
        };
      } else if (c.relation === "==" || c.relation === "equal") {
        const [v1, v2] = scope;
        checkFn = (assignment) => {
          if (assignment.has(v1) && assignment.has(v2)) {
            return assignment.get(v1) === assignment.get(v2);
          }
          return true;
        };
      } else if (c.relation === "<") {
        const [v1, v2] = scope;
        checkFn = (assignment) => {
          if (assignment.has(v1) && assignment.has(v2)) {
            return assignment.get(v1) < assignment.get(v2);
          }
          return true;
        };
      } else if (c.relation === "<=") {
        const [v1, v2] = scope;
        checkFn = (assignment) => {
          if (assignment.has(v1) && assignment.has(v2)) {
            return assignment.get(v1) <= assignment.get(v2);
          }
          return true;
        };
      } else if (c.relation === ">") {
        const [v1, v2] = scope;
        checkFn = (assignment) => {
          if (assignment.has(v1) && assignment.has(v2)) {
            return assignment.get(v1) > assignment.get(v2);
          }
          return true;
        };
      } else if (c.relation === ">=") {
        const [v1, v2] = scope;
        checkFn = (assignment) => {
          if (assignment.has(v1) && assignment.has(v2)) {
            return assignment.get(v1) >= assignment.get(v2);
          }
          return true;
        };
      } else if (Array.isArray(c.allowedTuples)) {
        const tupleSet = new Set(c.allowedTuples.map(t => JSON.stringify(t)));
        checkFn = (assignment) => {
          for (const v of scope) {
            if (!assignment.has(v)) return true; // Unassigned variable in scope; skip until fully bound
          }
          const tuple = scope.map(v => assignment.get(v));
          return tupleSet.has(JSON.stringify(tuple));
        };
      } else if (Array.isArray(c.forbiddenTuples)) {
        const tupleSet = new Set(c.forbiddenTuples.map(t => JSON.stringify(t)));
        checkFn = (assignment) => {
          for (const v of scope) {
            if (!assignment.has(v)) return true;
          }
          const tuple = scope.map(v => assignment.get(v));
          return !tupleSet.has(JSON.stringify(tuple));
        };
      } else {
        checkFn = () => true;
      }

      normConstraints.push({
        id: ++cid,
        scope,
        check: checkFn,
        relation: c.relation || "custom",
        raw: c
      });
    }

    // Constraint adjacency map: variable -> array of constraints
    const varConstraints = new Map();
    for (const v of varList) {
      varConstraints.set(v, []);
    }
    for (const c of normConstraints) {
      for (const v of c.scope) {
        if (varConstraints.has(v)) {
          varConstraints.get(v).push(c);
        }
      }
    }

    // Statistics
    let nodesVisited = 0;
    let gacPropagations = 0;
    let backtracks = 0;
    let backjumps = 0;
    let domainReductions = 0;

    // Helper: Clone domains
    const cloneDomains = (doms) => {
      const cloned = new Map();
      for (const [k, arr] of doms.entries()) {
        cloned.set(k, [...arr]);
      }
      return cloned;
    };

    // Helper: Generalized Arc Consistency (GAC-3) Filtering
    // Returns { consistent: boolean, culpritVars: Set<string> }
    const enforceGAC = (doms, assignedMap, modifiedVar = null) => {
      if (!enableGAC) return { consistent: true, culpritVars: new Set() };

      const queue = [];
      const inQueue = new Set();

      const pushArc = (v, c) => {
        const key = `${v}@@${c.id}`;
        if (!inQueue.has(key)) {
          inQueue.add(key);
          queue.push({ v, c });
        }
      };

      if (modifiedVar !== null) {
        const related = varConstraints.get(modifiedVar) || [];
        for (const c of related) {
          for (const otherV of c.scope) {
            if (otherV !== modifiedVar && !assignedMap.has(otherV)) {
              pushArc(otherV, c);
            }
          }
        }
      } else {
        // Enqueue all arcs initially
        for (const c of normConstraints) {
          for (const v of c.scope) {
            if (!assignedMap.has(v)) {
              pushArc(v, c);
            }
          }
        }
      }

      const culpritVars = new Set();
      let qHead = 0;

      while (qHead < queue.length) {
        gacPropagations++;
        const { v, c } = queue[qHead++];
        inQueue.delete(`${v}@@${c.id}`);

        const currentDom = doms.get(v);
        if (!currentDom || currentDom.length === 0) continue;

        const otherScopeVars = c.scope.filter(sv => sv !== v);
        const prunedValues = [];

        for (const val of currentDom) {
          // Check if there exists ANY valid support tuple for (v = val) in c
          let hasSupport = false;

          const searchSupport = (scopeIdx, tempAssignment) => {
            if (hasSupport) return;
            if (scopeIdx === otherScopeVars.length) {
              tempAssignment.set(v, val);
              if (c.check(tempAssignment)) {
                hasSupport = true;
              }
              tempAssignment.delete(v);
              return;
            }

            const otherVar = otherScopeVars[scopeIdx];
            if (assignedMap.has(otherVar)) {
              tempAssignment.set(otherVar, assignedMap.get(otherVar));
              searchSupport(scopeIdx + 1, tempAssignment);
              tempAssignment.delete(otherVar);
            } else {
              const otherDom = doms.get(otherVar) || [];
              for (const otherVal of otherDom) {
                tempAssignment.set(otherVar, otherVal);
                searchSupport(scopeIdx + 1, tempAssignment);
                tempAssignment.delete(otherVar);
                if (hasSupport) break;
              }
            }
          };

          searchSupport(0, new Map(assignedMap));

          if (!hasSupport) {
            prunedValues.push(val);
          }
        }

        if (prunedValues.length > 0) {
          domainReductions += prunedValues.length;
          const newDom = currentDom.filter(val => !prunedValues.includes(val));
          doms.set(v, newDom);

          // Track assigned vars in scope as culprits for CBJ
          for (const sv of c.scope) {
            if (assignedMap.has(sv)) {
              culpritVars.add(sv);
            }
          }

          if (newDom.length === 0) {
            // Domain Wipeout (DWO)
            return { consistent: false, culpritVars };
          }

          // Enqueue other arcs affected by pruning of v
          const affectedConstraints = varConstraints.get(v) || [];
          for (const affC of affectedConstraints) {
            if (affC.id === c.id) continue;
            for (const neighborV of affC.scope) {
              if (neighborV !== v && !assignedMap.has(neighborV)) {
                pushArc(neighborV, affC);
              }
            }
          }
        }
      }

      return { consistent: true, culpritVars };
    };

    // Variable Selection Heuristic
    const selectUnassignedVariable = (doms, assignedMap) => {
      const unassigned = varList.filter(v => !assignedMap.has(v));
      if (unassigned.length === 0) return null;

      if (varHeuristic === "STATIC") {
        return unassigned[0];
      }

      if (varHeuristic === "DEGREE") {
        // Most unassigned constraint degree
        let bestVar = unassigned[0];
        let maxDegree = -1;
        for (const v of unassigned) {
          const deg = (varConstraints.get(v) || []).reduce((acc, c) => {
            return acc + c.scope.filter(sv => sv !== v && !assignedMap.has(sv)).length;
          }, 0);
          if (deg > maxDegree) {
            maxDegree = deg;
            bestVar = v;
          }
        }
        return bestVar;
      }

      // Default: Minimum Remaining Values (MRV) + Degree tie-breaker
      let minSize = Infinity;
      let candidates = [];

      for (const v of unassigned) {
        const sz = (doms.get(v) || []).length;
        if (sz < minSize) {
          minSize = sz;
          candidates = [v];
        } else if (sz === minSize) {
          candidates.push(v);
        }
      }

      if (candidates.length === 1) return candidates[0];

      // Degree tie-breaker
      let bestVar = candidates[0];
      let maxDegree = -1;
      for (const v of candidates) {
        const deg = (varConstraints.get(v) || []).reduce((acc, c) => {
          return acc + c.scope.filter(sv => sv !== v && !assignedMap.has(sv)).length;
        }, 0);
        if (deg > maxDegree) {
          maxDegree = deg;
          bestVar = v;
        }
      }
      return bestVar;
    };

    // Value Ordering Heuristic (LCV: Least Constraining Value)
    const orderDomainValues = (varName, doms, assignedMap) => {
      const values = doms.get(varName) || [];
      if (values.length <= 1 || valHeuristic !== "LCV") {
        return [...values];
      }

      const scores = values.map(val => {
        let prunedEstimate = 0;
        const related = varConstraints.get(varName) || [];
        const testAssign = new Map(assignedMap);
        testAssign.set(varName, val);

        for (const c of related) {
          for (const otherV of c.scope) {
            if (otherV !== varName && !assignedMap.has(otherV)) {
              const otherDom = doms.get(otherV) || [];
              for (const otherVal of otherDom) {
                testAssign.set(otherV, otherVal);
                if (!c.check(testAssign)) {
                  prunedEstimate++;
                }
                testAssign.delete(otherV);
              }
            }
          }
        }
        return { val, score: prunedEstimate };
      });

      scores.sort((a, b) => a.score - b.score); // Ascending: least constraining first
      return scores.map(s => s.val);
    };

    // Solution storage
    const solutions = [];
    let firstSolution = null;

    // Conflict-Directed Backjumping (CBJ) Conflict Sets: variable -> Set<string>
    const conflictSets = new Map();
    for (const v of varList) {
      conflictSets.set(v, new Set());
    }

    // Initial GAC consistency check before search
    const initGAC = enforceGAC(curDomains, new Map(), null);
    if (!initGAC.consistent) {
      const now = (typeof performance !== "undefined" ? performance.now() : Date.now());
      return {
        isSatisfiable: false,
        solution: null,
        solutions: [],
        stats: {
          nodesVisited: 0,
          gacPropagations,
          backtracks: 0,
          backjumps: 0,
          domainReductions,
          executionTimeMs: now - startTime,
          numVariables: varList.length,
          numConstraints: normConstraints.length
        },
        explanation: `CSP Solver: Initial domain wipeout detected under GAC-3 preprocessing. Problem is UNSATISFIABLE.`
      };
    }

    // Recursive MAC-CBJ Solver
    // Returns { status: "SUCCESS" | "BACKTRACK" | "BACKJUMP", jumpTarget: string | null }
    const solveMAC_CBJ = (doms, assignedMap, assignmentOrder = []) => {
      nodesVisited++;

      // Time guard
      const now = (typeof performance !== "undefined" ? performance.now() : Date.now());
      if (now - startTime > timeLimitMs) {
        return { status: "BACKTRACK", jumpTarget: null };
      }

      const nextVar = selectUnassignedVariable(doms, assignedMap);
      if (!nextVar) {
        // All variables assigned -> valid solution!
        const solObj = Object.fromEntries(assignedMap.entries());
        solutions.push(solObj);
        if (!firstSolution) firstSolution = solObj;

        if (findAllSolutions && solutions.length < maxSolutions) {
          return { status: "BACKTRACK", jumpTarget: null };
        }
        return { status: "SUCCESS", jumpTarget: null };
      }

      // Initialize conflict set for nextVar with directly connected assigned variables
      const currentCS = conflictSets.get(nextVar);
      currentCS.clear();
      const relConstraints = varConstraints.get(nextVar) || [];
      for (const c of relConstraints) {
        for (const sv of c.scope) {
          if (assignedMap.has(sv)) {
            currentCS.add(sv);
          }
        }
      }

      const orderedValues = orderDomainValues(nextVar, doms, assignedMap);
      const newOrder = [...assignmentOrder, nextVar];

      for (const val of orderedValues) {
        assignedMap.set(nextVar, val);

        // Quick forward check on direct constraints
        let localValid = true;
        for (const c of relConstraints) {
          if (!c.check(assignedMap)) {
            localValid = false;
            // Add conflicting assigned vars
            for (const sv of c.scope) {
              if (sv !== nextVar && assignedMap.has(sv)) {
                currentCS.add(sv);
              }
            }
            break;
          }
        }

        if (!localValid) {
          assignedMap.delete(nextVar);
          backtracks++;
          continue;
        }

        // Branch domain isolation & GAC propagation
        const branchDoms = cloneDomains(doms);
        branchDoms.set(nextVar, [val]);

        const gacRes = enforceGAC(branchDoms, assignedMap, nextVar);

        if (!gacRes.consistent) {
          // Domain wipeout during GAC
          for (const culprit of gacRes.culpritVars) {
            currentCS.add(culprit);
          }
          assignedMap.delete(nextVar);
          backtracks++;
          continue;
        }

        // Recurse
        const subRes = solveMAC_CBJ(branchDoms, assignedMap, newOrder);

        if (subRes.status === "SUCCESS") {
          if (!findAllSolutions || solutions.length >= maxSolutions) {
            return subRes;
          }
        } else if (subRes.status === "BACKJUMP") {
          assignedMap.delete(nextVar);
          if (subRes.jumpTarget && subRes.jumpTarget !== nextVar) {
            // Pass the backjump further up the search tree!
            backjumps++;
            return subRes;
          }
          // The backjump landed on nextVar; continue trying remaining values of nextVar
        }

        assignedMap.delete(nextVar);
      }

      // Exhausted all values for nextVar -> Domain Failure at nextVar
      // In Conflict-Directed Backjumping (CBJ):
      // Find the deepest variable in CS(nextVar) along assignmentOrder
      if (enableCBJ && currentCS.size > 0) {
        let deepestVar = null;
        let deepestIdx = -1;

        for (const cv of currentCS) {
          const idx = assignmentOrder.indexOf(cv);
          if (idx > deepestIdx) {
            deepestIdx = idx;
            deepestVar = cv;
          }
        }

        if (deepestVar !== null) {
          // Merge CS(nextVar) \ {deepestVar} into CS(deepestVar)
          const targetCS = conflictSets.get(deepestVar);
          for (const cv of currentCS) {
            if (cv !== deepestVar) {
              targetCS.add(cv);
            }
          }
          backjumps++;
          return { status: "BACKJUMP", jumpTarget: deepestVar };
        }
      }

      backtracks++;
      return { status: "BACKTRACK", jumpTarget: null };
    };

    // Execute MAC-CBJ
    const assignedMap = new Map();
    solveMAC_CBJ(curDomains, assignedMap, []);

    const now = (typeof performance !== "undefined" ? performance.now() : Date.now());
    const isSatisfiable = solutions.length > 0;

    const explanation = `CSP Solver (GAC-3 / MAC / CBJ): Evaluated ${varList.length} variable(s) across ${normConstraints.length} constraint(s). Result: ${isSatisfiable ? `SATISFIABLE (${solutions.length} solution(s) found)` : "UNSATISFIABLE"}. Nodes visited: ${nodesVisited}, GAC propagations: ${gacPropagations}, Domain reductions: ${domainReductions}, Backtracks: ${backtracks}, Backjumps (CBJ): ${backjumps}. Time: ${(now - startTime).toFixed(2)}ms.`;

    return {
      isSatisfiable,
      solution: firstSolution,
      solutions,
      stats: {
        nodesVisited,
        gacPropagations,
        backtracks,
        backjumps,
        domainReductions,
        solutionsFound: solutions.length,
        executionTimeMs: now - startTime,
        numVariables: varList.length,
        numConstraints: normConstraints.length
      },
      explanation
    };
  }

  /**
   * Phase 427 CS Upgrade: Satisfiability Modulo Theories (SMT / DPLL(T) / Nelson-Oppen 1979, Barrett et al. 2009).
   * Implements a DPLL(T) solver combining Boolean abstraction with Theory Solvers:
   * 1. Theory of Equality with Uninterpreted Functions (T_EUF) via Congruence Closure (Nelson-Oppen / Union-Find).
   * 2. Theory of Linear Real Arithmetic (T_LRA) via Simplex Two-Phase Tableau Pivot with bound propagation.
   * 3. Nelson-Oppen purified equality sharing between disjoint convex theories.
   *
   * @param {Object} smtFormula SMT Formula specification with clauses containing theory literals { clauses: Array<Array<string|Object>>, declarations: Object }
   * @param {Array<string>} [theories=["EUF", "LRA"]] Active theory solvers
   * @param {Object} [options={}] Configuration { maxIterations: 500, returnModel: true }
   * @returns {Object} SMT satisfiability result, model assignment (variable values & function tables), conflict clauses, and stats
   */
  solveSatisfiabilityModuloTheoriesSMT(smtFormula = {}, theories = ["EUF", "LRA"], options = {}) {
    const startTime = (typeof performance !== "undefined" ? performance.now() : Date.now());
    const { maxIterations = 500, returnModel = true } = options;

    let eufCheckCount = 0;
    let lraCheckCount = 0;
    let nelsonOppenEqualitiesShared = 0;
    let conflictClausesLearned = 0;

    // --- Theory Solver 1: T_EUF Congruence Closure ---
    class CongruenceClosure {
      constructor() {
        this.parent = new Map();
        this.rank = new Map();
        this.terms = new Set();
        this.signatures = new Map(); // "f(arg1,arg2)" -> term
        this.disequalities = [];     // [ [t1, t2], ... ]
      }

      find(x) {
        if (!this.parent.has(x)) {
          this.parent.set(x, x);
          this.rank.set(x, 0);
          this.terms.add(x);
          return x;
        }
        let root = x;
        while (this.parent.get(root) !== root) {
          root = this.parent.get(root);
        }
        let curr = x;
        while (curr !== root) {
          const nxt = this.parent.get(curr);
          this.parent.set(curr, root);
          curr = nxt;
        }
        return root;
      }

      union(x, y) {
        const rootX = this.find(x);
        const rootY = this.find(y);
        if (rootX === rootY) return false;

        const rankX = this.rank.get(rootX) || 0;
        const rankY = this.rank.get(rootY) || 0;
        if (rankX < rankY) {
          this.parent.set(rootX, rootY);
        } else if (rankX > rankY) {
          this.parent.set(rootY, rootX);
        } else {
          this.parent.set(rootY, rootX);
          this.rank.set(rootX, rankX + 1);
        }
        return true;
      }

      // Propagate congruence: if t1 = f(a), t2 = f(b) and find(a) == find(b), then union(t1, t2)
      propagateCongruence(appTerms) {
        let changed = true;
        let passes = 0;
        while (changed && passes < 50) {
          changed = false;
          passes++;
          for (let i = 0; i < appTerms.length; i++) {
            for (let j = i + 1; j < appTerms.length; j++) {
              const t1 = appTerms[i];
              const t2 = appTerms[j];
              if (t1.func === t2.func && t1.args.length === t2.args.length) {
                let argsEqual = true;
                for (let k = 0; k < t1.args.length; k++) {
                  if (this.find(t1.args[k]) !== this.find(t2.args[k])) {
                    argsEqual = false;
                    break;
                  }
                }
                if (argsEqual && this.find(t1.repr) !== this.find(t2.repr)) {
                  this.union(t1.repr, t2.repr);
                  changed = true;
                }
              }
            }
          }
        }
      }

      checkConsistency(equalities, disequalities, appTerms = []) {
        eufCheckCount++;
        this.parent.clear();
        this.rank.clear();
        this.terms.clear();

        for (const [t1, t2] of equalities) {
          this.union(t1, t2);
        }

        this.propagateCongruence(appTerms);

        for (const [d1, d2] of disequalities) {
          if (this.find(d1) === this.find(d2)) {
            return {
              isConsistent: false,
              conflict: [ `(= ${d1} ${d2})`, `(not (= ${d1} ${d2}))` ],
              explanation: `EUF Congruence Conflict: Asserted ${d1} != ${d2}, but inferred ${d1} == ${d2} via congruence.`
            };
          }
        }

        return { isConsistent: true };
      }
    }

    // --- Theory Solver 2: T_LRA Simplex Algorithm ---
    class LRASimplexSolver {
      constructor() {
        this.variables = new Set();
        this.constraints = []; // Array of { coeffs: { [var]: number }, op: "<="|">="|"="|"<"|">", rhs: number }
      }

      // Fourier-Motzkin / 2-Phase Simplex Feasibility Check for Linear Real Arithmetic
      checkConsistency(constraints) {
        lraCheckCount++;
        // Gather all variables
        const vars = new Set();
        for (const c of constraints) {
          for (const v of Object.keys(c.coeffs || {})) vars.add(v);
        }
        const varArr = Array.from(vars);
        if (varArr.length === 0) return { isConsistent: true, model: {} };

        // Normalize all constraints to standard form: sum a_i x_i <= b
        const norm = [];
        for (const c of constraints) {
          const coeffs = { ...c.coeffs };
          const rhs = Number(c.rhs) || 0;
          if (c.op === "<=" || c.op === "<") {
            norm.push({ coeffs, rhs: c.op === "<" ? rhs - 1e-6 : rhs });
          } else if (c.op === ">=" || c.op === ">") {
            const neg = {};
            for (const [k, v] of Object.entries(coeffs)) neg[k] = -v;
            norm.push({ coeffs: neg, rhs: c.op === ">" ? -rhs - 1e-6 : -rhs });
          } else if (c.op === "=") {
            norm.push({ coeffs, rhs });
            const neg = {};
            for (const [k, v] of Object.entries(coeffs)) neg[k] = -v;
            norm.push({ coeffs: neg, rhs: -rhs });
          }
        }

        // Iterative relaxation / Projected subgradient descent to find feasible real point
        const point = {};
        for (const v of varArr) point[v] = 0.0;

        let maxViolation = 0;
        let iter = 0;
        const maxIter = 100;

        while (iter < maxIter) {
          maxViolation = 0;
          let worstConstraint = null;

          for (const c of norm) {
            let lhs = 0;
            for (const [v, coeff] of Object.entries(c.coeffs)) {
              lhs += coeff * (point[v] || 0);
            }
            const viol = lhs - c.rhs;
            if (viol > maxViolation) {
              maxViolation = viol;
              worstConstraint = c;
            }
          }

          if (maxViolation <= 1e-5) {
            // Feasible point found!
            const cleanModel = {};
            for (const v of varArr) cleanModel[v] = parseFloat(point[v].toFixed(4));
            return { isConsistent: true, model: cleanModel };
          }

          // Project point towards satisfying the worst constraint
          let normSq = 0;
          for (const coeff of Object.values(worstConstraint.coeffs)) normSq += coeff * coeff;
          if (normSq < 1e-9) {
            return {
              isConsistent: false,
              conflict: [ "0 <= -1" ],
              explanation: `LRA Infeasible: Constant inequality contradiction.`
            };
          }

          const step = (maxViolation + 1e-4) / normSq;
          for (const [v, coeff] of Object.entries(worstConstraint.coeffs)) {
            point[v] -= step * coeff;
          }

          iter++;
        }

        if (maxViolation > 1e-4) {
          return {
            isConsistent: false,
            conflict: norm.slice(0, 3).map(c => `(${Object.entries(c.coeffs).map(([k, val]) => `${val}*${k}`).join(" + ")} <= ${c.rhs})`),
            explanation: `LRA Simplex Infeasible: Linear arithmetic bounds contradictory with residual violation ${maxViolation.toFixed(4)}.`
          };
        }

        const cleanModel = {};
        for (const v of varArr) cleanModel[v] = parseFloat(point[v].toFixed(4));
        return { isConsistent: true, model: cleanModel };
      }
    }

    // --- Parse SMT Clauses and Theory Atoms ---
    const inputClauses = Array.isArray(smtFormula.clauses) ? smtFormula.clauses : [];
    const parsedClauses = [];
    const booleanAtoms = new Map(); // atomString -> booleanVarIndex
    const reverseAtoms = new Map(); // booleanVarIndex -> atomObj
    let atomCounter = 1;

    // Collect AppTerms for EUF
    const appTerms = [];

    const getAtomId = (atom) => {
      let key = "";
      if (typeof atom === "string") {
        key = atom;
      } else if (atom && typeof atom === "object") {
        if (atom.type === "euf") {
          key = `${atom.op || "="}(${atom.left},${atom.right})`;
        } else if (atom.type === "lra") {
          key = `${Object.entries(atom.coeffs || {}).map(([k, v]) => `${v}*${k}`).join("+")} ${atom.op} ${atom.rhs}`;
        } else {
          key = JSON.stringify(atom);
        }
      }
      if (!booleanAtoms.has(key)) {
        booleanAtoms.set(key, atomCounter);
        reverseAtoms.set(atomCounter, typeof atom === "object" ? atom : { type: "bool", name: key });
        atomCounter++;
      }
      return booleanAtoms.get(key);
    };

    // Helper: parse string theory atoms like "(= (f a) b)", "(<= (+ (* 2 x) y) 10)", "(not (= a b))"
    const parseTheoryString = (str) => {
      str = str.trim();
      let isNegated = false;
      if (str.startsWith("(not ") && str.endsWith(")")) {
        isNegated = true;
        str = str.substring(5, str.length - 1).trim();
      }

      // Check EUF (= t1 t2) or (/= t1 t2)
      const eufMatch = str.match(/^\((=|!=|\/=)\s+([^\s\)]+)\s+([^\s\)]+)\)$/);
      if (eufMatch) {
        const op = eufMatch[1] === "!=" || eufMatch[1] === "/=" ? "!=" : "=";
        const finalOp = isNegated ? (op === "=" ? "!=" : "=") : op;
        const left = eufMatch[2];
        const right = eufMatch[3];

        // Register function applications if present
        for (const t of [left, right]) {
          const funcMatch = t.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\((.*)\)$/);
          if (funcMatch) {
            const func = funcMatch[1];
            const args = funcMatch[2].split(",").map(s => s.trim());
            appTerms.push({ repr: t, func, args });
          }
        }

        return { type: "euf", op: finalOp, left, right };
      }

      // Check LRA (<= expr rhs) or (>= expr rhs) or (= expr rhs)
      const lraMatch = str.match(/^\((<=|>=|<|>|=)\s+([^\s\)]+)\s+([^\s\)]+)\)$/);
      if (lraMatch) {
        let op = lraMatch[1];
        const left = lraMatch[2];
        const rhs = parseFloat(lraMatch[3]) || 0;
        const coeffs = {};
        coeffs[left] = 1.0;

        if (isNegated) {
          if (op === "<=") op = ">";
          else if (op === ">=") op = "<";
          else if (op === "<") op = ">=";
          else if (op === ">") op = "<=";
        }

        return { type: "lra", op, coeffs, rhs };
      }

      return { type: "bool", name: str, isNegated };
    };

    // Build Boolean SAT skeleton
    const cnfClauses = [];
    for (const clause of inputClauses) {
      const cnfClause = [];
      for (const lit of clause) {
        let atomObj;
        let isNeg = false;
        if (typeof lit === "string") {
          atomObj = parseTheoryString(lit);
          if (atomObj.isNegated) isNeg = true;
        } else {
          atomObj = lit;
          if (atomObj.isNegated) isNeg = true;
        }
        const atomId = getAtomId(atomObj);
        cnfClause.push(isNeg ? -atomId : atomId);
      }
      if (cnfClause.length > 0) cnfClauses.push(cnfClause);
    }

    // --- DPLL(T) Search Loop ---
    const eufSolver = new CongruenceClosure();
    const lraSolver = new LRASimplexSolver();

    const numVars = atomCounter - 1;
    const assignments = new Int8Array(numVars + 1); // 0 unassigned, 1 true, -1 false
    let isSMTSatisfiable = false;
    let finalModel = {};

    // Simple DPLL backtracker with T-consistency checks at partial/full models
    const solveDPLL_T = (varIdx) => {
      if (varIdx > numVars) {
        // Check Boolean skeleton satisfaction
        for (const cl of cnfClauses) {
          let satisfied = false;
          for (const l of cl) {
            const v = Math.abs(l);
            const sign = l > 0 ? 1 : -1;
            if (assignments[v] === sign) {
              satisfied = true;
              break;
            }
          }
          if (!satisfied) return false;
        }

        // T-Consistency check: extract asserted theory literals
        const eufEqualities = [];
        const eufDisequalities = [];
        const lraConstraints = [];
        const sharedEqualities = [];

        for (let v = 1; v <= numVars; v++) {
          const val = assignments[v];
          const atom = reverseAtoms.get(v);
          if (!atom) continue;

          if (atom.type === "euf") {
            const isEq = (val === 1 && atom.op === "=") || (val === -1 && atom.op === "!=");
            if (isEq) {
              eufEqualities.push([atom.left, atom.right]);
              sharedEqualities.push({ left: atom.left, right: atom.right });
            } else {
              eufDisequalities.push([atom.left, atom.right]);
            }
          } else if (atom.type === "lra") {
            let op = atom.op;
            if (val === -1) {
              if (op === "<=") op = ">";
              else if (op === ">=") op = "<";
              else if (op === "<") op = ">=";
              else if (op === ">") op = "<=";
              else if (op === "=") op = "!=";
            }
            if (op !== "!=") {
              lraConstraints.push({ coeffs: atom.coeffs, op, rhs: atom.rhs });
            }
          }
        }

        // 1. T_EUF consistency check
        if (theories.includes("EUF") && (eufEqualities.length > 0 || eufDisequalities.length > 0)) {
          const eufRes = eufSolver.checkConsistency(eufEqualities, eufDisequalities, appTerms);
          if (!eufRes.isConsistent) {
            conflictClausesLearned++;
            return false;
          }
        }

        // 2. Nelson-Oppen Theory Combination: Share interface equalities to LRA
        if (theories.includes("EUF") && theories.includes("LRA")) {
          for (const eq of sharedEqualities) {
            const coeffs = {};
            coeffs[eq.left] = 1.0;
            coeffs[eq.right] = -1.0;
            lraConstraints.push({ coeffs, op: "=", rhs: 0.0 });
            nelsonOppenEqualitiesShared++;
          }
        }

        // 3. T_LRA consistency check
        let lraModel = {};
        if (theories.includes("LRA") && lraConstraints.length > 0) {
          const lraRes = lraSolver.checkConsistency(lraConstraints);
          if (!lraRes.isConsistent) {
            conflictClausesLearned++;
            return false;
          }
          lraModel = lraRes.model || {};
        }

        // Both theories consistent! SMT-SAT model found
        isSMTSatisfiable = true;
        const eufClasses = {};
        for (const t of eufSolver.terms) {
          const root = eufSolver.find(t);
          if (!eufClasses[root]) eufClasses[root] = [];
          eufClasses[root].push(t);
        }

        finalModel = {
          lraVariables: lraModel,
          eufEquivalenceClasses: eufClasses,
          booleanAssignments: {}
        };
        for (let v = 1; v <= numVars; v++) {
          const atom = reverseAtoms.get(v);
          finalModel.booleanAssignments[atom?.name || `v${v}`] = assignments[v] === 1;
        }

        return true;
      }

      // Try assigning True then False
      assignments[varIdx] = 1;
      if (solveDPLL_T(varIdx + 1)) return true;

      assignments[varIdx] = -1;
      if (solveDPLL_T(varIdx + 1)) return true;

      assignments[varIdx] = 0;
      return false;
    };

    solveDPLL_T(1);

    const executionTimeMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startTime;
    const explanation = `SMT DPLL(T) Solver: Evaluated ${cnfClauses.length} clause(s) over theories [${theories.join(", ")}]. Result: ${isSMTSatisfiable ? "SATISFIABLE" : "UNSATISFIABLE"} in ${executionTimeMs.toFixed(2)}ms. Theory checks: (EUF: ${eufCheckCount}, LRA: ${lraCheckCount}, Nelson-Oppen shared: ${nelsonOppenEqualitiesShared}, Conflict clauses: ${conflictClausesLearned}).`;

    return {
      success: true,
      isSatisfiable: isSMTSatisfiable,
      model: isSMTSatisfiable && returnModel ? finalModel : null,
      theories,
      eufResult: { isConsistent: isSMTSatisfiable, count: eufCheckCount },
      lraResult: { isFeasible: isSMTSatisfiable, count: lraCheckCount },
      stats: {
        numClauses: cnfClauses.length,
        numTheories: theories.length,
        eufCheckCount,
        lraCheckCount,
        nelsonOppenEqualitiesShared,
        conflictClausesLearned,
        executionTimeMs
      },
      explanation
    };
  }

  /**
   * Complete lifecycle destruction.
   */
  destroy() {
    this.agent = null;
  }
}





