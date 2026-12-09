import { SDR } from "../core/structs.js";
import { BitIntel } from "../BitIntel.js";
import { ToolForge } from "../ToolForge.js";
import { Sys, RNG, Bitwise } from "../utils.js";
import { bus } from "../bus.js";
import { VFS } from "../vfs.js";
import { ThoughtLogger } from "../cognition/ThoughtLogger.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";
import { IntentInterpreter } from "./IntentInterpreter.js";
import { groundToolArguments, requiresGroundedToolArguments, clarificationForTool } from "./ToolArgumentGrounder.js";

/**
 * ActionStreamEngine
 *
 * Implements a closed-loop Action-Plan-Reaction-Learning (APRL) stream for the autonomous entity.
 * Replaces disconnected rumination and idle self-reasoning loops with:
 * 1. Goal & Task Action Grounding: Maps abstract goals and sub-tasks to real executable tools with parameters.
 * 2. Closed-Loop Execution & Reaction: Executes tools, parses results, updates working memory, and verifies goal progress.
 * 3. Epistemic Prerequisite Acquisition: When an action fails or lacks information, learns what needs to be learned
 *    before retrying, rather than endlessly repeating the failed reasoning or action.
 * 4. Concrete Outcome Production: Persists actionable findings to VFS scratchpad and memory artifacts.
 * 5. Anti-Rumination Watchdog: Detects ungrounded reasoning loops and forces active operational interventions.
 */
export class ActionStreamEngine {
  constructor(agent) {
    this.agent = agent;
    this.actionHistory = [];
    this.maxActionHistory = 32;
    this.consecutiveUngroundedDeductions = 0;
    this.ruminationThreshold = 3; // Trip after 3 ungrounded deductions without action
    this.totalActionsExecuted = 0;
    this.totalGoalsSatisfied = 0;
    this.totalPrerequisitesLearned = 0;
    this.actionStats = new Map(); // toolName -> { successes, failures, lastResult }
    this._isExecutingStream = false;
  }

  /**
   * Grounds a goal or subtask description into a concrete tool and executable arguments.
   * Uses compiler-grade pattern matching, syntactic step extraction, and semantic LSH matching.
   * @param {string} goalDesc
   * @param {SDR|null} contextSDR
   * @returns {{ tool: string, args: string, confidence: number, rationale: string }}
   */
  groundGoalToAction(goalDesc, contextSDR = null) {
    if (!goalDesc || typeof goalDesc !== "string" || !goalDesc.trim()) {
      return {
        tool: null,
        args: "",
        confidence: 1.0,
        rationale: "No actionable goal was supplied",
        abstained: true
      };
    }

    const text = goalDesc.trim();
    const lower = text.toLowerCase();

    // Planning and execution share one canonical parse. This keeps the selected
    // immediate action consistent with the sequence built for the same request.
    const sharedIntent = IntentInterpreter.interpret(goalDesc, ToolForge.registry);
    if (sharedIntent?.kind === "no_action" || sharedIntent?.action?.abstained) {
      return {
        tool: null,
        args: "",
        confidence: 1.0,
        rationale: sharedIntent.action?.rationale || "Explicit no-action intent",
        abstained: true
      };
    }
    if (sharedIntent?.action) {
      return { ...sharedIntent.action };
    }

    // 1. Explicit Step & Tool Syntax Patterns (from HTN or Causal Planners)
    // Matches "Execute Step 1: fs_list on /" or "Execute Step 2: fs_read on /memory/scratchpad.txt"
    const stepMatch = text.match(/(?:execute step \d+:|execute causal tool:)\s*([a-zA-Z0-9_]+)(?:\s+(?:on|with|to|at)?\s*(.+))?/i);
    if (stepMatch && ToolForge.registry.has(stepMatch[1])) {
      const tool = stepMatch[1];
      let rawArgs = stepMatch[2] ? stepMatch[2].trim() : "";
      const sanitizedArgs = this._sanitizeToolArgs(tool, rawArgs);
      return {
        tool,
        args: sanitizedArgs,
        confidence: 0.98,
        rationale: `Direct structured step execution for tool [${tool}]`
      };
    }

    // Matches "tool_name(args)"
    const funcMatch = text.match(/^([a-zA-Z0-9_]+)\((.*)\)$/);
    if (funcMatch && ToolForge.registry.has(funcMatch[1])) {
      const tool = funcMatch[1];
      const sanitizedArgs = this._sanitizeToolArgs(tool, funcMatch[2].trim());
      return {
        tool,
        args: sanitizedArgs,
        confidence: 0.98,
        rationale: `Function syntax execution for tool [${tool}]`
      };
    }

    // Matches direct tool invocation starting string (e.g. "fs_list /", "fs_read /memory/scratchpad.txt")
    const directToolMatch = text.match(/^([a-zA-Z0-9_]+)(?:\s+(.+))?$/);
    if (directToolMatch && ToolForge.registry.has(directToolMatch[1])) {
      const tool = directToolMatch[1];
      const sanitizedArgs = this._sanitizeToolArgs(tool, directToolMatch[2] ? directToolMatch[2].trim() : "");
      return {
        tool,
        args: sanitizedArgs,
        confidence: 0.95,
        rationale: `Direct tool name invocation for [${tool}]`
      };
    }

    // 2. High-Precision Operational Affordance Regex Matchers
    
    // Search the user's local knowledge store before considering a web search.
    const localSearchMatch = text.match(/\b(?:search|find)\s+(?:(?:through|across)\s+)?(?:(?:my|the)\s+)?(?:(?:local|saved|existing|stored)\s+)?(?:notes|files|documents|memory|knowledge(?:\s+base)?|records)\s+(?:for|about|containing)\s+(.+)/i);
    if (localSearchMatch && ToolForge.registry.has("fs_search")) {
      const query = localSearchMatch[1].replace(/[.!?]+$/, "").trim();
      return {
        tool: "fs_search",
        args: query,
        confidence: 0.96,
        rationale: "Grounded local VFS search directive"
      };
    }

    // File reading / inspection. Do not mistake a URL path for a VFS path.
    const urlTarget = /https?:\/\//i.test(text);
    const localPath = text.match(/(?:^|\s)(\/[^\s,;|]+)/);
    const readMatch = !urlTarget && localPath &&
      /\b(?:read|examine|inspect|view|check content of|open file|review)\b/i.test(text)
      ? [text, localPath[1].replace(/[).,!?]+$/, "")]
      : null;
    if (readMatch && ToolForge.registry.has("fs_read")) {
      const targetPath = this._sanitizePath(readMatch[1]);
      return {
        tool: "fs_read",
        args: targetPath,
        confidence: 0.95,
        rationale: "Grounded file read directive for " + targetPath
      };
    }

    // Prefer the explicit directory argument over the word "files".
    const listPathMatch = text.match(/\b(?:list|catalog|show)\s+(?:all\s+)?(?:the\s+)?(?:files|contents|entries|items)\s+(?:under|in|within|at)\s+(\/[^\s,;]+)/i) ||
      text.match(/\b(?:list|catalog|show)\s+(?:the\s+)?(?:directory|folder|dir)\s+(\/[^\s,;]+)/i) ||
      text.match(/\b(?:list|catalog|show)\s+(?:under|in|within)\s+(\/[^\s,;]+)/i);
    if (listPathMatch && ToolForge.registry.has("fs_list")) {
      const targetDir = this._sanitizeDir(listPathMatch[1].replace(/[).,!?]+$/, ""));
      return {
        tool: "fs_list",
        args: targetDir,
        confidence: 0.96,
        rationale: "Grounded directory listing directive for " + targetDir
      };
    }

    // File listing / directory navigation
    const listMatch = lower.match(/(?:list|catalog|explore directory|show files|find files in)(?:\s+(?:the\s+)?(?:directory|folder|dir))?\s*([/\w.-]*)/);
    if (listMatch && ToolForge.registry.has("fs_list")) {
      const rawDir = listMatch[1] ? listMatch[1].trim() : "/";
      const targetDir = this._sanitizeDir(rawDir);
      return {
        tool: "fs_list",
        args: targetDir,
        confidence: 0.95,
        rationale: "Grounded directory list directive for " + targetDir
      };
    }

    // File writing / note recording
    const writeMatch = lower.match(/(?:write|record|save|log|append to)(?:\s+(?:the\s+)?file)?\s+([/\w.-]+)\s*[:|]\s*(.+)/);
    if (writeMatch && ToolForge.registry.has("fs_write")) {
      const targetPath = this._sanitizePath(writeMatch[1]);
      return {
        tool: "fs_write",
        args: `${targetPath} | ${writeMatch[2]}`,
        confidence: 0.95,
        rationale: `Grounded file write directive to ${targetPath}`
      };
    }

    // Mathematical evaluation / calculation. Strip later persistence instructions
    // so the calculator receives only the expression, not the entire compound request.
    const mathMatch = text.match(/(?:calculate|compute|solve math|evaluate arithmetic|solve)\s+(.+)/i);
    if (mathMatch && ToolForge.registry.has("math_eval")) {
      let expr = mathMatch[1].replace(/^(?:the expression|the formula|math:)\s*/i, "").trim();
      const persistenceTail = expr.search(/\s+(?:and\s+(?:then\s+)?)?(?:write|save|append|store|record)\b/i);
      if (persistenceTail >= 0) expr = expr.slice(0, persistenceTail).trim();
      expr = expr.replace(/[.!?]+$/, "").trim();
      return {
        tool: "math_eval",
        args: expr,
        confidence: 0.92,
        rationale: "Grounded math evaluation directive for " + expr
      };
    }

    // System diagnostics / test verification
    if (lower.includes("diagnostic") || lower.includes("self-test") || lower.includes("run test") || lower.includes("verify system") || lower.includes("health check")) {
      if (ToolForge.registry.has("self_test_run")) {
        return {
          tool: "self_test_run",
          args: "fast",
          confidence: 0.92,
          rationale: "Grounded system test and self-diagnostics directive"
        };
      }
    }

    // Environment exploration
    if (lower.includes("system metric") || lower.includes("environment status") || lower.includes("check environment") || lower.includes("survey environment") || lower.includes("host parameters")) {
      if (ToolForge.registry.has("env_explore")) {
        return {
          tool: "env_explore",
          args: "",
          confidence: 0.90,
          rationale: "Grounded environment exploration directive"
        };
      }
    }

    // Memory / scratchpad inspection & compaction
    if (lower.includes("scratchpad") || lower.includes("compact memory") || lower.includes("condense memory") || lower.includes("clean memory") || lower.includes("memory artifact")) {
      if (ToolForge.registry.has("fs_read")) {
        return {
          tool: "fs_read",
          args: "/memory/scratchpad.txt",
          confidence: 0.90,
          rationale: "Grounded memory scratchpad inspection directive"
        };
      }
    }

    // Goals inspection
    if (lower.includes("audit active and completed goal") || lower.includes("check goals") || lower.includes("audit goal")) {
      if (ToolForge.registry.has("fs_read")) {
        return {
          tool: "fs_read",
          args: "/goals/active.json",
          confidence: 0.90,
          rationale: "Grounded goals storage audit directive"
        };
      }
    }

    // Web knowledge forage / fetch
    const urlMatch = text.match(/https?:\/\/[^\s]+/i);
    if (urlMatch && ToolForge.registry.has("web_fetch")) {
      const targetUrl = urlMatch[0].replace(/[),;.!?]+$/, "");
      return {
        tool: "web_fetch",
        args: targetUrl,
        confidence: 0.95,
        rationale: "Grounded direct web fetch directive for " + targetUrl
      };
    }

    const searchMatch = text.match(/(?:search|find out about|research|look up|inquire on)\s+(.+)/i);
    if (searchMatch && ToolForge.registry.has("web_search")) {
      let query = searchMatch[1].trim();
      const actionTail = query.search(/[,;]\s*(?:summari[sz]e|summary|save|write|append|store)\b|\s+\b(?:and\s+(?:then\s+)?)?(?:summari[sz]e|summary|save|write|append|store)\b/i);
      if (actionTail >= 0) query = query.slice(0, actionTail).trim();
      query = query.replace(/[.!?]+$/, "").trim();
      return {
        tool: "web_search",
        args: query,
        confidence: 0.90,
        rationale: "Grounded web search inquiry for " + query
      };
    }

    // Skill / tool synthesis
    const synthMatch = lower.match(/(?:synthesize tool|create tool|build skill for)\s+(.+)/);
    if (synthMatch && ToolForge.registry.has("synthesize_tool")) {
      return {
        tool: "synthesize_tool",
        args: synthMatch[1].trim(),
        confidence: 0.88,
        rationale: `Grounded tool synthesis directive for ${synthMatch[1]}`
      };
    }

    // Deduction verification
    if (lower.includes("verify empirical validity and implications of deduction") || lower.includes("empirically test hypothesis")) {
      const conceptMatch = text.match(/(?:regarding|hypothesis:?)\s*(.+)/i);
      const salient = conceptMatch ? conceptMatch[1].trim() : "premise";
      return {
        tool: "fs_read",
        args: "/memory/scratchpad.txt",
        confidence: 0.85,
        rationale: `Grounded empirical verification to review scratchpad context on ${salient}`
      };
    }

    // Bottleneck / Concept resolution
    const bottleneckMatch = lower.match(/(?:resolve structural bottleneck|resolve bottleneck)\s*(?:at:?|for:?)?\s*(.+)/);
    if (bottleneckMatch && ToolForge.registry.has("bit_cluster")) {
      return {
        tool: "bit_cluster",
        args: bottleneckMatch[1].trim(),
        confidence: 0.85,
        rationale: `Grounded structural bottleneck resolution for ${bottleneckMatch[1]}`
      };
    }

    // Conceptual gap exploration
    const gapMatch = lower.match(/(?:explore conceptual gap|analyze concept)\s*:?\s*(.+)/);
    if (gapMatch && ToolForge.registry.has("bit_infer")) {
      return {
        tool: "bit_infer",
        args: gapMatch[1].trim(),
        confidence: 0.85,
        rationale: `Grounded conceptual gap exploration for ${gapMatch[1]}`
      };
    }

    // 3. Semantic fallback: rank against registered tool capability profiles.
    // The intent interpreter has already had the first opportunity to recognize
    // an explicit request or an explicit no-action instruction. A second,
    // conservative cue gate prevents plain discussion from entering retrieval.
    const hasActionCue = /\b(?:find|identify|work toward|compare|contrast|bring forward|bring back|show|how far|report|reorder|rework|reorganize|which|calculate|collect|give me|inspect|estimate|quantify|what did i say|what differs|what is different|in which earlier|take|retrieve|recall|work backward)\b/i.test(text);

    if (!hasActionCue || typeof ToolForge.findRelevantToolsByText !== "function") {
      return {
        tool: null,
        args: "",
        confidence: 0,
        rationale: "No explicit operational cue or capability-profile search is available; abstaining.",
        abstained: true,
        needsClarification: true
      };
    }

    const rankedTools = ToolForge.findRelevantToolsByText(text, 5);
    const topCandidate = rankedTools?.[0] || null;
    const secondCandidate = rankedTools?.[1] || null;
    const bestScore = Number.isFinite(topCandidate?.score) ? topCandidate.score : 0;
    const relevanceMargin = bestScore - (Number.isFinite(secondCandidate?.score) ? secondCandidate.score : 0);

    // Empirical floor: the 24 positive specialist prompts in the paired
    // benchmark score >= 9.8 against 135 registered tool profiles. A 2.0
    // floor rejects incidental token overlap with substantial headroom.
    if (!topCandidate || bestScore < 2.0 || !ToolForge.registry.has(topCandidate.name)) {
      return {
        tool: null,
        args: "",
        confidence: 0,
        rationale: "No sufficiently relevant registered tool profile matched this operational request; abstaining.",
        abstained: true,
        needsClarification: true,
        relevanceScore: bestScore,
        relevanceMargin
      };
    }

    const chosenTool = topCandidate.name;
    const groundedArgs = groundToolArguments(chosenTool, text);
    const relativeMargin = bestScore > 0 ? Math.max(0, relevanceMargin) / bestScore : 0;
    const routingConfidence = Math.min(0.95, 0.5 + 0.4 * Math.min(1, relativeMargin));

    // A selected tool is not an executable action when required inputs are absent.
    // Preserve the intended tool, but abstain until the user supplies grounded input.
    if (requiresGroundedToolArguments(chosenTool) && !groundedArgs) {
      return {
        tool: null,
        intendedTool: chosenTool,
        args: "",
        confidence: routingConfidence,
        rationale: "BM25 tool-profile reranking selected [" + chosenTool +
          "] but its required input is not grounded; asking for clarification.",
        abstained: true,
        needsClarification: true,
        clarificationPrompt: clarificationForTool(chosenTool),
        relevanceScore: bestScore,
        relevanceMargin
      };
    }

    const chosenArgs = groundedArgs ?? this._generateDefaultArgsForTool(chosenTool, lower);
    return {
      tool: chosenTool,
      args: chosenArgs,
      confidence: routingConfidence,
      rationale: "Grounded via BM25 tool-profile reranking to [" + chosenTool + "] (score " +
        bestScore.toFixed(2) + ", margin " + relevanceMargin.toFixed(2) + ").",
      relevanceScore: bestScore,
      relevanceMargin
    };

  }

  /**
   * Generates safe, valid default arguments for a tool to prevent invalid path guessing.
   */
  _generateDefaultArgsForTool(tool, textLower) {
    if (tool === "fs_list") {
      if (textLower.includes("memory")) return "/memory";
      if (textLower.includes("goal")) return "/goals";
      if (textLower.includes("src")) return "/src";
      return "/";
    }
    if (tool === "fs_read") {
      if (textLower.includes("scratchpad")) return "/memory/scratchpad.txt";
      if (textLower.includes("goal")) return "/goals/active.json";
      return "/memory/scratchpad.txt";
    }
    if (tool === "fs_append") {
      const topic = textLower.replace(/^(modulates|influences|interacts with|connects with|explore)\s+/i, "").trim();
      const content = topic ? `[Autonomous Note] ${topic}` : `[Autonomous Log] Timestamp ${Date.now()}`;
      return `/memory/scratchpad.txt | ${content}`;
    }
    if (tool === "fs_write") {
      return `/memory/scratchpad.txt | [Autonomous Update] ${textLower || "Active State"}`;
    }
    if (tool === "math_eval") {
      const numMatch = textLower.match(/[\d+\-*/().^ ]{3,}/);
      return numMatch ? numMatch[0].trim() : "2 + 2";
    }
    if (tool === "self_test_run") {
      return "fast";
    }
    if (tool === "web_search") {
      const tokens = Sys.tokenize(textLower).filter(t => !Sys.stopWords?.has(t) && t.length > 2);
      return tokens.slice(0, 3).join(" ") || "hyperdimensional computing";
    }
    return "";
  }

  /**
   * Sanitizes arguments specifically for the designated tool to guarantee valid invocation.
   */
  _sanitizeToolArgs(tool, rawArgs) {
    if (!rawArgs) return this._generateDefaultArgsForTool(tool, "");
    if (tool === "fs_list") return this._sanitizeDir(rawArgs);
    if (tool === "fs_read") return this._sanitizePath(rawArgs);
    if (tool === "fs_append" || tool === "fs_write") {
      if (!rawArgs.includes("|")) {
        return `/memory/scratchpad.txt | ${rawArgs.trim()}`;
      }
      return rawArgs;
    }
    return rawArgs;
  }

  /**
   * Sanitizes directory path, enforcing known valid VFS directories.
   */
  _sanitizeDir(dir) {
    if (!dir || dir === "/" || dir === ".") return "/";
    const d = dir.trim();
    if (d.startsWith("/memory") || d === "memory") return "/memory";
    if (d.startsWith("/goals") || d === "goals") return "/goals";
    if (d.startsWith("/src") || d === "src") return "/src";
    if (d.startsWith("/")) return d;
    return `/${d}`;
  }

  /**
   * Sanitizes file path, ensuring valid leading slash and resolving aliases.
   */
  _sanitizePath(path) {
    if (!path) return "/memory/scratchpad.txt";
    const p = path.trim();
    if (p === "scratchpad" || p === "scratchpad.txt") return "/memory/scratchpad.txt";
    if (p === "goals" || p === "active.json") return "/goals/active.json";
    if (p.startsWith("/")) return p;
    return `/${p}`;
  }

  /**
   * Executes an action stream step in a closed loop (Act -> Observe -> React -> Learn -> Advance).
   * @param {{ tool: string, args: string, desc: string }} task
   * @param {object|null} currentGoal
   * @returns {Promise<{ success: boolean, result: any, progressDelta: number, nextStep: object|null }>}
   */
  async executeActionStream(task, currentGoal = null) {
    if (!task || !task.tool) {
      return { success: false, result: "Empty task", progressDelta: 0, nextStep: null };
    }

    this._isExecutingStream = true;
    const startTime = performance.now();
    const preStateSDR = (this.agent.ctxSDR || this.agent.workingMemory?.contextSDR)?.clone();
    const isDelegatedExecution = Boolean(task.delegatorId && task.reqId);
    this.consecutiveUngroundedDeductions = 0; // Reset rumination counter since real action is taken!

    bus.emit("SYS_LOG", {
      type: "ACT",
      msg: `[Action Stream] Executing: ${task.tool}(${task.args || ""}) for goal: "${task.desc || currentGoal?.desc || "autonomous"}"`
    });

    let res = null;
    let success = false;
    let progressDelta = 0;
    let nextStep = null;
    let delegationResult = "";
    const goalManager = this.agent?.metaprocess?.goalManager;
    const sequenceParentId = task.parentGoalId || currentGoal?.parentId || null;
    const sequenceOwner = sequenceParentId
      ? goalManager?.goals?.find(goal => goal.id === sequenceParentId) || null
      : currentGoal;
    let executionArgs = task.args || "";
    const sequenceIndex = Number.isInteger(task.sequenceIndex) ? task.sequenceIndex : null;
    const sequencePhase = Number.isFinite(task.sequencePhase) ? task.sequencePhase : 0;
    const markSequenceFailure = errorText => {
      if (!sequenceOwner || !task.sequenceId || sequencePhase < 0) return;
      const previousFailure = sequenceOwner.sequenceFailure;
      const sameFailedStep =
        previousFailure?.sequenceId === task.sequenceId &&
        previousFailure.sequenceIndex === sequenceIndex;
      sequenceOwner.sequenceFailure = {
        ...(sameFailedStep ? previousFailure : {}),
        sequenceId: task.sequenceId,
        sequenceIndex,
        tool: task.tool,
        recoveryAttempts: sameFailedStep
          ? (Number.isInteger(previousFailure.recoveryAttempts) ? previousFailure.recoveryAttempts : 0)
          : 0,
        terminal: sameFailedStep ? Boolean(previousFailure.terminal) : false,
        error: String(errorText || "Unknown sequence step failure").slice(0, 1000),
        updatedAt: Date.now(),
      };
    };

    try {
      // Reset prior output at the start of a fresh sequence run.
      const isRetryTask = /^Retry:\s*/i.test(String(task.desc || ""));
      if (
        sequenceOwner &&
        task.sequenceId &&
        sequenceIndex === 0 &&
        sequencePhase >= 0 &&
        !isRetryTask &&
        typeof task.argsTemplate !== "string"
      ) {
        sequenceOwner.lastToolResult = null;
        sequenceOwner.sequenceFailure = null;
      }

      // Resolve data dependencies only from the same logical sequence. This
      // prevents a later tool from consuming an unrelated or stale result.
      if (typeof task.argsTemplate === "string") {
        const previous = sequenceOwner?.lastToolResult;
        if (
          !sequenceOwner ||
          !task.sequenceId ||
          !previous ||
          previous.sequenceId !== task.sequenceId ||
          !Number.isInteger(task.sequenceIndex) ||
          previous.sequenceIndex !== task.sequenceIndex - 1 ||
          (sequenceOwner.sequenceFailure?.sequenceId === task.sequenceId &&
            sequenceOwner.sequenceFailure.sequenceIndex < task.sequenceIndex) ||
          !task.argsTemplate.includes("{{PREVIOUS_RESULT}}")
        ) {
          throw new Error(
            `Missing prior output for sequence "${task.sequenceId || "unscoped"}" before ${task.tool}.`
          );
        }
        executionArgs = task.argsTemplate.replace(
          /\{\{PREVIOUS_RESULT\}\}/g,
          String(previous.result || "")
        );
      }

      // Bound tool execution to 8000ms to prevent scheduler/watchdog stalls
      const toolTimeoutMs = 8000;
      let toolTimer = null;
      const timeoutPromise = new Promise((_, reject) => {
        toolTimer = setTimeout(
          () => reject(new Error(`Tool [${task.tool}] execution timed out after ${toolTimeoutMs}ms`)),
          toolTimeoutMs
        );
      });
      try {
        res = await Promise.race([ToolForge.use(task.tool, executionArgs), timeoutPromise]);
      } finally {
        if (toolTimer) clearTimeout(toolTimer);
      }
      const resStr = (res && typeof res === "object" && res.result !== undefined)
        ? String(res.result)
        : String(res || "");
      delegationResult = resStr;

      const isError = resStr.includes("Error:") ||
        resStr.includes("Failed to") ||
        resStr.includes("Fault:") ||
        resStr.includes("File not found") ||
        resStr.includes("unknown");

      success = !isError;

      if (success && sequenceOwner && task.sequenceId && sequencePhase >= 0) {
        sequenceOwner.lastToolResult = {
          tool: task.tool,
          args: executionArgs,
          result: resStr.slice(0, 12000),
          sequenceId: task.sequenceId,
          sequenceIndex,
          updatedAt: Date.now(),
        };
        if (
          sequenceOwner.sequenceFailure?.sequenceId === task.sequenceId &&
          sequenceOwner.sequenceFailure.sequenceIndex === sequenceIndex
        ) {
          sequenceOwner.sequenceFailure = null;
        }
      }

      // Update Tool Stats & Tool Affordance Registry
      const stat = this.actionStats.get(task.tool) || { successes: 0, failures: 0, lastResult: "" };
      if (success) stat.successes++;
      else stat.failures++;
      stat.lastResult = resStr.slice(0, 100);
      this.actionStats.set(task.tool, stat);
      this.totalActionsExecuted++;

      if (this.agent?.toolAffordances && typeof this.agent.toolAffordances.recordExecution === "function") {
        this.agent.toolAffordances.recordExecution(task.tool, success, performance.now() - startTime);
      }

      // Log real observation to UI
      bus.emit("SYS_LOG", {
        type: success ? "OBS" : "WARN",
        msg: `[Action Result ${task.tool}]: ${resStr.slice(0, 160)}${resStr.length > 160 ? "..." : ""}`
      });

      // 1. Ingest observation into working memory and update empirical world models
      if (resStr && resStr.length > 5 && !resStr.startsWith("Fault:")) {
        this.agent.ingest(`Observation from ${task.tool}: ${resStr.slice(0, 300)}`, 0.8);
        this._ingestEmpiricalActionOutcome(task, resStr, success, currentGoal, preStateSDR);
      }

      // 2. React to failure with one bounded prerequisite-and-retry cycle.
      if (!success) {
        markSequenceFailure(resStr || `Tool ${task.tool} returned an unsuccessful result.`);
        const sequenceFailure = sequenceOwner?.sequenceFailure;
        const matchingFailure = Boolean(
          sequenceFailure &&
          sequenceFailure.sequenceId === task.sequenceId &&
          sequenceFailure.sequenceIndex === sequenceIndex
        );
        const recoveryAttemptCount = Math.max(
          Number.isInteger(task.recoveryAttempts) ? task.recoveryAttempts : 0,
          matchingFailure && Number.isInteger(sequenceFailure.recoveryAttempts)
            ? sequenceFailure.recoveryAttempts
            : 0
        );
        const recoveryBudgetExhausted = recoveryAttemptCount >= 1;

        bus.emit("SYS_LOG", {
          type: "META",
          msg: sequencePhase < 0 || recoveryBudgetExhausted
            ? `[Action Stream] Recovery budget exhausted for sequence "${task.sequenceId || "unscoped"}" at step ${sequenceIndex ?? "unknown"}; waiting for a deliberate replan.`
            : `[Action Stream] Action [${task.tool}] encountered obstacle: ${resStr.slice(0, 100)}. Formulating one epistemic prerequisite task.`
        });

        if (isDelegatedExecution) {
          // The originating agent owns the logical sequence and its retry
          // budget. Return this failure once; local recovery here would race
          // the origin's fallback and execute the same step twice.
          bus.emit("SYS_LOG", {
            type: "META",
            msg: `[Action Stream] Delegated step ${task.reqId} failed; returning control to its originating sequence for recovery.`
          });
        } else if (sequencePhase < 0 || recoveryBudgetExhausted) {
          if (matchingFailure) {
            sequenceFailure.terminal = true;
            sequenceFailure.prerequisiteFailed = sequencePhase < 0;
            sequenceFailure.retryFailed = recoveryBudgetExhausted && sequencePhase >= 0;
            sequenceFailure.error = String(
              resStr || "Automatic recovery failed"
            ).slice(0, 1000);
            sequenceFailure.updatedAt = Date.now();
          }
        } else {
          const prerequisite = this._formulatePrerequisiteTask(task, resStr);
          const goalManager = this.agent?.metaprocess?.goalManager;
          if (prerequisite && goalManager && (matchingFailure || !task.sequenceId)) {
            nextStep = prerequisite;
            this.totalPrerequisitesLearned++;
            const taskMetadata = {
              goalId: currentGoal?.id || task.goalId || null,
              parentGoalId: currentGoal?.parentId || task.parentGoalId || null,
              dependsOn: currentGoal?.dependsOn || task.dependsOn || null,
              sequenceId: currentGoal?.sequenceId || task.sequenceId || currentGoal?.id || null,
              sequenceIndex: Number.isInteger(currentGoal?.sequenceIndex)
                ? currentGoal.sequenceIndex
                : (Number.isInteger(task.sequenceIndex) ? task.sequenceIndex : null),
              sequencePhase: Number.isFinite(task.sequencePhase) ? task.sequencePhase : 0,
            };
            const retryMetadata = typeof task.argsTemplate === "string"
              ? { ...taskMetadata, argsTemplate: task.argsTemplate }
              : taskMetadata;
            const boundedRecoveryMetadata = {
              ...taskMetadata,
              recoveryAttempts: 1,
            };
            goalManager.enqueueTask(
              prerequisite.desc,
              prerequisite.tool,
              prerequisite.args,
              1.0,
              { ...boundedRecoveryMetadata, sequencePhase: taskMetadata.sequencePhase - 1 }
            );
            goalManager.enqueueTask(
              `Retry: ${task.desc}`,
              task.tool,
              task.args,
              1.0,
              { ...retryMetadata, recoveryAttempts: 1 }
            );
            if (matchingFailure) sequenceFailure.recoveryAttempts = 1;
          } else if (matchingFailure) {
            sequenceFailure.terminal = true;
          }
        }
      } else {
        // 3. Success Path: Calculate concrete progress and persist findings
        progressDelta = 0.35;
        if (currentGoal) {
          currentGoal.attempts = 0;
          currentGoal.lastProgressTime = Date.now();
          currentGoal.lastProgressVal = Math.min(1.0, (currentGoal.lastProgressVal || 0) + progressDelta);

          // Pending work owned by other goals must not keep this goal open.
          // Ownership is inferred at enqueue time for legacy exact-description calls.
          const goalManager = this.agent?.metaprocess?.goalManager;
          const hasRemainingTasks = Boolean(
            goalManager && typeof goalManager.hasTasksForGoal === "function"
              ? goalManager.hasTasksForGoal(currentGoal.id)
              : goalManager?.hasTasks?.()
          );
          const hasActiveSubGoals = Boolean(
            currentGoal.subGoals &&
            currentGoal.subGoals.some(subGoalId =>
              goalManager?.goals?.some(goal => goal.id === subGoalId)
            )
          );
          if (
            (currentGoal.lastProgressVal >= 0.85 || !hasRemainingTasks) &&
            !hasActiveSubGoals
          ) {
            this.totalGoalsSatisfied++;
            await this._produceGoalOutcomeArtifact(currentGoal, task, resStr);
            if (goalManager) {
              await goalManager.completeGoal(currentGoal.id || currentGoal.sdr, true);
            }
          }
        }
      }

      // Record in Action History
      this.actionHistory.push({
        tool: task.tool,
        args: task.args,
        desc: task.desc,
        success,
        durationMs: Math.round(performance.now() - startTime),
        timestamp: Date.now()
      });
      if (this.actionHistory.length > this.maxActionHistory) {
        this.actionHistory.shift();
      }

    } catch (err) {
      delegationResult = String(err?.message || err || "Delegated task execution failed.");
      markSequenceFailure(delegationResult);
      bus.emit("SYS_LOG", {
        type: "ERR",
        msg: `[Action Stream] Execution error in ${task.tool}: ${err.message}`
      });
      success = false;
    } finally {
      if (preStateSDR) {
        try { SDR.release(preStateSDR); } catch (e) {}
      }
      this._isExecutingStream = false;
    }

    // Delegated requests are acknowledged only after the actual tool call has
    // completed. Preserve the result text and success flag; do not send a
    // generic "completed" placeholder or attribute remote work to a local goal.
    if (task.delegatorId && task.reqId && !task.delegationResponseSent) {
      const sendResponse = this.agent?.swarm?.sendDelegationResponse;
      if (typeof sendResponse === "function") {
        task.delegationResponseSent = true;
        try {
          sendResponse.call(
            this.agent.swarm,
            task.reqId,
            task.delegatorId,
            delegationResult,
            success,
          );
        } catch (responseError) {
          bus.emit("SYS_LOG", {
            type: "WARN",
            msg: `[Action Stream] Could not return delegated result ${task.reqId}: ${responseError?.message || responseError}`
          });
        }
      }
    }

    return { success, result: res, progressDelta, nextStep };
  }

  /**
   * Identifies what information was missing and generates an epistemic prerequisite task.
   * @param {{ tool: string, args: string, desc: string }} failedTask
   * @param {string} errorOutput
   * @returns {{ tool: string, args: string, desc: string }|null}
   */
  _formulatePrerequisiteTask(failedTask, errorOutput) {
    const err = (errorOutput || "").toLowerCase();
    const tool = failedTask.tool;
    const args = failedTask.args || "";

    // Prerequisite: Missing file -> catalog parent directory or create empty file if expected
    if (tool === "fs_read" && (err.includes("not found") || err.includes("no such file"))) {
      if (args.includes("scratchpad")) {
        return {
          tool: "fs_write",
          args: "/memory/scratchpad.txt | # Cognitive Memory Scratchpad\n",
          desc: "Initialize memory scratchpad file"
        };
      }
      if (args.includes("active.json") || args.includes("goals")) {
        return {
          tool: "fs_write",
          args: "/goals/active.json | []",
          desc: "Initialize active goals registry"
        };
      }
      const parentDir = args.includes("/")
        ? args.substring(0, args.lastIndexOf("/")) || "/"
        : "/";
      return {
        tool: "fs_list",
        args: parentDir,
        desc: `Learn available files in directory "${parentDir}" to locate target`
      };
    }

    // Prerequisite: Missing directory in fs_list -> catalog root or memory
    if (tool === "fs_list" && (err.includes("not found") || err.includes("no such directory"))) {
      return {
        tool: "fs_list",
        args: "/",
        desc: "Catalog root directory to discover valid system paths"
      };
    }

    // Prerequisite: Math syntax error -> run fast diagnostic arithmetic
    if (tool === "math_eval" && (err.includes("syntax") || err.includes("error") || err.includes("failed"))) {
      return {
        tool: "math_eval",
        args: "1 + 1",
        desc: "Verify math engine operational state with basic arithmetic"
      };
    }

    // Prerequisite: Web fetch / network failure -> search knowledge or review scratchpad
    if (tool === "web_fetch" && (err.includes("failed") || err.includes("error") || err.includes("network"))) {
      return {
        tool: "web_search",
        args: failedTask.desc || "cognitive architecture",
        desc: `Search web knowledge for fallback information on "${failedTask.desc || "topic"}"`
      };
    }

    // Prerequisite: Unknown concept in knowledge / logic -> query memory scratchpad
    if (err.includes("unknown concept") || err.includes("missing from") || err.includes("no path found")) {
      const salient = args.trim() || failedTask.desc || "concept";
      return {
        tool: "fs_read",
        args: "/memory/scratchpad.txt",
        desc: `Review memory scratchpad for context on concept "${salient}"`
      };
    }

    // Prerequisite: General failure -> check system environment metrics
    return {
      tool: "env_explore",
      args: "",
      desc: "Audit environment state and system availability metrics"
    };
  }

  /**
   * Persists tangible goal completion findings to VFS scratchpad, structured artifacts, and thought log.
   * @param {object} goal
   * @param {object} finalTask
   * @param {string} resultStr
   */
  async _produceGoalOutcomeArtifact(goal, finalTask, resultStr) {
    try {
      const timestamp = new Date().toISOString();
      const outcomeSummary = `\n[${timestamp}] COMPLETED GOAL: "${goal.desc}"\nAction: [${finalTask.tool} ${finalTask.args || ""}]\nOutcome: ${resultStr.slice(0, 240)}\n---\n`;
      
      // 1. Append human-scannable summary to /memory/scratchpad.txt
      await VFS.append("/memory/scratchpad.txt", outcomeSummary);

      // 2. Append machine-readable structured JSON artifact to /memory/artifacts.json
      let artifacts = [];
      try {
        const raw = await VFS.read("/memory/artifacts.json");
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) artifacts = parsed;
        }
      } catch (e) {
        artifacts = [];
      }
      artifacts.push({
        id: Sys.uuid(),
        timestamp,
        goalDesc: goal.desc,
        tool: finalTask.tool,
        args: finalTask.args || "",
        outcome: resultStr.slice(0, 500)
      });
      if (artifacts.length > 50) artifacts.shift();
      await VFS.write("/memory/artifacts.json", JSON.stringify(artifacts, null, 2));

      // 3. Log to thought logger
      await ThoughtLogger.appendThought(
        `Goal Accomplished: "${goal.desc}". Result from ${finalTask.tool}: ${resultStr.slice(0, 100)}`,
        "ACTION_STREAM"
      );

      bus.emit("SYS_LOG", {
        type: "GOAL",
        msg: `[Action Stream] Produced durable outcome artifact for goal "${goal.desc}" -> /memory/artifacts.json & /memory/scratchpad.txt`
      });
    } catch (e) {
      console.warn("[ActionStreamEngine] Failed to record goal outcome artifact:", e);
    }
  }

  /**
   * Empirically extracts learned paths, URLs, and state transitions from real tool outputs.
   * Updates EpisodicMemory and forward transition models so the entity directly learns
   * from the actual outcome of each executed action.
   * @param {{ tool: string, args: string, desc: string }} task
   * @param {string} resStr
   * @param {boolean} success
   * @param {object|null} currentGoal
   */
  _ingestEmpiricalActionOutcome(task, resStr, success, currentGoal, preStateSDR = null) {
    if (!resStr || typeof resStr !== "string") return;

    // 1. Parse concrete filesystem entities from tool outputs
    if (task.tool === "fs_list" && success) {
      const lines = resStr.split("\n");
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith("/")) {
          // Add verified path node to graph
          if (this.agent?.graph && !this.agent.graph.nodes.has(Sys.hash(trimmed))) {
            const node = this.agent.graph.add(trimmed, 0.9);
            if (node) {
               node.flags |= 32; // FLAG_PROTECTED
            }
          }
        }
      }
    }

    // 2. Parse Wikipedia URLs and concepts from web_search
    if (task.tool === "web_search" && success) {
      const urlMatches = resStr.match(/https?:\/\/[^\s\)]+/g);
      if (urlMatches && urlMatches.length > 0) {
        for (const url of urlMatches) {
          if (this.agent?.graph && !this.agent.graph.nodes.has(Sys.hash(url))) {
            this.agent.graph.add(url, 0.75);
          }
        }
      }
    }

    // 3. Update Episodic Memory and World Forward Model
    if (this.agent?.episodicMemory && this.agent?.reasoning?.forwardModel) {
      const fm = this.agent.reasoning.forwardModel;
      const actionStr = `${task.tool} ${task.args || ""}`.trim();
      const actionSDR = fm.encodeAction(actionStr);
      const postStateSDR = this.agent.ctxSDR || (this.agent.workingMemory && this.agent.workingMemory.contextSDR);
      const priorSDR = preStateSDR || postStateSDR;
      
      if (priorSDR && actionSDR && postStateSDR) {
        SDR.withTemp((rewardSDR) => {
          if (success) rewardSDR.b[0] = 1;
          else rewardSDR.b[1] = 1;
          this.agent.episodicMemory.recordEpisode(priorSDR, actionSDR, rewardSDR);
        });
        
        // Update Forward Model Transition with real pre-state to post-state dynamics
        if (typeof fm.learnTransition === "function") {
          fm.learnTransition(priorSDR, task.tool, task.args || "", postStateSDR, success ? 1.0 : -0.5);
        }
        if (typeof fm.trainTransition === "function") {
          fm.trainTransition(priorSDR, actionSDR, postStateSDR, success ? 1.0 : -0.5);
        }
      }
      if (actionSDR) SDR.release(actionSDR);
    }
  }

  /**
   * Primary continuous Action-Plan-Reaction-Learning (APRL) cycle driver.
   * Invoked autonomously by the scheduler to guarantee that action execution
   * never stalls in favor of idle ruminations or circular reasoning.
   */
  async stepActionStreamCycle() {
    if (this._isExecutingStream) return;
    if (typeof window !== "undefined" && window.isPaused) return;

    const gm = this.agent?.metaprocess?.goalManager;
    if (!gm) return;

    let currentGoal = gm.getCurrentGoal();

    // 1. Pending tasks take precedence. A null dequeue means all queued tasks
    // are dependency-blocked; do not bypass the plan by grounding a new action.
    if (gm.hasTasks()) {
      const task = gm.dequeueTask();
      if (!task) return;
      const isDelegatedTask = Boolean(task.delegatorId && task.reqId);
      const taskGoal = task.goalId
        ? gm.goals.find(goal => goal.id === task.goalId)
        : (isDelegatedTask ? null : currentGoal);
      if (task.goalId && !taskGoal) {
        if (task.sdr) {
          try { SDR.release(task.sdr); } catch (_) {}
        }
        bus.emit("SYS_LOG", {
          type: "WARN",
          msg: `[Action Stream] Discarded stale task "${task.desc}" because its owning goal "${task.goalId}" no longer exists.`
        });
        return;
      }
      if (task.tool) {
        await this.executeActionStream(task, taskGoal);
        return;
      }
    }

    // 2. If an active goal exists but has no queued tasks, ground and advance it
    if (currentGoal) {
      const actionProposal = this.groundGoalToAction(currentGoal.desc, currentGoal.sdr || this.agent?.ctxSDR);
      if (actionProposal && actionProposal.tool) {
        const executableTask = {
          tool: actionProposal.tool,
          args: actionProposal.args,
          desc: `Advance goal: ${currentGoal.desc}`
        };
        await this.executeActionStream(executableTask, currentGoal);
        return;
      }
    }

    // 3. If no active goal exists, autonomously formulate an empirical operational goal
    // rather than letting the agent fall into idle introspection or circular pondering
    const proactiveAction = this.proposeNextAction(null, this.agent?.ctxSDR);
    if (proactiveAction && proactiveAction.tool) {
      const goalDesc = proactiveAction.desc;
      const newGoalId = await gm.addGoal(goalDesc, 0.75, null, null, null, "proactive_operational_action");
      const newGoal = gm.goals.find(g => g.id === newGoalId) || { desc: goalDesc, id: newGoalId, attempts: 0 };
      await this.executeActionStream(proactiveAction, newGoal);
    }
  }

  /**
   * Proposes the next productive action when no tasks are queued in GoalManager.
   * Eliminates the anti-action filter and prioritizes real environment/file/knowledge interaction.
   * @param {object|null} currentGoal
   * @param {SDR|null} currentSDR
   * @returns {{ tool: string, args: string, desc: string }}
   */
  proposeNextAction(currentGoal = null, currentSDR = null) {
    if (currentGoal && currentGoal.desc) {
      const grounded = this.groundGoalToAction(currentGoal.desc, currentGoal.sdr || currentSDR);
      return {
        tool: grounded.tool,
        args: grounded.args,
        desc: `Advance goal: ${currentGoal.desc}`
      };
    }

    // Autonomous proactive actions (Exploration & Maintenance)
    const proactivePool = [
      { tool: "fs_list", args: "/memory", desc: "Catalog memory directory for active artifacts" },
      { tool: "fs_read", args: "/memory/scratchpad.txt", desc: "Review scratchpad for pending tasks and insights" },
      { tool: "env_explore", args: "", desc: "Survey environmental metrics and host parameters" },
      { tool: "fs_list", args: "/goals", desc: "Audit active and completed goal records in VFS" },
      { tool: "self_test_run", args: "fast", desc: "Verify cognitive stability and system integrity" }
    ];

    // Pick least recently used proactive action
    proactivePool.sort((a, b) => {
      const statA = this.actionStats.get(a.tool);
      const statB = this.actionStats.get(b.tool);
      const countA = (statA?.successes || 0) + (statA?.failures || 0);
      const countB = (statB?.successes || 0) + (statB?.failures || 0);
      return countA - countB;
    });

    const chosen = proactivePool[0];
    return {
      tool: chosen.tool,
      args: chosen.args,
      desc: chosen.desc
    };
  }

  /**
   * Intercepts autonomous deductions from CognitionManager.ponder() or LogicEngine.
   * Prevents throwing deductions into the void: transforms novel deductions into actionable goals!
   * @param {string} deductionStatement
   * @param {object|null} inferredNode
   */
  handleDeduction(deductionStatement, inferredNode = null) {
    this.consecutiveUngroundedDeductions++;

    // If rumination threshold exceeded, trip the watchdog!
    if (this.consecutiveUngroundedDeductions >= this.ruminationThreshold) {
      this.breakRuminationLoop();
      return;
    }

    // If the deduction is substantive, ground it into an empirical verification goal!
    if (deductionStatement && deductionStatement.length > 20 && !deductionStatement.includes("unknown")) {
      const rawConcept = (inferredNode?.lbl || "").trim();
      if (/^(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+(?:\.\d+)?|rise|rises|rising|rose|fall|falls|falling|fell|melt|melts|melting|melted|drop|drops|dropping|dropped|grow|grows|growing|grew|burn|burns|burning|burned|core|inferential|basic|general|various|multiple|slight|minor|major|high|low|large|small|strong|weak|fast|slow|broad|narrow|deep|shallow|raw|pure|exact|full|empty|partial|total|equal|unequal|happens|happen|happened|occurs|occur|occurred|exists|exist|becomes|become|seems|seem|appears|appear)$/i.test(rawConcept)) {
        return;
      }
      const concept = rawConcept || "deduced premise";
      const goalDesc = `Verify empirical validity and implications of deduction regarding ${concept}`;
      
      if (this.agent?.metaprocess?.goalManager) {
        const gm = this.agent.metaprocess.goalManager;
        const exists = gm.goals.some(g => g.desc.includes(concept));
        if (!exists && gm.goals.length < 15) {
          gm.addGoal(goalDesc, 0.65, null, null, null, "empirical_verification");
          bus.emit("SYS_LOG", {
            type: "GOAL",
            msg: `[Action Stream Grounding] Formulated empirical verification goal from deduction: "${goalDesc}"`
          });
        }
      }
    }
  }

  /**
   * Anti-Rumination Circuit Breaker: Breaks passive self-reasoning loops and forces outward action!
   */
  breakRuminationLoop() {
    this.consecutiveUngroundedDeductions = 0;
    bus.emit("SYS_LOG", {
      type: "WARN",
      msg: "[Anti-Rumination Watchdog] Detected consecutive ungrounded reasoning loops without action. Forcing outward operational execution!"
    });

    // Proactively dispatch a concrete environment action
    const nextAction = this.proposeNextAction(null, this.agent?.ctxSDR);
    if (this.agent?.metaprocess?.goalManager) {
      const gm = this.agent.metaprocess.goalManager;
      if (typeof gm.enqueueTaskPriority === "function") {
        gm.enqueueTaskPriority(
          `[Anti-Rumination Action] ${nextAction.desc}`,
          nextAction.tool,
          nextAction.args
        );
      } else {
        gm.enqueueTask(
          `[Anti-Rumination Action] ${nextAction.desc}`,
          nextAction.tool,
          nextAction.args
        );
      }
    }
  }
}
