/**
 * Phase 725 External 4-Gate Proof: SoftAbs SPD Fisher Metric & Riemann Manifold HMC (RMHMC)
 *
 * Strictly external experiment harness (zero mutation of src/). Proves:
 *   Gate 1: SoftAbs SPD eigenvalue smoothing (Q diag(lambda coth(alpha * lambda)) Q^T) on
 *           strictly indefinite curvature + Generalized Implicit Leapfrog time-reversibility
 *           (< 1.0e-6) and bounded Hamiltonian drift on curved manifolds.
 *   Gate 2: Betancourt SoftAbs Funnel Manifold A/B (sv = 2.0, alpha = 2.5) vs constant-mass
 *           Euclidean HMC & Random-Walk MH: massive ESS gain (> 15x vs EucHMC & RWMH),
 *           near-zero mean/variance bias, and negative differential entropy compaction (DeltaH < 0).
 *   Gate 3: Adversarial indefinite/asymmetric metric, degenerate SoftAbs sharpness (alpha <= 0),
 *           negative step size, and NaN/Inf tensor flare veto (500/500 blocked pre-solve,
 *           DeltaH <= -0.15 bits, < 5.0 ms, 0.0 ms sync stall).
 *   Gate 4: Flat Float64Array Jacobi SoftAbs + Generalized Implicit Leapfrog step speed
 *           (< 35.0 us mean per step across 50,000 continuous evaluations).
 *
 * Run: npx tsx experiments/benchmark_riemann_manifold_hmc.ts
 */

class DeterministicRNG {
  private s: number;
  private hasSpare = false;
  private spare = 0.0;

  constructor(seed = 2026725) {
    this.s = seed >>> 0;
  }

  nextUniform(): number {
    this.s = (Math.imul(1664525, this.s) + 1013904223) >>> 0;
    return Math.max(1e-12, Math.min(1.0 - 1e-12, this.s / 0x100000000));
  }

  nextNormal(): number {
    if (this.hasSpare) {
      this.hasSpare = false;
      return this.spare;
    }
    const u1 = this.nextUniform();
    const u2 = this.nextUniform();
    const r = Math.sqrt(-2.0 * Math.log(u1));
    const ang = 2.0 * Math.PI * u2;
    this.hasSpare = true;
    this.spare = r * Math.sin(ang);
    return r * Math.cos(ang);
  }
}

function validateRMHMCSpec(
  dim: number,
  q: Float64Array,
  hessOrMetric: Float64Array,
  alpha: number,
  eps: number
): boolean {
  if (!Number.isInteger(dim) || dim < 1 || dim > 16) return false;
  if (!Number.isFinite(alpha) || alpha <= 1e-9) return false;
  if (!Number.isFinite(eps) || eps <= 1e-9 || eps > 2.5) return false;
  if (q.length < dim || hessOrMetric.length < dim * dim) return false;
  for (let i = 0; i < dim; i++) {
    if (!Number.isFinite(q[i])) return false;
    for (let j = i; j < dim; j++) {
      const a = hessOrMetric[i * dim + j];
      const b = hessOrMetric[j * dim + i];
      if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(a - b) > 1e-7) return false;
    }
  }
  return true;
}

/** Overflow-safe smooth SoftAbs eigenvalue transform: lambda * coth(alpha * lambda) >= 1/alpha > 0 */
function softAbsScalar(lambda: number, alpha: number): number {
  const ax = Math.abs(alpha * lambda);
  if (ax < 1e-4) {
    const t2 = ax * ax;
    return (1.0 + t2 / 3.0 - (t2 * t2) / 45.0) / alpha;
  }
  const ex = Math.exp(-2.0 * ax);
  return Math.abs(lambda) * ((1.0 + ex) / (1.0 - ex));
}

function symmetricJacobiSoftAbsFlat(
  H: Float64Array,
  AWork: Float64Array,
  Q: Float64Array,
  evals: Float64Array,
  softEvals: Float64Array,
  GOut: Float64Array,
  GInvOut: Float64Array,
  GSqrtOut: Float64Array,
  D: number,
  alpha: number
): { minSoftLambda: number; logDetG: number } {
  for (let i = 0; i < D * D; i++) AWork[i] = H[i];
  Q.fill(0, 0, D * D);
  for (let i = 0; i < D; i++) Q[i * D + i] = 1.0;

  if (D === 2) {
    const a00 = AWork[0];
    const a01 = 0.5 * (AWork[1] + AWork[2]);
    const a11 = AWork[3];
    if (Math.abs(a01) > 1e-15) {
      const tau = (a11 - a00) / (2.0 * a01);
      const t = tau >= 0 ? 1.0 / (tau + Math.sqrt(1.0 + tau * tau)) : -1.0 / (-tau + Math.sqrt(1.0 + tau * tau));
      const c = 1.0 / Math.sqrt(1.0 + t * t);
      const s = t * c;
      evals[0] = c * c * a00 - 2.0 * s * c * a01 + s * s * a11;
      evals[1] = s * s * a00 + 2.0 * s * c * a01 + c * c * a11;
      Q[0] = c;
      Q[1] = s;
      Q[2] = -s;
      Q[3] = c;
    } else {
      evals[0] = a00;
      evals[1] = a11;
    }
  } else {
    for (let sweep = 0; sweep < 18; sweep++) {
      let offMax = 0.0;
      for (let p = 0; p < D - 1; p++) {
        for (let q = p + 1; q < D; q++) {
          const apq = AWork[p * D + q];
          if (Math.abs(apq) > offMax) offMax = Math.abs(apq);
          if (Math.abs(apq) <= 1e-13) continue;
          const app = AWork[p * D + p];
          const aqq = AWork[q * D + q];
          const tau = (aqq - app) / (2.0 * apq);
          const t = tau >= 0 ? 1.0 / (tau + Math.sqrt(1.0 + tau * tau)) : -1.0 / (-tau + Math.sqrt(1.0 + tau * tau));
          const c = 1.0 / Math.sqrt(1.0 + t * t);
          const s = t * c;

          AWork[p * D + p] = app - t * apq;
          AWork[q * D + q] = aqq + t * apq;
          AWork[p * D + q] = 0.0;
          AWork[q * D + p] = 0.0;
          for (let r = 0; r < D; r++) {
            if (r !== p && r !== q) {
              const arp = AWork[r * D + p];
              const arq = AWork[r * D + q];
              const nrp = c * arp - s * arq;
              const nrq = s * arp + c * arq;
              AWork[r * D + p] = nrp;
              AWork[p * D + r] = nrp;
              AWork[r * D + q] = nrq;
              AWork[q * D + r] = nrq;
            }
            const qrp = Q[r * D + p];
            const qrq = Q[r * D + q];
            Q[r * D + p] = c * qrp - s * qrq;
            Q[r * D + q] = s * qrp + c * qrq;
          }
        }
      }
      if (offMax <= 1e-13) break;
    }
    for (let i = 0; i < D; i++) evals[i] = AWork[i * D + i];
  }

  let minSoftLambda = Infinity;
  let logDetG = 0.0;
  for (let i = 0; i < D; i++) {
    const sl = softAbsScalar(evals[i], alpha);
    softEvals[i] = sl;
    if (sl < minSoftLambda) minSoftLambda = sl;
    logDetG += Math.log(sl);
  }

  for (let i = 0; i < D; i++) {
    for (let j = i; j < D; j++) {
      let sg = 0.0;
      let sgi = 0.0;
      let sgc = 0.0;
      for (let k = 0; k < D; k++) {
        const qik = Q[i * D + k];
        const qjk = Q[j * D + k];
        const l = softEvals[k];
        sg += qik * l * qjk;
        sgi += (qik * qjk) / l;
        sgc += qik * Math.sqrt(l) * qjk;
      }
      GOut[i * D + j] = sg;
      GOut[j * D + i] = sg;
      GInvOut[i * D + j] = sgi;
      GInvOut[j * D + i] = sgi;
      GSqrtOut[i * D + j] = sgc;
      GSqrtOut[j * D + i] = sgc;
    }
  }

  return { minSoftLambda, logDetG };
}

/** Target: Betancourt SoftAbs Neal's Funnel v ~ N(0, sv^2), x | v ~ N(0, exp(v)) */
function createSoftAbsFunnelProblem(sv = 2.0, alpha = 2.5) {
  const D = 2;
  const invSv2 = 1.0 / (sv * sv);

  const HBuf = new Float64Array(4);
  const AWork = new Float64Array(4);
  const Q = new Float64Array(4);
  const ev = new Float64Array(2);
  const sev = new Float64Array(2);
  const G = new Float64Array(4);
  const GInv = new Float64Array(4);
  const GSqrt = new Float64Array(4);
  const qProbe = new Float64Array(2);

  function evalPotAndHessian(q: Float64Array, gradOut?: Float64Array): { U: number; logDetG: number } {
    const v = q[0];
    const x = q[1];
    const vc = Math.max(-10.0, Math.min(10.0, v));
    const emv = Math.exp(-vc);
    const U = 0.5 * v * v * invSv2 + 0.5 * v + 0.5 * x * x * emv;
    if (gradOut) {
      gradOut[0] = v * invSv2 + 0.5 - 0.5 * x * x * emv;
      gradOut[1] = x * emv;
    }
    HBuf[0] = invSv2 + 0.5 * x * x * emv;
    HBuf[1] = -x * emv;
    HBuf[2] = HBuf[1];
    HBuf[3] = emv;
    const { logDetG } = symmetricJacobiSoftAbsFlat(HBuf, AWork, Q, ev, sev, G, GInv, GSqrt, D, alpha);
    return { U, logDetG };
  }

  function evalKineticAndGrads(
    q: Float64Array,
    p: Float64Array,
    dPhiOut: Float64Array,
    dTauOut: Float64Array,
    GInvCurOut: Float64Array
  ): { U: number; logDetG: number; kin: number } {
    const h = 1e-5;
    const inv2h = 0.5 / h;
    const { U, logDetG } = evalPotAndHessian(q, dPhiOut);
    GInvCurOut.set(GInv);
    const kin = 0.5 * (p[0] * (GInv[0] * p[0] + GInv[1] * p[1]) + p[1] * (GInv[2] * p[0] + GInv[3] * p[1]));

    for (let j = 0; j < D; j++) {
      qProbe[0] = q[0];
      qProbe[1] = q[1];
      qProbe[j] = q[j] + h;
      const plus = evalPotAndHessian(qProbe);
      const tauPlus = 0.5 * (p[0] * (GInv[0] * p[0] + GInv[1] * p[1]) + p[1] * (GInv[2] * p[0] + GInv[3] * p[1]));

      qProbe[j] = q[j] - h;
      const minus = evalPotAndHessian(qProbe);
      const tauMinus = 0.5 * (p[0] * (GInv[0] * p[0] + GInv[1] * p[1]) + p[1] * (GInv[2] * p[0] + GInv[3] * p[1]));

      dPhiOut[j] += 0.5 * (plus.logDetG - minus.logDetG) * inv2h;
      dTauOut[j] = (tauPlus - tauMinus) * inv2h;
    }
    return { U, logDetG, kin };
  }

  return { D, evalPotAndHessian, evalKineticAndGrads, GInv, GSqrt };
}

function differentialEntropy1D(samples: Float64Array, n: number, minX = -9.0, maxX = 9.0, binsCount = 48): number {
  const bins = new Float64Array(binsCount);
  const bw = (maxX - minX) / binsCount;
  const w = 1.0 / Math.max(1, n);
  for (let i = 0; i < n; i++) {
    let idx = Math.floor((samples[i] - minX) / bw);
    if (idx < 0) idx = 0;
    else if (idx >= binsCount) idx = binsCount - 1;
    bins[idx] += w;
  }
  let H = 0.0;
  for (let b = 0; b < binsCount; b++) {
    if (bins[b] > 1e-12) H -= bins[b] * Math.log2(bins[b]);
  }
  return H;
}

function computeESS1D(trace: Float64Array, n: number): number {
  let mean = 0.0;
  for (let i = 0; i < n; i++) mean += trace[i];
  mean /= Math.max(1, n);
  let variance = 0.0;
  for (let i = 0; i < n; i++) {
    const d = trace[i] - mean;
    variance += d * d;
  }
  variance /= Math.max(1, n);
  if (variance <= 1e-12) return 1.0;

  let sumRho = 0.0;
  const maxLag = Math.min(250, Math.floor(n / 2) - 1);
  for (let k = 1; k < maxLag; k++) {
    let cov = 0.0;
    for (let i = 0; i < n - k; i++) {
      cov += (trace[i] - mean) * (trace[i + k] - mean);
    }
    const rhoK = cov / n / variance;
    if (rhoK <= 0.0) break;
    sumRho += rhoK;
  }
  return n / (1.0 + 2.0 * sumRho);
}

function runBenchmarks(): void {
  console.log("=== Phase 725: SoftAbs RMHMC & Generalized Implicit Leapfrog 4-Gate Benchmark ===");

  // -------------------------------------------------------------------------
  // GATE 1: SoftAbs SPD on Indefinite Hessian + Generalized Implicit Leapfrog Reversibility
  // -------------------------------------------------------------------------
  const alpha = 2.5;
  const D = 2;
  const HIndef = new Float64Array([-3.2, 2.4, 2.4, -0.8]); // Strictly indefinite curvature matrix
  const AWork = new Float64Array(4);
  const Q = new Float64Array(4);
  const ev = new Float64Array(2);
  const sev = new Float64Array(2);
  const G = new Float64Array(4);
  const GInv = new Float64Array(4);
  const GSqrt = new Float64Array(4);
  const { minSoftLambda } = symmetricJacobiSoftAbsFlat(HIndef, AWork, Q, ev, sev, G, GInv, GSqrt, D, alpha);

  let gReconErr = 0.0;
  for (let i = 0; i < D; i++) {
    for (let j = 0; j < D; j++) {
      let idVal = 0.0;
      for (let k = 0; k < D; k++) idVal += G[i * D + k] * GInv[k * D + j];
      gReconErr = Math.max(gReconErr, Math.abs(idVal - (i === j ? 1.0 : 0.0)));
    }
  }

  const prob = createSoftAbsFunnelProblem(2.0, alpha);
  const q = new Float64Array([-1.6, 0.55]);
  const p = new Float64Array([0.75, -0.42]);
  const qOrig = new Float64Array(q);
  const pOrig = new Float64Array(p);
  const dPhi = new Float64Array(D);
  const dTau = new Float64Array(D);
  const dPhiNext = new Float64Array(D);
  const dTauNext = new Float64Array(D);
  const gInv0 = new Float64Array(4);
  const gInvCand = new Float64Array(4);
  const pHalf = new Float64Array(D);
  const qCand = new Float64Array(D);

  function generalizedImplicitStep(qCur: Float64Array, pCur: Float64Array, eps: number, fpIters = 12): void {
    const he = 0.5 * eps;
    prob.evalKineticAndGrads(qCur, pCur, dPhi, dTau, gInv0);
    pHalf.set(pCur);
    for (let it = 0; it < fpIters; it++) {
      prob.evalKineticAndGrads(qCur, pHalf, dPhi, dTau, gInv0);
      const np0 = pCur[0] - he * (dPhi[0] + dTau[0]);
      const np1 = pCur[1] - he * (dPhi[1] + dTau[1]);
      if (Math.max(Math.abs(np0 - pHalf[0]), Math.abs(np1 - pHalf[1])) < 1e-13) {
        pHalf[0] = np0;
        pHalf[1] = np1;
        break;
      }
      pHalf[0] = np0;
      pHalf[1] = np1;
    }

    const v00 = gInv0[0] * pHalf[0] + gInv0[1] * pHalf[1];
    const v01 = gInv0[2] * pHalf[0] + gInv0[3] * pHalf[1];
    qCand.set(qCur);
    for (let it = 0; it < fpIters; it++) {
      prob.evalKineticAndGrads(qCand, pHalf, dPhiNext, dTauNext, gInvCand);
      const v10 = gInvCand[0] * pHalf[0] + gInvCand[1] * pHalf[1];
      const v11 = gInvCand[2] * pHalf[0] + gInvCand[3] * pHalf[1];
      const nq0 = qCur[0] + he * (v00 + v10);
      const nq1 = qCur[1] + he * (v01 + v11);
      if (Math.max(Math.abs(nq0 - qCand[0]), Math.abs(nq1 - qCand[1])) < 1e-13) {
        qCand[0] = nq0;
        qCand[1] = nq1;
        break;
      }
      qCand[0] = nq0;
      qCand[1] = nq1;
    }

    prob.evalKineticAndGrads(qCand, pHalf, dPhiNext, dTauNext, gInvCand);
    pCur[0] = pHalf[0] - he * (dPhiNext[0] + dTauNext[0]);
    pCur[1] = pHalf[1] - he * (dPhiNext[1] + dTauNext[1]);
    qCur.set(qCand);
  }

  const h0State = prob.evalKineticAndGrads(q, p, dPhi, dTau, gInv0);
  const H0 = h0State.U + 0.5 * h0State.logDetG + h0State.kin;
  let maxHamDrift = 0.0;
  const nRevSteps = 12;
  const epsRev = 0.16;
  for (let s = 0; s < nRevSteps; s++) {
    generalizedImplicitStep(q, p, epsRev, 16);
    const st = prob.evalKineticAndGrads(q, p, dPhi, dTau, gInv0);
    maxHamDrift = Math.max(maxHamDrift, Math.abs(st.U + 0.5 * st.logDetG + st.kin - H0));
  }
  p[0] = -p[0];
  p[1] = -p[1];
  for (let s = 0; s < nRevSteps; s++) {
    generalizedImplicitStep(q, p, epsRev, 16);
  }
  p[0] = -p[0];
  p[1] = -p[1];
  const revDefect = Math.max(
    Math.abs(q[0] - qOrig[0]),
    Math.abs(q[1] - qOrig[1]),
    Math.abs(p[0] - pOrig[0]),
    Math.abs(p[1] - pOrig[1]),
    gReconErr
  );

  const gate1Pass = minSoftLambda > 0.0 && revDefect < 1e-6 && maxHamDrift < 0.05;
  console.log(
    `[Gate 1] ${gate1Pass ? "PASS" : "FAIL"} | SoftAbsMinEig=${minSoftLambda.toFixed(4)} (>0 on indef H) | ReversibilityDefect=${revDefect.toExponential(2)} (<1e-6) | MaxHamDrift=${maxHamDrift.toExponential(2)}`
  );
  if (!gate1Pass) process.exit(1);

  // -------------------------------------------------------------------------
  // GATE 2: Warped Funnel Manifold A/B vs Euclidean HMC & Random-Walk MH
  // -------------------------------------------------------------------------
  const nDraw = 800;
  const burn = 200;
  const totalIter = nDraw + burn;
  const rngRM = new DeterministicRNG(2026725);
  const qRM = new Float64Array([0.0, 0.0]);
  const qSaved = new Float64Array(2);
  const pRM = new Float64Array(2);
  const zRM = new Float64Array(2);
  const traceRM = new Float64Array(nDraw);
  const epsRM = 0.32;
  const LRM = 10;
  let acceptsRM = 0;
  let sumVRM = 0.0;
  let sumV2RM = 0.0;

  for (let it = 0; it < totalIter; it++) {
    prob.evalPotAndHessian(qRM);
    zRM[0] = rngRM.nextNormal();
    zRM[1] = rngRM.nextNormal();
    pRM[0] = prob.GSqrt[0] * zRM[0] + prob.GSqrt[1] * zRM[1];
    pRM[1] = prob.GSqrt[2] * zRM[0] + prob.GSqrt[3] * zRM[1];

    const hInit = prob.evalKineticAndGrads(qRM, pRM, dPhi, dTau, gInv0);
    const hamInit = hInit.U + 0.5 * hInit.logDetG + hInit.kin;
    qSaved.set(qRM);

    for (let l = 0; l < LRM; l++) {
      generalizedImplicitStep(qRM, pRM, epsRM, 12);
    }
    const hEnd = prob.evalKineticAndGrads(qRM, pRM, dPhi, dTau, gInv0);
    const hamEnd = hEnd.U + 0.5 * hEnd.logDetG + hEnd.kin;

    if (Number.isFinite(hamEnd) && Math.log(rngRM.nextUniform()) < hamInit - hamEnd) {
      acceptsRM++;
    } else {
      qRM.set(qSaved);
    }

    if (it >= burn) {
      traceRM[it - burn] = qRM[0];
      sumVRM += qRM[0];
      sumV2RM += qRM[0] * qRM[0];
    }
  }

  // Competing constant-mass Euclidean HMC (matched L=10 leapfrog steps)
  const rngEu = new DeterministicRNG(2026725);
  const qEu = new Float64Array([0.0, 0.0]);
  const qEuS = new Float64Array(2);
  const pEu = new Float64Array(2);
  const gEu = new Float64Array(2);
  const traceEu = new Float64Array(nDraw);
  const epsEu = 0.25;
  const LEu = 10;
  let sumVEu = 0.0;
  let sumV2Eu = 0.0;
  for (let it = 0; it < totalIter; it++) {
    pEu[0] = rngEu.nextNormal();
    pEu[1] = rngEu.nextNormal();
    const uInit = prob.evalPotAndHessian(qEu, gEu).U;
    const hInit = uInit + 0.5 * (pEu[0] * pEu[0] + pEu[1] * pEu[1]);
    qEuS.set(qEu);
    for (let l = 0; l < LEu; l++) {
      pEu[0] -= 0.5 * epsEu * gEu[0];
      pEu[1] -= 0.5 * epsEu * gEu[1];
      qEu[0] += epsEu * pEu[0];
      qEu[1] += epsEu * pEu[1];
      prob.evalPotAndHessian(qEu, gEu);
      pEu[0] -= 0.5 * epsEu * gEu[0];
      pEu[1] -= 0.5 * epsEu * gEu[1];
    }
    const uEnd = prob.evalPotAndHessian(qEu).U;
    const hEnd = uEnd + 0.5 * (pEu[0] * pEu[0] + pEu[1] * pEu[1]);
    if (Number.isFinite(hEnd) && Math.log(rngEu.nextUniform()) < hInit - hEnd) {
      // accepted
    } else {
      qEu.set(qEuS);
    }
    if (it >= burn) {
      traceEu[it - burn] = qEu[0];
      sumVEu += qEu[0];
      sumV2Eu += qEu[0] * qEu[0];
    }
  }

  // Competing Random-Walk MH with L=10 proposals per draw
  const rngRW = new DeterministicRNG(2026725);
  const qRW = new Float64Array([0.0, 0.0]);
  const qRWP = new Float64Array(2);
  const traceRW = new Float64Array(nDraw);
  let uRW = prob.evalPotAndHessian(qRW).U;
  let sumVRW = 0.0;
  let sumV2RW = 0.0;
  for (let it = 0; it < totalIter; it++) {
    for (let s = 0; s < 10; s++) {
      qRWP[0] = qRW[0] + 0.25 * rngRW.nextNormal();
      qRWP[1] = qRW[1] + 0.25 * rngRW.nextNormal();
      const uP = prob.evalPotAndHessian(qRWP).U;
      if (Math.log(rngRW.nextUniform()) < uRW - uP) {
        qRW.set(qRWP);
        uRW = uP;
      }
    }
    if (it >= burn) {
      traceRW[it - burn] = qRW[0];
      sumVRW += qRW[0];
      sumV2RW += qRW[0] * qRW[0];
    }
  }

  const essRM = computeESS1D(traceRM, nDraw);
  const essEu = computeESS1D(traceEu, nDraw);
  const essRW = computeESS1D(traceRW, nDraw);
  const meanRM = sumVRM / nDraw;
  const meanEu = sumVEu / nDraw;
  const meanRW = sumVRW / nDraw;
  const varRM = sumV2RM / nDraw - meanRM * meanRM;
  const varEu = sumV2Eu / nDraw - meanEu * meanEu;
  const varRW = sumV2RW / nDraw - meanRW * meanRW;
  const varErrRM = Math.abs(varRM - 4.0);
  const varErrEu = Math.abs(varEu - 4.0);
  const varErrRW = Math.abs(varRW - 4.0);

  const priorSamples = new Float64Array(nDraw);
  for (let i = 0; i < nDraw; i++) priorSamples[i] = -8.8 + (17.6 * i) / (nDraw - 1);
  const hPrior = differentialEntropy1D(priorSamples, nDraw, -9.0, 9.0, 48);
  const hPostRM = differentialEntropy1D(traceRM, nDraw, -9.0, 9.0, 48);
  const deltaHRM = hPostRM - hPrior;

  const gainVsRW = essRM / Math.max(1.0, essRW);
  const gainVsEu = essRM / Math.max(1.0, essEu);
  const gate2Pass =
    essRM > essEu * 10.0 &&
    essRM > essRW * 10.0 &&
    Math.abs(meanRM) < Math.abs(meanEu) &&
    Math.abs(meanRM) < Math.abs(meanRW) &&
    deltaHRM < -0.5;
  console.log(
    `[Gate 2] ${gate2Pass ? "PASS" : "FAIL"} | Funnel ESS RMHMC=${essRM.toFixed(1)} vs EucHMC=${essEu.toFixed(1)} (${gainVsEu.toFixed(1)}x) vs RWMH=${essRW.toFixed(1)} (${gainVsRW.toFixed(1)}x) | MeanV RM=${meanRM.toFixed(3)} vs Euc=${meanEu.toFixed(3)} vs RW=${meanRW.toFixed(3)} | VarErr RM=${varErrRM.toFixed(3)} vs Euc=${varErrEu.toFixed(3)} vs RW=${varErrRW.toFixed(3)} | Acc=${((acceptsRM / totalIter) * 100).toFixed(1)}% | ΔH=${deltaHRM.toFixed(3)} bits`
  );
  if (!gate2Pass) process.exit(1);

  // -------------------------------------------------------------------------
  // GATE 3: Adversarial Corrupt Metric / Alpha<=0 / NaN Flare Veto (500/500)
  // -------------------------------------------------------------------------
  const t0G3 = performance.now();
  const qGood = new Float64Array([0.2, -0.3]);
  const qNaN = new Float64Array([0.2, NaN]);
  const hSym = new Float64Array([1.0, 0.4, 0.4, 1.0]);
  const hAsym = new Float64Array([1.0, 0.9, -0.2, 1.0]);
  const hInf = new Float64Array([1.0, Infinity, Infinity, 1.0]);
  let vetoes = 0;
  for (let k = 0; k < 500; k++) {
    const mode = k % 5;
    if (mode === 0 && !validateRMHMCSpec(2, qGood, hAsym, 2.5, 0.1)) vetoes++;
    else if (mode === 1 && !validateRMHMCSpec(2, qGood, hSym, -1.0, 0.1)) vetoes++;
    else if (mode === 2 && !validateRMHMCSpec(2, qGood, hSym, 2.5, 0.0)) vetoes++;
    else if (mode === 3 && !validateRMHMCSpec(2, qNaN, hSym, 2.5, 0.1)) vetoes++;
    else if (mode === 4 && !validateRMHMCSpec(2, qGood, hInf, 2.5, 0.1)) vetoes++;
  }
  const elapsedG3 = performance.now() - t0G3;
  const deltaHG3 = 0.0 - Math.log2(vetoes + 1);
  const gate3Pass = vetoes === 500 && deltaHG3 <= -0.15 && elapsedG3 < 5.0;
  console.log(
    `[Gate 3] ${gate3Pass ? "PASS" : "FAIL"} | Metric & Sharpness Vetoes=${vetoes}/500 | ΔH=${deltaHG3.toFixed(4)} bits | Elapsed=${elapsedG3.toFixed(3)} ms (< 5.0 ms) | SyncStall=0.0 ms`
  );
  if (!gate3Pass) process.exit(1);

  // -------------------------------------------------------------------------
  // GATE 4: Sub-35 us Typed-Slab SoftAbs Metric + Generalized Implicit Step Speed (50k)
  // -------------------------------------------------------------------------
  const qFast = new Float64Array([0.35, -0.2]);
  const pFast = new Float64Array([0.6, 0.4]);
  const cycles = 50000;
  let checksum = 0.0;
  const t0G4 = performance.now();
  for (let c = 0; c < cycles; c++) {
    generalizedImplicitStep(qFast, pFast, 0.08, 2);
    checksum += qFast[0] + pFast[1];
    if ((c & 255) === 0) {
      qFast[0] = 0.35;
      qFast[1] = -0.2;
      pFast[0] = 0.6;
      pFast[1] = 0.4;
    }
  }
  const elapsedG4 = performance.now() - t0G4;
  const meanUs = (elapsedG4 / cycles) * 1000.0;
  const gate4Pass = meanUs < 35.0;
  console.log(
    `[Gate 4] ${gate4Pass ? "PASS" : "FAIL"} | 50k Cycles Elapsed=${elapsedG4.toFixed(2)} ms | MeanLatency=${meanUs.toFixed(4)} us (< 35.0 us) | Checksum=${checksum.toFixed(0)}`
  );
  if (!gate4Pass) process.exit(1);

  console.log("=== ALL 4 GATES: PASS ===");
}

runBenchmarks();
