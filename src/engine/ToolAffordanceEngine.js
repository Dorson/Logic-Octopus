import { bus } from "../bus.js";
import { SDR } from "../core/structs.js";
import { Sys } from "../utils.js";
import { ToolForge } from "../ToolForge.js";
import { IntentInterpreter } from "./IntentInterpreter.js";

/**
 * ToolAffordanceEngine
 * 
 * Models causal preconditions, postconditions, and empirical affordance chains
 * for all registered tools. Enables the digital entity to dynamically compose
 * multi-step operational plans and learn tool capabilities from real execution outcomes.
 */
export class ToolAffordanceEngine {
  /**
   * @param {object} agent AgentCore instance
   */
  constructor(agent) {
    this.agent = agent;
    this.affordanceRegistry = new Map();
    this.totalPlansFormulated = 0;
    this.totalExecutionsTracked = 0;

    this._initializeBaseAffordances();
  }

  /**
   * Initializes declarative causal models for built-in tools.
   */
  _initializeBaseAffordances() {
    this.registerAffordance("fs_read", {
      category: "VFS",
      preconditions: ["file_exists", "valid_path"],
      postconditions: ["file_content_loaded", "empirical_data_available"],
      cost: 0.1,
      defaultArgs: "/memory/scratchpad.txt"
    });

    this.registerAffordance("fs_write", {
      category: "VFS",
      preconditions: ["valid_path", "content_provided"],
      postconditions: ["file_persisted", "file_exists", "vfs_updated"],
      cost: 0.2,
      defaultArgs: "/memory/scratchpad.txt | # Initialized Memory"
    });

    this.registerAffordance("fs_append", {
      category: "VFS",
      preconditions: ["file_exists", "content_provided"],
      postconditions: ["file_extended", "vfs_updated"],
      cost: 0.15,
      defaultArgs: "/memory/scratchpad.txt | Updated finding"
    });

    this.registerAffordance("fs_list", {
      category: "VFS",
      preconditions: ["valid_directory_prefix"],
      postconditions: ["directory_cataloged", "available_paths_discovered"],
      cost: 0.08,
      defaultArgs: "/"
    });

    this.registerAffordance("math_eval", {
      category: "MATH",
      preconditions: ["valid_math_expression"],
      postconditions: ["mathematical_proof_derived", "numerical_result_computed"],
      cost: 0.05,
      defaultArgs: "2 + 2"
    });

    this.registerAffordance("web_search", {
      category: "WEB",
      preconditions: ["search_query_defined"],
      postconditions: ["encyclopedic_entities_discovered", "urls_available"],
      cost: 0.25,
      defaultArgs: "hyperdimensional computing"
    });

    this.registerAffordance("web_fetch", {
      category: "WEB",
      preconditions: ["valid_http_url"],
      postconditions: ["web_content_extracted", "external_knowledge_ingested"],
      cost: 0.4,
      defaultArgs: "https://en.wikipedia.org"
    });

    this.registerAffordance("text_summarize", {
      category: "TEXT",
      preconditions: ["source_text_available"],
      postconditions: ["extractive_summary_generated"],
      cost: 0.12,
      defaultArgs: ""
    });

    this.registerAffordance("env_explore", {
      category: "WEB",
      preconditions: [],
      postconditions: ["system_metrics_measured", "environment_surveyed"],
      cost: 0.05,
      defaultArgs: ""
    });

    this.registerAffordance("self_test_run", {
      category: "TEST",
      preconditions: [],
      postconditions: ["system_diagnostics_verified", "subsystem_integrity_confirmed"],
      cost: 0.3,
      defaultArgs: "fast"
    });
  }

  /**
   * Registers or updates a tool affordance model.
   * @param {string} toolName
   * @param {object} model
   */
  registerAffordance(toolName, model = {}) {
    const existing = this.affordanceRegistry.get(toolName) || {
      name: toolName,
      category: model.category || "GENERAL",
      preconditions: [],
      postconditions: [],
      cost: 0.1,
      successes: 0,
      failures: 0,
      successRate: 1.0,
      totalExecutions: 0,
      defaultArgs: ""
    };

    const updated = {
      ...existing,
      ...model,
      preconditions: Array.from(new Set([...(existing.preconditions || []), ...(model.preconditions || [])])),
      postconditions: Array.from(new Set([...(existing.postconditions || []), ...(model.postconditions || [])])),
    };

    this.affordanceRegistry.set(toolName, updated);
  }

  /**
   * Updates empirical success statistics after tool execution.
   * @param {string} toolName
   * @param {boolean} success
   * @param {number} [durationMs]
   */
  recordExecution(toolName, success, durationMs = 0) {
    this.totalExecutionsTracked++;
    const model = this.affordanceRegistry.get(toolName);
    if (!model) return;

    model.totalExecutions++;
    if (success) model.successes++;
    else model.failures++;

    model.successRate = model.successes / Math.max(1, model.totalExecutions);
  }

  /**
   * Finds tools whose postconditions match a desired effect.
   * @param {string} desiredEffect
   * @returns {Array<object>} Matching affordance models
   */
  findAffordingTools(desiredEffect) {
    if (!desiredEffect) return [];
    const normalized = desiredEffect.toLowerCase().trim();
    const matches = [];

    for (const model of this.affordanceRegistry.values()) {
      if (!ToolForge.registry.has(model.name)) continue;

      const hasDirectPost = model.postconditions.some(p => p.toLowerCase().includes(normalized) || normalized.includes(p.toLowerCase()));
      if (hasDirectPost) {
        matches.push(model);
      }
    }

    return matches.sort((a, b) => b.successRate - a.successRate);
  }

  /**
   * Formulates an ordered causal chain of executable steps to achieve a goal.
   * @param {string} goalDesc
   * @param {SDR|null} [contextSDR]
   * @returns {Array<{ tool: string, args: string, desc: string, priority: number }>}
   */
  planToolSequence(goalDesc, contextSDR = null) {
    this.totalPlansFormulated++;
    if (!goalDesc || typeof goalDesc !== "string") return [];

    const sharedIntent = this.interpretIntent(goalDesc);
    if (sharedIntent?.kind === "no_action") return [];
    if (sharedIntent?.steps?.length) {
      return sharedIntent.steps.map(step => ({ ...step }));
    }

    const text = goalDesc.trim();
    const lower = text.toLowerCase();
    const sequence = [];
    const urlMatch = text.match(/https?:\/\/[^\s)]+/i);

    // VFS file reads require an actual local path. A URL must flow to web_fetch.
    const localPathMatch = !urlMatch ? text.match(/(?:^|\s)(\/[^\s,;|]+)/) : null;
    const wantsLocalFileRead = Boolean(
      localPathMatch && /\b(?:read|inspect|examine|view|open)\b/i.test(text)
    );

    // Local notes and VFS files are searched locally, not sent to web_search.
    const localSearchMatch = text.match(/\b(?:search|find)\s+(?:(?:through|across)\s+)?(?:(?:my|the)\s+)?(?:(?:local|saved|existing|stored)\s+)?(?:notes|files|documents|memory|knowledge(?:\s+base)?|records)\s+(?:for|about|containing)\s+(.+)/i);
    if (localSearchMatch && ToolForge.registry.has("fs_search")) {
      const query = localSearchMatch[1].replace(/[.!?]+$/, "").trim();
      sequence.push({
        tool: "fs_search",
        args: query,
        desc: "Search local VFS notes and files for \"" + query + "\"",
        priority: 2.0
      });
      return sequence;
    }

    // Arithmetic followed by persistence is a two-step data dependency:
    // calculate first, then write the actual result to the requested file.
    const mathPersistenceMatch = text.match(/\b(?:calculate|compute|evaluate|solve)\s+(.+?)\s+(?:and\s+(?:then\s+)?)?(write|save|append|store)\s+(?:the\s+)?(?:result|answer|calculation)\s+(?:to|in)\s+(\/[^\s,;]+)/i);
    if (mathPersistenceMatch && ToolForge.registry.has("math_eval")) {
      const expression = mathPersistenceMatch[1].replace(/[.!?]+$/, "").trim();
      const targetPath = mathPersistenceMatch[3].replace(/[).,!?]+$/, "");
      const persistTool = mathPersistenceMatch[2].toLowerCase() === "append" ? "fs_append" : "fs_write";
      sequence.push({
        tool: "math_eval",
        args: expression,
        desc: "Calculate " + expression,
        priority: 2.0
      });
      if (ToolForge.registry.has(persistTool)) {
        sequence.push({
          tool: persistTool,
          args: "",
          argsTemplate: targetPath + " | {{PREVIOUS_RESULT}}",
          desc: (persistTool === "fs_append" ? "Append" : "Write") + " the calculation result to \"" + targetPath + "\"",
          priority: 1.6
        });
      }
      return sequence;
    }

    // 1. Plan: Inspect and populate a local file
    if (wantsLocalFileRead) {
      const targetPath = localPathMatch[1].replace(/[).,!?]+$/, "");
      const dirPath = targetPath.includes("/") ? targetPath.substring(0, targetPath.lastIndexOf("/")) || "/" : "/";
      // Step 1: Catalog directory to verify file existence
      sequence.push({
        tool: "fs_list",
        args: dirPath,
        desc: `Discover available files in directory "${dirPath}"`,
        priority: 2.5
      });

      // Step 2: Read target file
      sequence.push({
        tool: "fs_read",
        args: targetPath,
        desc: `Read contents of file "${targetPath}"`,
        priority: 2.0
      });

      return sequence;
    }

    // 2. Plan research/fetch -> optional summary -> optional persistence.
    // Later steps consume the actual prior tool result through argsTemplate;
    // they never receive a fabricated placeholder or repeat the original query.
    const wantsFetch = Boolean(urlMatch && /\b(fetch|retrieve|open|read|load|inspect)\b/i.test(lower));
    const wantsSearch = /\b(search|research|investigate|explore)\b/i.test(lower);
    if (wantsSearch || wantsFetch) {
      let cleanQuery = text
        .replace(/^(?:search|research|investigate|explore)\s+(?:for|about|on)?\s*/i, "")
        .trim();
      const actionTail = cleanQuery.search(/[,;]\s*(?:summari[sz]e|summary|save|write|append|store)\b|\b(?:and\s+(?:then\s+)?)?(?:summari[sz]e|summary|save|write|append|store)\b/i);
      if (actionTail >= 0) cleanQuery = cleanQuery.slice(0, actionTail);
      cleanQuery = cleanQuery.replace(/[\s,;:.!?]+$/g, "").replace(/^(?:the|a|an)\s+/i, "").trim();
      if (wantsFetch) cleanQuery = urlMatch[0].replace(/[),;.!?]+$/, "");

      const sourceTool = wantsFetch ? "web_fetch" : "web_search";
      if (!ToolForge.registry.has(sourceTool)) return sequence;
      sequence.push({
        tool: sourceTool,
        args: cleanQuery,
        desc: wantsFetch
          ? `Fetch source content from "${cleanQuery}"`
          : `Search encyclopedic knowledge and internal graph for "${cleanQuery}"`,
        priority: 2.0
      });

      const wantsSummary = /\b(?:summari[sz]e|summary)\b/i.test(lower);
      const wantsPersistence = /\b(save|write|append|store)\b/i.test(lower);
      // Resolve the destination from the persistence clause, not the first dotted
      // path in the prompt (which may be the hostname of a source URL).
      const targetPathMatch = text.match(/\b(?:save|write|append|store)\b[\s\S]*?\b(?:to|in)\s+(\/[^\s,;|]+)/i);
      const targetPath = targetPathMatch
        ? targetPathMatch[1].replace(/[).,!?]+$/, "")
        : "/memory/scratchpad.txt";
      let hasPreviousResult = true;

      if (wantsSummary) {
        if (!ToolForge.registry.has("text_summarize")) {
          hasPreviousResult = false;
        } else {
          sequence.push({
            tool: "text_summarize",
            args: "",
            argsTemplate: "{{PREVIOUS_RESULT}}",
            desc: "Summarize the retrieved source content",
            priority: 1.8
          });
        }
      }

      if (wantsPersistence && hasPreviousResult) {
        const saveTool = /\b(write)\b/i.test(lower) ? "fs_write" : "fs_append";
        if (ToolForge.registry.has(saveTool)) {
          sequence.push({
            tool: saveTool,
            args: "",
            argsTemplate: `${targetPath} | {{PREVIOUS_RESULT}}`,
            desc: `${saveTool === "fs_write" ? "Write" : "Append"} the research result to "${targetPath}"`,
            priority: 1.6
          });
        }
      }

      return sequence;
    }

    // 3. Plan: System diagnostics and environment verification
    if (lower.includes("diagnost") || lower.includes("health") || lower.includes("integrity") || lower.includes("self test")) {
      sequence.push({
        tool: "env_explore",
        args: "",
        desc: "Survey environmental parameters and memory limit",
        priority: 2.0
      });

      sequence.push({
        tool: "self_test_run",
        args: "fast",
        desc: "Verify subsystem integrity and execute diagnostics",
        priority: 2.2
      });

      return sequence;
    }

    // 4. Default: Ground single tool step via ActionStreamEngine
    if (this.agent?.actionStream) {
      const grounded = this.agent.actionStream.groundGoalToAction(goalDesc, contextSDR);
      if (grounded && grounded.tool) {
        sequence.push({
          tool: grounded.tool,
          args: grounded.args,
          desc: goalDesc,
          priority: 1.5
        });
      }
    }

    return sequence;
  }

  /**
   * Exposes the canonical intent parse for diagnostics and contract tests.
   * Planning and ActionStreamEngine both consume this same pure interpretation.
   * @param {string} goalDesc
   */
  interpretIntent(goalDesc) {
    return IntentInterpreter.interpret(goalDesc, ToolForge.registry);
  }

  /**
   * Returns current affordance statistics and telemetry.
   */
  getStatus() {
    return {
      totalRegisteredTools: this.affordanceRegistry.size,
      totalPlansFormulated: this.totalPlansFormulated,
      totalExecutionsTracked: this.totalExecutionsTracked,
      tools: Array.from(this.affordanceRegistry.values()).map(m => ({
        name: m.name,
        category: m.category,
        successRate: Number(m.successRate.toFixed(2)),
        totalExecutions: m.totalExecutions
      }))
    };
  }

  /**
   * Cleanup and teardown.
   */
  destroy() {
    this.affordanceRegistry.clear();
    this.agent = null;
  }
}
