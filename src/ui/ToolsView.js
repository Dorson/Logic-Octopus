import { ToolForge } from "../ToolForge.js";
import { UIUtils } from "../utils.js";

export const ToolsView = {
  _timer: null,
  onUpdate(type, data) {
    if (type !== "tools") return;
    if (this._timer) clearTimeout(this._timer);
    this._timer = setTimeout(() => {
      const g = document.getElementById("forge-registry");
      if (!g || !ToolForge) return;
      const frag = document.createDocumentFragment();
      for (const [k, v] of ToolForge.registry) {
        const el = UIUtils.clone("tpl-tool");
        const isNat = v.type === "native",
          isCdn = v.type === "cdn",
          isUri = v.type === "uri";
        const fc = v.custom
          ? "var(--gold)"
          : isUri
            ? "var(--green)"
            : isCdn
              ? "var(--pink)"
              : "var(--cyan)";
        const bc = v.custom
          ? "badge-gold"
          : isUri
            ? "badge-green"
            : isCdn
              ? "badge-pink"
              : "badge-cyan";
        const titleEl = el.querySelector(".tool-fn");
        titleEl.textContent = `ƒ ${k}`;
        titleEl.style.color = fc;
        const badgeEl = el.querySelector(".tool-badge");
        badgeEl.textContent = v.type || "native";
        badgeEl.classList.add(bc);
        UIUtils.setText(el, ".tool-desc", v.desc || "—");
        UIUtils.setText(
          el,
          ".tool-code",
          v.custom || isUri ? v.code : "[native_kernel]",
        );
        UIUtils.setText(el, ".tool-uses", `Uses: ${v.uses}`);
        frag.appendChild(el);
      }
      g.innerHTML = "";
      g.appendChild(frag);
      const bt = document.getElementById("badge-tools");
      if (bt) bt.textContent = ToolForge.registry.size;
    }, 250);
  },
};
