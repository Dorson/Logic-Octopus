import { MemoryOrchestrator } from "./intel/MemoryOrchestrator.js";

let _instance = null;
var BitIntel = new Proxy(
  {},
  {
    get: (target, prop) => {
      if (!_instance) _instance = new MemoryOrchestrator();
      return _instance[prop];
    },
    set: (target, prop, value) => {
      if (!_instance) _instance = new MemoryOrchestrator();
      _instance[prop] = value;
      return true;
    },
  },
);

export { BitIntel };
