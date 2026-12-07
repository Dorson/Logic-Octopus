import { UI } from "../UI.js";

export const SidebarView = {
  init() {
    document.querySelectorAll(".sb-item").forEach((item) => {
      item.addEventListener("click", () => {
        document
          .querySelectorAll(".sb-item")
          .forEach((i) => i.classList.remove("active"));
        document
          .querySelectorAll(".view")
          .forEach((v) => v.classList.remove("active"));
        item.classList.add("active");
        const viewId = item.dataset.view;
        const view = document.getElementById(viewId);
        if (view) view.classList.add("active");

        const vname = viewId.replace("view-", "");
        const badge = document.getElementById("badge-" + vname);
        if (badge && vname !== "swarm") badge.style.display = "none";

        if (window.innerWidth <= 768)
          document.getElementById("sidebar").classList.remove("mobile-open");

        if (UI.viewManager) {
          UI.viewManager.activate(vname);
        }
      });
    });
  },
};
