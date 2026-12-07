import { SDR } from "../structs.js";
import { Bitwise, Sys } from "../utils.js";
import { BitIntel } from "../BitIntel.js";

/**
 * BitwisePunctuationReasoning.js
 * Implements a dual-category (Natural Language & JavaScript) punctuation reasoning engine.
 * Uses bitwise SDR rule clouds and probability clouds to compute structural clause boundaries,
 * statement terminations, and bracket/delimiter balances via bitwise operations.
 */

export const PUNCT_CATEGORY = {
  NATURAL_LANGUAGE: "NATURAL_LANGUAGE",
  JAVASCRIPT: "JAVASCRIPT",
};

export class BitwisePunctuationReasoning {
  constructor() {
    this.nlRulesSDR = SDR.simHash("NL_PUNCTUATION_RULES");
    this.jsRulesSDR = SDR.simHash("JS_PUNCTUATION_RULES");

    // Natural Language Trigger Sets
    this.nlInterrogatives = new Set([
      "what", "why", "how", "who", "whom", "whose", "where", "when",
      "which", "is", "are", "was", "were", "can", "could", "would",
      "should", "will", "do", "does", "did", "have", "has", "had", "am"
    ]);

    this.nlSubordinators = new Set([
      "when", "if", "although", "because", "while", "given", "since",
      "unless", "until", "whereas", "wherever", "provided", "assuming",
      "before", "after", "though", "even"
    ]);

    this.nlConjunctions = new Set([
      "and", "but", "or", "nor", "yet", "so"
    ]);

    this.nlTransitionals = new Set([
      "however", "therefore", "consequently", "moreover", "furthermore",
      "nevertheless", "accordingly", "specifically", "meanwhile", "thus"
    ]);

    // JavaScript Keywords & Delimiters
    this.jsStatementStarters = new Set([
      "const", "let", "var", "return", "throw", "import", "export",
      "yield", "break", "continue", "debugger"
    ]);

    this.jsBlockStarters = new Set([
      "if", "for", "while", "switch", "try", "catch", "finally",
      "class", "function", "else", "do"
    ]);
  }

  /**
   * Main entry point to apply bitwise punctuation reasoning.
   * @param {string} text Input text or code snippet
   * @param {string} category PUNCT_CATEGORY.NATURAL_LANGUAGE | PUNCT_CATEGORY.JAVASCRIPT
   * @param {Object} [context] Optional parameters
   * @returns {Object} { text: string, confidenceScore: number, bitwiseCloud: SDR }
   */
  reasonPunctuation(text, category = PUNCT_CATEGORY.NATURAL_LANGUAGE, context = {}) {
    if (!text || typeof text !== "string") {
      return { text: text || "", confidenceScore: 1.0, bitwiseCloud: new SDR() };
    }

    if (category === PUNCT_CATEGORY.JAVASCRIPT) {
      return this.evaluateJavaScriptPunctuation(text, context);
    }

    return this.evaluateNaturalLanguagePunctuation(text, context);
  }

  /**
   * Natural Language Punctuation Reasoning using Bitwise Probability Clouds.
   * Partitions multi-sentence inputs cleanly so terminal cadence (? / . / !),
   * introductory subordinator pauses, and coordinate conjunction commas operate per sentence.
   * @param {string} sentence 
   * @param {Object} [context] 
   * @returns {Object}
   */
  evaluateNaturalLanguagePunctuation(sentence, context = {}) {
    let raw = sentence.trim();
    if (raw.length === 0) {
      return { text: "", confidenceScore: 1.0, bitwiseCloud: new SDR() };
    }

    // Protect numeric decimals and common abbreviations before sentence segmentation
    const dotProtected = [];
    const protectDot = (m) => {
      const idx = dotProtected.length;
      dotProtected.push(m);
      return `__PDOT_${idx}__`;
    };
    let shielded = raw
      .replace(/\b(?:e\.g|i\.e|etc|vs|Dr|Prof|Fig|Eq|Sec)\./gi, protectDot)
      .replace(/(\d)\.(\d)/g, (_, a, b) => `${a}__NUMDOT__${b}`);

    // Segment into individual sentences preserving original trailing terminator per sentence
    const segments = [];
    const segRe = /([^.?!]+)([.?!]+)?(?=\s+|$)/g;
    let match;
    while ((match = segRe.exec(shielded)) !== null) {
      const body = (match[1] || "").trim();
      const mark = (match[2] || "").charAt(0);
      if (body.length > 0) {
        segments.push({ body, origMark: mark });
      }
    }
    if (segments.length === 0) {
      segments.push({ body: shielded.replace(/[.?!]+$/, "").trim(), origMark: "" });
    }

    // Overall bitwise context cloud
    const contextSDR = BitIntel ? BitIntel.encode(raw) : SDR.simHash(raw);
    const bitwiseCloud = new SDR();
    for (let i = 0; i < 8; i++) {
      bitwiseCloud.b[i] = contextSDR.b[i] | this.nlRulesSDR.b[i];
    }
    const activeBits = Bitwise.popcount(bitwiseCloud.b);
    const probabilityVector = activeBits / 256.0;

    const realizedSentences = [];
    for (let sIdx = 0; sIdx < segments.length; sIdx++) {
      const { body, origMark } = segments[sIdx];
      const tokens = body.split(/\s+/).filter(Boolean);
      if (tokens.length === 0) continue;

      const firstTokenLower = tokens[0].replace(/[^a-zA-Z]/g, "").toLowerCase();
      const secondTokenLower = tokens[1] ? tokens[1].replace(/[^a-zA-Z]/g, "").toLowerCase() : "";
      const hasSubordinatorIntro = this.nlSubordinators.has(firstTokenLower);
      const isWhenWhereWhichQuestion =
        (firstTokenLower === "when" || firstTokenLower === "where" || firstTokenLower === "which") &&
        ["is", "are", "was", "were", "do", "does", "did", "can", "could", "would", "should", "will", "has", "have", "had"].includes(secondTokenLower);
      const isDirectQuestionLead =
        (this.nlInterrogatives.has(firstTokenLower) &&
          firstTokenLower !== "when" &&
          firstTokenLower !== "where" &&
          firstTokenLower !== "which") ||
        isWhenWhereWhichQuestion ||
        /^(can|could|would|will|is|are|was|were|do|does|did|how|what|why|who)\s/i.test(body);

      const isInterrogative =
        origMark === "?" ||
        (!hasSubordinatorIntro && isDirectQuestionLead) ||
        isWhenWhereWhichQuestion;
      const isExclamatory =
        !isInterrogative &&
        (origMark === "!" ||
          context.force === "exclamatory" ||
          /^(wow|hooray|amazing|incredible|halt|stop)\b/i.test(firstTokenLower));

      const processed = [];
      let introCommaInserted = tokens.slice(0, 9).some((tok) => tok.endsWith(","));
      const nonBoundaryTrailing = new Set([
        "the", "a", "an", "this", "that", "these", "those", "its", "their", "our", "my", "your",
        "in", "on", "at", "of", "for", "to", "from", "with", "by", "as", "into", "via", "across", "within", "through"
      ]);

      const clauseStartMarkers = new Set([
        "the", "a", "an", "it", "they", "we", "this", "that", "these", "those", "each", "every", "such", "there"
      ]);

      for (let i = 0; i < tokens.length; i++) {
        let t = tokens[i];
        const cleanToken = t.replace(/[^a-zA-Z0-9_-]/g, "").toLowerCase();

        // Check for introductory subordinator clause boundary (e.g. "When X rises, the Y follows")
        if (hasSubordinatorIntro && !isInterrogative && !introCommaInserted && i >= 2 && i <= 7 && !nonBoundaryTrailing.has(cleanToken)) {
          const nextToken = tokens[i + 1] ? tokens[i + 1].replace(/[^a-zA-Z]/g, "").toLowerCase() : "";
          if (nextToken && !this.nlConjunctions.has(nextToken) && !t.endsWith(",") && !t.endsWith(".")) {
            const boundarySDR = SDR.simHash(`BOUNDARY_${t}_${nextToken}`);
            const overlap = Bitwise.popcountAnd(bitwiseCloud.b, boundarySDR.b);
            if (clauseStartMarkers.has(nextToken) && (overlap >= 1 || i >= 2)) {
              t = t + ",";
              introCommaInserted = true;
            }
            SDR.release(boundarySDR);
          }
        }

        // Check for Transitional Adverbs (e.g. "however," "therefore,")
        if (this.nlTransitionals.has(cleanToken) && i === 0 && !t.endsWith(",")) {
          t = t + ",";
        }

        // Check for Coordinate Conjunctions connecting independent clauses
        if (i > 2 && i < tokens.length - 2 && this.nlConjunctions.has(cleanToken)) {
          const prevToken = processed[processed.length - 1] || "";
          if (!prevToken.endsWith(",") && !prevToken.endsWith(";") && !prevToken.endsWith(".")) {
            const postTokens = tokens.slice(i + 1, i + 5).map(tok => tok.replace(/[^a-zA-Z]/g, "").toLowerCase());
            const hasClausalSubject = postTokens.some(tok => ["it", "they", "we", "this", "these", "which", "he", "she", "there"].includes(tok));
            const hasFiniteVerb = postTokens.some(tok => [
              "is", "are", "was", "were", "will", "can", "could", "would", "does", "do", "did",
              "has", "have", "provides", "generates", "establishes", "modulates", "transforms", "drives", "links", "connects", "stabilizes", "reduces"
            ].includes(tok));

            if (i >= 4 && (hasClausalSubject || hasFiniteVerb)) {
              processed[processed.length - 1] = prevToken + ",";
            }
          }
        }

        processed.push(t);
      }

      let sRes = processed.join(" ");
      // Sanitize spacing & malformed clause boundaries inside this sentence
      sRes = sRes.replace(/\s+([,.;?!:])/g, "$1");
      sRes = sRes.replace(/,\s*,+/g, ",");
      sRes = sRes.replace(/;\s*;+/g, ";");
      sRes = sRes.replace(/[,;:]\s*([.?!]*)$/g, "$1");
      sRes = sRes.replace(/\b(that|which|who|whom|whose),\s+(?!(?:however|therefore|moreover|consequently|meanwhile|indeed|for|in|when|if|although|while)\b)/gi, "$1 ");
      sRes = sRes.replace(/[,.;?!:]+$/, "");

      if (isInterrogative) {
        sRes += "?";
      } else if (isExclamatory) {
        sRes += "!";
      } else {
        sRes += ".";
      }

      sRes = sRes.charAt(0).toUpperCase() + sRes.slice(1);
      realizedSentences.push(sRes);
    }

    let result = realizedSentences.join(" ");
    result = result
      .replace(/__NUMDOT__/g, ".")
      .replace(/__PDOT_(\d+)__/g, (_, idx) => dotProtected[Number(idx)] || ".");

    if (contextSDR && !BitIntel) {
      SDR.release(contextSDR);
    }

    return {
      text: result,
      confidenceScore: Math.min(1.0, 0.7 + probabilityVector * 0.3),
      bitwiseCloud,
    };
  }

  /**
   * JavaScript Code Punctuation Reasoning using Bitwise Probability Clouds & Syntax Rules.
   * Handles statement termination semicolons, bracket balancing, parameter/object commas, and template literal delimiters.
   * @param {string} code JS code or snippet
   * @param {Object} [context] 
   * @returns {Object}
   */
  evaluateJavaScriptPunctuation(code, context = {}) {
    let raw = code.trim();
    if (raw.length === 0) {
      return { text: "", confidenceScore: 1.0, bitwiseCloud: new SDR() };
    }

    const contextSDR = BitIntel ? BitIntel.encode(raw) : SDR.simHash(raw);
    const bitwiseCloud = new SDR();

    for (let i = 0; i < 8; i++) {
      bitwiseCloud.b[i] = contextSDR.b[i] | this.jsRulesSDR.b[i];
    }

    // 1. Bracket & Delimiter Balance Stack
    const stack = [];
    const lines = raw.split("\n");
    const processedLines = [];

    for (let l = 0; l < lines.length; l++) {
      let line = lines[l].trim();
      if (line.length === 0) {
        processedLines.push("");
        continue;
      }

      // Track delimiter stack for the line
      for (let c = 0; c < line.length; c++) {
        const char = line[c];
        if (char === "(" || char === "{" || char === "[") {
          stack.push(char);
        } else if (char === ")" || char === "}" || char === "]") {
          if (stack.length > 0) {
            const top = stack[stack.length - 1];
            if ((char === ")" && top === "(") || (char === "}" && top === "{") || (char === "]" && top === "[")) {
              stack.pop();
            }
          }
        }
      }

      // Check statement termination semicolon rule
      const endsWithOpOrBlock = /[{}()\[\],;:=+\-*\/%&|^><?]\s*$/.test(line) ||
        /\b(if|for|while|switch|try|catch|finally|class|function)\b/.test(line) ||
        /=>\s*$/.test(line);

      const startsWithControl = /^(if|for|while|switch|case|default|class|function|try|catch|finally)\b/.test(line);

      // If line is a complete expression/statement and lacks a trailing semicolon or block starter
      if (!endsWithOpOrBlock && !startsWithControl) {
        line += ";";
      }

      processedLines.push(line);
    }

    // 2. Repair Unmatched Closing Brackets
    let codeResult = processedLines.join("\n");
    while (stack.length > 0) {
      const unclosed = stack.pop();
      if (unclosed === "(") codeResult += ")";
      else if (unclosed === "{") codeResult += "\n}";
      else if (unclosed === "[") codeResult += "]";
    }

    // 3. Normalize Comma and Semicolon Spacing in JS
    codeResult = codeResult.replace(/\s+;/g, ";");
    codeResult = codeResult.replace(/;+/g, ";");
    codeResult = codeResult.replace(/\s+,/g, ",");

    if (contextSDR && !BitIntel) {
      SDR.release(contextSDR);
    }

    return {
      text: codeResult,
      confidenceScore: 0.95,
      bitwiseCloud,
    };
  }

  destroy() {
    if (this.nlRulesSDR) {
      SDR.release(this.nlRulesSDR);
      this.nlRulesSDR = null;
    }
    if (this.jsRulesSDR) {
      SDR.release(this.jsRulesSDR);
      this.jsRulesSDR = null;
    }
  }
}

export const bitwisePunctuationReasoning = new BitwisePunctuationReasoning();
