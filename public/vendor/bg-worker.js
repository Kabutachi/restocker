// Runs background removal off the page. The Worker serves this file with its own, looser
// Content-Security-Policy (see WORKER_CSP in src/index.ts): the bundled library builds functions
// from strings (ndarray) and runs WebAssembly, which the page itself does not allow.
import { removeBackground } from "./bg-removal.js";

self.onmessage = async ({ data: { id, blob, config } }) => {
  try {
    const progress = (key, done, total) => self.postMessage({ id, progress: { key, done, total } });
    const out = await removeBackground(blob, { ...config, progress });
    self.postMessage({ id, blob: out });
  } catch (e) {
    self.postMessage({ id, error: String((e && e.message) || e) });
  }
};
