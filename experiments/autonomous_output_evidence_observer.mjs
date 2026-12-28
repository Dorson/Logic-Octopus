/**
 * Passive evidence observer for the entity's autonomous outputs.
 *
 * Installs wrappers only in the isolated Chromium test page. It does not
 * fabricate input, mutate cognition, execute tools, or alter stored VFS data.
 */

export function installAutonomousOutputEvidenceObserver(config = {}) {
  const root = typeof window !== "undefined" ? window : null;
  const agent = root?.Octopus;
  const capture = root?.__liveCognitiveOutputTest;
  if (!root || !agent || !capture) {
    return { installed: false, reason: "APP_OR_CAPTURE_UNAVAILABLE" };
  }

  const maxEvents = Math.max(100, Math.min(5_000, Number(config.maxEvents) || 1_500));
  const swarmTrace = capture.swarm = {
    installed: false,
    events: [],
    droppedEvents: 0,
    instrumentationErrors: [],
    hookAvailability: {},
    initialState: null,
    finalState: null,
  };
  const vfsTrace = capture.vfs = {
    installed: false,
    mutationEvents: [],
    droppedEvents: 0,
    instrumentationErrors: [],
    hookAvailability: {},
  };
  const safe = (value, limit = 300) =>
    String(value ?? "").replace(/\u0000/g, "").slice(0, limit);
  const relativeTime = () => {
    try { return Math.max(0, Math.round(performance.now() - capture.startedAt)); }
    catch { return 0; }
  };

  const snapshotSwarm = () => {
    const swarm = agent.swarm;
    const peerEntries = swarm?.peers instanceof Map ? [...swarm.peers.entries()] : [];
    const connectionEntries = swarm?.conns instanceof Map ? [...swarm.conns.entries()] : [];
    const openConnections = connectionEntries.filter(([, connection]) => connection?.open === true);
    let hasActivePeers = null;
    try {
      hasActivePeers = typeof swarm?.hasActivePeers === "function"
        ? swarm.hasActivePeers()
        : null;
    } catch {}
    return {
      available: Boolean(swarm),
      peerMapSize: peerEntries.length,
      peerIds: peerEntries.slice(0, 12).map(([id]) => safe(id, 48)),
      connectionCount: connectionEntries.length,
      openConnectionCount: openConnections.length,
      openPeerIds: openConnections.slice(0, 12).map(([id]) => safe(id, 48)),
      hasActivePeers,
      transport: safe(swarm?.transport, 32),
      broadcastChannelPresent: Boolean(swarm?.bc),
    };
  };

  const recordSwarm = (kind, fields = {}) => {
    if (swarmTrace.events.length >= maxEvents) {
      swarmTrace.droppedEvents++;
      capture.overflow.swarm = (capture.overflow.swarm || 0) + 1;
      return false;
    }
    swarmTrace.events.push({
      t: relativeTime(),
      kind,
      ...fields,
      swarmState: snapshotSwarm(),
    });
    return true;
  };

  const summarizeMessage = message => {
    const payload = message?.payload;
    let payloadSummary = "";
    if (typeof payload === "string") {
      payloadSummary = payload;
    } else if (payload && typeof payload === "object") {
      const preferred = payload.desc || payload.concept || payload.summary ||
        payload.name || payload.task?.desc || payload.type || null;
      try {
        payloadSummary = preferred == null ? JSON.stringify(payload) : String(preferred);
      } catch {
        payloadSummary = "[unserializable payload]";
      }
    }
    return {
      messageType: safe(message?.type, 64),
      messageId: safe(message?.msgId, 80),
      sourceId: safe(message?.id, 64),
      targetId: safe(message?.targetId, 64),
      ttl: Number.isFinite(message?.ttl) ? message.ttl : null,
      payloadSummary: safe(payloadSummary, 700),
    };
  };

  const swarm = agent.swarm;
  swarmTrace.hookAvailability = {
    swarm: Boolean(swarm),
    uiGossip: typeof root.UI?.gossip === "function",
    swarmSend: typeof swarm?._send === "function",
    swarmSendTo: typeof swarm?._sendTo === "function",
    swarmHandle: typeof swarm?._handle === "function",
    peerMap: swarm?.peers instanceof Map,
    connectionMap: swarm?.conns instanceof Map,
    broadcastChannelState: Boolean(swarm && "bc" in swarm),
  };
  swarmTrace.initialState = snapshotSwarm();

  if (swarmTrace.hookAvailability.uiGossip) {
    const original = root.UI.gossip;
    try {
      root.UI.gossip = function(src, type, body, mine = false, ...args) {
        recordSwarm("ui_gossip", {
          src: safe(src, 64),
          messageType: safe(type, 64),
          body: safe(body, 900),
          mine: mine === true,
        });
        return original.call(this, src, type, body, mine, ...args);
      };
    } catch (error) {
      swarmTrace.instrumentationErrors.push("UI.gossip: " + safe(error?.message || error, 250));
    }
  }

  if (swarmTrace.hookAvailability.swarmSend) {
    const original = swarm._send;
    try {
      swarm._send = async function(message, ...args) {
        recordSwarm("send_attempt", summarizeMessage(message));
        try {
          const result = await original.call(this, message, ...args);
          recordSwarm("send_resolved", {
            messageType: safe(message?.type, 64),
            sourceId: safe(message?.id || this.myId, 64),
          });
          return result;
        } catch (error) {
          recordSwarm("send_error", {
            messageType: safe(message?.type, 64),
            error: safe(error?.message || error, 300),
          });
          throw error;
        }
      };
    } catch (error) {
      swarmTrace.instrumentationErrors.push("_send: " + safe(error?.message || error, 250));
    }
  }

  if (swarmTrace.hookAvailability.swarmSendTo) {
    const original = swarm._sendTo;
    try {
      swarm._sendTo = async function(peerId, message, ...args) {
        recordSwarm("send_to_attempt", {
          targetPeerId: safe(peerId, 64),
          ...summarizeMessage(message),
        });
        try {
          const result = await original.call(this, peerId, message, ...args);
          recordSwarm("send_to_resolved", {
            targetPeerId: safe(peerId, 64),
            messageType: safe(message?.type, 64),
          });
          return result;
        } catch (error) {
          recordSwarm("send_to_error", {
            targetPeerId: safe(peerId, 64),
            messageType: safe(message?.type, 64),
            error: safe(error?.message || error, 300),
          });
          throw error;
        }
      };
    } catch (error) {
      swarmTrace.instrumentationErrors.push("_sendTo: " + safe(error?.message || error, 250));
    }
  }

  if (swarmTrace.hookAvailability.swarmHandle) {
    const original = swarm._handle;
    try {
      swarm._handle = async function(message, slotId, ...args) {
        recordSwarm("receive_attempt", {
          transportSlot: safe(slotId, 64),
          ...summarizeMessage(message),
        });
        try {
          const result = await original.call(this, message, slotId, ...args);
          recordSwarm("receive_resolved", {
            transportSlot: safe(slotId, 64),
            messageType: safe(message?.type, 64),
            sourceId: safe(message?.id, 64),
          });
          return result;
        } catch (error) {
          recordSwarm("receive_error", {
            transportSlot: safe(slotId, 64),
            messageType: safe(message?.type, 64),
            error: safe(error?.message || error, 300),
          });
          throw error;
        }
      };
    } catch (error) {
      swarmTrace.instrumentationErrors.push("_handle: " + safe(error?.message || error, 250));
    }
  }

  const recordVfsMutation = (operation, recordOrPath) => {
    const record = recordOrPath && typeof recordOrPath === "object"
      ? recordOrPath
      : { path: recordOrPath };
    if (vfsTrace.mutationEvents.length >= maxEvents) {
      vfsTrace.droppedEvents++;
      capture.overflow.vfs = (capture.overflow.vfs || 0) + 1;
      return false;
    }
    vfsTrace.mutationEvents.push({
      t: relativeTime(),
      operation,
      path: safe(record.path, 300),
      size: Number.isFinite(record.size) ? record.size : null,
      type: safe(record.type, 80),
      origin: safe(record.origin, 60),
      generatedBySelf: record.generatedBySelf === true,
      isScratchpad: record.isScratchpad === true,
      swarmState: snapshotSwarm(),
    });
    return true;
  };

  const storePrototype = root.IDBObjectStore?.prototype;
  const wrapStoreMethod = (methodName, wrapperFactory) => {
    if (!storePrototype) return false;
    const descriptor = Object.getOwnPropertyDescriptor(storePrototype, methodName);
    if (!descriptor || typeof descriptor.value !== "function" || descriptor.writable !== true) return false;
    try {
      Object.defineProperty(storePrototype, methodName, {
        ...descriptor,
        value: wrapperFactory(descriptor.value),
      });
      return true;
    } catch (error) {
      vfsTrace.instrumentationErrors.push(
        methodName + ": " + safe(error?.message || error, 250),
      );
      return false;
    }
  };

  vfsTrace.hookAvailability = {
    indexedDbObjectStore: Boolean(storePrototype),
    put: wrapStoreMethod("put", original => function(value, ...args) {
      if (this.name === "files") recordVfsMutation("put", value);
      return original.call(this, value, ...args);
    }),
    delete: wrapStoreMethod("delete", original => function(key, ...args) {
      if (this.name === "files") recordVfsMutation("delete", key);
      return original.call(this, key, ...args);
    }),
    clear: wrapStoreMethod("clear", original => function(...args) {
      if (this.name === "files") recordVfsMutation("clear", "(all VFS paths)");
      return original.apply(this, args);
    }),
  };

  swarmTrace.installed =
    swarmTrace.hookAvailability.uiGossip &&
    swarmTrace.hookAvailability.swarmSend &&
    swarmTrace.hookAvailability.swarmSendTo &&
    swarmTrace.hookAvailability.swarmHandle &&
    swarmTrace.instrumentationErrors.length === 0;
  vfsTrace.installed =
    vfsTrace.hookAvailability.indexedDbObjectStore &&
    vfsTrace.hookAvailability.put &&
    vfsTrace.hookAvailability.delete &&
    vfsTrace.hookAvailability.clear &&
    vfsTrace.instrumentationErrors.length === 0;

  return {
    installed: swarmTrace.installed && vfsTrace.installed,
    swarm: {
      installed: swarmTrace.installed,
      hookAvailability: swarmTrace.hookAvailability,
    },
    vfs: {
      installed: vfsTrace.installed,
      hookAvailability: vfsTrace.hookAvailability,
    },
  };
}

export async function readVfsMetadataSnapshot(page) {
  return page.evaluate(async () => {
    const databaseName = "LogicOctopusVFS";
    const storeName = "files";
    if (typeof indexedDB === "undefined" || typeof indexedDB.databases !== "function") {
      return {
        status: "UNAVAILABLE",
        reason: "INDEXEDDB_ENUMERATION_API_UNAVAILABLE",
        databaseName,
        storeName,
        observedAt: Date.now(),
        recordsSeen: 0,
        paths: [],
      };
    }

    let databases = [];
    try {
      databases = await indexedDB.databases();
    } catch (error) {
      return {
        status: "UNAVAILABLE",
        reason: "INDEXEDDB_DATABASE_ENUMERATION_FAILED",
        error: String(error?.message || error).slice(0, 300),
        databaseName,
        storeName,
        observedAt: Date.now(),
        recordsSeen: 0,
        paths: [],
      };
    }

    if (!databases.some(item => item?.name === databaseName)) {
      return {
        status: "UNAVAILABLE",
        reason: "VFS_DATABASE_NOT_PRESENT",
        databaseName,
        storeName,
        observedAt: Date.now(),
        recordsSeen: 0,
        paths: [],
      };
    }

    let db;
    try {
      db = await new Promise((resolve, reject) => {
        const request = indexedDB.open(databaseName);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error("IndexedDB open failed"));
        request.onblocked = () => reject(new Error("IndexedDB open was blocked"));
      });
      if (!db.objectStoreNames.contains(storeName)) {
        db.close();
        return {
          status: "UNAVAILABLE",
          reason: "VFS_OBJECT_STORE_NOT_PRESENT",
          databaseName,
          storeName,
          observedAt: Date.now(),
          recordsSeen: 0,
          paths: [],
        };
      }

      const tx = db.transaction(storeName, "readonly");
      const store = tx.objectStore(storeName);
      const paths = [];
      const maxMetadataRows = 20_000;
      let recordsSeen = 0;
      let truncated = false;
      const cursorDone = new Promise((resolve, reject) => {
        const request = store.openCursor();
        request.onerror = () => reject(request.error || new Error("VFS metadata cursor failed"));
        request.onsuccess = event => {
          const cursor = event.target.result;
          if (!cursor) {
            resolve();
            return;
          }
          recordsSeen++;
          const record = cursor.value || {};
          const path = typeof record.path === "string" ? record.path : "";
          if (path.startsWith("/memory/") || path.startsWith("/artifacts/") ||
              path.startsWith("/logs/") || path.startsWith("/audits/") ||
              path.startsWith("/goals/") || path.startsWith("/scratch/")) {
            if (paths.length < maxMetadataRows) {
              paths.push({
                path: path.slice(0, 300),
                type: typeof record.type === "string" ? record.type.slice(0, 80) : null,
                size: Number.isFinite(record.size) ? record.size : null,
                created: Number.isFinite(record.created) ? record.created : null,
                modified: Number.isFinite(record.modified) ? record.modified : null,
                origin: typeof record.origin === "string" ? record.origin.slice(0, 60) : null,
                isScratchpad: record.isScratchpad === true,
                generatedBySelf: record.generatedBySelf === true,
                digested: record.digested === true,
                digestedAt: Number.isFinite(record.digestedAt) ? record.digestedAt : null,
              });
            } else {
              truncated = true;
            }
          }
          cursor.continue();
        };
      });
      const transactionDone = new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error || new Error("VFS metadata transaction failed"));
        tx.onabort = () => reject(tx.error || new Error("VFS metadata transaction aborted"));
      });
      await cursorDone;
      await transactionDone;
      db.close();
      paths.sort((left, right) => left.path.localeCompare(right.path));
      return {
        status: "AVAILABLE",
        backend: "INDEXEDDB",
        databaseName,
        storeName,
        observedAt: Date.now(),
        recordsSeen,
        internalPathCount: paths.length,
        truncated,
        paths,
      };
    } catch (error) {
      try { db?.close(); } catch {}
      return {
        status: "ERROR",
        reason: "VFS_METADATA_SNAPSHOT_FAILED",
        error: String(error?.message || error).slice(0, 500),
        databaseName,
        storeName,
        observedAt: Date.now(),
        recordsSeen: 0,
        paths: [],
      };
    }
  });
}

export async function readVfsContentPreviews(page, requestedPaths) {
  const paths = [...new Set((requestedPaths || []).filter(path =>
    typeof path === "string" &&
    (path.startsWith("/memory/") || path.startsWith("/artifacts/") ||
     path.startsWith("/logs/") || path.startsWith("/audits/") ||
     path.startsWith("/goals/") || path.startsWith("/scratch/"))
  ))].slice(0, 12);
  if (paths.length === 0) return [];

  return page.evaluate(async selectedPaths => {
    const databaseName = "LogicOctopusVFS";
    const storeName = "files";
    if (typeof indexedDB?.databases !== "function") return [];
    const databases = await indexedDB.databases();
    if (!databases.some(item => item?.name === databaseName)) return [];

    let db;
    try {
      db = await new Promise((resolve, reject) => {
        const request = indexedDB.open(databaseName);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error("IndexedDB open failed"));
      });
      if (!db.objectStoreNames.contains(storeName)) {
        db.close();
        return [];
      }
      const tx = db.transaction(storeName, "readonly");
      const store = tx.objectStore(storeName);
      const requests = selectedPaths.map(path => new Promise((resolve, reject) => {
        const request = store.get(path);
        request.onsuccess = () => resolve(request.result ?? null);
        request.onerror = () => reject(request.error || new Error("VFS content read failed"));
      }));
      const txDone = new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error || new Error("VFS content transaction failed"));
        tx.onabort = () => reject(tx.error || new Error("VFS content transaction aborted"));
      });
      const records = await Promise.all(requests);
      await txDone;
      db.close();
      return records.filter(Boolean).map(record => {
        const path = String(record.path || "").slice(0, 300);
        const content = record.content;
        if (typeof content !== "string") {
          return {
            path,
            size: Number.isFinite(record.size) ? record.size : null,
            contentType: content == null ? "missing" : typeof content,
            preview: null,
            previewMode: "not_text",
          };
        }
        const tailMode = /(?:logs_|thought_log|long_term|scratchpad|completed\.txt)/i.test(path);
        const preview = content.length > 2_000
          ? (tailMode ? content.slice(-2_000) : content.slice(0, 2_000))
          : content;
        return {
          path,
          size: Number.isFinite(record.size) ? record.size : content.length,
          contentType: "text",
          contentLength: content.length,
          preview,
          previewMode: content.length <= 2_000 ? "complete" : (tailMode ? "tail" : "head"),
          truncated: content.length > 2_000,
        };
      });
    } catch (error) {
      try { db?.close(); } catch {}
      return [{
        path: "(snapshot-error)",
        contentType: "error",
        preview: String(error?.message || error).slice(0, 400),
      }];
    }
  }, paths);
}

export function compareVfsMetadataSnapshots(before, after) {
  if (before?.status !== "AVAILABLE" || after?.status !== "AVAILABLE") {
    return {
      status: "UNAVAILABLE",
      beforeStatus: before?.status || "MISSING",
      afterStatus: after?.status || "MISSING",
      reason: "Both snapshots must read the existing VFS IndexedDB store.",
      added: [],
      changed: [],
      removed: [],
    };
  }
  const beforeByPath = new Map((before.paths || []).map(item => [item.path, item]));
  const afterByPath = new Map((after.paths || []).map(item => [item.path, item]));
  const added = [];
  const changed = [];
  const removed = [];
  for (const [path, current] of afterByPath) {
    const previous = beforeByPath.get(path);
    if (!previous) {
      added.push(current);
    } else if (previous.modified !== current.modified ||
               previous.size !== current.size ||
               previous.type !== current.type ||
               previous.digested !== current.digested ||
               previous.digestedAt !== current.digestedAt) {
      changed.push({ before: previous, after: current });
    }
  }
  for (const [path, previous] of beforeByPath) {
    if (!afterByPath.has(path)) removed.push(previous);
  }
  return {
    status: "AVAILABLE",
    beforeInternalPathCount: before.paths.length,
    afterInternalPathCount: after.paths.length,
    added,
    changed,
    removed,
    addedCount: added.length,
    changedCount: changed.length,
    removedCount: removed.length,
  };
}
