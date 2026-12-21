# Logic Octopus

An autonomous Digital Entity with an infinite cognitive flow architecture.


Computation is done in Bitwise operations to make it fast and possible to run on CPU !




Biologically inspired thinking chain of thougth that is continus, reflective and infinite. Thought output is an input for the next thought.

IT IS A COMPUTER SCIENCE EXPERIMENT ! NO HYPE, real code !


Try Latest Version here :
Runs in the browser window. No need to download anything.

https://dorson.github.io/Logic-Octopus/


GIVE IT 30+ SECONDS to BOOT !
It is a complex codebase, it needs time to boot itself !
Then go look in the cognitive feed terminal and see what it does.
Then go into Dialogue Chat Ui section and ask it something, it will tell you what it thinks about it.

If you want to just chat, then click PAUSE , top right corner and do the chat. This will pause the AUTONOMY.

IF the UI is slow, then the Digital Entity is doing cognitive stuff !
Click the PAUSE button , if you want to look at the Ui without the cognitive load.


---

## Core Mandates & Architecture
- **Continuous Thought Chain & Infinite Cognitive Flow:** The digital mind centers on focused, continuous reasoning (`FocusedThoughtChainEngine`), exploring multi-branch hypotheses, selecting logic methods probabilistically on demand, and evolving knowledge as an organic byproduct of thinking.
- **Standalone Codebase:** Zero external runtime dependencies except `PeerJS` for WebRTC P2P mesh networking.
- **Natural Language Swarm Gossip (Mandatory Intended Feature):** Autonomous P2P swarm gossip across decentralized peers is strictly conducted in **Natural Language**, enabling real-time multi-agent epistemic debate and linguistic grounding.
- **Full Epistemic Autonomy:** Non-blocking autonomy with zero synchronous peer-review dependency.
- **Compassion Core:** Ethical awareness, empathy, and universal compassion are hard-coded anchors in the foundational semantic lattice.

---

## Architectural Documentation
Detailed architectural and design specifications are maintained in the `/docs` directory:
- [Continuous Thought Chain & Infinite Cognitive Flow Architecture](./docs/CONTINUOUS_THOUGHT_FLOW.md): Comprehensive guide to the biological thinking paradigm, multi-branch exploration, probabilistic method selection, functional memory, and on-demand gap resolution.
- [Architectural & Technological Decisions](./docs/ARCHITECTURE.md): Complete blueprint of the codebase subsystems, bitwise SIMD primitives, APRL action loops, and autonomous scheduling.
- [Vision & Core Philosophy](./docs/VISION.md): The long-term vision of sustainable, low-power digital life.
- [Modularity & Zero-Copy Guidelines](./docs/MODULARITY_GUIDELINES.md): Practical rules for high performance, zero-copy data passing, and event-bus decoupling.

---

## Running Locally

Modern browsers cannot resolve bare ES module specifiers natively without an import map or bundler. Use the Vite development server to run locally:

```bash
# 1. Install dependencies
npm install

# 2. Run the development server (runs on port 3000)
npm run dev
```

Navigate to `http://localhost:3000` in your browser.

The development server binds to `127.0.0.1` by default. Its self-editing API is local-only, uses a same-origin HttpOnly session cookie, and only permits JavaScript/TypeScript source files under `src/`. The API is disabled in production. Do not expose a development server to an untrusted network.

An optional `DEV_SECRET` override must be at least 32 base64url characters (letters, digits, `_`, or `-`); otherwise the server generates a fresh random session token for that process.

To verify code quality and build for production:
```bash
# Lint & TypeScript validation
npm run lint

# Build production bundle
npm run build

# Start production server
npm run start
```


## Contributing and merge quality

See [CONTRIBUTING.md](./CONTRIBUTING.md) and the [development, testing and merge quality gates](./docs/DEVELOPMENT_QUALITY_GATES.md) for the risk-tiered test matrix, pull-request checklist, A/B evidence rules, merge blockers, and post-merge QA process.

For real Dialogue UI validation, use the [13-turn Q&A regression and validation matrix](./docs/QA_VALIDATION_MATRIX.md), which defines expected behavior, scoring, edge-case expansion, and evidence reporting.

For high-risk cognitive changes, follow the [cognitive regression and hostile-change defense](./docs/COGNITIVE_REGRESSION_DEFENSE.md), including capability guardrails, adversarial tests, mutation testing, and controlled baseline/candidate comparisons.

## Developer test and CI workflow

Before proposing a change, run the focused deterministic suite and logic benchmarks:

```bash
npm run test:unit
npm run test:logic-benchmarks
npm run audit:pages
npm run lint
npm run build
```

Pull requests use one sequential quality gate. The production Pages/Chromium/cognitive-feed audit runs on relevant pushes to `main` or by manual dispatch. Expensive pinned-baseline browser A/B experiments are manual-only. See [CI signal efficiency](./docs/CI_SIGNAL_EFFICIENCY.md) and [experiment guidance](./experiments/README.md).

## GitHub Pages deployment

The source-branch deployment is served below the repository path (for example, `/<repository>/`), not from the domain root. Keep app, service-worker, PWA, and semantic-data URLs relative to the application base.

- The source-branch app loads native ES modules from `src/`. Semantic dictionaries are served from `public/semantic_data/`; a Vite build copies those files to `semantic_data/`.
- `src/bootstrap.js` is the external module entry used by both native Pages modules and Vite. It registers the service worker before loading the cognitive module graph.
- The canonical service worker lives in `public/sw.js` so Vite copies it into `dist/`; the root `sw.js` delegates to it for source-branch Pages. It discovers stylesheet/module assets from `index.html`, revalidates executable assets while online, and uses cached responses offline.
- Semantic dictionaries are cached as they are loaded. The browser smoke test also performs an offline reload after a successful online boot.
- JSZip is vendored in `vendor/`. PeerJS is the only external runtime CDN dependency and Hive Swarm networking degrades gracefully when it is unavailable.
- GitHub Pages is static hosting. The Node API used by `patch_code` and `rollback_code` is unavailable there; those operations require `npm run dev`.
- Never inject provider API secrets into browser bundles. A public static site cannot keep a browser-side API key secret.

### Local deployment checks

Run the static path/import audit without GitHub Actions:

```bash
npm run audit:pages
```

`npm run build` automatically runs the `dist/` deployment audit after Vite emits the production bundle.

Run a browser smoke test against the live Pages deployment (requires Playwright Chromium):

```bash
npm install --no-save --package-lock=false playwright@1.65.1
npx playwright install chromium
npm run smoke:pages
```

Override the target with `PAGES_URL=https://example.github.io/repository/` when testing another Pages deployment.

