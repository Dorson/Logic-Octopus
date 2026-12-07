import { bus } from "../bus.js";

export const SettingsView = {
  init() {
    if (typeof localStorage === "undefined") return;
    const savedLimit = localStorage.getItem("memoryLimit");
    if (savedLimit) {
      const limit = parseInt(savedLimit, 10);
      bus.emit("SYS_CONFIG_UPDATE", { memoryLimit: limit });
      const limitInput = document.getElementById("setting-memory-limit");
      if (limitInput) limitInput.value = limit;
    }

    const savedVfsLimit = localStorage.getItem("vfsLimit");
    if (savedVfsLimit) {
      const vfsLimit = parseInt(savedVfsLimit, 10);
      bus.emit("SYS_CONFIG_UPDATE", { vfsLimit: vfsLimit });
      const vfsLimitInput = document.getElementById("setting-vfs-limit");
      if (vfsLimitInput) vfsLimitInput.value = vfsLimit;
    }

    const savedGossip = localStorage.getItem("acceptToolGossip");
    const gossipInput = document.getElementById("setting-accept-tool-gossip");
    if (gossipInput) {
      gossipInput.checked = savedGossip === "true";
    }

    const savedSwarm = localStorage.getItem("enableSwarm");
    const swarmInput = document.getElementById("setting-enable-swarm");
    if (swarmInput) {
      swarmInput.checked = savedSwarm !== "false"; // default true
      bus.emit("SYS_CONFIG_UPDATE", { enableSwarm: swarmInput.checked });
    }

    const btnSaveSettings = document.getElementById("btn-save-settings");
    if (btnSaveSettings) {
      btnSaveSettings.onclick = () => {
        const limitInput = document.getElementById("setting-memory-limit");
        if (limitInput) {
          const newLimit = parseInt(limitInput.value, 10);
          if (!isNaN(newLimit) && newLimit > 0) {
            bus.emit("SYS_CONFIG_UPDATE", { memoryLimit: newLimit });
            localStorage.setItem("memoryLimit", newLimit);
            bus.emit("SYS_LOG", {
              type: "SYS",
              msg: `Settings saved. Memory limit set to ${newLimit} nodes.`,
            });
          }
        }

        const vfsLimitInput = document.getElementById("setting-vfs-limit");
        if (vfsLimitInput) {
          const newVfsLimit = parseInt(vfsLimitInput.value, 10);
          if (!isNaN(newVfsLimit) && newVfsLimit > 0) {
            bus.emit("SYS_CONFIG_UPDATE", { vfsLimit: newVfsLimit });
            localStorage.setItem("vfsLimit", newVfsLimit);
            bus.emit("SYS_LOG", {
              type: "SYS",
              msg: `Settings saved. VFS limit set to ${newVfsLimit} MB.`,
            });
          }
        }

        if (gossipInput) {
          localStorage.setItem("acceptToolGossip", gossipInput.checked);
          bus.emit("SYS_LOG", {
            type: "SYS",
            msg: `Tool Gossip setting saved.`,
          });
        }

        if (swarmInput) {
          localStorage.setItem("enableSwarm", swarmInput.checked);
          bus.emit("SYS_CONFIG_UPDATE", { enableSwarm: swarmInput.checked });
          bus.emit("SYS_LOG", {
            type: "SYS",
            msg: `Hive Swarm connection setting saved.`,
          });
        }
      };
    }
  },
};
