export class TabManager {
  constructor(tabBarId, contentContainerId) {
    this.tabBar = document.getElementById(tabBarId);
    this.contentContainer = document.getElementById(contentContainerId);
    this.tabs = new Map(); // id -> { title, contentEl, tabEl, isClosable }
    this.activeId = null;
  }

  /**
   * Opens a tab. If it exists, activates it.
   * @param {string} id - Unique identifier for the tab
   * @param {string} title - Display title
   * @param {HTMLElement} contentEl - The DOM element to show when active
   * @param {boolean} isClosable - Whether the tab can be closed
   */
  open(id, title, contentEl, isClosable = true) {
    if (this.tabs.has(id)) {
      this.activate(id);
      return;
    }

    // Create Tab Element
    const tabEl = document.createElement("div");
    tabEl.className =
      "flex items-center gap-xs px-sm py-xs border-r border-border2 cursor-pointer hover:bg-surface2 transition-colors select-none text-xs bg-surface text-fg3";
    tabEl.onclick = () => this.activate(id);

    const titleSpan = document.createElement("span");
    titleSpan.textContent = title;
    tabEl.appendChild(titleSpan);

    if (isClosable) {
      const closeBtn = document.createElement("span");
      closeBtn.textContent = "×";
      closeBtn.className = "hover:text-red font-bold ml-xs";
      closeBtn.onclick = (e) => {
        e.stopPropagation();
        this.close(id);
      };
      tabEl.appendChild(closeBtn);
    }

    this.tabBar.appendChild(tabEl);

    // Ensure content is in the container (if not already)
    if (contentEl.parentElement !== this.contentContainer) {
      this.contentContainer.appendChild(contentEl);
    }

    // Initially hide content
    contentEl.style.display = "none";

    this.tabs.set(id, { title, contentEl, tabEl, isClosable });
    this.activate(id);
  }

  activate(id) {
    if (!this.tabs.has(id)) return;

    // If already active, do nothing
    if (this.activeId === id) return;

    // Deactivate current
    if (this.activeId && this.tabs.has(this.activeId)) {
      const curr = this.tabs.get(this.activeId);
      curr.tabEl.classList.remove("bg-surface2", "text-blue", "font-bold");
      curr.tabEl.classList.add("bg-surface", "text-fg3");
      curr.contentEl.style.display = "none";
    }

    // Activate new
    this.activeId = id;
    const next = this.tabs.get(id);
    next.tabEl.classList.remove("bg-surface", "text-fg3");
    next.tabEl.classList.add("bg-surface2", "text-blue", "font-bold");
    next.contentEl.style.display = "flex";

    // Dynamic resize trigger for newly visible canvas/SVG visualizations
    setTimeout(() => {
      window.dispatchEvent(new Event("resize"));
    }, 10);
  }

  close(id) {
    if (!this.tabs.has(id)) return;
    const tab = this.tabs.get(id);

    // Remove elements
    tab.tabEl.remove();
    tab.contentEl.remove(); // We assume content was dynamically created or moved here
    this.tabs.delete(id);

    // If closing active tab, switch to another
    if (this.activeId === id) {
      this.activeId = null;
      const keys = Array.from(this.tabs.keys());
      if (keys.length > 0) {
        this.activate(keys[keys.length - 1]);
      }
    }
  }

  /**
   * Updates the title of an existing tab
   */
  rename(id, newTitle) {
    if (!this.tabs.has(id)) return;
    const tab = this.tabs.get(id);
    tab.title = newTitle;
    tab.tabEl.querySelector("span").textContent = newTitle;
  }
}
