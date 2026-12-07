import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";

/**
 * BitwiseFormalConceptAnalysis.js
 * 
 * Phase 433 CS Upgrade: Fast Bitwise Formal Concept Analysis (FCA) & Galois Subconcept Lattice
 * (Ganter & Wille 1999, Kuznetsov 2004, Guigues & Duquenne 1986).
 * 
 * Implements Galois connection closure operators (·)' on bitsets, Ganter's NextClosure algorithm,
 * Concept Lattice Hasse diagram construction, and the minimal non-redundant Duquenne-Guigues canonical
 * implication basis for rigorous mathematical ontology abstraction and concept synthesis.
 */

export class BitwiseFormalConceptAnalysis {
  constructor(agent = null) {
    this.agent = agent;
  }

  /**
   * Solves Formal Concept Analysis on a formal context (Objects G, Attributes M, Relation I).
   * 
   * @param {Object} formalContext { objects: string[], attributes: string[], incidence: boolean[][] | number[][] | Object }
   * @param {Object} options Configuration parameters (computeImplicationBasis, maxConcepts, etc.)
   * @returns {Object} Complete Concept Lattice (concepts, Hasse diagram links, top/bottom concepts, Duquenne-Guigues basis)
   */
  solveFormalConceptAnalysisFCA(formalContext = {}, options = {}) {
    const startTime = typeof performance !== "undefined" ? performance.now() : Date.now();
    const {
      computeImplicationBasis = true,
      maxConcepts = 500
    } = options;

    // 1. Parse objects G and attributes M
    const objects = formalContext.objects || Object.keys(formalContext.incidence || {});
    const attributes = formalContext.attributes || [];
    const numObjects = objects.length;
    let numAttributes = attributes.length;

    if (numObjects === 0) {
      return {
        success: false,
        error: "Formal context must contain at least 1 object",
        concepts: []
      };
    }

    // Auto-discover attributes if incidence is an object map of attribute lists
    if (numAttributes === 0 && formalContext.incidence && typeof formalContext.incidence === "object") {
      const attrSet = new Set();
      for (const [_, attrs] of Object.entries(formalContext.incidence)) {
        if (Array.isArray(attrs)) {
          attrs.forEach(a => attrSet.add(a));
        }
      }
      attributes.push(...Array.from(attrSet));
      numAttributes = attributes.length;
    }

    if (numAttributes === 0) {
      return {
        success: false,
        error: "Formal context must contain at least 1 attribute",
        concepts: []
      };
    }

    // 2. Build Bitwise Incidence Representation
    // objectBitsets[i] contains attributes held by object i (Uint32Array or BigInt bitmask)
    // attributeBitsets[j] contains objects possessing attribute j
    const objectBitmasks = new Array(numObjects).fill(0n);
    const attributeBitmasks = new Array(numAttributes).fill(0n);

    if (Array.isArray(formalContext.incidence)) {
      // 2D matrix: incidence[i][j]
      for (let i = 0; i < numObjects; i++) {
        for (let j = 0; j < numAttributes; j++) {
          const val = formalContext.incidence[i] ? formalContext.incidence[i][j] : 0;
          if (val) {
            objectBitmasks[i] |= (1n << BigInt(j));
            attributeBitmasks[j] |= (1n << BigInt(i));
          }
        }
      }
    } else if (formalContext.incidence && typeof formalContext.incidence === "object") {
      for (let i = 0; i < numObjects; i++) {
        const objName = objects[i];
        const objAttrs = formalContext.incidence[objName] || [];
        if (Array.isArray(objAttrs)) {
          for (const attr of objAttrs) {
            const j = attributes.indexOf(attr);
            if (j !== -1) {
              objectBitmasks[i] |= (1n << BigInt(j));
              attributeBitmasks[j] |= (1n << BigInt(i));
            }
          }
        }
      }
    }

    const allObjectsMask = (1n << BigInt(numObjects)) - 1n;
    const allAttributesMask = (1n << BigInt(numAttributes)) - 1n;

    // 3. Fast Bitwise Galois Connection Operators
    // Objects A' -> Attributes
    const galoisObjectsToAttributes = (objMask) => {
      if (objMask === 0n) return allAttributesMask;
      let res = allAttributesMask;
      for (let i = 0; i < numObjects; i++) {
        if ((objMask & (1n << BigInt(i))) !== 0n) {
          res &= objectBitmasks[i];
        }
      }
      return res;
    };

    // Attributes B' -> Objects
    const galoisAttributesToObjects = (attrMask) => {
      if (attrMask === 0n) return allObjectsMask;
      let res = allObjectsMask;
      for (let j = 0; j < numAttributes; j++) {
        if ((attrMask & (1n << BigInt(j))) !== 0n) {
          res &= attributeBitmasks[j];
        }
      }
      return res;
    };

    // Intent Closure: B'' = (B')'
    const attributeClosure = (attrMask) => {
      const ext = galoisAttributesToObjects(attrMask);
      return galoisObjectsToAttributes(ext);
    };

    // 4. Ganter's NextClosure Algorithm to enumerate all formal concept intents
    const concepts = [];
    const intentSet = new Set();

    // Helper: Next Closure in lexicographic ordering
    const getNextClosure = (currentMask) => {
      for (let j = numAttributes - 1; j >= 0; j--) {
        const bitJ = 1n << BigInt(j);
        if ((currentMask & bitJ) !== 0n) {
          currentMask &= ~bitJ;
        } else {
          const candidate = attributeClosure(currentMask | bitJ);
          // Check if candidate matches current up to attribute j - 1
          let isLexicographicallyNext = true;
          for (let k = 0; k < j; k++) {
            const bitK = 1n << BigInt(k);
            const inCand = (candidate & bitK) !== 0n;
            const inCurr = (currentMask & bitK) !== 0n;
            if (inCand && !inCurr) {
              isLexicographicallyNext = false;
              break;
            }
          }

          if (isLexicographicallyNext) {
            return candidate;
          }
        }
      }
      return null;
    };

    // Start with bottom intent: closure of empty set {}''
    let currentIntent = attributeClosure(0n);

    while (currentIntent !== null && concepts.length < maxConcepts) {
      const extentMask = galoisAttributesToObjects(currentIntent);
      
      // Decode extent objects and intent attributes
      const extentObjects = [];
      for (let i = 0; i < numObjects; i++) {
        if ((extentMask & (1n << BigInt(i))) !== 0n) {
          extentObjects.push(objects[i]);
        }
      }

      const intentAttrs = [];
      for (let j = 0; j < numAttributes; j++) {
        if ((currentIntent & (1n << BigInt(j))) !== 0n) {
          intentAttrs.push(attributes[j]);
        }
      }

      const conceptId = `c_${concepts.length}`;
      concepts.push({
        id: conceptId,
        index: concepts.length,
        extent: extentObjects,
        intent: intentAttrs,
        extentMask,
        intentMask: currentIntent,
        extentSize: extentObjects.length,
        intentSize: intentAttrs.length
      });

      intentSet.add(currentIntent.toString());

      if (currentIntent === allAttributesMask) break;
      currentIntent = getNextClosure(currentIntent);
    }

    // 5. Build Hasse Diagram (Concept Lattice Covering Relations)
    // Concept C1 <= C2 iff Extent(C1) subseteq Extent(C2) iff Intent(C2) subseteq Intent(C1)
    const numConcepts = concepts.length;
    const directChildren = Array.from({ length: numConcepts }, () => []);
    const directParents = Array.from({ length: numConcepts }, () => []);

    for (let i = 0; i < numConcepts; i++) {
      const c1 = concepts[i];
      for (let j = 0; j < numConcepts; j++) {
        if (i === j) continue;
        const c2 = concepts[j];

        // Check if c1 is a subconcept of c2: Extent(c1) subset Extent(c2)
        if ((c1.extentMask & c2.extentMask) === c1.extentMask && c1.extentMask !== c2.extentMask) {
          // Check if there is an intermediate concept c3 strictly between c1 and c2
          let isCover = true;
          for (let k = 0; k < numConcepts; k++) {
            if (k === i || k === j) continue;
            const c3 = concepts[k];
            if (
              (c1.extentMask & c3.extentMask) === c1.extentMask && c1.extentMask !== c3.extentMask &&
              (c3.extentMask & c2.extentMask) === c3.extentMask && c3.extentMask !== c2.extentMask
            ) {
              isCover = false;
              break;
            }
          }

          if (isCover) {
            // c1 is an immediate lower neighbor (child) of c2
            // c2 is an immediate upper neighbor (parent) of c1
            if (!directParents[i].includes(c2.id)) directParents[i].push(c2.id);
            if (!directChildren[j].includes(c1.id)) directChildren[j].push(c1.id);
          }
        }
      }
    }

    // Attach neighbors to concept objects
    for (let i = 0; i < numConcepts; i++) {
      concepts[i].parents = directParents[i];
      concepts[i].children = directChildren[i];
    }

    // 6. Duquenne-Guigues Canonical Implication Basis
    // Minimal non-redundant set of exact implications P => P'' \ P for all pseudo-intents P
    const duquenneGuiguesBasis = [];
    if (computeImplicationBasis) {
      const pseudoIntents = [];

      const pseudoClosure = (mask) => {
        let curr = mask;
        let changed = true;
        while (changed) {
          changed = false;
          for (const b of pseudoIntents) {
            if ((b.mask & curr) === b.mask) {
              const next = curr | b.closure;
              if (next !== curr) {
                curr = next;
                changed = true;
              }
            }
          }
        }
        return curr;
      };

      const getNextPseudoClosure = (currentMask) => {
        for (let i = numAttributes - 1; i >= 0; i--) {
          const bitI = 1n << BigInt(i);
          if ((currentMask & bitI) !== 0n) {
            currentMask &= ~bitI;
          } else {
            let candidate = currentMask | bitI;
            candidate = pseudoClosure(candidate);
            let isLex = true;
            for (let k = 0; k < i; k++) {
              const bitK = 1n << BigInt(k);
              if ((candidate & bitK) !== 0n && (currentMask & bitK) === 0n) {
                isLex = false;
                break;
              }
            }
            if (isLex) return candidate;
          }
        }
        return null;
      };

      let P = pseudoClosure(0n);
      while (P !== null && P !== allAttributesMask) {
        const closureP = attributeClosure(P);

        if (P !== closureP) {
          // P is a pseudo-intent
          pseudoIntents.push({ mask: P, closure: closureP });
          
          const premiseAttrs = [];
          const conclusionAttrs = [];
          const conclusionDiff = closureP & ~P;

          for (let j = 0; j < numAttributes; j++) {
            const bitJ = 1n << BigInt(j);
            if ((P & bitJ) !== 0n) premiseAttrs.push(attributes[j]);
            if ((conclusionDiff & bitJ) !== 0n) conclusionAttrs.push(attributes[j]);
          }

          if (conclusionAttrs.length > 0) {
            const extSupport = galoisAttributesToObjects(P);
            let supportCount = 0;
            for (let i = 0; i < numObjects; i++) {
              if ((extSupport & (1n << BigInt(i))) !== 0n) supportCount++;
            }

            const ruleStatement = `Mathematical Ontology Invariant: Every object with [${premiseAttrs.join(", ")}] strictly possesses [${conclusionAttrs.join(", ")}].`;
            duquenneGuiguesBasis.push({
              premise: premiseAttrs,
              conclusion: conclusionAttrs,
              support: supportCount / numObjects,
              confidence: 1.0, // Strict formal context implications have 100% confidence
              naturalLanguage: ruleStatement
            });

            if (this.agent?.graph) {
              NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
                ruleStatement,
                this.agent.graph,
                { blf: 1.0, fcaBasis: true }
              );
            }
          }
        }

        // Advance to next subset via NextClosure with respect to pseudo-intent system
        P = getNextPseudoClosure(P);
        if (duquenneGuiguesBasis.length >= 50) break;
      }
    }

    const topConcept = concepts.find(c => c.parents.length === 0) || concepts[concepts.length - 1];
    const bottomConcept = concepts.find(c => c.children.length === 0) || concepts[0];

    const executionTimeMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startTime;
    const fcaSentence = `Galois Formal Concept Analysis: Synthesized Galois concept lattice with ${concepts.length} formal concepts and ${duquenneGuiguesBasis.length} canonical implication rules across ${numObjects} objects and ${numAttributes} attributes.`;

    const targetGraph = options.graph || this.agent?.graph;
    if (targetGraph) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        fcaSentence,
        targetGraph,
        { blf: 0.98, formalConceptAnalysis: true }
      );
    }

    const explanation = `Formal Concept Analysis (FCA): Synthesized Galois Concept Lattice with ${concepts.length} formal concept(s) across ${numObjects} objects and ${numAttributes} attributes in ${executionTimeMs.toFixed(2)}ms. Extracted ${duquenneGuiguesBasis.length} exact Duquenne-Guigues canonical implication basis rule(s).`;

    return {
      success: true,
      numObjects,
      numAttributes,
      totalConcepts: concepts.length,
      concepts: concepts.map(c => ({
        id: c.id,
        extent: c.extent,
        intent: c.intent,
        extentSize: c.extentSize,
        intentSize: c.intentSize,
        parents: c.parents,
        children: c.children
      })),
      topConcept: topConcept ? { id: topConcept.id, extent: topConcept.extent, intent: topConcept.intent } : null,
      bottomConcept: bottomConcept ? { id: bottomConcept.id, extent: bottomConcept.extent, intent: bottomConcept.intent } : null,
      duquenneGuiguesBasis,
      executionTimeMs,
      explanation,
      fcaSentence
    };
  }

  /**
   * Complete lifecycle destruction.
   */
  destroy() {
    this.agent = null;
  }
}
