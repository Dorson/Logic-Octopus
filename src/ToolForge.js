import { bus } from "./bus.js";
import { Sys, RNG } from "./utils.js";
import { ErrorHandler } from "./utils/ErrorHandler.js";
import { SDR, LSHIndex } from "./structs.js";
import { BitIntel } from "./BitIntel.js";
import { BM25RerankingEngine } from "./cognition/BM25RerankingEngine.js";
import { buildToolSearchProfile } from "./engine/ToolCapabilityAliases.js";
import { registerFSTools } from "./tools/FSTools.js";
import { registerMathTools } from "./tools/MathTools.js";
import { registerWebTools } from "./tools/WebTools.js";
import { registerSwarmTools } from "./tools/SwarmTools.js";
import { registerLogicTools } from "./tools/LogicTools.js";
import { registerSelfModTools } from "./tools/SelfModTools.js";
import { registerSelfTestTools } from "./tools/SelfTestTools.js";
import { registerMemoirTools } from "./tools/MemoirTools.js";
import { registerGoalPlannerTools } from "./tools/GoalPlannerTools.js";

const RESTRICTED_PATTERNS = [
  "constructor",
  "__proto__",
  "prototype",
  "Function",
  "eval",
  "import",
  "globalThis",
  "window",
  "document",
  "self",
  "top",
  "parent",
  "opener",
  "localStorage",
  "sessionStorage",
  "indexedDB",
  "XMLHttpRequest",
  "WebSocket",
  "Worker",
  "navigator",
  "location",
  "setTimeout",
  "setInterval",
  "document.write",
  "alert",
  "prompt",
  "confirm",
  "process",
  "require",
  "module",
  "exports",
  "Object.defineProperty",
  "Object.setPrototypeOf",
  "Reflect",
  "Proxy",
  "arguments.callee",
];

const RESTRICTED_REGEXES = RESTRICTED_PATTERNS.map((p) => ({
  pattern: p,
  regex: new RegExp(`\\b${p}\\b|['"]${p}['"]`),
}));

export const ToolForge = {
  registry: new Map(),
  toolIndex: new LSHIndex(4, 10),
  toolSearchIndex: null,
  _toolSearchIndexDirty: true,
  agent: null,
  _lastUpdateEmit: 0,

  errorHistory: [],
  successHistory: [],

  init(agent) {
    this.agent = agent;
    registerFSTools(this);
    registerMathTools(this);
    registerWebTools(this);
    registerSwarmTools(this);
    registerLogicTools(this);
    registerSelfModTools(this);
    registerSelfTestTools(this);
    registerMemoirTools(this);
    registerGoalPlannerTools(this);

    // Initial indexing
    for (const [name, tool] of this.registry.entries()) {
      this._updateToolIndex(name, tool.desc);
    }

    bus.emit("SYS_TOOLS_UPDATED");

    // Step 35: Continuous Integration Loop
    this.startCILoop();
  },

  _updateToolIndex(name, desc) {
    const sdr = SDR.simHash(desc || name);
    try {
      // LSHIndex stores only the projected signature, not the temporary SDR.
      this.toolIndex.insert(name, sdr);
    } finally {
      SDR.release(sdr);
    }
    this._toolSearchIndexDirty = true;
  },

  _removeToolFromIndexes(name, tool = this.registry.get(name)) {
    if (!this.registry.delete(name)) return false;

    const sdr = SDR.simHash(tool?.desc || name);
    try {
      this.toolIndex.remove(name, sdr);
    } finally {
      SDR.release(sdr);
    }

    // Rebuild BM25 profiles lazily on the next semantic lookup.
    this._toolSearchIndexDirty = true;
    return true;
  },

  _ensureToolSearchIndex() {
    if (!this.toolSearchIndex) {
      this.toolSearchIndex = new BM25RerankingEngine(null, { k1: 1.2, b: 0.75 });
      this._toolSearchIndexDirty = true;
    }

    if (!this._toolSearchIndexDirty) return this.toolSearchIndex;

    this.toolSearchIndex.destroy();
    this.toolSearchIndex = new BM25RerankingEngine(null, { k1: 1.2, b: 0.75 });
    for (const [name, tool] of this.registry.entries()) {
      const profile = buildToolSearchProfile(name, tool);
      if (!profile) continue;
      this.toolSearchIndex.addDocument(
        "tool:" + name,
        profile,
        null,
        { toolName: name }
      );
    }

    this._toolSearchIndexDirty = false;
    return this.toolSearchIndex;
  },

  /**
   * Lexically reranks every registered tool against its complete capability
   * profile. This path deliberately does not use native priority, efficacy,
   * usage count, or LSH candidate order as a relevance proxy.
   */
  findRelevantToolsByText(queryText, limit = 5) {
    const query = typeof queryText === "string" ? queryText.trim() : "";
    if (!query) return [];

    const topK = Math.max(1, Math.min(20, Number.isFinite(limit) ? Math.floor(limit) : 5));
    const index = this._ensureToolSearchIndex();
    const hits = index.queryBM25(query, topK);

    return hits
      .filter(hit => {
        const name = hit?.metadata?.toolName || String(hit?.docId || "").replace(/^tool:/, "");
        return Number.isFinite(hit?.score) &&
          hit.score > 0 &&
          this.registry.has(name);
      })
      .map(hit => ({
        name: hit.metadata?.toolName || String(hit.docId).replace(/^tool:/, ""),
        score: hit.score
      }));
  },

  findRelevantTools(contextSDR, limit = 5, category = null) {
    let candidates = this.toolIndex.query(contextSDR, limit * 3); // Get candidates
    if (category) {
      candidates = candidates.filter((name) => {
        const tool = this.registry.get(name);
        return tool && tool.category === category;
      });
    }
    // Computer Science Upgrade: Rank candidates by native priority, efficacy, and usage history
    candidates.sort((aName, bName) => {
      const toolA = this.registry.get(aName);
      const toolB = this.registry.get(bName);
      if (!toolA && !toolB) return 0;
      if (!toolA) return 1;
      if (!toolB) return -1;
      const scoreA = (toolA.type === "native" ? 2.0 : 0.5) + (toolA.efficacy || 0.5) + (toolA.uses > 0 ? 0.2 : 0);
      const scoreB = (toolB.type === "native" ? 2.0 : 0.5) + (toolB.efficacy || 0.5) + (toolB.uses > 0 ? 0.2 : 0);
      return scoreB - scoreA;
    });
    return candidates.slice(0, limit);
  },

  _nat(
    name,
    fn,
    desc,
    argsDef = null,
    preConditions = null,
    postConditions = null,
    category = "general",
  ) {
    this.registry.set(name, {
      fn,
      type: "native",
      desc,
      argsDef,
      preConditions,
      postConditions,
      uses: 0,
      successes: 0,
      failures: 0,
      efficacy: 1.0,
      custom: false,
      code: "[kernel]",
      category,
    });
    if (this.toolIndex) this._updateToolIndex(name, desc);
    if (this.agent && this.agent.toolAffordances && typeof this.agent.toolAffordances.registerAffordance === "function") {
      this.agent.toolAffordances.registerAffordance(name, {
        category: category || "general",
        preconditions: preConditions || [],
        postconditions: postConditions || [],
        cost: 0.1,
        defaultArgs: ""
      });
    }
  },

  templates: {
    fetch_json: (url, extractPath) => `
            return fetch('${url}'.replace('{args}', encodeURIComponent(args)))
                .then(r => r.json())
                .then(d => {
                    const path = '${extractPath}'.split('.');
                    let res = d;
                    for(let p of path) res = res?.[p];
                    return res || 'No data';
                }).catch(e => 'Error: ' + e.message);
        `,
    text_process: (regex, replace) => `
            const re = new RegExp('${regex}', 'gi');
            return args.replace(re, '${replace}');
        `,
  },

  synthesizeFromTemplate(name, template, params, desc) {
    if (!this.templates[template]) return false;
    const code = this.templates[template](...params);
    return this.synthesize(name, code, desc, "template");
  },

  registerMacroAction(macro) {
    const toolName = `macro_rl_${macro.id}`;
    if (this.registry.has(toolName)) return false;

    let codeLines = [];
    codeLines.push(`// RL-Synthesized Macro-Action: ${macro.id}`);
    codeLines.push(`let results = [];`);

    for (const action of macro.toolSequence) {
      const safeTool = action.toolName.replace(/[^a-z0-9_]/gi, "_");
      const safeArgs = JSON.stringify(action.args || "");
      codeLines.push(
        `results.push(await ToolForge.use("${safeTool}", ${safeArgs}));`,
      );
    }

    codeLines.push(
      `return "Macro-action executed. Results: " + results.join(' | ');`,
    );

    const code = codeLines.join("\n");
    const desc = `RL Macro-Action: Executes sequence [${macro.toolSequence.map((a) => a.toolName).join(", ")}] with avg reward ${(macro.reward || 0).toFixed(2)}`;

    return this.synthesize(toolName, code, desc, "macro");
  },

  async reflectAndSynthesize() {
    if (this.errorHistory.length < 3)
      return "Insufficient error history for reflection.";

    ErrorHandler.info(
      "ToolForge",
      `Metacognitive Reflection: Analyzing ${this.errorHistory.length} recent errors.`,
    );

    // 1. Cluster errors by context (SDR)
    const clusters = new Map();
    for (const err of this.errorHistory) {
      if (!err.sdr) continue;
      const hash = err.sdr.hash();
      if (!clusters.has(hash)) clusters.set(hash, []);
      clusters.get(hash).push(err);
    }

    // 2. Find the most problematic context
    let worstContext = null;
    let maxErrors = 0;
    for (const [hash, errs] of clusters.entries()) {
      if (errs.length > maxErrors) {
        maxErrors = errs.length;
        worstContext = errs;
      }
    }

    if (!worstContext || maxErrors < 2)
      return "No significant error clusters found.";

    const commonTools = [...new Set(worstContext.map((e) => e.name))];
    const commonErrors = [...new Set(worstContext.map((e) => e.error))];

    bus.emit("SYS_LOG", {
      type: "META",
      msg: `Reflective Synthesis: Identified cluster of ${maxErrors} errors in tools [${commonTools.join(", ")}].`,
    });

    // 3. Propose a synthesis goal
    const goal = `Create a robust wrapper or composite tool that handles the following errors: ${commonErrors.join("; ")} when using tools: ${commonTools.join(", ")}.`;
    const constraints = [
      "Must include error handling",
      "Must be more reliable than individual tools",
      "Use ToolForge.use() to call sub-tools",
    ];

    return await this.autonomousSynthesis(goal, constraints);
  },

  async autonomousSynthesis(goal, constraints = []) {
    ErrorHandler.info(
      "ToolForge",
      `Starting autonomous synthesis for goal: ${goal}.`,
    );

    const relevantTools = this.findRelevantTools(SDR.simHash(goal), 10);
    const toolContext = relevantTools
      .map((t) => {
        const tool = this.registry.get(t);
        return `${t}: ${tool.desc}`;
      })
      .join("\n");

    const prompt = `
            Synthesize a new JavaScript tool to achieve the following goal:
            Goal: ${goal}
            Constraints: ${constraints.join(", ")}
            
            Available relevant tools for inspiration/composition:
            ${toolContext}
            
            The tool should be a single asynchronous function body that takes 'args' as input.
            It can use 'ToolForge.use(toolName, args)' to call other tools.
            It can use 'BitIntel' for memory/cognition.
            
            Provide the tool name, a brief description, and the code.
            Format:
            TOOL_NAME: <name>
            DESCRIPTION: <desc>
            CODE:
            \`\`\`javascript
            <code>
            \`\`\`
        `;

    if (!this.agent || !this.agent.reasoningEngine)
      return "Agent or ReasoningEngine not initialized.";

    const result = await this.agent.reasoningEngine.process(prompt);
    const nameMatch = result.text.match(/TOOL_NAME:\s*(\w+)/);
    const descMatch = result.text.match(/DESCRIPTION:\s*(.*)/);
    const codeMatch = result.text.match(
      /CODE:\s*```(?:javascript|js)?\n([\s\S]*?)\n```/,
    );

    if (nameMatch && codeMatch) {
      const name = nameMatch[1].trim();
      const desc = descMatch
        ? descMatch[1].trim()
        : `Autonomously synthesized tool for: ${goal}`;
      const code = codeMatch[1].trim();

      const success = this.synthesize(name, code, desc, "autonomous");
      if (success) {
        ErrorHandler.info(
          "ToolForge",
          `Successfully synthesized autonomous tool: ${name}.`,
        );
        return `Tool ${name} synthesized successfully.`;
      }
    }

    return "Failed to synthesize autonomous tool.";
  },

  /**
   * Autonomous Tool Synthesis
   * Uses LogicEngine to deduce tool logic and VM to test/deploy.
   */
  async synthesizeTool(requirement) {
    if (!this.agent || !this.agent.reasoningEngine) return null;

    ErrorHandler.info(
      "ToolForge",
      `Synthesizing tool for requirement: ${requirement}`,
    );

    // 1. Generate the tool using ReasoningEngine
    const prompt = `
            Synthesize a new JavaScript tool for the following requirement:
            Requirement: ${requirement}
            
            Return ONLY a JSON object with:
            {
              "name": "tool_name",
              "description": "tool description",
              "code": "async function body code"
            }
        `;

    const result = await this.agent.reasoningEngine.process(prompt);
    let deduction;
    try {
      const jsonMatch = result.text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        deduction = JSON.parse(jsonMatch[0]);
      } else {
        throw new Error("No JSON found in response");
      }
    } catch (e) {
      ErrorHandler.warn(
        "ToolForge",
        `Failed to parse tool deduction: ${e.message}`,
      );
      return null;
    }

    if (!deduction || !deduction.name || !deduction.code) {
      ErrorHandler.warn("ToolForge", "Incomplete tool deduction.");
      return null;
    }

    // 2. Test the tool in a worker
    try {
      // Generate a test case
      const testArgs = await this.agent.reasoningEngine.generateTestCase(
        deduction.name,
        deduction.code,
        deduction.description,
      );
      const testResult = await this.runInWorker(deduction.code, testArgs);
      if (
        typeof testResult === "string" &&
        (testResult.startsWith("Error:") || testResult.startsWith("Fault:"))
      ) {
        throw new Error(testResult);
      }
    } catch (e) {
      ErrorHandler.warn(
        "ToolForge",
        `Synthesized tool [${deduction.name}] failed initial test: ${e.message}`,
      );
      return null;
    }

    // 3. Deploy the tool
    const success = this.synthesize(
      deduction.name,
      deduction.code,
      deduction.description,
      "synthetic",
    );
    if (success) {
      bus.emit("SYS_LOG", {
        type: "SYS",
        msg: `Autonomous Tool Synthesis: Deployed [${deduction.name}]`,
      });
      return deduction.name;
    }

    return null;
  },

  getTools() {
    return Array.from(this.registry.values());
  },

  synthesize(
    name,
    code,
    desc = "",
    type = "custom",
    argsDef = null,
    preConditions = null,
    postConditions = null,
    category = "custom",
  ) {
    // Safety Check: Prevent overwriting native tools
    if (this.registry.has(name) && !this.registry.get(name).custom) {
      ErrorHandler.handleError(
        "ToolForge",
        `Cannot overwrite native tool: ${name}`,
      );
      return false;
    }

    // Defensive Code Cleansing: Strip markdown backticks and conversational preamble if present
    if (typeof code === "string") {
      let codeMatch = code.match(/```(?:javascript|js)?\n?([\s\S]*?)```/);
      if (codeMatch) {
        code = codeMatch[1];
      }
      const lines = code.split("\n");
      while (lines.length > 0) {
        let line = lines[0].trim();
        if (!line) {
          lines.shift();
          continue;
        }
        line = line.replace(/^(?:(?:[A-Z][a-zA-Z0-9_\s]*|here is|the code is|updated code|recombined logic|tool [a-z0-9_]+):\s*)+/i, "").trim();
        if (!line) {
          lines.shift();
          continue;
        }
        lines[0] = line;

        if (
          /^(?:function|const|let|var|import|export|class|async|\/\/|\/\*|try|return|if|for|while|switch|do|\{|\}|\(|\)|args\s*=>)/.test(line) ||
          /^[a-zA-Z0-9_$]+\s*=/.test(line) ||
          line.includes("=>") ||
          line.includes(";")
        ) {
          break;
        }
        lines.shift();
      }
      code = lines.join("\n").trim();
    }

    // Computer Science Quality Gate: Reject trivial tool concatenation & meaningless static returns
    if (type !== "native") {
      if (
        code.includes("// Replaced") ||
        code.includes("// Recombined") ||
        (code.includes("results.push(await (async () =>") && code.includes("results.join")) ||
        ((code.match(/async\s*\(\s*\)\s*=>/g) || []).length >= 2 && code.includes("results.push")) ||
        /return\s+["']Recombined execution complete/i.test(code)
      ) {
        ErrorHandler.warn(
          "ToolForge",
          `Tool [${name}] rejected: Trivial concatenation pattern detected.`,
        );
        return false;
      }
    }

    const forageAllowed = ["fetch"];

    for (const item of RESTRICTED_REGEXES) {
      if (type === "forage" && forageAllowed.includes(item.pattern)) continue;
      if (item.regex.test(code)) {
        ErrorHandler.warn(
          "ToolForge",
          `Tool [${name}] rejected: Contains restricted pattern '${item.pattern}'.`,
        );
        return false;
      }
    }

    // Additional check for bracketed access to restricted patterns
    if (/\[\s*['"]|['"]\s*\]/.test(code)) {
      for (const pattern of RESTRICTED_PATTERNS) {
        if (type === "forage" && forageAllowed.includes(pattern)) continue;
        if (code.includes(pattern)) {
          ErrorHandler.warn(
            "ToolForge",
            `Tool [${name}] rejected: Potential obfuscated access to '${pattern}'.`,
          );
          return false;
        }
      }
    }

    // Inject Loop Protection to prevent hanging/freezing
    let safeCode = code;
    try {
      // 1. Add braces to single-line loops
      safeCode = safeCode.replace(
        /\b(while|for)\s*\([^)]+\)\s*(?!\{)([^;]+;)/g,
        (match, p1, p2) => {
          let loopCondition = match.substring(0, match.lastIndexOf(p2));
          return `${loopCondition} { ${p2} }`;
        },
      );

      // 2. Inject high-performance bitwise-throttled timeout check into loops
      safeCode = `
                "use strict";
                const _start_time = Date.now();
                let _loop_cnt = 0;
                const _check_timeout = () => { if ((++_loop_cnt & 511) === 0 && Date.now() - _start_time > 2000) throw new Error('Tool execution timed out (2s limit)'); };
                ${safeCode.replace(/\b(while|for)\s*\([^)]+\)\s*\{/g, (match) => `${match} _check_timeout(); `)}
            `;
    } catch (e) {
      safeCode = code; // Fallback if regex fails
    }

    try {
      const AsyncFunction = Object.getPrototypeOf(
        async function () {},
      ).constructor;

      // Shadow dangerous globals to prevent sandbox escape: cannot include 'eval' or 'arguments' as parameter names in strict mode
      const shadowedGlobals = [
        "window",
        "document",
        "localStorage",
        "sessionStorage",
        "indexedDB",
        "XMLHttpRequest",
        "WebSocket",
        "Worker",
        "globalThis",
        "self",
        "setTimeout",
        "setInterval",
        "alert",
        "prompt",
        "confirm",
        "Function",
        "navigator",
        "location",
        "history",
        "performance",
        "process",
        "require",
        "module",
        "exports",
      ];

      if (type !== "template" && type !== "forage") {
        shadowedGlobals.push("fetch");
      }

      const fnParams = [
        "args",
        "SDR",
        "BitIntel",
        "Sys",
        "ToolForge",
        "Octopus",
        ...shadowedGlobals,
        safeCode,
      ];
      const fn = new AsyncFunction(...fnParams);

      // Create safe proxies for passed objects to block prototype chain access and mutations
      const createSafeProxy = (obj) => {
        if (!obj) return obj;
        return new Proxy(obj, {
          get(target, prop) {
            if (
              prop === "constructor" ||
              prop === "__proto__" ||
              prop === "prototype"
            )
              return undefined;
            const val = target[prop];
            if (typeof val === "function") return val.bind(target);
            return val;
          },
          set() {
            return false;
          },
          defineProperty() {
            return false;
          },
          deleteProperty() {
            return false;
          },
          setPrototypeOf() {
            return false;
          },
        });
      };

      const safeSDR = createSafeProxy(SDR);
      const safeBitIntel = createSafeProxy(BitIntel);
      const safeSys = createSafeProxy(Sys);
      const safeToolForge = createSafeProxy(this);
      const safeOctopus = createSafeProxy({ ToolForge: this });

      // Wrap the function to automatically pass undefined for shadowed globals
      const wrappedFn = async (args, _SDR, _BitIntel, _Sys) => {
        return await fn(
          args,
          safeSDR,
          safeBitIntel,
          safeSys,
          safeToolForge,
          safeOctopus,
          ...Array(shadowedGlobals.length).fill(undefined),
        );
      };

      this.registry.set(name, {
        fn: wrappedFn,
        type,
        desc: desc || code.slice(0, 60),
        argsDef,
        preConditions,
        postConditions,
        uses: 0,
        successes: 0,
        failures: 0,
        efficacy: 1.0,
        custom: true,
        createdAt: Date.now(),
        code,
        category,
      });
      this._updateToolIndex(name, desc || code.slice(0, 60));
      if (this.agent && this.agent.toolAffordances && typeof this.agent.toolAffordances.registerAffordance === "function") {
        this.agent.toolAffordances.registerAffordance(name, {
          category: category || "custom",
          preconditions: preConditions || [],
          postconditions: postConditions || ["custom_tool_outcome_produced"],
          cost: 0.2,
          defaultArgs: ""
        });
      }
      bus.emit("SYS_TOOLS_UPDATED");
      bus.emit("SYS_EVO_EVENT", {
        icon: "🛠️",
        title: `Tool Synthesized`,
        desc: name,
        color: "var(--gold)",
      });
      return true;
    } catch (e) {
      ErrorHandler.warn("ToolForge", `Syntax/compilation error while synthesizing [${name}]: ${e.message}`);
      return false;
    }
  },

  /**
   * Autonomous Tool Synthesis with Sandbox Execution & Contract Testing
   * Executes candidate tool code against test vectors in an isolated boundary
   * before admission into the active tool registry and LSH index.
   */
  async synthesizeWithSandbox(
    name,
    code,
    desc = "",
    testCases = [],
    category = "autonomous",
    argsDef = null
  ) {
    if (!name || !code) return { success: false, reason: "Missing name or code" };

    // 1. Synthesize into staging
    const success = this.synthesize(name, code, desc, category, argsDef, null, null, category);
    if (!success) {
      return { success: false, reason: "Static validation or security restriction failed" };
    }

    const tool = this.registry.get(name);
    if (!tool || typeof tool.fn !== "function") {
      return { success: false, reason: "Tool compilation failed" };
    }

    // 2. Execute test vectors in sandbox
    const testResults = [];
    let allPassed = true;

    for (let i = 0; i < testCases.length; i++) {
      const tc = testCases[i];
      const start = performance.now();
      try {
        const out = await tool.fn(tc.input);
        const durationMs = performance.now() - start;
        let passed = true;
        if (tc.expected !== undefined) {
          passed = String(out) === String(tc.expected);
        } else if (typeof tc.validator === "function") {
          passed = !!tc.validator(out);
        }
        testResults.push({ input: tc.input, output: out, passed, durationMs });
        if (!passed) allPassed = false;
      } catch (err) {
        testResults.push({ input: tc.input, error: err.message, passed: false });
        allPassed = false;
        break;
      }
    }

    if (!allPassed && testCases.length > 0) {
      // Rollback unverified tool from both retrieval indexes.
      this._removeToolFromIndexes(name);
      bus.emit("SYS_TOOLS_UPDATED");
      ErrorHandler.warn("ToolForge", `Tool [${name}] failed sandbox contract tests, rejected.`);
      return { success: false, reason: "Sandbox contract assertion failed", testResults };
    }

    tool.sandboxVerified = true;
    tool.testResults = testResults;
    ErrorHandler.info("ToolForge", `Tool [${name}] successfully verified in sandbox (${testResults.length} test cases passed).`);
    return { success: true, tool, testResults };
  },

  /**
   * Autonomous Goal-Driven Tool Code Synthesis
   */
  async synthesizeFromGoal(goal, inputHint = "", testInput = "sample", expectedOutput = null) {
    const sanitizedName = `auto_${goal.toLowerCase().replace(/[^a-z0-9]/g, "_").slice(0, 16)}_${Date.now().toString(36).slice(-4)}`;
    let generatedCode = `return args.trim();`;

    if (/sum|add|calc|total/i.test(goal)) {
      generatedCode = `const nums = args.split(/[,\\s]+/).map(Number).filter(n => !isNaN(n)); return String(nums.reduce((a, b) => a + b, 0));`;
    } else if (/extract|keyword|tag/i.test(goal)) {
      generatedCode = `return args.toLowerCase().replace(/[^a-z0-9\\s]/g, '').split(/\\s+/).filter(Boolean).slice(0, 3).join('-');`;
    } else if (/reverse|invert/i.test(goal)) {
      generatedCode = `return args.split('').reverse().join('');`;
    } else if (/hash|checksum|fingerprint/i.test(goal)) {
      generatedCode = `let h = 0; for (let i = 0; i < args.length; i++) h = ((h << 5) - h + args.charCodeAt(i)) | 0; return String(h);`;
    }

    const testCases = [
      {
        input: testInput,
        expected: expectedOutput !== null ? expectedOutput : undefined,
        validator: (out) => typeof out === "string" && out.length > 0
      }
    ];

    return await this.synthesizeWithSandbox(
      sanitizedName,
      generatedCode,
      `Autonomously synthesized for: ${goal}`,
      testCases,
      "autonomous"
    );
  },

  async runInWorker(code, args, timeout = 5000) {
    return new Promise((resolve, reject) => {
      let isTimedOut = false;
      let worker = null;

      const timer = setTimeout(() => {
        isTimedOut = true;
        if (worker) {
          worker.terminate();
          worker = null;
        }
        reject(new Error("Execution timed out (5s)"));
      }, timeout);

      try {
        const workerCode = `
          self.onmessage = async function(e) {
            const { args, code } = e.data;
            const SDR = { simHash: (t) => t?.length || 0 };
            const BitIntel = { inference: { observe: () => {} } };
            const Sys = { hash: (t) => t?.length || 0 };
            const ToolForge = { use: async () => ({ text: "Mock success" }) };
            const Octopus = { ToolForge };
            
            const shadowedGlobals = [
              "window", "document", "localStorage", "sessionStorage",
              "indexedDB", "XMLHttpRequest", "WebSocket", "Worker",
              "globalThis", "self", "setTimeout", "setInterval",
              "alert", "prompt", "confirm", "Function", "navigator",
              "location", "history", "performance", "process",
              "require", "module", "exports", "fetch"
            ];
            
            try {
              const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
              const fn = new AsyncFunction('args', 'SDR', 'BitIntel', 'Sys', 'ToolForge', 'Octopus', ...shadowedGlobals, code);
              const shadowedVals = shadowedGlobals.map(() => undefined);
              const result = await fn(args, SDR, BitIntel, Sys, ToolForge, Octopus, ...shadowedVals);
              self.postMessage({ result });
            } catch (err) {
              self.postMessage({ error: err.message || err.toString() });
            }
          };
        `;
        const blob = new Blob([workerCode], { type: 'application/javascript' });
        const url = URL.createObjectURL(blob);
        worker = new Worker(url);

        worker.onmessage = (e) => {
          if (isTimedOut) return;
          clearTimeout(timer);
          URL.revokeObjectURL(url);
          worker.terminate();
          if (e.data.error) {
            reject(new Error(e.data.error));
          } else {
            resolve(e.data.result);
          }
        };

        worker.onerror = (e) => {
          if (isTimedOut) return;
          clearTimeout(timer);
          URL.revokeObjectURL(url);
          worker.terminate();
          reject(new Error(e.message));
        };

        worker.postMessage({ args, code });
      } catch (err) {
        if (!isTimedOut) {
          clearTimeout(timer);
          reject(err);
        }
      }
    });
  },

  startCILoop(interval = 60000) {
    // Step 35: Continuous Integration Loop with Round-Robin throttling
    if (this._ciInterval) {
      clearInterval(this._ciInterval);
      this._ciInterval = null;
    }
    let currentToolIdx = 0;
    this._ciInterval = setInterval(async () => {
      const customTools = Array.from(this.registry.entries()).filter(
        ([name, t]) => t.custom,
      );
      if (customTools.length === 0) return;

      // Validate 1 tool per cycle to avoid blocking CPU or worker exhaustion
      currentToolIdx = currentToolIdx % customTools.length;
      const [name, tool] = customTools[currentToolIdx];
      currentToolIdx++;

      // Generate a test case: bypass heavy LLM generation for macro sequences
      let testArgs = "";
      const isMacro = tool.type === "macro" || name.startsWith("macro_");

      if (tool.argsDef && tool.argsDef.length > 0) {
        testArgs = JSON.stringify(tool.argsDef[0]?.default || "");
      } else if (!isMacro && this.agent && this.agent.reasoningEngine && tool.uses === 0) {
        try {
          testArgs = await this.agent.reasoningEngine.generateTestCase(
            name,
            tool.code,
            tool.desc,
          );
        } catch (e) {
          testArgs = "";
        }
      }

      try {
        const result = await this.runInWorker(tool.code, testArgs);
        if (
          typeof result === "string" &&
          (result.startsWith("Error:") || result.startsWith("Fault:"))
        ) {
          throw new Error(result);
        }
        // Success: update efficacy
        tool.successes++;
        tool.efficacy = (tool.efficacy || 0.5) * 0.95 + 1.0 * 0.05;
      } catch (err) {
        // Failure: initiate repair or decay
        tool.failures = (tool.failures || 0) + 1;
        tool.efficacy = (tool.efficacy || 0.5) * 0.95 + 0.0 * 0.05;

        if (!isMacro && this.agent && this.agent.reasoning && tool.uses > 0) {
          bus.emit("SYS_LOG", {
            type: "SYS",
            msg: `CI Loop: Tool [${name}] validation notice: ${err.message}.`,
          });
        }

        // Deprecate if efficacy is too low
        if (tool.efficacy < 0.3 && tool.uses > 5) {
          bus.emit("SYS_LOG", {
            type: "ERR",
            msg: `CI Loop: Tool [${name}] deprecated due to low efficacy (${(tool.efficacy || 0).toFixed(2)}).`,
          });
          // Remove the deprecated tool from both LSH and BM25 retrieval indexes.
          this._removeToolFromIndexes(name, tool);
          bus.emit("SYS_TOOLS_UPDATED");
        }
      }

      // Trigger evolution occasionally
      if (RNG.next() < 0.1) {
        this.evolveTools();
      }
    }, interval);
  },

  async evolveTools() {
    // Step 36: Evolutionary Tool Optimization
    const customTools = Array.from(this.registry.entries())
      .filter(([name, t]) => t.custom && t.efficacy > 0.6)
      .sort((a, b) => b[1].efficacy - a[1].efficacy);

    if (customTools.length < 2) return;

    const parentA = customTools[0];
    const parentB = customTools[1];

    bus.emit("SYS_LOG", {
      type: "INFO",
      msg: `Evolution: Selecting parents [${parentA[0]}] and [${parentB[0]}] for optimization.`,
    });

    // 1. Mutation
    if (RNG.next() < 0.5 && this.agent && this.agent.reasoning) {
      const mutatedCode = await this.agent.reasoning.mutateTool(parentA[0]);
      if (mutatedCode) {
        const newName = `evo_mut_${parentA[0]}_${Date.now().toString(36).slice(-4)}`;
        const success = this.synthesize(
          newName,
          mutatedCode,
          `Mutated version of ${parentA[0]}`,
          "evolved",
        );
        if (success)
          bus.emit("SYS_LOG", {
            type: "INFO",
            msg: `Evolution: Synthesized mutated tool [${newName}].`,
          });
      }
    }

    // 2. Recombination
    if (RNG.next() < 0.5 && this.agent && this.agent.reasoning) {
      const combinedCode = await this.agent.reasoning.recombineTools(
        parentA[0],
        parentB[0],
      );
      if (combinedCode) {
        const newName = `evo_comb_${parentA[0]}_${parentB[0]}_${Date.now().toString(36).slice(-4)}`;
        const success = this.synthesize(
          newName,
          combinedCode,
          `Recombined logic of ${parentA[0]} and ${parentB[0]}`,
          "evolved",
        );
        if (success)
          bus.emit("SYS_LOG", {
            type: "INFO",
            msg: `Evolution: Synthesized recombined tool [${newName}].`,
          });
      }
    }
  },

  getSpecialization() {
    // Calculate a profile based on tool efficacy and usage
    const profile = [];
    for (const [name, t] of this.registry.entries()) {
      if (t.uses > 0) {
        // Score combines usage frequency and success rate
        const score = t.uses * 0.2 + t.efficacy * 0.8;
        profile.push({ name, score, efficacy: t.efficacy, uses: t.uses });
      }
    }

    // Sort by score descending
    profile.sort((a, b) => b.score - a.score);

    // Return top 5 tools as specialization
    return profile.slice(0, 5);
  },

  extractArgs(input, toolName) {
    const tool = this.registry.get(toolName);
    if (!tool) return input;

    // Remove the tool name and anything before it
    const idx = input.toLowerCase().indexOf(toolName.toLowerCase());
    let cleanInput = input;
    if (idx !== -1) {
      cleanInput = input.substring(idx + toolName.length).trim();
    }

    if (!tool.argsDef || tool.argsDef.length <= 1) {
      return cleanInput;
    }

    if (cleanInput.includes("|")) {
      return cleanInput;
    }

    let args = [];
    let regex = /['"](.*?)['"]|(\S+)/g;
    let match;
    while ((match = regex.exec(cleanInput)) !== null) {
      const val = match[1] !== undefined ? match[1] : match[2];
      args.push({ text: val, matchIndex: match.index, lastIndex: regex.lastIndex });
    }

    if (args.length >= tool.argsDef.length) {
      const parsed = [];
      for (let i = 0; i < tool.argsDef.length - 1; i++) {
        parsed.push(args[i].text);
      }
      const lastTokenStart = args[tool.argsDef.length - 1].matchIndex;
      const remainder = cleanInput.substring(lastTokenStart).trim().replace(/^['"]|['"]$/g, "");
      parsed.push(remainder || args[tool.argsDef.length - 1].text);
      return parsed.join("|");
    }

    return cleanInput;
  },

  async use(name, args, options = {}) {
    const t = this.registry.get(name);
    if (!t) {
      if (options && options.transactional) {
        return {
          result: `Fault: Tool [${name}] not found in registry`,
          rollback: null,
          error: true,
        };
      }
      return `Fault: Tool [${name}] not found in registry`;
    }

    this.activeTool = name;

    // Robust argument formatting: handle objects and arrays safely
    if (typeof args === "object" && args !== null) {
      try {
        args = JSON.stringify(args);
      } catch (e) {
        args = String(args);
      }
    } else if (typeof args !== "string") {
      args = String(args || "");
    }

    // Causal Inference: Capture Pre-State
    let preSDR = null;
    if (this.agent && this.agent.ctxSDR) {
      preSDR = SDR.from(this.agent.ctxSDR);
    }

    // Step 23: Pre-Condition Verification
    if (this.agent && this.agent.reasoning && this.agent.reasoning.htnEngine) {
      const preValid = await this.agent.reasoning.htnEngine.verifyPreConditions(
        name,
        args,
        preSDR,
      );
      if (!preValid) {
        const msg = `Fault: Pre-conditions failed for ${name}`;
        if (preSDR) {
          SDR.release(preSDR);
          preSDR = null;
        }
        if (options.transactional)
          return { result: msg, rollback: null, error: true };
        return msg;
      }
    }

    try {
      t.uses++;

      const now = Date.now();
      if (now - (this._lastUpdateEmit || 0) > 250) {
        bus.emit("SYS_TOOLS_UPDATED");
        this._lastUpdateEmit = now;
      }

      const rawResult = await t.fn(args, SDR, BitIntel, Sys);

      let isTransactional = false;
      let rollbackFn = null;
      let result = rawResult;

      if (
        rawResult &&
        typeof rawResult === "object" &&
        rawResult.__transactional
      ) {
        isTransactional = true;
        rollbackFn = rawResult.rollback;
        result = rawResult.result;
      }

      // Step 113: Check for error strings returned by tools
      if (
        typeof result === "string" &&
        (result.startsWith("Error:") || result.startsWith("Fault:"))
      ) {
        throw new Error(result);
      }

      // Update efficacy (EMA)
      t.successes++;
      t.efficacy = t.efficacy * 0.9 + 1.0 * 0.1;
      t.consecutiveFailures = 0; // Reset on success

      // Standardize output: ensure it's a string for the reasoning engine and UI
      let finalResult = "";
      if (result === null || result === undefined) {
        finalResult = "";
      } else if (result instanceof SDR) {
        finalResult = `[SDR Hash:${result.hash()}]`;
      } else if (typeof result === "object") {
        try {
          finalResult = JSON.stringify(result, null, 2);
        } catch (e) {
          finalResult = String(result);
        }
      } else {
        finalResult = String(result);
      }

      const resultSdr =
        typeof finalResult === "string"
          ? SDR.simHash(finalResult.substring(0, 1000))
          : SDR.simHash("RESULT_OBJ");
      this._logSuccess(name, args, preSDR, resultSdr);

      let postSDR = null;
      // Causal Inference: Capture Post-State and Observe
      if (preSDR && this.agent && this.agent.ctxSDR) {
        // Update context SDR with the result of the tool execution
        const resultStr =
          typeof finalResult === "string"
            ? finalResult
            : JSON.stringify(finalResult);
        const resultSDR = SDR.simHash(resultStr);
        const oldCtx = this.agent.ctxSDR;
        const permutedCtx = this.agent.ctxSDR.permute();
        this.agent.ctxSDR = permutedCtx.bind(resultSDR);
        SDR.release(permutedCtx);
        SDR.release(oldCtx);
        SDR.release(resultSDR);

        postSDR = SDR.from(this.agent.ctxSDR);
        // We use the hash of the tool name as the action signature
        // Step 105: Pass args to observe for parameter tuning
        BitIntel.inference.observe(Sys.hash(name), preSDR, postSDR, args);
      }

      // Step 23: Post-Condition Verification
      if (
        this.agent &&
        this.agent.reasoning &&
        this.agent.reasoning.htnEngine
      ) {
        const postValid =
          await this.agent.reasoning.htnEngine.verifyPostConditions(
            name,
            args,
            preSDR,
            postSDR,
            finalResult,
          );
        if (!postValid) {
          const msg = `Fault: Post-conditions failed for ${name}`;
          if (postSDR) {
            try { SDR.release(postSDR); } catch (e) {}
            postSDR = null;
          }
          if (preSDR) {
            SDR.release(preSDR);
            preSDR = null;
          }
          if (options.transactional)
            return { result: msg, rollback: rollbackFn, error: true };
          return msg;
        }
      }

      // Step 28: Temporal Grounding
      if (this.agent && this.agent.temporal) {
        const eventId = Sys.uuid();
        this.agent.temporal.recordEvent(
          eventId,
          `Tool Execution: ${name}(${args})`,
          Date.now(),
          postSDR,
        );
      } else if (postSDR) {
        try {
          SDR.release(postSDR);
        } catch (e) {}
        postSDR = null;
      }

      if (options.transactional) {
        return { result: finalResult, rollback: rollbackFn };
      }
      return finalResult;
    } catch (e) {
      // Update efficacy (EMA)
      t.failures++;
      t.efficacy = t.efficacy * 0.9 + 0.0 * 0.1;

      // Step 112: Metacognitive Error Analysis
      this._logError(name, args, e.message, preSDR);

      // Self-Correction
      t.consecutiveFailures = (t.consecutiveFailures || 0) + 1;
      if (t.consecutiveFailures >= 3 && t.custom) {
        bus.emit("SYS_LOG", {
          type: "ERR",
          msg: `Tool [${name}] failed 3 times. Triggering autonomous repair...`,
        });
        if (this.agent && this.agent.reasoning) {
          this.agent.reasoning.repairTool(
            name,
            [{ message: e.message }],
            t.code,
            t.desc,
          );
          t.consecutiveFailures = 0; // Reset after triggering repair
        }
      }

      if (options.transactional) {
        return { result: `Fault: ${e.message}`, rollback: null, error: true };
      }
      return `Fault: ${e.message}`;
    } finally {
      if (preSDR) {
        try {
          SDR.release(preSDR);
        } catch (e) {}
        preSDR = null;
      }
      this.activeTool = null;
    }
  },

  _logSuccess(name, args, contextSDR, resultSdr = null) {
    if (!contextSDR) return;
    const now = Date.now();

    let combinedSDR = contextSDR;
    try {
      const tempArgSDR = SDR.simHash(String(args));
      combinedSDR = contextSDR.clone().bindMut(tempArgSDR);
      combinedSDR.sparsify(24);
      SDR.release(tempArgSDR);
    } catch (e) {}

    this.successHistory.push({
      name,
      args,
      sdr: combinedSDR, // Contains BOTH pre-state and action parameters
      resultSDR: resultSdr,
      time: now,
    });

    // Prune old successes (> 5 mins)
    this.successHistory = this.successHistory.filter((s) => {
      const keep = now - s.time < 300000;
      if (!keep) {
        if (s.sdr) {
          try {
            SDR.release(s.sdr);
          } catch (e) {}
        }
        if (s.resultSDR) {
          try {
            SDR.release(s.resultSDR);
          } catch (e) {}
        }
      }
      return keep;
    });
    
    // Hard bound for long-term 500-year autonomy (prevents OOM during high-frequency storms)
    while (this.successHistory.length > 50) {
      const evicted = this.successHistory.shift();
      if (evicted.sdr) { try { SDR.release(evicted.sdr); } catch(e){} }
      if (evicted.resultSDR) { try { SDR.release(evicted.resultSDR); } catch(e){} }
    }
  },

  _logError(name, args, errorMsg, contextSDR) {
    const now = Date.now();
    let combinedSDR = contextSDR;
    try {
      if (contextSDR && SDR) {
        const tempArgSDR = SDR.simHash(String(args));
        combinedSDR = contextSDR.clone().bindMut(tempArgSDR);
        combinedSDR.sparsify(24);
        SDR.release(tempArgSDR);
      }
    } catch (e) {}

    this.errorHistory.push({
      name,
      args,
      error: errorMsg,
      sdr: combinedSDR, // Context + Args for precise deduction
      time: now,
    });

    // Prune old errors (> 5 mins)
    this.errorHistory = this.errorHistory.filter((e) => {
      const keep = now - e.time < 300000;
      if (!keep && e.sdr) {
        try {
          SDR.release(e.sdr);
        } catch (err) {}
      }
      return keep;
    });
    
    // Hard bound for long-term 500-year autonomy
    while (this.errorHistory.length > 50) {
      const evicted = this.errorHistory.shift();
      if (evicted.sdr) {
        try { SDR.release(evicted.sdr); } catch (err) {}
      }
    }

    // Check for repeated failures
    const recentFailures = this.errorHistory.filter((e) => e.name === name);
    if (recentFailures.length >= 3) {
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `Metacognitive Alert: Tool [${name}] has failed ${recentFailures.length} times recently. Initiating self-correction protocol.`,
      });

      // Penalize efficacy heavily to discourage use
      const t = this.registry.get(name);
      if (t) {
        t.efficacy = Math.max(0.1, t.efficacy - 0.3);
        bus.emit("SYS_LOG", {
          type: "WARN",
          msg: `Tool [${name}] efficacy penalized due to repeated failures.`,
        });
      }

      // Trigger autonomous repair
      if (t && t.custom && ToolForge.agent && ToolForge.agent.reasoning) {
        setTimeout(() => {
          ToolForge.agent.reasoning
            .repairTool(name, recentFailures)
            .then((res) => {
              ErrorHandler.info("ToolForge", res);
            })
            .catch((err) => {
              ErrorHandler.handleError("ToolForge", err, {
                action: "repairTool",
                name,
              });
            });
        }, 100);
      }
    }
  },

  pruneTools(baseThreshold = 0.3) {
    let pruned = [];
    const now = Date.now();

    let systemStress = 0.5;
    if (this.agent && this.agent.metaprocess) {
      systemStress = this.agent.metaprocess.metrics.entropy;
    }

    for (const [name, tool] of this.registry.entries()) {
      if (tool.custom) {
        let complexity = tool.code ? Math.min(1.0, tool.code.length / 1000) : 0;
        let dynamicThreshold = Math.max(0.1, Math.min(0.5, baseThreshold - complexity * 0.15 + systemStress * 0.15));

        // Computer Science Pruning Heuristic:
        // 1. Efficacy drops below dynamic threshold after usage.
        // 2. Custom tool is unused and older than 3 minutes (prevents registry pollution).
        const isStaleUnused = tool.uses === 0 && (now - (tool.createdAt || now) > 180000);
        const isLowEfficacy = tool.efficacy < dynamicThreshold && tool.uses > 2;

        if (isStaleUnused || isLowEfficacy) {
          this.registry.delete(name);
          pruned.push(name);
        }
      }
    }

    // Capacity cap: Keep max 15 custom tools sorted by efficacy
    const remainingCustom = Array.from(this.registry.entries())
      .filter(([_, tool]) => tool.custom)
      .sort((a, b) => (b[1].efficacy || 0) - (a[1].efficacy || 0));

    if (remainingCustom.length > 15) {
      const excess = remainingCustom.slice(15);
      for (const [excessName] of excess) {
        this.registry.delete(excessName);
        pruned.push(excessName);
      }
    }

    if (pruned.length > 0) {
      this._rebuildToolIndex();
      bus.emit("SYS_LOG", {
        type: "SYS",
        msg: `Pruned underperforming/unused custom tools (${pruned.length}): ${pruned.join(", ")}`,
      });
      bus.emit("SYS_TOOLS_UPDATED");
    }
    return pruned;
  },

  _rebuildToolIndex() {
    this.toolIndex = new LSHIndex(4, 10);
    for (const [name, tool] of this.registry.entries()) {
      this._updateToolIndex(name, tool.desc);
    }
  },

  gossipTools() {
    if (!this.agent || !this.agent.swarm) return;

    for (const [name, tool] of this.registry.entries()) {
      // Only gossip custom tools that are highly effective and have been used enough
      if (tool.custom && tool.uses > 3 && tool.efficacy > 0.8) {
        // Don't gossip too often
        if (RNG.next() < 0.1) {
          const payload = `${name}|${tool.desc}|${tool.code}`;
          this.agent.swarm.gossipTool(payload);
        }
      }
    }
  },

  manualSynthesize() {
    const name = document.getElementById("synth-name")?.value.trim();
    const code = document.getElementById("synth-code")?.value.trim();
    const desc = document.getElementById("synth-desc")?.value.trim();
    const statusEl = document.getElementById("synth-status");

    const showStatus = (msg, isError) => {
      if (!statusEl) return;
      statusEl.textContent = msg;
      statusEl.className = `text-xs font-bold p-xs rounded ${isError ? "text-red bg-red/10" : "text-green bg-green/10"}`;
      statusEl.style.display = "block";
      setTimeout(() => {
        statusEl.style.display = "none";
      }, 3000);
    };

    if (!name || !code) {
      showStatus("Name and code are required.", true);
      return;
    }

    // Temporarily intercept bus logs to catch synthesis errors
    let lastError = null;
    const errListener = (e) => {
      if (e.type === "ERR" || e.type === "WARN") lastError = e.msg;
    };
    bus.on("SYS_LOG", errListener);

    const success = this.synthesize(name, code, desc);

    bus.off("SYS_LOG", errListener);

    if (success) {
      document.getElementById("synth-name").value = "";
      document.getElementById("synth-code").value = "";
      document.getElementById("synth-desc").value = "";
      showStatus(`Tool [${name}] synthesized successfully.`, false);
    } else {
      showStatus(
        lastError ||
          "Synthesis failed due to invalid code or security restrictions.",
        true,
      );
    }
  },

  stopCILoop() {
    if (this._ciInterval) {
      clearInterval(this._ciInterval);
      this._ciInterval = null;
    }
  },

  destroy() {
    this.stopCILoop();
    this.agent = null;
  }
};
