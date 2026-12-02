// Schematic editing commands (DOM-free). Each is a mutation the editor runs inside one
// History transaction, so every user action is exactly one undo step.
import { addComponent, partOf, partKey, pruneOrphans, uid, pinPositions, nextRef, newSheet, copyPart, compUnit } from './project.js';
import { compareRefs } from './netlist.js';
import { labelBounds } from './labels.js';
import { drawingBounds, moveDrawing, rotateDrawing } from './drawings.js';
import { place, eq, distToSegment2, onSegment, rot90, key, shapePoints } from './geom.js';
import { snapPt, SCH_GRID } from './units.js';
import { busGroups, busOf } from './bus.js';

/** Place a new Component's Unit on `sheet`, snapped to the 50 mil grid. */
export function placeSymbol(project, sheet, part, at, opts = {}) {
  return addComponent(project, sheet, part, snapPt(at, SCH_GRID), opts);
}

/** The space a no-connect cross takes (half a grid each way). */
export const noConnectBox = (n) => ({ x0: n.at[0] - SCH_GRID / 2, y0: n.at[1] - SCH_GRID / 2, x1: n.at[0] + SCH_GRID / 2, y1: n.at[1] + SCH_GRID / 2 });

// ------------------------------------------------------------------ Units (#10, ADR-0005)

/** The letter of a Unit (A, B…), or '' for a single-Unit Part. */
export { unitLetter } from './library.js';

/** Unit indexes of a Component placed on any Sheet. */
export function placedUnits(project, componentId) {
  const out = new Set();
  for (const s of project.schematic.sheets) for (const y of s.symbols) if (y.componentId === componentId) out.add(y.unit || 0);
  return out;
}

/** The next unplaced Unit of a Component after `after` (wrapping round), or -1 when all are placed. */
export function nextUnplacedUnit(project, componentId, after = -1) {
  const comp = project.components[componentId];
  const n = partOf(project, comp)?.units.length || 0;
  const placed = placedUnits(project, componentId);
  for (let i = 1; i <= n; i++) { const u = (after + i + n) % n; if (!placed.has(u)) return u; }
  return -1;
}

/**
 * What placing `part` should put down next: an unplaced Unit of an existing Component of that Part
 * (the lowest Reference designator with a gap, its first gap), else Unit A of a new Component
 * ({ componentId: null }). Single-Unit Parts always start a new Component.
 */
export function unitSuggestion(project, part) {
  const key = partKey(part);
  if ((project.parts[key] || part).units.length > 1) {
    const comps = Object.values(project.components).filter((c) => c.partId === key).sort((a, b) => compareRefs(a.ref, b.ref));
    for (const c of comps) { const u = nextUnplacedUnit(project, c.id); if (u >= 0) return { componentId: c.id, unit: u }; }
  }
  return { componentId: null, unit: 0 };
}

/** Swap a placed Symbol to another Unit of its Component that isn't placed anywhere (gate swap). */
export function setSymbolUnit(project, symbolId, unit) {
  const sym = symbolsById(project, [symbolId])[0];
  if (!sym) return false;
  const part = partOf(project, project.components[sym.componentId]);
  if (!part || !part.units[unit] || unit === sym.unit) return false;
  if (placedUnits(project, sym.componentId).has(unit)) return false;
  sym.unit = unit;
  return true;
}

function symbolsById(project, ids) {
  const want = new Set(ids);
  return project.schematic.sheets.flatMap((s) => s.symbols).filter((y) => want.has(y.id));
}

/** Rotate 90° counter-clockwise (on screen) about each Symbol's own origin. */
export function rotateSymbols(project, ids) {
  for (const y of symbolsById(project, ids)) if (!y.locked) y.rot = ((y.rot || 0) + 90) % 360; // a locked part stays as it is
  const want = new Set(ids);
  for (const s of project.schematic.sheets) for (const l of s.labels || []) if (want.has(l.id)) l.rot = ((l.rot || 0) + 90) % 360;
  for (const s of project.schematic.sheets) for (const d of s.drawings || []) if (want.has(d.id)) rotateDrawing(d);
}

/** Mirror left-right. */
export function mirrorSymbols(project, ids) {
  for (const y of symbolsById(project, ids)) if (!y.locked) y.mirror = !y.mirror;
}

/** Lock or unlock placed parts: a locked part doesn't move, rotate or mirror. */
export function setSymbolsLocked(project, ids, on) {
  for (const y of symbolsById(project, ids)) { if (on) y.locked = true; else delete y.locked; }
}

/** Delete Symbols; Components left with no placed Unit, and Parts nobody uses, go too. */
export function deleteSymbols(project, ids) { deleteItems(project, ids); }

/** Delete Symbols and Wires by id (one command for a mixed selection). */
export function deleteItems(project, ids) {
  const gone = new Set(ids);
  for (const s of project.schematic.sheets) {
    // no-connect markers on the Pins of deleted Symbols go too
    const tips = new Set(s.symbols.filter((y) => gone.has(y.id)).flatMap((y) => pinPositions(project, y).map((x) => key(x.at))));
    s.noConnects = (s.noConnects || []).filter((n) => !gone.has(n.id) && !tips.has(key(n.at)));
    s.symbols = s.symbols.filter((y) => !gone.has(y.id));
    s.wires = s.wires.filter((w) => !gone.has(w.id));
    if (s.busses) s.busses = s.busses.filter((b) => !gone.has(b.id));
    // a Bus label (#64) goes with its Bus
    s.labels = (s.labels || []).filter((l) => !gone.has(l.id) && (!l.bus || (s.busses || []).some((b) => onSegment(l.at, b.a, b.b))));
    s.drawings = (s.drawings || []).filter((d) => !gone.has(d.id));
  }
  pruneOrphans(project);
}

/**
 * Add a Wire through `points` (a polyline of orthogonal or diagonal runs) as segments. Points
 * snap to the grid, zero-length runs are dropped and straight runs merged. Returns the new
 * segments.
 */
export function addWire(project, sheet, points) {
  const pts = [];
  for (const p of points.map((q) => snapPt(q, SCH_GRID))) {
    if (pts.length && eq(pts[pts.length - 1], p)) continue;
    if (pts.length >= 2) {
      const [a, b] = [pts[pts.length - 2], pts[pts.length - 1]];
      const cross = (b[0] - a[0]) * (p[1] - b[1]) - (b[1] - a[1]) * (p[0] - b[0]);
      const sameWay = (b[0] - a[0]) * (p[0] - b[0]) + (b[1] - a[1]) * (p[1] - b[1]) > 0;
      if (cross === 0 && sameWay) { pts[pts.length - 1] = p; continue; } // straight on: extend
    }
    pts.push(p);
  }
  const segs = [];
  for (let i = 1; i < pts.length; i++) segs.push({ id: uid('w'), a: pts[i - 1], b: pts[i] });
  sheet.wires.push(...segs);
  return segs;
}

/**
 * Add a Bus (#64) through `points` as segments on the grid, named `name` (a new run joined to an
 * existing Bus takes that Bus's name). Returns the new segments.
 */
export function addBus(project, sheet, points, name = '') {
  sheet.busses ||= [];
  const pts = [];
  for (const p of points.map((q) => snapPt(q, SCH_GRID))) if (!pts.length || !eq(pts[pts.length - 1], p)) pts.push(p);
  const segs = [];
  for (let i = 1; i < pts.length; i++) segs.push({ id: uid('b'), a: pts[i - 1], b: pts[i], name: '' });
  sheet.busses.push(...segs);
  const g = busGroups(sheet).find((x) => x.segs.includes(segs[0]));
  const n = String(name || '').trim() || g?.name || '';
  for (const x of g?.segs || segs) x.name = n;
  return segs;
}

/** Rename a Bus (#64): every segment of it, and the Bus labels on it. */
export function renameBus(project, sheet, id, name) {
  const segs = busOf(sheet, id);
  const n = String(name ?? '').trim();
  for (const s of segs) s.name = n;
  for (const l of sheet.labels || []) if (l.bus && segs.some((s) => onSegment(l.at, s.a, s.b))) l.net = n;
}

/**
 * Add a Net label, Global label or Power symbol at a grid point. `scope` is 'local' or 'global';
 * Power symbols (style 'power' / 'gnd') are always global. Returns the label.
 */
export function addLabel(project, sheet, { at, net, rot = 0, scope = 'local', style = 'label', shape = null, size = null }) {
  sheet.labels ||= [];
  const power = style === 'power' || style === 'gnd';
  const l = { id: uid('l'), at: snapPt(at, SCH_GRID), rot, net: String(net).trim(), scope: power ? 'global' : scope, style };
  // a look other than the scope's own (#81), and a text size other than the default
  if (!power && (shape === 'text' || shape === 'flag') && shape !== (l.scope === 'global' ? 'flag' : 'text')) l.shape = shape;
  if (size > 0) l.size = size;
  sheet.labels.push(l);
  return l;
}

/** Put a no-connect marker at a grid point, or take away the one already there (#11). Returns the new marker or null. */
export function toggleNoConnect(project, sheet, at) {
  sheet.noConnects ||= [];
  const p = snapPt(at, SCH_GRID);
  const i = sheet.noConnects.findIndex((n) => n.at[0] === p[0] && n.at[1] === p[1]);
  if (i >= 0) { sheet.noConnects.splice(i, 1); return null; }
  const n = { id: uid('n'), at: p };
  sheet.noConnects.push(n);
  return n;
}

/** The no-connect marker on `sheet` within `tol` of `pt`, or null. */
export function hitNoConnect(sheet, pt, tol) {
  return (sheet.noConnects || []).find((n) => Math.abs(n.at[0] - pt[0]) <= tol && Math.abs(n.at[1] - pt[1]) <= tol) || null;
}

/** The Wire on `sheet` nearest to `pt` within `tol` nm, or null. */
export function hitWire(sheet, pt, tol) {
  let best = null, bestD = tol * tol;
  for (const w of sheet.wires) {
    const d = distToSegment2(pt, w.a, w.b);
    if (d <= bestD) { best = w; bestD = d; }
  }
  return best;
}

/** The local-frame points that outline a Unit: its graphics and Pin tips. */
function unitPoints(unit) {
  if (!unit) return [];
  const pts = [];
  for (const g of unit.graphics) pts.push(...shapePoints(g));
  for (const pin of unit.pins) pts.push(pin.at);
  return pts;
}

/** World-space bounding box of a placed Symbol (graphics and Pins). */
export function symbolBounds(project, sym) {
  const unit = compUnit(project, project.components[sym.componentId], sym.unit || 0);
  if (!unit) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of unitPoints(unit)) {
    const [x, y] = place(p, sym.at, sym.rot, sym.mirror);
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return { x0, y0, x1, y1 };
}

/** Topmost Symbol on `sheet` under world point `pt`, within `tol` nm of its bounds. */
export function hitSymbol(project, sheet, pt, tol = 0) {
  for (let i = sheet.symbols.length - 1; i >= 0; i--) {
    const b = symbolBounds(project, sheet.symbols[i]);
    if (b && pt[0] >= b.x0 - tol && pt[0] <= b.x1 + tol && pt[1] >= b.y0 - tol && pt[1] <= b.y1 + tol) return sheet.symbols[i];
  }
  return null;
}

// ---------------------------------------------------------------- wire routing

const segAxis = (a, b) => (a[1] === b[1] && a[0] !== b[0] ? 'h' : a[0] === b[0] && a[1] !== b[1] ? 'v' : null);

/**
 * Which way a new Wire run should start from `from`: the direction it is already going (the last
 * run of the Wire being drawn), else the direction of an existing Wire ending at `from`, else
 * straight out of a Pin at `from`, else horizontal. Returns 'h' or 'v'.
 */
export function preferredAxis(project, sheet, from, drawn = []) {
  if (drawn.length >= 2) {
    const ax = segAxis(drawn[drawn.length - 2], drawn[drawn.length - 1]);
    if (ax) return ax;
  }
  for (const w of sheet.wires) {
    if (eq(w.a, from) || eq(w.b, from)) { const ax = segAxis(w.a, w.b); if (ax) return ax; }
  }
  for (const sym of sheet.symbols) {
    for (const { pin, at } of pinPositions(project, sym)) {
      if (!eq(at, from)) continue;
      const d = { L: [-1, 0], R: [1, 0], U: [0, -1], D: [0, 1] }[pin.dir] || [1, 0];
      const w = rot90(d, sym.rot, sym.mirror);
      return w[0] !== 0 ? 'h' : 'v';
    }
  }
  return 'h';
}

/**
 * Orthogonal route from `from` to `to` with at most one corner. `axis` 'h' goes horizontal
 * first, 'v' vertical first; with `auto`, the preferred axis is tried first and the other is
 * used when the preferred one would run through a Pin (connecting it by accident).
 * Returns the points after `from`.
 */
export function routeWire(project, sheet, from, to, { axis = 'h', auto = true } = {}) {
  if (from[0] === to[0] || from[1] === to[1]) return [to];
  const h = [[to[0], from[1]], to], v = [[from[0], to[1]], to];
  const first = axis === 'v' ? v : h, second = axis === 'v' ? h : v;
  if (!auto) return first;
  const pins = sheet.symbols.flatMap((y) => pinPositions(project, y).map((x) => x.at)).filter((q) => !eq(q, from) && !eq(q, to));
  const crosses = ([c]) => pins.some((q) => onSegment(q, from, c) || onSegment(q, c, to));
  return !crosses(first) ? first : !crosses(second) ? second : first;
}

// ---------------------------------------------------------------- moving with rubber-banding Wires (#8)

const add2 = (p, d) => [p[0] + d[0], p[1] + d[1]];
const ptKey = (p) => p[0] + ',' + p[1];

/**
 * Move Symbols and Wires by `delta` (grid-snapped by the caller). Wires attached to what moves
 * follow and stay orthogonal:
 *   - a Wire whose both ends move (or that is selected) moves as a whole;
 *   - a Wire with one moving end stretches; if its far end is a plain corner (joined only to
 *     Wires running across it), that corner slides along so the shape is kept; otherwise a corner
 *     is added so nothing goes diagonal.
 * Connectivity is unchanged.
 */
export function moveSelection(project, sheet, ids, delta) {
  if (!delta[0] && !delta[1]) return;
  const locked = new Set(sheet.symbols.filter((y) => y.locked).map((y) => y.id));
  const sel = new Set(ids.filter((id) => !locked.has(id))); // locked parts stay put
  const movingSyms = sheet.symbols.filter((y) => sel.has(y.id));
  // points that move: Pins of moving Symbols and ends of selected Wires (old positions)
  const moving = new Set();
  for (const y of movingSyms) for (const { at } of pinPositions(project, y)) moving.add(ptKey(at));
  for (const w of sheet.wires) if (sel.has(w.id)) { moving.add(ptKey(w.a)); moving.add(ptKey(w.b)); }
  // Busses (#64): selected (or both ends moving) move whole, their ends taking Wires along; one
  // moving end stretches
  const busses = sheet.busses || [];
  const wholeBus = busses.filter((b) => sel.has(b.id) || (moving.has(ptKey(b.a)) && moving.has(ptKey(b.b))));
  for (const b of wholeBus) { moving.add(ptKey(b.a)); moving.add(ptKey(b.b)); }
  const busEnds = busses.filter((b) => !wholeBus.includes(b)).flatMap((b) => ['a', 'b'].filter((e) => moving.has(ptKey(b[e]))).map((e) => ({ b, e })));
  const labels = sheet.labels || [];
  const movingLabels = labels.filter((l) => sel.has(l.id));
  // no-connect markers go with the Pins they sit on, or on their own when selected
  const pinTips = new Set(movingSyms.flatMap((y) => pinPositions(project, y).map((x) => ptKey(x.at))));
  for (const n of sheet.noConnects || []) if (sel.has(n.id) || pinTips.has(ptKey(n.at))) n.at = add2(n.at, delta);
  for (const d of sheet.drawings || []) if (sel.has(d.id)) moveDrawing(d, delta);
  for (const y of movingSyms) y.at = add2(y.at, delta);

  const fixedPins = new Set();
  for (const y of sheet.symbols) if (!sel.has(y.id)) for (const { at } of pinPositions(project, y)) fixedPins.add(ptKey(at));

  const whole = [], stretch = [];
  for (const w of sheet.wires) {
    const am = moving.has(ptKey(w.a)), bm = moving.has(ptKey(w.b));
    if (sel.has(w.id) || (am && bm)) whole.push(w);
    else if (am || bm) stretch.push({ w, end: am ? 'a' : 'b' });
  }
  // a Wire end resting in the middle of a Wire that moves as a whole (a T-join) moves with it
  for (const w of sheet.wires) {
    if (whole.includes(w) || stretch.some((x) => x.w === w)) continue;
    const onMoving = (pt) => whole.some((m) => onSegment(pt, m.a, m.b)) || wholeBus.some((m) => onSegment(pt, m.a, m.b));
    const am = onMoving(w.a), bm = onMoving(w.b);
    if (am && bm) whole.push(w);
    else if (am || bm) { moving.add(ptKey(am ? w.a : w.b)); stretch.push({ w, end: am ? 'a' : 'b' }); }
  }
  // a moving Wire end that sits on a Pin of a part that isn't moving stays connected: a short
  // run (with a corner if needed, leaving the Pin along the Wire's own direction) joins them
  const tethers = [];
  for (const w of whole) {
    const axis = w.a[1] === w.b[1] ? 'h' : 'v';
    for (const end of ['a', 'b']) {
      const P = w[end];
      if (!fixedPins.has(ptKey(P))) continue;
      const E = add2(P, delta);
      if (P[0] === E[0] || P[1] === E[1]) tethers.push({ id: uid('w'), a: P, b: E });
      else {
        const C = axis === 'h' ? [P[0], E[1]] : [E[0], P[1]]; // step across first, then along
        tethers.push({ id: uid('w'), a: P, b: C }, { id: uid('w'), a: C, b: E });
      }
    }
  }
  // labels sitting on Wires that move as a whole go along (unless selected: they move anyway)
  for (const l of labels) if (!sel.has(l.id) && [...whole, ...wholeBus].some((w) => onSegment(l.at, w.a, w.b))) movingLabels.push(l);
  for (const w of [...whole, ...wholeBus]) { w.a = add2(w.a, delta); w.b = add2(w.b, delta); }
  for (const { b, e } of busEnds) b[e] = add2(b[e], delta);
  for (const l of movingLabels) l.at = add2(l.at, delta);
  const added = [], rerouted = [];
  const slid = new Map(); // corner key -> new point (so two Wires sharing a corner agree)
  for (const { w, end } of stretch) {
    const other = end === 'a' ? 'b' : 'a';
    const A = w[end], B = w[other];
    // a slanted run (a bus entry, #64): only the moving end moves
    if (A[0] !== B[0] && A[1] !== B[1]) { w[end] = add2(A, delta); continue; }
    const horiz = A[1] === B[1];
    const A2 = add2(A, delta);
    const B2 = horiz ? [B[0], B[1] + delta[1]] : [B[0] + delta[0], B[1]];
    const bKey = ptKey(B);
    // can B slide? only if it's a plain corner: no fixed Pin there, not moving, not mid-Wire,
    // and every other Wire at B runs across this one (so it can stretch along its own axis)
    const others = sheet.wires.filter((x) => x !== w && (ptKey(x.a) === bKey || ptKey(x.b) === bKey));
    const midWire = sheet.wires.some((x) => x !== w && onSegment(B, x.a, x.b) && ptKey(x.a) !== bKey && ptKey(x.b) !== bKey);
    const across = others.every((x) => (horiz ? x.a[0] === x.b[0] : x.a[1] === x.b[1]) && !whole.includes(x) && !stretch.some((s) => s.w === x));
    // sliding moves the whole run sideways, which would break a T-join resting on it
    const tJoinOnIt = sheet.wires.some((x) => x !== w && [x.a, x.b].some((pt) => ptKey(pt) !== ptKey(A) && ptKey(pt) !== bKey && onSegment(pt, A, B)))
      || [...fixedPins].some((k) => { const [x, y] = k.split(',').map(Number); return k !== bKey && k !== ptKey(A) && onSegment([x, y], A, B); });
    const canSlide = (B2[0] !== B[0] || B2[1] !== B[1]) && others.length > 0 && !fixedPins.has(bKey) && !moving.has(bKey) && !midWire && across && !tJoinOnIt;
    if (canSlide || (B2[0] === B[0] && B2[1] === B[1])) {
      const target = slid.get(bKey) || B2;
      slid.set(bKey, target);
      w[end] = A2; w[other] = target;
      for (const x of others) { if (ptKey(x.a) === bKey) x.a = target; else x.b = target; }
    } else {
      // keep the original run on its line (so T-joins onto it stay connected): B runs along the
      // original axis to a corner level with the moved end, then a short run reaches A2
      const C = horiz ? [A2[0], B[1]] : [B[0], A2[1]];
      w[end] = C; w[other] = B;
      const extra = { id: uid('w'), a: C, b: A2 };
      added.push(extra);
      rerouted.push({ w, extra, A, B, A2, horiz });
    }
  }
  sheet.wires.push(...added, ...tethers);
  // a run kept on its line can now reach over a label, Pin or Wire end it didn't touch, joining two
  // Nets: then turn the other way (from the old end, or straight from the far end) if that is clear
  if (rerouted.length) avoidNewJoins(project, sheet, rerouted);
  // tidy: drop zero-length runs
  sheet.wires = sheet.wires.filter((w) => w.a[0] !== w.b[0] || w.a[1] !== w.b[1]);
  if (sheet.busses) sheet.busses = sheet.busses.filter((b) => b.a[0] !== b.b[0] || b.a[1] !== b.b[1]);
}

/**
 * For each stretched Wire that kept its line (B -> C -> A2), make sure the new path doesn't touch a
 * point it didn't before: a label, a Pin tip or another Wire's end lying on a Wire joins it. If it
 * does, try turning at the old end (B -> A -> corner -> A2) or straight away at the far end
 * (B -> corner -> A2); the first that touches nothing new wins.
 */
function avoidNewJoins(project, sheet, rerouted) {
  const fixed = [
    ...(sheet.labels || []).filter((l) => !l.bus).map((l) => l.at),
    ...sheet.symbols.flatMap((y) => pinPositions(project, y).map((x) => x.at)),
  ];
  for (const r of rerouted) {
    const { A, B, A2, horiz } = r;
    const points = [...fixed, ...sheet.wires.filter((w) => w !== r.w && w !== r.extra).flatMap((w) => [w.a, w.b])];
    // what the run touched before the move (T-joins onto it are meant) and its own ends are fine
    const touches = (path) => points.some((q) => !eq(q, B) && !eq(q, A2) && !onSegment(q, A, B)
      && path.some((pt, i) => i > 0 && onSegment(q, path[i - 1], pt)));
    const now = [B, eq(r.w.a, B) ? r.w.b : r.w.a, A2];
    if (!touches(now)) continue;
    const viaOld = [B, A, horiz ? [A[0], A2[1]] : [A2[0], A[1]], A2];
    const turnFirst = [B, horiz ? [B[0], A2[1]] : [A2[0], B[1]], A2];
    const path = [viaOld, turnFirst].find((x) => !touches(x));
    if (!path) continue; // nothing clear: keep the first route
    // lay the path as Wires: the stretched Wire is its first run, the extra its second, more after
    const runs = path.slice(1).map((pt, i) => [path[i], pt]).filter(([a, b]) => !eq(a, b));
    r.w.a = runs[0][0]; r.w.b = runs[0][1];
    if (runs[1]) { r.extra.a = runs[1][0]; r.extra.b = runs[1][1]; } else { r.extra.a = r.extra.b = A2; }
    for (const [a, b] of runs.slice(2)) sheet.wires.push({ id: uid('w'), a, b });
  }
}

// ---------------------------------------------------------------- copy / paste / box select (#8)

/** A clipboard of the selected Symbols (with their Components and Parts) and the selected Wires. */
export function copySelection(project, sheet, ids) {
  const sel = new Set(ids);
  const symbols = sheet.symbols.filter((y) => sel.has(y.id)).map((y) => structuredClone(y));
  const components = {}, parts = {}, footprints = {}, partSymbols = {};
  for (const y of symbols) {
    const c = project.components[y.componentId];
    components[c.id] = structuredClone(c);
    const part = project.parts[c.partId];
    parts[c.partId] = structuredClone(part);
    // the Part's Symbols and Footprints come along, so it can be pasted into another Project
    for (const u of part.units) if (project.symbols?.[u.symbol]) partSymbols[u.symbol] = structuredClone(project.symbols[u.symbol]);
    for (const v of part.footprints || []) if (project.footprints?.[v.footprint]) footprints[v.footprint] = structuredClone(project.footprints[v.footprint]);
  }
  const wires = sheet.wires.filter((w) => sel.has(w.id)).map((w) => structuredClone(w));
  const labels = (sheet.labels || []).filter((l) => sel.has(l.id)).map((l) => structuredClone(l));
  const tips = new Set(symbols.flatMap((y) => pinPositions(project, y).map((x) => key(x.at))));
  const noConnects = (sheet.noConnects || []).filter((n) => sel.has(n.id) || tips.has(key(n.at))).map((n) => structuredClone(n));
  const drawings = (sheet.drawings || []).filter((d) => sel.has(d.id)).map((d) => structuredClone(d));
  const busses = (sheet.busses || []).filter((b) => sel.has(b.id)).map((b) => structuredClone(b));
  return { kind: 'electrocad-schematic-clip', symbols, wires, busses, labels, noConnects, drawings, components, parts, footprints, partSymbols };
}

/**
 * Paste a clipboard onto `sheet`, offset by `delta`. Pasted Components get new ids and the next
 * free Reference designators; Units of one copied Component stay together. Returns new item ids.
 */
export function pasteClip(project, sheet, clip, delta) {
  const newComp = new Map();
  const from = { parts: clip.parts, symbols: clip.partSymbols || {}, footprints: clip.footprints || {} };
  for (const id of Object.keys(clip.parts)) copyPart(project, from, id);
  const ids = [];
  const order = [...clip.symbols].sort((a, b) => compareRefs(clip.components[a.componentId].ref, clip.components[b.componentId].ref));
  for (const y of order) {
    const src = clip.components[y.componentId];
    if (!newComp.has(src.id)) {
      const prefix = project.parts[src.partId].prefix;
      const c = { ...structuredClone(src), id: uid('c'), ref: nextRef(project, prefix) };
      project.components[c.id] = c;
      newComp.set(src.id, c);
    }
    const sym = { ...structuredClone(y), id: uid('y'), componentId: newComp.get(src.id).id, at: add2(y.at, delta) };
    sheet.symbols.push(sym);
    ids.push(sym.id);
  }
  for (const w of clip.wires) {
    const nw = { id: uid('w'), a: add2(w.a, delta), b: add2(w.b, delta) };
    sheet.wires.push(nw);
    ids.push(nw.id);
  }
  for (const b of clip.busses || []) {
    sheet.busses ||= [];
    const nb = { id: uid('b'), a: add2(b.a, delta), b: add2(b.b, delta), name: b.name || '' };
    sheet.busses.push(nb);
    ids.push(nb.id);
  }
  sheet.drawings ||= [];
  for (const d of clip.drawings || []) {
    const nd = { ...structuredClone(d), id: uid('d') };
    moveDrawing(nd, delta);
    sheet.drawings.push(nd);
    ids.push(nd.id);
  }
  sheet.noConnects ||= [];
  for (const n of clip.noConnects || []) {
    const nn = { id: uid('n'), at: add2(n.at, delta) };
    sheet.noConnects.push(nn);
    ids.push(nn.id);
  }
  sheet.labels ||= [];
  for (const l of clip.labels || []) {
    const nl = { ...structuredClone(l), id: uid('l'), at: add2(l.at, delta) };
    sheet.labels.push(nl);
    ids.push(nl.id);
  }
  return ids;
}

/** Bounding box of selected items (Symbols and Wires), or null. */
export function itemsBounds(project, sheet, ids) {
  const sel = new Set(ids);
  const boxes = [];
  for (const y of sheet.symbols) if (sel.has(y.id)) boxes.push(symbolBounds(project, y));
  for (const w of [...sheet.wires, ...(sheet.busses || [])]) if (sel.has(w.id)) boxes.push({ x0: Math.min(w.a[0], w.b[0]), y0: Math.min(w.a[1], w.b[1]), x1: Math.max(w.a[0], w.b[0]), y1: Math.max(w.a[1], w.b[1]) });
  for (const l of sheet.labels || []) if (sel.has(l.id)) boxes.push(labelBounds(l));
  for (const n of sheet.noConnects || []) if (sel.has(n.id)) boxes.push(noConnectBox(n));
  for (const d of sheet.drawings || []) if (sel.has(d.id)) boxes.push(drawingBounds(d));
  if (!boxes.length) return null;
  return { x0: Math.min(...boxes.map((b) => b.x0)), y0: Math.min(...boxes.map((b) => b.y0)), x1: Math.max(...boxes.map((b) => b.x1)), y1: Math.max(...boxes.map((b) => b.y1)) };
}

/**
 * Items in a rectangle. 'window' (dragged left to right) takes only items fully inside;
 * 'crossing' (right to left) takes anything that touches it — the KiCad convention.
 */
export function itemsInRect(project, sheet, r, mode = 'window') {
  const inside = (b) => b.x0 >= r.x0 && b.x1 <= r.x1 && b.y0 >= r.y0 && b.y1 <= r.y1;
  const touches = (b) => b.x0 <= r.x1 && b.x1 >= r.x0 && b.y0 <= r.y1 && b.y1 >= r.y0;
  const segTouches = (a, b) => {
    if (inside({ x0: Math.min(a[0], b[0]), y0: Math.min(a[1], b[1]), x1: Math.max(a[0], b[0]), y1: Math.max(a[1], b[1]) })) return true;
    // orthogonal segment vs rect
    return touches({ x0: Math.min(a[0], b[0]), y0: Math.min(a[1], b[1]), x1: Math.max(a[0], b[0]), y1: Math.max(a[1], b[1]) });
  };
  const out = [];
  for (const y of sheet.symbols) { const b = symbolBounds(project, y); if (b && (mode === 'window' ? inside(b) : touches(b))) out.push(y.id); }
  for (const w of [...sheet.wires, ...(sheet.busses || [])]) {
    const b = { x0: Math.min(w.a[0], w.b[0]), y0: Math.min(w.a[1], w.b[1]), x1: Math.max(w.a[0], w.b[0]), y1: Math.max(w.a[1], w.b[1]) };
    if (mode === 'window' ? inside(b) : segTouches(w.a, w.b)) out.push(w.id);
  }
  for (const l of sheet.labels || []) { const b = labelBounds(l); if (mode === 'window' ? inside(b) : touches(b)) out.push(l.id); }
  for (const n of sheet.noConnects || []) { const b = noConnectBox(n); if (mode === 'window' ? inside(b) : touches(b)) out.push(n.id); }
  for (const d of sheet.drawings || []) { const b = drawingBounds(d); if (mode === 'window' ? inside(b) : touches(b)) out.push(d.id); }
  return out;
}

// ---------------------------------------------------------------- tidying Wires

/**
 * Tidy a Sheet's Wires without changing what connects to what:
 *   - drop zero-length runs and exact duplicates;
 *   - runs on the same line that overlap become one run covering both (no hidden segments);
 *   - runs on the same line that meet end to end become one, when nothing else connects at the
 *     meeting point (no Pin, no third Wire end, no Wire passing through it).
 * Returns true if anything changed.
 */
export function cleanupWires(project, sheet) {
  let changed = false;
  const pinKeys = new Set(sheet.symbols.flatMap((y) => pinPositions(project, y).map((x) => ptKey(x.at))));
  const axisOf = (w) => (w.a[1] === w.b[1] ? 'h' : w.a[0] === w.b[0] ? 'v' : null);
  const lineOf = (w) => (axisOf(w) === 'h' ? 'h' + w.a[1] : 'v' + w.a[0]);
  const lo = (w) => (axisOf(w) === 'h' ? Math.min(w.a[0], w.b[0]) : Math.min(w.a[1], w.b[1]));
  const hi = (w) => (axisOf(w) === 'h' ? Math.max(w.a[0], w.b[0]) : Math.max(w.a[1], w.b[1]));
  const make = (w, a, b) => (axisOf(w) === 'h' ? { id: w.id, a: [a, w.a[1]], b: [b, w.a[1]] } : { id: w.id, a: [w.a[0], a], b: [w.a[0], b] });
  for (let guard = 0; guard < 1000; guard++) {
    let step = false;
    // zero length and duplicates
    const seen = new Set();
    const kept = [];
    for (const w of sheet.wires) {
      if (w.a[0] === w.b[0] && w.a[1] === w.b[1]) { step = true; continue; }
      const k = [ptKey(w.a), ptKey(w.b)].sort().join('|');
      if (seen.has(k)) { step = true; continue; }
      seen.add(k); kept.push(w);
    }
    sheet.wires = kept;
    // overlapping or end-to-end runs on the same line
    outer: for (let i = 0; i < sheet.wires.length; i++) {
      const w = sheet.wires[i];
      const ax = axisOf(w);
      if (!ax) continue;
      for (let j = i + 1; j < sheet.wires.length; j++) {
        const x = sheet.wires[j];
        if (axisOf(x) !== ax || lineOf(x) !== lineOf(w)) continue;
        const [l1, h1, l2, h2] = [lo(w), hi(w), lo(x), hi(x)];
        if (h1 < l2 || h2 < l1) continue; // apart
        if (h1 === l2 || h2 === l1) {
          // they meet at one point: merge only if nothing else connects there
          const v = h1 === l2 ? h1 : h2;
          const P = ax === 'h' ? [v, w.a[1]] : [w.a[0], v];
          const k = ptKey(P);
          if (pinKeys.has(k)) continue;
          const ends = sheet.wires.reduce((n, y) => n + (ptKey(y.a) === k) + (ptKey(y.b) === k), 0);
          if (ends !== 2) continue;
          if (sheet.wires.some((y) => y !== w && y !== x && onSegment(P, y.a, y.b))) continue;
        }
        sheet.wires[i] = make(w, Math.min(l1, l2), Math.max(h1, h2));
        sheet.wires.splice(j, 1);
        step = true;
        break outer;
      }
    }
    if (!step) break;
    changed = true;
  }
  return changed;
}

// ------------------------------------------------------------------ Sheets (#7)

/** Add a Sheet after `afterId` (or at the end). Its name is the first free "Sheet N". */
export function addSheet(project, afterId = null) {
  const sheets = project.schematic.sheets;
  const names = new Set(sheets.map((s) => s.name));
  let n = sheets.length + 1;
  while (names.has(`Sheet ${n}`)) n++;
  const s = newSheet(`Sheet ${n}`);
  const i = afterId ? sheets.findIndex((x) => x.id === afterId) : -1;
  sheets.splice(i >= 0 ? i + 1 : sheets.length, 0, s);
  return s;
}

/** Why a Sheet name can't be used, or null. */
export function validateSheetName(project, sheetId, name) {
  const n = String(name ?? '').trim();
  if (!n) return 'A sheet needs a name.';
  if (n.includes('/')) return 'Use no "/" in a sheet name.';
  if (project.schematic.sheets.some((s) => s.id !== sheetId && s.name.toLowerCase() === n.toLowerCase())) return `There is already a sheet called ${n}.`;
  return null;
}

export function renameSheet(project, sheetId, name) {
  const bad = validateSheetName(project, sheetId, name);
  if (bad) throw new Error(bad);
  project.schematic.sheets.find((s) => s.id === sheetId).name = String(name).trim();
}

/** Move a Sheet by `by` places (−1 earlier, +1 later), clamped. */
export function moveSheet(project, sheetId, by) {
  const sheets = project.schematic.sheets;
  const i = sheets.findIndex((s) => s.id === sheetId);
  const j = Math.max(0, Math.min(sheets.length - 1, i + by));
  if (i < 0 || i === j) return false;
  const [s] = sheets.splice(i, 1);
  sheets.splice(j, 0, s);
  return true;
}

/** Delete a Sheet and its Components (the last Sheet can't be deleted). */
export function deleteSheet(project, sheetId) {
  const sheets = project.schematic.sheets;
  if (sheets.length < 2) throw new Error('A project keeps at least one sheet.');
  const i = sheets.findIndex((s) => s.id === sheetId);
  if (i < 0) return;
  sheets.splice(i, 1);
  pruneOrphans(project);
}

/** Add a drawing (markup, #59) to a Sheet with a new id. Returns it. */
export function addDrawing(project, sheet, d) {
  sheet.drawings ||= [];
  const nd = { ...structuredClone(d), id: uid('d') };
  sheet.drawings.push(nd);
  return nd;
}
