import { UI } from "./UI.js";
import { DataIngestor } from "./DataIngestor.js";
import { TabManager } from "./ui/TabManager.js";
import { VFS } from "./vfs.js";
import { Icons } from "./ui/Icons.js";
import { Sys } from "./utils.js";

function escPath(p) {
  return String(p).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

export const FileExplorer = {
  currentPath: null,
  expandedPaths: new Set(["/"]),
  contextMenu: null,
  deleteTarget: null,
  tabManager: null,

  async init() {
    await VFS.init();

    const explorerContainer = document.getElementById("vfs-explorer");
    if (explorerContainer) {
      // New Vertical Layout: Tabs on Top, Content Below
      explorerContainer.innerHTML = `
                <div class="flex flex-col h-full w-full overflow-hidden">
                    <!-- Tab Bar -->
                    <div id="vfs-tabs" class="flex items-center border-b border-border2 overflow-x-auto shrink-0 h-[36px] bg-bg"></div>
                    
                    <!-- Content Area -->
                    <div id="vfs-content" class="flex-1 relative bg-bg overflow-hidden"></div>
                </div>
            `;

      this.tabManager = new TabManager("vfs-tabs", "vfs-content");

      // Create the "Explorer" Tab (Permanent)
      this.createExplorerTab();
    }

    document.addEventListener("click", () => this.hideContextMenu());
  },

  createExplorerTab() {
    const explorerDiv = document.createElement("div");
    explorerDiv.className = "flex flex-col h-full w-full";
    explorerDiv.innerHTML = `
            <div class="flex justify-between items-center p-sm border-b border-border2 shrink-0 bg-surface">
                <span class="text-sm font-bold uppercase tracking-wide text-fg3 flex items-center gap-xs">
                    ${Icons.folder} File Explorer
                </span>
                <div class="flex gap-xs">
                    <button class="btn xs btn-green flex items-center gap-xs" onclick="FileExplorer.newFile()">
                        ${Icons.plus} New
                    </button>
                    <button class="btn xs flex items-center gap-xs" onclick="FileExplorer.refresh()">
                        ${Icons.refresh}
                    </button>
                </div>
            </div>
            <div id="vfs-tree" class="flex-1 overflow-y-auto flex flex-col gap-[2px] text-sm p-sm"></div>
        `;

    this.tabManager.open("explorer", "Explorer", explorerDiv, false);
    this.renderTree();
  },

  visibleItems: [],
  itemHeight: 28, // px

  refresh() {
    this.renderTree();
  },

  renderTree() {
    const treeEl = document.getElementById("vfs-tree");
    if (!treeEl) return;

    // 1. Flatten the tree into visible items
    this.visibleItems = [];
    this._flattenDir("/", 0);

    if (this.visibleItems.length === 0) {
      treeEl.innerHTML =
        '<div class="text-fg3 p-sm text-xs italic">No files found.</div>';
      return;
    }

    // 2. Setup container for virtualization
    treeEl.style.position = "relative";
    treeEl.style.overflowY = "auto";

    // Remove old listener to avoid duplicates
    if (this._scrollHandler)
      treeEl.removeEventListener("scroll", this._scrollHandler);
    this._scrollHandler = () => this._updateVirtualList();
    treeEl.addEventListener("scroll", this._scrollHandler);

    this._updateVirtualList();
  },

  _flattenDir(path, depth) {
    const contents = VFS.getDir(path);
    // Sort: directories first, then alphabetically
    contents.sort((a, b) => {
      if (a.type === b.type) return a.name.localeCompare(b.name);
      return a.type === "dir" ? -1 : 1;
    });

    contents.forEach((item) => {
      this.visibleItems.push({ ...item, depth });
      if (item.type === "dir" && this.expandedPaths.has(item.path)) {
        this._flattenDir(item.path, depth + 1);
      }
    });
  },

  _updateVirtualList() {
    const treeEl = document.getElementById("vfs-tree");
    if (!treeEl) return;

    const scrollTop = treeEl.scrollTop;
    const viewportHeight = treeEl.clientHeight || 500; // Fallback if not yet rendered

    const buffer = 5; // Extra items to render above/below
    const startIndex = Math.max(
      0,
      Math.floor(scrollTop / this.itemHeight) - buffer,
    );
    const endIndex = Math.min(
      this.visibleItems.length,
      Math.ceil((scrollTop + viewportHeight) / this.itemHeight) + buffer,
    );

    const totalHeight = this.visibleItems.length * this.itemHeight;

    // Clear and set total height
    treeEl.innerHTML = `<div id="vfs-virtual-spacer" style="height: ${totalHeight}px; position: relative; width: 100%;"></div>`;
    const spacer = treeEl.firstChild;

    for (let i = startIndex; i < endIndex; i++) {
      const item = this.visibleItems[i];
      const row = this._createRow(item);
      row.style.position = "absolute";
      row.style.top = `${i * this.itemHeight}px`;
      row.style.left = "0";
      row.style.right = "0";
      row.style.height = `${this.itemHeight}px`;
      spacer.appendChild(row);
    }
  },

  _createRow(item) {
    const row = document.createElement("div");
    row.className =
      "flex items-center gap-xs px-sm py-[4px] hover:bg-surface2 rounded-sm cursor-pointer select-none transition-colors text-fg group";
    row.style.paddingLeft = `${item.depth * 16 + 8}px`;

    if (item.type === "dir") {
      const isExpanded = this.expandedPaths.has(item.path);
      row.innerHTML = `
                <span class="text-fg3 w-[16px] flex items-center justify-center">${isExpanded ? Icons.folderOpen : Icons.folder}</span>
                <span class="font-bold text-sm truncate flex-1">${Sys.esc(item.name)}</span>
                <button class="btn xs invisible group-hover:visible hover:bg-bg rounded p-[2px] text-fg3 context-btn">
                    ${Icons.menu}
                </button>
            `;
      row.querySelector(".context-btn").onclick = (e) => {
        e.stopPropagation();
        FileExplorer.showContextMenu(e, item.path, "dir");
      };
      row.onclick = (e) => {
        e.stopPropagation();
        this.toggleDir(item.path);
      };
    } else {
      let icon = Icons.file;
      if (
        item.name.endsWith(".js") ||
        item.name.endsWith(".json") ||
        item.name.endsWith(".html") ||
        item.name.endsWith(".css")
      )
        icon = Icons.fileCode;
      else if (item.name.endsWith(".md") || item.name.endsWith(".txt"))
        icon = Icons.fileText;
      else if (item.name.endsWith(".png") || item.name.endsWith(".jpg"))
        icon = Icons.fileImage;

      const isOpen = this.tabManager && this.tabManager.tabs.has(item.path);
      if (isOpen) row.classList.add("text-blue");

      row.innerHTML = `
                <span class="text-fg3 w-[16px] flex items-center justify-center">${icon}</span>
                <span class="text-sm truncate flex-1">${Sys.esc(item.name)}</span>
                <button class="btn xs invisible group-hover:visible hover:bg-bg rounded p-[2px] text-fg3 context-btn">
                    ${Icons.menu}
                </button>
            `;
      row.querySelector(".context-btn").onclick = (e) => {
        e.stopPropagation();
        FileExplorer.showContextMenu(e, item.path, "file");
      };
      row.onclick = (e) => {
        e.stopPropagation();
        this.openFile(item.path);
      };
    }
    return row;
  },

  toggleDir(path) {
    if (this.expandedPaths.has(path)) {
      this.expandedPaths.delete(path);
    } else {
      this.expandedPaths.add(path);
    }
    this.renderTree();
  },

  async openFile(path) {
    if (!this.tabManager) return;

    // If tab exists, just activate it
    if (this.tabManager.tabs.has(path)) {
      this.tabManager.activate(path);
      return;
    }

    const content = await VFS.read(path);
    const fileMeta = VFS.files.get(path);
    const fileName = path.split("/").pop();

    // Check if it's a binary file
    const isBinary =
      fileMeta && fileMeta.type && fileMeta.type.includes("binary");

    // Create Editor UI for this tab
    const editorContainer = document.createElement("div");
    editorContainer.className =
      "flex flex-col h-full w-full absolute inset-0 bg-bg";

    if (isBinary) {
      editorContainer.innerHTML = `
                <div class="flex justify-between items-center p-xs border-b border-border2 bg-surface shrink-0">
                    <div class="text-xs text-fg3 font-mono truncate px-sm flex items-center gap-xs">
                        ${Icons.file} ${Sys.esc(path)}
                    </div>
                </div>
                <div class="flex-1 flex flex-col items-center justify-center text-fg3 gap-md">
                    <span class="text-4xl opacity-20">${Icons.file}</span>
                    <div class="text-center">
                        <div class="font-bold">Binary File</div>
                        <div class="text-xs">This file cannot be edited in the text editor.</div>
                    </div>
                    <button class="btn btn-blue xs" onclick="FileExplorer.downloadArchive('${escPath(path)}')">
                        ${Icons.download} Download
                    </button>
                </div>
            `;
    } else {
      editorContainer.innerHTML = `
                <div class="flex justify-between items-center p-xs border-b border-border2 bg-surface shrink-0">
                    <div class="text-xs text-fg3 font-mono truncate px-sm flex items-center gap-xs">
                        ${Icons.file} ${Sys.esc(path)}
                    </div>
                    <div class="flex gap-sm">
                        <button class="btn xs btn-blue flex items-center gap-xs" onclick="FileExplorer.saveTab('${escPath(path)}')">
                            ${Icons.save} Save
                        </button>
                    </div>
                </div>
                <textarea class="flex-1 bg-bg border-none p-sm font-mono text-sm resize-none focus:outline-none text-fg leading-relaxed" spellcheck="false"></textarea>
            `;

      const textarea = editorContainer.querySelector("textarea");
      textarea.value = content || "";

      // Handle tab key in textarea
      textarea.addEventListener("keydown", (e) => {
        if (e.key === "Tab") {
          e.preventDefault();
          const start = textarea.selectionStart;
          const end = textarea.selectionEnd;
          textarea.value =
            textarea.value.substring(0, start) +
            "  " +
            textarea.value.substring(end);
          textarea.selectionStart = textarea.selectionEnd = start + 2;
        }
      });
    }

    this.tabManager.open(path, fileName, editorContainer, true);
    this.renderTree(); // Update tree to show active state
  },

  saveTab(path) {
    if (!this.tabManager || !this.tabManager.tabs.has(path)) return;

    const tab = this.tabManager.tabs.get(path);
    const textarea = tab.contentEl.querySelector("textarea");
    const content = textarea.value;

    VFS.write(path, content);
    if (UI) UI.log("VFS", `Saved: ${path}`);
  },

  newFile() {
    this.hideContextMenu();

    const dialog = document.createElement("div");
    dialog.id = "vfs-newfile-dialog";
    dialog.className =
      "fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm animate-fade-in";

    dialog.innerHTML = `
      <div class="bg-surface border border-border shadow-2xl rounded-lg p-lg max-w-sm w-full flex flex-col gap-md transform scale-100">
        <div class="flex items-center gap-sm border-b border-border2 pb-sm">
          <span class="text-blue">${Icons.file}</span>
          <span class="font-bold text-lg text-fg">Create New File</span>
        </div>
        
        <div class="flex flex-col gap-xs">
          <label class="text-xs text-fg3 font-semibold">File Path</label>
          <input type="text" id="newfile-input" value="/new_file.txt" 
            class="bg-surface2 text-fg border border-border rounded px-sm py-xs text-sm focus:outline-none focus:border-blue font-mono"
            placeholder="e.g. /notes/idea.txt" />
        </div>
        
        <div class="flex gap-sm justify-end mt-sm">
          <button class="btn btn-ghost text-xs px-md py-sm" id="newfile-cancel">Cancel</button>
          <button class="btn btn-blue text-xs px-md py-sm rounded font-bold hover:opacity-90" id="newfile-submit">Create</button>
        </div>
      </div>
    `;

    document.body.appendChild(dialog);

    const input = dialog.querySelector("#newfile-input");
    const cancelBtn = dialog.querySelector("#newfile-cancel");
    const submitBtn = dialog.querySelector("#newfile-submit");

    // Auto-focus and select text
    setTimeout(() => {
      input.focus();
      input.select();
    }, 50);

    const closeDialog = () => {
      dialog.remove();
    };

    cancelBtn.onclick = closeDialog;
    dialog.onclick = (ev) => {
      if (ev.target === dialog) closeDialog();
    };

    const submit = () => {
      const name = input.value;
      if (name) {
        let path = name.trim();
        if (!path) return;
        if (!path.startsWith("/")) path = "/" + path;

        if (VFS.files.has(path)) {
          if (UI) UI.log("ERR", "File already exists");
          return;
        }

        VFS.write(path, "");
        this.renderTree();
        this.openFile(path);
      }
      closeDialog();
    };

    submitBtn.onclick = submit;
    input.onkeydown = (ev) => {
      if (ev.key === "Enter") {
        submit();
      } else if (ev.key === "Escape") {
        closeDialog();
      }
    };
  },

  showContextMenu(e, path, type) {
    e.stopPropagation();
    this.hideContextMenu();

    // Centralized Modal Dialog
    const dialog = document.createElement("div");
    dialog.id = "vfs-context-dialog";
    dialog.className =
      "fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm animate-fade-in";
    dialog.onclick = (ev) => {
      if (ev.target === dialog) this.hideContextMenu();
    };

    const fileMeta = VFS.files.get(path);
    const size = fileMeta
      ? ((fileMeta.size || 0) / 1024).toFixed(2) + " KB"
      : "Dir";
    const date = fileMeta ? new Date(fileMeta.modified).toLocaleString() : "-";

    dialog.innerHTML = `
            <div class="bg-surface border border-border shadow-2xl rounded-lg p-lg max-w-sm w-full flex flex-col gap-md transform scale-100">
                <div class="flex items-center gap-sm border-b border-border2 pb-sm">
                    <span class="text-fg3">${type === "dir" ? Icons.folder : Icons.file}</span>
                    <div class="flex flex-col overflow-hidden">
                        <span class="font-bold text-lg truncate text-fg">${Sys.esc(path.split("/").pop())}</span>
                        <span class="text-xs text-fg3 font-mono truncate">${Sys.esc(path)}</span>
                    </div>
                </div>
                
                <div class="grid grid-cols-2 gap-sm text-xs text-fg3 mb-sm">
                    <div>Size: <span class="text-fg">${size}</span></div>
                    <div>Modified: <span class="text-fg">${date}</span></div>
                </div>
                
                <div class="flex flex-col gap-sm">
                    ${
                      type === "file"
                        ? `
                    <button class="btn flex items-center gap-sm justify-center py-sm hover:bg-surface2" onclick="FileExplorer.openFile('${escPath(path)}'); FileExplorer.hideContextMenu()">
                        ${Icons.file} Open in Editor
                    </button>
                    <button class="btn flex items-center gap-sm justify-center py-sm hover:bg-surface2" onclick="FileExplorer.ingestFile('${escPath(path)}'); FileExplorer.hideContextMenu()">
                        ${Icons.brain} Ingest to Memory
                    </button>
                    `
                        : `
                    <button class="btn flex items-center gap-sm justify-center py-sm hover:bg-surface2" onclick="FileExplorer.triggerUpload('${escPath(path)}'); FileExplorer.hideContextMenu()">
                        ${Icons.upload} Upload Files Here
                    </button>
                    `
                    }
                    
                    <button class="btn flex items-center gap-sm justify-center py-sm hover:bg-surface2" onclick="FileExplorer.downloadArchive('${escPath(path)}'); FileExplorer.hideContextMenu()">
                        ${Icons.download} Download as ZIP
                    </button>
                    
                    <button class="btn btn-red flex items-center gap-sm justify-center py-sm mt-sm" onclick="FileExplorer.deleteFileConfirm('${escPath(path)}'); FileExplorer.hideContextMenu()">
                        ${Icons.trash} Delete
                    </button>
                </div>
                
                <button class="btn btn-ghost text-xs mt-xs" onclick="FileExplorer.hideContextMenu()">Close</button>
            </div>
        `;

    document.body.appendChild(dialog);
    this.contextMenu = dialog;
  },

  hideContextMenu() {
    if (this.contextMenu) {
      this.contextMenu.remove();
      this.contextMenu = null;
    }
  },

  triggerUpload(path) {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.onchange = async (e) => {
      const files = e.target.files;
      if (!files || files.length === 0) return;

      for (const file of files) {
        const ext = file.name.split(".").pop().toLowerCase();
        const isBinary = ["png", "jpg", "jpeg", "gif", "mp3", "wav", "bin", "zip"].includes(ext);
        const reader = new FileReader();
        reader.onload = (ev) => {
          const content = ev.target.result;
          const targetPath = path.endsWith("/")
            ? `${path}${file.name}`
            : `${path}/${file.name}`;

          VFS.write(targetPath, content, { origin: "user", generatedBySelf: false });
          if (UI) UI.log("VFS", `Uploaded: ${targetPath}`);
        };

        if (isBinary) {
          reader.readAsArrayBuffer(file);
        } else {
          reader.readAsText(file);
        }
      }
      // re-render tree after a short delay to allow writes to finish
      setTimeout(() => this.renderTree(), 500);
    };
    input.click();
  },

  ingestFile(path) {
    VFS.read(path).then((content) => {
      if (content) {
        let textContent = content;
        if (content instanceof ArrayBuffer || content instanceof Uint8Array) {
          try {
            textContent = new TextDecoder().decode(content);
          } catch (e) {
            if (UI) UI.log("WARN", "Cannot ingest binary file into memory.");
            return;
          }
        }
        const name = path.split("/").pop();
        if (DataIngestor) {
          DataIngestor.addFile(name, textContent);
          if (UI)
            UI.log("SYS", `Ingested ${name} into active memory.`);
        }
      }
    });
  },

  async downloadArchive(path) {
    if (UI) UI.log("SYS", `Compressing ${path}...`);
    const blob = await VFS.exportArchive(path);
    if (blob) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = (path === "/" ? "root" : path.split("/").filter(Boolean).pop()) + ".zip";
      a.click();
      URL.revokeObjectURL(url);
      if (UI) UI.log("SYS", `Downloaded ${a.download}`);
    } else {
      if (UI)
        UI.log("ERR", "Export failed");
    }
  },

  deleteFileConfirm(path) {
    this.deleteTarget = path;
    const dialog = document.createElement("div");
    dialog.id = "vfs-delete-dialog";
    dialog.className =
      "fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm animate-fade-in";
    dialog.innerHTML = `
            <div class="bg-surface border border-border shadow-2xl rounded-lg p-lg max-w-sm w-full flex flex-col gap-md transform scale-100">
                <div class="flex items-center gap-sm text-red font-bold text-lg">
                    <span>⚠️</span> Confirm Deletion
                </div>
                <div class="text-fg text-sm leading-relaxed">
                    Are you sure you want to permanently delete <strong class="text-fg break-all bg-bg px-xs py-[2px] rounded border border-border2">${Sys.esc(path)}</strong>?
                </div>
                <div class="flex justify-end gap-sm mt-sm">
                    <button class="btn btn-ghost" onclick="FileExplorer.closeDeleteDialog()">Cancel</button>
                    <button class="btn btn-red" onclick="FileExplorer.confirmDelete()">Delete Forever</button>
                </div>
            </div>
        `;
    document.body.appendChild(dialog);
  },

  closeDeleteDialog() {
    const d = document.getElementById("vfs-delete-dialog");
    if (d) d.remove();
    this.deleteTarget = null;
  },

  async confirmDelete() {
    if (this.deleteTarget) {
      await VFS.delete(this.deleteTarget);

      // Close tab(s) if open
      if (this.tabManager) {
        if (this.deleteTarget.endsWith("/")) {
          for (const tabId of this.tabManager.tabs.keys()) {
            if (tabId.startsWith(this.deleteTarget)) {
              this.tabManager.close(tabId);
            }
          }
        } else if (this.tabManager.tabs.has(this.deleteTarget)) {
          this.tabManager.close(this.deleteTarget);
        }
      }

      this.renderTree();
      if (UI) UI.log("VFS", `Deleted: ${this.deleteTarget}`);
    }
    this.closeDeleteDialog();
  },
};

if (typeof window !== "undefined") {
  window.FileExplorer = FileExplorer;
}
