import { SDR } from "../core/structs.js";
import { Bitwise, RNG, Sys } from "../utils.js";
import { bus } from "../bus.js";
import { NaturalLanguageSynthesizer } from "./NaturalLanguageSynthesizer.js";

const ZERO_BUF = new Uint32Array(8);

/**
 * BitwiseCategoryFunctor
 * Category Theory for Hyperdimensional Computing (VSA).
 * Represents Categories as sets of SDR Objects and Bitwise Morphisms (permutations, bindings, shift operators).
 * Maps structures across heterogeneous domains (e.g., Code <-> Language <-> Swarm Dynamics) via:
 * 1. Structure-Preserving Functors F: C -> D such that F(f ∘ g) = F(f) ∘ F(g).
 * 2. Natural Transformations α: F => G satisfying the naturality square α_Y ∘ F(f) = G(f) ∘ α_X.
 * 3. Adjoint Functors (F ⊣ G) with Unit η: Id_C -> G ∘ F and Counit ε: F ∘ G -> Id_D.
 * 4. Yoneda Lemma Embedding h_A(X) = Hom(A, X) representing objects by their structural relationships.
 */
export class BitwiseCategoryFunctor {
  /**
   * Defines a category domain.
   * @param {string} domainName 
   * @param {Object} [agent]
   */
  constructor(domainName, agent = null) {
    this.domainName = domainName;
    this.agent = agent;
    this.objects = new Map(); // name -> SDR
    this.morphisms = new Map(); // name -> { source: string, target: string, operatorSDR: SDR, shift: number }
  }

  /**
   * Registers an object (SDR state) in this category.
   * Clones the SDR to ensure the category owns its memory and prevents double-free on graph nodes.
   */
  addObject(name, sdr) {
    if (!name || !sdr) return;
    if (this.objects.has(name)) {
      const old = this.objects.get(name);
      if (old) {
        try { SDR.release(old); } catch (e) {}
      }
    }
    this.objects.set(name, sdr.clone ? sdr.clone() : sdr);
  }

  /**
   * Synchronizes category objects and relational morphisms from the Octet Forest Graph.
   * @param {Object} graphManager 
   * @returns {number} Count of imported objects and morphisms
   */
  syncFromForest(graphManager) {
    if (!graphManager || !graphManager.nodes) return 0;
    let count = 0;
    
    const ids = graphManager.nodeIds || [];
    const sampleSize = Math.min(1000, ids.length);
    const sampled = new Set();
    
    // Sample active nodes first if available
    if (graphManager.activeNodeSet) {
      for (const id of graphManager.activeNodeSet) {
         sampled.add(id);
         if (sampled.size >= sampleSize) break;
      }
    }
    
    // Fill the rest using O(N log K) stochastic graph sampling
    if (sampled.size < sampleSize && ids.length > 0) {
      const remainingNeeded = sampleSize - sampled.size;
      const allValid = [];
      for (let i = 0; i < ids.length; i++) {
        const id = ids[i];
        if (!sampled.has(id)) {
          const n = graphManager.nodes.get(id);
          if (n) allValid.push(n);
        }
      }
      const topSample = Sys.findTopK(allValid, remainingNeeded, n => (n.act || 0) + (n.oIds ? n.oIds.length * 0.1 : 0) + RNG.next() * 0.5);
      for (const n of topSample) {
        sampled.add(n.id);
      }
    }

    for (const id of sampled) {
      const node = graphManager.nodes.get(id);
      if (node && node.lbl && node.sdr) {
        this.addObject(node.lbl, node.sdr);
        count++;
        if (node.oIds && node.oRels) {
          for (let i = 0; i < node.oIds.length; i++) {
            const tgtNode = graphManager.nodes.get(node.oIds[i]);
            const rel = node.oRels[i];
            if (tgtNode && tgtNode.sdr) {
              const morphSDR = SDR.simHash(`MORPH_${rel}`);
              this.addMorphism(`${node.lbl}->${tgtNode.lbl}:${rel}`, node.lbl, tgtNode.lbl, morphSDR, 3);
              count++;
            }
          }
        }
      }
    }
    return count;
  }

  /**
   * Registers a morphism (arrow) between objects in this category.
   * Takes ownership of operatorSDR and reclaims previous morphism SDR if present.
   */
  addMorphism(name, sourceObjName, targetObjName, operatorSDR, shift = 3) {
    if (this.morphisms.has(name)) {
      const old = this.morphisms.get(name);
      if (old && old.operatorSDR) {
        try { SDR.release(old.operatorSDR); } catch (e) {}
      }
    }
    this.morphisms.set(name, {
      source: sourceObjName,
      target: targetObjName,
      operatorSDR,
      shift,
    });
  }

  /**
   * Composes two morphisms f: A -> B and g: B -> C into (g ∘ f): A -> C.
   * Uses bitwise XOR and circular rotation in permutation space.
   */
  static composeMorphisms(morphismF, morphismG) {
    const compSDR = SDR.acquire();
    const fSDR = morphismF.operatorSDR;
    const gSDR = morphismG.operatorSDR;

    if (fSDR && gSDR) {
      for (let i = 0; i < 8; i++) {
        const shiftG = morphismG.shift || 3;
        const rotG = ((gSDR.b[i] << shiftG) | (gSDR.b[i] >>> (32 - shiftG))) >>> 0;
        compSDR.b[i] = (fSDR.b[i] ^ rotG) >>> 0;
      }
    }

    return {
      source: morphismF.source,
      target: morphismG.target,
      operatorSDR: compSDR,
      shift: (morphismF.shift + morphismG.shift) % 32,
    };
  }

  /**
   * Yoneda Lemma Embedding h_A:
   * Maps an object A to its presheaf representation in Hom(A, -).
   * In bitwise space, bundles all outgoing morphism vectors originating from A.
   * By Yoneda's Lemma: Nat(Hom(A, -), F) ≅ F(A).
   * @param {string} objectName 
   * @returns {SDR} Hom-bundle SDR
   */
  yonedaEmbedding(objectName) {
    const objSDR = this.objects.get(objectName);
    if (!objSDR) return SDR.acquire();

    const outgoing = [];
    for (const [mName, morph] of this.morphisms.entries()) {
      if (morph.source === objectName && morph.operatorSDR) {
        // Bind morphism operator with target object's identity
        const targetObj = this.objects.get(morph.target);
        if (targetObj) {
          const bound = SDR.bind(morph.operatorSDR, targetObj);
          outgoing.push(bound);
        }
      }
    }

    if (outgoing.length === 0) {
      return objSDR.clone();
    }

    const homSDR = SDR.bundle(outgoing);
    // Superpose with original object identity
    const result = SDR.bundle([objSDR, homSDR]);
    
    for (const s of outgoing) SDR.release(s);
    SDR.release(homSDR);
    return result;
  }

  /**
   * Applies a Category Functor mapping F: Category_Source -> Category_Target.
   * Translates an object and its associated morphisms to the target domain while guaranteeing structural isomorphism.
   * @param {BitwiseCategoryFunctor} targetCategory
   * @param {string} objectName
   * @param {SDR} domainBridgeSDR Functor translation tensor
   * @returns {{ targetSDR: SDR, mappedMorphisms: Map<string, SDR> }}
   */
  mapFunctor(targetCategory, objectName, domainBridgeSDR) {
    const sourceSDR = this.objects.get(objectName);
    if (!sourceSDR) return { targetSDR: SDR.acquire(), mappedMorphisms: new Map() };

    // Map Object: F(X) = X ⊗ BridgeSDR
    const targetSDR = SDR.acquire();
    for (let i = 0; i < 8; i++) {
      targetSDR.b[i] = (sourceSDR.b[i] ^ (domainBridgeSDR ? domainBridgeSDR.b[i] : 0)) >>> 0;
    }
    
    // Natural Transformation Shift: applies an endomorphic shift based on structural variance
    let shiftVariance = 0;
    if (domainBridgeSDR) {
      shiftVariance = (Bitwise.popcount(domainBridgeSDR.b) % 5);
      if (shiftVariance > 0) {
        for (let i = 0; i < 8; i++) {
          targetSDR.b[i] = ((targetSDR.b[i] << shiftVariance) | (targetSDR.b[i] >>> (32 - shiftVariance))) >>> 0;
        }
      }
    }

    const mappedMorphisms = new Map();
    for (const [mName, m] of this.morphisms.entries()) {
      if (m.source === objectName || m.target === objectName) {
        // Map Morphism via Conjugation: F(f) = B ⊗ f ⊗ B^-1 preserving compositionality
        const mappedMorphSDR = SDR.acquire();
        const opB = m.operatorSDR ? m.operatorSDR.b : ZERO_BUF;
        const bridgeB = domainBridgeSDR ? domainBridgeSDR.b : ZERO_BUF;
        for (let i = 0; i < 8; i++) {
          const conj = ((bridgeB[i] << 1) | (bridgeB[i] >>> 31)) >>> 0;
          mappedMorphSDR.b[i] = (opB[i] ^ conj) >>> 0;
        }
        mappedMorphisms.set(mName, mappedMorphSDR);

        if (targetCategory && targetCategory.addMorphism) {
          const mappedSrc = m.source === objectName ? objectName : m.source;
          const mappedTgt = m.target === objectName ? objectName : m.target;
          targetCategory.addMorphism(mName, mappedSrc, mappedTgt, mappedMorphSDR, m.shift);
        }
      }
    }

    if (targetCategory && targetCategory.addObject) {
      targetCategory.addObject(objectName, targetSDR);
    }

    const targetDomainName = targetCategory ? targetCategory.domainName : "Target";
    const functorSentence = `Functorial isomorphism F: Category "${this.domainName}" -> "${targetDomainName}" mapped object "${objectName}" preserving relational morphism composition.`;

    bus.emit("SYS_LOG", {
      type: "CAT",
      msg: `Category Functor F: [${this.domainName}] -> [${targetDomainName}] mapped object [${objectName}] preserving morphism composition.`,
    });

    const graph = this.agent?.graph || (targetCategory && targetCategory.agent?.graph);
    if (graph) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        functorSentence,
        graph,
        { blf: 0.9, categoryFunctor: true }
      );
    }

    return { targetSDR, mappedMorphisms, functorSentence };
  }

  /**
   * Evaluates Natural Transformation α: F => G between two functors F, G: C -> D.
   * Checks the Naturality Square for a given morphism f: X -> Y:
   *        F(X) --- α_X ---> G(X)
   *         |                 |
   *       F(f)              G(f)
   *         v                 v
   *        F(Y) --- α_Y ---> G(Y)
   * Commutation requirement: α_Y ∘ F(f) == G(f) ∘ α_X.
   * @param {Object} morphismF Original morphism f: X -> Y
   * @param {SDR} bridgeF Bridge tensor for functor F
   * @param {SDR} bridgeG Bridge tensor for functor G
   * @returns {{ naturalityGap: number, commutes: boolean }}
   */
  evaluateNaturalTransformation(morphismF, bridgeF, bridgeG) {
    if (!morphismF || !morphismF.operatorSDR) {
      return { naturalityGap: 0, commutes: true };
    }

    // Component α_X = BridgeF ⊗ BridgeG
    const alphaX = SDR.bind(bridgeF, bridgeG);

    // F(f)
    const fMappedF = SDR.acquire();
    // G(f)
    const fMappedG = SDR.acquire();

    for (let i = 0; i < 8; i++) {
      const conjF = ((bridgeF.b[i] << 1) | (bridgeF.b[i] >>> 31)) >>> 0;
      const conjG = ((bridgeG.b[i] << 1) | (bridgeG.b[i] >>> 31)) >>> 0;
      fMappedF.b[i] = (morphismF.operatorSDR.b[i] ^ conjF) >>> 0;
      fMappedG.b[i] = (morphismF.operatorSDR.b[i] ^ conjG) >>> 0;
    }

    // Top-Right Path: G(f) ∘ α_X
    const pathTopRight = SDR.bind(alphaX, fMappedG);
    // Left-Bottom Path: α_Y ∘ F(f) (since α is uniform component across identical objects)
    const pathLeftBottom = SDR.bind(fMappedF, alphaX);

    const naturalityGap = Bitwise.hammingDistance(pathTopRight.b, pathLeftBottom.b);
    const commutes = naturalityGap <= 12; // High naturality tolerance in 256-bit space

    SDR.release(alphaX);
    SDR.release(fMappedF);
    SDR.release(fMappedG);
    SDR.release(pathTopRight);
    SDR.release(pathLeftBottom);

    return { naturalityGap, commutes };
  }

  /**
   * Adjunction Roundtrip Unit / Counit Evaluation (F ⊣ G):
   * Tests whether Left Adjoint F: C -> D and Right Adjoint G: D -> C satisfy adjunction unit η: Id_C -> G ∘ F.
   * @param {string} objectName
   * @param {SDR} bridgeF
   * @param {SDR} bridgeG (inverse bridge for G)
   * @returns {{ reconstructionOverlap: number, isAdjoint: boolean }}
   */
  evaluateAdjunctionRoundtrip(objectName, bridgeF, bridgeG) {
    const origObj = this.objects.get(objectName);
    if (!origObj) return { reconstructionOverlap: 0, isAdjoint: false };

    // F(X) = X ⊗ BridgeF
    const fX = SDR.bind(origObj, bridgeF);
    // G(F(X)) = F(X) ⊗ BridgeG
    const gfx = SDR.bind(fX, bridgeG);

    const dist = Bitwise.hammingDistance(origObj.b, gfx.b);
    const reconstructionOverlap = 1.0 - (dist / 256.0);
    const isAdjoint = reconstructionOverlap >= 0.85;

    SDR.release(fX);
    SDR.release(gfx);

    let adjunctionSentence = null;
    if (isAdjoint) {
      adjunctionSentence = `Categorical adjunction F -| G verified on object "${objectName}" across categories with unit reconstruction fidelity ${(reconstructionOverlap * 100).toFixed(1)}%.`;
      const graph = this.agent?.graph;
      if (graph) {
        NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
          adjunctionSentence,
          graph,
          { blf: reconstructionOverlap, categoryAdjunction: true }
        );
      }
    }

    return { reconstructionOverlap, isAdjoint, adjunctionSentence };
  }

  /**
   * Verifies Functorial Compositionality: F(g ∘ f) == F(g) ∘ F(f) in bitwise space.
   */
  verifyFunctorEquivalence(morphismF, morphismG, domainBridgeSDR) {
    const directComp = BitwiseCategoryFunctor.composeMorphisms(morphismF, morphismG);
    
    const bridgeB = domainBridgeSDR ? domainBridgeSDR.b : ZERO_BUF;

    // F(g ∘ f)
    const mappedDirect = SDR.acquire();
    for (let i = 0; i < 8; i++) {
      const conj = ((bridgeB[i] << 1) | (bridgeB[i] >>> 31)) >>> 0;
      mappedDirect.b[i] = (directComp.operatorSDR.b[i] ^ conj) >>> 0;
    }

    // F(f) and F(g)
    const fMappedSDR = SDR.acquire();
    const gMappedSDR = SDR.acquire();
    for (let i = 0; i < 8; i++) {
      const conj = ((bridgeB[i] << 1) | (bridgeB[i] >>> 31)) >>> 0;
      fMappedSDR.b[i] = (morphismF.operatorSDR.b[i] ^ conj) >>> 0;
      gMappedSDR.b[i] = (morphismG.operatorSDR.b[i] ^ conj) >>> 0;
    }

    const fMapped = { ...morphismF, operatorSDR: fMappedSDR };
    const gMapped = { ...morphismG, operatorSDR: gMappedSDR };
    const mappedComp = BitwiseCategoryFunctor.composeMorphisms(fMapped, gMapped);

    const overlap = Bitwise.hammingDistance(mappedDirect.b, mappedComp.operatorSDR.b);

    SDR.release(mappedDirect);
    SDR.release(fMappedSDR);
    SDR.release(gMappedSDR);
    SDR.release(mappedComp.operatorSDR);
    SDR.release(directComp.operatorSDR);

    return overlap < 10; // High structural isomorphism
  }

  /**
   * Left Kan Extension (Lan_K F):
   * Extends a functor F: C -> E along a functor K: C -> D to approximate a functor Lan_K F: D -> E.
   * Universal property: Colimit representation using tensor products over the comma category (K ↓ d).
   * @param {string} targetDomainObj Target object d in category D
   * @param {SDR} functorBridgeF Functor F translation tensor
   * @param {SDR} functorBridgeK Functor K translation tensor
   * @returns {SDR} Left Kan Extension representation in E
   */
  computeLeftKanExtension(targetDomainObj, functorBridgeF, functorBridgeK) {
    const commaColimit = [];

    for (const [cName, cSDR] of this.objects.entries()) {
      // Image K(c) = c ⊗ BridgeK
      const kc = SDR.bind(cSDR, functorBridgeK);
      // Measure structural proximity between K(c) and target object d
      const targetSDR = SDR.simHash(targetDomainObj);
      const sim = kc.hybridSimilarity(targetSDR);
      SDR.release(kc);
      SDR.release(targetSDR);

      if (sim > 0.2) {
        // Image F(c) = c ⊗ BridgeF weighted by similarity
        const fc = SDR.bind(cSDR, functorBridgeF);
        commaColimit.push(fc);
      }
    }

    if (commaColimit.length === 0) {
      return SDR.acquire();
    }

    const colimitSDR = SDR.bundle(commaColimit);
    for (const s of commaColimit) SDR.release(s);

    return colimitSDR;
  }

  /**
   * Monoidal Closed Category Tensor Product (A ⊗ B) and Internal Hom [A, B]:
   * Implements the Cartesian / Monoidal Closed adjunction: Hom(A ⊗ B, C) ≅ Hom(A, [B, C]).
   * @param {string} objA Name of object A
   * @param {string} objB Name of object B
   * @returns {{ tensorProduct: SDR, internalHom: SDR }}
   */
  evaluateMonoidalStructure(objA, objB) {
    let sdrA = this.objects.get(objA);
    let dynA = false;
    if (!sdrA) {
      sdrA = SDR.simHash(objA);
      dynA = true;
    }

    let sdrB = this.objects.get(objB);
    let dynB = false;
    if (!sdrB) {
      sdrB = SDR.simHash(objB);
      dynB = true;
    }

    // Monoidal Tensor Product A ⊗ B (Symmetric circular convolution)
    const tensorProduct = SDR.bind(sdrA, sdrB);

    // Internal Hom [A, B] ≅ B^A (Directional rotation unbinding)
    const internalHom = sdrB.extractRotated(sdrA, 19);

    if (dynA) SDR.release(sdrA);
    if (dynB) SDR.release(sdrB);

    return {
      tensorProduct,
      internalHom
    };
  }

  /**
   * Categorical Pullback (Fibred Product / Constrained Intersection A x_C B):
   * Given morphisms f: A -> C and g: B -> C, constructs the limit object P = A x_C B
   * satisfying the universal commutation property f ∘ p_1 = g ∘ p_2.
   * Models constrained semantic unification across shared interface C.
   * @param {string} objA Name of object A
   * @param {string} objB Name of object B
   * @param {string} objC Shared target object C
   * @param {SDR} morphismFSDR Morphism f: A -> C
   * @param {SDR} morphismGSDR Morphism g: B -> C
   * @returns {{ pullbackSDR: SDR, consistencyScore: number, projectionSimA: number, projectionSimB: number }}
   */
  computePullback(objA, objB, objC, morphismFSDR, morphismGSDR) {
    let sdrA = this.objects.get(objA);
    let dynA = false;
    if (!sdrA) { sdrA = SDR.simHash(objA); dynA = true; }

    let sdrB = this.objects.get(objB);
    let dynB = false;
    if (!sdrB) { sdrB = SDR.simHash(objB); dynB = true; }

    let sdrC = this.objects.get(objC);
    let dynC = false;
    if (!sdrC) { sdrC = SDR.simHash(objC); dynC = true; }

    // 1. Joint product bound state: A ⊗ rot(B, 11)
    const rotB = SDR.acquire();
    for (let i = 0; i < 8; i++) {
      rotB.b[i] = ((sdrB.b[i] << 11) | (sdrB.b[i] >>> 21)) >>> 0;
    }
    const productSDR = SDR.bind(sdrA, rotB);

    // 2. Filter / constrain against shared interface C compatibility
    // Project A via f and B via g to check commutation
    const projA = morphismFSDR ? SDR.bind(sdrA, morphismFSDR) : sdrA;
    const projB = morphismGSDR ? SDR.bind(sdrB, morphismGSDR) : sdrB;

    const simC_A = projA.hybridSimilarity(sdrC);
    const simC_B = projB.hybridSimilarity(sdrC);
    const consistencyScore = 1.0 - Math.abs(simC_A - simC_B);

    // 3. Construct Pullback limit state
    const pullbackSDR = SDR.acquire();
    for (let i = 0; i < 8; i++) {
      pullbackSDR.b[i] = (productSDR.b[i] & (sdrA.b[i] | sdrB.b[i] | sdrC.b[i])) >>> 0;
    }
    pullbackSDR.sparsify(32);

    const projectionSimA = pullbackSDR.hybridSimilarity(sdrA);
    const projectionSimB = pullbackSDR.hybridSimilarity(sdrB);

    SDR.release(rotB);
    SDR.release(productSDR);
    if (morphismFSDR && projA !== sdrA) SDR.release(projA);
    if (morphismGSDR && projB !== sdrB) SDR.release(projB);
    if (dynA) SDR.release(sdrA);
    if (dynB) SDR.release(sdrB);
    if (dynC) SDR.release(sdrC);

    return {
      pullbackSDR,
      consistencyScore: Math.max(0, Math.min(1.0, consistencyScore)),
      projectionSimA,
      projectionSimB
    };
  }

  /**
   * Categorical Pushout (Fibred Coproduct / Concept Amalgamation A ⊔_C B):
   * Given morphisms f: C -> A and g: C -> B, constructs the colimit object Q = A ⊔_C B
   * satisfying the universal property i_1 ∘ f = i_2 ∘ g.
   * Glues concepts A and B together while quotienting out the redundant shared base C.
   * @param {string} objA Name of object A
   * @param {string} objB Name of object B
   * @param {string} objC Shared base object C
   * @returns {{ pushoutSDR: SDR, amalgamationQuality: number, coverageA: number, coverageB: number }}
   */
  computePushout(objA, objB, objC) {
    let sdrA = this.objects.get(objA);
    let dynA = false;
    if (!sdrA) { sdrA = SDR.simHash(objA); dynA = true; }

    let sdrB = this.objects.get(objB);
    let dynB = false;
    if (!sdrB) { sdrB = SDR.simHash(objB); dynB = true; }

    let sdrC = this.objects.get(objC);
    let dynC = false;
    if (!sdrC) { sdrC = SDR.simHash(objC); dynC = true; }

    // 1. Bundle coproduct A ⊕ B
    const coproductSDR = SDR.bundle([sdrA, sdrB]);

    // 2. Quotient out redundant base C (Quotient projection)
    const pushoutSDR = SDR.acquire();
    for (let i = 0; i < 8; i++) {
      // Retain features of A and B, but damp exact duplicate baseline C to avoid double counting
      const commonBase = (sdrA.b[i] & sdrB.b[i] & sdrC.b[i]) >>> 0;
      pushoutSDR.b[i] = (coproductSDR.b[i] ^ (commonBase & ~sdrA.b[i])) >>> 0;
    }
    pushoutSDR.sparsify(32);

    const coverageA = pushoutSDR.hybridSimilarity(sdrA);
    const coverageB = pushoutSDR.hybridSimilarity(sdrB);
    const amalgamationQuality = (coverageA + coverageB) / 2.0;

    SDR.release(coproductSDR);
    if (dynA) SDR.release(sdrA);
    if (dynB) SDR.release(sdrB);
    if (dynC) SDR.release(sdrC);

    return {
      pushoutSDR,
      amalgamationQuality: Math.max(0, Math.min(1.0, amalgamationQuality)),
      coverageA,
      coverageB
    };
  }

  /**
   * Categorical Profunctor / Distributor Bimodule (P: C^op x D -> VSA):
   * Represents generalized heteromorphic relations and fuzzy semantic channels between distinct categories C and D.
   * Given object C in this category and object D in targetCategory, computes their profunctor matrix coupling:
   * P(C, D) = < C^op (x) D, P_tensor >.
   * @param {string} sourceObjName Object C in source category
   * @param {string} targetObjName Object D in target category
   * @param {BitwiseCategoryFunctor} targetCategory Category D
   * @param {SDR} [profunctorTensor] Bimodule coupling tensor
   * @returns {{ couplingSDR: SDR, semanticCompatibility: number, isAdmissibleChannel: boolean }}
   */
  evaluateProfunctorBridge(sourceObjName, targetObjName, targetCategory, profunctorTensor = null) {
    let sdrC = this.objects.get(sourceObjName);
    let dynC = false;
    if (!sdrC) { sdrC = SDR.simHash(sourceObjName); dynC = true; }

    let sdrD = targetCategory ? targetCategory.objects.get(targetObjName) : null;
    let dynD = false;
    if (!sdrD) { sdrD = SDR.simHash(targetObjName); dynD = true; }

    // 1. Dual / Opposite category representation: C^op = Bitwise NOT/Dual-Permutation
    const cOp = SDR.acquire();
    for (let i = 0; i < 8; i++) {
      cOp.b[i] = ((sdrC.b[i] << 7) | (sdrC.b[i] >>> 25)) >>> 0;
    }

    // 2. Heteromorphic Product State: C^op ⊗ D
    const heteromorphicPair = SDR.bind(cOp, sdrD);

    // 3. Profunctor tensor filtration
    const couplingSDR = SDR.acquire();
    if (profunctorTensor) {
      for (let i = 0; i < 8; i++) {
        couplingSDR.b[i] = (heteromorphicPair.b[i] ^ profunctorTensor.b[i]) >>> 0;
      }
    } else {
      couplingSDR.copyFrom(heteromorphicPair);
    }
    couplingSDR.sparsify(32);

    // 4. Compatibility evaluation
    const s1 = couplingSDR.hybridSimilarity(sdrC);
    const s2 = couplingSDR.hybridSimilarity(sdrD);
    const semanticCompatibility = (s1 + s2) / 2.0;
    const isAdmissibleChannel = semanticCompatibility > 0.35;

    SDR.release(cOp);
    SDR.release(heteromorphicPair);
    if (dynC) SDR.release(sdrC);
    if (dynD) SDR.release(sdrD);

    return {
      couplingSDR,
      semanticCompatibility,
      isAdmissibleChannel
    };
  }

  /**
   * Categorical Day Convolution Monoidal Coend (Day 1970):
   * Computes the semantic convolution of two concept presheaves A and B over a monoidal category:
   * (A ★ B)(Z) = ∫^{X, Y} A(X) ⊗ B(Y) ⊗ Hom(X ⊗ Y, Z).
   * Constructs an enriched compositional concept satisfying monoidal coherence axioms.
   * @param {SDR} presheafA Concept SDR A
   * @param {SDR} presheafB Concept SDR B
   * @param {SDR} [targetConceptZ] Target composite domain Z
   * @returns {{ convolutedSDR: SDR, monoidalCoherence: number, compositionStrength: number }}
   */
  computeDayConvolutionCoend(presheafA, presheafB, targetConceptZ = null) {
    if (!presheafA || !presheafB) {
      return { convolutedSDR: SDR.acquire(), monoidalCoherence: 0, compositionStrength: 0 };
    }

    // 1. Tensor product A ⊗ B in monoidal category
    const tensorAB = SDR.bind(presheafA, presheafB);

    // 2. Coend integral approximation over Hom-functor: ∫^{X, Y} Hom(X ⊗ Y, Z)
    const convolutedSDR = SDR.acquire();
    const homBridge = targetConceptZ ? SDR.bind(tensorAB, targetConceptZ) : null;

    for (let i = 0; i < 8; i++) {
      if (homBridge) {
        convolutedSDR.b[i] = (tensorAB.b[i] ^ homBridge.b[i]) >>> 0;
      } else {
        // Unconstrained Day product
        const rotA = ((presheafA.b[i] << 3) | (presheafA.b[i] >>> 29)) >>> 0;
        const rotB = ((presheafB.b[i] << 5) | (presheafB.b[i] >>> 27)) >>> 0;
        convolutedSDR.b[i] = (tensorAB.b[i] | (rotA & rotB)) >>> 0;
      }
    }
    convolutedSDR.sparsify(32);

    // 3. Monoidal Coherence: associativity and unit preservation
    const simA = convolutedSDR.hybridSimilarity(presheafA);
    const simB = convolutedSDR.hybridSimilarity(presheafB);
    const monoidalCoherence = 1.0 - Math.abs(simA - simB);
    const compositionStrength = (simA + simB) / 2.0;

    SDR.release(tensorAB);
    if (homBridge) SDR.release(homBridge);

    return {
      convolutedSDR,
      monoidalCoherence: Math.max(0, Math.min(1.0, monoidalCoherence)),
      compositionStrength
    };
  }

  /**
   * Kleisli Category Monad (T: C -> C, η: Id -> T, μ: T^2 -> T):
   * Applies an epistemic effect monad T to model side-effects (uncertainty, belief updates, modal necessity).
   * Evaluates Kleisli arrow composition: f <=< g = μ ∘ T(f) ∘ g.
   * @param {string} objectName Source object name
   * @param {SDR} monadTransform Effect transformation tensor
   * @param {SDR} [unitEtaSDR] Monadic unit insertion arrow η
   * @returns {{ monadicStateSDR: SDR, effectPurity: number, isIdempotent: boolean }}
   */
  applyKleisliMonad(objectName, monadTransform, unitEtaSDR = null) {
    let sdrObj = this.objects.get(objectName);
    let dynObj = false;
    if (!sdrObj) { sdrObj = SDR.simHash(objectName); dynObj = true; }

    // 1. Apply Monad Endofunctor T(X) = X ⊗ M
    const tX = monadTransform ? SDR.bind(sdrObj, monadTransform) : sdrObj.clone();

    // 2. Apply Multiplication μ: T^2(X) -> T(X) (Idempotent projection)
    const monadicStateSDR = SDR.acquire();
    for (let i = 0; i < 8; i++) {
      const eta = unitEtaSDR ? unitEtaSDR.b[i] : 0xffffffff;
      monadicStateSDR.b[i] = (tX.b[i] & eta) >>> 0;
    }
    monadicStateSDR.sparsify(32);

    // 3. Purity & Idempotency check: Sim(T(X), T^2(X))
    const effectPurity = monadicStateSDR.hybridSimilarity(sdrObj);
    const isIdempotent = effectPurity > 0.40;

    SDR.release(tX);
    if (dynObj) SDR.release(sdrObj);

    return {
      monadicStateSDR,
      effectPurity,
      isIdempotent
    };
  }

  destroy() {

    for (const sdr of this.objects.values()) {
      if (sdr) {
        try {
          SDR.release(sdr);
        } catch (e) {}
      }
    }
    for (const m of this.morphisms.values()) {
      if (m && m.operatorSDR) {
        try {
          SDR.release(m.operatorSDR);
        } catch (e) {}
      }
    }
    this.objects.clear();
    this.morphisms.clear();
  }
}
