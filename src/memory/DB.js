import { SDR } from "../structs.js";

export class DB {
  static async init() {
    if (typeof indexedDB === "undefined") {
      return false;
    }
    return new Promise((res) => {
      let settled = false;
      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          console.warn("DB.init timed out");
          res(false);
        }
      }, 5000);

      try {
        const req = indexedDB.open("LogicOctopusV16_Hive", 4);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains("mem")) {
            db.createObjectStore("mem", { keyPath: "id" });
          }
        };
        req.onblocked = () => {
          console.warn("DB.init indexedDB open blocked");
          if (!settled) {
            settled = true;
            clearTimeout(timeout);
            res(false);
          }
        };
        req.onsuccess = (e) => {
          if (!settled) {
            settled = true;
            clearTimeout(timeout);
            DB.db = e.target.result;
            DB.db.onversionchange = () => {
              try {
                DB.db.close();
              } catch (_) {}
              DB.db = null;
            };
            res(true);
          }
        };
        req.onerror = () => {
          if (!settled) {
            settled = true;
            clearTimeout(timeout);
            res(false);
          }
        };
      } catch (e) {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          res(false);
        }
      }
    });
  }
  static async save(nodesArr) {
    if (!DB.db || !nodesArr || nodesArr.length === 0) return false;

    const CHUNK_SIZE = 150;
    try {
      for (let i = 0; i < nodesArr.length; i += CHUNK_SIZE) {
        const chunk = nodesArr.slice(i, i + CHUNK_SIZE);
        await new Promise((resolve, reject) => {
          let timer = null;
          try {
            const tx = DB.db.transaction("mem", "readwrite");
            const st = tx.objectStore("mem");
            
            timer = setTimeout(() => {
              try { tx.abort(); } catch (_) {}
              reject(new Error("DB.save transaction timed out"));
            }, 20000);

            for (let j = 0; j < chunk.length; j++) {
              const n = chunk[j];
              const c = {};
              for (let key in n) {
                if (key !== "sdr" && !key.startsWith("_")) c[key] = n[key];
              }
              if (n.sdr && n.sdr.b) c.sdrArr = Array.from(n.sdr.b);
              st.put(c);
            }
            tx.oncomplete = () => {
              if (timer) clearTimeout(timer);
              resolve();
            };
            tx.onerror = () => {
              if (timer) clearTimeout(timer);
              reject(tx.error || new Error("DB.save transaction error"));
            };
            tx.onabort = () => {
              if (timer) clearTimeout(timer);
              reject(tx.error || new Error("DB.save transaction aborted"));
            };
          } catch (e) {
            if (timer) clearTimeout(timer);
            reject(e);
          }
        });
        if (i + CHUNK_SIZE < nodesArr.length) {
          await new Promise((r) => setTimeout(r, 0));
        }
      }
      return true;
    } catch (e) {
      console.warn("DB.save warning:", e?.message || e);
      return false;
    }
  }
  static async load() {
    if (!DB.db) return [];
    return new Promise((res) => {
      let timer = null;
      try {
        const tx = DB.db.transaction("mem", "readonly");
        const req = tx.objectStore("mem").getAll();
        
        timer = setTimeout(() => {
          try { tx.abort(); } catch (_) {}
          res([]);
        }, 20000);

        req.onsuccess = () => {
          if (timer) clearTimeout(timer);
          const raw = req.result || [];
          raw.forEach((n) => {
            if (n.id === "__APP_META__") return;
            n.sdr = SDR.acquire();
            if (n.sdrArr) {
              const arr = n.sdrArr;
              const sb = n.sdr.b;
              sb[0] = arr[0];
              sb[1] = arr[1];
              sb[2] = arr[2];
              sb[3] = arr[3];
              sb[4] = arr[4];
              sb[5] = arr[5];
              sb[6] = arr[6];
              sb[7] = arr[7];
            }
            delete n.sdrArr;
          });
          res(raw);
        };
        req.onerror = () => {
          if (timer) clearTimeout(timer);
          res([]);
        };
        tx.onabort = () => {
          if (timer) clearTimeout(timer);
          res([]);
        };
      } catch {
        if (timer) clearTimeout(timer);
        res([]);
      }
    });
  }
  static async delete(ids) {
    if (!DB.db || !ids) return false;
    const list = Array.isArray(ids) ? ids : [ids];
    if (list.length === 0) return false;
    try {
      await new Promise((resolve, reject) => {
        let timer = null;
        try {
          const tx = DB.db.transaction("mem", "readwrite");
          const st = tx.objectStore("mem");
          timer = setTimeout(() => {
            try { tx.abort(); } catch (_) {}
            reject(new Error("DB.delete transaction timed out"));
          }, 20000);
          for (const id of list) {
            st.delete(id);
          }
          tx.oncomplete = () => {
            if (timer) clearTimeout(timer);
            resolve();
          };
          tx.onerror = () => {
            if (timer) clearTimeout(timer);
            reject(tx.error || new Error("DB.delete transaction error"));
          };
          tx.onabort = () => {
            if (timer) clearTimeout(timer);
            reject(tx.error || new Error("DB.delete transaction aborted"));
          };
        } catch (e) {
          if (timer) clearTimeout(timer);
          reject(e);
        }
      });
      return true;
    } catch (e) {
      console.warn("DB.delete warning:", e?.message || e);
      return false;
    }
  }
  static async clear() {
    if (!DB.db) return false;
    return new Promise((res) => {
      let timer = null;
      try {
        const tx = DB.db.transaction("mem", "readwrite");
        tx.objectStore("mem").clear();
        timer = setTimeout(() => {
          try { tx.abort(); } catch (_) {}
          res(false);
        }, 20000);
        tx.oncomplete = () => {
          if (timer) clearTimeout(timer);
          res(true);
        };
        tx.onerror = () => {
          if (timer) clearTimeout(timer);
          res(false);
        };
        tx.onabort = () => {
          if (timer) clearTimeout(timer);
          res(false);
        };
      } catch (e) {
        if (timer) clearTimeout(timer);
        res(false);
      }
    });
  }
  static async exportToFile(nodesArr) {
    const exportData = nodesArr.map((n) => {
      const c = { ...n, sdrArr: Array.from(n.sdr.b) };
      delete c.sdr;
      return c;
    });
    const jsonStr = JSON.stringify(exportData, null, 2);

    try {
      if (window.showSaveFilePicker) {
        const handle = await window.showSaveFilePicker({
          suggestedName: `logic_octopus_memory_${Date.now()}.json`,
          types: [
            {
              description: "JSON File",
              accept: { "application/json": [".json"] },
            },
          ],
        });
        const writable = await handle.createWritable();
        await writable.write(jsonStr);
        await writable.close();
        return true;
      }
    } catch (e) {
      console.warn("showSaveFilePicker failed or blocked, falling back to download anchor:", e);
    }

    // Dynamic download anchor fallback
    try {
      const blob = new Blob([jsonStr], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `logic_octopus_memory_${Date.now()}.json`;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }, 100);
      return true;
    } catch (err) {
      console.error("Export fallback failed:", err);
      return false;
    }
  }
  static async importFromFile() {
    try {
      if (window.showOpenFilePicker) {
        const [handle] = await window.showOpenFilePicker({
          types: [
            {
              description: "JSON File",
              accept: { "application/json": [".json"] },
            },
          ],
        });
        const file = await handle.getFile();
        const text = await file.text();
        return DB._parseImportText(text);
      }
    } catch (e) {
      console.warn("showOpenFilePicker failed or blocked, falling back to input element:", e);
    }

    // Dynamic file input element fallback
    return new Promise((resolve) => {
      try {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = ".json,application/json";
        input.style.display = "none";
        document.body.appendChild(input);

        input.onchange = async (e) => {
          try {
            const file = e.target.files[0];
            if (!file) {
              resolve(null);
              return;
            }
            const text = await file.text();
            const raw = DB._parseImportText(text);
            resolve(raw);
          } catch (err) {
            console.error("Import file reader failed:", err);
            resolve(null);
          } finally {
            document.body.removeChild(input);
          }
        };

        input.click();
      } catch (err) {
        console.error("Import fallback failed:", err);
        resolve(null);
      }
    });
  }
  static _parseImportText(text) {
    const raw = JSON.parse(text);
    raw.forEach((n) => {
      n.sdr = SDR.acquire();
      if (n.sdrArr) {
        const arr = n.sdrArr;
        const sb = n.sdr.b;
        sb[0] = arr[0];
        sb[1] = arr[1];
        sb[2] = arr[2];
        sb[3] = arr[3];
        sb[4] = arr[4];
        sb[5] = arr[5];
        sb[6] = arr[6];
        sb[7] = arr[7];
      }
      delete n.sdrArr;
    });
    return raw;
  }
}
