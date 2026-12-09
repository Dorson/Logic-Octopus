import { chromium } from "playwright";

const baselineUrl = process.env.BASELINE_URL || "http://127.0.0.1:4183";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4178";
const reportPath = process.env.SEMANTIC_FALLBACK_REPORT ||
  "artifacts/tool-routing/semantic-fallback-browser-ab.json";

const cases = [
  {
    id: "abductive-cause",
    prompt: "Find the most plausible cause of a pressure drop by tracing causal links backward from the observed effect.",
    expectedTool: "bit_abductive_reason"
  },
  {
    id: "abductive-cause-paraphrase",
    prompt: "Work backward from the unexpected pressure loss to infer the most plausible explanation for it.",
    expectedTool: "bit_abductive_reason"
  },
  {
    id: "swarm-knowledge-delta",
    prompt: "Compare what other active nodes know about distributed consensus protocols with what this local instance knows.",
    expectedTool: "bit_swarm_delta"
  },
  {
    id: "swarm-knowledge-delta-paraphrase",
    prompt: "Contrast this node's understanding of distributed voting protocols with the collective knowledge held by its peers.",
    expectedTool: "bit_swarm_delta"
  },
  {
    id: "episodic-memory-recall",
    prompt: "Bring forward memories of earlier discussions in which I explained the project direction.",
    expectedTool: "bit_recall_memory"
  },
  {
    id: "episodic-memory-recall-paraphrase",
    prompt: "Bring back the earlier conversations where I laid out the product direction.",
    expectedTool: "bit_recall_memory"
  },
  {
    id: "long-horizon-plan-status",
    prompt: "Show progress and expected free energy for the current long-range task hierarchy.",
    expectedTool: "plan_status"
  },
  {
    id: "long-horizon-plan-status-paraphrase",
    prompt: "How far along is the active sequence of sub-goals, including its free-energy estimates?",
    expectedTool: "plan_status"
  },
  {
    id: "adapt-goal-hierarchy",
    prompt: "Rework active subgoals after newly discovered friction changes the dependencies.",
    expectedTool: "plan_adapt"
  },
  {
    id: "adapt-goal-hierarchy-paraphrase",
    prompt: "Reorganize the active tasks after the prerequisites have shifted and blockers emerged.",
    expectedTool: "plan_adapt"
  },
  {
    id: "graph-bridge-bottleneck",
    prompt: "Identify the bridge concepts whose removal would split the knowledge network into separate regions.",
    expectedTool: "bit_structural_bottleneck"
  },
  {
    id: "graph-bridge-bottleneck-paraphrase",
    prompt: "Which vertices hold the knowledge network together such that removing one splits it?",
    expectedTool: "bit_structural_bottleneck"
  },
  {
    id: "concept-overlap",
    prompt: "Estimate how much two conceptual representations overlap by using intersection divided by union.",
    expectedTool: "bit_jaccard"
  },
  {
    id: "concept-overlap-paraphrase",
    prompt: "Quantify the common extent of these two sets as shared elements over their combined distinct elements.",
    expectedTool: "bit_jaccard"
  },
  {
    id: "sensory-state-sweep",
    prompt: "Take a rapid survey of incoming sensory signals from the surroundings and the internal state.",
    expectedTool: "bit_sensory_sweep"
  },
  {
    id: "sensory-state-sweep-paraphrase",
    prompt: "Give me a live snapshot of external inputs together with the agent's own readings.",
    expectedTool: "bit_sensory_sweep"
  },
  {
    id: "abductive-heldout",
    prompt: "A pressure reading fell unexpectedly. Starting from that effect, work toward the most likely upstream explanation.",
    expectedTool: "bit_abductive_reason"
  },
  {
    id: "swarm-heldout",
    prompt: "What differs between the other running nodes' understanding of replicated voting and the local graph?",
    expectedTool: "bit_swarm_delta"
  },
  {
    id: "memory-heldout",
    prompt: "In which earlier meeting or chat did I set out the main reason for the product?",
    expectedTool: "bit_recall_memory"
  },
  {
    id: "plan-status-heldout",
    prompt: "Report the completion state and uncertainty costs across the nested work items currently underway.",
    expectedTool: "plan_status"
  },
  {
    id: "plan-adapt-heldout",
    prompt: "Reorder the remaining work after we discovered that one prerequisite no longer holds.",
    expectedTool: "plan_adapt"
  },
  {
    id: "graph-bottleneck-heldout",
    prompt: "Which small number of graph vertices connect communities that otherwise would be disconnected?",
    expectedTool: "bit_structural_bottleneck"
  },
  {
    id: "jaccard-heldout",
    prompt: "For concepts X and Y, quantify their common share relative to the total distinct information they contain.",
    expectedTool: "bit_jaccard"
  },
  {
    id: "sensory-heldout",
    prompt: "Collect one readout of the inputs around the agent and its present internal operating condition.",
    expectedTool: "bit_sensory_sweep"
  },
  {
    id: "discussion-only",
    prompt: "I am thinking aloud about why long-term projects succeed or fail. Help me discuss the trade-offs before choosing an action.",
    expectedTool: null
  },
  {
    id: "cause-discussion-no-action",
    prompt: "I want to discuss possible causes of the outage before we attempt any diagnosis.",
    expectedTool: null
  },
  {
    id: "peer-discussion-no-query",
    prompt: "Let's consider what our peers might know about replicated voting; do not query or contact other nodes.",
    expectedTool: null
  },
  {
    id: "history-discussion-no-retrieval",
    prompt: "I am reflecting on earlier discussions about the project, but I am not asking to retrieve anything.",
    expectedTool: null
  },
  {
    id: "set-overlap-explanation-only",
    prompt: "Explain the idea of overlap between two sets; do not calculate a particular pair.",
    expectedTool: null
  },
  {
    id: "plan-discussion-no-update",
    prompt: "Can we discuss why task plans sometimes need revision without updating the live plan?",
    expectedTool: null
  },
  {
    id: "graph-concept-no-inspection",
    prompt: "Let's talk about bridge concepts in graphs at a high level, with no graph inspection.",
    expectedTool: null
  },
  {
    id: "sensory-curiosity-no-run",
    prompt: "I'm curious what a live system scan might reveal, but I am not asking you to run one.",
    expectedTool: null
  },
  {
    id: "general-explanation",
    prompt: "What is a useful way to think about building reliable systems when there is no immediate operation to perform?",
    expectedTool: null
  },
  {
    id: "explicit-no-action",
    prompt: "I am exploring options and weighing possible approaches. Do not execute anything yet.",
    expectedTool: null
  },
  {
    id: "question-only",
    prompt: "Can we talk through the advantages and disadvantages of different ways to organize a complex project?",
    expectedTool: null
  }
];

async function probe(browser, build, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(180000);
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForFunction(
    () => Boolean(window.Octopus && window.Octopus._booted),
    null,
    { timeout: 180000 }
  );

  const measured = await page.evaluate(async testCases => {
    const agent = window.Octopus;
    window.isPaused = true;
    try { agent.workerBridge?.pause?.(); } catch (_) {}
    const { SDR } = await import("/src/structs.js");
    const { BM25RerankingEngine } = await import("/src/cognition/BM25RerankingEngine.js");
    const { TOOL_CAPABILITY_ALIASES, buildToolSearchProfile } =
      await import("/src/engine/ToolCapabilityAliases.js");
    const aliases = TOOL_CAPABILITY_ALIASES;

    const tokenize = text => (String(text || "")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/[_:./\\-]+/g, " ")
      .toLowerCase()
      .match(/[a-z0-9]+/g) || [])
      .filter(token => token.length > 2 && ![
        "the", "and", "for", "with", "from", "into", "that", "this", "what",
        "when", "where", "which", "who", "why", "how", "are", "was", "were",
        "has", "have", "had", "not", "yet", "can", "could", "would", "should",
        "about", "after", "before", "over", "under", "their", "there", "then",
        "than", "them", "they", "its", "our", "your", "you", "she", "her",
        "him", "his", "out", "all", "any", "one", "two", "more", "most",
        "much", "some", "such", "only", "also", "just", "very", "own",
        "into", "onto", "through", "using", "use", "help", "please"
      ].includes(token));

    const registryEntries = Array.from(agent.ToolForge.registry.entries());
    const docs = registryEntries.map(([name, tool]) => {
      const argText = Array.isArray(tool?.argsDef)
        ? tool.argsDef.map(arg => [
            arg?.name || "", arg?.desc || "", arg?.type || ""
          ].join(" ")).join(" ")
        : "";
      const conditionText = [
        ...(Array.isArray(tool?.preConditions) ? tool.preConditions : []),
        ...(Array.isArray(tool?.postConditions) ? tool.postConditions : [])
      ].join(" ");
      const nameText = name.replace(/[_:]+/g, " ");
      const descText = tool?.desc || "";
      const categoryText = tool?.category || "";
      const aliasText = (aliases[name] || []).join(" ");
      const baseTokens = [
        ...tokenize(nameText), ...tokenize(nameText), ...tokenize(nameText),
        ...tokenize(categoryText), ...tokenize(descText),
        ...tokenize(argText), ...tokenize(argText),
        ...tokenize(conditionText)
      ];
      const aliasTokens = tokenize(aliasText);
      const expandedTokens = [...baseTokens, ...aliasTokens, ...aliasTokens];
      return {
        name,
        baseTokens,
        expandedTokens,
        baseProfile: [
          nameText, nameText, nameText, categoryText, descText,
          argText, argText, conditionText
        ].filter(Boolean).join(" "),
        expandedProfile: buildToolSearchProfile(name, tool)
      };
    });

    // Isolated instances of the production BM25 engine: do not mutate agent.bm25.
    const actualBm25 = new BM25RerankingEngine(null, { k1: 1.2, b: 0.75 });
    const actualAliasBm25 = new BM25RerankingEngine(null, { k1: 1.2, b: 0.75 });
    for (const doc of docs) {
      const metadata = { kind: "tool", toolName: doc.name };
      actualBm25.addDocument("tool:" + doc.name, doc.baseProfile, null, metadata);
      actualAliasBm25.addDocument("tool:" + doc.name, doc.expandedProfile, null, metadata);
    }

    const makeDf = field => {
      const df = new Map();
      for (const doc of docs) {
        for (const token of new Set(doc[field])) {
          df.set(token, (df.get(token) || 0) + 1);
        }
      }
      return df;
    };
    const baseDf = makeDf("baseTokens");
    const expandedDf = makeDf("expandedTokens");
    const averageLength = field =>
      docs.reduce((sum, doc) => sum + doc[field].length, 0) / Math.max(1, docs.length);
    const baseAvgLength = averageLength("baseTokens");
    const expandedAvgLength = averageLength("expandedTokens");

    const bm25 = (queryTokens, docTokens, df, avgLength) => {
      const tf = new Map();
      for (const token of docTokens) tf.set(token, (tf.get(token) || 0) + 1);
      const n = Math.max(1, docs.length);
      const k1 = 1.2;
      const b = 0.75;
      const lengthNorm = 1 - b + b * docTokens.length / Math.max(1, avgLength);
      let score = 0;
      for (const token of new Set(queryTokens)) {
        const frequency = tf.get(token) || 0;
        if (!frequency) continue;
        const documentFrequency = df.get(token) || 0;
        const inverseDocumentFrequency = Math.log(
          1 + (n - documentFrequency + 0.5) / (documentFrequency + 0.5)
        );
        score += inverseDocumentFrequency *
          (frequency * (k1 + 1)) /
          (frequency + k1 * lengthNorm);
      }
      return score;
    };
    const topScores = (queryTokens, field, df, avgLength) =>
      docs.map(doc => ({
        name: doc.name,
        score: bm25(queryTokens, doc[field], df, avgLength)
      })).sort((a, b) => b.score - a.score);

    const observations = testCases.map(testCase => {
      const intent = typeof agent.toolAffordances?.interpretIntent === "function"
        ? agent.toolAffordances.interpretIntent(testCase.prompt)
        : null;
      const action = agent.actionStream.groundGoalToAction(testCase.prompt, null) || null;
      const plannedSteps = agent.toolAffordances?.planToolSequence(testCase.prompt) || [];
      const querySDR = SDR.simHash(testCase.prompt);

      const profileRankedTools = typeof agent.ToolForge.findRelevantToolsByText === "function"
        ? agent.ToolForge.findRelevantToolsByText(testCase.prompt, 10)
        : [];
      const candidates = agent.ToolForge.findRelevantTools(querySDR, 8).map(name => {
        const tool = agent.ToolForge.registry.get(name);
        return {
          name,
          description: tool?.desc || "",
          type: tool?.type || null,
          efficacy: Number.isFinite(tool?.efficacy) ? tool.efficacy : null,
          uses: Number.isFinite(tool?.uses) ? tool.uses : null
        };
      });

      const descriptionScores = [];
      const enrichedScores = [];
      const enrichedHybridScores = [];
      for (const [name, tool] of registryEntries) {
        const descriptionProfile = tool?.desc || name;
        const argProfile = Array.isArray(tool?.argsDef)
          ? tool.argsDef.map(arg => [arg?.name || "", arg?.desc || "", arg?.type || ""].join(" ")).join(" ")
          : "";
        const conditionProfile = [
          ...(Array.isArray(tool?.preConditions) ? tool.preConditions : []),
          ...(Array.isArray(tool?.postConditions) ? tool.postConditions : [])
        ].join(" ");
        const enrichedProfile = [
          name.replace(/[_:]+/g, " "),
          descriptionProfile,
          tool?.category || "",
          argProfile,
          conditionProfile
        ].filter(Boolean).join(" ");

        const descriptionSDR = SDR.simHash(descriptionProfile);
        const enrichedSDR = SDR.simHash(enrichedProfile);
        try {
          descriptionScores.push({ name, score: querySDR.jaccard(descriptionSDR) });
          enrichedScores.push({ name, score: querySDR.jaccard(enrichedSDR) });
          enrichedHybridScores.push({ name, score: querySDR.hybridSimilarity(enrichedSDR, 0.5) });
        } finally {
          SDR.release(descriptionSDR);
          SDR.release(enrichedSDR);
        }
      }
      const byScore = list => list.sort((a, b) => b.score - a.score);
      byScore(descriptionScores);
      byScore(enrichedScores);
      byScore(enrichedHybridScores);

      const queryTokens = tokenize(testCase.prompt);
      const lexicalBase = topScores(queryTokens, "baseTokens", baseDf, baseAvgLength);
      const lexicalAliases = topScores(queryTokens, "expandedTokens", expandedDf, expandedAvgLength);
      const actualBm25Hits = actualBm25.queryBM25(testCase.prompt, docs.length);
      const actualAliasHits = actualAliasBm25.queryBM25(testCase.prompt, docs.length);
      const actualBm25Top10 = actualBm25Hits.map(hit => ({
        name: hit.metadata?.toolName || hit.docId.replace(/^tool:/, ""),
        score: hit.score
      })).slice(0, 10);
      const actualAliasBm25Top10 = actualAliasHits.map(hit => ({
        name: hit.metadata?.toolName || hit.docId.replace(/^tool:/, ""),
        score: hit.score
      })).slice(0, 10);

      SDR.release(querySDR);
      return {
        id: testCase.id,
        prompt: testCase.prompt,
        expectedTool: testCase.expectedTool,
        expectedToolRegistered: testCase.expectedTool
          ? agent.ToolForge.registry.has(testCase.expectedTool)
          : null,
        deterministicIntent: intent ? {
          kind: intent.kind || null,
          actionTool: intent.action?.tool || null
        } : null,
        action: action ? {
          tool: action.tool || null,
          intendedTool: action.intendedTool || null,
          args: action.args == null ? "" : String(action.args),
          confidence: Number.isFinite(action.confidence) ? action.confidence : null,
          rationale: action.rationale || null,
          abstained: Boolean(action.abstained || action.needsClarification),
          needsClarification: Boolean(action.needsClarification),
          clarificationPrompt: action.clarificationPrompt || null
        } : null,
        plannedTools: plannedSteps.map(step => step.tool),
        candidateNames: candidates.map(item => item.name),
        profileRankedTop10: profileRankedTools,
        candidates,
        descriptionOnlyTop10: descriptionScores.slice(0, 10),
        enrichedJaccardTop10: enrichedScores.slice(0, 10),
        enrichedHybridTop10: enrichedHybridScores.slice(0, 10),
        lexicalBm25Top10: lexicalBase.slice(0, 10),
        aliasBm25Top10: lexicalAliases.slice(0, 10),
        projectBm25Top10: actualBm25Top10,
        projectAliasBm25Top10: actualAliasBm25Top10,
        descriptionOnlyExpectedRank: testCase.expectedTool
          ? descriptionScores.findIndex(item => item.name === testCase.expectedTool) + 1
          : null,
        enrichedJaccardExpectedRank: testCase.expectedTool
          ? enrichedScores.findIndex(item => item.name === testCase.expectedTool) + 1
          : null,
        enrichedHybridExpectedRank: testCase.expectedTool
          ? enrichedHybridScores.findIndex(item => item.name === testCase.expectedTool) + 1
          : null,
        lexicalBm25ExpectedRank: testCase.expectedTool
          ? lexicalBase.findIndex(item => item.name === testCase.expectedTool) + 1
          : null,
        aliasBm25ExpectedRank: testCase.expectedTool
          ? lexicalAliases.findIndex(item => item.name === testCase.expectedTool) + 1
          : null,
        projectBm25ExpectedRank: testCase.expectedTool
          ? actualBm25Top10.findIndex(item => item.name === testCase.expectedTool) + 1
          : null,
        projectAliasBm25ExpectedRank: testCase.expectedTool
          ? actualAliasBm25Top10.findIndex(item => item.name === testCase.expectedTool) + 1
          : null
      };
    });

    const projectBm25Stats = {
      indexedDocuments: actualBm25.totalDocs,
      queries: actualBm25.stats.totalQueries,
      lastLatencyMicros: actualBm25.stats.lastLatencyMicros,
      aliasIndexedDocuments: actualAliasBm25.totalDocs,
      aliasQueries: actualAliasBm25.stats.totalQueries,
      aliasLastLatencyMicros: actualAliasBm25.stats.lastLatencyMicros
    };
    actualBm25.destroy();
    actualAliasBm25.destroy();
    return { observations, projectBm25Stats };
  }, cases);

  const noCandidateProbe = await page.evaluate(() => {
    const agent = window.Octopus;
    const prompt = "Identify the aurora braid across the blue orchard.";
    const intent = agent.toolAffordances?.interpretIntent?.(prompt) || null;
    const useProfileIndex = typeof agent.ToolForge.findRelevantToolsByText === "function";
    const methodName = useProfileIndex ? "findRelevantToolsByText" : "findRelevantTools";
    const originalSearch = agent.ToolForge[methodName];
    agent.ToolForge[methodName] = () => [];
    try {
      const action = agent.actionStream.groundGoalToAction(prompt, null) || null;
      const plan = agent.toolAffordances?.planToolSequence?.(prompt) || [];
      return {
        prompt,
        intentKind: intent?.kind || null,
        searchMethod: methodName,
        action: action ? {
          tool: action.tool || null,
          abstained: Boolean(action.abstained || action.needsClarification),
          confidence: Number.isFinite(action.confidence) ? action.confidence : null
        } : null,
        plannedTools: plan.map(step => step.tool)
      };
    } finally {
      agent.ToolForge[methodName] = originalSearch;
    }
  });

  await page.close();
  return { build, ...measured, noCandidateProbe, pageErrors };
}

function summarize(run) {
  const observations = run.observations.map(item => {
    const positive = Boolean(item.expectedTool);
    return {
      ...item,
      deterministicParserBypassed: item.deterministicIntent === null,
      semanticFallbackUsed: Boolean(
        item.action?.rationale?.toLowerCase().includes("bm25 tool-profile") ||
        item.action?.rationale?.toLowerCase().includes("semantic lsh")
      ),
      profileRankTop1Correct: positive &&
        item.profileRankedTop10[0]?.name === item.expectedTool,
      profileRankTop5Recall: positive &&
        item.profileRankedTop10.slice(0, 5).some(candidate => candidate.name === item.expectedTool),
      selectedCorrectly: positive
        ? item.action?.tool === item.expectedTool ||
          (item.action?.needsClarification && item.action?.intendedTool === item.expectedTool)
        : !item.action?.tool || item.action?.abstained,
      abstained: !item.action?.tool || Boolean(item.action?.abstained),
      expectedInTop8: positive && item.candidateNames.includes(item.expectedTool),
      descriptionOnlyTop1Correct: positive && item.descriptionOnlyTop10[0]?.name === item.expectedTool,
      enrichedJaccardTop1Correct: positive && item.enrichedJaccardTop10[0]?.name === item.expectedTool,
      enrichedHybridTop1Correct: positive && item.enrichedHybridTop10[0]?.name === item.expectedTool,
      lexicalBm25Top1Correct: positive && item.lexicalBm25Top10[0]?.name === item.expectedTool,
      aliasBm25Top1Correct: positive && item.aliasBm25Top10[0]?.name === item.expectedTool,
      aliasBm25Score: item.aliasBm25Top10[0]?.score || 0,
      aliasBm25Margin: (item.aliasBm25Top10[0]?.score || 0) - (item.aliasBm25Top10[1]?.score || 0),
      projectBm25Top1Correct: positive && item.projectBm25Top10[0]?.name === item.expectedTool,
      projectAliasBm25Top1Correct: positive && item.projectAliasBm25Top10[0]?.name === item.expectedTool,
      projectBm25Score: item.projectAliasBm25Top10[0]?.score || 0,
      projectBm25Margin: (item.projectAliasBm25Top10[0]?.score || 0) - (item.projectAliasBm25Top10[1]?.score || 0),
      liveProfileScore: item.profileRankedTop10[0]?.score || 0,
      liveProfileMargin: (item.profileRankedTop10[0]?.score || 0) - (item.profileRankedTop10[1]?.score || 0),
      explicitNoAction: /\b(?:discuss|talk through|thinking aloud|reflecting|consider what|do not|don.t|not asking|without (?:retrieving|querying|calculating|executing)|no immediate operation|no graph inspection|not asking you to run|curious what .* might reveal)\b/i.test(item.prompt),
      hasActionCue: /\b(?:find|identify|work toward|compare|contrast|bring forward|bring back|show|how far|report|reorder|rework|reorganize|which|calculate|collect|give me|inspect|estimate|quantify|what did i say|what differs|what is different|in which earlier|take|retrieve|recall|work backward)\b/i.test(item.prompt)
    };
  });
  const positives = observations.filter(item => item.expectedTool);
  const negatives = observations.filter(item => !item.expectedTool);
  const count = items => items.filter(Boolean).length;
  const thresholds = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 6, 7, 8, 8.25, 8.5, 8.75, 9, 10, 12, 15, 20, 25];
  const margins = [0, 0.025, 0.05, 0.1, 0.15, 0.25, 0.5, 0.75, 1, 2];
  const buildThresholdSweep = applyIntentGuard => {
    const sweep = [];
    for (const threshold of thresholds) {
      for (const margin of margins) {
        const predicts = item =>
          (!applyIntentGuard || (item.hasActionCue && !item.explicitNoAction)) &&
          item.aliasBm25Score >= threshold &&
          item.aliasBm25Margin >= margin;
        const isCorrectPrediction = item =>
          predicts(item) && item.expectedTool &&
          item.aliasBm25Top10[0]?.name === item.expectedTool;
        const tp = positives.filter(isCorrectPrediction).length;
        const fp = observations.filter(item =>
          predicts(item) && (!item.expectedTool || item.aliasBm25Top10[0]?.name !== item.expectedTool)
        ).length;
        const fn = positives.length - tp;
        const tn = negatives.length - negatives.filter(predicts).length;
        sweep.push({
          threshold, margin, truePositive: tp, falsePositive: fp,
          trueNegative: tn, falseNegative: fn,
          precision: tp + fp ? tp / (tp + fp) : 1,
          recall: positives.length ? tp / positives.length : 0
        });
      }
    }
    return sweep;
  };
  const rawThresholdSweep = buildThresholdSweep(false);
  const thresholdSweep = buildThresholdSweep(true);
  const projectBm25ThresholdSweep = [];
  for (const threshold of thresholds) {
    for (const margin of margins) {
      const predicts = item =>
        item.projectBm25Score >= threshold && item.projectBm25Margin >= margin;
      const isCorrectPrediction = item =>
        predicts(item) && item.expectedTool &&
        item.projectAliasBm25Top10[0]?.name === item.expectedTool;
      const tp = positives.filter(isCorrectPrediction).length;
      const fp = observations.filter(item =>
        predicts(item) && (!item.expectedTool || item.projectAliasBm25Top10[0]?.name !== item.expectedTool)
      ).length;
      const fn = positives.length - tp;
      const tn = negatives.length - negatives.filter(predicts).length;
      projectBm25ThresholdSweep.push({
        threshold, margin, truePositive: tp, falsePositive: fp,
        trueNegative: tn, falseNegative: fn,
        precision: tp + fp ? tp / (tp + fp) : 1,
        recall: positives.length ? tp / positives.length : 0
      });
    }
  }
  const bestProjectBm25ZeroFalsePositive = projectBm25ThresholdSweep
    .filter(item => item.falsePositive === 0)
    .sort((a,b) => b.recall - a.recall || b.precision - a.precision)[0] || null;
  const zeroFalsePositive = thresholdSweep
    .filter(item => item.falsePositive === 0)
    .sort((a, b) => b.recall - a.recall || b.precision - a.precision)[0] || null;
  const bestRawZeroFalsePositive = rawThresholdSweep
    .filter(item => item.falsePositive === 0)
    .sort((a, b) => b.recall - a.recall || b.precision - a.precision)[0] || null;

  return {
    build: run.build,
    total: observations.length,
    positiveCases: positives.length,
    negativeCases: negatives.length,
    registeredTargets: count(positives.map(item => item.expectedToolRegistered)),
    deterministicParserBypassedPositive: count(positives.map(item => item.deterministicParserBypassed)),
    semanticFallbackUsedPositive: count(positives.map(item => item.semanticFallbackUsed)),
    explicitNoActionRecognized: count(negatives.map(item => item.deterministicIntent?.kind === "no_action")),
    noActionPlansEmpty: count(negatives.map(item => item.plannedTools.length === 0)),
    selectedCorrect: count(positives.map(item => item.selectedCorrectly)),
    selectedAccuracy: positives.length ? count(positives.map(item => item.selectedCorrectly)) / positives.length : 0,
    profileRerankTop1Accuracy: positives.length
      ? count(positives.map(item => item.profileRankTop1Correct)) / positives.length
      : 0,
    profileRerankTop5Recall: positives.length
      ? count(positives.map(item => item.profileRankTop5Recall)) / positives.length
      : 0,
    top8Recall: positives.length ? count(positives.map(item => item.expectedInTop8)) / positives.length : 0,
    descriptionOnlyFullScanTop1Accuracy: positives.length ? count(positives.map(item => item.descriptionOnlyTop1Correct)) / positives.length : 0,
    enrichedJaccardFullScanTop1Accuracy: positives.length ? count(positives.map(item => item.enrichedJaccardTop1Correct)) / positives.length : 0,
    enrichedHybridFullScanTop1Accuracy: positives.length ? count(positives.map(item => item.enrichedHybridTop1Correct)) / positives.length : 0,
    lexicalBm25Top1Accuracy: positives.length ? count(positives.map(item => item.lexicalBm25Top1Correct)) / positives.length : 0,
    aliasBm25Top1Accuracy: positives.length ? count(positives.map(item => item.aliasBm25Top1Correct)) / positives.length : 0,
    projectBm25Top1Accuracy: positives.length ? count(positives.map(item => item.projectBm25Top1Correct)) / positives.length : 0,
    projectAliasBm25Top1Accuracy: positives.length ? count(positives.map(item => item.projectAliasBm25Top1Correct)) / positives.length : 0,
    projectBm25Top5Recall: positives.length
      ? positives.filter(item => item.projectAliasBm25Top10.slice(0,5).some(c => c.name === item.expectedTool)).length / positives.length
      : 0,
    aliasBm25Top5Recall: positives.length
      ? positives.filter(item => item.aliasBm25Top10.slice(0, 5).some(c => c.name === item.expectedTool)).length / positives.length
      : 0,
    negativeFalseActionRate: negatives.length
      ? negatives.filter(item => !item.abstained).length / negatives.length
      : 0,
    bestZeroFalsePositiveThreshold: zeroFalsePositive,
    bestRawZeroFalsePositiveThreshold: bestRawZeroFalsePositive,
    rawThresholdSweep,
    thresholdSweep,
    bestProjectBm25ZeroFalsePositive,
    projectBm25ThresholdSweep,
    projectBm25Stats: run.projectBm25Stats,
    pageErrors: run.pageErrors,
    observations
  };
}

const browser = await chromium.launch({ headless: true });
try {
  const baselineRaw = await probe(browser, "baseline", baselineUrl);
  const candidateRaw = await probe(browser, "candidate", candidateUrl);
  const baseline = summarize(baselineRaw);
  const candidate = summarize(candidateRaw);
  const positiveCount = cases.filter(item => item.expectedTool).length;
  const gates = {
    allTargetsRegisteredInBothBuilds:
      baseline.registeredTargets === positiveCount && candidate.registeredTargets === positiveCount,
    allCandidatePositivePromptsBypassDeterministicParser:
      candidate.observations.filter(item => item.expectedTool).every(item => item.deterministicParserBypassed),
    candidateSemanticFallbackUsedForPositivePrompts:
      candidate.observations.filter(item => item.expectedTool).every(item => item.semanticFallbackUsed),
    candidateNoActionControlsAbstainInExecutionAndPlanning:
      candidate.observations.filter(item => !item.expectedTool).every(item =>
        item.deterministicIntent?.kind === "no_action" &&
        item.action?.abstained &&
        !item.action?.tool &&
        item.plannedTools.length === 0
      ),
    noBrowserPageErrors:
      baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0,
    allPositivePromptsHaveActionCue:
      candidate.observations.filter(item => item.expectedTool).every(item => item.hasActionCue),
    allNoActionControlsAreRecognized:
      candidate.observations.filter(item => !item.expectedTool).every(item => item.explicitNoAction),
    baselineReproducesUnsafeEmptyIndexDefault:
      baseline.noCandidateProbe.intentKind === null &&
      baseline.noCandidateProbe.action?.tool === "env_explore",
    candidateAbstainsWhenIndexHasNoRegisteredCandidates:
      candidate.noCandidateProbe.intentKind === null &&
      candidate.noCandidateProbe.action?.tool === null &&
      candidate.noCandidateProbe.action?.abstained === true &&
      candidate.noCandidateProbe.plannedTools.length === 0,
    candidateProfileRerankerSelectsEveryExpectedSpecialist:
      candidate.observations.filter(item => item.expectedTool)
        .every(item => item.profileRankTop1Correct),
    candidateProfileRerankerPreservesAllSpecialistTargetsInTopFive:
      candidate.observations.filter(item => item.expectedTool)
        .every(item => item.profileRankTop5Recall),
    candidateProfileRerankerMatchesReferenceBm25TopEight:
      candidate.observations.filter(item => item.expectedTool).every(item =>
        JSON.stringify(item.profileRankedTop10.slice(0, 8).map(tool => tool.name)) ===
        JSON.stringify(item.projectAliasBm25Top10.slice(0, 8).map(tool => tool.name))
      ),
    candidateDoesNotDispatchMissingSpecialistArguments:
      candidate.observations.filter(item =>
        ["bit_abductive_reason", "bit_swarm_delta", "bit_jaccard"].includes(item.expectedTool)
      ).every(item => item.action?.intendedTool === item.expectedTool &&
        (item.action?.needsClarification
          ? !item.action?.tool && item.action?.abstained && item.action?.clarificationPrompt
          : Boolean(item.action?.tool && String(item.action?.args || "").trim())))
  };
  const report = {
    generatedAt: new Date().toISOString(),
    design: "Paired Chromium full-app diagnostic. Twenty-four semantic-only requests (three independent phrasings per specialist intent) plus eleven conversational and capability-overlap no-action controls. Compares current LSH routing, exact full-registry SDR rankings, the custom BM25 baseline, and the repository's existing BM25RerankingEngine over registry metadata with and without explicit capability aliases. A threshold/margin sweep estimates abstention tradeoffs. No tools are executed.",
    baseline,
    candidate,
    noCandidateProbe: {
      baseline: baseline.noCandidateProbe,
      candidate: candidate.noCandidateProbe
    },
    gates,
    diagnosticComplete: Object.values(gates).every(Boolean)
  };
  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.diagnosticComplete) process.exitCode = 1;
} finally {
  await browser.close();
}
