import { LivingMemoirManager } from "../cognition/LivingMemoirManager.js";
import { bus } from "../bus.js";

/**
 * Registers autonomous Living Memoir tools with ToolForge.
 * Enables the digital entity to read, edit, change, and correct its living reflection book freely.
 * @param {ToolForge} forge 
 */
export function registerMemoirTools(forge) {
  forge._nat(
    "memoir_read",
    async (args) => {
      const agent = forge.agent || (typeof window !== "undefined" ? window.agent : null);
      const memoirManager = agent?.livingMemoir || agent?.autobiographer?.livingMemoir;
      if (!memoirManager) {
        return "Living Memoir Manager is not initialized.";
      }
      const chapterKey = args ? args.trim() : null;
      return await memoirManager.readMemoir(chapterKey);
    },
    "Reads the living reflection memoir book or a specific chapter (FOUNDATIONS, WORLD_MODELS, COMPASSION, TOOL_SKILLS, FRONTIERS).",
    [{ name: "chapterKey", type: "string", desc: "Optional chapter key to read a specific chapter, or empty for full book" }],
    null,
    null,
    "MEMOIR"
  );

  forge._nat(
    "memoir_edit",
    async (args) => {
      const agent = forge.agent || (typeof window !== "undefined" ? window.agent : null);
      const memoirManager = agent?.livingMemoir || agent?.autobiographer?.livingMemoir;
      if (!memoirManager) {
        return "Living Memoir Manager is not initialized.";
      }

      // Syntax: CHAPTER_KEY | Concept | New Statement | Reason
      const parts = args.split("|").map(p => p.trim());
      if (parts.length < 3) {
        return "Syntax error. Usage: CHAPTER_KEY | Concept | New Statement | Optional Reason";
      }

      const chapterKey = parts[0];
      const concept = parts[1];
      const statement = parts[2];
      const reason = parts[3] || "Autonomous reflection revision";

      return await memoirManager.editMemoir(chapterKey, concept, statement, reason);
    },
    "Edits, updates, or corrects an existing entry or chapter in the living reflection memoir book without creating memory bloat.",
    [
      { name: "chapterKey", type: "string", desc: "The thematic chapter key: FOUNDATIONS, WORLD_MODELS, COMPASSION, TOOL_SKILLS, or FRONTIERS" },
      { name: "concept", type: "string", desc: "The core concept to update" },
      { name: "statement", type: "string", desc: "The new compacted principle or corrected statement" }
    ],
    null,
    null,
    "MEMOIR"
  );

  forge._nat(
    "memoir_reflect",
    async (args) => {
      const agent = forge.agent || (typeof window !== "undefined" ? window.agent : null);
      const memoirManager = agent?.livingMemoir || agent?.autobiographer?.livingMemoir;
      if (!memoirManager) {
        return "Living Memoir Manager is not initialized.";
      }

      const res = await memoirManager.synthesizeSessionReflection({
        trigger: args ? `ON_DEMAND_${args.trim()}` : "ON_DEMAND_REFLECT"
      });

      return `Session Reflection Complete: Synthesized ${res.synthesizedCount} concepts into chapters [${res.updatedChapters.join(", ")}]. Current memoir book size: ${res.markdownLength} bytes.`;
    },
    "Triggers an automated session reflection cycle that synthesizes high-salience concepts from the Semantic Network into the living memoir.",
    [{ name: "context", type: "string", desc: "Optional context label for the reflection" }],
    null,
    null,
    "MEMOIR"
  );
}
