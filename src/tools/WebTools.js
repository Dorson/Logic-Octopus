import { VFS } from "../vfs.js";
import { UI } from "../UI.js";
import { INGEST_PROVENANCE } from "../cognition/ProvenanceGate.js";
export function registerWebTools(forge) {
  forge._nat(
    "env_explore",
    (args) => {
      let res = [];
      res.push(`Time: ${new Date().toISOString()}`);
      res.push(`UserAgent: ${navigator.userAgent}`);
      res.push(
        `Memory Limit: ${UI.memoryLimit}`,
      );
      res.push(`Swarm Peers: ${forge.agent?.swarm?.peers?.size || 0}`);
      res.push(`Graph Nodes: ${forge.agent?.graph?.nodes?.size || 0}`);
      res.push(`VFS Files: ${VFS.files.size || 0}`);
      return res.join("\n");
    },
    "Explores the current execution environment and returns system metrics.",
    [],
    null,
    null,
    "WEB",
  );

  forge._nat(
    "web_search",
    async (args) => {
      try {
        const query = args.trim();
        if (!query) return "Error: Must provide a search query.";

        const results = [];

        // 1. Try public CORS-enabled Wikipedia OpenSearch API
        try {
          const wikiUrl = `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(query)}&limit=4&namespace=0&format=json&origin=*`;
          const resp = await fetch(wikiUrl, { signal: AbortSignal.timeout(4000) });
          if (resp.ok) {
            const data = await resp.json();
            // Format: [query, [titles], [descriptions], [urls]]
            if (Array.isArray(data) && data[1] && data[1].length > 0) {
              const titles = data[1];
              const descs = data[2] || [];
              const urls = data[3] || [];
              for (let i = 0; i < titles.length; i++) {
                results.push(`- [Wikipedia] "${titles[i]}": ${descs[i] || "Article entry"} (${urls[i] || ""})`);
              }
            }
          }
        } catch (netErr) {
          // Network / offline fallback
        }

        // 2. Search internal Knowledge Graph
        if (forge.agent?.graph?.nodes) {
          const queryTokens = query.toLowerCase().split(/\W+/).filter(t => t.length > 2);
          const matchedNodes = [];
          for (const node of forge.agent.graph.nodes.values()) {
            if (!node || !node.lbl) continue;
            const lbl = node.lbl.toLowerCase();
            const matchCount = queryTokens.filter(t => lbl.includes(t)).length;
            if (matchCount > 0) {
              matchedNodes.push({ lbl: node.lbl, act: node.act || 0, blf: node.blf || 0, matchCount });
            }
            if (matchedNodes.length >= 8) break;
          }
          if (matchedNodes.length > 0) {
            matchedNodes.sort((a, b) => (b.matchCount - a.matchCount) || (b.act - a.act));
            const topMatches = matchedNodes.slice(0, 3).map(m => `[${m.lbl}] (Belief: ${(m.blf*100).toFixed(0)}%)`).join(", ");
            results.push(`- [Internal Graph Knowledge]: ${topMatches}`);
          }
        }

        // 3. Search VFS Files
        try {
          const vfsFiles = VFS.list("/");
          const matchingFiles = vfsFiles.filter(f => f.toLowerCase().includes(query.toLowerCase()));
          if (matchingFiles.length > 0) {
            results.push(`- [VFS Storage Files]: ${matchingFiles.slice(0, 4).join(", ")}`);
          }
        } catch (vfsErr) {}

        if (results.length > 0) {
          return `[Search Results for "${query}"]:\n` + results.join("\n");
        }

        return `[Search Results for "${query}"]:\nNo direct matches found in knowledge graph or encyclopedic index. Try querying related concepts or inspecting "/memory/scratchpad.txt".`;
      } catch (e) {
        return `Search Error: ${e.message}`;
      }
    },
    "Searches encyclopedic knowledge, internal cognitive graph, and virtual filesystem for relevant topics.",
    [{ name: "query", type: "string", desc: "The search query" }],
    null,
    null,
    "WEB",
  );

  forge._nat(
    "web_fetch",
    async (args) => {
      try {
        const url = args.trim();
        if (!url.startsWith("http"))
          return "Error: Must provide a valid HTTP/HTTPS URL.";
        const ledger = forge.agent?.epistemicEvidenceLedger;
        if (
          ledger &&
          typeof ledger.isAdmissibleSourceUrl === "function" &&
          !ledger.isAdmissibleSourceUrl(url)
        ) {
          return "Error: Source fetch is restricted to public HTTP/HTTPS URLs without embedded credentials or obvious local/private destinations.";
        }

        // Native fetch (without proxy) + DOMParser with 8s timeout
        const response = await fetch(url, {
          signal: AbortSignal.timeout(8000),
          // Do not follow a validated public URL into an unvalidated redirect target.
          redirect: "error",
          // A user-selected source must never inherit app cookies or page referrer data.
          credentials: "omit",
          referrerPolicy: "no-referrer"
        });
        if (!response.ok) return `HTTP Error: ${response.status}`;
        const html = await response.text();

        const parser = new DOMParser();
        const doc = parser.parseFromString(html, "text/html");

        // Remove scripts and styles for clean semantic text
        const noisyElements = doc.querySelectorAll(
          "script, style, nav, footer, iframe, noscript",
        );
        noisyElements.forEach((el) => el.remove());

        // Extract semantic content: headings, paragraphs, and lists.
        const semanticTags = Array.from(
          doc.querySelectorAll("h1, h2, h3, p, li"),
        );
        let text = semanticTags
          .map((el) => el.innerText.trim())
          .filter((t) => t.length > 5)
          .join("\n");
        if (!text) {
          // Fallback if no clean semantic tags
          text = doc.body?.innerText?.replace(/\s+/g, " ") || "";
        }

        const sourceText = text.trim().slice(0, 250000);
        const displayText = sourceText.slice(0, 3000);
        const readMeta = (...selectors) => {
          for (const selector of selectors) {
            const value = doc.querySelector(selector)?.getAttribute("content");
            if (value && value.trim()) return value.trim();
          }
          return "";
        };
        const canonicalUrl = doc.querySelector('link[rel="canonical"]')?.href || "";
        const pageTitle = doc.title || readMeta('meta[property="og:title"]', 'meta[name="title"]');
        const publisher = readMeta(
          'meta[property="og:site_name"]',
          'meta[name="application-name"]',
          'meta[name="publisher"]'
        );
        const author = readMeta('meta[name="author"]', 'meta[property="article:author"]');
        const publishedAt = readMeta(
          'meta[property="article:published_time"]',
          'meta[name="datePublished"]',
          'meta[itemprop="datePublished"]',
          'meta[name="pubdate"]'
        );
        const finalUrl = response.url || url;

        let observationNote = "\n[Source Observation] Not recorded; this fetch is not evidence.";
        try {
          if (ledger && typeof ledger.recordWebObservation === "function" && sourceText.length >= 20) {
            const capture = await ledger.recordWebObservation({
              requestedUrl: url,
              finalUrl,
              canonicalUrl,
              httpStatus: response.status,
              contentType: response.headers?.get("content-type") || "",
              lastModified: response.headers?.get("last-modified") || "",
              title: pageTitle,
              publisher,
              author,
              publishedAt,
              sourceText,
              excerpt: sourceText.slice(0, 2400)
            });
            if (capture?.recorded) {
              const obs = capture.observation;
              observationNote =
                `\n[Source Observation: OBSERVED / NOT VERIFIED] ID: ${obs.id}; Host: ${obs.sourceHost}; Retrieved: ${obs.retrievedAt}; Excerpt SHA-256: ${obs.contentHash || "unavailable"}; persisted: ${capture.persisted}. A fetched page is a source record, not proof that its claims are true.`;
            }
          }
        } catch (captureError) {
          observationNote = `\n[Source Observation] Capture failed: ${captureError?.message || "unknown error"}.`;
        }

        return `[Extracted Semantic Content from ${finalUrl}]:\n${displayText}...${observationNote}`;
      } catch (e) {
        return `Fetch Error: ${e.message} (Redirects are intentionally blocked; provide the final public URL directly. Direct native fetch may also be blocked by CORS.)`;
      }
    },
    "Fetches semantic text from a public URL without following redirects or sending browser credentials/referrers. Provide the final URL directly.",
    [{ name: "url", type: "string", desc: "The HTTP/HTTPS URL to fetch" }],
    null,
    null,
    "WEB",
  );

  forge._nat(
    "web_source_observations",
    async (args) => {
      const ledger = forge.agent?.epistemicEvidenceLedger;
      if (!ledger || typeof ledger.getObservations !== "function") {
        return "Epistemic source observation ledger unavailable.";
      }

      const requestedLimit = Number.parseInt(String(args || "10").trim(), 10);
      const limit = Number.isFinite(requestedLimit) ? Math.max(1, Math.min(50, requestedLimit)) : 10;
      const observations = await ledger.getObservations({ limit });
      const snapshot = ledger.getSnapshot?.() || {};

      if (observations.length === 0) {
        return "No source observations have been recorded yet. Use web_fetch on a public URL to capture a provenance record.";
      }

      const lines = observations.map((item, index) => {
        const hash = item.contentHash || "SHA-256 unavailable";
        const title = item.title || "(untitled source)";
        const publisher = item.publisher ? ` | Publisher: ${item.publisher}` : "";
        const published = item.publishedAt ? ` | Page date: ${item.publishedAt}` : "";
        return `${index + 1}. [${item.status}] ${title} — ${item.sourceHost}${publisher}${published}
   Retrieved: ${item.retrievedAt}
   URL: ${item.finalUrl}
   Fingerprint (${item.hashScope || "unknown scope"}): ${hash}
   Excerpt: ${item.excerpt}`;
      });

      return [
        `Source observations: ${snapshot.observationCount || observations.length} stored; showing ${observations.length}.`,
        "All records are UNVERIFIED_SOURCE_OBSERVATION. They prove only that content was captured from a URL, not that any claim is true.",
        "Different hosts or matching content fingerprints do not establish claim-level independence or corroboration.",
        ...lines
      ].join("\n");
    },
    "Lists provenance records captured by web_fetch. Observations remain unverified and cannot award wisdom or contract epistemic entropy.",
    [{ name: "limit", type: "number", desc: "Maximum number of recent observations to show (1-50; default 10)" }],
    null,
    null,
    "WEB",
  );

  forge._nat(
    "UI_inspect",
    (args) => {
      const elements = document.querySelectorAll(
        "h1, h2, h3, button, .metric-value, .status-badge",
      );
      const res = Array.from(elements).map((el) => {
        const id = el.id ? ` (#${el.id})` : "";
        const cls = el.className ? ` [${el.className}]` : "";
        const text = el.innerText.trim().substring(0, 50);
        return `- ${el.tagName}${id}${cls}: "${text}"`;
      });
      return `Current UI Inspection:\n${res.join("\n")}`;
    },
    "Inspects the current state of the application UI (DOM) and returns a list of key elements and their content.",
    [],
    null,
    null,
    "WEB",
  );

  forge._nat(
    "bit_sensory_sweep",
    (args) => {
      let res = [];
      res.push(`Time: ${new Date().toISOString()}`);
      res.push(
        `Memory Usage: ${performance && performance.memory ? (performance.memory.usedJSHeapSize / 1048576).toFixed(2) + " MB" : UI.memoryLimit}`,
      );
      res.push(`Swarm Peers: ${forge.agent?.swarm?.peers?.size || 0}`);
      res.push(`Graph Nodes: ${forge.agent?.graph?.nodes?.size || 0}`);
      res.push(
        `Current Goal: ${forge.agent?.metaprocess?.goalManager?.getCurrentGoal()?.desc || "None"}`,
      );
      res.push(
        `Cognitive State: ${forge.agent?.metaprocess?.currentState || "UNKNOWN"}`,
      );
      return `Sensory Sweep:\n${res.join("\n")}`;
    },
    "Performs a rapid sensory sweep of the internal and external environment.",
    [],
    null,
    null,
    "WEB",
  );

  forge._nat(
    "bit_browser_audit",
    (args) => {
      const path = args.trim() || "window";
      try {
        let obj = window;
        if (path !== "window") {
          const parts = path.split(".");
          for (const part of parts) {
            obj = obj[part];
            if (!obj) break;
          }
        }

        if (!obj)
          return `Error: Property path [${path}] resolves to null/undefined.`;

        const keys = Object.keys(obj).filter((k) => !k.startsWith("_"));
        const funcs = keys
          .filter((k) => typeof obj[k] === "function")
          .slice(0, 20);
        const props = keys
          .filter((k) => typeof obj[k] !== "function")
          .slice(0, 20);

        let res = [`Browser Audit of [${path}]:`];
        res.push(`- Total Keys: ${keys.length}`);
        res.push(`- Sample Functions: ${funcs.join(", ")}`);
        res.push(
          `- Sample Properties: ${props
            .map((p) => {
              let v = obj[p];
              if (typeof v === "string") return `${p}=${v.substring(0, 20)}`;
              return `${p}=${v}`;
            })
            .join(", ")}`,
        );

        if (forge.agent && path !== "window") {
          const summary = `Property ${path} in browser context has children: ${funcs.concat(props).join(", ")}`;
          forge.agent.ingest(summary, 0.4, 0, { provenance: INGEST_PROVENANCE.SYSTEM_TELEMETRY });
        }

        return res.join("\n");
      } catch (e) {
        return `Audit Error at [${path}]: ${e.message}`;
      }
    },
    "Performs a deep inspection of browser global objects and APIs to discover environment capabilities.",
    [
      {
        name: "path",
        type: "string",
        desc: 'The property path to audit (e.g., "navigator" or "document.body")',
      },
    ],
    null,
    null,
    "WEB",
  );
}
