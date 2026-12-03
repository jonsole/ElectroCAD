// Reading 3D model files as a Footprint's model (ADR-0016): 3MF, GLB and STL, as DabbleCAD and
// most CAD tools write them, and DabbleCAD designs (io/dabble.js). DOM-free: plain bytes in, parts
// out, so the same code runs in the tests.
//
//   readModelFile(name, bytes) -> { name, parts: [{ name, color, clear, positions }], notes }
//
// positions are triangles (Float32Array, x y z …) in millimetres, Z up, as DabbleCAD has them;
// a part is one colour. GLB is in metres with Y up (glTF), so it is scaled and turned; 3MF says
// its unit; STL is taken as millimetres.
import { unzip } from '../core/zip.js';
import { parseXml } from './xml.js';
import { readDabble } from './dabble.js';
import { loadHoleKernel } from '../library/holes.js';

const GREY = '#8a8f98';
export const MODEL_EXTENSIONS = ['dabble', '3mf', 'glb', 'stl'];

/** Read a model file by its extension. Throws a message for the user when it can't. */
export async function readModelFile(name, bytes) {
  const ext = String(name).split('.').pop().toLowerCase();
  const base = String(name).replace(/\.[^.]+$/, '');
  let r;
  if (ext === 'dabble') {
    const text = new TextDecoder().decode(bytes);
    if (/"hole"\s*:\s*true/.test(text)) await loadHoleKernel(); // it has holes to cut
    r = readDabble(text);
  }
  else if (ext === '3mf') r = await read3mf(bytes);
  else if (ext === 'glb') r = readGlb(bytes);
  else if (ext === 'stl') r = readStl(bytes);
  else throw new Error(`ElectroCAD can't read .${ext} models: use a DabbleCAD design (.dabble), 3MF, GLB or STL.`);
  if (!r.parts.length) throw new Error(`${name} has no triangles in it.`);
  // DabbleCAD's 3MF and GLB exports number every object (Body_1, Lead 1_2, …): drop the numbers
  if (ext !== 'dabble' && r.parts.length > 1 && r.parts.every((p) => /._\d+$/.test(p.name))) r.parts.forEach((p) => { p.name = p.name.replace(/_\d+$/, ''); });
  return { name: r.name && r.name !== 'DabbleCAD design' ? r.name : base, parts: r.parts, notes: r.notes || [] };
}

// ---------------------------------------------------------------- STL

/** STL, binary or text: one grey part (STL has no colours), millimetres. */
export function readStl(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const binary = bytes.length >= 84 && 84 + dv.getUint32(80, true) * 50 === bytes.length;
  let pos;
  if (binary) {
    const n = dv.getUint32(80, true);
    pos = new Float32Array(n * 9);
    for (let t = 0; t < n; t++) for (let k = 0; k < 9; k++) pos[t * 9 + k] = dv.getFloat32(84 + t * 50 + 12 + k * 4, true);
  } else {
    const text = new TextDecoder().decode(bytes), v = [];
    const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
    for (let m; (m = re.exec(text));) v.push(+m[1], +m[2], +m[3]);
    if (!/^\s*solid/.test(text) || v.length % 9) throw new Error('This STL file is damaged.');
    pos = Float32Array.from(v);
  }
  return { parts: pos.length ? [{ name: 'Body', color: GREY, clear: false, positions: pos }] : [] };
}

// ---------------------------------------------------------------- 3MF

const UNITS = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };
const local = (n) => n.replace(/^.*:/, '');
const kids = (el, name) => el.children.filter((c) => local(c.name) === name);
const kid = (el, name) => kids(el, name)[0] || null;
/** A 3MF transform "m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32" (rows; the last is the move). */
function tf3mf(s) {
  const v = String(s || '').trim().split(/\s+/).map(Number);
  if (v.length !== 12 || v.some((x) => !Number.isFinite(x))) return null;
  return (p) => [p[0] * v[0] + p[1] * v[3] + p[2] * v[6] + v[9], p[0] * v[1] + p[1] * v[4] + p[2] * v[7] + v[10], p[0] * v[2] + p[1] * v[5] + p[2] * v[8] + v[11]];
}
const hex = (c) => (/^#[0-9a-f]{6}/i.test(c || '') ? c.slice(0, 7).toLowerCase() : null);

/** 3MF (a zip with 3D/3dmodel.model): every build item, each colour a part, named by its object. */
export async function read3mf(bytes) {
  const files = await unzip(bytes);
  const f = files.find((x) => /(^|\/)3D\/[^/]+\.model$/i.test(x.name)) || files.find((x) => /\.model$/i.test(x.name));
  if (!f) throw new Error('This 3MF file has no model in it.');
  const root = parseXml(new TextDecoder().decode(f.bytes));
  const model = local(root.name) === 'model' ? root : root.children.find((c) => local(c.name) === 'model');
  if (!model) throw new Error('This 3MF file has no model in it.');
  const k = UNITS[model.attr('unit', 'millimeter')] ?? 1;
  const res = kid(model, 'resources'), build = kid(model, 'build');
  if (!res || !build) throw new Error('This 3MF file has no model in it.');
  // colours: basematerials and colour groups, by id then index
  const palettes = new Map();
  for (const bm of kids(res, 'basematerials')) palettes.set(bm.attr('id'), kids(bm, 'base').map((b) => hex(b.attr('displaycolor'))));
  for (const cg of kids(res, 'colorgroup')) palettes.set(cg.attr('id'), kids(cg, 'color').map((c) => hex(c.attr('color'))));
  const objects = new Map(kids(res, 'object').map((o) => [o.attr('id'), o]));
  const groups = new Map(); // name|colour -> [numbers]
  const add = (name, color, tri) => { const key = `${name}|${color}`; if (!groups.has(key)) groups.set(key, { name, color, pos: [] }); groups.get(key).pos.push(...tri); };
  const emit = (id, place, depth = 0) => {
    const o = objects.get(id);
    if (!o || depth > 16) return;
    const name = o.attr('name') || `Object ${id}`;
    const mesh = kid(o, 'mesh');
    if (mesh) {
      const verts = kids(kid(mesh, 'vertices') || { children: [] }, 'vertex').map((v) => place([+v.attr('x'), +v.attr('y'), +v.attr('z')]));
      const opid = o.attr('pid'), oidx = +(o.attr('pindex') ?? 0);
      for (const t of kids(kid(mesh, 'triangles') || { children: [] }, 'triangle')) {
        const a = verts[+t.attr('v1')], b = verts[+t.attr('v2')], c = verts[+t.attr('v3')];
        if (!a || !b || !c) continue;
        const pid = t.attr('pid', opid), idx = t.attr('p1') != null ? +t.attr('p1') : oidx;
        add(name, palettes.get(pid)?.[idx] || GREY, [...a, ...b, ...c]);
      }
    }
    for (const c of kids(kid(o, 'components') || { children: [] }, 'component')) {
      const t = tf3mf(c.attr('transform'));
      emit(c.attr('objectid'), t ? (p) => place(t(p)) : place, depth + 1);
    }
  };
  // transforms are in the file's unit: points go through them all, then into millimetres
  const toMm = (p) => [p[0] * k, p[1] * k, p[2] * k];
  for (const item of kids(build, 'item')) {
    const t = tf3mf(item.attr('transform'));
    emit(item.attr('objectid'), t ? (p) => toMm(t(p)) : toMm);
  }
  return { parts: [...groups.values()].map((g) => ({ name: g.name, color: g.color, clear: false, positions: Float32Array.from(g.pos) })) };
}

// ---------------------------------------------------------------- GLB (binary glTF)

const COMP = { 5120: [Int8Array, 1], 5121: [Uint8Array, 1], 5122: [Int16Array, 2], 5123: [Uint16Array, 2], 5125: [Uint32Array, 4], 5126: [Float32Array, 4] };
const SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const NORM = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };
const srgb = (c) => { const v = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055; return Math.max(0, Math.min(255, Math.round(v * 255))); };
const toHex = (rgb) => '#' + rgb.map((c) => srgb(c).toString(16).padStart(2, '0')).join('');

function m4mul(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}
function nodeMatrix(n) {
  if (n.matrix?.length === 16) return n.matrix;
  const [x, y, z, w] = n.rotation || [0, 0, 0, 1], [sx, sy, sz] = n.scale || [1, 1, 1], [tx, ty, tz] = n.translation || [0, 0, 0];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}

/** GLB: every mesh in the scene, metres with Y up turned into millimetres with Z up; a part per material (or vertex colour). */
export function readGlb(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 20 || dv.getUint32(0, true) !== 0x46546c67) throw new Error('This isn\'t a GLB file (a .gltf with separate files can\'t be read: save it as .glb).');
  let o = 12, json = null, bin = null;
  while (o + 8 <= bytes.length) {
    const len = dv.getUint32(o, true), type = dv.getUint32(o + 4, true), chunk = bytes.subarray(o + 8, o + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(chunk));
    else if (type === 0x004e4942) bin = chunk;
    o += 8 + len;
  }
  if (!json) throw new Error('This GLB file is damaged.');
  if ((json.extensionsRequired || []).length) throw new Error(`This GLB file needs ${json.extensionsRequired.join(', ')} (compressed?), which ElectroCAD can't read. Save it without compression.`);
  const read = (i) => {
    const a = json.accessors[i], bv = json.bufferViews[a.bufferView];
    const [Arr, size] = COMP[a.componentType], n = SIZE[a.type], stride = bv.byteStride || size * n;
    const base = (bv.byteOffset || 0) + (a.byteOffset || 0), out = new Array(a.count * n);
    const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
    const get = { 5120: 'getInt8', 5121: 'getUint8', 5122: 'getInt16', 5123: 'getUint16', 5125: 'getUint32', 5126: 'getFloat32' }[a.componentType];
    for (let e = 0; e < a.count; e++) for (let c = 0; c < n; c++) {
      let v = view[get](base + e * stride + c * size, true);
      if (a.normalized && NORM[a.componentType]) v /= NORM[a.componentType];
      out[e * n + c] = v;
    }
    void Arr;
    return { data: out, n };
  };
  if (!bin && (json.accessors || []).length) throw new Error('This GLB file keeps its data in other files, which ElectroCAD can\'t read.');
  // Y up, metres -> Z up, millimetres
  const ROOT = [1000, 0, 0, 0, 0, 0, 1000, 0, 0, -1000, 0, 0, 0, 0, 0, 1];
  const groups = new Map();
  const add = (name, color, tri) => { const key = `${name}|${color}`; if (!groups.has(key)) groups.set(key, { name, color, clear: false, pos: [] }); const g = groups.get(key); g.pos.push(...tri); return g; };
  const visit = (ni, parent, depth = 0) => {
    const n = json.nodes?.[ni];
    if (!n || depth > 64) return;
    const m = m4mul(parent, nodeMatrix(n));
    const mesh = n.mesh != null ? json.meshes?.[n.mesh] : null;
    for (const p of mesh?.primitives || []) {
      if ((p.mode ?? 4) !== 4 || p.attributes?.POSITION == null) continue;
      const P = read(p.attributes.POSITION).data, idx = p.indices != null ? read(p.indices).data : null;
      const mat = json.materials?.[p.material], col = p.attributes.COLOR_0 != null ? read(p.attributes.COLOR_0) : null;
      // glTF's own default is white (so vertex colours show as they are); grey only when there's no colour at all
      const f = mat?.pbrMetallicRoughness?.baseColorFactor || (col || mat ? [1, 1, 1, 1] : [0.54, 0.56, 0.6, 1]);
      const name = n.name || mesh.name || 'Part', clear = (f[3] ?? 1) < 0.9 || mat?.alphaMode === 'BLEND';
      const count = idx ? idx.length : P.length / 3;
      const pt = (v) => { const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2]; return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]]; };
      for (let t = 0; t + 2 < count; t += 3) {
        const v = [0, 1, 2].map((k) => (idx ? idx[t + k] : t + k));
        let color = toHex(f.slice(0, 3));
        if (col) color = toHex([0, 1, 2].map((c) => col.data[v[0] * col.n + c] * f[c]));
        const g = add(name, color, [...pt(v[0]), ...pt(v[1]), ...pt(v[2])]);
        if (clear) g.clear = true;
      }
    }
    for (const c of n.children || []) visit(c, m, depth + 1);
  };
  const scene = json.scenes?.[json.scene ?? 0];
  for (const ni of scene?.nodes || (json.nodes || []).map((_, i) => i)) visit(ni, ROOT);
  return { parts: [...groups.values()].map((g) => ({ name: g.name, color: g.color, clear: g.clear, positions: Float32Array.from(g.pos) })) };
}
