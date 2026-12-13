export const VFS_IDB = {
  dbName: "LogicOctopusVFS",
  storeName: "files",
  db: null,
  memStore: new Map(),

  async init() {
    if (this.db) return true;
    if (typeof indexedDB === "undefined") {
      this.db = null;
      return false;
    }

    return new Promise((resolve) => {
      let settled = false;
      const finish = (db = null) => {
        if (settled) {
          // A request can complete after onblocked or the timeout fallback.
          // Close the late connection instead of leaking a hidden DB handle.
          if (db) {
            try { db.close(); } catch (_) {}
          }
          return;
        }
        settled = true;
        clearTimeout(timeout);
        this.db = db;
        resolve(Boolean(db));
      };

      const timeout = setTimeout(() => {
        console.warn("VFS IndexedDB open timed out; using the in-memory fallback.");
        finish();
      }, 5000);

      try {
        const request = indexedDB.open(this.dbName, 1);
        request.onupgradeneeded = (event) => {
          const db = event.target.result;
          if (!db.objectStoreNames.contains(this.storeName)) {
            db.createObjectStore(this.storeName, { keyPath: "path" });
          }
        };
        request.onblocked = () => {
          console.warn("VFS IndexedDB open is blocked by another tab; using the in-memory fallback.");
          finish();
        };
        request.onsuccess = (event) => {
          const db = event.target.result;
          if (settled) {
            try { db.close(); } catch (_) {}
            return;
          }
          db.onversionchange = () => {
            try { db.close(); } catch (_) {}
            if (this.db === db) {
              this.db = null;
              console.warn("VFS IndexedDB connection closed for a version upgrade; using the in-memory fallback until reload.");
            }
          };
          finish(db);
        };
        request.onerror = () => {
          console.warn("VFS IndexedDB unavailable; using the in-memory fallback.", request.error);
          finish();
        };
      } catch (error) {
        console.warn("VFS IndexedDB initialization failed; using the in-memory fallback.", error);
        finish();
      }
    });
  },

  async write(path, fileData) {
    if (!this.db) {
      this.memStore.set(path, { path, ...fileData });
      return;
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      let transaction = null;
      let timeout = null;
      let transactionError = null;
      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        if (timeout) clearTimeout(timeout);
        callback(value);
      };

      const writeIdleTimeoutMs = 8000;
      const armWriteIdleTimeout = () => {
        if (settled) return;
        if (timeout) clearTimeout(timeout);
        timeout = setTimeout(() => {
          const error = new Error(`IndexedDB single-record write made no progress before timeout for ${path}`);
          error.code = "VFS_INDEXEDDB_SINGLE_WRITE_TIMEOUT";
          finish(reject, error);
          try { transaction?.abort(); } catch (_) {}
        }, writeIdleTimeoutMs);
      };
      armWriteIdleTimeout();

      try {
        transaction = this.db.transaction(this.storeName, "readwrite");
        const store = transaction.objectStore(this.storeName);
        const request = store.put({ path, ...fileData });
        request.onsuccess = armWriteIdleTimeout;
        transaction.oncomplete = () => finish(resolve);
        transaction.onerror = (event) => {
          transactionError = transaction.error || event?.target?.error ||
            new Error("IndexedDB single-record write transaction failed");
        };
        transaction.onabort = (event) => finish(
          reject,
          transaction.error || transactionError || event?.target?.error ||
            new Error("IndexedDB single-record write transaction aborted")
        );
      } catch (error) {
        try { transaction?.abort(); } catch (_) {}
        this.memStore.set(path, { path, ...fileData });
        finish(resolve);
      }
    });
  },

  async writeMany(entries) {
    if (!this.db) {
      for (const [path, fileData] of entries) {
        this.memStore.set(path, { path, ...fileData });
      }
      return;
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      let transaction = null;
      let timeout = null;
      let transactionError = null;
      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        if (timeout) clearTimeout(timeout);
        callback(value);
      };

      const writeIdleTimeoutMs = 8000;
      const armWriteIdleTimeout = () => {
        if (settled) return;
        if (timeout) clearTimeout(timeout);
        timeout = setTimeout(() => {
          const error = new Error("IndexedDB bulk write made no progress before timeout");
          error.code = "VFS_INDEXEDDB_WRITE_TIMEOUT";
          // Abort the atomic transaction before allowing the save queue to retry.
          finish(reject, error);
          try { transaction?.abort(); } catch (_) {}
        }, writeIdleTimeoutMs);
      };
      armWriteIdleTimeout();

      try {
        transaction = this.db.transaction(this.storeName, "readwrite");
        const store = transaction.objectStore(this.storeName);
        for (const [path, fileData] of entries) {
          const request = store.put({ path, ...fileData });
          request.onsuccess = armWriteIdleTimeout;
        }
        transaction.oncomplete = () => finish(resolve);
        transaction.onerror = (event) => {
          transactionError = transaction.error || event?.target?.error ||
            new Error("IndexedDB bulk write transaction failed");
        };
        transaction.onabort = (event) => finish(
          reject,
          transaction.error || transactionError || event?.target?.error ||
            new Error("IndexedDB bulk write transaction aborted")
        );
      } catch (error) {
        // Preserve the existing in-memory fallback, but abort any partially
        // constructed readwrite transaction so it cannot commit after fallback.
        try { transaction?.abort(); } catch (_) {}
        for (const [path, fileData] of entries) {
          this.memStore.set(path, { path, ...fileData });
        }
        finish(resolve);
      }
    });
  },

  /**
   * Strict IndexedDB-only batch commit. Unlike writeMany(), this method never
   * falls back to memStore when IndexedDB is unavailable or transaction setup
   * fails. Resolution occurs only after the readwrite transaction completes.
   *
   * @param {Array<[string, object]>} entries
   * @returns {Promise<{committed:true,storage:"INDEXEDDB",count:number}>}
   */
  async commitManyToIndexedDB(entries) {
    if (!this.db) {
      const error = new Error("IndexedDB is unavailable; durable commit was not performed");
      error.code = "VFS_INDEXEDDB_UNAVAILABLE";
      throw error;
    }
    if (!Array.isArray(entries) || entries.length === 0) {
      const error = new TypeError("At least one IndexedDB entry is required");
      error.code = "VFS_INVALID_COMMIT_ENTRIES";
      throw error;
    }
    const seen = new Set();
    for (const entry of entries) {
      if (!Array.isArray(entry) || entry.length !== 2 ||
          typeof entry[0] !== "string" || !entry[0] ||
          !entry[1] || typeof entry[1] !== "object" ||
          seen.has(entry[0])) {
        const error = new TypeError("IndexedDB commit entries must contain unique path/data pairs");
        error.code = "VFS_INVALID_COMMIT_ENTRIES";
        throw error;
      }
      seen.add(entry[0]);
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      let transaction = null;
      let timeout = null;
      let transactionError = null;
      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        if (timeout) clearTimeout(timeout);
        callback(value);
      };

      const commitIdleTimeoutMs = 8000;
      const armCommitIdleTimeout = () => {
        if (settled) return;
        if (timeout) clearTimeout(timeout);
        timeout = setTimeout(() => {
          const error = new Error("IndexedDB strict commit made no progress before timeout");
          error.code = "VFS_INDEXEDDB_COMMIT_TIMEOUT";
          finish(reject, error);
          try { transaction?.abort(); } catch (_) {}
        }, commitIdleTimeoutMs);
      };
      armCommitIdleTimeout();

      try {
        transaction = this.db.transaction(this.storeName, "readwrite");
        const store = transaction.objectStore(this.storeName);
        for (const [path, fileData] of entries) {
          const request = store.put({ path, ...fileData });
          request.onsuccess = armCommitIdleTimeout;
        }
        transaction.oncomplete = () => finish(resolve, {
          committed: true,
          storage: "INDEXEDDB",
          count: entries.length
        });
        transaction.onerror = (event) => {
          transactionError = transaction.error || event?.target?.error ||
            new Error("IndexedDB strict commit transaction failed");
        };
        transaction.onabort = (event) => {
          const reason = transaction.error || transactionError || event?.target?.error ||
            new Error("IndexedDB strict commit transaction aborted");
          try { reason.code = reason.code || "VFS_INDEXEDDB_COMMIT_FAILED"; } catch (_) {}
          finish(reject, reason);
        };
      } catch (error) {
        try { transaction?.abort(); } catch (_) {}
        try { error.code = error.code || "VFS_INDEXEDDB_COMMIT_FAILED"; } catch (_) {}
        finish(reject, error);
      }
    });
  },

  /**
   * Read a record strictly from IndexedDB. This deliberately does not consult
   * memStore, so it can be used to verify a committed transaction.
   */
  async readCommittedFromIndexedDB(path) {
    if (!this.db) {
      const error = new Error("IndexedDB is unavailable; committed read cannot be verified");
      error.code = "VFS_INDEXEDDB_UNAVAILABLE";
      throw error;
    }
    return new Promise((resolve, reject) => {
      let transaction = null;
      let value = null;
      let requestSucceeded = false;
      let settled = false;
      let timeout = null;
      let transactionError = null;
      const finish = (callback, result) => {
        if (settled) return;
        settled = true;
        if (timeout) clearTimeout(timeout);
        callback(result);
      };
      const armReadBackTimeout = () => {
        if (settled) return;
        if (timeout) clearTimeout(timeout);
        timeout = setTimeout(() => {
          const error = new Error(`IndexedDB committed read-back made no progress before timeout for ${path}`);
          error.code = "VFS_INDEXEDDB_VERIFY_READ_TIMEOUT";
          try { transaction?.abort(); } catch (_) {}
          finish(reject, error);
        }, 8000);
      };
      armReadBackTimeout();

      try {
        transaction = this.db.transaction(this.storeName, "readonly");
        const request = transaction.objectStore(this.storeName).get(path);
        request.onsuccess = () => {
          requestSucceeded = true;
          value = request.result ?? null;
          // Request completion does not complete the read transaction; keep a
          // bounded window for transaction completion as a separate boundary.
          armReadBackTimeout();
        };
        request.onerror = (event) => finish(
          reject,
          request.error || event?.target?.error || new Error("IndexedDB verification read request failed")
        );
        transaction.onerror = (event) => {
          transactionError = transaction.error || event?.target?.error ||
            new Error("IndexedDB verification read transaction failed");
        };
        transaction.onabort = (event) => finish(
          reject,
          transaction.error || transactionError || event?.target?.error ||
            new Error("IndexedDB verification read transaction aborted")
        );
        transaction.oncomplete = () => {
          if (!requestSucceeded) {
            const error = new Error("IndexedDB verification transaction completed without a read result");
            error.code = "VFS_INDEXEDDB_VERIFY_READ_INCOMPLETE";
            finish(reject, error);
            return;
          }
          finish(resolve, value);
        };
      } catch (error) {
        finish(reject, error);
      }
    });
  },

  async read(path) {
    if (!this.db) {
      return this.memStore.get(path);
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      let transaction = null;
      let timeout = null;
      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        if (timeout) clearTimeout(timeout);
        callback(value);
      };

      timeout = setTimeout(() => {
        const error = new Error(`IndexedDB read timed out for ${path}`);
        error.code = "VFS_INDEXEDDB_READ_TIMEOUT";
        // A read-only transaction has no external side effect to preserve. Abort
        // it before releasing any VFS path lock held by the caller.
        try { transaction?.abort(); } catch (_) {}
        finish(reject, error);
      }, 8000);

      try {
        transaction = this.db.transaction(this.storeName, "readonly");
        const store = transaction.objectStore(this.storeName);
        const request = store.get(path);
        request.onsuccess = () => finish(resolve, request.result);
        request.onerror = (event) => finish(
          reject,
          request.error || event?.target?.error || new Error("IndexedDB read request failed")
        );
        transaction.onerror = (event) => finish(
          reject,
          transaction.error || event?.target?.error || new Error("IndexedDB read transaction failed")
        );
        transaction.onabort = (event) => finish(
          reject,
          transaction.error || event?.target?.error || new Error("IndexedDB read transaction aborted")
        );
      } catch (e) {
        finish(resolve, this.memStore.get(path));
      }
    });
  },

  async delete(path) {
    if (!this.db) {
      this.memStore.delete(path);
      return;
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      let transaction = null;
      let timeout = null;
      let transactionError = null;
      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        if (timeout) clearTimeout(timeout);
        callback(value);
      };

      const deleteIdleTimeoutMs = 8000;
      const armDeleteIdleTimeout = () => {
        if (settled) return;
        if (timeout) clearTimeout(timeout);
        timeout = setTimeout(() => {
          const error = new Error(`IndexedDB delete made no progress before timeout for ${path}`);
          error.code = "VFS_INDEXEDDB_DELETE_TIMEOUT";
          finish(reject, error);
          try { transaction?.abort(); } catch (_) {}
        }, deleteIdleTimeoutMs);
      };
      armDeleteIdleTimeout();

      try {
        transaction = this.db.transaction(this.storeName, "readwrite");
        const store = transaction.objectStore(this.storeName);
        const request = store.delete(path);
        request.onsuccess = armDeleteIdleTimeout;
        transaction.oncomplete = () => finish(resolve);
        transaction.onerror = (event) => {
          transactionError = transaction.error || event?.target?.error ||
            new Error("IndexedDB delete transaction failed");
        };
        transaction.onabort = (event) => finish(
          reject,
          transaction.error || transactionError || event?.target?.error ||
            new Error("IndexedDB delete transaction aborted")
        );
      } catch (error) {
        try { transaction?.abort(); } catch (_) {}
        this.memStore.delete(path);
        finish(resolve);
      }
    });
  },

  async getAllMetadata() {
    if (!this.db) {
      const results = [];
      for (const val of this.memStore.values()) {
        results.push({
          path: val.path,
          type: val.type,
          created: val.created,
          modified: val.modified,
          origin: val.origin,
          isScratchpad: val.isScratchpad,
          generatedBySelf: val.generatedBySelf,
          digested: val.digested || false,
          digestedAt: val.digestedAt || null,
          size: val.size !== undefined ? val.size : (val.content?.byteLength ?? val.content?.length ?? 0),
        });
      }
      return results;
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      let transaction = null;
      let timeout = null;
      let cursorExhausted = false;
      const results = [];
      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        if (timeout) clearTimeout(timeout);
        callback(value);
      };

      const metadataIdleTimeoutMs = 8000;
      const armMetadataIdleTimeout = () => {
        if (timeout) clearTimeout(timeout);
        timeout = setTimeout(() => {
          const error = new Error("IndexedDB metadata cursor made no progress before timeout");
          error.code = "VFS_INDEXEDDB_METADATA_TIMEOUT";
          // This is a read-only scan; abort it before the boot loader falls back.
          try { transaction?.abort(); } catch (_) {}
          finish(reject, error);
        }, metadataIdleTimeoutMs);
      };
      armMetadataIdleTimeout();

      try {
        transaction = this.db.transaction(this.storeName, "readonly");
        const store = transaction.objectStore(this.storeName);
        const request = store.openCursor();
        request.onsuccess = (event) => {
          if (settled) return;
          // Reset the watchdog whenever the cursor advances. A large healthy VFS
          // can take longer than 8 seconds overall without being stalled.
          armMetadataIdleTimeout();
          try {
            const cursor = event.target.result;
            if (cursor) {
              const val = cursor.value;
              results.push({
                path: val.path,
                type: val.type,
                created: val.created,
                modified: val.modified,
                origin: val.origin,
                isScratchpad: val.isScratchpad,
                generatedBySelf: val.generatedBySelf,
                digested: val.digested || false,
                digestedAt: val.digestedAt || null,
                size: val.size !== undefined ? val.size : (val.content?.byteLength ?? val.content?.length ?? 0),
              });
              cursor.continue();
            } else {
              cursorExhausted = true;
            }
          } catch (error) {
            try { transaction?.abort(); } catch (_) {}
            finish(reject, error);
          }
        };
        request.onerror = (event) => finish(
          reject,
          request.error || event?.target?.error || new Error("IndexedDB metadata cursor request failed")
        );
        transaction.onerror = (event) => finish(
          reject,
          transaction.error || event?.target?.error || new Error("IndexedDB metadata cursor transaction failed")
        );
        transaction.onabort = (event) => finish(
          reject,
          transaction.error || event?.target?.error || new Error("IndexedDB metadata cursor transaction aborted")
        );
        transaction.oncomplete = () => {
          if (cursorExhausted) {
            finish(resolve, results);
          } else {
            const error = new Error("IndexedDB metadata scan completed before the cursor was exhausted");
            error.code = "VFS_INDEXEDDB_METADATA_INCOMPLETE";
            finish(reject, error);
          }
        };
      } catch (error) {
        finish(reject, error);
      }
    });
  },

  async getAll() {
    if (!this.db) {
      return Array.from(this.memStore.values());
    }
    return new Promise((resolve, reject) => {
      try {
        const transaction = this.db.transaction(this.storeName, "readonly");
        const store = transaction.objectStore(this.storeName);
        const request = store.getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = reject;
      } catch (e) {
        resolve(Array.from(this.memStore.values()));
      }
    });
  },
};
