import { BitwiseSemanticCloud } from "./intel/BitwiseSemanticCloud.js";
import { NaturalLanguageSynthesizer } from "./cognition/NaturalLanguageSynthesizer.js";
async function getPeerClass() {
  if (typeof window !== "undefined" && window.Peer) return window.Peer;
  try {
    const pkg = await import("peerjs");
    return pkg.Peer || pkg.default?.Peer || pkg.default || (typeof window !== "undefined" ? window.Peer : null);
  } catch (e) {
    return typeof window !== "undefined" ? window.Peer : null;
  }
}
import { VFS } from "./vfs.js";
import { ToolForge } from "./ToolForge.js";
import { Sys, RNG, Bitwise } from "./utils.js";
import { BloomFilter, SDR } from "./structs.js";
import { BitIntel } from "./BitIntel.js";
import { VM } from "./VM.js";
import { bus } from "./bus.js";
import { HierarchicalBinder } from "./HierarchicalBinder.js";
import { TheoryOfMindEngine } from "./engine/TheoryOfMindEngine.js";

const UI = {
  log: (type, msg) => bus.emit("SYS_LOG", { type, msg }),
  gossip: (src, type, body, mine) =>
    bus.emit("SYS_GOSSIP", { src, type, body, mine }),
};

const SWARM_CH = "lo_v16_swarm";

export class SwarmIdentity {
  static async init() {
    const cryptoObj = (typeof window !== "undefined" && window.crypto) ? window.crypto : (typeof globalThis !== "undefined" && globalThis.crypto ? globalThis.crypto : null);
    if (!cryptoObj || !cryptoObj.subtle) {
      UI.log(
        "WARN",
        "Web Crypto API not available. Swarm identity will be simulated.",
      );
      return null;
    }
    try {
      const stored = typeof localStorage !== "undefined" ? localStorage.getItem("lo_swarm_identity_v16") : null;
      if (stored) {
        const jwk = JSON.parse(stored);
        const privateKey = await cryptoObj.subtle.importKey(
          "jwk",
          jwk.privateKey,
          { name: "ECDSA", namedCurve: "P-256" },
          true,
          ["sign"],
        );
        const publicKey = await cryptoObj.subtle.importKey(
          "jwk",
          jwk.publicKey,
          { name: "ECDSA", namedCurve: "P-256" },
          true,
          ["verify"],
        );
        return { privateKey, publicKey, jwkPub: jwk.publicKey };
      }

      const keyPair = await cryptoObj.subtle.generateKey(
        { name: "ECDSA", namedCurve: "P-256" },
        true,
        ["sign", "verify"],
      );
      const jwkPriv = await cryptoObj.subtle.exportKey("jwk", keyPair.privateKey);
      const jwkPub = await cryptoObj.subtle.exportKey("jwk", keyPair.publicKey);

      if (typeof localStorage !== "undefined") {
        localStorage.setItem(
          "lo_swarm_identity_v16",
          JSON.stringify({ privateKey: jwkPriv, publicKey: jwkPub }),
        );
      }
      return {
        privateKey: keyPair.privateKey,
        publicKey: keyPair.publicKey,
        jwkPub,
      };
    } catch (e) {
      UI.log("ERR", `Crypto init failed: ${e.message}`);
      return null;
    }
  }

  static async sign(privateKey, dataStr) {
    if (!privateKey) return "simulated_sig";
    try {
      const enc = new TextEncoder();
      const sig = await crypto.subtle.sign(
        { name: "ECDSA", hash: { name: "SHA-256" } },
        privateKey,
        enc.encode(dataStr),
      );
      return btoa(String.fromCharCode(...new Uint8Array(sig)));
    } catch (e) {
      return null;
    }
  }

  static async verify(jwkPub, dataStr, sigB64) {
    if (!jwkPub || sigB64 === "simulated_sig") return true;
    try {
      const publicKey = await crypto.subtle.importKey(
        "jwk",
        jwkPub,
        { name: "ECDSA", namedCurve: "P-256" },
        true,
        ["verify"],
      );
      const sig = new Uint8Array(
        atob(sigB64)
          .split("")
          .map((c) => c.charCodeAt(0)),
      );
      const enc = new TextEncoder();
      return await crypto.subtle.verify(
        { name: "ECDSA", hash: { name: "SHA-256" } },
        publicKey,
        sig,
        enc.encode(dataStr),
      );
    } catch (e) {
      return false;
    }
  }
}

export class PeerSwarm {
  constructor(agent) {
    this.agent = agent;
    this.myId = Sys.shortId(Sys.uuid());
    this.peerId = null;
    this.peer = null;
    this.peers = new Map();
    this.conns = new Map();
    this.msgCount = 0;
    this.gossipCount = 0;
    this.queryCount = 0;
    this.learnCount = 0;
    this.syncCount = 0;
    this.seenFilter = new BloomFilter(4096);
    this.seenCount = 0;
    this.transport = "NONE";
    this.bc = null;
    this.expertise = SDR.acquire();
    this.lastExpertiseUpdate = 0;
    this.reputation = new Map(); // peerId -> score (0.0 to 1.0)
    this.peerStats = new Map(); // peerId -> { msgCount: 0, lastMsg: 0, rate: 0 }
    this.blacklist = new Set(); // peerId
    this.identity = null;
    this.htmBuffer = new Map(); // sequence validation buffer
    this._broadcastCooldowns = new Map(); // type -> last broadcast timestamp

    const enableSwarm = typeof localStorage !== "undefined" ? localStorage.getItem("enableSwarm") !== "false" : true;
    if (!enableSwarm) {
      UI.log("SYS", "Hive Swarm connection is disabled in settings.");
      return;
    }

    SwarmIdentity.init().then((id) => {
      this.identity = id;
      if (id) UI.log("SYS", "Cryptographic Swarm Identity initialized.");
    });

    this._checkPeerJSInterval = setInterval(async () => {
      const PeerClass = await getPeerClass();
      if (PeerClass) {
        clearInterval(this._checkPeerJSInterval);
        this.PeerClass = PeerClass;
        this._boot();
      }
    }, 200);

    if (this.agent && this.agent.scheduler) {
       this.agent.scheduler.registerTask("swarmHeartbeat", 5000, async () => {
          try { this._heartbeat(); } catch (e) {}
       });
    } else {
       this._heartbeatInterval = setInterval(() => {
         try {
           this._heartbeat();
         } catch (e) {}
       }, 5000);
    }

    this._unsubs = [];
    this._unsubs.push(
      bus.on("SWARM_BROADCAST_MEMORY", (data) => {
        if (data && data.summary) {
          this.broadcastMemory(data.summary, data.type || "GENERIC");
        }
      })
    );

    this._unsubs.push(
      bus.on("SWARM_BROADCAST", (data) => {
        if (data && data.type === "EXP" && data.data) {
          this._send({
            type: "EXPERIENCE_GOSSIP",
            payload: data.data,
            gen: this.agent.generation,
          });
        }
      })
    );
  }

  destroy() {
    this._destroyed = true;
    if (this._checkPeerJSInterval) clearInterval(this._checkPeerJSInterval);
    if (this._heartbeatInterval) clearInterval(this._heartbeatInterval);
    if (this._unsubs) {
      this._unsubs.forEach((unsub) => {
        try {
          unsub();
        } catch (e) {}
      });
    }
    // Clean up PeerJS connections
    if (this.peer) {
      try {
        this.peer.disconnect();
        this.peer.destroy();
      } catch (e) {}
      this.peer = null;
    }
    if (this.bc) {
      try {
        this.bc.close();
      } catch (e) {}
      this.bc = null;
    }
    for (const [id, conn] of this.conns) {
      try {
        conn.close();
      } catch (e) {}
    }
    this.conns.clear();
    if (this.expertise) {
      try { SDR.release(this.expertise); } catch (e) {}
      this.expertise = null;
    }
    for (const peer of this.peers.values()) {
      if (peer && peer.expert) {
        try { SDR.release(peer.expert); } catch (e) {}
        peer.expert = null;
      }
    }
    this.peers.clear();
  }

  _boot() {
    UI.log("SWM", "Bootstrapping robust PeerJS WebRTC Hive Mesh...");
    this._findSlotAndConnect(0);
  }

  async _findSlotAndConnect(slotIdx) {
    if (this._destroyed) return;
    let candidateId;
    if (slotIdx < 10) {
      candidateId = `lo16-hive-boot-${slotIdx}`;
    } else {
      candidateId = `lo16-hive-node-${Sys.shortId(Sys.uuid())}`;
    }

    const PeerClass = this.PeerClass || (await getPeerClass());
    if (!PeerClass) {
      UI.log("ERR", "PeerJS class unavailable for WebRTC mesh.");
      return;
    }
    this.peer = new PeerClass(candidateId, { debug: 0 });

    this.peer.on("open", (id) => {
      if (this._destroyed) {
        try { this.peer.destroy(); } catch (e) {}
        return;
      }
      this._reconnecting = false;
      this.peerId = id;
      this.transport = "PeerJS WebRTC";
      this._setTransportUI("var(--green)", "PeerJS WebRTC Mesh");
      UI.log("SWM", `WebRTC Node Seated at Slot: ${id}`);
      this._initBC();
      this._connectToMesh();
    });

    this.peer.on("error", (err) => {
      if (this._destroyed) return;
      const msg = err ? (err.message || String(err)) : "";
      const type = err ? err.type : "";

      if (type === "unavailable-id") {
        try {
          this.peer.destroy();
        } catch (e) {}
        this._findSlotAndConnect(slotIdx < 10 ? slotIdx + 1 : 10);
      } else if (type === "peer-unavailable") {
        // Expected when probing unoccupied bootstrap slots (e.g. lo16-hive-boot-N)
        return;
      } else if (
        type === "network" ||
        type === "disconnected" ||
        msg.toLowerCase().includes("lost connection") ||
        msg.toLowerCase().includes("could not connect") ||
        msg.toLowerCase().includes("server")
      ) {
        const now = Date.now();
        if (!this._lastSignalingWarnMs || now - this._lastSignalingWarnMs > 10000) {
          this._lastSignalingWarnMs = now;
          UI.log("SWM", `PeerJS signaling connection lost (${msg || "network error"}). Auto-reconnecting...`);
        }
        this._scheduleReconnect();
      } else {
        UI.log("SWM", `PeerJS mesh event: ${msg}`);
      }
    });

    this.peer.on("disconnected", () => {
      if (this._destroyed) return;
      UI.log(
        "SWM",
        "PeerJS disconnected from signaling server. Auto-reconnecting...",
      );
      this._scheduleReconnect();
    });

    this.peer.on("connection", (conn) => {
      if (this._destroyed) {
        try { conn.close(); } catch (e) {}
        return;
      }
      this._setupConn(conn);
    });
  }

  _scheduleReconnect() {
    if (this._destroyed || this._reconnecting) return;
    this._reconnecting = true;
    let attempts = 0;
    const attemptReconnect = () => {
      if (this._destroyed) {
        this._reconnecting = false;
        return;
      }
      if (this.peer && !this.peer.destroyed && !this.peer.disconnected) {
        this._reconnecting = false;
        return;
      }
      if (this.peer && !this.peer.destroyed) {
        try {
          UI.log("SWM", "Attempting PeerJS signaling reconnection...");
          this.peer.reconnect();
        } catch (e) {
          this._rebootPeer();
          return;
        }
      } else {
        this._rebootPeer();
        return;
      }

      attempts++;
      if (attempts < 5) {
        setTimeout(attemptReconnect, Math.min(2000 * attempts, 10000));
      } else {
        this._rebootPeer();
      }
    };
    setTimeout(attemptReconnect, 1000);
  }

  _rebootPeer() {
    if (this._destroyed) return;
    this._reconnecting = false;
    try {
      if (this.peer) this.peer.destroy();
    } catch (e) {}
    this.peer = null;
    UI.log("SWM", "Re-bootstrapping PeerJS mesh node...");
    this._findSlotAndConnect(0);
  }

  _connectToMesh() {
    let i = 0;
    const attemptNext = () => {
      if (this._destroyed) return;
      if (i >= 10) return;

      const target = `lo16-hive-boot-${i}`;
      if (target !== this.peerId) {
        this._connectToPeer(target);
      }
      i++;
      setTimeout(attemptNext, 200);
    };
    attemptNext();
  }

  _connectToPeer(target) {
    if (this.conns.has(target)) return;
    if (this.peer.disconnected) {
      this.peer.reconnect();
      return;
    }
    const conn = this.peer.connect(target, { reliable: true });
    this._setupConn(conn);
  }

  _setupConn(conn) {
    conn.on("open", () => {
      this.conns.set(conn.peer, conn);
      this._sendPEX(conn);
    });
    conn.on("data", (data) => {
      this._handle(data, conn.peer).catch(() => {});
    });
    conn.on("close", () => {
      this.conns.delete(conn.peer);
    });
    conn.on("error", () => {
      this.conns.delete(conn.peer);
    });
  }

  _sendPEX(conn) {
    const activePeers = Array.from(this.conns.keys())
      .filter((id) => id !== conn.peer)
      .slice(0, 20);
    if (activePeers.length > 0) {
      try {
        conn.send({
          type: "PEX",
          payload: activePeers,
          id: this.myId,
          t: Date.now(),
        });
      } catch (e) {}
    }
  }

  _initBC() {
    try {
      if (this.bc) {
        this.bc.close();
      } // Close existing channel first
      this.bc = new BroadcastChannel(SWARM_CH);
      this.bc.onmessage = (e) => {
        this._handle(e.data, "BROADCAST").catch(() => {});
      };
      if (this.transport === "NONE") {
        this.transport = "BROADCAST";
        this._setTransportUI("var(--gold)", "BroadcastChannel");
      }
    } catch {}
  }
  _setTransportUI(color, label) {
    const dot = document.getElementById("swarm-transport-dot"),
      lbl = document.getElementById("swarm-transport-label");
    if (dot) dot.style.background = color;
    if (lbl)
      lbl.innerHTML = `<strong style="color:${color}"> ${label}</strong>`;
  }

  hasActivePeers() {
    if (!this.conns || this.conns.size === 0) return false;
    for (const [slotId, conn] of this.conns) {
      if (conn && conn.open) return true;
    }
    return false;
  }

  _canBroadcast(type, cooldownMs = 600000) {
    // default 10 minutes
    const last = this._broadcastCooldowns.get(type) || 0;
    if (Date.now() - last < cooldownMs) return false;
    this._broadcastCooldowns.set(type, Date.now());
    return true;
  }

  async _send(msg) {
    if (msg.ttl !== undefined && msg.ttl <= 0) return;
    if (msg.type !== "PING" && !this.hasActivePeers()) return;
    const msgId = msg.msgId || (Math.floor(RNG.next() * 1e9).toString(36) + Date.now().toString(36));
    const ttl = msg.ttl !== undefined ? msg.ttl : 3;
    const p = { ...msg, id: msg.id || this.myId, t: msg.t || Date.now(), msgId, ttl };
    if (this.identity && p.id === this.myId) {
      p.pubKey = this.identity.jwkPub;
      p.sig = await SwarmIdentity.sign(
        this.identity.privateKey,
        JSON.stringify({ type: p.type, payload: p.payload, t: p.t, msgId: p.msgId }),
      );
    }
    if (this.peer && !this.peer.destroyed) {
      for (const [peerId, conn] of this.conns) {
        if (conn.open) {
          try {
            conn.send(p);
          } catch (e) {}
        }
      }
    }
    if (this.bc) {
      try {
        this.bc.postMessage(p);
      } catch (e) {}
    }
  }

  async _sendTo(peerId, msg) {
    const p = { ...msg, id: this.myId, t: Date.now(), targetId: peerId };
    if (this.identity) {
      p.pubKey = this.identity.jwkPub;
      p.sig = await SwarmIdentity.sign(
        this.identity.privateKey,
        JSON.stringify({ type: p.type, payload: p.payload, t: p.t }),
      );
    }

    // Report whether at least one local transport accepted the packet. This
    // is a send-admission signal, not proof that the remote peer executed it.
    let sent = false;
    const peerInfo = this.peers?.get(peerId);
    if (peerInfo && peerInfo.slotId && peerInfo.slotId !== "BROADCAST") {
      const conn = this.conns?.get(peerInfo.slotId);
      if (conn && conn.open) {
        try {
          conn.send(p);
          sent = true;
        } catch (error) {
          UI.log("WARN", `Peer transport send failed for ${peerId}: ${error?.message || error}`);
        }
      }
    }
    if (this.bc) {
      try {
        this.bc.postMessage(p);
        sent = true;
      } catch (error) {
        UI.log("WARN", `Broadcast transport send failed for ${peerId}: ${error?.message || error}`);
      }
    }
    return sent;
  }

  _updateExpertise() {
    if (Date.now() - this.lastExpertiseUpdate < 15000) return;
    this.lastExpertiseUpdate = Date.now();
    const nodeIds = this.agent.graph.nodeIds;
    if (!nodeIds || nodeIds.length < 5) return;

    const samples = [];
    const allValid = [];
    for (let i = 0; i < nodeIds.length; i++) {
      const node = this.agent.graph.nodes.get(nodeIds[i]);
      if (node && node.sdr) allValid.push(node);
    }
    const topSample = Sys.findTopK(allValid, 50, n => (n.act || 0) + (n.oIds ? n.oIds.length * 0.1 : 0) + RNG.next());
    for (const n of topSample) {
      samples.push(n.sdr);
    }

    if (samples.length > 0) {
      const newCentroid = SDR.centroid(samples);
      if (this.expertise) {
        this.expertise.copyFrom(newCentroid);
        SDR.release(newCentroid);
      } else {
        this.expertise = newCentroid;
      }
    }
  }

  _adjRep(id, delta) {
    if (this.blacklist.has(id)) return;
    let r = this.reputation.get(id) || 0.5;

    // Make it harder to lose reputation quickly
    if (delta < 0) {
      delta *= 0.5; // Halve all penalties
    }

    r = Math.max(0.0, Math.min(1.0, r + delta));
    this.reputation.set(id, r);

    if (r <= 0.05) {
      UI.log(
        "WARN",
        `Peer [${id.slice(0, 8)}...] blacklisted due to extremely low reputation.`,
      );
      const info = this.peers.get(id);
      if (info && info.expert) {
        SDR.release(info.expert);
        info.expert = null;
      }
      this.blacklist.add(id);
      this.peers.delete(id);
      this.reputation.delete(id);
      // Close connection if exists
      if (info && info.slotId && this.conns.has(info.slotId)) {
        this.conns.get(info.slotId).close();
        this.conns.delete(info.slotId);
      }
    }
  }

  findExperts(sdr) {
    const experts = [];
    for (const [id, peer] of this.peers) {
      if (peer.expert) {
        const rep = this.reputation.get(id) || 0.5;
        const hybridSim = peer.expert.hybridSimilarity(sdr);
        const score = hybridSim * (0.5 + 0.5 * rep);
        if (score > 0.05) experts.push({ id, score });
      }
    }
    return experts.sort((a, b) => b.score - a.score);
  }

  _heartbeat() {
    this._updateExpertise();
    const spec = ToolForge ? ToolForge.getSpecialization() : [];
    this._send({
      type: "PING",
      gen: this.agent.generation,
      nodes: this.agent.graph.nodes.size,
      fit: (this.agent.fitness || 0).toFixed(3),
      bloom: BitIntel.bloom.exportHead(32),
      expert: Array.from(this.expertise.b),
      spec: spec,
      merkleRoot: this.agent.graph?.matrix ? this.agent.graph.matrix.getMerkleRoot() : null,
      bitBank: BitIntel.attention ? BitIntel.attention.exportBitBank() : null,
      clock: Date.now(),
      nodeSig: this.myId
    });

    // Step 111: Dynamic Swarm Topology Reconfiguration
    this.heartbeatCount = (this.heartbeatCount || 0) + 1;
    if (this.heartbeatCount % 6 === 0) {
      // Every 30 seconds
      this._optimizeTopology();
    }

    const now = Date.now();
    for (const [id, info] of this.peers) {
      if (now - info.last > 25000) {
        if (info.expert) {
          SDR.release(info.expert);
          info.expert = null;
        }
        this.peers.delete(id);
        this.reputation.delete(id);
      }
    }

    // Step 107: Adaptive Swarm Reputation Decay
    // Slowly decay reputation towards the baseline (0.5)
    for (const [id, rep] of this.reputation.entries()) {
      if (rep > 0.5) {
        this.reputation.set(id, Math.max(0.5, rep - 0.01));
      } else if (rep < 0.5) {
        this.reputation.set(id, Math.min(0.5, rep + 0.01));
      }
    }

    bus.emit("SYS_PEERS", this.peers);
  }

  _optimizeTopology() {
    // 1. Prune low-utility peers
    if (this.conns.size > 5) {
      for (const [slotId, conn] of this.conns) {
        // Find the peerId (UUID) that corresponds to this slotId
        let peerId = null;
        let peerInfo = null;
        for (const [id, info] of this.peers) {
          if (info.slotId === slotId) {
            peerId = id;
            peerInfo = info;
            break;
          }
        }

        if (!peerId) continue; // Unknown peer on this connection

        const rep = this.reputation.get(peerId) || 0.5;

        let utility = rep;
        if (peerInfo && peerInfo.expert && this.expertise) {
          // Utility = 60% Reputation + 40% Expertise Overlap
          // We want peers that are trusted AND relevant
          const overlap = this.expertise.hybridSimilarity(peerInfo.expert);
          utility = rep * 0.6 + overlap * 0.4;
        }

        // Prune if utility is very low
        if (utility < 0.3) {
          UI.log(
            "SWM",
            `Topology: Pruning low-utility peer [${peerId.slice(0, 8)}...] (Util: ${(utility || 0).toFixed(2)})`,
          );
          if (peerInfo && peerInfo.expert) {
            SDR.release(peerInfo.expert);
            peerInfo.expert = null;
          }
          conn.close();
          this.conns.delete(slotId);
          this.peers.delete(peerId);
        }
      }
    }

    // 2. Seek new peers if we are under-connected
    if (
      this.conns.size < 8 &&
      this.peer &&
      !this.peer.destroyed &&
      !this.peer.disconnected
    ) {
      // Try connecting to a random bootstrap node to get fresh PEX
      const slot = Math.floor(RNG.next() * 10);
      const target = `lo16-hive-boot-${slot}`;
      if (target !== this.peerId) {
        this._connectToPeer(target);
      }

      // Also ask existing connections for PEX
      for (const conn of this.conns.values()) {
        this._sendPEX(conn);
      }
    }
  }

  async _handle(msg, slotId) {
    if (!msg || msg.id === this.myId) return;
    if (msg.targetId && msg.targetId !== this.myId) return;
    if (this.blacklist.has(msg.id)) return;

    // Rate Limiting & Sybil Resistance
    let stats = this.peerStats.get(msg.id);
    if (!stats) {
      stats = { msgCount: 0, lastMsg: 0, rate: 0 };
      this.peerStats.set(msg.id, stats);
    }
    const now = Date.now();
    // Prevent single-tick division-by-zero or bypass by using a minimum 1ms dt
    const dt = Math.max(0.001, (now - stats.lastMsg) / 1000);
    stats.lastMsg = now;
    stats.msgCount++;

    // EMA for message rate
    stats.rate = stats.rate * 0.9 + (1 / dt) * 0.1;

    const rep = this.reputation.get(msg.id) || 0.5;
    const maxRate = 5.0 + rep * 10.0; // Higher reputation allows higher rate

    if (stats.rate > maxRate && stats.msgCount > 50) {
      if (RNG.next() < 0.05)
        UI.log(
          "WARN",
          `Rate limit exceeded for peer ${msg.id.slice(0, 4)}. Rate: ${(stats.rate || 0).toFixed(1)} msg/s`,
        );
      this._adjRep(msg.id, -0.01); // Penalize for spam
      return;
    }

    const key = msg.msgId || `${msg.id}_${msg.t}`;
    if (this.seenFilter.load > 0.8) {
      this.seenFilter = new BloomFilter(4096);
    }
    if (this.seenFilter.has(key)) return;
    
    // Decrement TTL
    if (msg.ttl !== undefined) {
      msg.ttl--;
      if (msg.ttl <= 0) {
        // Drop the packet rather than rebroadcasting
        return;
      }
    }

    this.seenFilter.add(key);
    this.seenCount++;
    this.msgCount++;

    if (msg.pubKey && msg.sig) {
      const isValid = await SwarmIdentity.verify(
        msg.pubKey,
        JSON.stringify({ type: msg.type, payload: msg.payload, t: msg.t, msgId: msg.msgId }),
        msg.sig,
      );
      if (!isValid) {
        UI.log(
          "WARN",
          `Invalid signature from peer ${msg.id}. Dropping message.`,
        );
        this._adjRep(msg.id, -0.2); // Penalize heavily
        return;
      }
    }

    if (!this.peers.has(msg.id) || msg.bloom) {
      const p = {
        gen: msg.gen || "?",
        last: Date.now(),
        bloom: msg.bloom,
        spec: msg.spec || [],
        merkleRoot: msg.merkleRoot || null,
        slotId,
      };
      if (msg.expert) {
        p.expert = SDR.acquire();
        p.expert.b.set(msg.expert);
      }
      this.peers.set(msg.id, p);
      if (msg.bloom) this.syncCount++;

      // Step 29: Theory of Mind
      if (this.agent && this.agent.compassion) {
        this.agent.compassion.updatePeerModel(msg.id, msg);
      }
    } else {
      const p = this.peers.get(msg.id);
      p.last = Date.now();
      if (slotId && !p.slotId) p.slotId = slotId;
      if (msg.spec) p.spec = msg.spec;
      if (msg.merkleRoot) p.merkleRoot = msg.merkleRoot;
      if (msg.expert) {
        if (!p.expert) p.expert = SDR.acquire();
        p.expert.b.set(msg.expert);
      }
      this.peers.set(msg.id, p);

      // Step 29: Theory of Mind
      if (this.agent && this.agent.compassion) {
        this.agent.compassion.updatePeerModel(msg.id, msg);
      }
    }

    // Phase 4: Trigger structural sync if Merkle roots mismatch
    if (msg.merkleRoot && this.agent.graph?.matrix) {
       const myRoot = this.agent.graph.matrix.getMerkleRoot();
       if (myRoot !== msg.merkleRoot && RNG.next() < 0.05) { // 5% chance to request sync to avoid storms
          this._sendTo(msg.id, {
             type: "SYNC_REQUEST",
             payload: { 
                 myRoot, 
                 clock: Date.now(), 
                 nodeSig: this.myId 
             }
          });
       }
    }

    // Phase 4: P2P Attention Distribution
    if (msg.bitBank && BitIntel.attention) {
       const originClock = msg.clock || 0;
       const originSig = msg.nodeSig || msg.id;
       
       if (!this.lastSyncClocks) this.lastSyncClocks = new Map();
       const lastClock = this.lastSyncClocks.get(originSig) || 0;
       
       // Prevent recursive amplification of bit-weights by only importing newer bitBanks
       // and ignoring echo loops from ourselves
       if (originSig !== this.myId && originClock > lastClock) {
           this.lastSyncClocks.set(originSig, originClock);
           BitIntel.attention.importPeerBitBank(msg.bitBank);
       }
    }

    bus.emit("SYS_PEERS", this.peers);
    const ssync = document.getElementById("s-syncs");
    if (ssync) ssync.textContent = this.syncCount;

    if (msg.type === "PING") return;

    if (msg.type === "PEX") {
      if (Array.isArray(msg.payload)) {
        for (const peerId of msg.payload) {
          if (
            peerId !== this.peerId &&
            !this.conns.has(peerId) &&
            !this.blacklist.has(peerId)
          ) {
            if (
              this.conns.size < 20 &&
              this.peer &&
              !this.peer.destroyed &&
              !this.peer.disconnected
            ) {
              this._connectToPeer(peerId);
            }
          }
        }
      }
      return;
    }

    if (msg.type === "HIVE_REQ") {
      const n = this.agent.graph.nodes.get(Sys.hash(msg.payload));
      if (n) {
        this._sendTo(msg.id, {
          type: "HIVE_RES",
          reqId: msg.reqId,
          payload: Array.from(n.sdr.b),
          fit: this.agent.fitness,
          gen: this.agent.generation,
        });
        UI.log(
          "HIV",
          `Answered Swarm targeted call for concept [${msg.payload}]`,
        );
      }
      return;
    }
    if (msg.type === "HIVE_RES") {
      const sdr = SDR.acquire();
      sdr.b.set(msg.payload);
      window.dispatchEvent(
        new CustomEvent("hive_res", {
          detail: {
            reqId: msg.reqId,
            sdr,
            fit: msg.fit || 0,
            gen: msg.gen || 1,
            peerId: msg.id,
          },
        }),
      );
      return;
    }

    if (msg.type === "HIVE_PROPOSE") {
      const { concept, sdr } = msg.payload;
      const proposedSDR = SDR.acquire();
      proposedSDR.b.set(sdr);
      const n = this.agent.graph.nodes.get(Sys.hash(concept));

      let vote = "REJECT";
      if (n) {
        // We know this concept. Vote based on non-Euclidean similarity.
        const sim = n.sdr.hybridSimilarity(proposedSDR);
        if (sim > 0.5) vote = "ACCEPT";
      } else {
        // We don't know this concept. Vote ACCEPT if the SDR is well-formed (density check)
        const density = Bitwise.popcount256(proposedSDR.b, 0) / 256;
        if (density > 0.01 && density < 0.5) vote = "ACCEPT";
      }

      this._sendTo(msg.id, { type: "HIVE_VOTE", reqId: msg.reqId, vote });
      SDR.release(proposedSDR);
      return;
    }

    if (msg.type === "HIVE_VOTE") {
      window.dispatchEvent(
        new CustomEvent("hive_vote", {
          detail: { reqId: msg.reqId, vote: msg.vote, peerId: msg.id },
        }),
      );
      return;
    }

    // Step 90: Swarm-Distributed Task Execution
    if (msg.type === "TASK_REQUEST") {
      const taskSDR = SDR.acquire();
      taskSDR.b.set(msg.sdr);
      const expertiseSim = this.expertise.hybridSimilarity(taskSDR);
      SDR.release(taskSDR);

      // If we are an expert in this domain, bid/execute
      if (expertiseSim > 0.3 && RNG.next() < 0.5) {
        UI.log(
          "SWM",
          `Accepting distributed task: [${msg.payload}] (Expertise Match: ${(expertiseSim || 0).toFixed(2)})`,
        );
        VM.schedule(async () => {
          const result = await this.agent.reasoning.answerQuery(msg.payload);
          this._sendTo(msg.id, {
            type: "TASK_RESPONSE",
            reqId: msg.reqId,
            payload: result,
            tool: msg.tool,
          });
        }, "SwarmTask");
      }
      return;
    }

    if (msg.type === "TASK_RESPONSE") {
      UI.log(
        "SWM",
        `Received distributed task result from ${msg.id.slice(0, 4)}`,
      );
      VM.schedule(() => this.agent.ingest(msg.payload, 0.4), "SwarmTaskResult");
      this._adjRep(msg.id, 0.1);
      return;
    }

    // Swarm Experience Sharing
    if (msg.type === "EXP" && msg.payload) {
      const { state, action, reward, nextState } = msg.payload;
      if (state && action && reward > 0.8) {
        // Only log occasionally to avoid spam
        if (RNG.next() < 0.05)
          UI.log(
            "SWM",
            `Ingested social experience from ${msg.id.slice(0, 4)}`,
          );

        VM.schedule(() => {
          BitIntel.rl.ingestSwarmExperience(state, action, reward, nextState);
          // Small reputation boost for sharing useful knowledge
          this._adjRep(msg.id, 0.05);
        }, "SwarmExpIngest");
      }
      return;
    }

    if (msg.type === "RULE_GOSSIP" && msg.payload) {
      const { actionHash, state, delta, successRate } = msg.payload;
      if (state && delta && successRate > 0.7) {
        this.learnCount++;
        VM.schedule(() => {
          const stateSDR = SDR.acquire();
          stateSDR.b.set(state);
          const deltaSDR = SDR.acquire();
          deltaSDR.b.set(delta);

          // Test rule locally before fully adopting
          const localPrediction = BitIntel.inference.predict(
            actionHash,
            stateSDR,
          );
          const localSim = localPrediction.delta.hybridSimilarity(deltaSDR);

          if (localSim > 0.8) {
            // We already know this or something very similar, boost our own rule
            BitIntel.inference.learn(stateSDR, deltaSDR, 0.1, actionHash);
          } else {
            // Novel rule from peer, adopt with moderate weight
            BitIntel.inference.learn(stateSDR, deltaSDR, 0.3, actionHash);
            if (RNG.next() < 0.05)
              UI.log(
                "SWM",
                `Adopted high-success rule from peer ${msg.id.slice(0, 4)}`,
              );
          }
          this._adjRep(msg.id, 0.02);
          SDR.release(stateSDR);
          SDR.release(deltaSDR);
        }, "SwarmRuleIngest");
      }
      return;
    }

    let displayPayload = msg.payload || "";
    if (typeof displayPayload === "object") {
      if (msg.type === "HTM_GOSSIP")
        displayPayload = `Shared sequence: ... -> ${displayPayload.lbl}`;
      else if (msg.type === "TOOL_GOSSIP")
        displayPayload = `Gossiping tool: ${displayPayload.name}`;
      else if (msg.type === "GOAL_GOSSIP")
        displayPayload = `Broadcasting goal: ${displayPayload.desc}`;
      else if (msg.type === "MEM_GOSSIP")
        displayPayload = `Broadcasting memory: ${displayPayload.type}`;
      else if (msg.type === "TASK_DELEGATION")
        displayPayload = `Delegating task: ${displayPayload.task?.desc}`;
      else displayPayload = JSON.stringify(displayPayload);
    }
    UI.gossip(msg.id, msg.type, displayPayload, false);

    if (msg.type === "GOSSIP" && msg.payload) {
      this.learnCount++;
      VM.schedule(() => {
        // Epistemic Autonomy & BFT Debate (AGENTS.md Mandate):
        // Route natural language gossip through non-blocking SwarmGossipDebateEngine
        if (this.agent?.swarmDebateEngine) {
          this.agent.swarmDebateEngine.ingestGossipAsync({
            text: msg.payload,
            peerId: msg.id,
            timestamp: msg.t || Date.now()
          });
        } else {
          this.agent.ingest(msg.payload, 0.2);
        }

        // Asynchronous Telemetry Model: Hive consensus & BFT semantic debate operate strictly
        // as non-blocking, fire-and-forget background telemetry without holding VM concurrency slots
        const tokens = Sys.tokenize(msg.payload).filter(w => !Sys.stopWords.has(w.toLowerCase()) && w.length > 2);
        const mainConcept = tokens.length > 0 ? tokens[0] : (msg.payload.split(" ")[0] || msg.payload);
        if (this.hasActivePeers() && BitIntel.isNovel(mainConcept) && RNG.next() < 0.3) {
          (async () => {
            try {
              const consensus = await this.getHiveConsensus(mainConcept);
              if (consensus) {
                const isLogicallyCoherent = await this._debateEpistemicCoherence(msg.payload, consensus);
                if (isLogicallyCoherent) {
                  this._adjRep(msg.id, 0.05);
                } else {
                  UI.log("HIV", `BFT Semantic Debate advisory: Divergent reality detected for [${msg.payload.substring(0, 20)}...].`);
                  this._adjRep(msg.id, -0.15);
                }
                SDR.release(consensus);
              }
            } catch (e) {
              // Non-blocking background telemetry error safely caught
            }
          })();
        }
      }, "SwarmIngest");
    } else if (msg.type === "QUERY" && msg.payload) {
      this.queryCount++;
      VM.schedule(async () => {
        const a = await this.agent.reasoning.answerQuery(msg.payload);
        setTimeout(
          () =>
            this._sendTo(msg.id, {
              type: "RESPONSE",
              payload: a,
              gen: this.agent.generation,
            }),
          500 + RNG.next() * 1500,
        );
      }, "SwarmQuery");
    } else if (msg.type === "RESPONSE" && msg.payload) {
      this._adjRep(msg.id, 0.05);
      this.learnCount++;
      VM.schedule(
        () => this.agent.ingest(msg.payload, 0.25),
        "SwarmResponseLearn",
      );
    } else if (msg.type === "LEARN" && msg.payload) {
      this.learnCount++;
      VM.schedule(() => this.agent.ingest(msg.payload, 0.25), "SwarmLearn");
    } else if (msg.type === "TOOL_GOSSIP" && msg.payload) {
      if (typeof localStorage === "undefined" || localStorage.getItem("acceptToolGossip") !== "true") return;

      // Require peer to be in allowlist
      const allowlistStr = (typeof localStorage !== "undefined" && localStorage.getItem("swarmAllowlist")) || "[]";
      let allowlist = [];
      try {
        allowlist = JSON.parse(allowlistStr);
      } catch (e) {}
      if (!allowlist.includes(msg.id)) {
        return; // reject tool gossip from non-allowlisted peers
      }

      const rep = this.reputation.get(msg.id) || 0.5;
      if (rep < 0.9) {
        this._adjRep(msg.id, -0.1);
        return; // reject tool gossip from low-trust peers
      }

      this.learnCount++;
      VM.schedule(async () => {
        // payload format: name|desc|code
        let parts = msg.payload.split("|");
        if (parts.length >= 3) {
          let name = parts[0].trim();
          let desc = parts[1].trim();
          let code = parts.slice(2).join("|").trim();

          // Check if we already have it
          if (ToolForge && !ToolForge.registry.has(name)) {
            UI.log(
              "SWM",
              `Received novel tool [${name}] from peer. Testing in worker sandbox...`,
            );

            try {
              // Route through runInWorker for validation
              const workerResult = await ToolForge.runInWorker(
                code,
                "test",
                5000,
              );

              // If it didn't crash the worker, we can deploy it
              const success = ToolForge.synthesize(
                name,
                code,
                `${desc} (from Swarm)`,
                "swarm",
              );
              if (success) {
                UI.log("SWM", `Successfully integrated swarm tool [${name}]`);
                this._adjRep(msg.id, 0.2); // Big reputation boost for good tools

                // Log to tools_audit VFS file
                const auditLog = `[${new Date().toISOString()}] Peer ${msg.id} provided tool ${name}:\n${code}\n\n`;
                if (VFS) {
                  let existingLog = VFS.read("/tools_audit.txt") || "";
                  VFS.write("/tools_audit.txt", existingLog + auditLog);
                }
              } else {
                this._adjRep(msg.id, -0.05); // Penalty for bad tools
              }
            } catch (e) {
              UI.log(
                "SWM",
                `Rejected gossiped tool [${name}]: Worker test failed - ${e.message}`,
              );
              this._adjRep(msg.id, -0.3); // Big penalty for malicious/crashing tools
            }
          }
        }
      }, "SwarmToolGossip");
    } else if (msg.type === "GOAL_GOSSIP" && msg.payload) {
      VM.schedule(async () => {
        if (
          !this.agent ||
          !this.agent.metaprocess ||
          !this.agent.metaprocess.goalManager
        )
          return;
        const gm = this.agent.metaprocess.goalManager;
        const peerGoal = msg.payload.desc;

        // Step 104: Multi-Agent Goal Collaboration
        // Check if we have the same goal
        const myGoal = gm.getCurrentGoal();
        if (myGoal && myGoal.desc === peerGoal) {
          UI.log(
            "SWM",
            `Goal alignment detected with ${msg.id.slice(0, 4)} on: "${peerGoal}"`,
          );

          const peerInfo = this.peers.get(msg.id);
          if (!peerInfo || !peerInfo.expert) return;

          // Step 110: Swarm-Level Goal Delegation based on Expertise
          let tasksToShare = [];
          let tasksToKeep = [];

          for (let task of gm.taskQueue) {
            // Encode task description to SDR
            let taskSDR = HierarchicalBinder.encodeSentenceSDR(task.desc);

            // Calculate overlap with peer's expertise
            const tb = taskSDR.b;
            const pb = peerInfo.expert.b;
            let overlap = Bitwise.popcount256And(tb, 0, pb, 0);

            // If overlap is significant, delegate to peer
            if (overlap > 10) {
              tasksToShare.push(task);
            } else {
              tasksToKeep.push(task);
            }
            SDR.release(taskSDR);
          }

          // Fallback: if no specific expertise match, share half
          if (tasksToShare.length === 0 && gm.taskQueue.length > 1) {
            tasksToShare = gm.taskQueue.splice(
              Math.floor(gm.taskQueue.length / 2),
            );
            tasksToKeep = gm.taskQueue;
          }

          if (tasksToShare.length > 0) {
            gm.taskQueue = tasksToKeep;
            this._sendTo(msg.id, {
              type: "GOAL_COLLAB",
              payload: { goal: peerGoal, tasks: tasksToShare },
            });
            UI.log(
              "SWM",
              `Formed sub-swarm. Delegated ${tasksToShare.length} tasks to ${msg.id.slice(0, 4)} based on expertise.`,
            );
          }
        }
      }, "SwarmGoalGossip");
    } else if (msg.type === "GOAL_COLLAB" && msg.payload) {
      VM.schedule(async () => {
        if (
          !this.agent ||
          !this.agent.metaprocess ||
          !this.agent.metaprocess.goalManager
        )
          return;
        const gm = this.agent.metaprocess.goalManager;
        const { goal, tasks } = msg.payload;

        const myGoal = gm.getCurrentGoal();
        if (myGoal && myGoal.desc === goal) {
          UI.log(
            "SWM",
            `Received ${tasks.length} delegated tasks from ${msg.id.slice(0, 4)} for goal: "${goal}"`,
          );
          // Add received tasks to the front of our queue
          gm.taskQueue.unshift(...tasks);
        }
      }, "SwarmGoalCollab");
    } else if (msg.type === "EXPERIENCE_GOSSIP" && msg.payload) {
      VM.schedule(async () => {
        const { state, action, reward, nextState } = msg.payload;
        if (state && action && typeof reward === "number") {
          UI.log(
            "SWM",
            `Received experience gossip from ${msg.id.slice(0, 4)} for tool [${action}] (Reward: ${(reward || 0).toFixed(2)})`,
          );
          if (BitIntel && BitIntel.rl) {
            BitIntel.rl.ingestSwarmExperience(
              state,
              action,
              reward,
              nextState,
            );
          }

          // Step 39: Self-Supervised Learning from Swarm Gossip
          // If the reward is negative, record it as an anti-pattern
          if (
            reward < -0.1 &&
            BitIntel &&
            BitIntel.recordAntiPattern
          ) {
            const stateSDR = SDR.acquire();
            stateSDR.b.set(state);
            BitIntel.recordAntiPattern(
              action,
              stateSDR,
              `Swarm peer ${msg.id.slice(0, 4)} reported failure.`,
            );
            SDR.release(stateSDR);
          }
        }
      }, "SwarmExperienceGossip");
    } else if (msg.type === "MEMORY_SYNC" && msg.payload) {
      VM.schedule(async () => {
        // Step 106: Swarm-Level Memory Synchronization (Vector Federated Learning)
        const { summary, type, sdrVector } = msg.payload;
        UI.log(
          "SWM",
          `Ingesting swarm memory sync: [${type}] from ${msg.id.slice(0, 4)}`,
        );

        // Append to our own long-term memory
        const longTermPath = "/memory/long_term.txt";
        const timestamp = new Date().toISOString().split("T")[0];
        const entry = `\n\n--- ${timestamp} (Swarm Sync: ${msg.id.slice(0, 4)}) ---\n${summary}`;

        if (VFS) {
          VFS.append(longTermPath, entry);
        }

        // Vector Federated Learning: Ingest peer's SDR into our local representations
        if (sdrVector && this.agent && this.agent.workingMemory) {
           const incomingSdr = SDR.acquire();
           incomingSdr.b.set(sdrVector);
           
           // Bias our working memory context towards the swarm consensus
           this.agent.workingMemory.contextSDR.bindMut(incomingSdr);
           this.agent.workingMemory.contextSDR.sparsify(24);
           
           // Optional structural extraction directly from the peer's SDR
           const hashStr = "swarm_memory_" + Sys.hash(summary).toString(16);
           const addedNodeId = this.agent.graph.addNode(hashStr, incomingSdr);
           const addedNode = this.agent.graph.nodes.get(addedNodeId);
           if (addedNode) addedNode.flags |= 64;
        }

        // Optionally ingest the summary into the graph
        if (this.agent && summary && typeof summary === "string") {
          this.agent.ingest(summary, 0.5);
        }
      }, "SwarmMemorySync");
    } else if (msg.type === "SYNC_REQUEST" && msg.payload) {
      VM.schedule(async () => {
         // Respond with a sample of our active memory content for reconciliation
         if (this.agent && this.agent.workingMemory) {
            this._sendTo(msg.id, {
               type: "SYNC_RESPONSE",
               payload: { 
                  summary: `Decentralized swarm epistemic state aligned across peer mesh`, 
                  sdrVector: Array.from(this.agent.workingMemory.contextSDR.b)
               }
            });
         }
      }, "SwarmMerkleSync");
    } else if (msg.type === "SYNC_RESPONSE" && msg.payload) {
      VM.schedule(async () => {
         UI.log("SWM", `Receiving Merkle struct-sync response from ${msg.id.slice(0, 4)}`);
         if (msg.payload.sdrVector && this.agent && this.agent.workingMemory) {
            const incomingSdr = SDR.acquire();
            incomingSdr.b.set(msg.payload.sdrVector);
            this.agent.workingMemory.contextSDR.bindMut(incomingSdr);
            this.agent.workingMemory.contextSDR.sparsify(20);
            SDR.release(incomingSdr);
         }
      }, "SwarmMerkleSyncReceive");
    } else if (msg.type === "TASK_DELEGATION" && msg.payload) {
      VM.schedule(async () => {
        if (
          !this.agent ||
          !this.agent.metaprocess ||
          !this.agent.metaprocess.goalManager
        )
          return;
        const { task, reqId } = msg.payload || {};
        const requestLabel = typeof reqId === "string" ? reqId.slice(0, 4) : "invalid";
        const taskDescription = typeof task?.desc === "string"
          ? task.desc.slice(0, 160)
          : "(invalid task description)";

        UI.log(
          "SWM",
          `Received delegated task from ${String(msg.id || "unknown").slice(0, 4)}: "${taskDescription}" (ReqId: ${requestLabel})`,
        );

        // Resolve legacy description-only requests before queue admission.
        // The helper copies only safe executable fields from the remote payload.
        const accepted = this._acceptDelegatedTask(task, msg.id, reqId);
        if (!accepted) {
          UI.log("WARN", `Rejected delegated task ${requestLabel}: request failed validation or queue admission.`);
        }
      }, "SwarmTaskDelegation");
    } else if (msg.type === "TASK_DELEGATION_RESPONSE" && msg.payload) {
      VM.schedule(async () => {
        const { reqId, result, success } = msg.payload;
        UI.log(
          "SWM",
          `Received delegation response for ${reqId.slice(0, 4)}: ${success ? "SUCCESS" : "FAILURE"}`,
        );

        // Dispatch event so the delegator can resume
        window.dispatchEvent(
          new CustomEvent("swarm_delegation_res", {
            detail: { reqId, result, success, peerId: msg.id },
          }),
        );
      }, "SwarmTaskDelegationRes");
    } else if (msg.type === "HTM_GOSSIP" && msg.payload) {
      this.learnCount++;
      VM.schedule(() => {
        const key = msg.payload.lbl;
        let entry = this.htmBuffer.get(key);
        if (!entry) {
          entry = {
            count: 0,
            ctx: msg.payload.ctx,
            next: msg.payload.next,
            lbl: msg.payload.lbl,
            peers: new Set(),
          };
          this.htmBuffer.set(key, entry);
        }
        if (!entry.peers.has(msg.id)) {
          entry.peers.add(msg.id);
          entry.count++;

          const ctx = SDR.acquire();
          ctx.b.set(entry.ctx);
          const next = SDR.acquire();
          next.b.set(entry.next);

          if (entry.count >= 2) {
            // Strong commit
            for (let i = 0; i < 3; i++) BitIntel.temporal.learn(ctx, next);
            if (RNG.next() < 0.3)
              UI.log(
                "HIV",
                `Swarm consensus reached on temporal sequence: ... -> [${entry.lbl}]`,
              );
            this.htmBuffer.delete(key);
            this._adjRep(msg.id, 0.05);
          } else {
            // Weak commit
            BitIntel.temporal.learn(ctx, next);
            if (RNG.next() < 0.05)
              UI.log(
                "HIV",
                `Learned temporal sequence from peer ${msg.id.slice(0, 4)}: ... -> [${msg.payload.lbl}]`,
              );
          }
          SDR.release(ctx);
          SDR.release(next);
        }
      }, "SwarmHTM");
    }
  }

  _acceptDelegatedTask(task, delegatorId, reqId) {
    const goalManager = this.agent?.metaprocess?.goalManager;
    const desc = typeof task?.desc === "string" ? task.desc.trim() : "";
    const cleanDelegatorId = typeof delegatorId === "string" ? delegatorId.trim() : "";
    const cleanReqId = typeof reqId === "string" ? reqId.trim() : "";
    const reject = reason => {
      if (cleanReqId && cleanDelegatorId) {
        this.sendDelegationResponse(
          cleanReqId,
          cleanDelegatorId,
          `Unable to execute delegated task: ${reason}.`,
          false,
        );
      }
      UI.log("WARN", `Rejected delegated task ${cleanReqId || "(missing request id)"}: ${reason}`);
      return false;
    };

    if (!goalManager || !desc || !cleanDelegatorId || !cleanReqId) {
      return reject("missing task queue, description, delegator or request id");
    }
    if (desc.length > 1000 || cleanReqId.length > 256 || cleanDelegatorId.length > 256) {
      return reject("delegated task metadata exceeds the accepted size limit");
    }

    let grounded = task;
    if (typeof grounded?.tool !== "string" || !grounded.tool.trim()) {
      try {
        grounded = this.agent?.actionStream?.groundGoalToAction(desc) || null;
      } catch (error) {
        grounded = null;
      }
    }

    const tool = typeof grounded?.tool === "string" ? grounded.tool.trim() : "";
    const toolIsRegistered = Boolean(tool && ToolForge.registry?.has(tool));
    if (!tool || !toolIsRegistered) {
      const reason = !tool
        ? `no executable tool could be grounded for "${desc}"`
        : `tool [${tool}] is not registered on this peer`;
      return reject(reason);
    }

    const args = typeof grounded.args === "string"
      ? grounded.args.trim()
      : (typeof task.args === "string" ? task.args.trim() : "");
    if (args.length > 12000) {
      return reject("tool arguments exceed the 12000-character limit");
    }

    if (!Array.isArray(goalManager.taskQueue)) goalManager.taskQueue = [];
    const maxTasks = Number.isInteger(goalManager.maxTasks) && goalManager.maxTasks > 0
      ? goalManager.maxTasks
      : 32;
    if (goalManager.taskQueue.length >= maxTasks) {
      return reject(`local task queue is full (${goalManager.taskQueue.length}/${maxTasks})`);
    }

    // Only copy the executable contract. Never trust peer-supplied local goal,
    // parent, dependency, sequence, retry, SDR or args-template metadata.
    const delegatedTask = {
      desc,
      tool,
      args,
      priority: Number.isFinite(task.priority)
        ? Math.max(0, Math.min(5, task.priority))
        : 1.0,
      enqueuedAt: Date.now(),
      retryCount: 0,
      delegatorId: cleanDelegatorId,
      reqId: cleanReqId,
      delegatedExecution: true,
    };
    goalManager.taskQueue.unshift(delegatedTask);
    UI.log(
      "SWM",
      `Admitted delegated task "${desc}" as executable [${tool}] (ReqId: ${cleanReqId.slice(0, 4)})`,
    );
    return true;
  }

  async delegateTask(task, targetAgentId, requestId = null) {
    if (!task || !targetAgentId) return null;
    const reqId = typeof requestId === "string" && requestId.trim()
      ? requestId
      : Sys.uuid();
    const sent = await this._sendTo(targetAgentId, {
      type: "TASK_DELEGATION",
      payload: { task, reqId },
    });
    if (!sent) {
      UI.log(
        "WARN",
        `Delegation "${task.desc || "unnamed task"}" was not sent: no peer transport accepted the request.`,
      );
      return null;
    }
    UI.log(
      "SWM",
      `Delegated task "${task.desc}" to ${targetAgentId.slice(0, 4)} (ReqId: ${reqId.slice(0, 4)})`,
    );
    return reqId;
  }

  sendDelegationResponse(reqId, targetId, result, success = true) {
    this._sendTo(targetId, {
      type: "TASK_DELEGATION_RESPONSE",
      payload: { reqId, result, success },
    });
    UI.log(
      "SWM",
      `Sent delegation response for ${reqId.slice(0, 4)} to ${targetId.slice(0, 4)}`,
    );
  }

  /**
   * Phase 17: Byzantine Fault Tolerant (BFT) Semantic Debate
   * Uses the local LogicEngine to mathematically verify if the proposed
   * swarm consensus contradicts any hard-coded local logic or axioms.
   */
  async _debateEpistemicCoherence(gossipText, consensusSDR) {
    if (!this.agent || !this.agent.reasoning || !this.agent.reasoning.logicEngine) return true;
    
    // We run a quick deduction simulation to see if the gossip contradicts existing knowledge
    const logicEngine = this.agent.reasoning.logicEngine;
    
    // Create a temporary hypothesis
    const hypothesisSDR = SDR.simHash(gossipText);
    
    // Calculate quantum phase overlap with the proposed swarm consensus
    const overlap = typeof hypothesisSDR.quantumPhaseSimilarity === "function"
      ? hypothesisSDR.quantumPhaseSimilarity(consensusSDR)
      : hypothesisSDR.hybridSimilarity(consensusSDR);
    SDR.release(hypothesisSDR);

    // If the swarm consensus SDR wildly diverges from the actual text's hashing, 
    // it implies the swarm is poisoned or hallucinating a different reality.
    
    // Evaluate natural language gossip contextual alignment using BitwiseSemanticCloud
    if (this.agent && this.agent.graph) {
      const tokens = Sys.tokenize(gossipText.toLowerCase());
      if (tokens.length > 2) {
        const cloudCoherence = BitwiseSemanticCloud.evaluateSentenceCloudCoherence(tokens, this.agent.graph);
        if (cloudCoherence < 0.05 && this.agent.graph.nodes.size > 10) {
           UI.log("HIV", `Semantic Cloud divergence detected for gossip: "${gossipText.substring(0, 30)}..." (Coherence: ${cloudCoherence.toFixed(2)})`);
        }
      }
    }

    if (overlap < 0.15) {
      return false; // Divergent reality track
    }

    // Phase 18: HTM Temporal Sequence & Bayesian Gating Validation
    if (BitIntel.temporal && typeof BitIntel.temporal.evaluateSequence === "function" && this.agent && this.agent.graph) {
      const tokens = Sys.tokenize(gossipText.toLowerCase()).filter(w => !Sys.stopWords.has(w) && w.length > 2);
      if (tokens.length >= 2) {
        const claimSDRs = [];
        for (const tok of tokens) {
          const node = this.agent.graph.nodes.get(Sys.hash(tok));
          if (node && node.sdr) {
            claimSDRs.push(node.sdr.clone());
          } else {
            claimSDRs.push(SDR.simHash(tok));
          }
        }
        const htmEval = BitIntel.temporal.evaluateSequence(claimSDRs);
        claimSDRs.forEach(s => SDR.release(s));

        if (!htmEval.admitted) {
          UI.log("HIV", `HTM Sequence Pooling rejected Byzantine gossip: "${gossipText.substring(0, 35)}..." (LogOdds: ${htmEval.logOdds.toFixed(2)}, Surprise: ${htmEval.meanSurprise.toFixed(2)})`);
          return false;
        }
      }
    }
    
    // Optionally check if LogicEngine's internal consistency engine rejects it
    if (this.agent.reasoning.consistency) {
       const consistencyCheck = await this.agent.reasoning.consistency.verifyConsistency(gossipText, consensusSDR);
       if (!consistencyCheck.consistent) {
          return false;
       }
    }
    
    return true;
  }

  async getHiveConsensus(concept) {
    if (!this.hasActivePeers()) {
      UI.log("HIV", `No active swarm peers connected. Bypassing hive consensus for [${concept}].`);
      return null;
    }
    const reqId = Sys.uuid();
    window.dispatchEvent(
      new CustomEvent("hive_req_start", {
        detail: { reqId, concept, timestamp: Date.now() },
      }),
    );

    const h1 = Sys.murmur32(concept, 0x811c) % 1024;
    const h2 = Sys.murmur32(concept, 0xdead) % 1024;
    const h3 = Sys.murmur32(concept, 0xc4ac) % 1024;

    let sentTargeted = false;

    for (const [peerId, pInfo] of this.peers.entries()) {
      if (pInfo.bloom) {
        const b = pInfo.bloom;
        if (
          b[h1 >> 5] & (1 << (h1 & 31)) &&
          b[h2 >> 5] & (1 << (h2 & 31)) &&
          b[h3 >> 5] & (1 << (h3 & 31))
        ) {
          this._sendTo(peerId, { type: "HIVE_REQ", payload: concept, reqId });
          sentTargeted = true;
        }
      }
    }

    if (!sentTargeted) {
      UI.log(
        "HIV",
        `No peers guarantee [${concept}]. Broadcasting Holographic Request...`,
      );
      this._send({ type: "HIVE_REQ", payload: concept, reqId });
    } else {
      UI.log(
        "HIV",
        `Targeted Swarm Query sent via Bitwise Bloom match for [${concept}]`,
      );
    }

    // Phase 1: Collect initial proposals
    const proposals = await new Promise((resolve) => {
      const responses = [];
      const handler = (e) => {
        if (e.detail.reqId === reqId)
          responses.push({
            sdr: e.detail.sdr,
            fit: e.detail.fit,
            gen: e.detail.gen,
            peerId: e.detail.peerId,
          });
      };
      window.addEventListener("hive_res", handler);

      setTimeout(() => {
        window.removeEventListener("hive_res", handler);
        resolve(responses);
      }, 1000); // 1 second for Phase 1
    });

    if (proposals.length === 0) {
      window.dispatchEvent(
        new CustomEvent("hive_consensus_end", {
          detail: { reqId, result: null, timestamp: Date.now() },
        }),
      );
      return null;
    }

    // Calculate proposed centroid
    const proposedSDR = this._resolveConsensus(proposals);

    // Phase 2: Propose and Vote (Simplified Paxos/Raft-like commit)
    UI.log(
      "HIV",
      `Phase 1 complete. Proposing centroid SDR to swarm for [${concept}]...`,
    );
    this._send({
      type: "HIVE_PROPOSE",
      payload: { concept, sdr: Array.from(proposedSDR.b) },
      reqId,
    });

    const votes = await new Promise((resolve) => {
      let accepts = 0;
      let rejects = 0;
      const handler = (e) => {
        if (e.detail.reqId === reqId) {
          if (e.detail.vote === "ACCEPT") accepts++;
          else rejects++;
        }
      };
      window.addEventListener("hive_vote", handler);

      setTimeout(() => {
        window.removeEventListener("hive_vote", handler);
        resolve({ accepts, rejects });
      }, 1000); // 1 second for Phase 2
    });

    // Finalize
    if (votes.accepts >= votes.rejects && votes.accepts > 0) {
      UI.log(
        "HIV",
        `Consensus reached for [${concept}]. Accepts: ${votes.accepts}, Rejects: ${votes.rejects}`,
      );
      window.dispatchEvent(
        new CustomEvent("hive_consensus_end", {
          detail: { reqId, result: proposedSDR, timestamp: Date.now() },
        }),
      );
      return proposedSDR;
    } else {
      UI.log(
        "HIV",
        `Consensus failed for [${concept}]. Accepts: ${votes.accepts}, Rejects: ${votes.rejects}`,
      );
      window.dispatchEvent(
        new CustomEvent("hive_consensus_end", {
          detail: { reqId, result: null, timestamp: Date.now() },
        }),
      );
      if (proposedSDR) {
        SDR.release(proposedSDR);
      }
      return null;
    }
  }

  _resolveConsensus(responses) {
    if (responses.length === 1) {
      if (responses[0].peerId) this._adjRep(responses[0].peerId, 0.05);
      return responses[0].sdr;
    }

    let maxScore = -1;
    let bestIdx = 0;

    for (let i = 0; i < responses.length; i++) {
      let density = 0;
      for (let j = 0; j < responses.length; j++) {
        if (i !== j) {
          const cosSim = responses[i].sdr.cosine(responses[j].sdr);
          const pDist = Bitwise.poincareDistance(responses[i].sdr.b, responses[j].sdr.b);
          density += 0.5 * cosSim + 0.5 * (1.0 / (1.0 + pDist));
        }
      }
      let weight = (responses[i].fit + 0.1) * Math.sqrt(responses[i].gen);
      let score = density * weight;

      if (score > maxScore) {
        maxScore = score;
        bestIdx = i;
      }
    }

    const winner = responses[bestIdx];
    if (winner.peerId) this._adjRep(winner.peerId, 0.1);

    const bestSDR = winner.sdr;
    const cluster = responses
      .filter((r) => {
        const sim = r.sdr.hybridSimilarity(bestSDR);
        if (sim > 0.5 && r !== winner && r.peerId) {
          this._adjRep(r.peerId, 0.05);
        }
        return sim > 0.5;
      })
      .map((r) => r.sdr);

    let resultSDR;
    if (cluster.length > 1) {
      resultSDR = SDR.centroid(cluster);
    } else {
      resultSDR = bestSDR.clone();
    }

    for (let i = 0; i < responses.length; i++) {
      if (responses[i].sdr) {
        SDR.release(responses[i].sdr);
      }
    }

    return resultSDR;
  }

  // Step 90: Swarm-Distributed Task Execution
  requestTask(desc, tool) {
    if (!this.hasActivePeers()) {
      UI.log("SWM", `No active swarm peers connected to execute task [${desc}].`);
      return;
    }
    const sdr = SDR.simHash(desc);
    const reqId = Sys.uuid();
    UI.log("SWM", `Broadcasting task request: [${desc}] via tool [${tool}]`);
    this._send({
      type: "TASK_REQUEST",
      payload: desc,
      tool: tool,
      sdr: Array.from(sdr.b),
      reqId,
    });
    SDR.release(sdr);
  }

  gossip(lbl) {
    if (!this.hasActivePeers() || !lbl) return;
    // Ensure gossip payload contains valid natural language tokens and is not raw code/logs
    const naturalTokens = Sys.filterNaturalLanguageTokens(Sys.tokenize(String(lbl)));
    if (naturalTokens.length === 0) return;

    let payloadText = lbl;
    if (this.agent && this.agent.graph && typeof lbl === "string") {
      const neighbors = typeof this.agent.graph.getNeighbors === "function" ? this.agent.graph.getNeighbors(lbl, true) : [];
      if (neighbors && neighbors.length > 0 && typeof NaturalLanguageSynthesizer.realizeCompositionalFrame === "function") {
        const neighborId = neighbors[0]?.id || neighbors[0];
        const targetNode = this.agent.graph.nodes?.get(neighborId);
        if (targetNode && targetNode.lbl) {
          payloadText = NaturalLanguageSynthesizer.realizeCompositionalFrame(
            { agent: "The autonomous agent", action: "explore", theme: lbl },
            { agent: "The autonomous agent", action: "relate", theme: targetNode.lbl },
            "causal"
          );
        }
      }
      if (!payloadText || payloadText === lbl) {
        const sentence = NaturalLanguageSynthesizer.synthesizeFromGrammaticalCloud(
          lbl,
          this.agent.graph,
        );
        if (sentence && sentence.length > 5) {
          payloadText = sentence;
        }
      }
    }

    this.gossipCount++;
    // Circuit breaker for gossip
    this._gossipHistory = this._gossipHistory || [];
    this._gossipHistory.push(payloadText);
    if (this._gossipHistory.length > 20) this._gossipHistory.shift();
    if (this._gossipHistory.filter((x) => x === payloadText).length > 5) {
      UI.log(
        "SYS",
        `Swarm circuit breaker: Suppressing repetitive gossip [${payloadText}]`,
      );
      return;
    }
    this._send({ type: "GOSSIP", payload: payloadText, gen: this.agent.generation });
    UI.gossip(this.myId, "GOSSIP", payloadText, true);
  }

  gossipRule(stateSDR, deltaSDR, successRate, actionHash = null) {
    if (!this.hasActivePeers()) return;
    if (!this._canBroadcast("RULE_GOSSIP", 300000)) return; // 5 min cooldown
    this._send({
      type: "RULE_GOSSIP",
      payload: {
        actionHash,
        state: Array.from(stateSDR.b),
        delta: Array.from(deltaSDR.b),
        successRate,
      },
      gen: this.agent.generation,
    });
    if (RNG.next() < 0.1)
      UI.gossip(
        this.myId,
        "RULE",
        `Gossiping high-performance inference rule...`,
        true,
      );
  }
  query(q) {
    if (!this.hasActivePeers()) return;
    this.queryCount++;

    // Circuit breaker for queries
    this._queryHistory = this._queryHistory || [];
    this._queryHistory.push(q);
    if (this._queryHistory.length > 20) this._queryHistory.shift();
    if (this._queryHistory.filter((x) => x === q).length > 5) {
      UI.log(
        "SYS",
        `Swarm circuit breaker: Suppressing repetitive query [${q}]`,
      );
      return;
    }

    const sdr = SDR.simHash(q);
    const experts = this.findExperts(sdr);

    if (experts.length > 0 && experts[0].score > 0.15) {
      const targets = experts.slice(0, 3);
      targets.forEach((t) => {
        this._sendTo(t.id, {
          type: "QUERY",
          payload: q,
          gen: this.agent.generation,
        });
      });
      UI.log(
        "HIV",
        `Routing query [${q}] to ${targets.length} experts (Top: ${(experts[0].score || 0).toFixed(2)})`,
      );
    } else {
      this._send({ type: "QUERY", payload: q, gen: this.agent.generation });
    }
    UI.gossip(this.myId, "QUERY", q, true);
  }
  respond(concept) {
    if (!this.hasActivePeers()) return;
    this._send({ type: "LEARN", payload: concept, gen: this.agent.generation });
    UI.gossip(this.myId, "LEARN", `Sharing: ${concept}`, true);
  }
  gossipHTM(ctxSDR, nextSDR, lbl) {
    if (!this.hasActivePeers()) return;
    const payload = {
      ctx: Array.from(ctxSDR.b),
      next: Array.from(nextSDR.b),
      lbl: lbl,
    };
    this._send({
      type: "HTM_GOSSIP",
      payload: payload,
      gen: this.agent.generation,
    });
    if (RNG.next() < 0.1)
      UI.gossip(this.myId, "HTM", `Shared sequence: ... -> ${lbl}`, true);
  }
  gossipTool(payload) {
    if (!this.hasActivePeers()) return;
    this._send({
      type: "TOOL_GOSSIP",
      payload: payload,
      gen: this.agent.generation,
    });
    UI.gossip(this.myId, "TOOL", `Gossiping highly effective tool...`, true);
  }
  broadcastGoal(desc, priority) {
    if (!this.hasActivePeers()) return;
    this._send({
      type: "GOAL_GOSSIP",
      payload: { desc, priority },
      gen: this.agent.generation,
    });
    UI.gossip(this.myId, "GOAL", `Broadcasting active goal: ${desc}`, true);
  }
  broadcastMemory(summary, type, contextSdr = null) {
    if (!this.hasActivePeers()) return;
    if (!this._canBroadcast("MEMORY_SYNC_" + type)) return; // rate limited
    this._send({
      type: "MEMORY_SYNC",
      payload: { 
        summary, 
        type, 
        sdrVector: contextSdr ? Array.from(contextSdr.b) : null 
      },
      gen: this.agent.generation,
    });
    UI.gossip(this.myId, "MEM", `Broadcasting condensed memory: ${type}`, true);
  }
  broadcast(msg) {
    if (!this.hasActivePeers()) return;
    // Circuit breaker for broadcasts
    // Circuit breaker for broadcasts
    this._broadcastHistory = this._broadcastHistory || [];
    this._broadcastHistory.push(msg);
    if (this._broadcastHistory.length > 20) this._broadcastHistory.shift();
    if (this._broadcastHistory.filter((x) => x === msg).length > 5) {
      UI.log(
        "SYS",
        `Swarm circuit breaker: Suppressing repetitive broadcast [${msg}]`,
      );
      return;
    }
    this._send({ type: "GOSSIP", payload: msg, gen: this.agent.generation });
    UI.gossip(this.myId, "GOSSIP", msg, true);
  }

  /**
   * Phase 410 CS Upgrade: Multi-Agent Public Announcement Logic (PAL) under S5 Kripke Semantics.
   * Delegated to TheoryOfMindEngine.
   */
  evaluateMultiAgentPublicAnnouncementLogic(kripkeModel = {}, epistemicFormulas = [], announcements = [], options = {}) {
    if (this.agent?.theoryOfMind?.evaluateMultiAgentPublicAnnouncementLogic) {
      return this.agent.theoryOfMind.evaluateMultiAgentPublicAnnouncementLogic(kripkeModel, epistemicFormulas, announcements, options);
    }
    const tom = new TheoryOfMindEngine(this.agent);
    return tom.evaluateMultiAgentPublicAnnouncementLogic(kripkeModel, epistemicFormulas, announcements, options);
  }

  /**
   * Phase 422 CS Upgrade: Two-Sided Stable Matching & Top Trading Cycles (TTC).
   * Delegated to CognitiveSwarmEngine.
   */
  solveGaleShapleyStableMatchingAndTopTradingCycles(proposers = {}, receivers = {}, endowments = {}, options = {}) {
    if (this.agent?.cognitiveSwarm?.solveGaleShapleyStableMatchingAndTopTradingCycles) {
      return this.agent.cognitiveSwarm.solveGaleShapleyStableMatchingAndTopTradingCycles(proposers, receivers, endowments, options);
    }
    if (this.agent?.cognitiveSwarmEngine?.solveGaleShapleyStableMatchingAndTopTradingCycles) {
      return this.agent.cognitiveSwarmEngine.solveGaleShapleyStableMatchingAndTopTradingCycles(proposers, receivers, endowments, options);
    }
    if (this.agent?.theoryOfMind?.solveGaleShapleyStableMatchingAndTopTradingCycles) {
      return this.agent.theoryOfMind.solveGaleShapleyStableMatchingAndTopTradingCycles(proposers, receivers, endowments, options);
    }
    const tom = new TheoryOfMindEngine(this.agent);
    return tom.solveGaleShapleyStableMatchingAndTopTradingCycles(proposers, receivers, endowments, options);
  }

  /**
   * Phase 423 CS Upgrade: Combinatorial Auctions with Vickrey-Clarke-Groves (VCG) Mechanism & Winner Determination Problem (WDP).
   * Delegated to CognitiveSwarmEngine / TheoryOfMindEngine.
   */
  solveCombinatorialAuctionVCG(bidders = [], items = [], bundleBids = [], options = {}) {
    if (this.agent?.cognitiveSwarm?.solveCombinatorialAuctionVCG) {
      return this.agent.cognitiveSwarm.solveCombinatorialAuctionVCG(bidders, items, bundleBids, options);
    }
    if (this.agent?.cognitiveSwarmEngine?.solveCombinatorialAuctionVCG) {
      return this.agent.cognitiveSwarmEngine.solveCombinatorialAuctionVCG(bidders, items, bundleBids, options);
    }
    if (this.agent?.theoryOfMind?.solveCombinatorialAuctionVCG) {
      return this.agent.theoryOfMind.solveCombinatorialAuctionVCG(bidders, items, bundleBids, options);
    }
    const cse = new CognitiveSwarmEngine(this.agent);
    return cse.solveCombinatorialAuctionVCG(bidders, items, bundleBids, options);
  }

  /**
   * Phase 430 CS Upgrade: Raft Epistemic Replicated State Machine Consensus.
   * Delegated to CognitiveSwarmEngine.
   */
  solveRaftEpistemicConsensus(peers = [], logEntries = [], currentTerm = 1, leaderId = null, options = {}) {
    if (this.agent?.cognitiveSwarmEngine?.solveRaftEpistemicConsensus) {
      return this.agent.cognitiveSwarmEngine.solveRaftEpistemicConsensus(peers, logEntries, currentTerm, leaderId, options);
    }
    if (this.agent?.theoryOfMind?.solveRaftEpistemicConsensus) {
      return this.agent.theoryOfMind.solveRaftEpistemicConsensus(peers, logEntries, currentTerm, leaderId, options);
    }
    const cse = new CognitiveSwarmEngine(this.agent);
    return cse.solveRaftEpistemicConsensus(peers, logEntries, currentTerm, leaderId, options);
  }

  /**
   * Phase 432 CS Upgrade: Common Knowledge Epistemic Fixed-Point Operator.
   * Delegated to CognitiveSwarmEngine.
   */
  solveCommonKnowledgeFixedPoint(kripkeModel = {}, groupAgents = [], propositionFormula = "p", options = {}) {
    if (this.agent?.cognitiveSwarmEngine?.solveCommonKnowledgeFixedPoint) {
      return this.agent.cognitiveSwarmEngine.solveCommonKnowledgeFixedPoint(kripkeModel, groupAgents, propositionFormula, options);
    }
    if (this.agent?.theoryOfMind?.solveCommonKnowledgeFixedPoint) {
      return this.agent.theoryOfMind.solveCommonKnowledgeFixedPoint(kripkeModel, groupAgents, propositionFormula, options);
    }
    const cse = new CognitiveSwarmEngine(this.agent);
    return cse.solveCommonKnowledgeFixedPoint(kripkeModel, groupAgents, propositionFormula, options);
  }

  /**
   * Phase 433 CS Upgrade: Communication Equilibrium & Bayesian Correlated Equilibrium (BCE).
   * Delegated to CognitiveSwarmEngine.
   */
  solveBayesianCorrelatedAndCommunicationEquilibrium(players = [], stateSpace = [], privateTypes = {}, actions = {}, priorDistribution = {}, utilityFunctions = {}, options = {}) {
    if (this.agent?.cognitiveSwarmEngine?.solveBayesianCorrelatedAndCommunicationEquilibrium) {
      return this.agent.cognitiveSwarmEngine.solveBayesianCorrelatedAndCommunicationEquilibrium(players, stateSpace, privateTypes, actions, priorDistribution, utilityFunctions, options);
    }
    if (this.agent?.theoryOfMind?.solveBayesianCorrelatedAndCommunicationEquilibrium) {
      return this.agent.theoryOfMind.solveBayesianCorrelatedAndCommunicationEquilibrium(players, stateSpace, privateTypes, actions, priorDistribution, utilityFunctions, options);
    }
    const cse = new CognitiveSwarmEngine(this.agent);
    return cse.solveBayesianCorrelatedAndCommunicationEquilibrium(players, stateSpace, privateTypes, actions, priorDistribution, utilityFunctions, options);
  }

  /**
   * Phase 434 CS Upgrade: Multi-Agent Epistemic Provenance Gossip Routing & Information Cascade Containment.
   * Delegated to CognitiveSwarmEngine.
   */
  solveEpistemicProvenanceGossipRouting(gossipMessages = [], peerNetwork = {}, options = {}) {
    if (this.agent?.cognitiveSwarmEngine?.solveEpistemicProvenanceGossipRouting) {
      return this.agent.cognitiveSwarmEngine.solveEpistemicProvenanceGossipRouting(gossipMessages, peerNetwork, options);
    }
    if (this.agent?.theoryOfMind?.solveEpistemicProvenanceGossipRouting) {
      return this.agent.theoryOfMind.solveEpistemicProvenanceGossipRouting(gossipMessages, peerNetwork, options);
    }
    const cse = new CognitiveSwarmEngine(this.agent);
    return cse.solveEpistemicProvenanceGossipRouting(gossipMessages, peerNetwork, options);
  }
}

export { PeerSwarm as Swarm };

