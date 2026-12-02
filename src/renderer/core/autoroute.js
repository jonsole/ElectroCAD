// The autorouter (#131, first cut of #134/#136/#137): routes the unrouted connections of a Board on
// a fine octilinear lattice, all Nets together, with negotiated congestion (PathFinder). DOM-free.
//
// The lattice: a node every `pitch` (half the track pitch by default) on each routing layer. A node
// is legal for a Net's track when the nearest copper of any *other* Net is at least half the width
// plus the clearance away, grown a little so the straight step between two legal nodes is legal too
// (the worst case is a point obstacle beside the step's middle: sqrt(R² + (step/2)²)). Existing
// copper is rasterised once, as each node's two nearest Nets and their distances, so "other Net"
// costs a compare. The Outline's edge clearance is a distance field of its own.
//
// Each Net is grown as a tree: from the copper it has, A* reaches the nearest of its other islands
// (its Pads, Tracks and Vias that the ratsnest says aren't joined), which then joins the tree, until
// every island is in. Steps cost their length, more against the layer's preferred direction, plus a
// cost per bend and per Via (weights below, ROUTE_STYLES); a Via needs room on every copper layer.
//
// New copper doesn't block other Nets outright: a node another Net's new copper crowds costs more
// (present congestion) and more every pass it stays crowded (history). After each pass the Nets
// that crowd one another are ripped up and routed again, until none do (negotiated congestion: the
// Nets that most need a gap get it). What still crowds after the last pass is taken out again,
// most-crowded first, and reported as failed. Last, every new Track and Via is checked exactly
// against the copper (collision engine), and a Net that fails that is reported and not routed.
//
// Buses (findBuses): three or more Nets that join the same parts are routed as a bundle, one after
// another in the order of their pins. Each is pulled onto the lane one track pitch beside the
// route of the one before it (cheaper there, dearer the further away, its Vias cheaper in a row
// beside that one's), so the bus runs side by side, turns together and doesn't cross itself, as
// a bus is routed by hand. The clean-up keeps to the same pull.
//
// The result is a proposal ({ tracks, vias, routed, failed, stats }); applyAutoroute adds it.

import { copperIndex, CopperIndex, shapeDistance, pointSeg2, netRules, clearanceBetween, PAIR_KINDS, padShape } from './collision.js';
import { copperLayerNames, outlineBounds } from './board.js';
import { outlineSegments } from './walkaround.js';
import { netIslands } from './ratsnest.js';
import { uid } from './project.js';
import { padOnLayer } from './footprint.js';

const low = (s) => String(s || '').toLowerCase();
/** The coarsest lattice the autorouter uses, nm. */
export const MAX_PITCH = 100_000;
/** Tracks running side by side (a bus), centre to centre, unless the rules ask for more, nm. */
export const DEFAULT_BUS_SPACING = 350_000;
const SQ2 = Math.SQRT2;
// the eight lattice directions, anticlockwise from +X (screen: +Y is down)
const DX = [1, 1, 0, -1, -1, -1, 0, 1];
const DY = [0, -1, -1, -1, 0, 1, 1, 1];

/** The cost weights, in units of one lattice step. */
export const DEFAULT_WEIGHTS = {
  via: 25,            // a Via, besides the room it takes
  bend45: 2,          // each 45° turn
  bend90: 8,          // each 90° turn (two 45°s cost less: corners come out chamfered)
  wrongWay: 1,        // extra per step against the layer's preferred direction
  diagonal: 2,        // extra per diagonal step (on top of its length)
  present: 1.5,       // congestion: per other Net crowding a node, grows each pass
  presentGrowth: 1.8,
  history: 1,         // congestion remembered from earlier passes
  hug: 0.6,           // buses: a step one track pitch beside the previous net of the bus costs this much less
  stray: 1.5,         // buses: up to this much more per step the further from it (to a few mm), and per Via away from its Vias
  corridor: 0.5,      // corridors (opts.corridors): a bus's first net's step outside its corridor costs this much more
  reserve: 0.2,       // another net's step inside a bus's corridor
  greed: 1.15,        // weighted A*: the distance estimate counts this much more (faster, a little less short)
};

/**
 * Styles: weights over the defaults. "diagonal" (the default) runs at 45° where that's shorter, as
 * hand-routed boards do, with few bends and Vias; "clean" runs each layer one way (top across,
 * bottom down) in straight runs; "compact" takes the shortest way, bends and Vias and all.
 */
export const DEFAULT_STYLE = 'diagonal';
export const ROUTE_STYLES = {
  diagonal: { label: '45° runs (as by hand)', weights: { diagonal: 0.1, wrongWay: 0.6, via: 35, bend45: 1.5 } },
  clean: { label: 'Across and down', weights: {} },
  compact: { label: 'Compact (shortest)', weights: { via: 10, bend45: 0.2, bend90: 1, wrongWay: 0, diagonal: 0 } },
};

/** The layers the autorouter uses by default: the outer two, and inner layers that aren't planes (have no Zone). */
export function routingLayers(board) {
  const copper = copperLayerNames(board.stack.copper);
  const planes = new Set((board.zones || []).map((z) => z.layer));
  return copper.filter((l) => l === 'F.Cu' || l === 'B.Cu' || !planes.has(l));
}

/** Preferred direction per routing layer: alternating, the top horizontal. 0: horizontal, 1: vertical. */
const preferred = (layers) => layers.map((_, i) => i % 2);

// ---------------------------------------------------------------- a binary heap of (key, value)

class Heap {
  constructor() { this.k = new Float64Array(1024); this.v = new Int32Array(1024); this.n = 0; }
  push(key, val) {
    if (this.n === this.k.length) { const k = new Float64Array(this.n * 2), v = new Int32Array(this.n * 2); k.set(this.k); v.set(this.v); this.k = k; this.v = v; }
    let i = this.n++;
    while (i > 0) { const p = (i - 1) >> 1; if (this.k[p] <= key) break; this.k[i] = this.k[p]; this.v[i] = this.v[p]; i = p; }
    this.k[i] = key; this.v[i] = val;
  }
  pop() {
    const top = this.v[0], key = this.k[--this.n], val = this.v[this.n];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= this.n) break;
      if (c + 1 < this.n && this.k[c + 1] < this.k[c]) c++;
      if (this.k[c] >= key) break;
      this.k[i] = this.k[c]; this.v[i] = this.v[c]; i = c;
    }
    this.k[i] = key; this.v[i] = val;
    return top;
  }
}

// ---------------------------------------------------------------- the lattice

/**
 * The routing grid: existing copper as each node's two nearest Nets and distances, per copper
 * layer; the Outline as a distance and inside flag per node.
 */
function buildGrid(project, board, { pitch, layers, reach }) {
  const ob = outlineBounds(board.outline || []);
  if (!ob) throw new Error('The board has no outline.');
  const x0 = ob.x0, y0 = ob.y0;
  const nx = Math.ceil((ob.x1 - x0) / pitch) + 1, ny = Math.ceil((ob.y1 - y0) / pitch) + 1, N = nx * ny;
  const copper = copperLayerNames(board.stack.copper);
  const netIds = new Map([['', 0]]);
  const netId = (n) => { const k = low(n); if (!netIds.has(k)) netIds.set(k, netIds.size); return netIds.get(k); };
  const g = { x0, y0, nx, ny, N, pitch, copper, layers, netId, netIds };
  // per copper layer: nearest Net and distance, and the second nearest
  g.n1 = copper.map(() => new Int32Array(N).fill(-1));
  g.d1 = copper.map(() => new Float32Array(N).fill(Infinity));
  g.n2 = copper.map(() => new Int32Array(N).fill(-1));
  g.d2 = copper.map(() => new Float32Array(N).fill(Infinity));
  const note = (li, c, net, d) => {
    const n1 = g.n1[li], d1 = g.d1[li], n2 = g.n2[li], d2 = g.d2[li];
    if (n1[c] === net) { if (d < d1[c]) d1[c] = d; return; }
    if (n2[c] === net) { if (d < d2[c]) { d2[c] = d; if (d < d1[c]) { n2[c] = n1[c]; d2[c] = d1[c]; n1[c] = net; d1[c] = d; } } return; }
    if (d < d1[c]) { n2[c] = n1[c]; d2[c] = d1[c]; n1[c] = net; d1[c] = d; } else if (d < d2[c]) { n2[c] = net; d2[c] = d; }
  };
  const index = copperIndex(project, board);
  g.index = index;
  for (const it of index.items) {
    const lis = [...it.layers].map((l) => copper.indexOf(l)).filter((i) => i >= 0);
    if (!lis.length) continue;
    // pads carry their own net (a pad with no net blocks everyone: id 0 never routes)
    const net = it.net ? netId(it.net) : 0;
    const b = it.box;
    const ix0 = Math.max(0, Math.floor((b.x0 - reach - x0) / pitch)), ix1 = Math.min(nx - 1, Math.ceil((b.x1 + reach - x0) / pitch));
    const iy0 = Math.max(0, Math.floor((b.y0 - reach - y0) / pitch)), iy1 = Math.min(ny - 1, Math.ceil((b.y1 + reach - y0) / pitch));
    const s = it.shape;
    for (let iy = iy0; iy <= iy1; iy++) for (let ix = ix0; ix <= ix1; ix++) {
      const p = [x0 + ix * pitch, y0 + iy * pitch];
      const d = s.type === 'capsule' ? Math.sqrt(pointSeg2(p, s.a, s.b)) - s.r : shapeDistance({ type: 'capsule', a: p, b: p, r: 0 }, s);
      if (d > reach) continue;
      const c = iy * nx + ix;
      for (const li of lis) note(li, c, net, d);
    }
  }
  // the Outline: distance to its edge, and inside or not (even-odd along each row)
  const segs = outlineSegments(board.outline);
  g.edge = new Float32Array(N).fill(Infinity);
  g.inside = new Uint8Array(N);
  for (const [a, b] of segs) {
    const ix0 = Math.max(0, Math.floor((Math.min(a[0], b[0]) - reach - x0) / pitch)), ix1 = Math.min(nx - 1, Math.ceil((Math.max(a[0], b[0]) + reach - x0) / pitch));
    const iy0 = Math.max(0, Math.floor((Math.min(a[1], b[1]) - reach - y0) / pitch)), iy1 = Math.min(ny - 1, Math.ceil((Math.max(a[1], b[1]) + reach - y0) / pitch));
    for (let iy = iy0; iy <= iy1; iy++) for (let ix = ix0; ix <= ix1; ix++) {
      const d = Math.sqrt(pointSeg2([x0 + ix * pitch, y0 + iy * pitch], a, b)), c = iy * nx + ix;
      if (d < g.edge[c]) g.edge[c] = d;
    }
  }
  for (let iy = 0; iy < ny; iy++) {
    const y = y0 + iy * pitch, xs = [];
    for (const [a, b] of segs) if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const i0 = Math.max(0, Math.ceil((xs[k] - x0) / pitch)), i1 = Math.min(nx - 1, Math.floor((xs[k + 1] - x0) / pitch));
      for (let ix = i0; ix <= i1; ix++) g.inside[iy * nx + ix] = 1;
    }
  }
  g.at = (c) => [x0 + (c % nx) * pitch, y0 + Math.floor(c / nx) * pitch];
  g.cellOf = (p) => { const ix = Math.round((p[0] - x0) / pitch), iy = Math.round((p[1] - y0) / pitch); return ix < 0 || iy < 0 || ix >= nx || iy >= ny ? -1 : iy * nx + ix; };
  return g;
}

/** Distance from node c on copper layer li to the nearest copper not of Net `net`. */
const foreign = (g, li, c, net) => (g.n1[li][c] === net ? g.d2[li][c] : g.d1[li][c]);

// ---------------------------------------------------------------- the router

/**
 * Route the Board's unrouted connections. Options:
 *   nets: Net names to route (default: every Net with unrouted connections)
 *   layers: routing layers (default routingLayers(board)); style: ROUTE_STYLES key; weights
 *   buses: false to route every net on its own (default: buses as bundles, findBuses)
 *   corridors: true to plan each bus's corridor first (experimental: see planCorridors)
 *   busSpacing: side-by-side tracks centre to centre, nm (default DEFAULT_BUS_SPACING; never under
 *     the rules' minimum: half each width plus the clearance)
 *   even: false to leave side-by-side tracks where the lattice put them (default: one pitch apart)
 *   pitch: lattice pitch, nm (default half of track width + clearance)
 *   passes: congestion passes (default 12); timeLimit: ms (default 30 000)
 *   fills: Zone fills, so a plane joins what it reaches (as the ratsnest)
 *   now: a clock (ms), for tests
 * Returns { tracks, vias, routed: [net], failed: [{ net, reason }], stats }.
 */
export function autoroute(project, board = project.board, opts = {}) {
  const now = opts.now || (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
  const t0 = now();
  const W = { ...DEFAULT_WEIGHTS, ...(ROUTE_STYLES[opts.style || DEFAULT_STYLE]?.weights || {}), ...(opts.weights || {}) };
  const layers = opts.layers || routingLayers(board);
  const rules = board.rules;
  const only = opts.nets ? new Set(opts.nets.map(low)) : null;
  const todo = netIslands(project, board, opts.fills || null, only).filter((n) => n.islands.length > 1);
  const out = { tracks: [], vias: [], routed: [], failed: [], stats: { nets: todo.length, connections: todo.reduce((s, n) => s + n.islands.length - 1, 0) } };
  if (!todo.length) return out;

  // the widest track and Via and the largest clearance set the lattice and the rasterising reach
  const spec = (net) => {
    const r = netRules(board, net);
    const c = Math.max(...PAIR_KINDS.map((k) => clearanceBetween(board, net, '', 'track', k)));
    const cv = Math.max(...PAIR_KINDS.map((k) => clearanceBetween(board, net, '', 'via', k)));
    return { width: r.trackWidth, clear: c, viaClear: cv, drill: r.viaDrill, dia: r.viaDiameter };
  };
  const specs = new Map(todo.map((n) => [n.name, spec(n.name)]));
  const all = [...specs.values()];
  const wMax = Math.max(...all.map((s) => s.width)), cMax = Math.max(...all.map((s) => Math.max(s.clear, s.viaClear)));
  const dMax = Math.max(...all.map((s) => s.dia));
  // the lattice: the finest whole fraction of the track pitch (width + clearance) at or under
  // MAX_PITCH, so parallel tracks pack at exactly their pitch and every pad has nodes on it
  const tp = all[0].width + all[0].clear;
  // (and not a fraction where a track pitch of k steps needs the safety margin: see latticeR)
  let div = Math.ceil(tp / MAX_PITCH);
  while (marginBand(div)) div++;
  const pitch = opts.pitch || Math.round(tp / div);
  const busSpacing = opts.busSpacing ?? DEFAULT_BUS_SPACING;
  const reach = dMax / 2 + cMax + 2 * pitch;
  const g = buildGrid(project, board, { pitch, layers, reach });
  const { nx, ny, N } = g;
  const L = layers.length;
  const li = layers.map((l) => g.copper.indexOf(l)); // routing layer -> copper layer index
  const pref = preferred(layers);
  const half = (pitch * pitch) / 2; // (diagonal step / 2)²
  const edgeClear = rules.edgeClearance || 0;

  // new copper: per routing layer, how many Nets' tracks or Vias crowd each node for a track
  // (`occT`) and for a Via (`occV`); per Net, what it holds (key -> count) so it can be taken out
  const occT = layers.map(() => new Uint16Array(N)), occV = layers.map(() => new Uint16Array(N));
  const hist = layers.map(() => new Float32Array(N));
  const nets = todo.map((n, i) => ({ i, name: n.name, id: g.netId(n.name), islands: n.islands, spec: specs.get(n.name), held: new Map(), paths: [], conflicts: 0, failed: null }));
  const busOrder = opts.buses === false ? [] : findBuses(nets, opts.minBus ?? 3);
  const buses = busOrder;
  for (const bus of buses) bus.forEach((n, k) => { n.bus = bus; n.prev = k ? bus[k - 1] : null; });

  // ---- legality (existing copper and the edge), per Net spec
  const legalT = (n, l, c) => {
    if (!g.inside[c]) return false;
    const s = n.spec, R = s.width / 2 + s.clear, E = s.width / 2 + edgeClear;
    return foreign(g, li[l], c, n.id) ** 2 >= R * R + half && g.edge[c] ** 2 >= E * E + half;
  };
  const legalV = (n, c) => {
    if (!g.inside[c]) return false;
    const s = n.spec, R = s.dia / 2 + s.viaClear;
    if (g.edge[c] < s.dia / 2 + edgeClear) return false;
    for (let k = 0; k < g.copper.length; k++) if (foreign(g, k, c, n.id) < R) return false;
    return true;
  };

  // ---- new copper's footprint: the nodes it crowds, for tracks and for Vias of other Nets
  const stamp = (n, l, pts, r, arr, key, sign) => {
    // every node within r of the polyline pts (one point: a disc)
    const segs = pts.length === 1 ? [[pts[0], pts[0]]] : pts.slice(1).map((p, k) => [pts[k], p]);
    const seen = new Set();
    for (const [a, b] of segs) {
      const ix0 = Math.max(0, Math.floor((Math.min(a[0], b[0]) - r - g.x0) / pitch)), ix1 = Math.min(nx - 1, Math.ceil((Math.max(a[0], b[0]) + r - g.x0) / pitch));
      const iy0 = Math.max(0, Math.floor((Math.min(a[1], b[1]) - r - g.y0) / pitch)), iy1 = Math.min(ny - 1, Math.ceil((Math.max(a[1], b[1]) + r - g.y0) / pitch));
      for (let iy = iy0; iy <= iy1; iy++) for (let ix = ix0; ix <= ix1; ix++) {
        const c = iy * nx + ix;
        if (seen.has(c)) continue;
        if (pointSeg2([g.x0 + ix * pitch, g.y0 + iy * pitch], a, b) >= r * r) continue;
        seen.add(c);
        const k = (key * L + l) * N + c;
        const h = n.held.get(k) || 0;
        if (sign > 0) { if (!h) arr[l][c]++; n.held.set(k, h + 1); } else if (h <= 1) { n.held.delete(k); arr[l][c]--; } else n.held.set(k, h - 1);
      }
    }
  };
  const grow2 = (r) => Math.sqrt(r * r + half);
  // New copper against new copper, both on the lattice: a node's check is exact unless the radius
  // is in a band where a lattice node can sit beside a diagonal step's middle, nearer than r, with
  // both of the step's ends at least r away: k = r / pitch in ((2j+1)/√2, √((j+1)² + j²)].
  const latticeR = (r) => (marginBand(r / pitch) ? grow2(r) : r);
  const holdPath = (n, path, sign) => {
    const s = n.spec;
    for (const run of path.runs) {
      stamp(n, run.l, run.pts, latticeR(s.width / 2 + s.clear + wMax / 2), occT, 0, sign);
      stamp(n, run.l, run.pts, s.width / 2 + cMax + dMax / 2, occV, 1, sign);
    }
    for (const v of path.vias) for (let l = 0; l < L; l++) {
      stamp(n, l, [v.at], latticeR(s.dia / 2 + cMax + wMax / 2), occT, 0, sign);
      stamp(n, l, [v.at], s.dia / 2 + cMax + dMax / 2, occV, 1, sign);
    }
  };
  // other Nets crowding node c on layer l for net n (its own share taken out)
  const othersT = (n, l, c) => occT[l][c] - (n.held.has((0 * L + l) * N + c) ? 1 : 0);
  const othersV = (n, l, c) => occV[l][c] - (n.held.has((1 * L + l) * N + c) ? 1 : 0);

  // ---- terminals: lattice nodes a Net's island can be entered from, each with its stub
  const index = g.index;
  const stubClear = (n, l, a, b) => !index.collisions(board, { type: 'capsule', a, b, r: n.spec.width / 2 }, layers[l], n.name).length;
  function terminals(n, island) {
    const out = []; // { s: state, stub: { p, pad: its shape when the node is on the pad } | null }
    const add = (l, c, from, pad = null) => {
      if (c < 0 || !legalT(n, l, c)) return;
      const p = g.at(c);
      if (from && (from[0] !== p[0] || from[1] !== p[1]) && !stubClear(n, l, from, p)) return;
      out.push({ s: l * N + c, stub: from ? { p: from, pad } : null });
    };
    const box = (b, f) => {
      const ix0 = Math.max(0, Math.floor((b.x0 - g.x0) / pitch)), ix1 = Math.min(nx - 1, Math.ceil((b.x1 - g.x0) / pitch));
      const iy0 = Math.max(0, Math.floor((b.y0 - g.y0) / pitch)), iy1 = Math.min(ny - 1, Math.ceil((b.y1 - g.y0) / pitch));
      for (let iy = iy0; iy <= iy1; iy++) for (let ix = ix0; ix <= ix1; ix++) f(iy * nx + ix, [g.x0 + ix * pitch, g.y0 + iy * pitch]);
    };
    for (const node of island) {
      if (node.kind === 'pad') {
        const pad = node.pad;
        for (let l = 0; l < L; l++) {
          if (!pad.layers.includes('*.Cu') && !pad.layers.includes(layers[l])) continue;
          const sh = padShape(padOnLayer(pad, layers[l]));
          const r = Math.max(...pad.size) / 2 + pitch;
          box({ x0: pad.at[0] - r, y0: pad.at[1] - r, x1: pad.at[0] + r, y1: pad.at[1] + r }, (c, p) => {
            const inPad = shapeDistance({ type: 'capsule', a: p, b: p, r: 0 }, sh) <= 0;
            if (inPad || Math.hypot(p[0] - pad.at[0], p[1] - pad.at[1]) <= pitch * 1.5) add(l, c, pad.at, inPad ? sh : null);
          });
        }
      } else if (node.kind === 'track') {
        const t = node.item, l = layers.indexOf(t.layer);
        if (l < 0 || t.mid) continue;
        const r = pitch;
        box({ x0: Math.min(t.a[0], t.b[0]) - r, y0: Math.min(t.a[1], t.b[1]) - r, x1: Math.max(t.a[0], t.b[0]) + r, y1: Math.max(t.a[1], t.b[1]) + r }, (c, p) => {
          if (pointSeg2(p, t.a, t.b) > r * r) return;
          // the stub starts on the Track's centre line, nearest the node
          const dx = t.b[0] - t.a[0], dy = t.b[1] - t.a[1], LL = dx * dx + dy * dy;
          const u = LL ? Math.max(0, Math.min(1, ((p[0] - t.a[0]) * dx + (p[1] - t.a[1]) * dy) / LL)) : 0;
          add(l, c, [Math.round(t.a[0] + u * dx), Math.round(t.a[1] + u * dy)]);
        });
      } else if (node.kind === 'via') {
        const v = node.item, r = v.diameter / 2 + pitch;
        for (let l = 0; l < L; l++) box({ x0: v.at[0] - r, y0: v.at[1] - r, x1: v.at[0] + r, y1: v.at[1] + r }, (c, p) => { if (Math.hypot(p[0] - v.at[0], p[1] - v.at[1]) <= r) add(l, c, v.at); });
      }
    }
    return out;
  }

  // ---- A*: from the tree's states to any target state
  const S = L * N;
  const gc = new Float32Array(S), from = new Int32Array(S), dirOf = new Int8Array(S), seen = new Uint32Array(S), closed = new Uint32Array(S);
  const tgt = new Uint32Array(S);
  let gen = 0;
  let pf = W.present;
  // ---- a bus net's guide: how far each node is from the route of the net before it in the bus
  // (breadth-first, in lattice steps, on the same layer, out to GR), so it can run alongside it
  const GR = Math.round(3e6 / pitch);
  const gStamp = new Uint32Array(L * N), gD = new Uint8Array(L * N), gSeed = new Int32Array(L * N), gq = new Int32Array(L * N);
  let gGen = 0;
  // each node carries its nearest guide node (breadth-first, a close approximation) and the
  // straight-line distance to it, in lattice steps (beside a 45° run as much as beside a straight one)
  function guide(n) {
    n.guide = false;
    let g0 = n.prev;
    while (g0 && !g0.paths.length) g0 = g0.prev; // the nearest routed one before it
    if (!g0) return;
    gGen++;
    let qh = 0, qt = 0;
    for (const p of g0.paths) for (const st of p.states) if (gStamp[st] !== gGen) { gStamp[st] = gGen; gD[st] = 0; gSeed[st] = st % N; gq[qt++] = st; }
    while (qh < qt) {
      const st = gq[qh++];
      if (gD[st] >= GR) continue;
      const l = (st / N) | 0, c = st % N, x = c % nx, y = (c / nx) | 0, seed = gSeed[st], sx = seed % nx, sy = (seed / nx) | 0;
      for (let k = 0; k < 8; k++) {
        const xx = x + DX[k], yy = y + DY[k];
        if (xx < 0 || yy < 0 || xx >= nx || yy >= ny) continue;
        const ss = l * N + yy * nx + xx;
        const d = Math.min(255, Math.round(Math.hypot(xx - sx, yy - sy)));
        if (gStamp[ss] === gGen) { if (d < gD[ss]) { gD[ss] = d; gSeed[ss] = seed; } continue; }
        gStamp[ss] = gGen; gD[ss] = d; gSeed[ss] = seed; gq[qt++] = ss;
      }
    }
    // the band one track pitch out from its centre line (Chebyshev steps)
    // the first lane it may take, and no nearer than the bus spacing
    n.hugK = Math.max(1, Math.ceil(latticeR(n.spec.width / 2 + n.spec.clear + wMax / 2) / pitch - 1e-9), Math.ceil(busSpacing / pitch - 1e-9));
    // its Vias too: a Via beside one of them (a row of Vias, the bus changing layer together) costs less
    n.guideVias = g0.paths.flatMap((p) => p.vias.map((v) => g.cellOf(v.at)));
    n.viaBand = [Math.round((n.spec.dia + n.spec.viaClear) / pitch), Math.round((2 * n.spec.dia + 2 * n.spec.viaClear) / pitch)];
    n.guide = true;
  }
  // a bus net's step: cheaper one track pitch beside its guide, dearer the further away
  const guideFactor = (n, l, c) => {
    const gs = l * N + c, dd = gStamp[gs] === gGen ? gD[gs] : GR;
    return dd === n.hugK ? 1 - W.hug : dd > n.hugK ? 1 + W.stray * Math.min(1, (dd - n.hugK) / GR) : 1;
  };
  const stepCost = (n, l, c, d, prevDir, len) => {
    let k = len;
    if (W.wrongWay || W.diagonal) {
      if (d % 2) k += W.diagonal * len;
      else if ((d % 4 === 0 ? 0 : 1) !== pref[l]) k += W.wrongWay * len;
    }
    if (prevDir >= 0 && prevDir !== d) {
      const turn = Math.min((d - prevDir + 8) % 8, (prevDir - d + 8) % 8);
      if (turn === 1) k += W.bend45; else if (turn === 2) k += W.bend90; else return Infinity; // no acute turns
    }
    if (n.guide) k *= guideFactor(n, l, c);
    // corridors: a bus net keeps to its own, other nets keep out of them (crossing is cheap)
    if (n.band) { if (!n.band[l * N + c]) k *= 1 + W.corridor; } else if (resv && resv[l * N + c]) k *= 1 + W.reserve;
    const o = othersT(n, l, c);
    if (o > 0 && pf === Infinity) return Infinity;
    return k * (1 + W.history * hist[l][c]) * (1 + (o > 0 ? pf * o : 0));
  };
  function search(n, sources, targets, box, maxNodes) {
    gen++;
    const heap = new Heap();
    for (const t of targets) tgt[t.s] = gen;
    // the heuristic: octile distance to the targets' box (and a Via if no target on this layer)
    let tx0 = Infinity, ty0 = Infinity, tx1 = -Infinity, ty1 = -Infinity;
    const tl = new Set();
    for (const t of targets) { const c = t.s % N, x = c % nx, y = (c / nx) | 0; tx0 = Math.min(tx0, x); tx1 = Math.max(tx1, x); ty0 = Math.min(ty0, y); ty1 = Math.max(ty1, y); tl.add((t.s / N) | 0); }
    // a bus net's steps beside its guide cost less: the estimate must not count more than that
    const hs = W.greed * (n.guide ? 1 - W.hug : 1);
    const h = (s) => {
      const c = s % N, x = c % nx, y = (c / nx) | 0;
      const dx = x < tx0 ? tx0 - x : x > tx1 ? x - tx1 : 0, dy = y < ty0 ? ty0 - y : y > ty1 ? y - ty1 : 0;
      return hs * (Math.max(dx, dy) + (SQ2 - 1) * Math.min(dx, dy)) + (tl.has((s / N) | 0) ? 0 : W.via * (n.guide ? 1 - W.hug : 1));
    };
    for (const src of sources) {
      if (seen[src.s] === gen && gc[src.s] <= 0) continue;
      seen[src.s] = gen; gc[src.s] = 0; from[src.s] = -1; dirOf[src.s] = -1;
      heap.push(h(src.s), src.s);
    }
    let expanded = 0;
    while (heap.n) {
      const s = heap.pop();
      if (closed[s] === gen) continue;
      closed[s] = gen;
      if (tgt[s] === gen) return s;
      if (++expanded > maxNodes) return -2;
      const l = (s / N) | 0, c = s % N, x = c % nx, y = (c / nx) | 0, gs = gc[s], pd = dirOf[s];
      for (let d = 0; d < 8; d++) {
        const xx = x + DX[d], yy = y + DY[d];
        if (xx < box.x0 || yy < box.y0 || xx > box.x1 || yy > box.y1) continue;
        const cc = yy * nx + xx, ss = l * N + cc;
        if (closed[ss] === gen || !legalT(n, l, cc)) continue;
        const k = stepCost(n, l, cc, d, pd, d % 2 ? SQ2 : 1);
        if (k === Infinity) continue;
        const ng = gs + k;
        if (seen[ss] !== gen || ng < gc[ss]) { seen[ss] = gen; gc[ss] = ng; from[ss] = s; dirOf[ss] = d; heap.push(ng + h(ss), ss); }
      }
      // a Via to the other routing layers
      if (L > 1 && legalV(n, c)) {
        let o = 0;
        for (let k = 0; k < L; k++) o += othersV(n, k, c);
        if (o > 0 && pf === Infinity) continue;
        let vc = W.via * (1 + (o > 0 ? pf * o : 0));
        if (n.guide) {
          let best = Infinity;
          for (const gv of n.guideVias) best = Math.min(best, Math.max(Math.abs((gv % nx) - x), Math.abs(((gv / nx) | 0) - y)));
          vc *= best >= n.viaBand[0] - 1 && best <= n.viaBand[1] ? 1 - W.hug : 1 + W.stray;
        }
        for (let k = 0; k < L; k++) {
          if (k === l) continue;
          const ss = k * N + c;
          if (closed[ss] === gen || !legalT(n, k, c)) continue;
          const ng = gs + vc;
          if (seen[ss] !== gen || ng < gc[ss]) { seen[ss] = gen; gc[ss] = ng; from[ss] = s; dirOf[ss] = -1; heap.push(ng + h(ss), ss); }
        }
      }
    }
    return -1;
  }

  // ---- a found path as runs of lattice nodes per layer and Vias, with the stubs at its ends
  function toPath(n, end, srcStub, tgtStub) {
    const states = [];
    for (let s = end; s >= 0; s = from[s]) states.push(s);
    states.reverse();
    const runs = [], vias = [];
    let run = null;
    for (const s of states) {
      const l = (s / N) | 0, c = s % N;
      if (!run || run.l !== l) {
        if (run) vias.push({ at: g.at(c) });
        run = { l, cells: [c], head: null, tail: null };
        runs.push(run);
      } else run.cells.push(c);
    }
    runs[0].head = srcStub.get(states[0]) || null;
    runs[runs.length - 1].tail = tgtStub.get(end) || null;
    const path = { runs, vias, states };
    for (const r of runs) shapeRun(n, r);
    return path;
  }

  // a run's points: its corners, and how it meets the copper at each end. On a pad the track keeps
  // its own direction to the point level with the pad's centre (a neat entry, not a crooked stub).
  function shapeRun(n, r) {
    const pts = straight(r.cells.map(g.at));
    const meet = (stub, atStart) => {
      if (!stub) return;
      const k = atStart ? 0 : pts.length - 1, k2 = atStart ? 1 : pts.length - 2;
      if (stub.pad && pts.length > 1) {
        const a = pts[k], b = pts[k2], dx = b[0] - a[0], dy = b[1] - a[1];
        const t = ((stub.p[0] - a[0]) * dx + (stub.p[1] - a[1]) * dy) / (dx * dx + dy * dy);
        const foot = [Math.round(a[0] + t * dx), Math.round(a[1] + t * dy)];
        if (t < 1 && shapeDistance({ type: 'capsule', a: foot, b: foot, r: 0 }, stub.pad) <= 0 && (t >= 0 || stubClear(n, r.l, foot, a))) { pts[k] = foot; return; }
      }
      if (atStart) pts.unshift(stub.p); else pts.push(stub.p);
    };
    meet(r.head, true); meet(r.tail, false);
    r.pts = straight(pts);
  }

  // ---- clean-up: pull each run straight. From each corner, the farthest later corner that a
  // straight line or one 45° elbow reaches over legal, uncrowded nodes replaces the corners between
  // (no sharper than 90° where it joins on): jogs and staircases go, runs come out long and straight.
  const dirOfStep = (c1, c2) => { const dx = Math.sign((c2 % nx) - (c1 % nx)), dy = Math.sign(((c2 / nx) | 0) - ((c1 / nx) | 0)); for (let d = 0; d < 8; d++) if (DX[d] === dx && DY[d] === dy) return d; return -1; };
  const turnOf = (a, b) => (a < 0 || b < 0 ? 0 : Math.min((a - b + 8) % 8, (b - a + 8) % 8));
  const walk = (n, l, c, d, k, out) => {
    for (let i = 0; i < k; i++) {
      const x = (c % nx) + DX[d], y = ((c / nx) | 0) + DY[d];
      if (x < 0 || y < 0 || x >= nx || y >= ny) return -1;
      c = y * nx + x;
      if (!legalT(n, l, c) || othersT(n, l, c) > 0) return -1;
      out.push(c);
    }
    return c;
  };
  // the cells from c1 (not included) to c2 by a straight line or an elbow, or null
  function link(n, l, c1, c2, dIn, dOut) {
    const dx = (c2 % nx) - (c1 % nx), dy = ((c2 / nx) | 0) - ((c1 / nx) | 0);
    const ax = Math.abs(dx), ay = Math.abs(dy), sx = Math.sign(dx), sy = Math.sign(dy);
    const dir = (x, y) => { for (let d = 0; d < 8; d++) if (DX[d] === x && DY[d] === y) return d; return -1; };
    const legs = [];
    if (!dx || !dy || ax === ay) legs.push([[dir(sx, sy), Math.max(ax, ay)]]);
    else {
      const diag = [dir(sx, sy), Math.min(ax, ay)], st = ax > ay ? [dir(sx, 0), ax - ay] : [dir(0, sy), ay - ax];
      legs.push([diag, st], [st, diag]);
      // keep on in the direction it came in, or the one it leaves by
      if (legs[1][0][0] === dIn || legs[0][1][0] === dOut) legs.reverse();
    }
    for (const option of legs) {
      if (turnOf(dIn, option[0][0]) > 2 || turnOf(option[option.length - 1][0], dOut) > 2) continue;
      const out = [];
      let c = c1;
      for (const [d, k] of option) { c = walk(n, l, c, d, k, out); if (c < 0) break; }
      if (c === c2) return out;
    }
    return null;
  }
  // what a stretch of a run costs by the weights alone (no congestion)
  function runCost(n, l, c0, cs, dIn, dOut) {
    let k = 0, prev = c0, pd = dIn;
    for (const c of cs) {
      const d = dirOfStep(prev, c), len = d % 2 ? SQ2 : 1;
      let step = len;
      if (d % 2) step += W.diagonal * len; else if ((d % 4 === 0 ? 0 : 1) !== pref[l]) step += W.wrongWay * len;
      k += n.guide ? step * guideFactor(n, l, c) : step;
      const t = turnOf(pd, d);
      if (t === 1) k += W.bend45; else if (t === 2) k += W.bend90;
      pd = d; prev = c;
    }
    const t = turnOf(pd, dOut);
    return k + (t === 1 ? W.bend45 : t === 2 ? W.bend90 : 0);
  }
  function tidyRun(n, r) {
    const cells = r.cells;
    if (cells.length < 3) return;
    const corner = [0];
    for (let i = 1; i < cells.length - 1; i++) if (dirOfStep(cells[i - 1], cells[i]) !== dirOfStep(cells[i], cells[i + 1])) corner.push(i);
    corner.push(cells.length - 1);
    const out = [cells[0]];
    let i = 0, dIn = -1;
    while (i < corner.length - 1) {
      let next = i + 1, via = cells.slice(corner[i] + 1, corner[i + 1] + 1);
      for (let j = corner.length - 1; j > i + 1; j--) {
        const cj = corner[j], dOut = cj + 1 < cells.length ? dirOfStep(cells[cj], cells[cj + 1]) : -1;
        const cs = link(n, r.l, cells[corner[i]], cells[cj], dIn, dOut);
        // only when it costs no more by the style's weights (direction, diagonals, bends)
        if (cs && runCost(n, r.l, cells[corner[i]], cs, dIn, dOut) <= runCost(n, r.l, cells[corner[i]], cells.slice(corner[i] + 1, cj + 1), dIn, dOut) + 1e-6) { next = j; via = cs; break; }
      }
      out.push(...via);
      dIn = dirOfStep(out[out.length - 2], out[out.length - 1]);
      i = next;
    }
    r.cells = out;
  }
  function tidy(n) {
    guide(n); // a bus net stays beside the one before it
    for (const p of n.paths) {
      holdPath(n, p, -1);
      for (const r of p.runs) { tidyRun(n, r); tidyRun(n, r); shapeRun(n, r); }
      p.states = p.runs.flatMap((r) => r.cells.map((c) => r.l * N + c));
      holdPath(n, p, +1);
    }
    n.guide = false;
  }

  // ---- route one Net: grow its tree island by island
  function routeNet(n, maxNodes) {
    n.paths = []; n.failed = null;
    guide(n);
    const islands = n.islands.map((isl) => terminals(n, isl));
    const empty = islands.findIndex((t) => !t.length);
    if (empty >= 0) { n.failed = `no room to start from ${describe(n.islands[empty])}`; return; }
    const inTree = new Set([0]);
    let sources = islands[0].slice();
    while (inTree.size < islands.length) {
      const targets = [], owner = new Map();
      islands.forEach((t, k) => { if (!inTree.has(k)) for (const x of t) { targets.push(x); owner.set(x.s, k); } });
      const srcStub = new Map(sources.map((x) => [x.s, x.stub])), tgtStub = new Map(targets.map((x) => [x.s, x.stub]));
      // search near the connection first, then the whole board
      const bb = bounds([...sources, ...targets]);
      let end = -1;
      for (const m of [Math.round(4e6 / pitch), Math.max(nx, ny)]) {
        end = search(n, sources, targets, { x0: Math.max(0, bb.x0 - m), y0: Math.max(0, bb.y0 - m), x1: Math.min(nx - 1, bb.x1 + m), y1: Math.min(ny - 1, bb.y1 + m) }, maxNodes);
        if (end >= 0 || m >= Math.max(nx, ny)) break;
      }
      if (end < 0 && opts.debug) opts.debug({ net: n.name, end, islands: n.islands.map((isl, k) => ({ k, inTree: inTree.has(k), terms: islands[k].length, what: isl.map((x) => x.kind + (x.pad ? ':' + describe([x]) : x.item ? ':' + (x.item.layer || 'via') + ' ' + (x.pts || []).map((q) => q.map((v) => (v / 1e6).toFixed(2)).join(',')).join(' ') : '')).join(' | ') })) });
      if (end < 0) { n.failed = `${end === -2 ? 'search too big: gave up on' : 'no way found to'} ${describe(n.islands[[...owner.values()].find((k) => !inTree.has(k))])}`; break; }
      const path = toPath(n, end, srcStub, tgtStub);
      n.paths.push(path);
      holdPath(n, path, +1);
      const k = owner.get(end);
      inTree.add(k);
      // the tree grows: the path's nodes (no stub needed) and the joined island
      sources = sources.concat(path.states.map((s) => ({ s, stub: null })), islands[k]);
    }
  }
  const unroute = (n) => { for (const p of n.paths) holdPath(n, p, -1); n.paths = []; };
  const conflicts = (n, remember = true) => {
    let k = 0;
    for (const p of n.paths) for (const s of p.states) { const l = (s / N) | 0, c = s % N; if (othersT(n, l, c) > 0) { k++; if (remember) hist[l][c] += 1; } }
    return k;
  };
  const describe = (island) => { const p = island.find((x) => x.kind === 'pad'); return p ? `${project.components?.[p.bf?.componentId]?.ref || 'pad'}.${p.pad.number}` : 'its copper'; };
  function bounds(list) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const { s } of list) { const c = s % N, x = c % nx, y = (c / nx) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    return { x0, y0, x1, y1 };
  }

  // ---- bus corridors (#136): before any detailed routing, plan where each bus runs as a whole, on
  // a coarse map (cells of CS), so it goes through a gap it fits and the buses don't take each
  // other's room. A bus needs width for all its tracks (its nets × the bus spacing). Biggest first:
  // A* from its pins on one part to its pins on each other part (a tree, as a net's), where a cell
  // with less free width round it than half the bus's costs more the less there is, a step against
  // the layer's direction or a bend costs as for a track, and changing layer (the whole bus, a row
  // of Vias) costs a lot. Each planned corridor is then taken out of the free width for the next.
  // Detailed routing: the bus's first net pays more outside its corridor (and the room round its
  // pins, to fan out; the bus's other nets follow it), other nets pay a little more inside any
  // corridor. Experimental (opts.corridors): on toyotune_3s it helps some regions and not others.
  function planCorridors() {
    const CS = opts.corridorCell ?? 250_000, f = CS / pitch;
    const cx = Math.ceil((nx - 1) / f) + 1, cy = Math.ceil((ny - 1) / f) + 1, M = cx * cy;
    const fineOf = (c) => { const x = Math.min(nx - 1, Math.round((c % cx) * f)), y = Math.min(ny - 1, Math.round(((c / cx) | 0) * f)); return y * nx + x; };
    const wMin = Math.min(...nets.map((m) => m.spec.width)), cMin = Math.min(...nets.map((m) => m.spec.clear));
    // blocked: off the board, or no room for a track past existing copper (any net's)
    const blocked = layers.map((_, l) => {
      const b = new Uint8Array(M);
      for (let c = 0; c < M; c++) { const fc = fineOf(c); b[c] = !g.inside[fc] || g.d1[li[l]][fc] < wMin / 2 + cMin || g.edge[fc] < wMin / 2 + edgeClear ? 1 : 0; }
      return b;
    });
    // free width round each cell (its distance to the nearest blocked cell, in cells): chamfer
    const clearOf = (b) => {
      const d = new Float32Array(M).fill(1e9), D = SQ2;
      for (let c = 0; c < M; c++) if (b[c]) d[c] = 0;
      for (let y = 0; y < cy; y++) for (let x = 0; x < cx; x++) {
        const c = y * cx + x;
        if (x > 0) d[c] = Math.min(d[c], d[c - 1] + 1);
        if (y > 0) { d[c] = Math.min(d[c], d[c - cx] + 1); if (x > 0) d[c] = Math.min(d[c], d[c - cx - 1] + D); if (x < cx - 1) d[c] = Math.min(d[c], d[c - cx + 1] + D); }
      }
      for (let y = cy - 1; y >= 0; y--) for (let x = cx - 1; x >= 0; x--) {
        const c = y * cx + x;
        if (x < cx - 1) d[c] = Math.min(d[c], d[c + 1] + 1);
        if (y < cy - 1) { d[c] = Math.min(d[c], d[c + cx] + 1); if (x < cx - 1) d[c] = Math.min(d[c], d[c + cx + 1] + D); if (x > 0) d[c] = Math.min(d[c], d[c + cx - 1] + D); }
      }
      return d;
    };
    let clr = blocked.map(clearOf);
    const S2 = L * M, gc2 = new Float32Array(S2), from2 = new Int32Array(S2), dir2 = new Int8Array(S2), seen2 = new Uint32Array(S2), closed2 = new Uint32Array(S2), tgt2 = new Uint32Array(S2);
    let gen2 = 0;
    const cellAt = (pt) => { const x = Math.round((pt[0] - g.x0) / CS), y = Math.round((pt[1] - g.y0) / CS); return x < 0 || y < 0 || x >= cx || y >= cy ? -1 : y * cx + x; };
    const ptOf = (c) => [g.x0 + (c % cx) * CS, g.y0 + ((c / cx) | 0) * CS];
    const out = [];
    for (const bus of [...buses].sort((a, b) => b.length - a.length)) {
      const sp = Math.max(busSpacing, ...bus.map((m) => m.spec.width + m.spec.clear));
      const half = (bus.length * sp) / 2 / CS; // the free width it wants each side of its centre line, in cells
      // its pins, by part: each part a group, on the layers its pads are on
      const groups = new Map();
      for (const m of bus) for (const isl of m.islands) for (const x of isl) {
        if (x.kind !== 'pad') continue;
        const key = x.bf?.componentId || x.bf?.id;
        if (!groups.has(key)) groups.set(key, { pads: [] });
        groups.get(key).pads.push(x.pad);
      }
      const gl = [...groups.values()].filter((gp) => gp.pads.length >= 2);
      if (gl.length < 2) continue;
      // each group's cell: the middle of its pins (the bus spreads either side of its centre line),
      // on the layers its pads are on
      const cellsOf = (gp) => {
        const mx = gp.pads.reduce((a, q) => a + q.at[0], 0) / gp.pads.length, my = gp.pads.reduce((a, q) => a + q.at[1], 0) / gp.pads.length;
        const c = cellAt([mx, my]);
        if (c < 0) return [];
        return layers.map((ly, l) => (gp.pads.some((pad) => pad.layers.includes('*.Cu') || pad.layers.includes(ly)) ? l * M + c : -1)).filter((x) => x >= 0);
      };
      const tCells = gl.map(cellsOf);
      if (tCells.some((t) => !t.length)) continue;
      const step = (l, c, d, pd, len) => {
        let k = len;
        if (d % 2) k += W.diagonal * len; else if ((d % 4 === 0 ? 0 : 1) !== pref[l]) k += W.wrongWay * len;
        if (pd >= 0 && pd !== d) { const t = Math.min((d - pd + 8) % 8, (pd - d + 8) % 8); if (t === 1) k += W.bend45 * 0.5; else if (t === 2) k += W.bend90 * 0.5; else return Infinity; }
        const lack = Math.max(0, half - clr[l][c]);
        return k * (1 + 6 * lack / Math.max(1, half));
      };
      const inTree = new Set([0]);
      let sources = tCells[0].slice();
      const path = [];
      while (inTree.size < gl.length) {
        gen2++;
        const owner = new Map();
        gl.forEach((_, k) => { if (!inTree.has(k)) for (const s2 of tCells[k]) { tgt2[s2] = gen2; owner.set(s2, k); } });
        let tx0 = Infinity, ty0 = Infinity, tx1 = -Infinity, ty1 = -Infinity;
        for (const s2 of owner.keys()) { const c = s2 % M, x = c % cx, y = (c / cx) | 0; tx0 = Math.min(tx0, x); tx1 = Math.max(tx1, x); ty0 = Math.min(ty0, y); ty1 = Math.max(ty1, y); }
        const h = (s2) => { const c = s2 % M, x = c % cx, y = (c / cx) | 0; const dx = x < tx0 ? tx0 - x : x > tx1 ? x - tx1 : 0, dy = y < ty0 ? ty0 - y : y > ty1 ? y - ty1 : 0; return Math.max(dx, dy) + (SQ2 - 1) * Math.min(dx, dy); };
        const heap = new Heap();
        for (const s2 of sources) { seen2[s2] = gen2; gc2[s2] = 0; from2[s2] = -1; dir2[s2] = -1; heap.push(h(s2), s2); }
        let end = -1;
        while (heap.n) {
          const s2 = heap.pop();
          if (closed2[s2] === gen2) continue;
          closed2[s2] = gen2;
          if (tgt2[s2] === gen2) { end = s2; break; }
          const l = (s2 / M) | 0, c = s2 % M, x = c % cx, y = (c / cx) | 0;
          for (let d = 0; d < 8; d++) {
            const xx = x + DX[d], yy = y + DY[d];
            if (xx < 0 || yy < 0 || xx >= cx || yy >= cy) continue;
            const cc = yy * cx + xx, ss = l * M + cc;
            if (closed2[ss] === gen2) continue;
            const k = step(l, cc, d, dir2[s2], d % 2 ? SQ2 : 1);
            if (k === Infinity) continue;
            const ng = gc2[s2] + k;
            if (seen2[ss] !== gen2 || ng < gc2[ss]) { seen2[ss] = gen2; gc2[ss] = ng; from2[ss] = s2; dir2[ss] = d; heap.push(ng + h(ss), ss); }
          }
          // the whole bus to the other layer: a row of Vias, so dear, and room for it on both
          for (let k2 = 0; k2 < L; k2++) {
            if (k2 === l) continue;
            const ss = k2 * M + c;
            if (closed2[ss] === gen2) continue;
            const ng = gc2[s2] + (W.via * bus.length * pitch) / CS * (1 + 6 * Math.max(0, half - Math.min(clr[l][c], clr[k2][c])) / Math.max(1, half));
            if (seen2[ss] !== gen2 || ng < gc2[ss]) { seen2[ss] = gen2; gc2[ss] = ng; from2[ss] = s2; dir2[ss] = -1; heap.push(ng + h(ss), ss); }
          }
        }
        if (end < 0) break;
        const seg = [];
        for (let s2 = end; s2 >= 0; s2 = from2[s2]) seg.push(s2);
        path.push(...seg);
        inTree.add(owner.get(end));
        sources = sources.concat(seg, tCells[owner.get(end)]);
      }
      if (!path.length) continue;
      // the corridor on the fine lattice: within half the bus's width of its centre line, and
      // round its own pins (to fan out); and taken out of the free width for the next bus
      const band = new Uint8Array(L * N), R = half * CS + sp, Rf = opts.fanout ?? 1_500_000; // a spacing's slack each side
      const disc = (l, pt, r) => {
        const ix0 = Math.max(0, Math.floor((pt[0] - r - g.x0) / pitch)), ix1 = Math.min(nx - 1, Math.ceil((pt[0] + r - g.x0) / pitch));
        const iy0 = Math.max(0, Math.floor((pt[1] - r - g.y0) / pitch)), iy1 = Math.min(ny - 1, Math.ceil((pt[1] + r - g.y0) / pitch));
        for (let iy = iy0; iy <= iy1; iy++) for (let ix = ix0; ix <= ix1; ix++) if ((g.x0 + ix * pitch - pt[0]) ** 2 + (g.y0 + iy * pitch - pt[1]) ** 2 <= r * r) band[l * N + iy * nx + ix] = 1;
      };
      for (const s2 of path) disc((s2 / M) | 0, ptOf(s2 % M), R + pitch);
      for (const gp of gl) for (const pad of gp.pads) for (let l = 0; l < L; l++) if (pad.layers.includes('*.Cu') || pad.layers.includes(layers[l])) disc(l, pad.at, Rf);
      for (let i = 0; i < L * N; i++) if (band[i] && resv[i] < 255) resv[i]++;
      if (bus[0]) bus[0].band = band; // the bus's first net keeps to it; the rest follow that one
      for (const s2 of path) {
        const l = (s2 / M) | 0, c = s2 % M, x = c % cx, y = (c / cx) | 0, r = Math.ceil(half);
        for (let yy = Math.max(0, y - r); yy <= Math.min(cy - 1, y + r); yy++) for (let xx = Math.max(0, x - r); xx <= Math.min(cx - 1, x + r); xx++) if ((xx - x) ** 2 + (yy - y) ** 2 <= half * half) blocked[l][yy * cx + xx] = 1;
      }
      clr = blocked.map(clearOf);
      out.push({ nets: bus.map((m) => m.name), width: Math.round(2 * R), path: path.map((s2) => [...ptOf(s2 % M), layers[(s2 / M) | 0]]) });
    }
    // a net's own pins are never "in someone else's corridor" for it: its band keeps the reservation off
    log(`planned ${out.length} bus corridor${out.length === 1 ? '' : 's'}`);
    return out;
  }

  // ---- negotiated congestion: route everything, then re-route the Nets that crowd each other
  const timeLimit = opts.timeLimit ?? 30_000, passes = opts.passes ?? 12;
  const maxNodes = opts.maxNodes ?? Math.round(400_000 * (152_400 / pitch) ** 2);
  const span = (n) => { const ps = n.islands.flat().flatMap((x) => x.pts); const xs = ps.map((p) => p[0]), ys = ps.map((p) => p[1]); return Math.max(...xs) - Math.min(...xs) + Math.max(...ys) - Math.min(...ys); };
  // the order: each bus as one unit, in its pins' order, buses first (they need the most room
  // together), then the other nets shortest first
  const units = [...buses, ...nets.filter((n) => !n.bus).sort((a, b) => span(a) - span(b)).map((n) => [n])];
  const log = opts.log || (() => {});
  if (buses.length) log(`buses: ${buses.map((b) => `${b.length} (${b[0].name}…${b[b.length - 1].name})`).join(', ')}`);
  const resv = !opts.corridors || !buses.length ? null : new Uint8Array(L * N);
  const corridors = resv ? planCorridors() : [];
  let pass = 0, best = Infinity;
  for (; pass < passes; pass++) {
    // every Net again (those not in the way can move aside too), the crowded ones first
    const crowd = (u) => u.some((n) => n.conflicts > 0);
    const list = (pass ? units.slice().sort((a, b) => crowd(b) - crowd(a)) : units).flat();
    for (const n of list) { unroute(n); routeNet(n, maxNodes); if (now() - t0 > timeLimit) break; }
    const crowded = nets.filter((n) => (n.conflicts = conflicts(n)) > 0);
    const total = crowded.reduce((s, n) => s + n.conflicts, 0);
    log(`pass ${pass + 1}: ${crowded.length} nets crowded (${total} nodes), failed: ${nets.filter((n) => n.failed).map((n) => n.name).join(', ') || 'none'}, ${Math.round(now() - t0)} ms`);
    if (!crowded.length || now() - t0 > timeLimit) break;
    best = Math.min(best, total);
    pf *= W.presentGrowth;
  }
  out.stats.passes = pass + 1;
  // still crowding: each crowded Net (most crowded first) routed again with the others' copper as
  // a wall, keeping the part of it that fits; that clears its crowding of the others too
  pf = Infinity;
  const crowdedNow = (n) => conflicts(n, false) > 0;
  for (const n of nets.filter((m) => m.paths.length && crowdedNow(m)).sort((a, b) => b.conflicts - a.conflicts)) {
    n.guide = false;
    if (!crowdedNow(n)) continue;
    unroute(n);
    routeNet(n, maxNodes);
    if (n.failed) n.failed = `no room: ${n.failed}`;
    log(`${n.failed ? 'partly routed' : 'rerouted'} ${n.name} round the others`);
  }

  for (const n of nets) if (n.paths.length) tidy(n);
  for (const n of nets) if (n.paths.length) tidy(n);
  // a capsule's clearance from the board edge (the lattice kept it, a move must too)
  const edgeSegs = outlineSegments(board.outline);
  const edgeOk = (p, q, w) => edgeSegs.every(([a, b]) => segDist(p, q, a, b) >= w + edgeClear);
  const SQUEEZE = opts.squeeze ?? 1_500_000, JOG_MIN = 2_000_000, NECK_MAX = 300_000; // necking round an obstacle: small closings only
  // where a branch of the net starts or ends on a path (a joint): segments through one stay put
  const joints = (n) => n.paths.flatMap((p) => [p.runs[0].pts[0], p.runs[p.runs.length - 1].pts.at(-1)]);
  const near = (q, a, b, r) => pointSeg2(q, a, b) <= r * r;
  // a changed segment keeps its direction (parallel, the same way round, to within rounding) and some length
  const sameWay = (p, q, p2, q2) => {
    const ux = q[0] - p[0], uy = q[1] - p[1], vx = q2[0] - p2[0], vy = q2[1] - p2[1], L = Math.hypot(ux, uy), M = Math.hypot(vx, vy);
    return M > 1000 && ux * vx + uy * vy > 0 && Math.abs(ux * vy - uy * vx) / L <= 2;
  };
  const DIRS = [[1, 0], [0, 1], [SQ2 / 2, SQ2 / 2], [SQ2 / 2, -SQ2 / 2]];
  const octi = (p, q) => { const dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy); return L > 0 && DIRS.some(([x, y]) => Math.abs(dx * y - dy * x) <= 2); };
  const turnOk = (p, q, r2) => (q[0] - p[0]) * (r2[0] - q[0]) + (q[1] - p[1]) * (r2[1] - q[1]) >= -1; // no sharper than 90°

  // ---- even spacing (in exact coordinates, off the lattice: on the lattice a straight run and a
  // 45° one beside the same neighbour can't both be at exactly one pitch). Segments that run
  // alongside a neighbour move to exactly one track pitch from it, on the side they are, their
  // corners re-made where the lines now meet; a move that would come too close to any copper, or
  // turn a segment round, isn't made
  // the board's own copper (it doesn't change here) and the new copper (rebuilt: it's small), as one
  let fixedIdx = null;
  function exactIndex() {
    fixedIdx ||= copperIndex(project, board);
    const idx = new CopperIndex();
    for (const m of nets) for (const p of m.paths) {
      for (const r of p.runs) for (let k = 1; k < r.pts.length; k++) idx.add({ kind: 'track', id: `${m.name}:${k}`, net: m.name, layers: new Set([layers[r.l]]), shape: { type: 'capsule', a: r.pts[k - 1], b: r.pts[k], r: m.spec.width / 2 } });
      for (const v of p.vias) idx.add({ kind: 'via', id: `${m.name}:v`, net: m.name, layers: new Set(g.copper), shape: { type: 'capsule', a: v.at, b: v.at, r: m.spec.dia / 2 } });
    }
    return { collisions: (...a) => [...fixedIdx.collisions(...a), ...idx.collisions(...a)] };
  }

  // every routed net in turn (the buses first, each in its order), against those done before it:
  // a bus net's run beside its neighbour moves to exactly one pitch from it; any other run that
  // is nearer than two pitches (too near for a track between) does too, so side-by-side tracks are evenly spaced everywhere
  function evenAll() {
    const order = [...buses.flat(), ...nets.filter((m) => !m.bus)].filter((n) => n.paths.length);
    // round one: each net against those done before it (buses in order, so a bus spaces out from
    // its first net); round two: against all, so bundles settle against each other
    for (let round = 0; round < 2; round++) {
      const done = [];
      for (const n of order) {
        const others = round ? order.filter((m) => m !== n) : done;
        if (others.length) {
          // the spacing: the bus spacing, or the rules' minimum where that's more. A run closes up
          // to its nearest neighbour from up to SQUEEZE away (a bus net from three spacings, if more)
          const guides = others.flatMap((m) => {
            const min = n.spec.width / 2 + n.spec.clear + m.spec.width / 2, gap = Math.max(min, busSpacing) + 5;
            const far = Math.max(SQUEEZE, n.bus ? gap * 3 : 0);
            return m.paths.flatMap((p) => p.runs.flatMap((r) => r.pts.slice(1).map((b, k) => ({ l: r.l, a: r.pts[k], b, gap, far }))));
          });
          const idx = exactIndex();
          let moved = 0;
          for (const p of n.paths) for (let ri = 0; ri < p.runs.length; ri++) for (let pass = 0; pass < 2; pass++) moved += evenRun(n, p, ri, guides, idx);
          if (moved) n.evened = (n.evened || 0) + moved;
        }
        done.push(n);
      }
    }
  }
  // segment k of run ri of path p moves to its nearest guide's spacing. An end that is a corner
  // moves to where the lines now meet. An end at a Via takes the Via along (the run on the other
  // layer following it); where the Via can't move, or the end is a pad, the end stays and the run
  // jogs at 45° from it onto the new line, as a bus leaves its Vias and pads by hand.
  function evenRun(n, p, ri, guides, idx) {
    const r = p.runs[ri], w = n.spec.width / 2, js = joints(n);
    let moved = 0;
    for (let k = 0; k + 1 < r.pts.length; k++) {
      const pts = r.pts; // a move replaces the run's points (and maybe the next run's)
      const a = pts[k], b = pts[k + 1], ux = b[0] - a[0], uy = b[1] - a[1], len = Math.hypot(ux, uy);
      if (len < 1 || !octi(a, b)) continue;
      const atS = k === 0, atE = k + 2 === pts.length;
      const startVia = atS && ri > 0, endVia = atE && ri + 1 < p.runs.length;
      // a joint of a branch on it (other than at an end it shares with its neighbours)
      if (js.some((q) => near(q, a, b, w) && !(q[0] === a[0] && q[1] === a[1] && !atS) && !(q[0] === b[0] && q[1] === b[1] && !atE))) continue;
      const tx = ux / len, ty = uy / len, nxv = -ty, nyv = tx;
      let best = null;
      for (const gs of guides) {
        if (gs.l !== r.l) continue;
        const gx = gs.b[0] - gs.a[0], gy = gs.b[1] - gs.a[1], gl = Math.hypot(gx, gy);
        if (gl < 1 || Math.abs(tx * gy - ty * gx) / gl > 1e-3) continue;
        const d = (a[0] - gs.a[0]) * nxv + (a[1] - gs.a[1]) * nyv; // signed offset of this line from the guide's
        if (Math.abs(d) < gs.gap * 0.5 || Math.abs(d) > gs.far) continue;
        const p0 = (gs.a[0] - a[0]) * tx + (gs.a[1] - a[1]) * ty, p1 = (gs.b[0] - a[0]) * tx + (gs.b[1] - a[1]) * ty;
        const overlap = Math.min(len, Math.max(p0, p1)) - Math.max(0, Math.min(p0, p1));
        if (overlap < Math.min(len, gl) * 0.5) continue;
        if (!best || Math.abs(d) < Math.abs(best.d)) best = { d, gap: gs.gap, u0: Math.max(0, Math.min(p0, p1)), u1: Math.min(len, Math.max(p0, p1)) };
      }
      if (!best || Math.abs(Math.abs(best.d) - best.gap) < 10) continue;
      const shift = Math.sign(best.d) * best.gap - best.d, sh = Math.abs(shift);
      const a2 = [a[0] + shift * nxv, a[1] + shift * nyv], b2 = [b[0] + shift * nxv, b[1] + shift * nyv];
      const R = (q) => q.map(Math.round);
      // each end's ways: { part: points that replace the end, other: { run, pts } , via }
      const ways = (atStart) => {
        const out = [];
        const isCorner = atStart ? !atS : !atE, isVia = atStart ? startVia : endVia;
        if (isCorner) {
          const v = atStart ? meet(pts[k - 1], a, a2, b2) : meet(a2, b2, b, pts[k + 2]);
          if (onBoard(v)) out.push({ part: [R(v)] });
          return out;
        }
        if (isVia) {
          // the Via moves; the other run's end segment follows (its corner re-made, or sliding along it)
          const via = R(atStart ? a2 : b2), o = p.runs[atStart ? ri - 1 : ri + 1], op = o.pts;
          const vi = atStart ? op.length - 1 : 0, ni = atStart ? op.length - 2 : 1;
          const f2 = op[ni], dir = [op[vi][0] - f2[0], op[vi][1] - f2[1]];
          let np2 = null;
          if (op.length === 2) {
            if (Math.abs(dir[0] * nyv - dir[1] * nxv) <= 1e-3 * Math.hypot(...dir)) { np2 = op.slice(); np2[vi] = via; }
          } else {
            const nn = atStart ? op[ni - 1] : op[ni + 1];
            const c = meet(nn, f2, via, [via[0] + dir[0], via[1] + dir[1]]);
            if (onBoard(c)) { np2 = op.slice(); np2[ni] = R(c); np2[vi] = via; }
          }
          if (np2) out.push({ part: [via], other: { run: o, pts: np2 }, via: { v: p.vias[atStart ? ri - 1 : ri], at: via } });
        }
        // the end stays; a 45° jog from it onto the new line, where a real stretch then runs in
        // the bundle (a short link pulled about by jogs only gains bends)
        if (len < Math.max(JOG_MIN, 6 * sh)) return out;
        const fixed = atStart ? a : b;
        const j = atStart ? [a2[0] + sh * tx, a2[1] + sh * ty] : [b2[0] - sh * tx, b2[1] - sh * ty];
        out.push({ part: atStart ? [fixed, R(j)] : [R(j), fixed] });
        return out;
      };
      let done = false;
      for (const s0 of ways(true)) {
        for (const e0 of ways(false)) {
          if (s0.part.length === 2 && e0.part.length === 2) continue; // not jogs at both ends: a link pulled into a trapezoid
          const np = [...pts.slice(0, k), ...s0.part, ...e0.part, ...pts.slice(k + 2)];
          if (tryEdit(n, r, np, [s0, e0], idx, a2, b2, w)) { done = true; break; }
        }
        if (done) break;
      }
      // blocked somewhere along it (a Via in the bundle, a pad): move the rest, and neck back out
      // round what's in the way with 45° jogs, as a bus goes round a Via by hand
      if (!done && sh <= NECK_MAX) done = evenAround(n, r, k, pts, a, b, a2, b2, tx, ty, sh, w, len, idx, best);
      if (done) moved++;
    }
    return moved;
  }
  function evenAround(n, r, k, pts, a, b, a2, b2, tx, ty, sh, w, len, idx, guide) {
    const hits = idx.collisions(board, { type: 'capsule', a: a2, b: b2, r: w }, layers[r.l], n.name);
    if (!hits.length || hits.length > 8) return false;
    // each obstacle's stretch along the segment, with room for the jogs and clearance either side
    const margin = sh + w + n.spec.clear + 50_000;
    const spans = hits.map((it) => {
      const sp = it.shape, ps = sp.type === 'capsule' ? [sp.a, sp.b] : sp.pts, rr = sp.r || 0;
      const us = ps.map((q) => (q[0] - a[0]) * tx + (q[1] - a[1]) * ty);
      return [Math.min(...us) - rr - margin, Math.max(...us) + rr + margin];
    }).sort((x, y) => x[0] - y[0]);
    const blocked = [];
    for (const sp of spans) { const last = blocked.at(-1); if (last && sp[0] <= last[1]) last[1] = Math.max(last[1], sp[1]); else blocked.push([...sp]); }
    // the free stretches long enough to be worth two jogs
    const free = [];
    let u = 0;
    // (only where the neighbour runs alongside: that's what it closes up to)
    for (const [b0, b1] of [...blocked, [len, len]]) {
      const f0 = Math.max(0, u, guide.u0), f1 = Math.min(len, b0, guide.u1);
      if (f1 - f0 >= Math.max(JOG_MIN, 6 * sh)) free.push([f0, f1]);
      u = Math.max(u, b1);
    }
    if (!free.length) return false;
    const on = (uu, off) => [Math.round(a[0] + uu * tx + (off ? a2[0] - a[0] : 0)), Math.round(a[1] + uu * ty + (off ? a2[1] - a[1] : 0))];
    const inner = [];
    for (const [f0, f1] of free) inner.push(on(f0, false), on(f0 + sh, true), on(f1 - sh, true), on(f1, false));
    const np = [...pts.slice(0, k + 1), ...inner, ...pts.slice(k + 1)].filter((q, i, all) => !i || q[0] !== all[i - 1][0] || q[1] !== all[i - 1][1]);
    return tryEdit(n, r, np, [], idx, a2, b2, w);
  }
  // a candidate change: every new segment straight or 45° with some length, turns no sharper than
  // 90°, the moved line the same way round, all clear of other copper and the edge, a moved Via fits
  function tryEdit(n, r, np, ends, idx, a2, b2, w) {
    const old = new Set(r.pts.slice(1).map((q, i) => `${r.pts[i]}|${q}`));
    const runs = [[r, np], ...ends.filter((e) => e.other).map((e) => [e.other.run, e.other.pts])];
    for (const [run, q] of runs) {
      const was = run === r ? old : new Set(run.pts.slice(1).map((x, i) => `${run.pts[i]}|${x}`));
      for (let i = 1; i < q.length; i++) {
        if (was.has(`${q[i - 1]}|${q[i]}`)) continue; // unchanged
        if (Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]) < 1000 || !octi(q[i - 1], q[i])) return false;
        if (i > 1 && !turnOk(q[i - 2], q[i - 1], q[i])) return false;
        if (i + 1 < q.length && !turnOk(q[i - 1], q[i], q[i + 1])) return false;
        if (idx.collisions(board, { type: 'capsule', a: q[i - 1], b: q[i], r: w }, layers[run.l], n.name).length || !edgeOk(q[i - 1], q[i], w)) return false;
      }
    }
    // the moved line: present, the same way round
    const ux = b2[0] - a2[0], uy = b2[1] - a2[1];
    if (!np.some((q, i) => i && Math.abs((q[0] - a2[0]) * uy - (q[1] - a2[1]) * ux) / Math.hypot(ux, uy) < 2 && Math.abs((np[i - 1][0] - a2[0]) * uy - (np[i - 1][1] - a2[1]) * ux) / Math.hypot(ux, uy) < 2 && (q[0] - np[i - 1][0]) * ux + (q[1] - np[i - 1][1]) * uy > 0)) return false;
    const vEdit = ends.find((e) => e.via)?.via;
    if (vEdit) {
      const sh = { type: 'capsule', a: vEdit.at, b: vEdit.at, r: n.spec.dia / 2 };
      if (!g.copper.every((l) => !idx.collisions(board, sh, l, n.name, new Set(), 'via').length)) return false;
      if (!edgeSegs.every(([ea, eb]) => Math.sqrt(pointSeg2(vEdit.at, ea, eb)) >= n.spec.dia / 2 + edgeClear)) return false;
    }
    for (const [run, q] of runs) run.pts = straight(q);
    if (vEdit) vEdit.v.at = vEdit.at;
    return true;
  }

  // ---- staggered Vias: a Via in a bundle keeps its neighbours a Via's clearance away (wider than
  // the bus spacing). Each Via whose surroundings are uneven slides along one of its two segments
  // (0.4 to 3.2 mm either way; the runs on both layers follow) to where, with the tracks round it
  // squeezed again, the spacing round it is most even, as a bus's Vias are staggered by hand
  const EVEN_ENOUGH = 50_000 * 1e6, SLIDE_COST = 20_000; // 0.05 mm off over 1 mm; 0.02 mm·mm per mm slid
  const STAGGER = [400_000, 800_000, 1_200_000, 1_600_000, 2_400_000, 3_200_000];
  const segsOf = (m) => m.paths.flatMap((p) => p.runs.flatMap((r) => r.pts.slice(1).map((b, k) => ({ l: r.l, a: r.pts[k], b, m }))));
  // how uneven the spacing is round point c (radius rho): each new segment's distance from its
  // nearest parallel neighbour of another net, off the spacing, times the length side by side
  function unevenness(cs, rho) {
    const all = nets.flatMap(segsOf).filter((x) => cs.some((c) => Math.sqrt(pointSeg2(c, x.a, x.b)) < rho));
    let bad = 0;
    for (const x of all) {
      const ux = x.b[0] - x.a[0], uy = x.b[1] - x.a[1], L = Math.hypot(ux, uy);
      if (L < 1) continue;
      let best = null;
      for (const y of all) {
        if (y.m === x.m || y.l !== x.l) continue;
        const vx = y.b[0] - y.a[0], vy = y.b[1] - y.a[1], M = Math.hypot(vx, vy);
        if (M < 1 || Math.abs(ux * vy - uy * vx) / L / M > 1e-3) continue;
        const d = Math.abs(((y.a[0] - x.a[0]) * uy - (y.a[1] - x.a[1]) * ux) / L);
        const gap = Math.max(x.m.spec.width / 2 + x.m.spec.clear + y.m.spec.width / 2, busSpacing);
        if (d > SQUEEZE || d < gap * 0.5) continue;
        const p0 = ((y.a[0] - x.a[0]) * ux + (y.a[1] - x.a[1]) * uy) / L, p1 = ((y.b[0] - x.a[0]) * ux + (y.b[1] - x.a[1]) * uy) / L;
        const over = Math.min(L, Math.max(p0, p1)) - Math.max(0, Math.min(p0, p1));
        if (over <= 0) continue;
        if (!best || d < best.d) best = { d, over, gap };
      }
      if (best) bad += Math.abs(best.d - best.gap) * best.over;
    }
    return bad;
  }
  function staggerVias() {
    const t1 = now(), budget = opts.staggerTime ?? 20_000, rho = 2_500_000;
    let slid = 0;
    for (const n of nets) {
      // each place the net changes layer: every run end there (the run on each layer, and any
      // branch that starts there) and the Vias there
      const places = [...new Map(n.paths.flatMap((p) => p.vias.map((v) => [v.at.join(), v.at]))).values()];
      for (const P0 of places) {
        if (now() - t1 > budget) { log(`staggered ${slid} vias (time up)`); return; }
        let P = P0;
        const same = (q) => q[0] === P[0] && q[1] === P[1];
        const vias = n.paths.flatMap((p) => p.vias.filter((v) => same(v.at)));
        const ends = n.paths.flatMap((p) => p.runs.flatMap((r) => [...(same(r.pts[0]) ? [{ r, atEnd: false }] : []), ...(r.pts.length > 1 && same(r.pts.at(-1)) ? [{ r, atEnd: true }] : [])]));
        // a run going through it (a branch joined part-way along a segment): not this way
        if (n.paths.some((p) => p.runs.some((r) => r.pts.slice(1).some((b, k) => !same(r.pts[k]) && !same(b) && near(P, r.pts[k], b, 1))))) continue;
        if (unevenness([P], rho) < EVEN_ENOUGH) continue; // even round it already
        // the ways it can slide: along any of its runs' end segments
        const dirs = ends.filter((e) => e.r.pts.length > 1).map(({ r, atEnd }) => unit(atEnd ? r.pts.at(-2) : r.pts[1], P)).filter(Boolean);
        let done = false;
        for (const dist of STAGGER) {
          for (const t of dirs) for (const sg of [1, -1]) {
            if (done) continue;
            const at = [Math.round(P[0] + sg * dist * t[0]), Math.round(P[1] + sg * dist * t[1])];
            const moved = ends.map(({ r, atEnd }) => {
              if (r.pts.length === 1) return [r, [at]];
              const e = atEnd ? r.pts.at(-2) : r.pts[1], own = Math.abs((P[0] - e[0]) * (at[1] - P[1]) - (P[1] - e[1]) * (at[0] - P[0])) <= 1e-3 * Math.hypot(P[0] - e[0], P[1] - e[1]) * dist;
              return [r, slideEnd(r.pts, at, own, atEnd)];
            });
            if (moved.some(([, q]) => !q)) continue;
            const before = unevenness([P, at], rho);
            const near2 = nets.filter((m) => m.paths.length && segsOf(m).some((x) => Math.sqrt(pointSeg2(at, x.a, x.b)) < rho || Math.sqrt(pointSeg2(P, x.a, x.b)) < rho));
            const keep = near2.map((m) => m.paths.map((q) => ({ runs: q.runs.map((r) => r.pts), vias: q.vias.map((v) => v.at) })));
            const restore = () => near2.forEach((m, i) => m.paths.forEach((q, j) => { q.runs.forEach((r, k) => { r.pts = keep[i][j].runs[k]; }); q.vias.forEach((v, k) => { v.at = keep[i][j].vias[k]; }); }));
            const olds = moved.map(([r]) => [r, r.pts]);
            for (const [r, q] of moved) r.pts = q;
            for (const v of vias) v.at = at;
            if (!slideOk(n, at, olds)) { for (const [r, q] of olds) r.pts = q; for (const v of vias) v.at = P; continue; }
            for (const m of near2) {
              const guides = nets.filter((o) => o !== m).flatMap((o) => { const min = m.spec.width / 2 + m.spec.clear + o.spec.width / 2, gap = Math.max(min, busSpacing) + 5; return segsOf(o).map((x) => ({ l: x.l, a: x.a, b: x.b, gap, far: Math.max(SQUEEZE, m.bus ? gap * 3 : 0) })); });
              const idx = exactIndex();
              for (const q of m.paths) for (let ri = 0; ri < q.runs.length; ri++) evenRun(m, q, ri, guides, idx);
            }
            // more even round the old place and the new, by more than a little per mm slid
            if (unevenness([P, at], rho) + SLIDE_COST * dist < before) { done = true; slid++; P = at; } else restore();
          }
          if (done) break;
        }
      }
    }
    log(`staggered ${slid} vias`);
  }
  // a re-made corner must be on the board (nearly parallel lines meet far off it)
  const onBoard = (q) => q && q[0] >= g.x0 && q[1] >= g.y0 && q[0] <= g.x0 + (nx - 1) * pitch && q[1] <= g.y0 + (ny - 1) * pitch;
  const unit = (p, q) => { const dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy); return L ? [dx / L, dy / L] : null; };
  // a run's end at a moved Via: slid along its own end segment, or that segment moved alongside
  // (parallel, through the Via) with its other corner re-made; null where it can't
  function slideEnd(pts, at, own, atEnd) {
    const q = pts.slice(), e = atEnd ? q.length - 1 : 0, f = atEnd ? q.length - 2 : 1;
    if (own) { q[e] = at; return q; }
    const dir = [q[e][0] - q[f][0], q[e][1] - q[f][1]];
    if (q.length === 2) {
      // one segment to a fixed end: only along it
      const mv = [at[0] - q[e][0], at[1] - q[e][1]];
      if (Math.abs(mv[0] * dir[1] - mv[1] * dir[0]) > 1e-3 * Math.hypot(...dir) * Math.hypot(...mv)) return null;
      q[e] = at; return q;
    }
    const g2 = atEnd ? q[f - 1] : q[f + 1];
    const c = meet(g2, q[f], at, [at[0] + dir[0], at[1] + dir[1]]);
    if (!onBoard(c)) return null;
    q[f] = c.map(Math.round); q[e] = at;
    return q;
  }
  // a slid Via and its runs: changed segments straight or 45°, the same way round as before, with
  // length, no sharp turns, clear of all copper and the edge; the Via fits on every layer
  function slideOk(n, at, olds) {
    const idx = exactIndex(), w = n.spec.width / 2;
    for (const [r, old] of olds) {
      const q = r.pts;
      for (let i = 1; i < q.length; i++) {
        if (old[i - 1] === q[i - 1] && old[i] === q[i]) continue;
        if (Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]) < 1000 || !octi(q[i - 1], q[i])) return false;
        if ((q[i][0] - q[i - 1][0]) * (old[i][0] - old[i - 1][0]) + (q[i][1] - q[i - 1][1]) * (old[i][1] - old[i - 1][1]) <= 0) return false;
        if (i > 1 && !turnOk(q[i - 2], q[i - 1], q[i])) return false;
        if (i + 1 < q.length && !turnOk(q[i - 1], q[i], q[i + 1])) return false;
        if (idx.collisions(board, { type: 'capsule', a: q[i - 1], b: q[i], r: w }, layers[r.l], n.name).length || !edgeOk(q[i - 1], q[i], w)) return false;
      }
    }
    const sh = { type: 'capsule', a: at, b: at, r: n.spec.dia / 2 }, c = g.cellOf(at);
    if (c < 0 || !g.inside[c]) return false;
    if (!g.copper.every((l) => !idx.collisions(board, sh, l, n.name, new Set(), 'via').length)) return false;
    return edgeSegs.every(([ea, eb]) => Math.sqrt(pointSeg2(at, ea, eb)) >= n.spec.dia / 2 + edgeClear);
  }


  if (opts.even !== false) evenAll();
  if (opts.even !== false && opts.stagger !== false) staggerVias();

  // ---- the copper, checked exactly against the board and each other
  const tw = (n, l, a, b) => ({ id: uid('t'), a, b, width: n.spec.width, layer: layers[l], net: n.name });
  for (const n of nets) {
    const tracks = [], vias = [];
    for (const p of n.paths) {
      for (const r of p.runs) for (let k = 1; k < r.pts.length; k++) if (r.pts[k - 1][0] !== r.pts[k][0] || r.pts[k - 1][1] !== r.pts[k][1]) tracks.push(tw(n, r.l, r.pts[k - 1], r.pts[k]));
      for (const v of p.vias) vias.push({ id: uid('v'), at: v.at, drill: n.spec.drill, diameter: n.spec.dia, from: g.copper[0], to: g.copper[g.copper.length - 1], net: n.name });
    }
    n.copper = { tracks, vias };
  }
  const check = copperIndex(project, board);
  for (const n of nets) for (const t of n.copper.tracks) check.add({ kind: 'track', id: t.id, net: t.net, layers: new Set([t.layer]), shape: { type: 'capsule', a: t.a, b: t.b, r: t.width / 2 }, item: t });
  for (const n of nets) for (const v of n.copper.vias) check.add({ kind: 'via', id: v.id, net: v.net, layers: new Set(g.copper), shape: { type: 'capsule', a: v.at, b: v.at, r: v.diameter / 2 }, item: v });
  for (const n of nets) {
    if (n.failed && !n.paths.length) continue;
    const bad = n.copper.tracks.find((t) => check.collisions(board, { type: 'capsule', a: t.a, b: t.b, r: t.width / 2 }, t.layer, n.name).length)
      || n.copper.vias.find((v) => g.copper.some((l) => check.collisions(board, { type: 'capsule', a: v.at, b: v.at, r: v.diameter / 2 }, l, n.name, new Set(), 'via').length));
    if (bad) { n.failed = 'too close to other copper where it was routed'; n.copper = { tracks: [], vias: [] }; }
  }
  for (const n of nets) {
    // a part-routed Net keeps what it has (the ratsnest shows what's left)
    out.tracks.push(...n.copper.tracks); out.vias.push(...n.copper.vias);
    if (n.failed) out.failed.push({ net: n.name, reason: n.failed, partial: n.copper.tracks.length > 0 });
    else out.routed.push(n.name);
  }
  Object.assign(out.stats, { buses: busOrder.map((b) => b.map((n) => n.name)), corridors, pitch, layers, ms: Math.round(now() - t0), tracks: out.tracks.length, vias: out.vias.length });
  return out;
}

/**
 * Buses: three or more Nets that join the same parts (the same set of footprints), each in the
 * order of its pins along the first part's row of them (the longer way of their spread), so the
 * bus can be routed side by side without crossing.
 */
export function findBuses(nets, min = 3) {
  const groups = new Map();
  for (const n of nets) {
    const pads = n.islands.flat().filter((x) => x.kind === 'pad');
    const parts = [...new Set(pads.map((x) => x.bf?.componentId || x.bf?.id))].filter(Boolean).sort();
    if (parts.length < 2) continue;
    const key = parts.join('|');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ n, at: pads.find((x) => (x.bf?.componentId || x.bf?.id) === parts[0]).pad.at });
  }
  const out = [];
  for (const list of groups.values()) {
    if (list.length < min) continue;
    const xs = list.map((m) => m.at[0]), ys = list.map((m) => m.at[1]);
    const ax = Math.max(...xs) - Math.min(...xs) >= Math.max(...ys) - Math.min(...ys) ? 0 : 1;
    out.push(list.sort((a, b) => a.at[ax] - b.at[ax] || a.at[1 - ax] - b.at[1 - ax]).map((m) => m.n));
  }
  return out.sort((a, b) => b.length - a.length);
}

/**
 * Whether a radius of k lattice steps needs the safety margin: a node can sit beside a diagonal
 * step's middle nearer than k with both of the step's ends k or more away, k in ((2j+1)/√2, √((j+1)² + j²)].
 */
function marginBand(k) {
  for (let j = 0; (2 * j + 1) / SQ2 < k; j++) if (k <= Math.hypot(j + 1, j) + 1e-9) return true;
  return false;
}

/** Where line p→q meets line r→s (null when parallel). */
function meet(p, q, r, s) {
  const d1x = q[0] - p[0], d1y = q[1] - p[1], d2x = s[0] - r[0], d2y = s[1] - r[1];
  const den = d1x * d2y - d1y * d2x;
  if (Math.abs(den) < 1e-9 * Math.hypot(d1x, d1y) * Math.hypot(d2x, d2y)) return null;
  const t = ((r[0] - p[0]) * d2y - (r[1] - p[1]) * d2x) / den;
  return [p[0] + t * d1x, p[1] + t * d1y];
}

/** Distance between segments pq and ab. */
function segDist(p, q, a, b) {
  const cr = (o, u, v) => (u[0] - o[0]) * (v[1] - o[1]) - (u[1] - o[1]) * (v[0] - o[0]);
  if ((cr(a, b, p) > 0) !== (cr(a, b, q) > 0) && (cr(p, q, a) > 0) !== (cr(p, q, b) > 0)) return 0;
  return Math.sqrt(Math.min(pointSeg2(p, a, b), pointSeg2(q, a, b), pointSeg2(a, p, q), pointSeg2(b, p, q)));
}

/** Points with the collinear middles taken out. */
function straight(pts) {
  const out = [];
  for (const p of pts) {
    if (out.length && out[out.length - 1][0] === p[0] && out[out.length - 1][1] === p[1]) continue;
    if (out.length >= 2) {
      const a = out[out.length - 2], b = out[out.length - 1];
      if ((b[0] - a[0]) * (p[1] - b[1]) === (b[1] - a[1]) * (p[0] - b[0]) && (b[0] - a[0]) * (p[0] - b[0]) + (b[1] - a[1]) * (p[1] - b[1]) >= 0) { out[out.length - 1] = p; continue; }
    }
    out.push(p);
  }
  return out;
}

/** Add an autoroute result's copper to the Board. */
export function applyAutoroute(board, result) {
  board.tracks.push(...result.tracks);
  board.vias.push(...result.vias);
}
