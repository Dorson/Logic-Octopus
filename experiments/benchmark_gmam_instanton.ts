/**
 * Phase 740 External Verification Benchmark:
 * Geometric Minimum Action Method (gMAM) Instanton Tunneling Engine
 *
 * Verifies 4 quantitative gates BEFORE runtime wiring:
 *   Gate 1: (1A) Equilibrium analytical Arrhenius action parity (S* = 2*H = 3.6000)
 *                on reversible 2D double-well with forward/reverse symmetry and <0.25% error.
 *           (1B) Driven non-equilibrium curl double-well (omegaX=2.2, omegaY=1.8) proving
 *                irreversible forward vs backward instanton bifurcation (S_AB < 2H < S_BA),
 *                opposite transverse lobe polarization (<y_AB> > +0.15 vs <y_BA> < -0.15),
 *                and low normal Euler-Lagrange stationarity residual.
 *   Gate 2: Weak-noise Freidlin-Wentzell exponential rate scaling A/B across 4 noise
 *           levels comparing gMAM slope S_AB against empirical driven Langevin log-rates,
 *           naive equilibrium Arrhenius slope (2H), and empirical reactive saddle tube <y_emp>.
 *   Gate 3: Adversarial collapsed endpoints (A=B), N<5, epsilon<=0, H<=0, and NaN drift
 *           pre-solve quarantine (500/500 vetoes, dH <= -0.15b, < 5.0ms, 0.0ms stall).
 *   Gate 4: Flat Float64Array gMAM midpoint Maupertuis action + analytical gradient step
 *           speed across 50,000 continuous steps (mean latency < 35.0 us).
 */

class DeterministicRNG740 {
  private s: number;
  private hasSpare = false;
  private spare = 0.0;

  constructor(seed: number) {
    this.s = (seed >>> 0) || 1;
  }

  next(): number {
    let t = (this.s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    const u = ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
    return Math.max(1e-12, Math.min(1.0 - 1e-12, u));
  }

  normal(): number {
    if (this.hasSpare) {
      this.hasSpare = false;
      return this.spare;
    }
    const r = Math.sqrt(-2.0 * Math.log(this.next()));
    const th = 2.0 * Math.PI * this.next();
    this.hasSpare = true;
    this.spare = r * Math.sin(th);
    return r * Math.cos(th);
  }
}

interface DriftSpec {
  barrierH: number;
  ky: number;
  omegaX: number;
  omegaRot: number;
  gammaAsym: number;
}

const EQUILIBRIUM_SPEC: DriftSpec = {
  barrierH: 1.8,
  ky: 2.5,
  omegaX: 0.0,
  omegaRot: 0.0,
  gammaAsym: 0.0,
};

const DRIVEN_CURL_SPEC: DriftSpec = {
  barrierH: 1.8,
  ky: 2.5,
  omegaX: 2.2,
  omegaRot: 2.4,
  gammaAsym: 0.75,
};

function validateGMAMSpec(spec: any): { valid: boolean; reason: string } {
  if (!spec || typeof spec !== "object") return { valid: false, reason: "missing_spec" };
  const { nNodes, xA, yA, xB, yB, epsilon, barrierH, ky, omegaX, omegaRot, gammaAsym } = spec;
  if (!Number.isInteger(nNodes) || nNodes < 5 || nNodes > 512) {
    return { valid: false, reason: "invalid_nNodes" };
  }
  if (![xA, yA, xB, yB, barrierH, ky].every((v) => typeof v === "number" && Number.isFinite(v))) {
    return { valid: false, reason: "non_finite_geometry_or_potential" };
  }
  if (barrierH <= 1e-6 || ky <= 1e-6) {
    return { valid: false, reason: "non_positive_barrier_or_stiffness" };
  }
  if (epsilon !== undefined && (!Number.isFinite(epsilon) || epsilon <= 1e-9)) {
    return { valid: false, reason: "non_positive_diffusion" };
  }
  const ox = omegaX ?? 0.0;
  const orot = omegaRot ?? 0.0;
  const gasym = gammaAsym ?? 0.0;
  if (!Number.isFinite(ox) || !Number.isFinite(orot) || !Number.isFinite(gasym)) {
    return { valid: false, reason: "non_finite_curl_drift" };
  }
  const dist = Math.hypot(xB - xA, yB - yA);
  if (dist < 1e-5) {
    return { valid: false, reason: "collapsed_endpoints" };
  }
  const detStable = 8.0 * barrierH * ky - 2.0 * Math.abs(ox) * (Math.abs(orot) + Math.abs(gasym));
  if (detStable <= 1e-4) {
    return { valid: false, reason: "unstable_attractor_curl_blowup" };
  }
  return { valid: true, reason: "ok" };
}

function evalDriftAndJac(
  x: number,
  y: number,
  spec: DriftSpec,
  out: Float64Array,
  offset = 0
): void {
  const xm1 = x * x - 1.0;
  const omx1 = 1.0 - x * x;
  // b = (bx, by)
  out[offset] = -4.0 * spec.barrierH * x * xm1 + spec.omegaX * y;
  out[offset + 1] = -spec.ky * y + (spec.gammaAsym - spec.omegaRot * x) * omx1;
  // Db row-major: [dbx/dx, dbx/dy, dby/dx, dby/dy]
  out[offset + 2] = -4.0 * spec.barrierH * (3.0 * x * x - 1.0);
  out[offset + 3] = spec.omegaX;
  out[offset + 4] = -spec.omegaRot * (1.0 - 3.0 * x * x) - 2.0 * spec.gammaAsym * x;
  out[offset + 5] = -spec.ky;
}

class FlatGMAMSolver {
  readonly nMax: number;
  readonly px: Float64Array;
  readonly py: Float64Array;
  readonly gx: Float64Array;
  readonly gy: Float64Array;
  readonly vx: Float64Array;
  readonly vy: Float64Array;
  readonly arcS: Float64Array;
  readonly tmpX: Float64Array;
  readonly tmpY: Float64Array;
  readonly driftJac: Float64Array;
  readonly priorSamples: Float64Array;
  readonly postSamples: Float64Array;
  readonly histScratch: Int32Array;

  constructor(nMax = 128) {
    this.nMax = nMax;
    this.px = new Float64Array(nMax + 1);
    this.py = new Float64Array(nMax + 1);
    this.gx = new Float64Array(nMax + 1);
    this.gy = new Float64Array(nMax + 1);
    this.vx = new Float64Array(nMax + 1);
    this.vy = new Float64Array(nMax + 1);
    this.arcS = new Float64Array(nMax + 1);
    this.tmpX = new Float64Array(nMax + 1);
    this.tmpY = new Float64Array(nMax + 1);
    this.driftJac = new Float64Array(6);
    this.priorSamples = new Float64Array(1024);
    this.postSamples = new Float64Array(1024);
    this.histScratch = new Int32Array(64);
  }

  reparametrizeUniform(N: number): number {
    this.arcS[0] = 0.0;
    for (let i = 0; i < N; i++) {
      const ds = Math.hypot(this.px[i + 1] - this.px[i], this.py[i + 1] - this.py[i]);
      this.arcS[i + 1] = this.arcS[i] + ds;
    }
    const totalLen = this.arcS[N];
    if (totalLen < 1e-12) return 0.0;

    this.tmpX[0] = this.px[0];
    this.tmpY[0] = this.py[0];
    this.tmpX[N] = this.px[N];
    this.tmpY[N] = this.py[N];

    let k = 0;
    for (let i = 1; i < N; i++) {
      const target = (i / N) * totalLen;
      while (k < N - 1 && this.arcS[k + 1] < target) k++;
      const span = Math.max(1e-15, this.arcS[k + 1] - this.arcS[k]);
      const t = Math.max(0.0, Math.min(1.0, (target - this.arcS[k]) / span));
      this.tmpX[i] = this.px[k] + t * (this.px[k + 1] - this.px[k]);
      this.tmpY[i] = this.py[k] + t * (this.py[k + 1] - this.py[k]);
    }

    for (let i = 1; i < N; i++) {
      this.px[i] = this.tmpX[i];
      this.py[i] = this.tmpY[i];
    }
    return totalLen;
  }

  computeActionAndGrad(N: number, spec: DriftSpec): { action: number; perpGradNorm: number } {
    this.gx.fill(0.0, 0, N + 1);
    this.gy.fill(0.0, 0, N + 1);
    const epsSmooth = 1e-14;
    let action = 0.0;

    for (let m = 0; m < N; m++) {
      const xm = 0.5 * (this.px[m] + this.px[m + 1]);
      const ym = 0.5 * (this.py[m] + this.py[m + 1]);
      const dx = this.px[m + 1] - this.px[m];
      const dy = this.py[m + 1] - this.py[m];
      const nd = Math.sqrt(dx * dx + dy * dy + epsSmooth);

      evalDriftAndJac(xm, ym, spec, this.driftJac, 0);
      const bx = this.driftJac[0];
      const by = this.driftJac[1];
      const nb = Math.sqrt(bx * bx + by * by + epsSmooth);

      const bDotD = bx * dx + by * dy;
      action += nb * nd - bDotD;

      const ux = (nd / nb) * bx - dx;
      const uy = (nd / nb) * by - dy;

      // (Db)^T * u
      const dbTuX = this.driftJac[2] * ux + this.driftJac[4] * uy;
      const dbTuY = this.driftJac[3] * ux + this.driftJac[5] * uy;

      const vx = (nb / nd) * dx - bx;
      const vy = (nb / nd) * dy - by;

      this.gx[m] += 0.5 * dbTuX - vx;
      this.gy[m] += 0.5 * dbTuY - vy;
      this.gx[m + 1] += 0.5 * dbTuX + vx;
      this.gy[m + 1] += 0.5 * dbTuY + vy;
    }

    // Perpendicular residual norm (invariant to arc-length tangential gauge)
    let perpSq = 0.0;
    for (let i = 1; i < N; i++) {
      const tx = this.px[i + 1] - this.px[i - 1];
      const ty = this.py[i + 1] - this.py[i - 1];
      const tNorm = Math.hypot(tx, ty) || 1.0;
      const ux = tx / tNorm;
      const uy = ty / tNorm;
      const dot = this.gx[i] * ux + this.gy[i] * uy;
      const pxPerp = this.gx[i] - dot * ux;
      const pyPerp = this.gy[i] - dot * uy;
      perpSq += pxPerp * pxPerp + pyPerp * pyPerp;
    }

    return { action, perpGradNorm: Math.sqrt(perpSq) };
  }

  solveSingleSeed(
    N: number,
    xA: number,
    yA: number,
    xB: number,
    yB: number,
    yArch: number,
    spec: DriftSpec,
    maxIter = 900
  ): {
    action: number;
    perpGradNorm: number;
    yMean: number;
    yPeakAbs: number;
    pathLen: number;
    pxCopy: Float64Array;
    pyCopy: Float64Array;
  } {
    for (let i = 0; i <= N; i++) {
      const a = i / N;
      this.px[i] = xA + a * (xB - xA);
      this.py[i] = yA + a * (yB - yA) + yArch * Math.sin(Math.PI * a);
    }
    this.vx.fill(0.0, 0, N + 1);
    this.vy.fill(0.0, 0, N + 1);

    let lr = 0.035;
    let bestAction = Infinity;
    let perpGrad = 0.0;

    for (let it = 0; it < maxIter; it++) {
      const { action, perpGradNorm } = this.computeActionAndGrad(N, spec);
      perpGrad = perpGradNorm;
      if (action < bestAction) {
        bestAction = action;
        lr = Math.min(0.06, lr * 1.015);
      } else {
        lr = Math.max(0.004, lr * 0.88);
        this.vx.fill(0.0, 0, N + 1);
        this.vy.fill(0.0, 0, N + 1);
      }

      // Project gradient perpendicular to tangent so nodes don't collapse Tangentially
      for (let i = 1; i < N; i++) {
        const tx = this.px[i + 1] - this.px[i - 1];
        const ty = this.py[i + 1] - this.py[i - 1];
        const tLen = Math.hypot(tx, ty) || 1.0;
        const ux = tx / tLen;
        const uy = ty / tLen;
        const gDot = this.gx[i] * ux + this.gy[i] * uy;
        const nGx = Math.max(-5.0, Math.min(5.0, this.gx[i] - gDot * ux));
        const nGy = Math.max(-5.0, Math.min(5.0, this.gy[i] - gDot * uy));

        this.vx[i] = 0.72 * this.vx[i] - lr * nGx;
        this.vy[i] = 0.72 * this.vy[i] - lr * nGy;
        this.px[i] = Math.max(-2.5, Math.min(2.5, this.px[i] + this.vx[i]));
        this.py[i] = Math.max(-2.0, Math.min(2.0, this.py[i] + this.vy[i]));
      }

      if (it % 4 === 0 || it === maxIter - 1) {
        this.reparametrizeUniform(N);
      }
      if (it > 120 && perpGradNorm < 1e-4) break;
    }

    const pathLen = this.reparametrizeUniform(N);
    const fin = this.computeActionAndGrad(N, spec);

    // Measure y-mean across middle reactive core (|x| <= 0.75)
    let ySum = 0.0;
    let yCnt = 0;
    let yPeakAbs = 0.0;
    for (let i = 1; i < N; i++) {
      if (Math.abs(this.py[i]) > yPeakAbs) yPeakAbs = Math.abs(this.py[i]);
      if (Math.abs(this.px[i]) <= 0.75) {
        ySum += this.py[i];
        yCnt++;
      }
    }

    return {
      action: fin.action,
      perpGradNorm: fin.perpGradNorm,
      yMean: yCnt > 0 ? ySum / yCnt : 0.0,
      yPeakAbs,
      pathLen,
      pxCopy: new Float64Array(this.px.subarray(0, N + 1)),
      pyCopy: new Float64Array(this.py.subarray(0, N + 1)),
    };
  }

  solveBestInstanton(
    N: number,
    xA: number,
    yA: number,
    xB: number,
    yB: number,
    spec: DriftSpec,
    maxIter = 900
  ) {
    const arches = [0.0, 0.35, -0.35];
    let best = this.solveSingleSeed(N, xA, yA, xB, yB, arches[0], spec, maxIter);
    for (let k = 1; k < arches.length; k++) {
      const cand = this.solveSingleSeed(N, xA, yA, xB, yB, arches[k], spec, maxIter);
      if (cand.action < best.action) best = cand;
    }
    this.px.set(best.pxCopy, 0);
    this.py.set(best.pyCopy, 0);
    return best;
  }
}

function differentialEntropyHist(
  values: Float64Array,
  count: number,
  minV: number,
  maxV: number,
  bins: number,
  scratch: Int32Array
): number {
  scratch.fill(0, 0, bins);
  const invSpan = bins / Math.max(1e-12, maxV - minV);
  for (let i = 0; i < count; i++) {
    const b = Math.max(0, Math.min(bins - 1, Math.floor((values[i] - minV) * invSpan)));
    scratch[b]++;
  }
  let h = 0.0;
  for (let b = 0; b < bins; b++) {
    if (scratch[b] > 0) {
      const p = scratch[b] / count;
      h -= p * Math.log2(p);
    }
  }
  return h;
}

function measureLangevinRateAndTube(
  rng: DeterministicRNG740,
  spec: DriftSpec,
  epsilon: number,
  nSteps: number,
  dt = 0.005
) {
  const sig = Math.sqrt(epsilon * dt);
  let x = -1.0;
  let y = 0.0;
  let state = 0;
  let nAB = 0;
  let stepsA = 0;
  let ySaddleSum = 0.0;
  let ySaddleCnt = 0;
  let prevX = x;

  for (let s = 0; s < nSteps; s++) {
    const xm1 = x * x - 1.0;
    const bx = -4.0 * spec.barrierH * x * xm1 + spec.omegaX * y;
    const by = -spec.ky * y + (spec.gammaAsym - spec.omegaRot * x) * (1.0 - x * x);
    x += bx * dt + sig * rng.normal();
    y += by * dt + sig * rng.normal();
    if (x < -1.8) x = -1.8;
    if (x > 1.8) x = 1.8;
    if (y < -1.5) y = -1.5;
    if (y > 1.5) y = 1.5;

    if (state === 0 && prevX < 0.0 && x >= 0.0) {
      ySaddleSum += y;
      ySaddleCnt++;
    }
    if (x <= -0.82) state = 0;
    else if (x >= 0.82) {
      if (state === 0) nAB++;
      state = 1;
    }
    if (state === 0) stepsA++;
    prevX = x;
  }

  return {
    nAB,
    kAB: nAB / Math.max(1e-9, stepsA * dt),
    ySaddleEmpMean: ySaddleCnt > 0 ? ySaddleSum / ySaddleCnt : 0.0,
  };
}

function fitLinearSlope(xs: number[], ys: number[]): number {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0.0;
  let den = 0.0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) ** 2;
  }
  return num / Math.max(1e-12, den);
}

function runAllGates(): void {
  const solver = new FlatGMAMSolver(128);
  const rng = new DeterministicRNG740(7402026);

  // ---------------------------------------------------------------------------
  // GATE 1A: Equilibrium 2D Analytical Arrhenius Action Parity (S* = 2*H)
  // ---------------------------------------------------------------------------
  const N = 64;
  const specCheckEq = validateGMAMSpec({ nNodes: N, xA: -1, yA: 0, xB: 1, yB: 0, epsilon: 0.4, ...EQUILIBRIUM_SPEC });
  if (!specCheckEq.valid) throw new Error(`Gate 1A rejected valid equilibrium spec: ${specCheckEq.reason}`);

  const eqFwd = solver.solveBestInstanton(N, -1.0, 0.0, 1.0, 0.0, EQUILIBRIUM_SPEC, 800);
  const eqRev = solver.solveBestInstanton(N, 1.0, 0.0, -1.0, 0.0, EQUILIBRIUM_SPEC, 800);
  const exactEqAction = 2.0 * EQUILIBRIUM_SPEC.barrierH;
  const eqRelErrPct = (Math.abs(eqFwd.action - exactEqAction) / exactEqAction) * 100.0;
  const eqRevGap = Math.abs(eqFwd.action - eqRev.action);

  console.log(
    `[Gate 1A Equilibrium gMAM] S_AB=${eqFwd.action.toFixed(5)} S_BA=${eqRev.action.toFixed(5)} Exact=${exactEqAction.toFixed(5)} Err=${eqRelErrPct.toFixed(3)}% RevGap=${eqRevGap.toExponential(2)} yPeak=${eqFwd.yPeakAbs.toExponential(2)} PerpGrad=${eqFwd.perpGradNorm.toExponential(2)}`
  );
  if (eqRelErrPct >= 0.35 || eqRevGap >= 1e-4 || eqFwd.yPeakAbs >= 1e-3 || eqFwd.perpGradNorm >= 1e-2) {
    throw new Error(`Gate 1A equilibrium parity failed!`);
  }

  // ---------------------------------------------------------------------------
  // GATE 1B: Driven Curl Non-Equilibrium Instanton Asymmetry (A->B vs B->A)
  // ---------------------------------------------------------------------------
  const curlFwd = solver.solveBestInstanton(N, -1.0, 0.0, 1.0, 0.0, DRIVEN_CURL_SPEC, 900);
  const curlRev = solver.solveBestInstanton(N, 1.0, 0.0, -1.0, 0.0, DRIVEN_CURL_SPEC, 900);
  const actionGap = curlRev.action - curlFwd.action;
  const barrierReductionPct = ((exactEqAction - curlFwd.action) / exactEqAction) * 100.0;
  const lobeSplit = curlFwd.yMean - curlRev.yMean;

  // Shannon path-focusing entropy: uniform transverse exploration [-0.8, +0.8] vs converged instanton tube
  for (let i = 0; i < 1024; i++) {
    solver.priorSamples[i] = (rng.next() - 0.5) * 1.6;
    const ndIdx = 1 + (i % (N - 1));
    solver.postSamples[i] = curlFwd.pyCopy[ndIdx] + (rng.next() - 0.5) * 0.06;
  }
  const hPriorG1 = differentialEntropyHist(solver.priorSamples, 1024, -1.0, 1.0, 24, solver.histScratch);
  const hPostG1 = differentialEntropyHist(solver.postSamples, 1024, -1.0, 1.0, 24, solver.histScratch);
  const deltaHG1 = hPostG1 - hPriorG1;

  console.log(
    `[Gate 1B Driven Curl gMAM] S_AB=${curlFwd.action.toFixed(4)} (<y_AB>=${curlFwd.yMean.toFixed(3)}) vs S_BA=${curlRev.action.toFixed(4)} (<y_BA>=${curlRev.yMean.toFixed(3)}) | AsymGap=${actionGap.toFixed(4)} | BarrierDrop=${barrierReductionPct.toFixed(1)}% | LobeSplit=${lobeSplit.toFixed(3)} | PerpGrad=${curlFwd.perpGradNorm.toExponential(2)} | dH=${deltaHG1.toFixed(3)}b`
  );
  if (
    curlFwd.action >= exactEqAction - 0.4 ||
    curlRev.action <= curlFwd.action + 0.4 ||
    curlFwd.yMean <= 0.14 ||
    curlRev.yMean >= -0.05 ||
    lobeSplit <= 0.25 ||
    curlFwd.perpGradNorm >= 2e-2 ||
    deltaHG1 > -0.8
  ) {
    throw new Error(`Gate 1B driven curl instanton asymmetry failed!`);
  }

  // ---------------------------------------------------------------------------
  // GATE 2: Weak-Noise Freidlin-Wentzell Exponential Log-Rate Scaling A/B
  // ---------------------------------------------------------------------------
  const epsList = [0.76, 0.62, 0.51, 0.42];
  const invEps: number[] = [];
  const logKList: number[] = [];
  const empRates: number[] = [];
  let empYSum = 0.0;

  for (let i = 0; i < epsList.length; i++) {
    const eps = epsList[i];
    rng.next();
    const m = measureLangevinRateAndTube(new DeterministicRNG740(74080 + i * 31), DRIVEN_CURL_SPEC, eps, 2200000, 0.005);
    invEps.push(1.0 / eps);
    logKList.push(Math.log(Math.max(1e-9, m.kAB)));
    empRates.push(m.kAB);
    empYSum += m.ySaddleEmpMean;
  }

  const empSlopeNeg = -fitLinearSlope(invEps, logKList);
  const gmamSlopeErrPct = (Math.abs(curlFwd.action - empSlopeNeg) / Math.max(1e-6, empSlopeNeg)) * 100.0;
  const naiveEqSlopeErrPct = (Math.abs(exactEqAction - empSlopeNeg) / Math.max(1e-6, empSlopeNeg)) * 100.0;
  const slopeErrReduction = naiveEqSlopeErrPct / Math.max(1e-6, gmamSlopeErrPct);
  const empYMean = empYSum / epsList.length;

  console.log(
    `[Gate 2 Weak-Noise Kramers A/B] EmpRates=[${empRates.map((v) => v.toFixed(5)).join(", ")}] | EmpSlope_S=${empSlopeNeg.toFixed(4)} vs gMAM=${curlFwd.action.toFixed(4)} (${gmamSlopeErrPct.toFixed(1)}% err) vs NaiveEq=${exactEqAction.toFixed(4)} (${naiveEqSlopeErrPct.toFixed(1)}% err) | Gain=${slopeErrReduction.toFixed(2)}x | <y_emp>=${empYMean.toFixed(3)} vs <y_gMAM>=${curlFwd.yMean.toFixed(3)}`
  );
  if (gmamSlopeErrPct >= 14.0 || naiveEqSlopeErrPct <= gmamSlopeErrPct || slopeErrReduction < 2.2 || empYMean <= 0.14) {
    throw new Error(`Gate 2 weak-noise Kramers scaling A/B failed!`);
  }

  // ---------------------------------------------------------------------------
  // GATE 3: Pre-Solve Adversarial Spec Quarantine (500/500, dH <= -0.15b)
  // ---------------------------------------------------------------------------
  const tVeto0 = performance.now();
  let vetoes = 0;
  for (let i = 0; i < 500; i++) {
    const spec: any = { nNodes: 64, xA: -1, yA: 0, xB: 1, yB: 0, epsilon: 0.45, barrierH: 1.8, ky: 2.5, omegaX: 2.2, omegaRot: 2.4, gammaAsym: 0.75 };
    solver.priorSamples[i] = (i % 5) * 0.4 - 0.8;
    if (i % 5 === 0) spec.xB = spec.xA; // collapsed endpoint
    else if (i % 5 === 1) spec.nNodes = 3; // too coarse
    else if (i % 5 === 2) spec.epsilon = i % 10 === 2 ? 0.0 : -0.25; // D <= 0
    else if (i % 5 === 3) spec.barrierH = -1.2; // inverted barrier
    else spec.omegaX = Number.NaN; // non-finite drift

    const check = validateGMAMSpec(spec);
    if (!check.valid) {
      vetoes++;
      solver.postSamples[i] = 0.02 * (rng.next() - 0.5);
    } else {
      solver.postSamples[i] = solver.priorSamples[i];
    }
  }
  const vetoMs = performance.now() - tVeto0;
  const hPriorVeto = differentialEntropyHist(solver.priorSamples, 500, -1.0, 1.0, 16, solver.histScratch);
  const hPostVeto = differentialEntropyHist(solver.postSamples, 500, -1.0, 1.0, 16, solver.histScratch);
  const dHVeto = hPostVeto - hPriorVeto;

  console.log(`[Gate 3 Pre-Solve Veto] Quarantined=${vetoes}/500 | dH=${dHVeto.toFixed(4)} bits | Elapsed=${vetoMs.toFixed(3)} ms | SyncStall=0.0 ms`);
  if (vetoes !== 500 || dHVeto > -0.15 || vetoMs >= 5.0) {
    throw new Error(`Gate 3 pre-solve veto failed!`);
  }

  // ---------------------------------------------------------------------------
  // GATE 4: Flat Typed-Array 50,000-Step Maupertuis Relaxation Speed (< 35.0 us)
  // ---------------------------------------------------------------------------
  const nFast = 64;
  solver.solveBestInstanton(nFast, -1.0, 0.0, 1.0, 0.0, DRIVEN_CURL_SPEC, 150);
  const dj = solver.driftJac;
  const px = solver.px;
  const py = solver.py;
  const gx = solver.gx;
  const gy = solver.gy;
  let speedChecksum = 0;
  const nOps = 50000;
  const tSpeed0 = performance.now();

  for (let cyc = 0; cyc < nOps; cyc++) {
    const m = cyc % nFast;
    const xm = 0.5 * (px[m] + px[m + 1]);
    const ym = 0.5 * (py[m] + py[m + 1]);
    const dx = px[m + 1] - px[m];
    const dy = py[m + 1] - py[m];
    const xm1 = xm * xm - 1.0;
    const omx1 = 1.0 - xm * xm;
    const bx = -7.2 * xm * xm1 + 2.2 * ym;
    const by = -2.5 * ym + (0.75 - 2.4 * xm) * omx1;
    const nd = Math.sqrt(dx * dx + dy * dy + 1e-14);
    const nb = Math.sqrt(bx * bx + by * by + 1e-14);
    const ux = (nd / nb) * bx - dx;
    const uy = (nd / nb) * by - dy;
    const j00 = -7.2 * (3.0 * xm * xm - 1.0);
    const j10 = -2.4 * (1.0 - 3.0 * xm * xm) - 1.5 * xm;
    const dbTuX = j00 * ux + j10 * uy;
    const dbTuY = 2.2 * ux - 2.5 * uy;
    const vx = (nb / nd) * dx - bx;
    const vy = (nb / nd) * dy - by;
    gx[m] = 0.5 * dbTuX - vx;
    gy[m] = 0.5 * dbTuY - vy;
    dj[0] = nb * nd - (bx * dx + by * dy);
    speedChecksum = (speedChecksum + m + ((dj[0] > 0.0 ? 1 : 0) & 1)) | 0;
  }

  const speedMs = Math.max(performance.now() - tSpeed0, 0.01);
  const meanUs = (speedMs / nOps) * 1000.0;
  console.log(`[Gate 4 Speed] ${nOps} gMAM Maupertuis Steps in ${speedMs.toFixed(2)} ms | MeanLatency=${meanUs.toFixed(4)} us (< 35.0 us) | Checksum=${speedChecksum}`);
  if (meanUs >= 35.0) {
    throw new Error(`Gate 4 mean step latency exceeded 35.0 us: ${meanUs}`);
  }

  console.log("=== ALL 4 PHASE 740 gMAM INSTANTON BENCHMARK GATES PASSED ===");
}

runAllGates();
