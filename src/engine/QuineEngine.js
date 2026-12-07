import { Sys } from "../utils.js";
import { SDR } from "../structs.js";
import { BitIntel } from "../BitIntel.js";
import { ToolForge } from "../ToolForge.js";
import { bus } from "../bus.js";

const UI = {
  log: (type, msg) => bus.emit("SYS_LOG", { type, msg }),
};

export const QuineEngine = {
  _resolvePath(currentPath, importPath) {
    if (!importPath.startsWith(".")) return importPath;
    const parts = currentPath.split("/");
    parts.pop(); // remove filename
    const importParts = importPath.split("/");
    for (const p of importParts) {
      if (p === ".") continue;
      if (p === "..") parts.pop();
      else parts.push(p);
    }
    return parts.join("/");
  },
  async crawl(startFile) {
    const visited = new Set();
    const queue = [startFile]; let head = 0;
    const contents = {};
    let iters = 0;
    while (head < queue.length && iters++ < 5000) {
      const file = queue[head++];
      if (visited.has(file)) continue;
      visited.add(file);
      try {
        const text = await fetch("./" + file).then((r) => r.text());
        contents["./" + file] = text;
        const importRegex = /(?:import|from)\s+['"]([^'"]+)['"]/g;
        let match;
        while ((match = importRegex.exec(text)) !== null) {
          let importPath = match[1];
          if (importPath.startsWith(".")) {
            const resolved = this._resolvePath(file, importPath);
            queue.push(resolved);
          }
        }
        const dynamicImportRegex = /import\(['"]([^'"]+)['"]\)/g;
        while ((match = dynamicImportRegex.exec(text)) !== null) {
          let importPath = match[1];
          if (importPath.startsWith(".")) {
            const resolved = this._resolvePath(file, importPath);
            queue.push(resolved);
          }
        }
      } catch (e) {}
    }
    return contents;
  },
  async downloadStandaloneApp(agent, topic = null) {
    UI.log(
      "SYS",
      `Compiling standalone knowledge-base${topic ? " for topic: " + topic : ""}…`,
    );

    let axioms;
    if (topic) {
      const sdr = SDR.simHash(topic);
      const relevant = BitIntel.findNeighbors({ sdr }, agent.graph.nodes, 40);
      SDR.release(sdr);
      const relIds = new Set(relevant.map((r) => r.id));
      const frontier = new Set(relIds);
      for (const id of relIds) {
        const n = agent.graph.nodes.get(id);
        if (n && n.oIds) n.oIds.forEach((oid) => frontier.add(oid));
      }
      axioms = [...frontier]
        .map((id) => agent.graph.nodes.get(id))
        .filter(Boolean)
        .map((n) => ({
          id: n.id,
          lbl: n.lbl,
          sdrArr: Array.from(n.sdr.b),
          blf: n.blf,
          oIds: n.oIds || [],
          oNames: n.oNames || [],
          oRels: n.oRels || [],
        }));

      if (axioms.length < 10) {
        UI.log(
          "ERR",
          `Download failed: Insufficient knowledge for topic [${topic}].`,
        );
        return;
      }
    } else {
      axioms = [];
      let iter = 0;
      for (const n of agent.graph.nodes.values()) {
        if (n.cmsH1 === undefined) {
          n.cmsH1 = Sys.murmur32(n.lbl, 0x1337);
          n.cmsH2 = Sys.murmur32(n.lbl, 0xbabe);
        }
        if (n.blf > 0.3 || BitIntel.cms.queryHashes(n.cmsH1, n.cmsH2) > 3) {
          axioms.push({
            id: n.id,
            lbl: n.lbl,
            sdrArr: Array.from(n.sdr.b),
            blf: n.blf,
            oIds: n.oIds || [],
            oNames: n.oNames || [],
            oRels: n.oRels || [],
          });
        }
        if (++iter % 1000 === 0) await Sys.yield();
      }
    }

    const tools = [...ToolForge.registry.entries()]
      .filter((t) => t[1].custom || t[1].type === "uri")
      .map((t) => ({
        name: t[0],
        code: t[1].code,
        type: t[1].type,
        desc: t[1].desc,
      }));
    const payload = {
      generation: agent.generation,
      timestamp: Date.now(),
      nodes: axioms,
      tools,
      mutations: agent.mutations,
      fitness: agent.fitness,
      parentId: agent.swarm.peerId,
      topic,
    };
    const b64 = await Sys.compressString(JSON.stringify(payload));

    try {
      const [originalHtml, originalCss] = await Promise.all([
        fetch("./index.html").then((r) => r.text()),
        fetch("./index.css").then((r) => r.text()),
      ]);

      // Crawl source files starting from main.js
      const jsContents = await this.crawl("src/main.js");

      let html = originalHtml;

      // Inline CSS
      html = html.replace(
        /<link rel="stylesheet" href=".\/index.css[^>]*>/i,
        `<style>${originalCss}</style>`,
      );

      // Inject Memory
      html = html.replace(
        /<script id="genetic-memory"[^>]*>[\s\S]*?<\/script>/i,
        `<script id="genetic-memory" type="application/json">"${b64}"</script>`,
      );

      // Inject JS Bundle and Bootloader
      const bundleJson = JSON.stringify(jsContents);
      const bootloader = `
<script>
(function() {
    const bundle = ${bundleJson};
    const blobs = {};
    const base = window.location.href;
    
    function resolvePath(currentPath, importPath) {
        if (!importPath.startsWith('.')) return importPath;
        const parts = currentPath.split('/');
        parts.pop(); // remove filename
        const importParts = importPath.split('/');
        for (const p of importParts) {
            if (p === '.') continue;
            if (p === '..') parts.pop();
            else parts.push(p);
        }
        return parts.join('/');
    }

    // Rewrite imports to be absolute URLs so they can be intercepted by the import map
    for (const path in bundle) {
        let code = bundle[path];
        code = code.replace(/(?:import|from)\\s+['"]([^'"]+)['"]/g, (match, importPath) => {
            if (!importPath.startsWith('.')) return match;
            let resolved = resolvePath(path, importPath);
            try {
                let absUrl = new URL(resolved, base).href;
                return match.replace(importPath, absUrl);
            } catch(e) {
                return match;
            }
        });
        // Also handle dynamic imports
        code = code.replace(/import\\(['"]([^'"]+)['"]\\)/g, (match, p1, importPath) => {
            if (!importPath.startsWith('.')) return match;
            let resolved = resolvePath(path, importPath);
            try {
                let absUrl = new URL(resolved, base).href;
                return match.replace(importPath, absUrl);
            } catch(e) {
                return match;
            }
        });
        
        blobs[path] = URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
    }
    
    const importMap = { imports: {} };
    
    for (const path in blobs) {
        try {
            const absUrl = new URL(path, base).href;
            importMap.imports[absUrl] = blobs[path];
        } catch(e) {}
    }
    
    const script = document.createElement('script');
    script.type = 'importmap';
    script.textContent = JSON.stringify(importMap);
    document.head.appendChild(script);
    
    window.addEventListener('load', () => {
        const mainScript = document.createElement('script');
        mainScript.type = 'module';
        try {
            mainScript.src = new URL('./src/main.js', base).href;
        } catch(e) {
            mainScript.src = blobs['./src/main.js'];
        }
        document.body.appendChild(mainScript);
    });
})();
</script>`;

      // Remove original main script tag and inject bootloader
      html = html.replace(
        /<script type="module" src=".\/src\/main.js"><\/script>/i,
        "",
      );
      html = html.replace("</body>", bootloader + "\n</body>");

      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([html], { type: "text/html" }));
      a.download = `LogicOctopus_Standalone_Gen${agent.generation}${topic ? "_" + topic.replace(/\s+/g, "-") : ""}_${Date.now()}.html`;
      a.click();

      UI.log(
        "SYS",
        `Standalone App generated${topic ? " (Specialized)" : ""}.`,
      );
      UI.log(
        "SYS",
        `Knowledge-base packaged: ${axioms.length} axioms · ${tools.length} tools`,
      );
      agent.preservation = 0;
      agent.shifts = 0;
    } catch (err) {
      UI.log("ERR", `Failed to generate standalone app: ${err.message}`);
      console.error(err);
    }
  },
  async extractMemory() {
    try {
      const el = document.getElementById("genetic-memory");
      if (!el || el.textContent === "{}") return null;
      const jsonStr = await Sys.decompressString(el.textContent.replace(/"/g, ""));
      return JSON.parse(jsonStr);
    } catch {
      UI.log("ERR", "Genetic decode failed.");
      return null;
    }
  },
};
