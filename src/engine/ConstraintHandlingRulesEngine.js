import { ErrorHandler } from "../utils/ErrorHandler.js";
import { bus } from "../bus.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";

/**
 * ConstraintHandlingRulesEngine (Phase 429)
 *
 * Implements declarative, concurrent Constraint Handling Rules (CHR / Thom Frühwirth 1998, 2009; Duck et al. 2004).
 * Supports the refined operational semantics (\omega_r):
 * 1. Simplification Rules:   H_1, ..., H_n <=> Guard | B_1, ..., B_m
 * 2. Propagation Rules:      H_1, ..., H_n ==> Guard | B_1, ..., B_m
 * 3. Simpagation Rules:      H_1..H_l \ H_{l+1}..H_n <=> Guard | B_1, ..., B_m
 *
 * Features multi-headed constraint matching, first-order variable unification,
 * guard evaluation, propagation history tracking (preventing infinite loops),
 * and confluent fixed-point constraint store resolution.
 */
export class ConstraintHandlingRulesEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.nextConstraintId = 1;
  }

  /**
   * Parses a constraint string into structured { name, args } representation.
   * e.g., "leq(a, b)" -> { name: "leq", args: ["a", "b"] }
   * or "prime(7)" -> { name: "prime", args: [7] }
   * @param {string|Object} item
   * @returns {{ name: string, args: Array<any> }}
   */
  parseConstraint(item) {
    if (typeof item === "object" && item !== null && item.name && Array.isArray(item.args)) {
      return { name: String(item.name).trim(), args: [...item.args] };
    }
    const raw = String(item).trim();
    const match = raw.match(/^([a-zA-Z0-9_]+)\s*\((.*)\)$/);
    if (match) {
      const name = match[1].trim();
      const rawArgs = match[2].trim();
      if (!rawArgs) return { name, args: [] };
      const args = rawArgs.split(",").map(a => {
        const trimmed = a.trim();
        if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
        if (trimmed === "true") return true;
        if (trimmed === "false") return false;
        return trimmed;
      });
      return { name, args };
    }
    return { name: raw, args: [] };
  }

  /**
   * Formats a constraint object back into string notation.
   * @param {{ name: string, args: Array<any> }} c
   * @returns {string}
   */
  formatConstraint(c) {
    if (!c) return "";
    if (c.args && c.args.length > 0) {
      return `${c.name}(${c.args.join(", ")})`;
    }
    return c.name;
  }

  /**
   * Checks if an argument is a logic variable (starts with uppercase or '?').
   * @param {any} val
   * @returns {boolean}
   */
  isVariable(val) {
    if (typeof val !== "string") return false;
    return /^[A-Z_]/.test(val) || val.startsWith("?");
  }

  /**
   * Unifies a list of head constraint patterns against a list of candidate store constraints.
   * @param {Array<{ name: string, args: Array<any> }>} headPatterns
   * @param {Array<{ id: number, name: string, args: Array<any> }>} candidates
   * @returns {Object|null} Variable bindings map or null if unification fails
   */
  unifyHeads(headPatterns, candidates) {
    if (headPatterns.length !== candidates.length) return null;
    const bindings = {};

    for (let i = 0; i < headPatterns.length; i++) {
      const pat = headPatterns[i];
      const cand = candidates[i];
      if (pat.name !== cand.name || pat.args.length !== cand.args.length) {
        return null;
      }
      for (let j = 0; j < pat.args.length; j++) {
        const patArg = pat.args[j];
        const candArg = cand.args[j];

        if (this.isVariable(patArg)) {
          if (patArg in bindings) {
            if (bindings[patArg] !== candArg) return null;
          } else {
            bindings[patArg] = candArg;
          }
        } else {
          if (patArg !== candArg) return null;
        }
      }
    }

    return bindings;
  }

  /**
   * Evaluates a rule guard under given variable bindings.
   * @param {Function|string} guard
   * @param {Object} bindings
   * @returns {boolean}
   */
  evalGuard(guard, bindings) {
    if (!guard || guard === true || guard === "true") return true;
    if (typeof guard === "function") {
      try {
        return Boolean(guard(bindings));
      } catch (err) {
        return false;
      }
    }
    if (typeof guard === "string") {
      // Evaluate basic guards like "X !== Y", "X < Y", "X % Y === 0"
      try {
        const keys = Object.keys(bindings);
        const vals = Object.values(bindings);
        const fn = new Function(...keys, `return Boolean(${guard});`);
        return Boolean(fn(...vals));
      } catch (err) {
        return false;
      }
    }
    return true;
  }

  /**
   * Substitutes variable bindings into a constraint pattern.
   * @param {{ name: string, args: Array<any> }} pat
   * @param {Object} bindings
   * @returns {{ name: string, args: Array<any> }}
   */
  instantiatePattern(pat, bindings) {
    const instantiatedArgs = pat.args.map(arg => {
      if (this.isVariable(arg) && arg in bindings) {
        return bindings[arg];
      }
      // If the arg is an expression string containing variables, evaluate if possible
      if (typeof arg === "string" && Object.keys(bindings).some(k => arg.includes(k))) {
        try {
          const keys = Object.keys(bindings);
          const vals = Object.values(bindings);
          const fn = new Function(...keys, `return (${arg});`);
          return fn(...vals);
        } catch (e) {
          return arg;
        }
      }
      return arg;
    });
    return { name: pat.name, args: instantiatedArgs };
  }

  /**
   * Normalizes a raw CHR rule into canonical structure.
   * @param {Object|string} rawRule
   * @returns {Object}
   */
  normalizeRule(rawRule) {
    if (typeof rawRule === "string") {
      // Parse string representation: "name @ heads <=> guard | body."
      let str = rawRule.trim().replace(/\.$/, "");
      let name = `rule_${Math.random().toString(36).substr(2, 6)}`;
      if (str.includes("@")) {
        const parts = str.split("@");
        name = parts[0].trim();
        str = parts.slice(1).join("@").trim();
      }

      let type = "simplification";
      let headStr = "";
      let restStr = "";

      if (str.includes("<=>")) {
        const parts = str.split("<=>");
        headStr = parts[0].trim();
        restStr = parts.slice(1).join("<=>").trim();
        if (headStr.includes("\\")) {
          type = "simpagation";
        } else {
          type = "simplification";
        }
      } else if (str.includes("==>")) {
        type = "propagation";
        const parts = str.split("==>");
        headStr = parts[0].trim();
        restStr = parts.slice(1).join("==>").trim();
      }

      let guard = null;
      let bodyStr = restStr;
      if (restStr.includes("|")) {
        const p = restStr.split("|");
        guard = p[0].trim();
        bodyStr = p.slice(1).join("|").trim();
      }

      const parseConstraintList = (s) => {
        if (!s || s === "true") return [];
        return s.split(/\s*,\s*(?![^()]*\))/).filter(Boolean).map(item => this.parseConstraint(item));
      };

      const body = parseConstraintList(bodyStr);

      if (type === "simpagation") {
        const simParts = headStr.split("\\");
        const keptHeads = parseConstraintList(simParts[0].trim());
        const removedHeads = parseConstraintList(simParts[1].trim());
        return { name, type, keptHeads, removedHeads, guard, body };
      } else {
        const heads = parseConstraintList(headStr);
        return { name, type, heads, guard, body };
      }
    }

    // Object rule format
    const name = rawRule.name || `chr_${Math.random().toString(36).substr(2, 6)}`;
    const type = rawRule.type || (rawRule.removedHeads ? "simpagation" : "simplification");
    const guard = rawRule.guard || null;
    const body = (rawRule.body || []).map(b => this.parseConstraint(b));

    if (type === "simpagation") {
      const keptHeads = (rawRule.keptHeads || []).map(h => this.parseConstraint(h));
      const removedHeads = (rawRule.removedHeads || []).map(h => this.parseConstraint(h));
      return { name, type, keptHeads, removedHeads, guard, body };
    } else {
      const heads = (rawRule.heads || []).map(h => this.parseConstraint(h));
      return { name, type, heads, guard, body };
    }
  }

  /**
   * Solves a constraint store to a confluent fixed point using Constraint Handling Rules (CHR).
   *
   * @param {Array<Object|string>} chrRules List of CHR rules (simplification, propagation, simpagation)
   * @param {Array<Object|string>} initialConstraintStore Initial set of constraints
   * @param {Object} [options] Hyperparameters (maxIterations, debug)
   * @returns {Object} Final constraint store, derivation history, fired rule counts, and explanation
   */
  solveConstraintHandlingRulesCHR(chrRules = [], initialConstraintStore = [], options = {}) {
    const startTime = (typeof performance !== "undefined" ? performance.now() : Date.now());
    const maxIterations = typeof options.maxIterations === "number" ? options.maxIterations : 500;
    const rules = chrRules
      .map(r => this.normalizeRule(r))
      // Standard CHR priority: Simplification & Simpagation take precedence over Propagation
      .sort((a, b) => (a.type === "propagation" ? 1 : 0) - (b.type === "propagation" ? 1 : 0));

    // Initialize Constraint Store
    let currentStore = [];
    let idCounter = 1;

    for (const raw of initialConstraintStore) {
      const parsed = this.parseConstraint(raw);
      currentStore.push({
        id: idCounter++,
        name: parsed.name,
        args: parsed.args,
        active: true
      });
    }

    // Propagation History: prevents re-propagation of the same tuple of constraint IDs
    // Set of "ruleName:id1,id2,..."
    const propagationHistory = new Set();
    const trace = [];
    const ruleFiringCounts = {};

    let step = 0;
    let storeChanged = true;

    const addConstraintToStore = (instantiated) => {
      // Check if an identical active constraint already exists in the store (Set semantics)
      const existing = currentStore.find(c =>
        c.active &&
        c.name === instantiated.name &&
        c.args.length === instantiated.args.length &&
        c.args.every((a, idx) => a === instantiated.args[idx])
      );
      if (existing) {
        return null; // Already present, no new constraint added
      }
      const newC = {
        id: idCounter++,
        name: instantiated.name,
        args: instantiated.args,
        active: true
      };
      currentStore.push(newC);
      return newC;
    };

    while (storeChanged && step < maxIterations) {
      storeChanged = false;
      step++;

      // Active constraints in the store indexed by functor/arity for O(1) candidate lookup
      const storeIndex = this._buildFunctorIndex(currentStore);

      // Try firing rules in order
      for (const rule of rules) {
        if (rule.type === "simpagation") {
          const allHeadPatterns = [...rule.keptHeads, ...rule.removedHeads];
          const matches = this._findMatchingHeadTuples(allHeadPatterns, storeIndex);

          let ruleFired = false;

          for (const match of matches) {
            const candidateTuple = match.tuple;
            const bindings = match.bindings;

            // Check propagation history if rule has no removed heads (pure propagation case)
            const tupleIds = candidateTuple.map(c => c.id).sort((a, b) => a - b).join(",");
            const histKey = `${rule.name}:${tupleIds}`;

            if (this.evalGuard(rule.guard, bindings)) {
              if (rule.removedHeads.length === 0 && propagationHistory.has(histKey)) {
                continue;
              }

              // Fire Simpagation Rule
              ruleFiringCounts[rule.name] = (ruleFiringCounts[rule.name] || 0) + 1;
              const removedCandidates = candidateTuple.slice(rule.keptHeads.length);
              for (const rem of removedCandidates) {
                rem.active = false;
              }

              if (rule.removedHeads.length === 0) {
                propagationHistory.add(histKey);
              }

              // Assert body constraints
              const newConstraints = [];
              for (const bodyPat of rule.body) {
                const instantiated = this.instantiatePattern(bodyPat, bindings);
                const added = addConstraintToStore(instantiated);
                if (added) newConstraints.push(added);
              }

              trace.push({
                step,
                rule: rule.name,
                type: "simpagation",
                matched: candidateTuple.map(c => this.formatConstraint(c)),
                removed: removedCandidates.map(c => this.formatConstraint(c)),
                added: newConstraints.map(c => this.formatConstraint(c)),
                bindings
              });

              if (removedCandidates.length > 0 || newConstraints.length > 0) {
                storeChanged = true;
              }
              ruleFired = true;
              break;
            }
          }

          if (ruleFired) break; // Re-evaluate store from beginning

        } else if (rule.type === "simplification") {
          const matches = this._findMatchingHeadTuples(rule.heads, storeIndex);

          let ruleFired = false;

          for (const match of matches) {
            const candidateTuple = match.tuple;
            const bindings = match.bindings;

            if (this.evalGuard(rule.guard, bindings)) {
              // Fire Simplification Rule: remove matched constraints
              ruleFiringCounts[rule.name] = (ruleFiringCounts[rule.name] || 0) + 1;
              for (const cand of candidateTuple) {
                cand.active = false;
              }

              // Assert body constraints
              const newConstraints = [];
              for (const bodyPat of rule.body) {
                const instantiated = this.instantiatePattern(bodyPat, bindings);
                const added = addConstraintToStore(instantiated);
                if (added) newConstraints.push(added);
              }

              trace.push({
                step,
                rule: rule.name,
                type: "simplification",
                removed: candidateTuple.map(c => this.formatConstraint(c)),
                added: newConstraints.map(c => this.formatConstraint(c)),
                bindings
              });

              storeChanged = true;
              ruleFired = true;
              break;
            }
          }

          if (ruleFired) break;

        } else if (rule.type === "propagation") {
          const matches = this._findMatchingHeadTuples(rule.heads, storeIndex);

          let ruleFired = false;

          for (const match of matches) {
            const candidateTuple = match.tuple;
            const bindings = match.bindings;

            const tupleIds = candidateTuple.map(c => c.id).sort((a, b) => a - b).join(",");
            const histKey = `${rule.name}:${tupleIds}`;
            if (propagationHistory.has(histKey)) continue;

            if (this.evalGuard(rule.guard, bindings)) {
              // Fire Propagation Rule
              propagationHistory.add(histKey);

              // Assert body constraints without removing matched constraints
              const newConstraints = [];
              for (const bodyPat of rule.body) {
                const instantiated = this.instantiatePattern(bodyPat, bindings);
                const added = addConstraintToStore(instantiated);
                if (added) newConstraints.push(added);
              }

              if (newConstraints.length === 0) {
                // All consequences already present in constraint store, continue searching
                continue;
              }

              ruleFiringCounts[rule.name] = (ruleFiringCounts[rule.name] || 0) + 1;
              trace.push({
                step,
                rule: rule.name,
                type: "propagation",
                matched: candidateTuple.map(c => this.formatConstraint(c)),
                added: newConstraints.map(c => this.formatConstraint(c)),
                bindings
              });

              storeChanged = true;
              ruleFired = true;
              break;
            }
          }

          if (ruleFired) break;
        }
      }
    }

    const finalActiveConstraints = currentStore.filter(c => c.active);
    const finalFormatted = finalActiveConstraints.map(c => this.formatConstraint(c));
    const executionTimeMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startTime;

    const resolutionSentence = `CHR Constraint Resolution: Solved to ${step < maxIterations ? "confluent fixed-point quiescence" : "iteration budget"} in ${step} derivation step(s). Active store: [${finalFormatted.join(", ") || "empty"}].`;

    if (this.agent?.graph) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        resolutionSentence,
        this.agent.graph,
        { blf: 0.95, chrResolution: true }
      );
    }

    const explanation = `Constraint Handling Rules (CHR): Solved to ${step < maxIterations ? "confluent fixed-point quiescence" : "iteration budget"} in ${step} derivation step(s) and ${executionTimeMs.toFixed(2)}ms. Fired ${Object.values(ruleFiringCounts).reduce((a, b) => a + b, 0)} rule application(s) across [${Object.keys(ruleFiringCounts).join(", ") || "none"}]. Final constraint store contains ${finalActiveConstraints.length} active constraint(s): [${finalFormatted.join(", ")}].`;

    return {
      success: true,
      quiescence: !storeChanged && step < maxIterations,
      totalSteps: step,
      finalStore: finalActiveConstraints.map(c => ({ id: c.id, name: c.name, args: c.args, formatted: this.formatConstraint(c) })),
      finalConstraintStore: finalActiveConstraints.map(c => ({ id: c.id, name: c.name, args: c.args, formatted: this.formatConstraint(c) })),
      finalConstraintsFormatted: finalFormatted,
      ruleFiringCounts,
      trace,
      executionTimeMs,
      explanation,
      resolutionSentence
    };
  }

  /**
   * Builds an indexed map of active constraints keyed by "name/arity".
   * Provides O(1) candidate lookup by functor and arity.
   * @param {Array<Object>} store
   * @returns {Map<string, Array<Object>>}
   */
  _buildFunctorIndex(store) {
    const index = new Map();
    for (let i = 0; i < store.length; i++) {
      const c = store[i];
      if (!c.active) continue;
      const key = `${c.name}/${c.args.length}`;
      let bucket = index.get(key);
      if (!bucket) {
        bucket = [];
        index.set(key, bucket);
      }
      bucket.push(c);
    }
    return index;
  }

  /**
   * Backtracking Indexed Head Search with early variable consistency pruning.
   * Eliminates O(N^k) brute-force permutation explosions by filtering candidates by functor/arity
   * and pruning incompatible variable assignments before deeper recursion.
   * @param {Array<{ name: string, args: Array<any> }>} headPatterns
   * @param {Map<string, Array<Object>>} storeIndex
   * @returns {Array<{ tuple: Array<Object>, bindings: Object }>}
   */
  _findMatchingHeadTuples(headPatterns, storeIndex) {
    if (!headPatterns || headPatterns.length === 0) return [];

    const results = [];
    const usedIds = new Set();

    const backtrack = (headIdx, currentTuple, currentBindings) => {
      if (headIdx === headPatterns.length) {
        results.push({ tuple: [...currentTuple], bindings: { ...currentBindings } });
        return;
      }

      const pat = headPatterns[headIdx];
      const key = `${pat.name}/${pat.args.length}`;
      const candidates = storeIndex.get(key);
      if (!candidates || candidates.length === 0) return;

      for (let i = 0; i < candidates.length; i++) {
        const cand = candidates[i];
        if (!cand.active || usedIds.has(cand.id)) continue;

        // Try unifying pat against cand with currentBindings
        let compatible = true;
        const newBindings = { ...currentBindings };

        for (let j = 0; j < pat.args.length; j++) {
          const pArg = pat.args[j];
          const cArg = cand.args[j];
          if (this.isVariable(pArg)) {
            if (pArg in newBindings) {
              if (newBindings[pArg] !== cArg) {
                compatible = false;
                break;
              }
            } else {
              newBindings[pArg] = cArg;
            }
          } else {
            if (pArg !== cArg) {
              compatible = false;
              break;
            }
          }
        }

        if (compatible) {
          usedIds.add(cand.id);
          currentTuple.push(cand);
          backtrack(headIdx + 1, currentTuple, newBindings);
          currentTuple.pop();
          usedIds.delete(cand.id);
        }
      }
    };

    backtrack(0, [], {});
    return results;
  }

  /**
   * Helper: Generates k-permutations of array elements without replacement.
   * @private
   */
  _getPermutations(arr, k) {
    if (k === 0) return [[]];
    if (arr.length === 0) return [];
    if (k === 1) return arr.map(el => [el]);

    const result = [];
    for (let i = 0; i < arr.length; i++) {
      const current = arr[i];
      const remaining = arr.slice(0, i).concat(arr.slice(i + 1));
      const subPerms = this._getPermutations(remaining, k - 1);
      for (const sub of subPerms) {
        result.push([current, ...sub]);
      }
    }
    return result;
  }

  destroy() {
    this.agent = null;
  }
}
