export default [
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: {
        window: "readonly",
        document: "readonly",
        console: "readonly",
        setTimeout: "readonly",
        setInterval: "readonly",
        clearTimeout: "readonly",
        clearInterval: "readonly",
        fetch: "readonly",
        localStorage: "readonly",
        sessionStorage: "readonly",
        crypto: "readonly",
        indexedDB: "readonly",
        performance: "readonly",
        navigator: "readonly",
        Blob: "readonly",
        File: "readonly",
        Math: "readonly",
        Date: "readonly",
        Promise: "readonly",
        Uint32Array: "readonly",
        Uint16Array: "readonly",
        Float32Array: "readonly",
        Int32Array: "readonly",
        Uint8Array: "readonly",
        Int8Array: "readonly",
        Int16Array: "readonly",
        Float64Array: "readonly",
        ArrayBuffer: "readonly",
        DataView: "readonly",
        Map: "readonly",
        Set: "readonly",
        WeakMap: "readonly",
        WeakSet: "readonly",
        BigInt: "readonly",
        URL: "readonly",
        Worker: "readonly",
        SharedWorker: "readonly",
        WebSocket: "readonly"
      }
    },
    rules: {
      "no-undef": "error"
    }
  }
];
