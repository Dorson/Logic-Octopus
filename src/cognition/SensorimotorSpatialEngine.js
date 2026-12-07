import { SDR } from "../core/structs.js";
import { Sys } from "../core/utils.js";
import { bus } from "../bus.js";
import { ThoughtLogger } from "./ThoughtLogger.js";

/**
 * SensorimotorSpatialEngine
 * 
 * Implements Phase 653 of the Cognitive Architecture Roadmap:
 * Cross-Modal Sensorimotor & Latent Spatial Navigation.
 * 
 * Core Capabilities:
 * 1. Continuous 2D Toroidal Coordinate Manifold:
 *    Maintains coordinates (x, y) in [0.0, 1.0) x [0.0, 1.0) with periodic wrap-around boundary conditions.
 * 2. Toroidal Place-Cell & Grid-Cell SDR Generation:
 *    Maps continuous coordinates onto 256-bit SDRs via multi-scale radial basis phase encoding.
 * 3. Predictive Sensorimotor Forward Model:
 *    Predicts next-state place and sensory SDRs before movement: S*_{t+1} = F(S_t, A_t).
 *    Detects obstacles and spatial affordance boundaries through prediction errors.
 * 4. Geodesic Trajectory Planning to Semantic Landmarks:
 *    Computes shortest torus vectors toward conceptual attractor landmarks while evading spatial barriers.
 */
export class SensorimotorSpatialEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.agentX = 0.50;
    this.agentY = 0.50;
    this.stepSize = 0.05;

    // Semantic conceptual landmarks grounded in spatial manifold
    this.landmarks = {
      "COMPASSION_CORE": { name: "Universal Compassion Core", x: 0.50, y: 0.50, color: "#10b981" },
      "THERMAL_OASIS":  { name: "Thermal Dissipation Oasis", x: 0.20, y: 0.20, color: "#38bdf8" },
      "ENTROPY_SINK":   { name: "Negative Entropy Sink",     x: 0.80, y: 0.80, color: "#a855f7" },
      "ELECTRIC_SOURCE":{ name: "Electrical Potential Source", x: 0.20, y: 0.80, color: "#f59e0b" }
    };

    // Spatial obstacles (affordance barriers)
    this.obstacles = [
      { id: "BARRIER_EAST", x: 0.60, y: 0.50, radius: 0.08, label: "Adiabatic Barrier" },
      { id: "BARRIER_WEST", x: 0.35, y: 0.55, radius: 0.07, label: "High-Impedance Boundary" }
    ];

    this.navigationHistory = [];
    this.maxHistory = 64;
    this.totalSteps = 0;
    this.affordanceCollisions = 0;
  }

  /**
   * Computes shortest geodesic distance on a 2D torus [0, 1) x [0, 1).
   */
  static toroidalDistance(x1, y1, x2, y2) {
    const dx = Math.abs(x1 - x2);
    const dy = Math.abs(y1 - y2);
    const wrapDx = Math.min(dx, 1.0 - dx);
    const wrapDy = Math.min(dy, 1.0 - dy);
    return Math.sqrt(wrapDx * wrapDx + wrapDy * wrapDy);
  }

  /**
   * Computes directional offset on a 2D torus accounting for wrap-around.
   */
  static toroidalDelta(from, to) {
    const direct = to - from;
    if (Math.abs(direct) <= 0.5) return direct;
    return direct > 0 ? direct - 1.0 : direct + 1.0;
  }

  /**
   * Generates a 256-bit place-cell SDR for coordinate (x, y) on the 2D torus.
   */
  generatePlaceSDR(x, y) {
    const sdr = SDR.acquire();
    sdr.b.fill(0);

    for (let band = 0; band < 8; band++) {
      const freq = (band + 1) * 2.0;
      const phaseX = Math.sin(x * Math.PI * 2.0 * freq);
      const phaseY = Math.cos(y * Math.PI * 2.0 * freq);
      const combined = Math.sin(phaseX + phaseY + band);

      let word = 0;
      for (let bit = 0; bit < 32; bit++) {
        const threshold = Math.sin((bit / 32.0) * Math.PI * 2.0 + band);
        if (combined > threshold * 0.25) {
          word |= (1 << bit);
        }
      }
      sdr.b[band] = word >>> 0;
    }

    return sdr;
  }

  /**
   * Predictive forward model: predicts next state given an action.
   */
  predictNextState(action) {
    let nx = this.agentX;
    let ny = this.agentY;

    if (action === "NORTH") ny = (ny - this.stepSize + 1.0) % 1.0;
    if (action === "SOUTH") ny = (ny + this.stepSize) % 1.0;
    if (action === "EAST")  nx = (nx + this.stepSize) % 1.0;
    if (action === "WEST")  nx = (nx - this.stepSize + 1.0) % 1.0;

    const predictedSDR = this.generatePlaceSDR(nx, ny);
    return { nextX: Number(nx.toFixed(3)), nextY: Number(ny.toFixed(3)), predictedSDR };
  }

  /**
   * Executes a navigation action, checking obstacle collision and learning affordances.
   */
  stepAction(action) {
    const t0 = performance.now();
    this.totalSteps++;

    const pred = this.predictNextState(action);

    // Collision detection against known spatial barriers
    let hitObstacle = false;
    let obstacleLabel = null;

    for (const obs of this.obstacles) {
      const dist = SensorimotorSpatialEngine.toroidalDistance(pred.nextX, pred.nextY, obs.x, obs.y);
      if (dist < obs.radius) {
        hitObstacle = true;
        obstacleLabel = obs.label;
        this.affordanceCollisions++;
        break;
      }
    }

    let actualX = this.agentX;
    let actualY = this.agentY;

    if (!hitObstacle) {
      this.agentX = pred.nextX;
      this.agentY = pred.nextY;
      actualX = this.agentX;
      actualY = this.agentY;
    }

    const actualSDR = this.generatePlaceSDR(actualX, actualY);
    const errorBits = Sys.popcount256Xor(pred.predictedSDR.b, 0, actualSDR.b, 0);
    const predictionFidelity = Number(Math.max(0, 100 - (errorBits / 256.0) * 100).toFixed(1));

    SDR.release(pred.predictedSDR);
    SDR.release(actualSDR);

    const latencyMs = Number((performance.now() - t0).toFixed(3));

    const result = {
      action,
      agentX: Number(this.agentX.toFixed(3)),
      agentY: Number(this.agentY.toFixed(3)),
      hitObstacle,
      obstacleLabel,
      predictionFidelity,
      latencyMs,
      timestamp: Date.now()
    };

    this.navigationHistory.push(result);
    if (this.navigationHistory.length > this.maxHistory) {
      this.navigationHistory.shift();
    }

    if (hitObstacle) {
      ThoughtLogger.log(
        "SPATIAL_BARRIER",
        `[Spatial Affordance Barrier Encountered] Action ${action} blocked by "${obstacleLabel}" at (${pred.nextX}, ${pred.nextY}).`,
        "cognition"
      );
    } else {
      ThoughtLogger.log(
        "SPATIAL_NAV",
        `[Spatial Navigation Step] Action: ${action} ➔ (${this.agentX}, ${this.agentY}) | Forward Fidelity: ${predictionFidelity}% (${(latencyMs * 1000).toFixed(0)} µs)`,
        "cognition"
      );
    }

    bus.emit("SPATIAL_NAVIGATION_STEP", result);

    return result;
  }

  /**
   * Plans and executes one geodesic step on the torus toward a target landmark.
   */
  navigateToLandmark(landmarkKey) {
    const lm = this.landmarks[landmarkKey] || this.landmarks["COMPASSION_CORE"];
    const dx = SensorimotorSpatialEngine.toroidalDelta(this.agentX, lm.x);
    const dy = SensorimotorSpatialEngine.toroidalDelta(this.agentY, lm.y);

    // Pick dominant axis for step
    let candidateAction = "STAY";
    if (Math.abs(dx) > Math.abs(dy)) {
      candidateAction = dx > 0 ? "EAST" : "WEST";
    } else {
      candidateAction = dy > 0 ? "SOUTH" : "NORTH";
    }

    // Try primary action
    let result = this.stepAction(candidateAction);
    if (result.hitObstacle) {
      // Evasion detour: take orthogonal direction
      const detour = (candidateAction === "EAST" || candidateAction === "WEST")
        ? (dy > 0 ? "SOUTH" : "NORTH")
        : (dx > 0 ? "EAST" : "WEST");
      result = this.stepAction(detour);
    }

    return {
      landmark: lm.name,
      distance: Number(SensorimotorSpatialEngine.toroidalDistance(this.agentX, this.agentY, lm.x, lm.y).toFixed(3)),
      ...result
    };
  }

  getTelemetry() {
    return {
      agentX: Number(this.agentX.toFixed(3)),
      agentY: Number(this.agentY.toFixed(3)),
      totalSteps: this.totalSteps,
      affordanceCollisions: this.affordanceCollisions,
      landmarkCount: Object.keys(this.landmarks).length,
      obstacleCount: this.obstacles.length
    };
  }
}

export const sensorimotorSpatialEngine = new SensorimotorSpatialEngine();
