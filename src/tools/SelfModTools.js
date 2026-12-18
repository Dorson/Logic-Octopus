import { bus } from "../bus.js";

async function postSelfModApi(endpoint, payload) {
  const response = await fetch(new URL(`./api/${endpoint}`, document.baseURI), {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    throw new Error(
      "The self-editing API is unavailable on static GitHub Pages. Run the project with its Node server (npm run dev) to patch or roll back source files."
    );
  }

  const result = await response.json();
  if (!response.ok || result.error) {
    throw new Error(result.error || `Self-editing API returned HTTP ${response.status}.`);
  }
  return result;
}

export function registerSelfModTools(forge) {
  forge._nat(
    "patch_code",
    async (args) => {
      const parts = args.split("|");
      if (parts.length < 3)
        return "Syntax: filePath | search_text | replacement_text";
      const filePath = parts[0].trim();
      const search = parts[1];
      const replace = parts[2];

      try {
        const result = await postSelfModApi("patch_code", { filePath, search, replace });
        if (result.success) {
          bus.emit("SYS_LOG", {
            type: "META",
            msg: `Self-Modification: Successfully patched ${filePath}.`,
          });
          return {
            __transactional: true,
            result: result.message,
            rollback: async () => {
              const rbResult = await postSelfModApi("rollback_code", { filePath });
              bus.emit("SYS_LOG", {
                type: "META",
                msg: `Self-Modification: Rollback for ${filePath}: ${rbResult.message || rbResult.error}`,
              });
            },
          };
        } else {
          return `Error: ${result.error}`;
        }
      } catch (e) {
        return `Fault: ${e.message}`;
      }
    },
    "Allows the agent to propose and apply edits to local JavaScript/TypeScript source files under src/ through the loopback-only Node development API. Unavailable on static GitHub Pages and production deployments. Syntax: path | search | replace",
    [
      {
        name: "filePath",
        type: "string",
        desc: "The path to the file relative to the project root",
      },
      { name: "search", type: "string", desc: "The text to find" },
      { name: "replace", type: "string", desc: "The text to replace it with" },
    ],
    null,
    null,
    "META",
  );

  forge._nat(
    "synthesize_tool",
    async (args) => {
      const parts = args.split("|");
      if (parts.length < 3)
        return "Syntax: toolName | description | javascript_code";
      const name = parts[0].trim();
      const desc = parts[1].trim();
      const code = parts.slice(2).join("|").trim();

      const success = forge.synthesize(name, code, desc, "agent_synthesized");
      if (success) {
        bus.emit("SYS_LOG", {
          type: "META",
          msg: `Self-Reflective Tool Synthesis: Created new tool [${name}].`,
        });
        return `Successfully synthesized tool: ${name}`;
      } else {
        return `Failed to synthesize tool: ${name}. Check logs for details.`;
      }
    },
    "Allows the agent to synthesize new tools from scratch using JavaScript code. Use for specialized processing or complex logic. Syntax: name | description | code",
    [
      { name: "name", type: "string", desc: "The name of the new tool" },
      { name: "description", type: "string", desc: "What the tool does" },
      {
        name: "code",
        type: "string",
        desc: "The JavaScript code for the tool",
      },
    ],
    null,
    null,
    "META",
  );
}
