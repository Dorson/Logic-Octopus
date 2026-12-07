export class ViewManager {
  constructor() {
    this.views = new Map();
    this.activeView = null;
  }

  register(name, viewModule) {
    this.views.set(name, viewModule);
    if (viewModule.init) viewModule.init();
  }

  activate(name) {
    if (this.activeView && this.views.has(this.activeView)) {
      const oldView = this.views.get(this.activeView);
      if (oldView.onDeactivate) oldView.onDeactivate();
    }
    this.activeView = name;
    if (this.views.has(name)) {
      const newView = this.views.get(name);
      if (newView.onActivate) newView.onActivate();
    }
  }

  update(type, data) {
    for (const view of this.views.values()) {
      if (view.onUpdate) view.onUpdate(type, data);
    }
  }
}
