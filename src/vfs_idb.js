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
      try {
        const transaction = this.db.transaction(this.storeName, "readwrite");
        const store = transaction.objectStore(this.storeName);
        store.put({ path, ...fileData });
        transaction.oncomplete = resolve;
        transaction.onerror = reject;
      } catch (e) {
        this.memStore.set(path, { path, ...fileData });
        resolve();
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
      try {
        const transaction = this.db.transaction(this.storeName, "readwrite");
        const store = transaction.objectStore(this.storeName);
        for (const [path, fileData] of entries) {
          store.put({ path, ...fileData });
        }
        transaction.oncomplete = resolve;
        transaction.onerror = reject;
      } catch (e) {
        for (const [path, fileData] of entries) {
          this.memStore.set(path, { path, ...fileData });
        }
        resolve();
      }
    });
  },

  async read(path) {
    if (!this.db) {
      return this.memStore.get(path);
    }
    return new Promise((resolve, reject) => {
      try {
        const transaction = this.db.transaction(this.storeName, "readonly");
        const store = transaction.objectStore(this.storeName);
        const request = store.get(path);
        request.onsuccess = () => resolve(request.result);
        request.onerror = reject;
      } catch (e) {
        resolve(this.memStore.get(path));
      }
    });
  },

  async delete(path) {
    if (!this.db) {
      this.memStore.delete(path);
      return;
    }
    return new Promise((resolve, reject) => {
      try {
        const transaction = this.db.transaction(this.storeName, "readwrite");
        const store = transaction.objectStore(this.storeName);
        store.delete(path);
        transaction.oncomplete = resolve;
        transaction.onerror = reject;
      } catch (e) {
        this.memStore.delete(path);
        resolve();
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
      try {
        const transaction = this.db.transaction(this.storeName, "readonly");
        const store = transaction.objectStore(this.storeName);
        const request = store.openCursor();
        const results = [];
        request.onsuccess = (e) => {
          const cursor = e.target.result;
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
            resolve(results);
          }
        };
        request.onerror = reject;
      } catch (e) {
        resolve([]);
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
