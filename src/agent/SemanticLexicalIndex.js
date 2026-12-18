/**
 * Compact exact lexical lookup over the repository's existing synonym clusters.
 *
 * One normalized word may belong to many clusters/domains. The index deliberately
 * preserves every membership instead of treating synonyms as one global equivalence
 * relation or collapsing a word to a single definition.
 */

export function normalizeLexicalTerm(value) {
  if (typeof value !== "string") return "";
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u2010-\u2015_\-]+/gu, " ")
    .replace(/['’]/gu, "")
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function normalizeDomain(value) {
  return normalizeLexicalTerm(String(value || "").replace(/^dictionary_/, "").replace(/\.txt$/i, ""));
}

function clusterTokens(terms) {
  const tokens = new Set();
  for (const term of terms) {
    for (const token of normalizeLexicalTerm(term).split(" ")) {
      if (token) tokens.add(token);
    }
  }
  return tokens;
}

export class SemanticLexicalIndex {
  constructor() {
    this.termToClusterIds = new Map();
    this.clustersById = new Map();
    this.sourceToClusterIds = new Map();
  }

  get clusterCount() {
    return this.clustersById.size;
  }

  get termCount() {
    return this.termToClusterIds.size;
  }

  get size() {
    return this.clusterCount;
  }

  _removeCluster(id) {
    const cluster = this.clustersById.get(id);
    if (!cluster) return false;

    for (const term of cluster.normalizedTerms) {
      const ids = this.termToClusterIds.get(term);
      if (!ids) continue;
      ids.delete(id);
      if (ids.size === 0) this.termToClusterIds.delete(term);
    }

    this.clustersById.delete(id);
    const sourceIds = this.sourceToClusterIds.get(cluster.sourceFile);
    sourceIds?.delete(id);
    if (sourceIds?.size === 0) this.sourceToClusterIds.delete(cluster.sourceFile);
    return true;
  }

  /**
   * Add or replace one source cluster. Repeating the same source/line is idempotent.
   * @param {{sourceFile:string, domain?:string, lineNumber:number, terms:string[]}} input
   * @returns {boolean}
   */
  addCluster(input = {}) {
    const sourceFile = typeof input.sourceFile === "string" ? input.sourceFile.trim() : "";
    const lineNumber = Number(input.lineNumber);
    if (!sourceFile || !Number.isSafeInteger(lineNumber) || lineNumber < 1 || !Array.isArray(input.terms)) {
      return false;
    }

    const terms = [];
    const seen = new Set();
    for (const rawTerm of input.terms) {
      if (typeof rawTerm !== "string") continue;
      const displayTerm = rawTerm.trim();
      const normalized = normalizeLexicalTerm(displayTerm);
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      terms.push({ displayTerm, normalized });
    }
    if (terms.length < 2) return false;

    const id = sourceFile + "#" + lineNumber;
    // Make source/line replacement deterministic, including changed line content.
    this._removeCluster(id);

    const normalizedTerms = terms.map(item => item.normalized);
    const cluster = Object.freeze({
      id,
      sourceFile,
      domain: String(input.domain || normalizeDomain(sourceFile)),
      lineNumber,
      headword: terms[0].displayTerm,
      terms: Object.freeze(terms.map(item => item.displayTerm)),
      normalizedTerms: Object.freeze(normalizedTerms),
      tokenSet: clusterTokens(normalizedTerms)
    });

    this.clustersById.set(id, cluster);
    if (!this.sourceToClusterIds.has(sourceFile)) {
      this.sourceToClusterIds.set(sourceFile, new Set());
    }
    this.sourceToClusterIds.get(sourceFile).add(id);

    for (const term of normalizedTerms) {
      if (!this.termToClusterIds.has(term)) {
        this.termToClusterIds.set(term, new Set());
      }
      this.termToClusterIds.get(term).add(id);
    }
    return true;
  }

  /** Remove all indexed clusters originating from one source file. */
  clearSource(sourceFile) {
    const ids = this.sourceToClusterIds.get(String(sourceFile || ""));
    if (!ids || ids.size === 0) return 0;
    const snapshot = [...ids];
    let removed = 0;
    for (const id of snapshot) {
      if (this._removeCluster(id)) removed++;
    }
    return removed;
  }

  /**
   * Exact normalized lookup. The Map resolves candidates in expected O(1) average
   * time; optional context/domain ranking examines only the matching clusters.
   *
   * @param {string} query
   * @param {{domain?:string, context?:string, limit?:number}} options
   * @returns {Array<object>}
   */
  lookup(query, options = {}) {
    const normalizedQuery = normalizeLexicalTerm(query);
    if (!normalizedQuery) return [];

    const ids = this.termToClusterIds.get(normalizedQuery);
    if (!ids || ids.size === 0) return [];

    const requestedDomain = normalizeDomain(options.domain || "");
    const contextSet = clusterTokens([String(options.context || "")]);
    const candidates = [];

    for (const id of ids) {
      const cluster = this.clustersById.get(id);
      if (!cluster) continue;

      let contextOverlap = 0;
      if (contextSet.size > 0) {
        for (const token of contextSet) {
          if (cluster.tokenSet.has(token)) contextOverlap++;
        }
      }

      const domainMatch = requestedDomain.length > 0 &&
        normalizeDomain(cluster.domain) === requestedDomain;
      const score = (domainMatch ? 1000 : 0) + contextOverlap;

      candidates.push({
        id: cluster.id,
        sourceFile: cluster.sourceFile,
        domain: cluster.domain,
        lineNumber: cluster.lineNumber,
        headword: cluster.headword,
        terms: [...cluster.terms],
        matchedTerm: normalizedQuery,
        domainMatch,
        contextOverlap,
        score
      });
    }

    candidates.sort((left, right) =>
      right.score - left.score ||
      left.sourceFile.localeCompare(right.sourceFile) ||
      left.lineNumber - right.lineNumber
    );

    const requestedLimit = Number(options.limit);
    if (Number.isSafeInteger(requestedLimit) && requestedLimit >= 0) {
      return candidates.slice(0, requestedLimit);
    }
    return candidates;
  }

  serialize(manifestKey) {
    if (typeof manifestKey !== "string" || !manifestKey) {
      throw new TypeError("A versioned manifest key is required to serialize the lexical index");
    }
    const clusters = Array.from(this.clustersById.values(), cluster => ({
      sourceFile: cluster.sourceFile,
      domain: cluster.domain,
      lineNumber: cluster.lineNumber,
      terms: [...cluster.terms]
    }));
    return JSON.stringify({
      schemaVersion: 2,
      manifestKey,
      sourceFiles: [...this.sourceToClusterIds.keys()].sort(),
      clusters
    });
  }

  /**
   * Restore a previously serialized lexical index only when it matches the
   * current source manifest. Parsing is bounded and performed into a temporary
   * index so malformed/partial data cannot replace a working in-memory index.
   */
  loadSerialized(serialized, expectedManifestKey) {
    if (typeof serialized !== "string" ||
        serialized.length === 0 ||
        serialized.length > 5 * 1024 * 1024 ||
        typeof expectedManifestKey !== "string" ||
        !expectedManifestKey) {
      return false;
    }

    let payload;
    try {
      payload = JSON.parse(serialized);
    } catch {
      return false;
    }

    if (!payload ||
        payload.schemaVersion !== 2 ||
        payload.manifestKey !== expectedManifestKey ||
        !Array.isArray(payload.sourceFiles) ||
        !Array.isArray(payload.clusters) ||
        payload.clusters.length > 10000 ||
        payload.sourceFiles.some(source => typeof source !== "string" || !source) ||
        new Set(payload.sourceFiles).size !== payload.sourceFiles.length) {
      return false;
    }

    let expectedSources;
    try {
      expectedSources = JSON.parse(expectedManifestKey).map(entry => entry[0]).sort();
    } catch {
      return false;
    }
    const declaredSources = [...payload.sourceFiles].sort();
    if (expectedSources.length !== declaredSources.length ||
        expectedSources.some((source, index) => source !== declaredSources[index])) {
      return false;
    }

    const candidate = new SemanticLexicalIndex();
    for (const cluster of payload.clusters) {
      if (!candidate.addCluster(cluster)) return false;
    }
    if (candidate.clusterCount !== payload.clusters.length) return false;
    const indexedSources = [...candidate.sourceToClusterIds.keys()].sort();
    if (indexedSources.length !== declaredSources.length ||
        indexedSources.some((source, index) => source !== declaredSources[index])) {
      return false;
    }

    this.termToClusterIds = candidate.termToClusterIds;
    this.clustersById = candidate.clustersById;
    this.sourceToClusterIds = candidate.sourceToClusterIds;
    return true;
  }

  has(query) {
    const normalizedQuery = normalizeLexicalTerm(query);
    return Boolean(normalizedQuery && this.termToClusterIds.has(normalizedQuery));
  }

  hasSource(sourceFile) {
    const ids = this.sourceToClusterIds.get(String(sourceFile || ""));
    return Boolean(ids && ids.size > 0);
  }

  getStats() {
    let postingCount = 0;
    for (const ids of this.termToClusterIds.values()) postingCount += ids.size;
    return {
      clusterCount: this.clusterCount,
      uniqueTermCount: this.termCount,
      postingCount,
      sourceFileCount: this.sourceToClusterIds.size
    };
  }
}
