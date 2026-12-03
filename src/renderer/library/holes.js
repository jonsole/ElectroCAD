// Cut-outs (#149): a shape marked `hole` is taken away from the shapes it overlaps. The cutting is
// done by Manifold (manifold-3d, WebAssembly), loaded only when a model has a hole, so start-up
// doesn't grow. Until it has loaded, holes are left out (nothing is cut); callers that draw ask for
// it with loadHoleKernel() and draw again. DOM-free: in Node (the tests) it loads from node_modules.

let kernel = null, loading = null;

/** The loaded kernel, or null. */
export const holeKernel = () => kernel;

// views to draw again once the kernel is in (a model's holes are left out until then)
const waiting = new Set();
/** Call `fn` when the kernel has loaded (now, if it has). Returns a function that stops it. */
export function onHoleKernel(fn) {
  if (kernel) { fn(); return () => {}; }
  waiting.add(fn);
  return () => waiting.delete(fn);
}

/** Load the kernel (once). Resolves to it, or null when it can't load (holes then cut nothing). */
export function loadHoleKernel() {
  if (kernel) return Promise.resolve(kernel);
  loading ||= (async () => {
    try {
      const { default: Module } = await import('manifold-3d');
      let m;
      if (typeof document === 'undefined') m = await Module();
      else {
        const { default: url } = await import('manifold-3d/manifold.wasm?url');
        const wasmBinary = await (await fetch(url)).arrayBuffer();
        m = await Module({ wasmBinary, locateFile: () => url });
      }
      m.setup?.();
      kernel = m;
      for (const fn of [...waiting]) { waiting.delete(fn); try { fn(); } catch (e) { console.error(e); } }
    } catch (e) {
      console.warn('The hole kernel could not load: holes cut nothing', e);
    }
    return kernel;
  })();
  return loading;
}

/** Whether a model has holes (shapes marked hole). */
export const modelHasHoles = (shapes) => (shapes || []).some((s) => s.hole);

/** Triangles (mm, [x, y, z, …]) as a Manifold solid, or null when they don't close. */
function solid(positions) {
  const n = positions.length / 3;
  if (n < 12) return null;
  const props = Float32Array.from(positions), tri = [];
  const same = (a, b) => props[a] === props[b] && props[a + 1] === props[b + 1] && props[a + 2] === props[b + 2];
  for (let i = 0; i < n; i += 3) if (!same(3 * i, 3 * i + 3) && !same(3 * i + 3, 3 * i + 6) && !same(3 * i, 3 * i + 6)) tri.push(i, i + 1, i + 2);
  try {
    const mesh = new kernel.Mesh({ numProp: 3, vertProperties: props, triVerts: Uint32Array.from(tri) });
    mesh.merge();
    const s = new kernel.Manifold(mesh);
    if (s.isEmpty() || s.status() !== 'NoError') { s.delete(); return null; }
    return s;
  } catch {
    return null;
  }
}

function bounds(p) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i++) { const a = i % 3; if (p[i] < min[a]) min[a] = p[i]; if (p[i] > max[a]) max[a] = p[i]; }
  return { min, max };
}
const meet = (a, b) => a.min.every((v, i) => v < b.max[i] && b.min[i] < a.max[i]);

// cut results, by what went in (redraws ask for the same cuts again and again)
const cache = new Map();
function key(arrays) {
  let h = 2166136261;
  for (const a of arrays) {
    const u = new Uint32Array(Float32Array.from(a).buffer);
    h = Math.imul(h ^ u.length, 16777619);
    for (let i = 0; i < u.length; i++) h = Math.imul(h ^ u[i], 16777619);
  }
  return `${arrays.map((a) => a.length).join(',')}:${h >>> 0}`;
}

/**
 * Take the holes' triangles away from each part's: parts [{ positions, … }] and holes [positions],
 * in mm. A part a hole doesn't reach, or that isn't a closed solid, stays as it is. Returns new parts
 * (a cut part loses its normals). Without the kernel, the parts are returned as they are.
 */
export function cutHoles(parts, holes) {
  if (!kernel || !holes.length) return parts;
  const hb = holes.map(bounds);
  return parts.map((p) => {
    const pb = bounds(p.positions), mine = holes.filter((_, i) => meet(pb, hb[i]));
    if (!mine.length) return p;
    const k = key([p.positions, ...mine]);
    let positions = cache.get(k);
    if (!positions) {
      positions = cutOne(p.positions, mine);
      if (cache.size > 200) cache.delete(cache.keys().next().value);
      cache.set(k, positions);
    }
    if (positions === p.positions) return p;
    const { normals: _n, ...rest } = p; void _n;
    return { ...rest, positions: positions.slice() }; // a copy: the placement moves it in place
  });
}

function cutOne(positions, holes) {
  const a = solid(positions);
  if (!a) return positions;
  const live = [a];
  try {
    let out = a;
    for (const h of holes) {
      const b = solid(h);
      if (!b) continue;
      live.push(b);
      out = out.subtract(b);
      live.push(out);
    }
    const m = out.getMesh(), np = m.numProp, v = m.vertProperties, t = m.triVerts;
    const res = new Float32Array(t.length * 3);
    for (let i = 0; i < t.length; i++) { const o = t[i] * np; res[3 * i] = v[o]; res[3 * i + 1] = v[o + 1]; res[3 * i + 2] = v[o + 2]; }
    return res;
  } catch {
    return positions;
  } finally {
    for (const s of new Set(live)) s.delete();
  }
}
