// DabbleCAD designs (.dabble): writing a Footprint's 3D model or the populated Board for DabbleCAD,
// and reading a design back as a Footprint's model (ADR-0016). DOM-free.
//
// A .dabble file is JSON: { app: 'DabbleCAD', version: 1, name, nodes, meshes, workplane, … }. A node
// is a shape { type: 'shape', kind, params, color, matrix } or a group { type: 'group', mode,
// children, matrix }; matrices are 4×4, column-major (three.js), millimetres, Z up. DabbleCAD builds
// every shape at a nominal size and then sits it on its own centre: x and y centred on its box, its
// lowest point at z = 0 (a box is 20 mm a side, a cylinder 10 mm in radius and 20 mm tall); the
// matrix then scales and places it. An imported mesh is { kind: 'mesh', params: { mesh: { ref } } }
// with its triangles (float32, base64) in `meshes`, centred the same way.
//
// ElectroCAD's model frame is DabbleCAD's: x right, y up (the Footprint's y flipped), z up from the
// board's top, in mm. So a Footprint's model goes over as it is: boxes and cylinders as DabbleCAD
// boxes and cylinders (scaled and turned by their matrices; a box with all its edges rounded takes
// DabbleCAD's radius), leads, extrusions and boxes rounded only on their upright edges as meshes,
// and, for reference, the board under it and the pads (marked, and left out when read back). Holes
// (#149) go over as DabbleCAD holes: each shape a hole overlaps goes in a group with a copy of the
// hole, which DabbleCAD cuts as ElectroCAD does. The Board goes over with its bottom face on the
// workplane and one group per part, named by its Reference.
//
// Reading rebuilds boxes (rounded too), cylinders and meshes, in groups that add (union) or bundle,
// and cuts holes out of the shapes in their group (holes.js). Anything else (cones, text,
// intersections, moved faces…) needs DabbleCAD's own geometry, so a design that uses it is refused
// with a note to export it from DabbleCAD as 3MF instead.
import { modelShapes, modelMesh, shapeMesh, materialColor, isClear, placeholderMesh, footprintBoardMesh, encodeTriangles, decodeTriangles, roundedBoxMesh, meshBounds } from '../library/models.js';
import { cutHoles, holeKernel } from '../library/holes.js';
import { bfFootprint, bfRef } from '../core/footprint.js';
import { boardMesh } from '../view/board3d.js';

const MM = 1e6;

// ---------------------------------------------------------------- 4×4 matrices (column-major)

const I = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
export function mul(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}
const T = (x, y, z) => { const m = I(); m[12] = x; m[13] = y; m[14] = z; return m; };
const S = (x, y, z) => { const m = I(); m[0] = x; m[5] = y; m[10] = z; return m; };
/** A 3×3 given by rows, as a 4×4. */
const rows3 = (r) => [r[0][0], r[1][0], r[2][0], 0, r[0][1], r[1][1], r[2][1], 0, r[0][2], r[1][2], r[2][2], 0, 0, 0, 0, 1];
const RX = (d) => { const t = (d * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t); return rows3([[1, 0, 0], [0, c, -s], [0, s, c]]); };
const RY = (d) => { const t = (d * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t); return rows3([[c, 0, s], [0, 1, 0], [-s, 0, c]]); };
const RZ = (d) => { const t = (d * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t); return rows3([[c, -s, 0], [s, c, 0], [0, 0, 1]]); };
/** ElectroCAD's turn [x, y, z] degrees: about x, then y, then z. */
const R = (rot) => (rot && rot.some(Boolean) ? mul(RZ(rot[2] || 0), mul(RY(rot[1] || 0), RX(rot[0] || 0))) : I());
export const apply = (m, x, y, z) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
const det3 = (m) => m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
const r6 = (v) => Math.round(v * 1e6) / 1e6;

/** A model's placement as a matrix (mm): turn about the origin, scale, then move. */
function placementMatrix(pl) {
  if (!pl) return I();
  const o = pl.offset || [0, 0, 0];
  return mul(T(o[0] / MM, -o[1] / MM, o[2] / MM), mul(S(pl.scale ?? 1, pl.scale ?? 1, pl.scale ?? 1), R(pl.rotate)));
}

// a cylinder is built along +Z from its base and then laid along its axis
const AXIS = { x: rows3([[0, 0, 1], [0, 1, 0], [-1, 0, 0]]), y: rows3([[1, 0, 0], [0, 0, -1], [0, 1, 0]]), z: I() };

// ---------------------------------------------------------------- writing

let next = 1;
const uid = (p = 'n') => `${p}ecad${Date.now().toString(36)}${(next++).toString(36)}`;

function shapeNode(kind, params, color, name, matrix, extra = {}) {
  return { id: uid(), type: 'shape', kind, name, params, color, hole: false, transparent: false, locked: false, hidden: false, matrix: matrix.map(r6), ...extra };
}
function groupNode(name, children, extra = {}) {
  const first = children.find((c) => !c.hole) || children[0];
  return { id: uid(), type: 'group', mode: 'bundle', name, children, color: first?.color || '#8a8f98', multicolor: true, hole: false, transparent: false, locked: false, hidden: false, matrix: I(), ...extra };
}

/** Triangles (mm) as a DabbleCAD mesh node: they are stored as given, and its matrix puts DabbleCAD's centred copy back where they are. */
function meshNode(meshes, positions, color, name, extra = {}) {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const [x, y, z] = [positions[i], positions[i + 1], positions[i + 2]];
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z;
  }
  const id = uid('m');
  meshes[id] = encodeTriangles(positions);
  return shapeNode('mesh', { mesh: { ref: id } }, color, name, T((x0 + x1) / 2, (y0 + y1) / 2, z0), extra);
}

/** Move triangles (mm) by a matrix. */
function moved(positions, m) {
  const out = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) { const v = apply(m, positions[i], positions[i + 1], positions[i + 2]); out[i] = v[0]; out[i + 1] = v[1]; out[i + 2] = v[2]; }
  return out;
}

/** A model's nodes, each moved by `place` (mm): boxes and cylinders as themselves, the rest as meshes. */
function modelNodes(fp, model, meshes, place = I()) {
  const nodes = [];
  if (!model) {
    const p = placeholderMesh(fp);
    nodes.push(meshNode(meshes, moved(p.positions, place), p.color, 'Body (no model)'));
    return nodes;
  }
  if (model.source === 'mesh') {
    for (const p of modelMesh(fp, model)) nodes.push(meshNode(meshes, moved(p.positions, place), p.color, p.name || 'Part', p.clear ? { transparent: true } : {}));
    return nodes;
  }
  const M = mul(place, placementMatrix(model.placement));
  const node = (s, extra) => {
    const color = materialColor(s.material, s.color), name = s.name || s.kind;
    const [x, y, z] = (s.at || [0, 0, 0]);
    const base = T(x / MM, -y / MM, z / MM);
    const [sx, sy, sz] = (s.size || [MM, MM, MM]).map((v) => v / MM), e = (s.edgeRadius || 0) / MM;
    // DabbleCAD rounds every edge of its 20 mm box, then scales it: all edges rounded fits (exactly on a cube)
    if (s.kind === 'box' && !(s.radius > (s.edgeRadius || 0))) return shapeNode('box', { radius: e > 0 ? Math.min(9.99, r6((e * 20) / Math.min(sx, sy, sz))) : 0, steps: 10 }, color, name, mul(M, mul(base, mul(R(s.rot), S(sx / 20, sy / 20, sz / 20)))), extra);
    if (s.kind === 'cylinder') {
      const r = (s.r || MM) / MM, h = (s.h || MM) / MM;
      return shapeNode('cylinder', { sides: 32, bevel: 0, segments: 4 }, color, name, mul(M, mul(base, mul(R(s.rot), mul(AXIS[s.axis] || I(), S(r / 10, r / 10, h / 20))))), extra);
    }
    const part = shapeMesh(fp, s);
    return part.positions.length ? meshNode(meshes, moved(part.positions, M), color, name, extra) : null;
  };
  const shapes = modelShapes(fp, model), holes = shapes.filter((s) => s.hole).map((s) => ({ s, box: meshBounds([shapeMesh(fp, s)]) })).filter((x) => x.box);
  const meets = (a, b) => a.min.every((v, i) => v < b.max[i] && b.min[i] < a.max[i]);
  const used = new Set();
  for (const s of shapes.filter((x) => !x.hole)) {
    const extra = isClear(s.material) ? { transparent: true } : {}, n = node(s, extra);
    if (!n) continue;
    const box = holes.length && meshBounds([shapeMesh(fp, s)]), cut = box ? holes.filter((x) => meets(box, x.box)) : [];
    if (!cut.length) { nodes.push(n); continue; }
    cut.forEach((x) => used.add(x));
    // a group that cuts: the shape and copies of the holes that reach it, in the shape's colour
    nodes.push({ ...groupNode(n.name, [n, ...cut.map((x) => node(x.s, { hole: true })).filter(Boolean)]), mode: 'union', multicolor: false, color: n.color, ...extra });
  }
  // holes that reach nothing stay holes (DabbleCAD shows them see-through)
  for (const x of holes) if (!used.has(x)) { const n = node(x.s, { hole: true }); if (n) nodes.push(n); }
  return nodes;
}

function design(name, nodes, meshes) {
  return JSON.stringify({ app: 'DabbleCAD', version: 1, name, nodes, meshes, workplane: { width: 200, length: 200, snap: 1, units: 'mm' }, notes: [], laser: null, variables: [] });
}

// marks what DabbleCAD gets only to design against; reading the design back leaves it out
const REFERENCE = { electrocad: 'reference', locked: true };

/**
 * A Footprint's model as a DabbleCAD design (text): the model's shapes, and for reference the board
 * under it (1.6 mm, its top at z = 0) and the pads.
 */
export function footprintDabble(fp, name = fp.name || 'Footprint') {
  const meshes = {};
  const nodes = modelNodes(fp, fp.model || null, meshes);
  const ref = [];
  const board = footprintBoardMesh(fp);
  const slab = board.find((p) => p.key === 'board');
  if (slab) ref.push(meshNode(meshes, Float32Array.from(slab.positions), '#2c6b3f', 'Board (reference)', REFERENCE));
  const pads = board.filter((p) => p.key?.startsWith('pad:')).flatMap((p) => p.positions);
  if (pads.length) ref.push(meshNode(meshes, Float32Array.from(pads), '#d9b45a', 'Pads (reference)', REFERENCE));
  if (ref.length) nodes.push(groupNode('ElectroCAD reference (not part of the model)', ref, REFERENCE));
  return design(name, nodes, meshes);
}

/**
 * The populated Board as a DabbleCAD design (text), to design an enclosure round it: the board
 * (with its holes) with its bottom face on the workplane, and a group per placed part named by its
 * Reference: its model, or a box the size of its courtyard. Back-side parts hang underneath.
 */
export function boardDabble(project, name = project.name || 'Board') {
  const meshes = {}, nodes = [];
  const thick = (project.board.stack?.thickness || 1.6 * MM) / MM;
  const lift = T(0, 0, thick);
  const body = boardMesh(project).parts.find((p) => p.key === 'board');
  if (body) nodes.push(meshNode(meshes, moved(body.positions, lift), '#2c6b3f', 'Board'));
  for (const bf of project.board.footprints || []) {
    const fp = bfFootprint(project, bf);
    if (!fp || (!fp.model && !bf.componentId)) continue; // a mounting hole, a logo: nothing to show
    const t = ((bf.rot || 0) * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t), back = bf.side === 'B', m = back ? -1 : 1;
    // the Footprint's model frame -> the board's (as fpTransform places its pads), on its side
    const place = mul(lift, [m * c, m * s, 0, 0, -s, c, 0, 0, 0, 0, back ? -1 : 1, 0, bf.at[0] / MM, -bf.at[1] / MM, back ? -thick : 0, 1]);
    const parts = modelNodes(fp, fp.model || null, meshes, place);
    const ref = bfRef(project, bf) || fp.name;
    if (parts.length) nodes.push(groupNode(ref, parts));
  }
  return design(name, nodes, meshes);
}

// ---------------------------------------------------------------- reading

const KIND_NAMES = { cone: 'cones', sphere: 'spheres', text: 'text', torus: 'tori', tube: 'tubes', polygon: 'polygons', extrusion: 'scribbles', profile: 'profiles' };

/** A unit box as DabbleCAD builds it: 20 mm, centred on x and y, z from 0 to 20. */
function unitBox() {
  const out = [], c = (x, y, z) => [x * 10, y * 10, z * 20];
  const q = (a, b, d, e) => out.push(...a, ...b, ...d, ...a, ...d, ...e);
  const [b0, b1, b2, b3, t0, t1, t2, t3] = [c(-1, -1, 0), c(1, -1, 0), c(1, 1, 0), c(-1, 1, 0), c(-1, -1, 1), c(1, -1, 1), c(1, 1, 1), c(-1, 1, 1)];
  q(b0, b3, b2, b1); q(t0, t1, t2, t3); q(b0, b1, t1, t0); q(b1, b2, t2, t1); q(b2, b3, t3, t2); q(b3, b0, t0, t3);
  return out;
}
/** A unit cylinder: radius 10 round Z, z from 0 to 20, with `sides` sides. */
function unitCylinder(sides) {
  const out = [], n = Math.max(3, Math.min(96, Math.round(sides) || 48));
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * 2 * Math.PI, a1 = ((i + 1) / n) * 2 * Math.PI;
    const p = (a, z) => [10 * Math.cos(a), 10 * Math.sin(a), z];
    out.push(0, 0, 0, ...p(a1, 0), ...p(a0, 0), 0, 0, 20, ...p(a0, 20), ...p(a1, 20));
    out.push(...p(a0, 0), ...p(a1, 0), ...p(a1, 20), ...p(a0, 0), ...p(a1, 20), ...p(a0, 20));
  }
  return out;
}
/** Triangles centred as DabbleCAD centres a shape: x and y on their box's middle, lowest point at 0. */
function centred(pos) {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < pos.length; i += 3) { if (pos[i] < x0) x0 = pos[i]; if (pos[i] > x1) x1 = pos[i]; if (pos[i + 1] < y0) y0 = pos[i + 1]; if (pos[i + 1] > y1) y1 = pos[i + 1]; if (pos[i + 2] < z0) z0 = pos[i + 2]; }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, out = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 3) { out[i] = pos[i] - cx; out[i + 1] = pos[i + 1] - cy; out[i + 2] = pos[i + 2] - z0; }
  return out;
}

/**
 * A DabbleCAD design as model parts: { name, parts: [{ name, color, clear, positions (Float32, mm) }],
 * notes: [approximations] }. Throws, saying what it can't rebuild, when the design needs DabbleCAD's
 * own geometry. Parts ElectroCAD wrote for reference (the board, the pads) are left out.
 */
export function readDabble(text) {
  let raw;
  try { raw = typeof text === 'string' ? JSON.parse(text) : text; } catch { throw new Error('This isn\'t a DabbleCAD design (it isn\'t JSON).'); }
  if (!raw || raw.app !== 'DabbleCAD' || !Array.isArray(raw.nodes)) throw new Error('This isn\'t a DabbleCAD design.');
  const notes = new Set(), cant = new Set();
  // each node adds { part, hole } to `sink`: a group that isn't a bundle cuts its holes out of its
  // shapes (a bundle's members act on their own, as in DabbleCAD)
  const walk = (node, parent, paint, label, sink) => {
    if (!node || node.hidden || node.electrocad === 'reference') return;
    const m = mul(parent, Array.isArray(node.matrix) && node.matrix.length === 16 ? node.matrix.map(Number) : I());
    if (node.shapeEdits?.length) { cant.add('moved faces or edges'); return; }
    if (node.round > 0 || node.edgeRounds?.length) notes.add('rounded edges come in square');
    const color = paint || (/^#[0-9a-f]{6}$/i.test(node.color || '') ? node.color.toLowerCase() : '#8a8f98');
    if (node.type === 'group') {
      if (node.mode === 'intersect') { cant.add('intersections'); return; }
      // a group that isn't multicolour is drawn in its own colour, as DabbleCAD draws it
      const own = node.multicolor || node.mode === 'bundle' ? paint : color;
      // a bundle's parts keep its name (a board's parts are groups named by Reference)
      const sub = node.mode === 'bundle' && node.name ? (label ? `${label}: ${node.name}` : node.name) : label;
      let mine = [];
      for (const c of node.children || []) walk(c, m, own, sub, mine);
      if (node.mode !== 'bundle' && mine.some((x) => x.hole)) {
        if (!holeKernel()) notes.add('holes couldn\'t be cut (the hole kernel didn\'t load)');
        const holes = mine.filter((x) => x.hole).map((x) => x.part.positions);
        mine = cutHoles(mine.filter((x) => !x.hole).map((x) => x.part), holes).map((part) => ({ part, hole: false }));
      }
      for (const x of mine) sink.push({ part: x.part, hole: x.hole || !!node.hole });
      return;
    }
    let local;
    if (node.kind === 'box') { const r = Math.min(9.99, Number(node.params?.radius) || 0); local = r > 0.01 ? roundedBoxMesh(10, 10, 20, r, r) : unitBox(); }
    else if (node.kind === 'cylinder') { local = unitCylinder(node.params?.sides ?? 48); if (node.params?.bevel > 0.001) notes.add('bevelled cylinders come in square'); }
    else if (node.kind === 'mesh') {
      const ref = node.params?.mesh?.ref, data = ref && raw.meshes?.[ref];
      if (!data) { cant.add('a mesh whose data is missing'); return; }
      local = centred(decodeTriangles(data));
    } else { cant.add(KIND_NAMES[node.kind] || `${node.kind} shapes`); return; }
    const flip = det3(m) < 0, out = new Float32Array(local.length);
    for (let i = 0; i < local.length; i += 9) for (let k = 0; k < 3; k++) {
      const src = i + 3 * (flip && k ? 3 - k : k), v = apply(m, local[src], local[src + 1], local[src + 2]);
      out[i + 3 * k] = v[0]; out[i + 3 * k + 1] = v[1]; out[i + 3 * k + 2] = v[2];
    }
    sink.push({ part: { name: label ? `${label}: ${node.name || node.kind}` : node.name || node.kind, color, clear: !!node.transparent, positions: out }, hole: !!node.hole });
  };
  const top = [];
  for (const n of raw.nodes) walk(n, I(), null, '', top);
  if (top.some((x) => x.hole)) notes.add('holes not in a group with what they cut are left out');
  const parts = top.filter((x) => !x.hole).map((x) => x.part);
  if (cant.size) throw new Error(`This design uses ${[...cant].join(', ')}, which only DabbleCAD can build. In DabbleCAD, export it as 3MF (File → Export → 3MF) and import that instead.`);
  if (!parts.length) throw new Error('This design has nothing to import (only hidden or reference parts).');
  return { name: raw.name || 'DabbleCAD design', parts, notes: [...notes] };
}
