// The Board's 3D preview (#40): the board as the fab files make it, and a body on every Footprint.
// DOM-free, so it is unit-tested; the Board editor's 2D | 3D switch shows it in the 3D viewer.
//
// The layers come from the fab files themselves (fabFiles, read back as the Gerber tab does), so
// the preview is what the board house gets: copper with its Zone fills, the solder mask's openings,
// silkscreen (Footprint graphics, Reference and Value text, board drawings), and the drills. The
// board body is the Outline less every hole, extruded through the stack's thickness. Each placed
// Footprint gets its 3D model (ADR-0016) on its side of the board, or, with no model, a grey box
// the size of its courtyard (board-only Footprints, a mounting hole or a logo, get nothing).
//
// Parts come out as the viewer takes them: { key, positions (mm, triangles), color, … } in its
// frame (X = x, Y = -y, Z up from the board's top surface).
import ClipperLib from 'clipper-lib';
import { Earcut } from 'three/src/extras/Earcut.js';
import { fabFiles } from '../core/fab.js';
import { readGerber, gerberShapes } from '../core/gerber/read.js';
import { readExcellon, drillShapes } from '../core/gerber/excellon.js';
import { boardArea } from '../core/zones.js';
import { bfFootprint, bfRef } from '../core/footprint.js';
import { modelMesh, placeholderMesh, isMetal, materialColor } from '../library/models.js';
import { holeKernel } from '../library/holes.js';

const CL = ClipperLib;
const MM = 1e6;
export const BOARD_COLORS = {
  substrate: '#bba86f', // bare FR-4, seen at the edges and in mask openings without copper
  mask: '#1d6337',
  maskOnCopper: '#2f7d48',
  copper: materialColor('gold'), // exposed copper, as ENIG
  silk: '#f2f2f2',
  barrel: materialColor('gold'),
  body: '#8a8f98',
};
// heights above the top surface (mm); the bottom side mirrors them below the board
const Z = { copper: 0.035, mask: 0.05, silk: 0.062 };

// ---------------------------------------------------------------- 2D areas (clipper, nm)

const P = (ring) => ring.map(([x, y]) => ({ X: Math.round(x), Y: Math.round(y) }));

function run(type, subj, clip = [], tree = false) {
  const c = new CL.Clipper();
  if (subj.length) c.AddPaths(subj, CL.PolyType.ptSubject, true);
  if (clip.length) c.AddPaths(clip, CL.PolyType.ptClip, true);
  const out = tree ? new CL.PolyTree() : new CL.Paths();
  c.Execute(type, out, CL.PolyFillType.pftNonZero, CL.PolyFillType.pftNonZero);
  return out;
}
const union = (a, b = []) => run(CL.ClipType.ctUnion, [...a, ...b]);
const minus = (a, b) => (a.length && b.length ? run(CL.ClipType.ctDifference, a, b) : a);
const meet = (a, b) => (a.length && b.length ? run(CL.ClipType.ctIntersection, a, b) : []);

/** One shape's rings as paths that fill by non-zero (even-odd within the shape, as Gerber does). */
function shapePaths(s) {
  const rings = s.rings.filter((r) => r.length >= 3).map(P);
  if (rings.length === 1) return CL.Clipper.Orientation(rings[0]) ? rings : [rings[0].reverse()];
  const c = new CL.Clipper();
  c.AddPaths(rings, CL.PolyType.ptSubject, true);
  const out = new CL.Paths();
  c.Execute(CL.ClipType.ctUnion, out, CL.PolyFillType.pftEvenOdd, CL.PolyFillType.pftEvenOdd);
  return out;
}

/**
 * What a list of Gerber shapes ([{ dark, rings }], in drawing order) covers, as clipper paths: dark
 * shapes add, clear ones erase what is under them. Runs of one polarity go in one operation.
 */
export function shapesArea(shapes) {
  let acc = [], batch = [], dark = true;
  const flush = () => { if (batch.length) acc = dark ? union(acc, batch) : minus(acc, batch); batch = []; };
  for (const s of shapes) {
    if (s.dark !== dark) { flush(); dark = s.dark; }
    batch.push(...shapePaths(s));
  }
  flush();
  return acc;
}

/** Paths as polygons with their holes: [[outer, ...holes]] (each a list of [x, y] nm). */
export function polygons(paths) {
  if (!paths.length) return [];
  const tree = run(CL.ClipType.ctUnion, paths, [], true), out = [];
  const walk = (node) => {
    for (const outer of node.Childs()) {
      out.push([outer.Contour(), ...outer.Childs().map((hl) => hl.Contour())].map((r) => r.map((q) => [q.X, q.Y])));
      for (const hl of outer.Childs()) walk(hl); // islands inside holes
    }
  };
  walk(tree);
  return out;
}

// ---------------------------------------------------------------- triangles (mm)

const V = ([x, y]) => [x / MM, -y / MM];

/** A flat face over polygons (with holes) at height z (mm): triangles. */
function face(out, polys, z) {
  for (const poly of polys) {
    const flat = [], holes = [];
    poly.forEach((ring, i) => { if (i) holes.push(flat.length / 2); for (const p of ring) flat.push(...V(p)); });
    const idx = Earcut.triangulate(flat, holes, 2);
    for (const k of idx) out.push(flat[2 * k], flat[2 * k + 1], z);
  }
  return out;
}

/** The side walls of polygons' rings between heights z0 and z1 (mm). */
function walls(out, polys, z0, z1) {
  for (const poly of polys) for (const ring of poly) {
    for (let i = 0; i < ring.length; i++) {
      const [ax, ay] = V(ring[i]), [bx, by] = V(ring[(i + 1) % ring.length]);
      out.push(ax, ay, z0, bx, by, z0, bx, by, z1, ax, ay, z0, bx, by, z1, ax, ay, z1);
    }
  }
  return out;
}

/** An open tube (a plated hole's wall): centre [x, y] nm, radius nm, from z0 to z1 (mm). */
function tube(out, c, r, z0, z1) {
  const n = Math.max(12, Math.min(32, Math.ceil(r / 25_000)));
  const ring = Array.from({ length: n }, (_, k) => [c[0] + r * Math.cos((2 * Math.PI * k) / n), c[1] + r * Math.sin((2 * Math.PI * k) / n)]);
  return walls(out, [[ring]], z0, z1);
}

// ---------------------------------------------------------------- the board

const fillIds = new WeakMap();
let nextFill = 1;
/** A signature of what the preview is made from: it needs rebuilding when this changes. */
export function boardSignature(project, fills = new Map()) {
  const { schematic: _s, ...rest } = project;
  const f = [...fills].map(([id, fill]) => { if (fill && typeof fill === 'object' && !fillIds.has(fill)) fillIds.set(fill, nextFill++); return `${id}:${fill && typeof fill === 'object' ? fillIds.get(fill) : ''}`; });
  return JSON.stringify(rest) + '|' + f.join(',') + (holeKernel() ? '|holes' : ''); // holes cut once their kernel is in
}

/**
 * The Board in 3D: { parts, thickness (mm), outline (whether the Outline is closed) }. `fills`: the
 * Zone fills (id -> fill), as the Board editor keeps them.
 */
export function boardMesh(project, { fills = new Map() } = {}) {
  const board = project.board, T = (board.stack?.thickness || 1.6 * MM) / MM;
  const layer = {};
  for (const f of fabFiles(project, { fills, date: '2000-01-01T00:00:00Z' })) {
    layer[f.layer] = f.kind === 'drill' ? readExcellon(f.text) : readGerber(f.text);
  }
  const shapes = (name) => (layer[name] ? gerberShapes(layer[name]) : []);
  const drills = ['PTH', 'NPTH'].flatMap((k) => (layer[k] ? drillShapes(layer[k]) : []));
  const holes = shapesArea(drills);

  const parts = [];
  // the board body: the Outline less every hole (no closed Outline: a slab round what's placed)
  let area = boardArea(board.outline || []) || [];
  const closed = area.length > 0;
  if (!closed) area = fallbackArea(project);
  const body = polygons(minus(area, holes));
  if (body.length) {
    const slab = [];
    face(slab, body, 0); face(slab, body, -T); walls(slab, body, -T, 0);
    parts.push({ key: 'board', positions: slab, color: BOARD_COLORS.substrate });
  }
  const boardOnly = minus(area, holes);

  // each side: exposed copper, mask (lighter over copper), silk
  for (const side of ['F', 'B']) {
    const z = (h) => (side === 'F' ? h : -T - h);
    const cu = meet(shapesArea(shapes(`${side}.Cu`)), boardOnly);
    const open = shapesArea(shapes(`${side}.Mask`));
    const bare = meet(cu, open), covered = minus(cu, open);
    const mask = minus(minus(boardOnly, open), cu);
    const silk = meet(minus(shapesArea(shapes(`${side}.SilkS`)), open), boardOnly);
    const add = (paths, h, color, extra = {}) => { const polys = polygons(paths); if (polys.length) parts.push({ key: null, positions: face([], polys, z(h)), color, ...extra }); };
    add(bare, Z.copper, BOARD_COLORS.copper, { metal: true });
    add(mask, Z.mask, BOARD_COLORS.mask);
    add(covered, Z.mask, BOARD_COLORS.maskOnCopper);
    add(silk, Z.silk, BOARD_COLORS.silk);
  }

  // plated holes' walls
  const barrels = [];
  for (const hl of layer.PTH?.holes || []) tube(barrels, hl.at, hl.d / 2, -T - Z.copper, Z.copper);
  if (barrels.length) parts.push({ key: null, positions: barrels, color: BOARD_COLORS.barrel, metal: true });

  // the Footprints' bodies
  for (const bf of board.footprints || []) parts.push(...footprintBody(project, bf, T));
  return { parts, thickness: T, outline: closed };
}

/** With no closed Outline: a rectangle round the Footprints (or a 50 mm square), 3 mm out. */
function fallbackArea(project) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const bf of project.board.footprints || []) { x0 = Math.min(x0, bf.at[0]); y0 = Math.min(y0, bf.at[1]); x1 = Math.max(x1, bf.at[0]); y1 = Math.max(y1, bf.at[1]); }
  if (x0 === Infinity) [x0, y0, x1, y1] = [0, 0, 50 * MM, 50 * MM];
  const m = 3 * MM;
  return [P([[x0 - m, y0 - m], [x1 + m, y0 - m], [x1 + m, y1 + m], [x0 - m, y1 + m]])];
}

/**
 * A placed Footprint's body as viewer parts (key 'fp:<id>'): its model, or a grey courtyard box,
 * moved, turned and (on the back) flipped under the board, as fpTransform places its pads.
 */
export function footprintBody(project, bf, T = (project.board.stack?.thickness || 1.6 * MM) / MM) {
  const fp = bfFootprint(project, bf);
  if (!fp) return [];
  let mesh;
  try {
    mesh = fp.model ? modelMesh(fp, fp.model) : bf.componentId ? [placeholderMesh(fp)] : [];
  } catch { mesh = bf.componentId ? [placeholderMesh(fp)] : []; }
  const t = ((bf.rot || 0) * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t), back = bf.side === 'B', m = back ? -1 : 1;
  const ax = bf.at[0] / MM, ay = bf.at[1] / MM;
  // in the Footprint's frame (mm, +y down): x' = x·m; board x = at + x'c + y s, y = at - x's + y c
  const pos = (X, Y, Zv) => { const x = X * m, y = -Y; return [ax + x * c + y * s, -(ay - x * s + y * c), back ? -T - Zv : Zv]; };
  const dir = (X, Y, Zv) => { const x = X * m, y = -Y; return [x * c + y * s, -(-x * s + y * c), back ? -Zv : Zv]; };
  const key = `fp:${bf.id}`, ref = bfRef(project, bf);
  return mesh.filter((p) => p.positions?.length).map((p) => {
    const positions = new Array(p.positions.length);
    for (let i = 0; i < p.positions.length; i += 3) { const q = pos(p.positions[i], p.positions[i + 1], p.positions[i + 2]); positions[i] = q[0]; positions[i + 1] = q[1]; positions[i + 2] = q[2]; }
    let normals;
    if (p.normals) {
      normals = new Array(p.normals.length);
      for (let i = 0; i < p.normals.length; i += 3) { const q = dir(p.normals[i], p.normals[i + 1], p.normals[i + 2]); normals[i] = q[0]; normals[i + 1] = q[1]; normals[i + 2] = q[2]; }
    }
    return { key, ref, positions, ...(normals ? { normals } : {}), color: p.color || BOARD_COLORS.body, clear: !!p.clear, metal: isMetal(p.material) };
  });
}
