// The autorouter's worker (#137): routes off the main thread so the editor stays live.
// Messages: { project, fills, opts } -> { log } while it works, then { result } or { error }.
import { autoroute } from '../core/autoroute.js';

self.onmessage = (e) => {
  const { project, fills, opts } = e.data;
  try {
    const result = autoroute(project, project.board, { ...opts, fills: new Map(fills), log: (log) => self.postMessage({ log }) });
    self.postMessage({ result });
  } catch (err) {
    self.postMessage({ error: String(err?.message || err) });
  }
};
