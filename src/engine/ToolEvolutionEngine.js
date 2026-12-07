import { ToolForge } from "../ToolForge.js";
import { ErrorHandler } from "../utils/ErrorHandler.js";
import { SDR } from "../structs.js";
import { Sys, RNG } from "../utils.js";
import { bus } from "../bus.js";
import { bitwisePunctuationReasoning } from "../cognition/BitwisePunctuationReasoning.js";

const UI = {
  log: (type, msg) => bus.emit("SYS_LOG", { type, msg }),
};

export class ToolEvolutionEngine {
  constructor(reasoningEngine) {
    this.reasoningEngine = reasoningEngine;
    this.agent = reasoningEngine.agent;
    this.logicEngine = reasoningEngine.logicEngine;
  }

  _isValidJS(code) {
    if (!code || typeof code !== "string") return false;
    try {
      const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
      new AsyncFunction("args", "SDR", "BitIntel", "Sys", "ToolForge", "Octopus", code);
      return true;
    } catch (e) {
      return false;
    }
  }

  handleCodeExtraction(text) {
    if (!text) return null;

    // 1. Strict extraction of ALL markdown code blocks
    const matches = [
      ...text.matchAll(/```(?:javascript|js)?\n?([\s\S]*?)```/g),
    ];
    if (matches.length > 0) {
      // If multiple blocks, pick the one with most JS-like symbols
      let best = matches[0][1];
      let bestScore = 0;
      for (const m of matches) {
        let code = m[1];
        // Strip leading conversational non-code lines or English labels (e.g., "Note:", "Tool A:", "Recombined logic:")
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
        code = lines.join("\n");
        const score = (code.match(/[;{}()\[\]=]/g) || []).length;
        if (score > bestScore) {
          bestScore = score;
          best = code;
        }
      }
      return best.trim();
    }

    // 2. Identify and strip common conversational prefixes/suffixes
    let cleaned = text.trim();
    const prefixes = [
      /^accepted\.?\s*/i,
      /^here is the code:?\s*/i,
      /^certainly\.?\s*/i,
      /^sure,?\s*/i,
      /^the corrected code is:?\s*/i,
      /^the code follows:?\s*/i,
      /^the following code is:?\s*/i,
      /^the updated code is:?\s*/i,
      /^here is the updated code:?\s*/i,
      /^repaired code applies:?\s*/i,
    ];

    let changed = true;
    while (changed) {
      changed = false;
      for (const pref of prefixes) {
        const after = cleaned.replace(pref, "");
        if (after !== cleaned) {
          cleaned = after;
          changed = true;
        }
      }
    }

    // 3. Robust fallback: locate actual code start if preceding text exists
    const codeStartRegex =
      /\b(?:const|let|var)\s+[a-zA-Z0-9_$]+\s*=|function\s*[a-zA-Z0-9_$]*\s*\(|async\s+function|import\s+[\s\S]+?\s+from|class\s+[a-zA-Z0-9_$]+|\/\/\s*repair|\/\*\s*repair|\(\s*[a-zA-Z0-9_$*,\s]*\)\s*=>|args\s*=>/i;
    const startIdx = cleaned.search(codeStartRegex);
    if (startIdx !== -1) {
      const before = cleaned.slice(0, startIdx);
      const lastNewline = before.lastIndexOf("\n");
      if (lastNewline !== -1) {
        cleaned = cleaned.slice(lastNewline + 1);
      } else {
        cleaned = cleaned.slice(startIdx);
      }
    }

    // 4. Double check if it looks like code
    const sample = cleaned.slice(0, 500);
    const hasCodeMarkers = /;|\{|\}|=>|function|await|const|let|return/.test(
      sample,
    );
    const words = cleaned.split(/\s+/);
    const wordCount = Math.min(words.length, 100);
    const symbolCount = (cleaned.slice(0, 500).match(/[;{}()\[\]=]/g) || [])
      .length;

    if (hasCodeMarkers && symbolCount / wordCount > 0.1) {
      // Cut trailing conversational elements if they appear after the final closing brace
      const lastBraceIdx = cleaned.lastIndexOf("}");
      if (lastBraceIdx !== -1 && lastBraceIdx < cleaned.length - 10) {
        const trailer = cleaned.substring(lastBraceIdx + 1).trim();
        if (
          trailer.match(/^[a-zA-Z\s.,!?'"]+$/) &&
          trailer.split(/\s+/).length > 2
        ) {
          cleaned = cleaned.substring(0, lastBraceIdx + 1);
        }
      }
      return cleaned.trim();
    }

    return null;
  }

  async repairTool(toolName, errorHistory) {
    const tool = ToolForge.registry.get(toolName);
    if (!tool) return "Tool not found.";

    if (!tool.custom) {
      ErrorHandler.warn(
        "ToolEvolutionEngine",
        `Semantic repair not supported for native tool: ${toolName}.`,
      );
      return "Repair bypassed: native tool.";
    }

    ErrorHandler.info(
      "ToolEvolutionEngine",
      `Attempting semantic repair for tool: ${toolName}.`,
    );

    // Use NSR to infer potential fix patterns based on error history
    const lastError = errorHistory[errorHistory.length - 1];
    const errorMsg = lastError
      ? typeof lastError === "string"
        ? lastError
        : lastError.error || lastError.message || JSON.stringify(lastError)
      : "Unknown Error";
    const inferredFix = this.logicEngine.nsr.infer(
      String(errorMsg),
      "repaired_by",
    );

    // Use the developed Bitwise Elimination and Consensus engine to deduce failure context factors
    let bitwiseDiagnosisStr = "";
    try {
      const diagnosis = this.logicEngine.diagnoseFailure(
        toolName,
        ToolForge.errorHistory,
        ToolForge.successHistory,
      );
      if (diagnosis) {
        bitwiseDiagnosisStr = `
                Bitwise Context Elimination & Fault Localization:
                - Systematic Failure Cohesiveness: ${diagnosis.failureCohesiveness}
                - Spurious/Unhealthy Active Contexts (factors active during failure, absent during success): ${diagnosis.spuriousFactors.length > 0 ? diagnosis.spuriousFactors.join(", ") : "None detected"}
                - Missing/Unsatisfied Prerequisite Contexts (factors active during success, absent during failure): ${diagnosis.missingFactors.length > 0 ? diagnosis.missingFactors.join(", ") : "None detected"}
                - Inconsistent/Discrepant Context Variables: ${diagnosis.discrepancies.length > 0 ? diagnosis.discrepancies.join(", ") : "None detected"}
                `;
      }
    } catch (diagErr) {
      ErrorHandler.warn(
        "ToolEvolutionEngine",
        `Bitwise failure diagnosis bypassed: ${diagErr.message}`,
      );
    }

    const analysis = this.analyzeAST(tool.code);
    const prompt = `
            Analyze the following tool failure and provide a corrected version of the code.
            Tool Name: ${toolName}
            Error History: ${JSON.stringify(errorHistory)}
            ${bitwiseDiagnosisStr}
            Static Analysis Issues: ${analysis.issues.join(", ")}
            Inferred Fix Pattern: ${inferredFix || "General Robustness"}
            Current Tool Code:
            ${tool.code}
            
            Provide the corrected code inside a markdown code block (starting with \`\`\`javascript and ending with \`\`\`).
            DO NOT output any conversational text.
        `;

    const result = await this.reasoningEngine.process(prompt);
    const newCode = this.handleCodeExtraction(result.text);

    if (newCode) {
      const success = ToolForge.synthesize(
        toolName,
        newCode,
        tool.desc,
        tool.type,
      );
      if (success) {
        // Learn the successful repair pattern in NSR
        const errorSdr = SDR.simHash(errorMsg);
        const fixSdr = SDR.simHash(inferredFix || "CodePatch");
        const relSdr = SDR.simHash("repaired_by");
        this.logicEngine.nsr.learnRule(errorSdr, fixSdr, relSdr, 0.8);
        SDR.release(errorSdr);
        SDR.release(fixSdr);
        SDR.release(relSdr);

        return `Tool ${toolName} repaired via semantic analysis and re-synthesized successfully. Pattern learned.`;
      }
    }

    return await this._oldRepairTool(toolName, errorHistory);
  }

  async generateTestCase(toolName, toolCode, toolDesc) {
    const prompt = `
            Generate a meaningful test case (input arguments) for the following JavaScript tool.
            Tool Name: ${toolName}
            Description: ${toolDesc}
            Code:
            ${toolCode}
            
            Provide only the test arguments as a string that can be passed to the tool.
            If the tool expects multiple arguments separated by '|', provide them in that format.
            Format:
            TEST_ARGS: <args>
        `;

    const result = await this.reasoningEngine.process(prompt);
    const match = result.text.match(/TEST_ARGS:\s*(.*)/);
    return match ? match[1].trim() : "";
  }

  analyzeAST(code) {
    const issues = [];
    const suggestions = [];

    // Better Computer Science Method: Lexical Tokenization
    // Replaces brittle naive regex parsing with a state-machine tokenizer to safely ignore
    // comments, string literals, and template literals when performing static code analysis.
    let strippedCode = "";
    let inString = false;
    let stringChar = '';
    let inBlockComment = false;
    let inLineComment = false;

    for (let i = 0; i < code.length; i++) {
      const c = code[i];
      const nextC = code[i + 1] || '';

      if (inBlockComment) {
        if (c === '*' && nextC === '/') { inBlockComment = false; i++; }
        continue;
      }
      if (inLineComment) {
        if (c === '\n') { inLineComment = false; }
        continue;
      }
      if (inString) {
        if (c === '\\') { i++; continue; } // Skip escaped char
        if (c === stringChar) { inString = false; }
        continue;
      }

      if (c === '/' && nextC === '*') { inBlockComment = true; i++; continue; }
      if (c === '/' && nextC === '/') { inLineComment = true; i++; continue; }
      if (c === '"' || c === "'" || c === '`') {
        inString = true;
        stringChar = c;
        continue;
      }

      strippedCode += c;
    }

    if (
      strippedCode.includes("async") &&
      !strippedCode.includes("try") &&
      !strippedCode.includes("catch")
    ) {
      issues.push("Missing error handling in async function.");
      suggestions.push("Wrap async operations in try-catch blocks.");
    }

    if (strippedCode.match(/while\s*\(\s*true\s*\)/) || strippedCode.match(/for\s*\(\s*;\s*;\s*\)/)) {
      issues.push("Potential infinite loop detected.");
      suggestions.push(
        "Ensure loop has a clear exit condition or a maximum iteration limit.",
      );
    }

    if (strippedCode.match(/var\s+\w+\s*=/g)) {
      issues.push("Global variable pollution (use of 'var').");
      suggestions.push(
        "Use 'let' or 'const' instead of 'var' for block scoping.",
      );
    }

    // Check for unused variables robustly using the stripped code
    const varMatches = strippedCode.match(/(?:let|const|var)\s+(\w+)\s*=/g);
    if (varMatches) {
      const checkedVars = new Set();
      for (const m of varMatches) {
        const varName = m.split(/\s+/)[1];
        if (!varName || checkedVars.has(varName)) continue;
        checkedVars.add(varName);

        const safeVar = varName.replace(/[^a-zA-Z0-9_$]/g, "");
        if (!safeVar) continue;
        const usageRegex = new RegExp(`\\b${safeVar}\\b`, "g");
        const usages = (strippedCode.match(usageRegex) || []).length;
        if (usages === 1) {
          // Only the declaration exists in functional code
          issues.push(`Unused variable detected: ${varName}`);
          suggestions.push(
            `Remove the unused variable '${varName}' to clean up the code.`,
          );
        }
      }
    }

    let isTrivialConcatenation = false;
    // Check for trivial IIFE concatenation patterns (e.g., results.push(await (async () => ...))
    if (
      code.includes("// Replaced") ||
      code.includes("// Recombined") ||
      (code.includes("results.push(await (async () =>") && code.includes("results.join")) ||
      (code.match(/async\s*\(\s*\)\s*=>/g) || []).length >= 2 && code.includes("results.push")
    ) {
      isTrivialConcatenation = true;
      issues.push("Trivial tool concatenation pattern detected.");
      suggestions.push("Write genuine synthesized algorithmic logic instead of wrapping tool codes in IIFE blocks.");
    }

    // Check for empty or trivial return bodies
    if (/return\s+["']Recombined execution complete/i.test(code) || /return\s+["']Macro-action executed/i.test(code)) {
      isTrivialConcatenation = true;
      issues.push("Meaningless static summary return detected.");
      suggestions.push("Return real computed values from tool operations.");
    }

    return { issues, suggestions, isTrivialConcatenation };
  }

  async recursiveSelfRefine() {
    UI.log("META", "Initiating Recursive Self-Refinement cycle...");

    const components = [
      { name: "ReasoningEngine.js", path: "/src/engine/ReasoningEngine.js" },
      { name: "BitIntel.js", path: "/src/BitIntel.js" },
      { name: "LogicEngine.js", path: "/src/engine/LogicEngine.js" },
      {
        name: "ToolEvolutionEngine.js",
        path: "/src/engine/ToolEvolutionEngine.js",
      },
    ];

    let refinementFound = false;
    for (const comp of components) {
      const efficiency =
        this.agent.metaprocess?.efficiencyMonitor?.getEfficiency(comp.name);
      if (efficiency && efficiency < 0.4) {
        UI.log(
          "META",
          `Component ${comp.name} has low efficiency (${efficiency.toFixed(2)}). Proposing refinement.`,
        );
        const plan = await this.generateRefinementPlan(comp);
        if (plan) {
          await this.proposeRefinementToTodo(comp.name, plan);
          refinementFound = true;
        }
      }
    }

    if (!refinementFound) {
      UI.log("META", "No components currently require urgent self-refinement.");
    }
  }

  async generateRefinementPlan(comp) {
    const prompt = `
            Analyze the component ${comp.name} for potential refinements.
            Focus on:
            1. Reducing complexity.
            2. Improving computational efficiency.
            3. Enhancing modularity.
            
            Provide a concise refinement plan as a list of TODO items.
        `;
    const result = await this.reasoningEngine.process(prompt);
    return result.text;
  }

  async proposeRefinementToTodo(compName, plan) {
    bus.emit("SYS_LOG", {
      type: "TODO",
      msg: `Self-Refinement Proposed for ${compName}:\n${plan}`,
    });
  }

  async refactorTool(toolName) {
    const tool = ToolForge.registry.get(toolName);
    if (!tool) return "Tool not found.";

    ErrorHandler.info("ToolEvolutionEngine", `Refactoring tool: ${toolName}`);

    const analysis = this.analyzeAST(tool.code);
    if (analysis.issues.length === 0) {
      return `No immediate refactoring issues detected for tool: ${toolName}`;
    }

    const prompt = `
            Refactor the following tool code based on these identified issues:
            Issues: ${analysis.issues.join(", ")}
            Suggestions: ${analysis.suggestions.join(", ")}
            
            Current Tool Code:
            ${tool.code}
            
            Provide the refactored code inside a javascript code block.
        `;

    const result = await this.reasoningEngine.process(prompt);
    const newCode = this.handleCodeExtraction(result.text);

    if (newCode) {
      const success = ToolForge.synthesize(
        toolName,
        newCode,
        tool.desc,
        tool.type,
      );
      if (success) {
        return `Tool ${toolName} refactored and re-synthesized successfully.`;
      }
    }
    return `Tool ${toolName} refactoring failed during extraction or synthesis.`;
  }

  async mutateTool(toolName) {
    const tool = ToolForge.registry.get(toolName);
    if (!tool) return null;

    const prompt = `
            Mutate the following tool code to improve its efficiency or add a related capability.
            Tool Name: ${toolName}
            Description: ${tool.desc}
            Current Code:
            ${tool.code}
            
            Provide the mutated code inside a javascript code block.
        `;

    const result = await this.reasoningEngine.process(prompt);
    let extracted = this.handleCodeExtraction(result.text);
    if (!extracted || !this._isValidJS(extracted)) {
      return null;
    }
    return extracted;
  }

  async recombineTools(toolNameA, toolNameB) {
    const toolA = ToolForge.registry.get(toolNameA);
    const toolB = ToolForge.registry.get(toolNameB);
    if (!toolA || !toolB) return null;

    const prompt = `
            Recombine the logic of the following two tools into a new, more powerful tool.
            Tool A: ${toolNameA} (${toolA.desc})
            Tool B: ${toolNameB} (${toolB.desc})
            
            Code A:
            ${toolA.code}
            
            Code B:
            ${toolB.code}
            
            Provide the combined code inside a javascript code block.
        `;

    const result = await this.reasoningEngine.process(prompt);
    let extracted = this.handleCodeExtraction(result.text);

    if (!extracted || !this._isValidJS(extracted)) {
      return null;
    }

    const astAnalysis = this.analyzeAST(extracted);
    if (astAnalysis.isTrivialConcatenation) {
      ErrorHandler.warn("ToolEvolutionEngine", `Recombined tool [${toolNameA} + ${toolNameB}] rejected: Trivial IIFE concatenation detected.`);
      return null;
    }

    return extracted;
  }

  /**
   * Performs a genetic crossover of two tool codebases.
   * ROI: High efficiency discovery of hybrid macros without full inference cost.
   */
  geneticCrossover(toolNameA, toolNameB) {
    const toolA = ToolForge.registry.get(toolNameA);
    const toolB = ToolForge.registry.get(toolNameB);
    if (!toolA || !toolB) return null;

    const codeA = toolA.code;
    const codeB = toolB.code;

    // Better Computer Science Method: Lexical Tokenization for AST-safe Crossover
    // Replaces naive line-based regex counting with a character-level state machine to guarantee
    // structural integrity (avoiding splits inside strings, comments, or nested blocks).
    const findSafePivot = (code) => {
      let depth = 0;
      let inString = false;
      let stringChar = '';
      let inBlockComment = false;
      let inLineComment = false;
      
      const safeIndices = [];
      let currentLine = 0;
      
      for (let i = 0; i < code.length; i++) {
        const c = code[i];
        const nextC = code[i + 1] || '';
        
        if (c === '\n') {
           currentLine++;
           if (depth === 0 && !inString && !inBlockComment) {
              safeIndices.push(currentLine);
           }
        }
        
        if (inBlockComment) {
          if (c === '*' && nextC === '/') { inBlockComment = false; i++; }
          continue;
        }
        if (inLineComment) {
          if (c === '\n') { inLineComment = false; }
          continue;
        }
        if (inString) {
          if (c === '\\') { i++; continue; }
          if (c === stringChar) { inString = false; }
          continue;
        }
        
        if (c === '/' && nextC === '*') { inBlockComment = true; i++; continue; }
        if (c === '/' && nextC === '/') { inLineComment = true; i++; continue; }
        if (c === '"' || c === "'" || c === '`') {
          inString = true;
          stringChar = c;
          continue;
        }
        
        if (c === '{' || c === '(' || c === '[') depth++;
        if (c === '}' || c === ')' || c === ']') Math.max(0, depth--);
      }
      
      return safeIndices.length > 0
        ? safeIndices[Math.floor(safeIndices.length * 0.5)]
        : Math.floor(code.split('\n').length * 0.5);
    };

    const linesA = codeA.split("\n");
    const linesB = codeB.split("\n");
    const pivotA = findSafePivot(codeA);
    const pivotB = findSafePivot(codeB);

    // Swap second halves
    const child1 = [...linesA.slice(0, pivotA), ...linesB.slice(pivotB)].join(
      "\n",
    );

    const newName = `macro_hybrid_${toolNameA.slice(0, 4)}_${toolNameB.slice(0, 4)}_${Sys.uuid().slice(0, 4)}`;
    const success = ToolForge.synthesize(
      newName,
      child1,
      `Genetic hybrid of ${toolNameA} and ${toolNameB}`,
      "macro",
    );

    if (success) {
      UI.log("SYS", `Genetic Crossover successful: Created ${newName}.`);
      return newName;
    }
    return null;
  }

  async _oldRepairTool(toolName, errorHistory) {
    const tool = ToolForge.registry.get(toolName);
    if (!tool) return "Tool not found.";

    ErrorHandler.info(
      "ToolEvolutionEngine",
      `Attempting to repair tool: ${toolName}. Error history: ${errorHistory.length} errors.`,
    );

    let newCode = tool.code;
    let modifications = 0;

    // Parse error messages and apply targeted fixes
    for (const err of errorHistory) {
      const rawMsg =
        err.message ||
        err.error ||
        (typeof err === "string" ? err : JSON.stringify(err));
      const errMsg = String(rawMsg);

      if (errMsg.includes("is not a function")) {
        const match = errMsg.match(/([a-zA-Z0-9_.]+)\s+is not a function/);
        if (match) {
          const funcName = match[1].split(".").pop();
          const objName = match[1].split(".").slice(0, -1).join(".");
          if (
            objName &&
            !newCode.includes("typeof " + objName + "." + funcName + " === 'function'")
          ) {
            // Add a type check before calling
            newCode = newCode.replace(
              new RegExp("(" + objName + "\\." + funcName + "\\s*\\()", "g"),
              "(typeof " + objName + "." + funcName + " === 'function' ? $1 : null)",
            );
            modifications++;
          } else if (!newCode.includes("try {")) {
            newCode = "// Auto-repaired: wrapped potential missing function call\ntry {\n" + newCode + "\n} catch(e) { if(e.message.includes('" + funcName + " is not a function')) return 'Error: " + funcName + " is not available.'; else throw e; }";
            modifications++;
          }
        }
      } else if (
        errMsg.includes("Cannot read properties of undefined") ||
        errMsg.includes("Cannot read properties of null") ||
        errMsg.includes("Cannot read property")
      ) {
        const match =
          errMsg.match(/reading '([^']+)'/) ||
          errMsg.match(/property '([^']+)' of undefined/);
        if (match) {
          const propName = match[1];
          const safePropName = propName.replace(/[.*+?^${()|[\]\\]/g, "\\$&");
          // Add optional chaining/null checks for the property
          if (!newCode.includes("?." + propName)) {
            newCode = newCode.replace(
              new RegExp("(\\w+)\\." + safePropName, "g"),
              "$1?." + propName,
            );
            modifications++;
          }
        }
      } else if (errMsg.includes("is not defined")) {
        const match = errMsg.match(/([a-zA-Z0-9_]+) is not defined/);
        if (match) {
          const varName = match[1];
          // Check if it's a typo of a known global or common variable
          const commonGlobals = [
            "window",
            "document",
            "console",
            "Math",
            "JSON",
            "Object",
            "Array",
            "String",
            "Number",
            "Boolean",
            "Date",
            "RegExp",
            "Error",
            "Map",
            "Set",
            "Promise",
            "SDR",
            "BitIntel",
            "Sys",
            "ToolForge",
            "VM",
            "bus",
            "UI",
          ];
          let closestMatch = null;
          let minDistance = 3; // Max Levenshtein distance for a typo

          for (const global of commonGlobals) {
            const dist = Sys.levenshtein(varName, global);
            if (dist > 0 && dist < minDistance) {
              minDistance = dist;
              closestMatch = global;
            }
          }

          if (closestMatch) {
            newCode = newCode.replace(
              new RegExp("\\b" + varName + "\\b", "g"),
              closestMatch,
            );
            modifications++;
          } else if (
            !newCode.includes("let " + varName) &&
            !newCode.includes("const " + varName) &&
            !newCode.includes("var " + varName)
          ) {
            newCode =
              "let " + varName + " = null; // Auto-repaired: defined missing variable\n" +
              newCode;
            modifications++;
          }
        }
      } else if (
        errMsg.includes("Unexpected token") ||
        errMsg.includes("Unexpected end of input")
      ) {
        // Replaces naive open/close brace counting heuristics with the dual-category 
        // Bitwise Punctuation Reasoning engine designed for structural JS grammar.
        const punctRes = bitwisePunctuationReasoning.evaluateJavaScriptPunctuation(newCode);
        if (punctRes && punctRes.text && punctRes.text !== newCode) {
          newCode = punctRes.text;
          modifications++;
        }
      } else if (errMsg.includes("Assignment to constant variable")) {
        const match = newCode.match(/const\s+([a-zA-Z0-9_]+)\s*=/g);
        if (match) {
          // Replace const with let for variables that are being reassigned
          for (const m of match) {
            const varName = m.split(/\s+/)[1];
            if (newCode.match(new RegExp("\\b" + varName + "\\s*=[^=]", "g"))) {
              newCode = newCode.replace(
                new RegExp("const\\s+" + varName + "\\s*=", "g"),
                "let " + varName + " =",
              );
              modifications++;
            }
          }
        }
      }
    }

    if (modifications > 0) {
      UI.log(
        "SYS",
        `Applied ${modifications} targeted heuristic fixes to tool ${toolName}.`,
      );
      const success = ToolForge.synthesize(
        toolName,
        newCode,
        tool.desc,
        tool.type,
      );
      if (success) {
        return `Tool ${toolName} repaired with ${modifications} modifications and re-synthesized successfully.`;
      }
    }
    return "Repair failed.";
  }


  /**
   * Abstract Syntax Tree (AST) Genetic Programming - Subtree Crossover & Mutation
   * @param {string} toolNameA Parent A
   * @param {string} toolNameB Parent B
   * @returns {string|null} Evolved recombined JS code
   */
  async evolveAST(toolNameA, toolNameB) {
    const toolA = ToolForge.registry.get(toolNameA);
    const toolB = ToolForge.registry.get(toolNameB);
    if (!toolA || !toolB || !toolA.custom || !toolB.custom) return null;

    ErrorHandler.info("ToolEvolutionEngine", `Applying AST Genetic Programming Crossover: [${toolNameA} x ${toolNameB}]`);

    // 1. Lexical Tokenization into coarse AST nodes (blocks, statements, expressions)
    const tokenize = (code) => {
      const tokens = [];
      let current = "";
      let depth = 0;
      let inString = false;
      let stringChar = '';
      
      for (let i = 0; i < code.length; i++) {
        const c = code[i];
        if (inString) {
          current += c;
          if (c === stringChar && code[i-1] !== '\\') inString = false;
        } else {
          if (c === '"' || c === "'" || c === '\`') {
            inString = true;
            stringChar = c;
            current += c;
          } else if (c === '{' || c === '(') {
            depth++;
            current += c;
          } else if (c === '}' || c === ')') {
            depth--;
            current += c;
            if (depth === 0) {
              tokens.push(current);
              current = "";
            }
          } else if (c === ';' && depth === 0) {
            current += c;
            tokens.push(current);
            current = "";
          } else {
            current += c;
          }
        }
      }
      if (current.trim()) tokens.push(current);
      return tokens;
    };

    const astA = tokenize(toolA.code);
    const astB = tokenize(toolB.code);

    if (astA.length < 2 || astB.length < 2) return null;

    // 2. Subtree Crossover (One-point crossover on token boundaries)
    const pivotA = Math.floor(RNG.next() * (astA.length - 1)) + 1;
    const pivotB = Math.floor(RNG.next() * (astB.length - 1)) + 1;

    let childAST = [
      ...astA.slice(0, pivotA),
      ...astB.slice(pivotB)
    ];

    // 3. Structural Mutation (Random statement deletion, duplication, or insertion)
    if (RNG.next() < 0.2) { // 20% mutation rate
      const mutType = RNG.next();
      const mutIdx = Math.floor(RNG.next() * childAST.length);
      if (mutType < 0.33 && childAST.length > 2) {
        // Deletion
        childAST.splice(mutIdx, 1);
      } else if (mutType < 0.66) {
        // Duplication
        childAST.splice(mutIdx, 0, childAST[mutIdx]);
      } else {
        // Insertion (random generic statement)
        const safeStmts = [
          "let _mut_tmp = Date.now();",
          "// [AST Mutation Insert]",
          "if (RNG.next() < 0.001) return null;"
        ];
        childAST.splice(mutIdx, 0, safeStmts[Math.floor(RNG.next() * safeStmts.length)]);
      }
    }

    let rawCode = childAST.join("\n").trim();
    
    // Safety Wrap
    const isAsync = toolA.code.includes("await") || toolB.code.includes("await");
    const funcSig = isAsync ? "async (args) => {" : "(args) => {";
    
    // Only wrap if it doesn't already start with an arrow function or function
    if (!rawCode.startsWith("(") && !rawCode.startsWith("async") && !rawCode.startsWith("function")) {
       rawCode = `${funcSig}\n${rawCode}\n}`;
    }

    // Force strict syntax check
    if (!this._isValidJS(rawCode)) {
       ErrorHandler.warn("ToolEvolutionEngine", "AST Crossover produced invalid syntax. Discarding mutant.");
       return null;
    }

    // Attempt registration
    const childName = `${toolNameA}_x_${toolNameB}_m${Math.floor(RNG.next()*1000)}`;
    const regRes = ToolForge.synthesize(
      childName,
      rawCode,
      `[Evolved via AST Crossover from ${toolNameA} & ${toolNameB}]`,
      "evolved"
    );

    if (regRes) {
      ErrorHandler.info("ToolEvolutionEngine", `AST Genetic Programming produced new viable tool: ${childName}`);
      return childName;
    }
    return null;
  }

  /**
   * Complete lifecycle destruction.
   */
  destroy() {
    this.reasoningEngine = null;
    this.agent = null;
    this.logicEngine = null;
  }
}
