import { MemoryOrchestrator } from "./intel/MemoryOrchestrator.js";

const BITINTEL_KEY = Symbol.for("logic_octopus.bitintel_singleton");

function getInstance() {
  if (!globalThis[BITINTEL_KEY]) {
    globalThis[BITINTEL_KEY] = new MemoryOrchestrator();
  }
  return globalThis[BITINTEL_KEY];
}

var BitIntel = new Proxy(
  {},
  {
    get: (target, prop) => {
      return getInstance()[prop];
    },
    set: (target, prop, value) => {
      getInstance()[prop] = value;
      return true;
    },
  },
);

export { BitIntel };
