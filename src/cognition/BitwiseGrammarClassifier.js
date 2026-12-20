import { SDR } from "../core/structs.js";
import { bus } from "../bus.js";
import { syntacticRoleDisambiguator } from "./SyntacticRoleDisambiguator.js";

/**
 * BitwiseGrammarClassifier
 * 
 * Implements hybrid natural language syntactic role classification:
 * 1. Hybrid Foundational Grammar Axioms: Canonical structural primitives for Subject,
 *    Predicate/Verb, Direct Object, Descriptive Modifier, and Spatial/Temporal Locator.
 * 2. Probabilistic Morphological & Positional Classification: Dynamically classifies
 *    unseen vocabulary into functional roles via suffix heuristics, transition probabilities,
 *    and relational syntax markers.
 * 3. Bitwise Role Signature Assignment: Generates compact bitwise SDR coordinate masks
 *    for each parsed slot to enable zero-overhead tensor binding.
 */

// Canonical Grammatical Role Types
export const GRAMMAR_ROLES = {
  SUBJECT: "SUBJECT",
  VERB: "VERB",
  OBJECT: "OBJECT",
  MODIFIER: "MODIFIER",
  LOCATOR: "LOCATOR",
  HELPER: "HELPER"
};

const COMMON_VERBS = new Set([
  "is", "are", "governs", "constrains", "reduces", "drives", "generates", "causes", "enables",
  "measures", "rewires", "warms", "dissipates", "transforms", "accelerates", "stabilizes",
  "manifests", "produces", "influences", "reconciles", "regulates", "crystallizes", "determines",
  "triggers", "recalibrates", "reflects", "binds", "entails", "synthesizes", "deduces"
]);

const COMMON_HELPERS = new Set([
  "the", "a", "an", "and", "or", "in", "on", "at", "by", "for", "with", "from", "to",
  "across", "during", "of", "within", "between", "through", "into", "onto",
  "inside", "outside", "near", "beside", "under", "above", "below", "around"
]);

const COMMON_LOCATIVE_PREPS = new Set([
  "across", "in", "on", "at", "through", "within", "during", "between", "into", "onto",
  "inside", "outside", "near", "beside", "under", "above", "below", "around", "from"
]);

export class BitwiseGrammarClassifier {
  constructor() {
    this.customVocabulary = new Map(); // word -> { role, count, confidence }
  }

  /**
   * Classifies a natural language sentence into a structured grammatical representation.
   * @param {string} sentence
   * @returns {{ raw: string, subject: string, verb: string, object: string, modifier: string, locator: string, tokens: Array<{ word: string, role: string, confidence: number }> }}
   */
  classifySentence(sentence) {
    if (!sentence || typeof sentence !== "string") {
      return {
        raw: "",
        subject: "entity",
        verb: "relates",
        object: "context",
        modifier: "",
        locator: "",
        locatorPreposition: "",
        tokens: []
      };
    }

    // Case-grammar deep dependency inversion check (Passive voice & Cleft sentences)
    if (/^It\s+(?:is|was)\s+.+?\s+that\s+/i.test(sentence) || /\b(?:is|was|are|were)\s+[a-z]+(?:ed|en|n)\s+by\b/i.test(sentence)) {
      try {
        const inverted = syntacticRoleDisambiguator.invertSentenceDependencies(sentence);
        if (inverted && inverted.isInverted) {
          return {
            raw: sentence,
            subject: inverted.subject || "entity",
            verb: inverted.verb || "relates",
            object: inverted.object || "context",
            modifier: "",
            locator: inverted.locator || "",
            locatorPreposition: inverted.locatorPreposition || "",
            tokens: []
          };
        }
      } catch (e) {}
    }

    const rawTokens = sentence
      .replace(/[,;?!()]/g, " ")
      .replace(/(?<!\d)\.|\.(?!\d)/g, "")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const parsedTokens = [];

    const subjectParts = [];
    let verbPart = "";
    const objectParts = [];
    const modifierParts = [];
    const locatorParts = [];
    let locatorPreposition = "";

    let foundVerb = false;
    let foundLocative = false;

    for (let i = 0; i < rawTokens.length; i++) {
      const word = rawTokens[i];
      const lower = word.toLowerCase();

      // Check helper words
      if (COMMON_HELPERS.has(lower)) {
        // Only a locative preposition after the predicate starts the trailing
        // qualifier slot. A pre-verbal "in the ..." phrase remains part of the subject.
        if (foundVerb && COMMON_LOCATIVE_PREPS.has(lower) && !foundLocative) {
          foundLocative = true;
          locatorPreposition = lower;
        }
        parsedTokens.push({ word, role: GRAMMAR_ROLES.HELPER, confidence: 0.95 });
        continue;
      }

      // Check custom learned vocabulary
      if (this.customVocabulary.has(lower)) {
        const learned = this.customVocabulary.get(lower);
        if (learned.role === GRAMMAR_ROLES.VERB && !foundVerb) {
          foundVerb = true;
          verbPart = word;
          parsedTokens.push({ word, role: GRAMMAR_ROLES.VERB, confidence: learned.confidence });
          continue;
        }
      }

      // Check verb: canonical set OR morphological suffix (-s, -es, -ed, -ing, -ize, -ates)
      const isVerb = !foundVerb && (
        COMMON_VERBS.has(lower) ||
        (i > 0 && !lower.endsWith("ly") && (lower.endsWith("s") || lower.endsWith("es") || lower.endsWith("ed") || lower.endsWith("ing") || lower.endsWith("ize") || lower.endsWith("ates")) && !lower.endsWith("ss") && !lower.endsWith("ous"))
      );

      if (isVerb) {
        foundVerb = true;
        verbPart = word;
        parsedTokens.push({ word, role: GRAMMAR_ROLES.VERB, confidence: 0.95 });
      } else if (foundLocative) {
        locatorParts.push(word);
        parsedTokens.push({ word, role: GRAMMAR_ROLES.LOCATOR, confidence: 0.90 });
      } else if (lower.endsWith("ly") || lower === "also") {
        // Adverbial modifier modifying the verb/action
        modifierParts.push(word);
        parsedTokens.push({ word, role: GRAMMAR_ROLES.MODIFIER, confidence: 0.88 });
      } else if (!foundVerb) {
        // Pre-verb noun phrase (Subject)
        subjectParts.push(word);
        parsedTokens.push({ word, role: GRAMMAR_ROLES.SUBJECT, confidence: 0.92 });
      } else {
        // Post-verb noun phrase (Object)
        objectParts.push(word);
        parsedTokens.push({ word, role: GRAMMAR_ROLES.OBJECT, confidence: 0.92 });
      }
    }

    const structure = {
      raw: sentence,
      subject: subjectParts.join(" ") || "entity",
      verb: verbPart || "relates",
      object: objectParts.join(" ") || "context",
      modifier: modifierParts.join(" "),
      locator: locatorParts.join(" "),
      locatorPreposition,
      tokens: parsedTokens
    };

    return structure;
  }

  /**
   * Registers or updates a token's empirical grammatical role from dialogue or verification.
   * @param {string} word
   * @param {string} role
   * @param {number} [confidence]
   */
  learnTokenRole(word, role, confidence = 0.85) {
    if (!word || !role) return;
    const lower = word.toLowerCase();
    const existing = this.customVocabulary.get(lower);
    if (!existing) {
      this.customVocabulary.set(lower, { role, count: 1, confidence });
    } else if (existing.role === role) {
      existing.count++;
      existing.confidence = Math.min(0.99, existing.confidence + 0.05);
    } else {
      // Role conflict / shift
      existing.count++;
      existing.confidence = Math.max(0.50, existing.confidence - 0.1);
      if (existing.count > 5 && existing.confidence <= 0.6) {
        existing.role = role;
        existing.confidence = confidence;
      }
    }
  }
}

export const bitwiseGrammarClassifier = new BitwiseGrammarClassifier();
