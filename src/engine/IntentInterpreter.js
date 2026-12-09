/**
 * IntentInterpreter
 *
 * The single deterministic interpretation layer shared by planning and direct
 * action grounding. It returns both the immediate action and the ordered plan
 * from the same parse, so those consumers cannot silently disagree.
 *
 * The interpreter is intentionally pure: it does not execute tools, mutate
 * memory, or inspect live browser state. Unknown intents fall through to the
 * existing higher-level reasoning/semantic selection paths.
 */
import { resolvePersistenceTool } from "./PersistenceIntent.js";

export class IntentInterpreter {
  static _hasTool(registry, name) {
    return Boolean(registry && typeof registry.has === "function" && registry.has(name));
  }

  static _normalizePath(value) {
    const path = String(value || "").trim();
    if (!path) return "/memory/scratchpad.txt";
    if (path === "scratchpad" || path === "scratchpad.txt") return "/memory/scratchpad.txt";
    if (path === "goals" || path === "active.json") return "/goals/active.json";
    return path.startsWith("/") ? path : "/" + path;
  }

  static _normalizeDirectory(value) {
    const directory = String(value || "").trim();
    if (!directory || directory === "/" || directory === ".") return "/";
    if (directory.startsWith("/memory") || directory === "memory") return "/memory";
    if (directory.startsWith("/goals") || directory === "goals") return "/goals";
    if (directory.startsWith("/src") || directory === "src") return "/src";
    return directory.startsWith("/") ? directory : "/" + directory;
  }

  static _cleanTrailingPunctuation(value) {
    return String(value || "").replace(/[),;.!?]+$/, "").trim();
  }

  static _stripNegatedOperations(description) {
    const source = String(description || "");
    const negativeCommand = /\b(?:do not|don't|dont|never)\s+(?:execute|run|call|use|query|retrieve|calculate|compute|solve|update|change|modify|inspect|search|perform|open|fetch|save|write|append|store|summari[sz]e|read|list|research|compare|estimate|measure|report|collect|identify|reorder|rework|reorganize)\b|\bnot asking(?: you)? to\s+(?:execute|run|call|use|query|retrieve|calculate|compute|solve|update|change|modify|inspect|search|perform|open|fetch|save|write|append|store|summari[sz]e|read|list|research)\b|\bnot asking for\s+(?:execution|a query|a retrieval|a calculation|an update|a change|a modification|an inspection|a search|a fetch|a save|a write|an operation)\b|\bwithout\s+(?:running|executing|querying|retrieving|calculating|updating|changing|modifying|inspecting|searching|fetching|saving|writing|appending|storing|reading|summarizing)\b/gi;

    let output = "";
    let cursor = 0;
    let match;
    while ((match = negativeCommand.exec(source))) {
      if (match.index < cursor) continue;
      const tail = source.slice(match.index + match[0].length);
      const boundaries = [];
      const addBoundary = regex => {
        const found = regex.exec(tail);
        if (found) boundaries.push({ index: found.index, length: found[0].length });
      };

      addBoundary(/;\s*/);
      addBoundary(/\n+/);
      addBoundary(/,\s*(?:but|instead|however|rather)\b\s*/i);
      addBoundary(/\s+(?:but|instead|however|rather)\b\s*/i);
      addBoundary(/[!?](?=\s|$)\s*/);
      addBoundary(/\.(?=\s|$)\s*/);

      boundaries.sort((a, b) => a.index - b.index);
      output += source.slice(cursor, match.index) + " ";
      if (boundaries.length) {
        cursor = match.index + match[0].length + boundaries[0].index + boundaries[0].length;
        negativeCommand.lastIndex = cursor;
      } else {
        cursor = source.length;
        break;
      }
    }

    output += source.slice(cursor);
    return output
      .replace(/(?:[,;]\s*)?\b(?:but|however|rather)\s*$/i, " ")
      .replace(/[,;]\s*$/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  static isExplicitNoAction(description) {
    if (typeof description !== "string" || !description.trim()) return false;
    const source = description.trim();
    const activeText = this._stripNegatedOperations(source);
    const hasNegatedOperation = /\b(?:do not|don't|dont|never)\s+(?:execute|run|call|use|query|retrieve|calculate|compute|solve|update|change|modify|inspect|search|perform|open|fetch|save|write|append|store|summari[sz]e|read|list|research|compare|estimate|measure|report|collect|identify|reorder|rework|reorganize)\b|\bnot asking(?: you)? to\s+(?:execute|run|call|use|query|retrieve|calculate|compute|solve|update|change|modify|inspect|search|perform|open|fetch|save|write|append|store|summari[sz]e|read|list|research)\b|\bnot asking for\s+(?:execution|a query|a retrieval|a calculation|an update|a change|a modification|an inspection|a search|a fetch|a save|a write|an operation)\b|\bwithout\s+(?:running|executing|querying|retrieving|calculating|updating|changing|modifying|inspecting|searching|fetching|saving|writing|appending|storing|reading|summarizing)\b/i.test(source);
    const hasNoActionPhrase = /\bno immediate operation\b|\bno (?:graph )?(?:inspection|execution|action|query|retrieval)\b/i.test(activeText);
    const operationalDirective = /\b(?:search|find|calculate|compute|solve|inspect|read|open|list|write|save|append|store|retrieve|fetch|research|run|execute|query|compare|estimate|quantify|report|reorder|rework|reorganize|collect|identify|measure|summarize|update|change|modify)\b/i.test(activeText);

    if ((hasNegatedOperation || hasNoActionPhrase) && !operationalDirective) return true;

    const discussionOnly = /\b(?:only discuss|discussion only|thinking aloud|talk through|discuss|reflecting on|at a high level)\b/i.test(activeText);
    return discussionOnly && !operationalDirective;
  }

  static _intent(kind, action, steps) {
    if (!action || !Array.isArray(steps) || steps.length === 0) return null;
    return {
      kind,
      action: { ...action },
      steps: steps.map(step => ({ ...step }))
    };
  }

  static interpret(description, registry) {
    if (typeof description !== "string" || !description.trim()) return null;

    const originalText = description.trim();
    const has = name => this._hasTool(registry, name);
    const singleStep = (kind, tool, args, confidence, rationale, desc = text) => {
      if (!has(tool)) return null;
      const action = { tool, args: args ?? "", confidence, rationale };
      return this._intent(kind, action, [{
        tool,
        args: args ?? "",
        desc,
        priority: 1.5
      }]);
    };

    // Explicit no-action language must short-circuit every operational matcher.
    // A negated command must not be reinterpreted as an executable tool call.
    if (this.isExplicitNoAction(originalText)) {
      return {
        kind: "no_action",
        action: {
          tool: null,
          args: "",
          confidence: 1.0,
          rationale: "Explicit request to discuss or defer action",
          abstained: true
        },
        steps: []
      };
    }

    const text = this._stripNegatedOperations(originalText).trim();
    const lower = text.toLowerCase();

    // Structured tool syntax takes precedence over natural-language matching.
    const stepMatch = text.match(/(?:execute step \d+:|execute causal tool:)\s*([a-zA-Z0-9_]+)(?:\s+(?:on|with|to|at)?\s*(.+))?/i);
    const functionMatch = text.match(/^([a-zA-Z0-9_]+)\((.*)\)$/);
    const directMatch = text.match(/^([a-zA-Z0-9_]+)(?:\s+(.+))?$/);
    const explicit = stepMatch || functionMatch || directMatch;
    if (explicit && has(explicit[1])) {
      const tool = explicit[1];
      let args = explicit === stepMatch ? (stepMatch[2] || "").trim()
        : explicit === functionMatch ? functionMatch[2].trim()
        : (directMatch[2] || "").trim();

      if (tool === "fs_read") args = this._normalizePath(args);
      else if (tool === "fs_list") args = this._normalizeDirectory(args);
      else if ((tool === "fs_write" || tool === "fs_append") && args && !args.includes("|")) {
        args = "/memory/scratchpad.txt | " + args;
      }
      return singleStep("explicit_tool", tool, args, 0.98, "Structured tool invocation: " + tool);
    }

    // Local knowledge search is distinct from searching the public web.
    const localSearchMatch = text.match(/\b(?:search|find)\s+(?:(?:through|across)\s+)?(?:(?:my|the)\s+)?(?:(?:local|saved|existing|stored)\s+)?(?:notes|files|documents|memory|knowledge(?:\s+base)?|records)\s+(?:for|about|containing)\s+(.+)/i);
    if (localSearchMatch && has("fs_search")) {
      const query = localSearchMatch[1].replace(/[.!?]+$/, "").trim();
      return singleStep("local_search", "fs_search", query, 0.96, "Grounded local VFS search directive");
    }

    // Arithmetic followed by persistence is one logical two-step plan.
    const mathPersistenceMatch = text.match(/\b(?:calculate|compute|evaluate|solve)\s+(.+?)\s+(?:and\s+(?:then\s+)?)?(write|save|append|store)\s+(?:the\s+)?(?:result|answer|calculation)\s+(?:to|in)\s+(\/[^\s,;]+)/i);
    if (mathPersistenceMatch && has("math_eval")) {
      const expression = mathPersistenceMatch[1].replace(/[.!?]+$/, "").trim();
      const targetPath = this._cleanTrailingPunctuation(mathPersistenceMatch[3]);
      const persistTool = mathPersistenceMatch[2].toLowerCase() === "append" ? "fs_append" : "fs_write";
      const steps = [{
        tool: "math_eval",
        args: expression,
        desc: "Calculate " + expression,
        priority: 2.0
      }];
      if (has(persistTool)) {
        steps.push({
          tool: persistTool,
          args: "",
          argsTemplate: targetPath + " | {{PREVIOUS_RESULT}}",
          desc: (persistTool === "fs_append" ? "Append" : "Write") + " the calculation result to \"" + targetPath + "\"",
          priority: 1.6
        });
      }
      return this._intent("math_then_persist", {
        tool: "math_eval",
        args: expression,
        confidence: 0.92,
        rationale: "Grounded math evaluation directive for " + expression
      }, steps);
    }

    // A URL must never be treated as a local filesystem path.
    const urlMatch = text.match(/https?:\/\/[^\s)]+/i);
    const localPathMatch = !urlMatch ? text.match(/(?:^|\s)(\/[^\s,;|]+)/) : null;
    const wantsLocalFileRead = Boolean(
      localPathMatch && /\b(?:read|inspect|examine|view|open|review)\b/i.test(text)
    );
    if (wantsLocalFileRead && has("fs_read")) {
      const targetPath = this._cleanTrailingPunctuation(localPathMatch[1]);
      const directory = targetPath.includes("/")
        ? targetPath.substring(0, targetPath.lastIndexOf("/")) || "/"
        : "/";
      const steps = [];
      if (has("fs_list")) {
        steps.push({
          tool: "fs_list",
          args: this._normalizeDirectory(directory),
          desc: "Discover available files in directory \"" + directory + "\"",
          priority: 2.5
        });
      }
      steps.push({
        tool: "fs_read",
        args: this._normalizePath(targetPath),
        desc: "Read contents of file \"" + targetPath + "\"",
        priority: 2.0
      });
      return this._intent("local_file_read", {
        tool: "fs_read",
        args: this._normalizePath(targetPath),
        confidence: 0.95,
        rationale: "Grounded file read directive for " + targetPath
      }, steps);
    }

    // Directory paths are extracted after the directory/listing noun phrase.
    const listPathMatch = text.match(/\b(?:list|catalog|show)\s+(?:all\s+)?(?:the\s+)?(?:files|contents|entries|items)\s+(?:under|in|within|at)\s+(\/[^\s,;]+)/i) ||
      text.match(/\b(?:list|catalog|show)\s+(?:the\s+)?(?:directory|folder|dir)\s+(\/[^\s,;]+)/i) ||
      text.match(/\b(?:list|catalog|show)\s+(?:under|in|within)\s+(\/[^\s,;]+)/i);
    if (listPathMatch && has("fs_list")) {
      const directory = this._normalizeDirectory(this._cleanTrailingPunctuation(listPathMatch[1]));
      return singleStep("directory_list", "fs_list", directory, 0.96, "Grounded directory listing directive for " + directory);
    }

    // Compound web work: fetch/search -> summarize -> persist actual prior output.
    const url = urlMatch ? this._cleanTrailingPunctuation(urlMatch[0]) : null;
    const wantsFetch = Boolean(url && /\b(fetch|retrieve|open|read|load|inspect)\b/i.test(lower));
    const wantsSearch = /\b(search|research|investigate|explore)\b/i.test(lower);
    if (wantsFetch || wantsSearch) {
      let query = text
        .replace(/^(?:search|research|investigate|explore)\s+(?:for|about|on)?\s*/i, "")
        .trim();
      const actionTail = query.search(/[,;]\s*(?:summari[sz]e|summary|save|write|append|store)\b|\b(?:and\s+(?:then\s+)?)?(?:summari[sz]e|summary|save|write|append|store)\b/i);
      if (actionTail >= 0) query = query.slice(0, actionTail);
      query = query.replace(/[\s,;:.!?]+$/g, "").replace(/^(?:the|a|an)\s+/i, "").replace(/\b(?:instead|rather)\s*$/i, "").trim();
      if (wantsFetch) query = url;

      const sourceTool = wantsFetch ? "web_fetch" : "web_search";
      if (!has(sourceTool)) return null;
      const confidence = wantsFetch ? 0.95 : 0.90;
      const action = {
        tool: sourceTool,
        args: query,
        confidence,
        rationale: wantsFetch
          ? "Grounded direct web fetch directive for " + query
          : "Grounded web search inquiry for " + query
      };
      const steps = [{
        tool: sourceTool,
        args: query,
        desc: wantsFetch ? "Fetch source content from \"" + query + "\"" : "Search encyclopedic knowledge and internal graph for \"" + query + "\"",
        priority: 2.0
      }];
      const wantsSummary = /\b(?:summari[sz]e|summary)\b/i.test(lower);
      const saveTool = resolvePersistenceTool(text);
      const wantsPersistence = Boolean(saveTool);
      const targetPathMatch = text.match(/\b(?:save|write|append|store)\b[\s\S]*?\b(?:to|in)\s+(\/[^\s,;|]+)/i);
      const targetPath = targetPathMatch
        ? this._cleanTrailingPunctuation(targetPathMatch[1])
        : "/memory/scratchpad.txt";
      let hasPreviousResult = true;

      if (wantsSummary) {
        if (!has("text_summarize")) {
          hasPreviousResult = false;
        } else {
          steps.push({
            tool: "text_summarize",
            args: "",
            argsTemplate: "{{PREVIOUS_RESULT}}",
            desc: "Summarize the retrieved source content",
            priority: 1.8
          });
        }
      }

      if (wantsPersistence && hasPreviousResult) {
        
        if (has(saveTool)) {
          steps.push({
            tool: saveTool,
            args: "",
            argsTemplate: targetPath + " | {{PREVIOUS_RESULT}}",
            desc: (saveTool === "fs_write" ? "Write" : "Append") + " the research result to \"" + targetPath + "\"",
            priority: 1.6
          });
        }
      }
      return this._intent("web_compound", action, steps);
    }

    // A URL alone is still an explicit fetch request, matching the old router's
    // conservative behavior while avoiding local-path misclassification.
    if (url && has("web_fetch")) {
      return singleStep("web_fetch", "web_fetch", url, 0.95, "Grounded direct web fetch directive for " + url);
    }

    // Single-step arithmetic.
    const mathMatch = text.match(/(?:calculate|compute|solve math|evaluate arithmetic|solve)\s+(.+)/i);
    if (mathMatch && has("math_eval")) {
      let expression = mathMatch[1].replace(/^(?:the expression|the formula|math:)\s*/i, "").trim();
      const persistenceTail = expression.search(/\s+(?:and\s+(?:then\s+)?)?(?:write|save|append|store|record)\b/i);
      if (persistenceTail >= 0) expression = expression.slice(0, persistenceTail).trim();
      expression = expression.replace(/[.!?]+$/, "").trim();
      return singleStep("math", "math_eval", expression, 0.92, "Grounded math evaluation directive for " + expression);
    }

    // System diagnostics intentionally execute environment inspection first,
    // while direct grounding chooses the self-test as the requested outcome.
    if (lower.includes("diagnost") || lower.includes("health") || lower.includes("integrity") || lower.includes("self test")) {
      if (!has("self_test_run")) return null;
      const steps = [];
      if (has("env_explore")) {
        steps.push({
          tool: "env_explore",
          args: "",
          desc: "Survey environmental parameters and memory limit",
          priority: 2.0
        });
      }
      steps.push({
        tool: "self_test_run",
        args: "fast",
        desc: "Verify subsystem integrity and execute diagnostics",
        priority: 2.2
      });
      return this._intent("system_diagnostics", {
        tool: "self_test_run",
        args: "fast",
        confidence: 0.92,
        rationale: "Grounded system test and self-diagnostics directive"
      }, steps);
    }

    if (
      lower.includes("system metric") ||
      lower.includes("environment status") ||
      lower.includes("check environment") ||
      lower.includes("survey environment") ||
      lower.includes("host parameters")
    ) {
      return singleStep("environment_status", "env_explore", "", 0.90, "Grounded environment exploration directive");
    }

    const explicitScratchpadRead = lower.includes("scratchpad") &&
      /\b(?:read|inspect|review|open|examine|check|view)\b/i.test(text);
    if (
      explicitScratchpadRead ||
      lower.includes("compact memory") ||
      lower.includes("condense memory") ||
      lower.includes("clean memory") ||
      lower.includes("memory artifact")
    ) {
      return singleStep("memory_inspection", "fs_read", "/memory/scratchpad.txt", 0.90, "Grounded memory scratchpad inspection directive");
    }

    if (
      lower.includes("audit active and completed goal") ||
      lower.includes("check goals") ||
      lower.includes("audit goal")
    ) {
      return singleStep("goal_inspection", "fs_read", "/goals/active.json", 0.90, "Grounded goals storage audit directive");
    }

    const writeMatch = text.match(/(?:write|record|save|log|append to)(?:\s+(?:the\s+)?file)?\s+(\/[\w./-]+)\s*[:|]\s*(.+)/i);
    if (writeMatch && has("fs_write")) {
      const targetPath = this._normalizePath(writeMatch[1]);
      const args = targetPath + " | " + writeMatch[2].trim();
      return singleStep("file_write", "fs_write", args, 0.95, "Grounded file write directive to " + targetPath);
    }

    const synthMatch = text.match(/(?:synthesize tool|create tool|build skill for)\s+(.+)/i);
    if (synthMatch && has("synthesize_tool")) {
      const query = synthMatch[1].trim();
      return singleStep("tool_synthesis", "synthesize_tool", query, 0.88, "Grounded tool synthesis directive for " + query);
    }

    if (lower.includes("verify empirical validity and implications of deduction") || lower.includes("empirically test hypothesis")) {
      const conceptMatch = text.match(/(?:regarding|hypothesis:?)\s*(.+)/i);
      const salient = conceptMatch ? conceptMatch[1].trim() : "premise";
      return singleStep("deduction_verification", "fs_read", "/memory/scratchpad.txt", 0.85, "Grounded empirical verification to review scratchpad context on " + salient);
    }

    const bottleneckMatch = text.match(/resolve structural bottleneck\s*(?:at:?|for:?)?\s*(.+)/i) ||
      text.match(/resolve bottleneck\s*(?:at:?|for:?)?\s*(.+)/i);
    if (bottleneckMatch && has("bit_cluster")) {
      return singleStep("bottleneck_resolution", "bit_cluster", bottleneckMatch[1].trim(), 0.85, "Grounded structural bottleneck resolution");
    }

    const gapMatch = text.match(/(?:explore conceptual gap|analyze concept)\s*:?\s*(.+)/i);
    if (gapMatch && has("bit_infer")) {
      return singleStep("conceptual_gap", "bit_infer", gapMatch[1].trim(), 0.85, "Grounded conceptual gap exploration");
    }

    return null;
  }
}
