export const VFS_IDB = {
  dbName: "LogicOctopusVFS",
  storeName: "files",
  db: null,
  memStore: new Map(),

  async init() {
    if (typeof indexedDB === "undefined") {
      return;
    }
    return new Promise((resolve) => {
      try {
        const request = indexedDB.open(this.dbName, 1);
        request.onupgradeneeded = (e) => {
          const db = e.target.result;
          db.createObjectStore(this.storeName, { keyPath: "path" });
        };
        request.onsuccess = (e) => {
          this.db = e.target.result;
          resolve();
        };
        request.onerror = () => {
          this.db = null;
          resolve();
        };
      } catch (e) {
        this.db = null;
        resolve();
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
