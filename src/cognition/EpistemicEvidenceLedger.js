import { Sys } from "../utils.js";
import { VFS } from "../vfs.js";
import { bus } from "../bus.js";

const STORAGE_PATH = "/memory/epistemic_source_observations.json";
const MAX_OBSERVATIONS = 500;
const MAX_EXCERPT_CHARS = 2400;
const MAX_SOURCE_TEXT_CHARS = 250000;

const SECRET_QUERY_KEY = /(?:token|secret|password|passwd|authorization|auth|api[_-]?key|access[_-]?key|access[_-]?token|refresh[_-]?token|session|signature|sig|credential|client[_-]?secret|email|code)/i;

function cleanText(value, maxLength = 240) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function isUnsafeIpv4Octets(octets) {
  if (!Array.isArray(octets) || octets.length !== 4) return true;
  const [a, b, c] = octets;
  if (!octets.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) return true;

  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)))) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  );
}

function parseIpv6Groups(host) {
  const parts = String(host || "").split("::");
  if (parts.length > 2) return null;

  const parseSide = side => {
    if (!side) return [];
    const groups = side.split(":").map(part => {
      if (!/^[0-9a-f]{1,4}$/i.test(part)) return null;
      return Number.parseInt(part, 16);
    });
    return groups.some(value => value === null) ? null : groups;
  };

  const left = parseSide(parts[0]);
  const right = parseSide(parts.length === 2 ? parts[1] : "");
  if (!left || !right) return null;

  const missing = 8 - left.length - right.length;
  if ((parts.length === 1 && missing !== 0) || (parts.length === 2 && missing < 1)) return null;
  return [...left, ...Array(missing).fill(0), ...right];
}

function isUnsafeIpv6Host(host) {
  const groups = parseIpv6Groups(host);
  if (!groups) return true;

  const allZero = groups.every(group => group === 0);
  const loopback = groups.slice(0, 7).every(group => group === 0) && groups[7] === 1;
  const ipv4MappedOrCompatible =
    groups.slice(0, 5).every(group => group === 0) &&
    (groups[5] === 0xffff || groups[5] === 0);

  // Reject unspecified, loopback, IPv4-compatible and IPv4-mapped literals.
  // The mapped forms can conceal RFC1918 / loopback destinations in hexadecimal.
  if (allZero || loopback || ipv4MappedOrCompatible) return true;

  // Accept only global-unicast IPv6. This excludes ULA, link-local, multicast,
  // reserved transition ranges and other non-public address classes.
  if ((groups[0] & 0xe000) !== 0x2000) return true;
  // IANA reserves 3f00::/9 rather than assigning it as public unicast.
  // This includes the 3fff::/20 documentation prefix (RFC 9637).
  if (groups[0] >= 0x3f00) return true;

  // Documentation, benchmarking, Teredo and 6to4 address blocks are not public
  // source destinations and can encode or route to non-public IPv4 endpoints.
  if (
    (groups[0] === 0x2001 && (groups[1] <= 0x01ff || groups[1] === 0x0db8)) ||
    groups[0] === 0x2002
  ) return true;

  return false;
}

function safeHttpUrl(rawValue) {
  try {
    const url = new URL(String(rawValue || ""));
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password) return null;

    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
    const isIpv6 = host.includes(":");
    if (
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      (isIpv6 && isUnsafeIpv6Host(host))
    ) return null;

    const octets = host.split(".").map(Number);
    const isIpv4 = octets.length === 4 && octets.every(n => Number.isInteger(n) && n >= 0 && n <= 255);
    if (isIpv4 && isUnsafeIpv4Octets(octets)) return null;

    const redactedQueryKeys = [];
    for (const key of Array.from(url.searchParams.keys())) {
      if (SECRET_QUERY_KEY.test(key)) {
        redactedQueryKeys.push(key);
        url.searchParams.delete(key);
      }
    }
    url.hash = "";

    return {
      href: url.toString(),
      hostname: url.hostname.toLowerCase(),
      origin: url.origin,
      secureTransport: url.protocol === "https:",
      redactedQueryKeys
    };
  } catch (_) {
    return null;
  }
}

/**
 * Stores client-reported source observations. This class deliberately does NOT decide
 * whether a claim is true and does NOT issue validation receipts. The browser-side
 * response metadata is not a signed server attestation and may not prove source identity.
 */
export class EpistemicEvidenceLedger {
  constructor(agent, options = {}) {
    this.agent = agent || null;
    this.maxObservations = Math.max(10, Math.min(2000, Number(options.maxObservations) || MAX_OBSERVATIONS));
    const requestedStoragePath = String(options.storagePath || STORAGE_PATH);
    this.storagePath = requestedStoragePath.startsWith("/memory/")
      ? requestedStoragePath
      : STORAGE_PATH;
    this.observations = [];
    this._loaded = false;
    this._loadPromise = null;
    this._persistPromise = Promise.resolve();
    this._validationRecords = new WeakSet();
    this._destroyed = false;
  }

  async _ensureLoaded() {
    if (this._loaded) return;
    if (this._loadPromise) return this._loadPromise;

    this._loadPromise = (async () => {
      try {
        const raw = await VFS.read(this.storagePath);
        if (typeof raw === "string" && raw.length > 0) {
          const parsed = JSON.parse(raw);
          const items = Array.isArray(parsed) ? parsed : parsed?.observations;
          if (Array.isArray(items)) {
            this.observations = items
              .filter(item =>
                item &&
                typeof item.id === "string" &&
                typeof item.finalUrl === "string" &&
                (item.contentHash === null || typeof item.contentHash === "string") &&
                item.status === "OBSERVED" &&
                item.evidenceValidated === false
              )
              .slice(-this.maxObservations)
              .map(item => Object.freeze({ ...item }));
          }
        }
      } catch (error) {
        bus.emit("SYS_LOG", {
          type: "WARN",
          msg: `Evidence observation store could not be loaded: ${error?.message || "unknown error"}`
        });
      } finally {
        this._loaded = true;
        this._loadPromise = null;
      }
    })();

    return this._loadPromise;
  }

  async _sha256(text) {
    try {
      if (
        typeof crypto === "undefined" ||
        !crypto.subtle ||
        typeof TextEncoder === "undefined"
      ) return null;
      const bytes = new TextEncoder().encode(text);
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      return "sha256:" + Array.from(new Uint8Array(digest))
        .map(byte => byte.toString(16).padStart(2, "0"))
        .join("");
    } catch (_) {
      return null;
    }
  }

  async _persist() {
    const snapshot = {
      schemaVersion: 1,
      storedAt: new Date().toISOString(),
      observations: this.observations.slice(-this.maxObservations)
    };
    const serialized = JSON.stringify(snapshot);

    this._persistPromise = this._persistPromise.catch(() => {}).then(async () => {
      const ok = await VFS.write(this.storagePath, serialized, {
        origin: "self",
        isScratchpad: true,
        generatedBySelf: true
      });
      if (!ok) throw new Error("VFS refused the evidence observation write");
      if (typeof VFS.save === "function") await VFS.save();
      if (VFS._dirtySet?.has(this.storagePath)) {
        throw new Error("VFS has not flushed the evidence observation snapshot");
      }
      return true;
    });

    try {
      await this._persistPromise;
      return true;
    } catch (error) {
      bus.emit("SYS_LOG", {
        type: "WARN",
        msg: `Evidence observation could not be persisted: ${error?.message || "unknown error"}`
      });
      return false;
    }
  }

  /**
   * Records metadata and a bounded excerpt from a successful web fetch.
   * The returned record is an OBSERVATION, never a truth verdict or learning receipt.
   */
  isAdmissibleSourceUrl(rawUrl) {
    return Boolean(safeHttpUrl(rawUrl));
  }

  async recordWebObservation(input = {}) {
    if (this._destroyed) return { recorded: false, reason: "ledger destroyed" };

    const requested = safeHttpUrl(input.requestedUrl);
    const final = safeHttpUrl(input.finalUrl || input.requestedUrl);
    if (!requested || !final) {
      return { recorded: false, reason: "URL is invalid, credential-bearing, or local/private" };
    }

    const sourceText = String(input.sourceText || "").trim();
    if (sourceText.length < 20) {
      return { recorded: false, reason: "source text too short to preserve as an observation" };
    }
    if (sourceText.length > MAX_SOURCE_TEXT_CHARS) {
      return { recorded: false, reason: "source text exceeds observation size limit" };
    }

    await this._ensureLoaded();

    const excerpt = cleanText(input.excerpt || sourceText, MAX_EXCERPT_CHARS);
    const contentHash = await this._sha256(excerpt);
    const observation = Object.freeze({
      schemaVersion: 1,
      id: `obs_${Sys.uuid()}`,
      status: "OBSERVED",
      epistemicStatus: "UNVERIFIED_SOURCE_OBSERVATION",
      evidenceValidated: false,
      captureMethod: "CLIENT_WEB_FETCH_ADAPTER",
      captureTrust: "UNATTESTED_CLIENT_METADATA",
      requestedUrl: requested.href,
      finalUrl: final.href,
      sourceHost: final.hostname,
      sourceOrigin: final.origin,
      transport: final.secureTransport ? "HTTPS" : "HTTP",
      requestedQueryRedacted: requested.redactedQueryKeys.length > 0,
      finalQueryRedacted: final.redactedQueryKeys.length > 0,
      redactedQueryKeys: Array.from(new Set([
        ...requested.redactedQueryKeys,
        ...final.redactedQueryKeys
      ])).slice(0, 20),
      httpStatus: Number.isInteger(input.httpStatus) ? input.httpStatus : null,
      contentType: cleanText(input.contentType, 160),
      lastModified: cleanText(input.lastModified, 120),
      title: cleanText(input.title, 300),
      publisher: cleanText(input.publisher, 200),
      author: cleanText(input.author, 200),
      canonicalUrl: safeHttpUrl(input.canonicalUrl)?.href || "",
      publishedAt: cleanText(input.publishedAt, 120),
      retrievedAt: new Date().toISOString(),
      textLength: sourceText.length,
      contentHash,
      hashAlgorithm: contentHash ? "SHA-256" : "UNAVAILABLE",
      hashScope: "PERSISTED_EXCERPT",
      excerpt
    });

    this.observations.push(observation);
    if (this.observations.length > this.maxObservations) {
      this.observations.splice(0, this.observations.length - this.maxObservations);
    }

    const persisted = await this._persist();
    bus.emit("EPISTEMIC_SOURCE_OBSERVED", {
      id: observation.id,
      status: observation.status,
      epistemicStatus: observation.epistemicStatus,
      sourceHost: observation.sourceHost,
      contentHash: observation.contentHash,
      persisted
    });

    return {
      recorded: true,
      persisted,
      observation
    };
  }

  async getObservations(options = {}) {
    await this._ensureLoaded();
    const limit = Math.max(1, Math.min(100, Number(options.limit) || 25));
    const host = options.sourceHost ? String(options.sourceHost).toLowerCase() : "";
    const items = host
      ? this.observations.filter(item => item.sourceHost === host)
      : this.observations;
    return items.slice(-limit).map(item => ({ ...item }));
  }

  async getObservation(id) {
    await this._ensureLoaded();
    const item = this.observations.find(record => record.id === id);
    return item ? { ...item } : null;
  }

  async verifyObservationFingerprint(id) {
    const item = await this.getObservation(id);
    if (!item || !item.contentHash || item.hashScope !== "PERSISTED_EXCERPT") {
      return { valid: false, verifiable: false, reason: "missing SHA-256 excerpt fingerprint" };
    }
    const recomputed = await this._sha256(item.excerpt || "");
    return {
      valid: Boolean(recomputed && recomputed === item.contentHash),
      verifiable: Boolean(recomputed),
      scope: item.hashScope,
      contentHash: item.contentHash
    };
  }

  /**
   * Receipts remain disabled until a separately tested claim-level verifier exists.
   * Being stored in this ledger is not equivalent to being independently corroborated.
   */
  consumeReceipt() {
    return null;
  }

  isValidationRecord(record) {
    return Boolean(record && typeof record === "object" && this._validationRecords.has(record));
  }

  getCompactionBonus() {
    return 0;
  }

  getSnapshot() {
    return {
      observationCount: this.observations.length,
      validatedEvidenceCount: 0,
      receiptIssuanceEnabled: false,
      storagePath: this.storagePath,
      maxObservations: this.maxObservations
    };
  }

  destroy() {
    this._destroyed = true;
    this.observations = [];
    this._validationRecords = new WeakSet();
  }
}
