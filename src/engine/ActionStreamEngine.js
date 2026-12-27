import { SDR } from "../core/structs.js";
import { BitIntel } from "../BitIntel.js";
import { ToolForge } from "../ToolForge.js";
import { Sys, RNG, Bitwise } from "../utils.js";
import { bus } from "../bus.js";
import { VFS } from "../vfs.js";
import { requireVfsMutationSucceeded } from "../tools/VfsMutationContract.js";
import { ThoughtLogger } from "../cognition/ThoughtLogger.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";
import {
  INGEST_PROVENANCE,
  canIngestWorldFactsFromTool,
  extractWorldFactsFromToolResult,
  extractCanonicalTopic,
  extractMaskHierarchyQuery,
} from "../cognition/ProvenanceGate.js";
import { validateToolArguments, formatMissingToolArguments } from "../cognition/ToolArgumentContract.js";
import { recordAutomatedAction } from "../agent/AutomatedActionCounter.js";

const MAX_ACTION_TASK_RETRIES = 1;

function normalizeTaskDescription(description) {
  return String(description || "")
    .replace(/^(?:retry:\s*)+/i, "")
    .replace(/^advance goal:\s*/i, "")
    .trim();
}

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
    // Admission failures are tracked per exact proactive proposal, separately
    // from execution statistics. A rejected proposal is not an executed action.
    this._proactiveProposalBackoff = new Map();
    this._maxProactiveProposalBackoffEntries = 32;
    this._proactiveProposalBackoffTtlMs = 30 * 60_000;
    this._isExecutingStream = false;
    this._lastSelfTestAt = -Infinity;
    this._lastRuminationBreakAt = -Infinity;
    this.selfTestProactiveCooldownMs = 120_000;
    this.ruminationBreakCooldownMs = 20_000;
  }

  _getProactiveProposalKey(action = {}) {
    return [
      String(action.tool || ""),
      String(action.args ?? ""),
      normalizeTaskDescription(action.desc).toLowerCase().replace(/\s+/g, " "),
    ].join("\u001f");
  }

  _pruneProactiveProposalBackoff(now = Date.now()) {
    if (!(this._proactiveProposalBackoff instanceof Map)) {
      this._proactiveProposalBackoff = new Map();
    }
    for (const [key, record] of this._proactiveProposalBackoff) {
      if (!record || !Number.isFinite(record.expiresAt) || record.expiresAt <= now) {
        this._proactiveProposalBackoff.delete(key);
      }
    }
  }

  _isProactiveProposalCooling(action, now = Date.now()) {
    this._pruneProactiveProposalBackoff(now);
    const record = this._proactiveProposalBackoff.get(
      this._getProactiveProposalKey(action)
    );
    return Boolean(record && record.retryAt > now);
  }

  _recordProactiveProposalOutcome(action, outcome = {}, now = Date.now()) {
    this._pruneProactiveProposalBackoff(now);
    const key = this._getProactiveProposalKey(action);
    const disposition = outcome.disposition || "unexpected_failure";

    // A created goal is now governed by normal active-goal handling. An adopted
    // goal is also left to that path; never execute the rejected proposal against it.
    if (disposition === "created" || disposition === "existing_goal_adopted") {
      this._proactiveProposalBackoff.delete(key);
      return { disposition, retryAfterMs: 0 };
    }

    const previous = this._proactiveProposalBackoff.get(key);
    const attemptCount = Math.min(8, (previous?.attemptCount || 0) + 1);
    const baseDelayByDisposition = {
      invalid_description: 60_000,
      semantic_rejection: 60_000,
      completed_proactive_cooldown: 60_000,
      capacity_eviction: 15_000,
      unexpected_failure: 10_000,
    };
    const baseDelay = baseDelayByDisposition[disposition] || 30_000;
    const exactCooldown = disposition === "completed_proactive_cooldown" &&
      Number.isFinite(outcome.remainingMs);
    const retryAfterMs = exactCooldown
      ? Math.max(1_000, outcome.remainingMs)
      : Math.min(300_000, baseDelay * (2 ** (attemptCount - 1)));
    const retryAt = now + retryAfterMs;

    this._proactiveProposalBackoff.delete(key);
    this._proactiveProposalBackoff.set(key, {
      disposition,
      reasonCode: outcome.reasonCode || "unspecified",
      attemptCount,
      retryAt,
      expiresAt: Math.max(
        now + this._proactiveProposalBackoffTtlMs,
        retryAt + this._proactiveProposalBackoffTtlMs / 2
      ),
    });

    while (this._proactiveProposalBackoff.size > this._maxProactiveProposalBackoffEntries) {
      const oldestKey = this._proactiveProposalBackoff.keys().next().value;
      if (oldestKey === undefined) break;
      this._proactiveProposalBackoff.delete(oldestKey);
    }

    return { disposition, attemptCount, retryAfterMs, retryAt };
  }

  /**
   * Grounds a goal or subtask description into a concrete tool and executable arguments.
   * Uses compiler-grade pattern matching, syntactic step extraction, and semantic LSH matching.
   * @param {string} goalDesc
   * @param {SDR|null} contextSDR
   * @returns {{ tool: string, args: string, confidence: number, rationale: string }}
   */
  groundGoalToAction(goalDesc, contextSDR = null) {
    if (!goalDesc || typeof goalDesc !== "string") {
      return { tool: "env_explore", args: "", confidence: 0.1, rationale: "Default fallback" };
    }

    const text = goalDesc.trim();
    const lower = text.toLowerCase();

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

    // Explicit workspace note/document creation. Keep episodic-memory requests
    // on memory_record; filesystem persistence is selected only when the prompt
    // names a file, document, VFS, workspace, or file store.
    const writesWorkspaceArtifact =
      /\b(?:persist|store|save|write|create|record)\b/i.test(lower) &&
      /\b(?:note|document|text file|artifact|findings)\b/i.test(lower) &&
      /\b(?:virtual filesystem|vfs|workspace|file store|file system|text file|file|document)\b/i.test(lower) &&
      !/\b(?:episodic memory|memory log|long[- ]term memory|journal)\b/i.test(lower);
    if (writesWorkspaceArtifact && ToolForge.registry.has("fs_write")) {
      return {
        tool: "fs_write",
        args: this._generateDefaultArgsForTool("fs_write", lower),
        confidence: 0.94,
        rationale: "Grounded workspace document persistence intent"
      };
    }

    // UI inspection is an interface/DOM operation, not a remote web fetch.
    const requestsInterfaceInspection =
      /\b(?:inspect|summarize|review|audit|list|show|report|examine)\b/i.test(lower) &&
      /\b(?:dom|ui|user interface|status indicators|interface elements|interface controls|visible controls)\b/i.test(lower);
    if (requestsInterfaceInspection && ToolForge.registry.has("UI_inspect")) {
      return {
        tool: "UI_inspect",
        args: "",
        confidence: 0.94,
        rationale: "Grounded application UI/DOM inspection intent"
      };
    }

    // File reading / inspection
    const readMatch = lower.match(/(?:read|examine|inspect|view|check content of|open file|review)(?:\s+(?:the\s+)?file)?\s+([/\w.-]+)/);
    if (readMatch && ToolForge.registry.has("fs_read")) {
      const targetPath = this._sanitizePath(readMatch[1]);
      return {
        tool: "fs_read",
        args: targetPath,
        confidence: 0.95,
        rationale: `Grounded file read directive for ${targetPath}`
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
        rationale: `Grounded directory list directive for ${targetDir}`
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

    // Mathematical evaluation / calculation
    const mathMatch = lower.match(/(?:calculate|compute|solve math|evaluate arithmetic|solve)\s+(.+)/);
    if (mathMatch && ToolForge.registry.has("math_eval")) {
      const expr = mathMatch[1].replace(/^(?:the expression|the formula|math:)\s*/i, "").trim();
      return {
        tool: "math_eval",
        args: expr,
        confidence: 0.92,
        rationale: `Grounded math evaluation directive for ${expr}`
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
    const urlMatch = text.match(/https?:\/\/[^\s]+/);
    if (urlMatch && ToolForge.registry.has("web_fetch")) {
      return {
        tool: "web_fetch",
        args: urlMatch[0],
        confidence: 0.95,
        rationale: `Grounded direct web fetch directive for ${urlMatch[0]}`
      };
    }

    const searchMatch = lower.match(/(?:search|find out about|research|look up|inquire on)\s+(.+)/);
    if (searchMatch && ToolForge.registry.has("web_search")) {
      const cleanedQuery = extractCanonicalTopic(searchMatch[1]) || searchMatch[1].trim();
      return {
        tool: "web_search",
        args: cleanedQuery,
        confidence: 0.88,
        rationale: `Grounded web search inquiry for ${cleanedQuery}`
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

    // Conceptual gap exploration (word boundary prevents matching 'conceptual' as 'concept' + 'ual ...')
    const gapMatch = lower.match(/(?:explore conceptual gap|analyze conceptual analogy|analyze concept)\b\s*:?\s*(.+)/);
    if (gapMatch && ToolForge.registry.has("bit_infer")) {
      const cleanConcept = extractCanonicalTopic(gapMatch[1]) || gapMatch[1].trim();
      return {
        tool: "bit_infer",
        args: cleanConcept,
        confidence: 0.85,
        rationale: `Grounded conceptual gap exploration for ${cleanConcept}`
      };
    }

    // 3. Semantic Vector Space Grounding via ToolForge LSH Index.
    // The LSH index supplies a shortlist; it does not rank the final operation.
    // Re-score shortlisted tools against the actual goal and use context only as
    // a secondary signal. This prevents a fixed fs_ prefix preference from
    // overriding a better semantic match (for example web_search vs fs_read).
    const hasContextSDR = Boolean(contextSDR && contextSDR.b);
    const goalSDR = SDR.simHash(goalDesc);
    const querySDR = hasContextSDR ? contextSDR : goalSDR;
    let chosenTool = "env_explore";
    let chosenArgs = "";
    let bestScore = 0.18;
    let bestSemanticSimilarity = 0;

    try {
      const candidateTools = ToolForge.findRelevantTools(querySDR, 5);
      if (candidateTools && candidateTools.length > 0) {
        for (const tName of candidateTools) {
          const toolObj = ToolForge.registry.get(tName);
          if (!toolObj) continue;

          // Semantic relevance is insufficient: every required input must be
          // grounded from this goal before a tool can enter the ranking.
          const candidateArgs = this._generateDefaultArgsForTool(tName, lower);
          if (!validateToolArguments(toolObj, candidateArgs).valid) continue;

          const toolSDR = SDR.simHash(toolObj.desc || tName);
          let semanticSimilarity = 0;
          try {
            const goalSimilarity = Bitwise.cosine(goalSDR.b, toolSDR.b);
            const contextSimilarity = hasContextSDR
              ? Bitwise.cosine(contextSDR.b, toolSDR.b)
              : goalSimilarity;
            semanticSimilarity = hasContextSDR
              ? (goalSimilarity * 0.8) + (contextSimilarity * 0.2)
              : goalSimilarity;
          } finally {
            SDR.release(toolSDR);
          }

          // Efficacy is a small tie-breaker, never a substitute for relevance.
          const efficacy = Number.isFinite(toolObj.efficacy)
            ? Math.max(0, Math.min(1, toolObj.efficacy))
            : 0.5;
          const opScore = semanticSimilarity + ((efficacy - 0.5) * 0.04);

          if (semanticSimilarity >= 0.18 && opScore > bestScore) {
            bestScore = opScore;
            bestSemanticSimilarity = semanticSimilarity;
            chosenTool = tName;
            chosenArgs = candidateArgs;
          }
        }
      }
    } finally {
      SDR.release(goalSDR);
    }

    // chosenArgs was validated with the selected tool; env_explore remains a safe
    // zero-argument fallback when no shortlisted tool is executable.

    return {
      tool: chosenTool,
      args: chosenArgs,
      confidence: Math.min(0.95, Math.max(0.1, bestScore)),
      rationale: `Grounded via semantic reranking to [${chosenTool}] (match ${bestSemanticSimilarity.toFixed(2)})`
    };
  }

  /**
   * Generates safe, valid default arguments for a tool to prevent invalid path guessing.
   */
  _generateDefaultArgsForTool(tool, textLower) {
    if (tool === "bitwise_mask_hierarchy_apply") {
      // Require explicit mask-operation intent and an explicit target operand.
      // Never use generic canonical-topic extraction to fabricate a plausible arg.
      return extractMaskHierarchyQuery(textLower);
    }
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
      const canonical = extractCanonicalTopic(textLower);
      if (canonical) return canonical;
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

    const suspendGoalForArgumentBlock = (reason, details = []) => {
      const goalManager = this.agent?.metaprocess?.goalManager;
      const taskDescription = normalizeTaskDescription(task.desc).toLowerCase();
      if (!taskDescription) return false;

      // Queued tasks commonly carry the bare goal description (or a legacy
      // Retry:/Advance goal: wrapper), not the synthesized "Advance goal:"
      // string. Match the underlying stored goal, never suspend an unrelated
      // current goal merely because another queued task failed.
      const matchedGoal = goalManager?.goals?.find(
        (goal) => normalizeTaskDescription(goal?.desc).toLowerCase() === taskDescription
      ) || (
        currentGoal &&
        normalizeTaskDescription(currentGoal.desc).toLowerCase() === taskDescription
          ? currentGoal
          : null
      );
      if (!matchedGoal) return false;

      matchedGoal.suspended = true;
      matchedGoal.suspensionReason = reason;
      matchedGoal.suspensionDetails = details;
      goalManager?.requestSave?.();
      return true;
    };

    // Some planners choose this one-argument transform without carrying its
    // payload. Recover only from the actual task/goal text; never invent a
    // placeholder. If no topic can be extracted, the required-argument guard
    // below withholds the task rather than executing an empty call.
    if (task.tool === "bitwise_mask_hierarchy_apply" && !String(task.args ?? "").trim()) {
      const argumentContext = typeof task.desc === "string" && task.desc.trim()
        ? task.desc
        : (typeof currentGoal?.desc === "string" ? currentGoal.desc : "");
      task.args = this._generateDefaultArgsForTool(task.tool, argumentContext.toLowerCase());
    }

    // Last-mile guard also covers HTN/GoalManager queue entries that bypass
    // semantic goal grounding. Withhold invalid tasks before tool dispatch.
    const toolDefinition = ToolForge.registry.get(task.tool);
    const argumentValidation = validateToolArguments(toolDefinition, task.args);
    if (!argumentValidation.valid) {
      const withheldResult = formatMissingToolArguments(task.tool, argumentValidation);
      suspendGoalForArgumentBlock("missing_required_tool_arguments", argumentValidation.missing);
      bus.emit("SYS_LOG", {
        type: "WARN",
        msg: `[Action Stream] Withheld ${task.tool}: ${withheldResult.replace(/^Fault: /, "")}`
      });
      this.actionHistory.push({
        tool: task.tool,
        args: task.args,
        desc: task.desc,
        success: false,
        withheld: true,
        durationMs: 0,
        timestamp: Date.now()
      });
      if (this.actionHistory.length > this.maxActionHistory) this.actionHistory.shift();
      return { success: false, result: withheldResult, progressDelta: 0, nextStep: null, withheld: true };
    }
    this._isExecutingStream = true;
    const startTime = performance.now();
    const preStateSDR = (this.agent.ctxSDR || this.agent.workingMemory?.contextSDR)?.clone();
    this.consecutiveUngroundedDeductions = 0; // Reset rumination counter since real action is taken!

    bus.emit("SYS_LOG", {
      type: "ACT",
      msg: `[Action Stream] Executing: ${task.tool}(${task.args || ""}) for goal: "${task.desc || currentGoal?.desc || "autonomous"}"`
    });

    let res = null;
    let success = false;
    let progressDelta = 0;
    let nextStep = null;

    try {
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
        res = await Promise.race([ToolForge.use(task.tool, task.args || ""), timeoutPromise]);
      } finally {
        if (toolTimer) clearTimeout(toolTimer);
      }
      const resStr = (res && typeof res === "object" && res.result !== undefined)
        ? String(res.result)
        : String(res || "");

      const isUsageError = /^(?:Fault:\s*)?(?:Usage:|Args required:|Syntax error\.\s*Usage:)/i.test(resStr.trim());
      const isError = isUsageError ||
        resStr.includes("Error:") ||
        resStr.includes("Failed to") ||
        resStr.includes("Fault:") ||
        resStr.includes("File not found") ||
        resStr.includes("unknown");

      success = !isError;

      // Update Tool Stats & Tool Affordance Registry
      const stat = this.actionStats.get(task.tool) || { successes: 0, failures: 0, lastResult: "" };
      if (success) stat.successes++;
      else stat.failures++;
      stat.lastResult = resStr.slice(0, 100);
      this.actionStats.set(task.tool, stat);
      this.totalActionsExecuted++;
      recordAutomatedAction(this.agent, "action_stream");

      if (this.agent?.toolAffordances && typeof this.agent.toolAffordances.recordExecution === "function") {
        this.agent.toolAffordances.recordExecution(task.tool, success, performance.now() - startTime);
      }

      // Log real observation to UI
      bus.emit("SYS_LOG", {
        type: success ? "OBS" : "WARN",
        msg: `[Action Result ${task.tool}]: ${resStr.slice(0, 160)}${resStr.length > 160 ? "..." : ""}`
      });

      // 1. Only external-source tools may contribute semantic world-fact input.
      // Internal reasoning, generated text, tool errors, UI inspection and local
      // operational state are action outcomes, not external-world evidence.
      // They remain available to action history, episodic memory and the forward model.
      if (resStr && resStr.length > 5 && !resStr.startsWith("Fault:")) {
        if (success && canIngestWorldFactsFromTool(task.tool, task)) {
          const worldFacts = extractWorldFactsFromToolResult(task.tool, resStr);
          if (worldFacts) {
            this.agent.ingest(worldFacts, 0.8, 0, { provenance: INGEST_PROVENANCE.WORLD_FACT });
          }
        }
        this._ingestEmpiricalActionOutcome(task, resStr, success, currentGoal, preStateSDR);
      }

      // 2. React to failure by Learning Prerequisites ("Learn what needs to be learned for the action")
      if (!success) {
        // Legacy handlers without metadata can still return a usage string.
        // Treat that as a blocked goal too; otherwise it would be selected again
        // on every scheduler cycle even though no retry task was enqueued.
        if (isUsageError) {
          suspendGoalForArgumentBlock("tool_handler_rejected_arguments", [resStr.slice(0, 160)]);
        }
        bus.emit("SYS_LOG", {
          type: "META",
          msg: isUsageError
            ? `[Action Stream] Action [${task.tool}] rejected its argument shape; no retry will be queued.`
            : `[Action Stream] Action [${task.tool}] encountered obstacle: ${resStr.slice(0, 100)}. Formulating epistemic prerequisite task.`
        });

        const goalManager = this.agent?.metaprocess?.goalManager;
        const retryCount = Number.isSafeInteger(task.retryCount) && task.retryCount > 0
          ? task.retryCount
          : 0;
        const structuralFault = /cannot read properties of (?:null|undefined)|pre-conditions failed|post-conditions failed/i.test(resStr);
        const mayRetry = !isUsageError && !structuralFault && retryCount < MAX_ACTION_TASK_RETRIES;

        if (mayRetry && goalManager) {
          const prerequisite = this._formulatePrerequisiteTask(task, resStr);
          const retryDescription = normalizeTaskDescription(task.desc);

          // Enqueue only a specific, error-matched prerequisite. Unknown failures
          // do not justify an unrelated environment scan.
          if (
            prerequisite &&
            !(prerequisite.tool === task.tool &&
              String(prerequisite.args || "") === String(task.args || ""))
          ) {
            nextStep = prerequisite;
            this.totalPrerequisitesLearned++;
            goalManager.enqueueTask(
              prerequisite.desc,
              prerequisite.tool,
              prerequisite.args,
              task.priority ?? 1.0,
              0
            );
          }

          // Retry metadata is numeric and independent of the human-readable goal
          // description. Never wrap the description in another "Retry:" prefix.
          goalManager.enqueueTask(
            retryDescription,
            task.tool,
            task.args,
            task.priority ?? 1.0,
            retryCount + 1
          );
        } else {
          const reason = isUsageError
            ? "tool_handler_rejected_arguments"
            : (structuralFault
              ? "non_retryable_structural_tool_failure"
              : "action_retry_limit_exhausted");
          suspendGoalForArgumentBlock(reason, [resStr.slice(0, 240)]);
          if (!isUsageError) {
            bus.emit("SYS_LOG", {
              type: "WARN",
              msg: `[Action Stream] Stopped retrying ${task.tool} after ${retryCount} retry attempt(s): ${resStr.slice(0, 180)}`,
            });
          }
        }
      } else {
        // 3. Success Path: Calculate concrete progress and persist findings
        progressDelta = 0.35;
        if (currentGoal) {
          currentGoal.attempts = 0;
          currentGoal.lastProgressTime = Date.now();
          currentGoal.lastProgressVal = Math.min(1.0, (currentGoal.lastProgressVal || 0) + progressDelta);

          // Check if goal is complete (progress >= 0.85 or all queued tasks completed)
          const hasRemainingTasks = Boolean(this.agent?.metaprocess?.goalManager?.hasTasks?.());
          if (currentGoal.lastProgressVal >= 0.85 || !hasRemainingTasks) {
            this.totalGoalsSatisfied++;
            await this._produceGoalOutcomeArtifact(currentGoal, task, resStr);
            if (this.agent?.metaprocess?.goalManager) {
              await this.agent.metaprocess.goalManager.completeGoal(currentGoal.sdr, true);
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
      const searchTopic = extractCanonicalTopic(failedTask.desc) || "cognitive architecture";
      return {
        tool: "web_search",
        args: searchTopic,
        desc: `Search web knowledge for fallback information on "${searchTopic}"`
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

    // Unknown failures have no justified prerequisite. The caller may perform
    // one bounded retry, but must not launch an unrelated environment scan.
    return null;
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
      requireVfsMutationSucceeded(
        await VFS.append("/memory/scratchpad.txt", outcomeSummary),
        "append",
        "/memory/scratchpad.txt",
      );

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
      requireVfsMutationSucceeded(
        await VFS.write("/memory/artifacts.json", JSON.stringify(artifacts, null, 2)),
        "write",
        "/memory/artifacts.json",
      );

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

    // Filesystem paths and source URLs are locators, not semantic propositions.
    // VFS owns filesystem inventory; the evidence ledger owns source provenance.
    // Keep operational/episodic learning below, but do not inflate the semantic
    // graph with raw paths or bare URLs that carry no claim content.

    // Update Episodic Memory and World Forward Model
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
    if (this._isExecutingStream) return { executed: false, deferred: true, reason: "already_executing" };
    if (typeof window !== "undefined" && window.isPaused) return { executed: false, deferred: true, reason: "paused" };

    const gm = this.agent?.metaprocess?.goalManager;
    if (!gm) return { executed: false, deferred: true, reason: "no_goal_manager" };

    let currentGoal = gm.getCurrentGoal();

    // 1. If task queue has pending executable tasks, advance the queue immediately
    if (gm.hasTasks()) {
      const task = gm.dequeueTask();
      if (task && task.tool) {
        const actionResult = await this.executeActionStream(task, currentGoal);
        return {
          executed: actionResult?.success === true,
          deferred: actionResult?.success !== true,
          reason: actionResult?.success === true ? undefined : "action_failed",
          tool: task.tool,
          progressDelta: Number.isFinite(actionResult?.progressDelta)
            ? Math.max(0, Math.min(1, actionResult.progressDelta))
            : 0
        };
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
        const actionResult = await this.executeActionStream(executableTask, currentGoal);
        return {
          executed: actionResult?.success === true,
          deferred: actionResult?.success !== true,
          reason: actionResult?.success === true ? undefined : "action_failed",
          tool: executableTask.tool,
          progressDelta: Number.isFinite(actionResult?.progressDelta)
            ? Math.max(0, Math.min(1, actionResult.progressDelta))
            : 0
        };
      }
    }

    // 3. If no active goal exists, autonomously formulate an empirical operational goal
    // rather than letting the agent fall into idle introspection or circular pondering
    const proactiveAction = this.proposeNextAction(null, this.agent?.ctxSDR);
    if (proactiveAction && proactiveAction.tool) {
      const goalDesc = proactiveAction.desc;
      const admissionOutcome = {};
      let newGoalId = null;

      try {
        newGoalId = await gm.addGoal(
          goalDesc,
          0.75,
          null,
          null,
          null,
          "proactive_operational_action",
          "OPEN_MINDED",
          null,
          null,
          admissionOutcome
        );
      } catch (error) {
        const outcome = {
          disposition: "unexpected_failure",
          reasonCode: "goal_manager_exception",
          message: String(error?.message || error).slice(0, 180),
        };
        const backoff = this._recordProactiveProposalOutcome(proactiveAction, outcome);
        bus.emit("SYS_LOG", {
          type: "WARN",
          msg: `[Action Stream] Proactive goal admission failed unexpectedly; proposal deferred for ${Math.ceil(backoff.retryAfterMs / 1000)}s.`,
        });
        return {
          executed: false,
          deferred: true,
          reason: "proactive_goal_admission_failed",
          admissionOutcome: outcome,
          retryAfterMs: backoff.retryAfterMs,
        };
      }

      // Legacy GoalManager doubles may not write an outcome. Preserve the old
      // id/null contract while treating a truthy, stored id as a new admission.
      const outcome = admissionOutcome.disposition
        ? admissionOutcome
        : newGoalId
          ? { disposition: "created", goalId: newGoalId, legacyOutcome: true }
          : { disposition: "unexpected_failure", reasonCode: "missing_admission_outcome" };

      if (outcome.disposition === "existing_goal_adopted" && newGoalId) {
        const adoptedGoal = gm.goals.find(g => g.id === newGoalId);
        if (adoptedGoal) {
          this._recordProactiveProposalOutcome(proactiveAction, outcome);
          return {
            executed: false,
            deferred: true,
            reason: "existing_goal_adopted",
            goalId: newGoalId,
          };
        }
      }

      if (!newGoalId || outcome.disposition !== "created") {
        const backoff = this._recordProactiveProposalOutcome(proactiveAction, outcome);
        bus.emit("SYS_LOG", {
          type: "META",
          msg: `[Action Stream] Proactive proposal rejected (${outcome.disposition}; ${outcome.reasonCode || "no reason code"}); retry in ${Math.ceil(backoff.retryAfterMs / 1000)}s.`,
        });
        return {
          executed: false,
          deferred: true,
          reason: "proactive_goal_admission_rejected",
          admissionOutcome: outcome,
          retryAfterMs: backoff.retryAfterMs,
        };
      }

      // Admission is necessary but not sufficient: the returned id must resolve
      // to the newly stored goal before the proposed tool may execute.
      const newGoal = gm.goals.find(g => g.id === newGoalId);
      if (!newGoal) {
        const missingGoalOutcome = {
          disposition: "unexpected_failure",
          reasonCode: "created_goal_not_stored",
        };
        const backoff = this._recordProactiveProposalOutcome(proactiveAction, missingGoalOutcome);
        return {
          executed: false,
          deferred: true,
          reason: "goal_not_stored",
          admissionOutcome: missingGoalOutcome,
          retryAfterMs: backoff.retryAfterMs,
        };
      }

      this._recordProactiveProposalOutcome(proactiveAction, outcome);
      const actionResult = await this.executeActionStream(proactiveAction, newGoal);
      return {
        executed: actionResult?.success === true,
        deferred: actionResult?.success !== true,
        reason: actionResult?.success === true ? undefined : "action_failed",
        tool: proactiveAction.tool,
        goalId: newGoalId,
        progressDelta: Number.isFinite(actionResult?.progressDelta)
          ? Math.max(0, Math.min(1, actionResult.progressDelta))
          : 0
      };
    }
    return {
      executed: false,
      deferred: true,
      reason: this._proactiveProposalBackoff?.size
        ? "proactive_proposals_cooling_down"
        : "no_proactive_action"
    };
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

    const now = Date.now();
    const selfTestCooling = (now - (this._lastSelfTestAt || -Infinity)) < this.selfTestProactiveCooldownMs;

    // Autonomous proactive actions (Exploration & Maintenance)
    const proactivePool = [
      { tool: "fs_list", args: "/memory", desc: "Catalog memory directory for active artifacts" },
      { tool: "fs_read", args: "/memory/scratchpad.txt", desc: "Review scratchpad for pending tasks and insights" },
      { tool: "env_explore", args: "", desc: "Survey environmental metrics and host parameters" },
      { tool: "fs_list", args: "/goals", desc: "Audit active and completed goal records in VFS" },
      { tool: "self_test_run", args: "fast", desc: "Verify cognitive stability and system integrity" }
    ];

    const filteredPool = selfTestCooling
      ? proactivePool.filter((item) => item.tool !== "self_test_run")
      : proactivePool;
    const candidatePool = filteredPool.length > 0 ? filteredPool : proactivePool;
    const eligiblePool = candidatePool.filter(
      (proposal) => !this._isProactiveProposalCooling(proposal, now)
    );
    if (eligiblePool.length === 0) return null;

    // Pick least recently executed among proposals not currently rejected/backing off.
    eligiblePool.sort((a, b) => {
      const statA = this.actionStats.get(a.tool);
      const statB = this.actionStats.get(b.tool);
      const countA = (statA?.successes || 0) + (statA?.failures || 0);
      const countB = (statB?.successes || 0) + (statB?.failures || 0);
      return countA - countB;
    });

    const chosen = eligiblePool[0];
    if (chosen.tool === "self_test_run") {
      this._lastSelfTestAt = now;
    }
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
    const gm = this.agent?.metaprocess?.goalManager;
    const hasPendingTasks = gm && (typeof gm.hasTasks === "function" ? gm.hasTasks() : ((gm.taskQueue?.length || 0) > 0));
    const now = Date.now();
    const onCooldown = (now - (this._lastRuminationBreakAt || -Infinity)) < this.ruminationBreakCooldownMs;

    if (hasPendingTasks || onCooldown) {
      return;
    }

    this._lastRuminationBreakAt = now;
    bus.emit("SYS_LOG", {
      type: "WARN",
      msg: "[Anti-Rumination Watchdog] Detected consecutive ungrounded reasoning loops without action. Forcing outward operational execution!"
    });

    // Proactively dispatch a concrete environment action
    const nextAction = this.proposeNextAction(null, this.agent?.ctxSDR);
    if (gm) {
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
