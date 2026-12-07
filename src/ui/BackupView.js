// Dynamic access avoids circular ESM module initialization loops
const getOctopus = () => (typeof window !== "undefined" ? window.Octopus : null);
import { UI } from "../UI.js";
import { DB } from "../memory.js";
import { BitIntel } from "../BitIntel.js";
import { QuineEngine } from "../engine.js";

export const BackupView = {
  init() {
    document.getElementById("btn-save-file").onclick = async () => {
      const Octopus = getOctopus();
      if (!Octopus) return;
      const nodesArr = Array.from(Octopus.graph.nodes.values());
      const success = await DB.exportToFile(nodesArr);
      if (success) UI.log("SYS", "Memory state successfully exported to file.");
      else UI.log("ERR", "Failed to export memory state to file.");
    };
    document.getElementById("btn-backup-export").onclick =
      document.getElementById("btn-save-file").onclick;

    document.getElementById("btn-load-file").onclick = async () => {
      const Octopus = getOctopus();
      if (!Octopus) return;
      const nodesArr = await DB.importFromFile();
      if (nodesArr && nodesArr.length > 0) {
        Octopus.graph.nodes.clear();
        BitIntel.clear();
        nodesArr.forEach((n) => {
          Octopus.graph.setNode(n.id, n);
          BitIntel.trackConcept(n.lbl);
          if (n.oIds) n.oIds.forEach((oId) => BitIntel.adjMatrix.addEdge(n.id, oId));
        });
        Octopus.graph.rebuildLSH();
        UI.log(
          "SYS",
          `Memory state successfully imported from file. Loaded ${nodesArr.length} nodes.`,
        );
      } else {
        UI.log(
          "ERR",
          "Failed to import memory state from file or file was empty.",
        );
      }
    };
    document.getElementById("btn-backup-import").onclick =
      document.getElementById("btn-load-file").onclick;

    document.getElementById("btn-backup-clear").onclick = async () => {
      const Octopus = getOctopus();
      if (!Octopus) return;
      UI.confirm(
        "Are you sure you want to completely wipe the memory lattice? This cannot be undone.",
        async () => {
          await Octopus.clearState();
        },
      );
    };

    const btnDownload = document.getElementById("btn-backup-download");
    if (btnDownload) {
      btnDownload.onclick = () => {
        const Octopus = getOctopus();
        if (Octopus) QuineEngine.downloadStandaloneApp(Octopus);
      };
    }
  },
};
