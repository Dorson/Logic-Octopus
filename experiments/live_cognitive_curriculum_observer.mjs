/**
 * Bounded, read-only observer for curriculum void scans and curiosity probes.
 * This self-contained function is serializable by Playwright page.evaluate().
 * It delegates each original method exactly once and never changes returned data.
 */
export function installLiveCognitiveCurriculumObserver(config = {}) {
  const root = typeof window !== "undefined" ? window : null;
  const app = root && root.Octopus;
  const capture = root && root.__liveCognitiveOutputTest;
  if (!app || !capture) return { installed: false, reason: "APP_OR_CAPTURE_UNAVAILABLE" };

  const agent = app.thoughtSelector?.agent || app;
  const engine = agent.curriculumEngine || agent.metaCuriosityCurriculumEngine ||
    app.curriculumEngine || app.metaCuriosityCurriculumEngine || null;
  const graph = agent.graph || app.graph || null;
  const limits = {
    scans: Math.max(1, Math.min(256, Number(config.maxScans) || 120)),
    rowsPerScan: Math.max(1, Math.min(32, Number(config.maxRowsPerScan) || 12)),
    probes: Math.max(1, Math.min(256, Number(config.maxProbes) || 120)),
    resolutions: Math.max(1, Math.min(64, Number(config.maxResolutions) || 24)),
  };
  const trace = {
    installed: false,
    limits,
    hookAvailability: {
      engine: Boolean(engine),
      scanHighEntropyVoids: Boolean(engine && typeof engine.scanHighEntropyVoids === "function"),
      generateCuriosityProbe: Boolean(engine && typeof engine.generateCuriosityProbe === "function"),
      resolveCuriosityProbe: Boolean(engine && typeof engine.resolveCuriosityProbe === "function"),
      graph: Boolean(graph && graph.nodes && typeof graph.nodes.get === "function"),
    },
    scanCount: 0,
    probeCount: 0,
    resolutionCount: 0,
    explicitPosteriorCount: 0,
    scans: [],
    probes: [],
    resolutions: [],
    droppedScans: 0,
    truncatedVoidRows: 0,
    droppedProbes: 0,
    droppedResolutions: 0,
    instrumentationErrors: [],
  };
  capture.curriculumTrace = trace;

  const safe = (value, max = 180) =>
    String(value == null ? "" : value).replace(/\u0000/g, "").slice(0, max);
  const number = value =>
    Number.isFinite(value) ? Number(Number(value).toFixed(6)) : null;
  const entropy = probability => {
    if (!Number.isFinite(probability) || probability < 0 || probability > 1) return null;
    const p0 = 1 - probability;
    const h = p => p > 0 ? -p * Math.log2(p) : 0;
    return number(h(probability) + h(p0));
  };
  const bitCount = words => {
    if (!words || typeof words.length !== "number") return null;
    let count = 0;
    for (let i = 0; i < Math.min(8, words.length); i++) {
      let word = Number(words[i]) >>> 0;
      while (word !== 0) {
        word &= word - 1;
        count++;
      }
    }
    return count;
  };
  const elapsed = () => {
    try { return Math.max(0, Math.round(performance.now() - (capture.startedAt || 0))); }
    catch { return null; }
  };
  const push = (name, value, limit, dropName) => {
    if (trace[name].length >= limit) {
      trace[dropName]++;
      return false;
    }
    trace[name].push(value);
    return true;
  };

  let latestScanRows = [];
  let scanSequence = 0;

  const describeVoid = row => {
    const nodeId = row && row.nodeId != null ? String(row.nodeId) : null;
    let node = null;
    try {
      if (nodeId !== null && graph?.nodes && typeof graph.nodes.get === "function") {
        node = graph.nodes.get(row.nodeId) || graph.nodes.get(nodeId) || null;
      }
    } catch (error) {
      if (trace.instrumentationErrors.length < 20) {
        trace.instrumentationErrors.push("graph node lookup: " + safe(error && error.message || error));
      }
    }
    const sdr = node?.sdr || null;
    const sdrBits = bitCount(sdr?.b);
    const outgoing = Array.isArray(node?.oIds) ? node.oIds : [];
    const incoming = Array.isArray(node?.iIds) ? node.iIds : [];
    const relations = Array.isArray(node?.oRels) ? node.oRels : [];
    const blf = Number.isFinite(node?.blf) ? node.blf : null;
    const ft = Number.isFinite(node?.ft) ? node.ft : null;
    const hasSdr = Boolean(sdr && sdr.b);
    const sdrDensity = sdrBits === null ? null : sdrBits / 256;
    const sdrDensityEntropy = sdrDensity === null ? null : entropy(sdrDensity);
    // Reconstruct the scanner's exact clamped probability before comparing scores.
    const scannerSdrProbability = sdrDensity === null
      ? null
      : Math.max(0.001, Math.min(0.999, sdrDensity));
    const scannerSdrEntropyUsed = scannerSdrProbability === null
      ? null
      : entropy(scannerSdrProbability);
    const confidenceDefined = Boolean(node && node.confidence !== undefined);
    const confidenceUsed = node
      ? (confidenceDefined ? node.confidence : 0.70)
      : null;
    const famDefined = Boolean(node && typeof node.fam === "number");
    const famUsed = node ? (famDefined ? node.fam : 128) : null;
    const familiarity = node ? famUsed / 255 : null;
    const nodeEntropyUsed = hasSdr ? scannerSdrEntropyUsed : (node ? 0.5 : null);
    const reconstructedScannerEntropy =
      Number.isFinite(nodeEntropyUsed) && Number.isFinite(confidenceUsed)
        ? number((nodeEntropyUsed * 0.7) + ((1 - confidenceUsed) * 0.3))
        : null;
    const selectorEpistemicUncertainty = node && Number.isFinite(blf) && Number.isFinite(familiarity)
      ? number(Math.max(0.1, ((1 - blf) * 0.7) + ((1 - familiarity) * 0.3)))
      : null;
    return {
      nodeId,
      label: safe(row?.node, 120),
      scannerEntropy: number(row?.entropy),
      reconstructedScannerEntropy,
      scannerEntropyResidual:
        Number.isFinite(row?.entropy) && Number.isFinite(reconstructedScannerEntropy)
          ? number(row.entropy - reconstructedScannerEntropy)
          : null,
      scannerConfidence: number(row?.confidence),
      scannerConfidenceSource: !node ? "NO_GRAPH_NODE"
        : confidenceDefined ? "NODE_CONFIDENCE_FIELD" : "SCANNER_DEFAULT_0_70",
      nodeFamiliarityPresent: famDefined,
      nodeFamiliarityRaw: number(node?.fam),
      nodeFamiliarityUsed: number(famUsed),
      nodeFamiliarityNormalized: number(familiarity),
      selectorEpistemicUncertainty,
      scannerDegree: Number.isFinite(row?.degree) ? row.degree : null,
      graphNodeResolved: Boolean(node),
      sourceClassification: node ? "LIVE_GRAPH_NODE"
        : nodeId === null ? "NO_NODE_ID_FALLBACK_OR_SYNTHETIC"
        : "UNRESOLVED_NODE_ID",
      nodeConfidencePresent: Boolean(node && Object.prototype.hasOwnProperty.call(node, "confidence")),
      nodeConfidenceDefined: confidenceDefined,
      nodeConfidence: number(node?.confidence),
      blf,
      blfBinaryEntropy: entropy(blf),
      ft,
      ftNormalized: ft === null ? null : number(ft / 255),
      rep: number(node?.rep),
      utility: number(node?.utility),
      sdrOnBits: sdrBits,
      sdrBitDensity: sdrDensity === null ? null : number(sdrDensity),
      sdrBitDensityEntropy: sdrDensityEntropy,
      scannerSdrEntropyProbability: scannerSdrProbability === null ? null : number(scannerSdrProbability),
      scannerSdrEntropyUsed: scannerSdrEntropyUsed,
      outgoingDegree: outgoing.length,
      incomingDegree: incoming.length,
      storedEdgeDegree: Array.isArray(node?.edges) ? node.edges.length
        : Number.isSafeInteger(node?.edges?.size) ? node.edges.size : null,
      outgoingRelationTypes: relations.slice(0, 12).map(value => safe(value, 60)),
      flags: Number.isSafeInteger(node?.flags) ? node.flags : null,
      born: Number.isFinite(node?.born) ? node.born : null,
      modality: Number.isFinite(node?.modality) ? node.modality : null,
    };
  };

  if (trace.hookAvailability.scanHighEntropyVoids) {
    const original = engine.scanHighEntropyVoids;
    engine.scanHighEntropyVoids = function(...args) {
      const result = original.apply(this, args);
      try {
        scanSequence++;
        const rows = Array.isArray(result) ? result : [];
        latestScanRows = rows.slice(0, limits.rowsPerScan).map(describeVoid);
        const event = {
          scanId: scanSequence,
          t: elapsed(),
          returnedRowCount: rows.length,
          capturedRowCount: latestScanRows.length,
          truncatedRowCount: Math.max(0, rows.length - latestScanRows.length),
          topRows: latestScanRows,
        };
        trace.scanCount++;
        push("scans", event, limits.scans, "droppedScans");
        if (rows.length > latestScanRows.length) {
          trace.truncatedVoidRows += rows.length - latestScanRows.length;
        }
      } catch (error) {
        if (trace.instrumentationErrors.length < 20) {
          trace.instrumentationErrors.push("scan capture: " + safe(error && error.message || error));
        }
      }
      return result;
    };
    trace.hookAvailability.scanWrapped = engine.scanHighEntropyVoids !== original;
  }

  if (trace.hookAvailability.generateCuriosityProbe) {
    const original = engine.generateCuriosityProbe;
    engine.generateCuriosityProbe = function(...args) {
      const result = original.apply(this, args);
      try {
        const target = safe(result?.targetNode, 120);
        const matchedVoid = latestScanRows.find(row =>
          row.label.toLowerCase() === target.toLowerCase()
        ) || null;
        const event = {
          t: elapsed(),
          scanId: scanSequence || null,
          inputNodeKey: safe(args[0], 120),
          inputTemplateType: args.length > 1 ? safe(args[1], 100) : null,
          targetNode: target,
          templateType: safe(result?.type, 100),
          query: safe(result?.query, 500),
          priorEntropy: number(result?.priorEntropy),
          expectedInfoGain: number(result?.expectedInfoGain),
          projectedGapReduction: number(result?.projectedGapReduction),
          matchedScannerRow: matchedVoid,
          queryUsesGenericSystemEquilibrium: /system equilibrium/i.test(String(result?.query || "")),
          queryUsesReciprocalFeedbackTemplate: /reciprocal feedback/i.test(String(result?.query || "")),
        };
        trace.probeCount++;
        push("probes", event, limits.probes, "droppedProbes");
      } catch (error) {
        if (trace.instrumentationErrors.length < 20) {
          trace.instrumentationErrors.push("probe capture: " + safe(error && error.message || error));
        }
      }
      return result;
    };
    trace.hookAvailability.generateWrapped = engine.generateCuriosityProbe !== original;
  }

  if (trace.hookAvailability.resolveCuriosityProbe) {
    const original = engine.resolveCuriosityProbe;
    engine.resolveCuriosityProbe = function(...args) {
      const posteriorSupplied = args.length >= 2 && Number.isFinite(args[1]);
      try {
        const event = {
          t: elapsed(),
          targetNode: safe(args[0]?.targetNode, 120),
          priorEntropy: number(args[0]?.priorEntropy),
          posteriorSupplied,
          suppliedPosteriorEntropy: posteriorSupplied ? number(args[1]) : null,
          probeType: safe(args[0]?.type, 100),
        };
        trace.resolutionCount++;
        if (posteriorSupplied) trace.explicitPosteriorCount++;
        push("resolutions", event, limits.resolutions, "droppedResolutions");
      } catch (error) {
        if (trace.instrumentationErrors.length < 20) {
          trace.instrumentationErrors.push("resolution capture: " + safe(error && error.message || error));
        }
      }
      return original.apply(this, args);
    };
    trace.hookAvailability.resolveWrapped = engine.resolveCuriosityProbe !== original;
  }

  trace.installed =
    trace.hookAvailability.scanWrapped === true &&
    trace.hookAvailability.generateWrapped === true;
  if (!trace.installed) trace.instrumentationErrors.push("Required curriculum scan/probe hooks were not installed.");
  return {
    installed: trace.installed,
    hookAvailability: trace.hookAvailability,
    limits,
  };
}
