// Running the autorouter (#137) off the main thread, for the Autoroute dialog and the AI's tool.
import { autoroute } from '../core/autoroute.js';

/** Run the autorouter in a worker (or here, where there are no workers). Resolves with its result; `stop()` ends it. */
export function runAutoroute(project, fills, opts, onLog) {
  if (typeof Worker === 'undefined') return { done: Promise.resolve(autoroute(project, project.board, { ...opts, fills, log: onLog })), stop() {} };
  const w = new Worker(new URL('./autorouteWorker.js', import.meta.url), { type: 'module' });
  let stop;
  const done = new Promise((resolve, reject) => {
    stop = () => { w.terminate(); reject(Object.assign(new Error('Stopped'), { stopped: true })); };
    w.onmessage = (e) => {
      if (e.data.log) { onLog?.(e.data.log); return; }
      w.terminate();
      if (e.data.error) reject(new Error(e.data.error)); else resolve(e.data.result);
    };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message || 'The autorouter stopped unexpectedly.')); };
    w.postMessage({ project: structuredClone(project), fills: [...fills], opts });
  });
  return { done, stop: () => stop() };
}
