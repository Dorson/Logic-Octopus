import { FileExplorer as VFSUI } from "../FileExplorer.js";
import { VFS } from "../vfs.js";
import { MemoryCondenser } from "../cognition/MemoryCondenser.js";

export function registerFSTools(forge) {
  const normalizePath = (p) => {
    let path = p.trim();
    if (!path.startsWith("/")) path = "/" + path;
    const parts = path.split("/");
    const stack = [];
    for (const part of parts) {
      if (part === "" || part === ".") continue;
      if (part === "..") {
        if (stack.length > 0) stack.pop();
      } else {
        stack.push(part);
      }
    }
    return "/" + stack.join("/");
  };

  forge._nat(
    "fs_read",
    async (args) => {
      const path = normalizePath(args);
      const content = await VFS.read(path);
      if (content === null) return `File not found: ${path}`;
      return `[${path}]:\n${content}`;
    },
    "Reads the full content of a text file from the Virtual File System (VFS).",
    [{ name: "path", type: "string", desc: "The absolute path to the file" }],
    null,
    null,
    "VFS",
  );

  forge._nat(
    "fs_write",
    async (args) => {
      const parts = args.split("|");
      if (parts.length < 2) return "Syntax: /path/to/file.txt | content";
      const path = normalizePath(parts[0]);
      const content = parts.slice(1).join("|").trim();

      const prevContent = await VFS.read(path);

      await VFS.write(path, content, {
        origin: "self",
        generatedBySelf: true,
        isScratchpad: path.includes("scratch") || path.includes("tmp"),
      });
      if (VFSUI) VFSUI.renderTree();

      return {
        __transactional: true,
        result: `Successfully wrote ${content.length} bytes to ${path}`,
        rollback: async () => {
          if (prevContent !== null) {
            await VFS.write(path, prevContent);
          } else {
            await VFS.delete(path);
          }
          if (VFSUI) VFSUI.renderTree();
        },
      };
    },
    "Writes or overwrites a text file in the Virtual File System (VFS).",
    [
      { name: "path", type: "string", desc: "The absolute path to the file" },
      { name: "content", type: "string", desc: "The content to write" },
    ],
    null,
    null,
    "VFS",
  );

  forge._nat(
    "fs_append",
    async (args) => {
      const parts = args.split("|");
      if (parts.length < 2) return "Syntax: /path/to/file.txt | content";
      const path = normalizePath(parts[0]);
      const content = parts.slice(1).join("|").trim();

      const prevContent = await VFS.read(path);

      await VFS.append(path, content + "\n", {
        origin: "self",
        generatedBySelf: true,
        isScratchpad: path.includes("scratch") || path.includes("tmp"),
      });
      if (VFSUI) VFSUI.renderTree();

      return {
        __transactional: true,
        result: `Successfully appended ${content.length} bytes to ${path}`,
        rollback: async () => {
          if (prevContent !== null) {
            await VFS.write(path, prevContent);
          } else {
            await VFS.delete(path);
          }
          if (VFSUI) VFSUI.renderTree();
        },
      };
    },
    "Appends text to the end of an existing file in the Virtual File System (VFS).",
    [
      { name: "path", type: "string", desc: "The absolute path to the file" },
      { name: "content", type: "string", desc: "The content to append" },
    ],
    null,
    null,
    "VFS",
  );

  forge._nat(
    "text_summarize",
    async (args) => {
      const input = (typeof args === "string" ? args : String(args || "")).trim();
      if (!input) return "Error: Provide text to summarize.";

      // Bound the extractive pass so an accidental large tool result cannot
      // monopolize the browser's main thread or allocate unbounded SDRs.
      const boundedInput = input.slice(0, 12000);
      const sentenceMatches = boundedInput.match(/[^.!?]+[.!?]+/g) || [];
      const rawSentences = sentenceMatches.length > 0
        ? sentenceMatches
        : boundedInput.split(/\n+/);
      const sentences = rawSentences
        .map(sentence => sentence.replace(/^\s*[-*•]\s*/, "").trim())
        .filter(sentence => sentence.length > 10)
        .slice(0, 80);
      if (sentences.length === 0) return "Error: No usable sentences to summarize.";

      const scored = sentences.map(sentence => ({
        s: sentence,
        score: MemoryCondenser.scoreSentence(sentence),
      }));
      return MemoryCondenser.generateSummaryFromScored(
        scored,
        "TASK SUMMARY",
        sentences.length
      );
    },
    "Creates a bounded extractive summary from text using the existing memory salience and diversity scorer.",
    [{ name: "text", type: "string", desc: "The source text to summarize" }],
    null,
    null,
    "TEXT",
  );

  forge._nat(
    "fs_list",
    (args) => {
      try {
        const pathArg = typeof args === "string" ? args : (args ? String(args) : "");
        const prefix = normalizePath(pathArg);
        const files = VFS.list(prefix);
        if (!files || files.length === 0)
          return `No files found matching prefix: ${prefix}`;
        return `Files in VFS (${prefix}):\n${files.join("\n")}`;
      } catch (e) {
        return `Error listing files in VFS: ${e.message}`;
      }
    },
    "Lists all files in the Virtual File System (VFS) matching a directory prefix.",
    [
      {
        name: "prefix",
        type: "string",
        desc: "The directory prefix to list (e.g., /)",
      },
    ],
    null,
    null,
    "VFS",
  );

  forge._nat(
    "fs_scan_chunk",
    async (args) => {
      const parts = args.split("|");
      if (parts.length < 3)
        return "Syntax: /path/to/file.txt | startLine | endLine";
      const path = normalizePath(parts[0]);
      const startLine = parseInt(parts[1], 10);
      const endLine = parseInt(parts[2], 10);

      if (isNaN(startLine) || isNaN(endLine) || startLine > endLine || startLine < 1) {
        return "Invalid line range.";
      }

      const content = await VFS.read(path);
      if (content === null) return `File not found: ${path}`;

      const lines = content.split("\n");
      if (startLine > lines.length) return `Start line ${startLine} exceeds file length ${lines.length}.`;
      
      const chunk = lines.slice(startLine - 1, endLine).join("\n");
      
      if (window.DataIngestor) {
        window.DataIngestor.addFile(`${path}_chunk_${startLine}_${endLine}`, chunk, { path, isChunk: true, origin: "on-demand" });
        return `Successfully scanned and queued lines ${startLine}-${endLine} of ${path} for deep semantic ingestion.\n\nContent:\n${chunk}`;
      } else {
         return `Content:\n${chunk}`;
      }
    },
    "Scans a specific line range (chunk) of a file on demand and queues it for deep semantic ingestion.",
    [
      { name: "path", type: "string", desc: "The absolute path to the file" },
      { name: "startLine", type: "number", desc: "The starting line number (1-indexed)" },
      { name: "endLine", type: "number", desc: "The ending line number (inclusive)" }
    ],
    null,
    null,
    "VFS"
  );

  forge._nat(
    "fs_search",
    async (args) => {
      const query = args.trim();
      if (query.length < 3)
        return "Search query must be at least 3 characters.";
      const results = await VFS.search(query);
      if (results.length === 0)
        return `No matches found for "${query}" in VFS.`;
      return (
        `VFS Search Results for "${query}":\n` +
        results.map((r) => `- [${r.path}]: "${r.snippet}"`).join("\n")
      );
    },
    "Computationally efficient plain-text search across all files in the Virtual File System (VFS). Returns snippets.",
    [{ name: "query", type: "string", desc: "The text to search for" }],
    null,
    null,
    "VFS",
  );

  forge._nat(
    "fs_summarize",
    async (args) => {
      return await MemoryCondenser.condense();
    },
    "Triggers the hierarchical memory condensation process, merging daily logs into weekly summaries.",
    [],
    null,
    null,
    "VFS",
  );

  forge._nat(
    "fs_compact_scratchpad",
    async (args) => {
      return await MemoryCondenser.compactScratchpad();
    },
    "Triggers the compaction of the cognitive scratchpad, moving summarized insights to long-term memory.",
    [],
    null,
    null,
    "VFS",
  );

  forge._nat(
    "memory_recall",
    async (args) => {
      const query = args.trim();
      if (query.length < 3)
        return "Search query must be at least 3 characters.";
      const results = await VFS.search(query);
      const memoryResults = results.filter((r) =>
        r.path.startsWith("/memory/"),
      );
      if (memoryResults.length === 0)
        return `No natural language memories found for "${query}".`;
      return (
        `Recalled Memories for "${query}":\n` +
        memoryResults.map((r) => `- [${r.path}]: "${r.snippet}"`).join("\n")
      );
    },
    "Recalls past natural language memories and experiences from the episodic memory logs stored in the VFS.",
    [{ name: "query", type: "string", desc: "The concept or event to recall" }],
    null,
    null,
    "VFS",
  );

  forge._nat(
    "memory_record",
    async (args) => {
      try {
        let content = typeof args === "string" ? args.trim() : "";
        if (!content || content.length < 3) {
          let activeGoal = forge.agent?.metaprocess?.goalManager?.getCurrentGoal?.();
          content = activeGoal
            ? `Autonomous reflection on active goal: ${activeGoal.desc}`
            : `Routine episodic reflection at timestamp ${new Date().toISOString()}`;
        }
        const date = new Date().toISOString().split("T")[0];
        const path = `/memory/logs_${date}.txt`;
        const time = new Date().toLocaleTimeString();
        const entry = `At ${time}, I recorded: ${content}.\n`;

        const prevContent = await VFS.read(path);

        await VFS.append(path, entry, {
          origin: "self",
          generatedBySelf: true,
          isScratchpad: false,
        });
        if (VFSUI) VFSUI.renderTree();

        return {
          __transactional: true,
          result: `Successfully recorded natural language memory to ${path}`,
          rollback: async () => {
            if (prevContent !== null) {
              await VFS.write(path, prevContent);
            } else {
              await VFS.delete(path);
            }
            if (VFSUI) VFSUI.renderTree();
          },
        };
      } catch (err) {
        return `Memory Record Error: ${err.message}`;
      }
    },
    "Explicitly records a new natural language memory or insight into the episodic memory log.",
    [
      {
        name: "content",
        type: "string",
        desc: "The natural language memory to record",
      },
    ],
    null,
    null,
    "VFS",
  );
}
