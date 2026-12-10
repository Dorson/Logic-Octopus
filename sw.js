// Source-branch GitHub Pages entry point.
// Vite copies public/sw.js to the deployment root, so both hosting modes use
// the same canonical worker implementation without maintaining two copies.
importScripts("./public/sw.js");
