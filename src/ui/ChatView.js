// Dynamic access avoids circular ESM module initialization loops
const getOctopus = () => (typeof window !== "undefined" ? window.Octopus : null);
import { UI } from "../UI.js";
import { Sys } from "../utils.js";

export const ChatView = {
  init() {
    const btnSend = document.getElementById("btn-send");
    const userInput = document.getElementById("user-input");
    const btnClear = document.getElementById("btn-clear-dlg");
    const btnMute = document.getElementById("btn-mute");

    if (btnSend) {
      btnSend.onclick = () => {
        const v = userInput.value.trim();
        const Octopus = getOctopus();
        if (v && Octopus) {
          Octopus.handleUser(v);
          userInput.value = "";
        }
      };
    }

    if (userInput) {
      userInput.addEventListener("keypress", (e) => {
        if (e.key === "Enter") btnSend.click();
      });
    }

    if (btnClear) {
      btnClear.onclick = () => {
        const log = document.getElementById("dialogue-log");
        if (log) log.innerHTML = "";
      };
    }

    // Voice initialization is handled in UI.js but we can hook the button here if needed
    // Actually Voice.init() is called in main.js.
  },

  onActivate() {
    const badge = document.getElementById("badge-dialogue");
    if (badge) badge.style.display = "none";
    const input = document.getElementById("user-input");
    if (input) input.focus();
  },

  update(agent) {
    // Dialogue log updates are pushed via UI.dlg, so we don't need to do much here
  },
};
