// Footprint 3D models (#110, ADR-0016): package generators and simple shapes, turned into
// triangle meshes for the 3D views. DOM-free.
//
// A model is described in the Footprint's frame: x to the right, y down (as in 2D), z up from the
// board's top surface, in nm (ADR-0003). A generated model is its generator's shapes, built from its
// parameters (so "Convert to shapes" is just keeping them); a shapes model is its own list. Meshes
// come out in mm, in a right-handed frame for the viewer: X = x, Y = -y, Z = z, as flat lists of
// triangles (no index), one part per shape so a shape can be picked and highlighted.

import { arcCircle } from '../core/geom.js';

const MM = 1e6;
export const BOARD_THICKNESS = 1.6 * MM;

export const MATERIALS = [
  ['plastic-black', 'Black plastic', '#262626'],
  ['plastic-grey', 'Grey plastic', '#6b6f76'],
  ['plastic-beige', 'Beige plastic', '#d8c49a'],
  ['tin', 'Tin', '#c9ccd1'],
  ['gold', 'Gold', '#d9b45a'],
  ['copper', 'Copper', '#c87533'],
  ['ceramic', 'Ceramic', '#cfc7b5'],
  ['led-clear', 'Clear LED', '#e8f4ff'],
  ['led', 'Coloured LED', '#ff3030'],
];
/** The colour a shape is drawn in. */
export const materialColor = (material, color) => (material === 'led' && color ? color : (MATERIALS.find((m) => m[0] === material) || MATERIALS[0])[2]);
/** Materials that are see-through. */
export const isClear = (material) => material === 'led-clear' || material === 'led';

let next = 1;
const sid = (p = 's') => `${p}${Date.now().toString(36)}${(next++).toString(36)}`;
const r6 = (v) => Math.round(v);

// ---------------------------------------------------------------- the Footprint's geometry

const padsOf = (fp) => (fp?.pads || []).filter((p) => p.number !== '' && p.at);
const isSmd = (p) => !p.drill;

/** The box of a list of 2D points: { x0, y0, x1, y1 }, or null. */
function boxOf(pts) {
  if (!pts.length) return null;
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}
function shapePts(g) {
  if (g.type === 'rect') return [g.a, g.b];
  if (g.type === 'circle') return [[g.c[0] - g.r, g.c[1] - g.r], [g.c[0] + g.r, g.c[1] + g.r]];
  if (g.type === 'arc') return [g.start, g.mid, g.end];
  if (g.type === 'line' || g.type === 'poly' || g.type === 'polygon') return g.pts || [];
  return [];
}
/** The box of a Footprint's graphics on `layer`, or null. */
export const layerBox = (fp, layer) => boxOf((fp?.graphics || []).filter((g) => g.layer === layer && g.type !== 'text').flatMap(shapePts));
/** The box round the Footprint's pads (copper extents). */
export const padsBox = (fp) => boxOf(padsOf(fp).flatMap((p) => [[p.at[0] - p.size[0] / 2, p.at[1] - p.size[1] / 2], [p.at[0] + p.size[0] / 2, p.at[1] + p.size[1] / 2]]));
/** The courtyard's box, or null when the Footprint has none. */
export const courtyardBox = (fp) => layerBox(fp, 'F.CrtYd');
/** A pad's size as drawn (turned a quarter: width and height swap): [x, y]. */
const padExt = (p) => (Math.round((p.rot || 0) / 90) % 2 ? [p.size[1], p.size[0]] : p.size);

/**
 * The fab layer's box, when it is the body: an outline round the whole package, leads and all
 * (Eagle's tDocu often is), has edge pads inside it, so it isn't. A pad in the middle (a thermal
 * pad) doesn't count.
 */
export function fabBody(fp) {
  const fab = layerBox(fp, 'F.Fab');
  if (!fab || !(fab.x1 > fab.x0 && fab.y1 > fab.y0)) return null;
  const hx = (fab.x1 - fab.x0) / 2, hy = (fab.y1 - fab.y0) / 2, cx = (fab.x0 + fab.x1) / 2, cy = (fab.y0 + fab.y1) / 2;
  const edgePadInside = padsOf(fp).some((p) => Math.abs(p.at[0] - cx) < hx && Math.abs(p.at[1] - cy) < hy && (Math.abs(p.at[0] - cx) > hx * 0.5 || Math.abs(p.at[1] - cy) > hy * 0.5));
  return edgePadInside ? null : fab;
}

/**
 * Pads on all four sides (a QFP or QFN): { l, r, t, b (the pads on each side), centre (pads in the
 * middle), c (the centre) }, or null when the pads aren't round four sides.
 */
export function quadSides(fp) {
  const pads = padsOf(fp);
  if (pads.length < 8) return null;
  const pb = padsBox(fp), cx = (pb.x0 + pb.x1) / 2, cy = (pb.y0 + pb.y1) / 2;
  const hx = Math.max(...pads.map((p) => Math.abs(p.at[0] - cx))) || 1, hy = Math.max(...pads.map((p) => Math.abs(p.at[1] - cy))) || 1;
  const out = { l: [], r: [], t: [], b: [], centre: [], c: [cx, cy] };
  for (const p of pads) {
    const dx = (p.at[0] - cx) / hx, dy = (p.at[1] - cy) / hy;
    if (Math.abs(dx) < 0.6 && Math.abs(dy) < 0.6) out.centre.push(p);
    else if (Math.abs(dx) >= Math.abs(dy)) out[dx < 0 ? 'l' : 'r'].push(p);
    else out[dy < 0 ? 't' : 'b'].push(p);
  }
  return ['l', 'r', 't', 'b'].every((k) => out[k].length >= 2) ? out : null;
}

/** Where the package's body is, on the board: its fab outline, else the courtyard less 0.25 mm, else the pads. */
export function bodyBox(fp) {
  const fab = fabBody(fp);
  if (fab) return fab;
  const c = courtyardBox(fp), e = 0.25 * MM;
  if (c && c.x1 - c.x0 > 2 * e && c.y1 - c.y0 > 2 * e) return { x0: c.x0 + e, y0: c.y0 + e, x1: c.x1 - e, y1: c.y1 - e };
  return padsBox(fp) || { x0: -MM, y0: -MM, x1: MM, y1: MM };
}

// ---------------------------------------------------------------- generators

/**
 * Two rows of pads facing each other (SOIC, SOT, DIP): { axis ('x' when the rows sit left and right,
 * 'y' above and below), c (the centre), across (centre to centre between the rows), span (first to
 * last along a row), pitch, padLen (a pad's length across) }, or null.
 */
export function padRows(fp) {
  const pads = padsOf(fp);
  if (pads.length < 2) return null;
  const distinct = (k) => [...new Set(pads.map((p) => Math.round(p.at[k] / 1e5)))].length;
  const k = distinct(0) === 2 && distinct(1) !== 2 ? 0 : distinct(1) === 2 && distinct(0) !== 2 ? 1 : distinct(0) <= distinct(1) ? 0 : 1;
  const j = 1 - k;
  const vk = pads.map((p) => p.at[k]), vj = pads.map((p) => p.at[j]);
  const lo = Math.min(...vk), hi = Math.max(...vk);
  const along = [...new Set(vj.map((v) => Math.round(v / 1e4)))].sort((a, b) => a - b).map((v) => v * 1e4);
  const pitch = along.length > 1 ? Math.min(...along.slice(1).map((v, i) => v - along[i])) : 1.27 * MM;
  const c = [k === 0 ? (lo + hi) / 2 : (Math.min(...vj) + Math.max(...vj)) / 2, k === 1 ? (lo + hi) / 2 : (Math.min(...vj) + Math.max(...vj)) / 2];
  const lens = pads.filter((p) => p.at[k] === lo || p.at[k] === hi).map((p) => p.size[k]);
  return { axis: k === 0 ? 'x' : 'y', c, across: hi - lo, span: Math.max(...vj) - Math.min(...vj), pitch, padLen: lens.reduce((a, b) => a + b, 0) / (lens.length || 1) };
}

/** Families a Footprint's name suggests (KiCad-style names), or []. */
function nameHints(name = '') {
  const n = String(name);
  if (/^LED_D?(5|5\.0)mm|LED_D5/i.test(n)) return ['led5'];
  if (/PinHeader|PinSocket|Header/i.test(n)) return ['header'];
  if (/QFN|DFN/i.test(n)) return ['qfn'];
  if (/QFP|TQFP|LQFP|PQFP/i.test(n)) return ['qfp'];
  if (/SOT-223/i.test(n)) return ['sot223'];
  if (/SOT-23-5|SOT-23-6/i.test(n)) return ['sot23-5'];
  if (/SOT-23/i.test(n)) return ['sot23'];
  if (/^DIP|_DIP/i.test(n)) return ['dip'];
  if (/SOIC|SOP|SSOP|TSSOP/i.test(n)) return ['soic'];
  if (/Axial|DO-41|DO-35/i.test(n)) return ['axial'];
  if (/Radial|Disc/i.test(n)) return ['radial'];
  if (/^(R|C|L|LED|D)_\d{4}/.test(n)) return ['chip'];
  return [];
}
const chipPart = (name = '') => (/^R_/.test(name) ? 'resistor' : /^LED_/.test(name) ? 'led' : /^L_/.test(name) ? 'inductor' : /^D_/.test(name) ? 'diode' : 'capacitor');
/** A size the name states, e.g. "D" in "…_D5.0mm_…": mm as nm, or null. */
const nameSize = (name = '', key) => { const m = new RegExp(`_${key}(\\d+(?:\\.\\d+)?)mm`).exec(name); return m ? Number(m[1]) * MM : null; };

const SMALL = 0.05 * MM;

/** The families that fit the Footprint's pads, best first (any family can still be picked). */
export function fitFamilies(fp) {
  const hinted = nameHints(fp?.name);
  const found = fitByPads(fp);
  return [...new Set([...hinted, ...found])];
}

function fitByPads(fp) {
  const pads = padsOf(fp), n = pads.length;
  if (!n) return ['chip'];
  const smd = pads.every(isSmd), tht = pads.every((p) => !isSmd(p));
  const b = bodyBox(fp);
  const sides = new Set(pads.map((p) => (p.at[0] < b.x0 ? 'l' : p.at[0] > b.x1 ? 'r' : p.at[1] < b.y0 ? 't' : p.at[1] > b.y1 ? 'b' : 'in')));
  if (smd && n === 2) return ['chip', 'sot23', 'soic'];
  if (tht && n === 2) {
    const d = Math.hypot(pads[1].at[0] - pads[0].at[0], pads[1].at[1] - pads[0].at[1]);
    if (d >= 6 * MM) return ['axial', 'radial', 'led5'];
    const c = courtyardBox(fp);
    // a narrow courtyard round two pads in a line: a header strip, not a round part
    if (c && Math.min(c.x1 - c.x0, c.y1 - c.y0) < 3.5 * MM) return ['header', 'radial', 'led5'];
    return ['radial', 'led5', 'axial'];
  }
  // pads on all four sides: leads (a QFP), or pads under the edge with a thermal pad (a QFN)
  const quad = smd && quadSides(fp);
  if (quad) return quad.centre.length ? ['qfn', 'qfp'] : ['qfp', 'qfn'];
  if (smd && ['l', 'r', 't', 'b'].every((s) => sides.has(s))) return ['qfn', 'qfp', 'soic'];
  if (smd) {
    if (n === 3) return ['sot23', 'sot223', 'soic'];
    if (n === 5) return ['sot23-5', 'soic'];
    if (n === 4 && pads.some((p) => p.size[0] * p.size[1] > 3 * Math.min(...pads.map((q) => q.size[0] * q.size[1])))) return ['sot223', 'soic'];
    return ['soic', 'qfn', 'sot23'];
  }
  if (tht) {
    const ys = [...new Set(pads.map((p) => Math.round(p.at[1] / 1e4)))], xs = [...new Set(pads.map((p) => Math.round(p.at[0] / 1e4)))];
    const rows = Math.min(ys.length, xs.length);
    const span = rows === 2 ? (ys.length === 2 ? Math.abs(ys[1] - ys[0]) : Math.abs(xs[1] - xs[0])) * 1e4 : 0;
    if (rows === 2 && span >= 7 * MM && n >= 4) return ['dip', 'header'];
    return ['header', 'dip'];
  }
  return ['soic', 'chip'];
}

/** The two pads' line of a two-pad part: { mid, ux, uy (unit along it), d (length), a, b }. */
function axisOf(fp) {
  const [a, b] = padsOf(fp);
  if (!a || !b) return { mid: [0, 0], ux: 1, uy: 0, d: 2 * MM, a: { at: [-MM, 0], size: [MM, MM] }, b: { at: [MM, 0], size: [MM, MM] } };
  const dx = b.at[0] - a.at[0], dy = b.at[1] - a.at[1], d = Math.hypot(dx, dy) || 1;
  return { mid: [(a.at[0] + b.at[0]) / 2, (a.at[1] + b.at[1]) / 2], ux: dx / d, uy: dy / d, d, a, b };
}
const angleOf = (ux, uy) => (Math.atan2(-uy, ux) * 180) / Math.PI; // in the mesh frame (Y up)

const nmField = (key, label, extra = {}) => ({ key, label, kind: 'nm', ...extra });
const choice = (key, label, choices) => ({ key, label, kind: 'choice', choices });
const BODY_MATERIALS = MATERIALS.filter(([id]) => !['tin', 'gold', 'copper'].includes(id)).map(([id, l]) => [id, l]);

function gullwing(id, name, { height, standoff, dot = true }) {
  return {
    id, name,
    fields: [nmField('length', 'Body length (x)'), nmField('width', 'Body width (y)'), nmField('height', 'Body height'), nmField('standoff', 'Standoff'), nmField('leadThick', 'Lead thickness'), choice('body', 'Body', BODY_MATERIALS)],
    defaults(fp) {
      // the body between the rows of pads (they reach under it a little), and past the row's ends
      const r = padRows(fp), fab = fabBody(fp);
      if (fab) return { length: r6(fab.x1 - fab.x0), width: r6(fab.y1 - fab.y0), height: r6(height * MM), standoff: r6(standoff * MM), leadThick: r6(0.15 * MM), body: 'plastic-black' };
      const across = r ? Math.max(0.6 * MM, r.across - 0.54 * r.padLen) : 2 * MM, along = r ? r.span + Math.max(1.0 * MM, r.pitch * 0.8) : 2 * MM;
      const [length, width] = !r || r.axis === 'x' ? [across, along] : [along, across];
      return { length: r6(length), width: r6(width), height: r6(height * MM), standoff: r6(standoff * MM), leadThick: r6(0.15 * MM), body: 'plastic-black' };
    },
    shapes(fp, p) {
      const r = padRows(fp), b = bodyBox(fp), q = quadSides(fp);
      const cx = q ? q.c[0] : r ? r.c[0] : (b.x0 + b.x1) / 2, cy = q ? q.c[1] : r ? r.c[1] : (b.y0 + b.y1) / 2;
      const x0 = cx - p.length / 2, x1 = cx + p.length / 2, y0 = cy - p.width / 2, y1 = cy + p.width / 2;
      const out = [{ id: 'body', name: 'Body', kind: 'box', material: p.body, at: [r6(cx), r6(cy), p.standoff], size: [p.length, p.width, p.height] }];
      const zLead = p.standoff + p.height * 0.35;
      for (const pad of padsOf(fp)) {
        // where it leaves the body: the nearest point of the body's edge
        const fx = Math.max(x0, Math.min(x1, pad.at[0])), fy = Math.max(y0, Math.min(y1, pad.at[1]));
        const dl = fx - x0, dr = x1 - fx, dt = fy - y0, db = y1 - fy, m = Math.min(dl, dr, dt, db);
        const from = [m === dl ? x0 : m === dr ? x1 : fx, m === dt ? y0 : m === db ? y1 : fy, r6(zLead)];
        if (m === dl || m === dr) from[1] = r6(fy); else from[0] = r6(fx);
        const inside = pad.at[0] > x0 && pad.at[0] < x1 && pad.at[1] > y0 && pad.at[1] < y1;
        const w = r6(Math.min(pad.size[0], pad.size[1]) * 0.7);
        if (inside) out.push({ id: `pad${pad.number}`, name: `Pad ${pad.number}`, kind: 'box', material: 'tin', at: [pad.at[0], pad.at[1], 0], size: [r6(pad.size[0] * 0.9), r6(pad.size[1] * 0.9), r6(0.05 * MM)] });
        else out.push({ id: `lead${pad.number}`, name: `Lead ${pad.number}`, kind: 'lead', material: 'tin', pad: pad.number, from: [r6(from[0]), r6(from[1]), from[2]], style: 'gullwing', w, t: p.leadThick });
      }
      const p1 = padsOf(fp).find((q) => q.number === '1');
      if (dot && p1) {
        const dx = Math.max(x0 + 0.6 * MM, Math.min(x1 - 0.6 * MM, p1.at[0])), dy = Math.max(y0 + 0.6 * MM, Math.min(y1 - 0.6 * MM, p1.at[1]));
        out.push({ id: 'pin1', name: 'Pin 1 mark', kind: 'cylinder', material: 'plastic-grey', at: [r6(dx), r6(dy), r6(p.standoff + p.height)], r: r6(Math.min(0.3 * MM, p.width * 0.08)), h: r6(0.02 * MM), axis: 'z' });
      }
      return out;
    },
  };
}

const LEAD_D = 0.6 * MM;
function leadsDown(fp, zFrom, d = LEAD_D, mat = 'tin', fromOf = null) {
  return padsOf(fp).filter((p) => !isSmd(p)).map((pad) => ({ id: `lead${pad.number}`, name: `Lead ${pad.number}`, kind: 'lead', material: mat, pad: pad.number, from: fromOf ? fromOf(pad) : [pad.at[0], pad.at[1], r6(zFrom)], style: 'straight', w: r6(d), t: r6(d) }));
}

export const GENERATORS3D = {
  chip: {
    id: 'chip', name: 'Chip (0402–1206: R, C, L, LED, diode)',
    fields: [choice('part', 'Part', [['resistor', 'Resistor'], ['capacitor', 'Capacitor'], ['inductor', 'Inductor'], ['led', 'LED'], ['diode', 'Diode']]), nmField('length', 'Length'), nmField('width', 'Width'), nmField('height', 'Height'), nmField('cap', 'End cap'), { key: 'color', label: 'LED colour', kind: 'color' }],
    defaults(fp) {
      // from the pads: the body spans their centres and a little more, and is a bit narrower than them
      const a = axisOf(fp), along = Math.abs(a.ux) >= Math.abs(a.uy) ? 0 : 1;
      const fab = layerBox(fp, 'F.Fab');
      const length = fab ? (along ? fab.y1 - fab.y0 : fab.x1 - fab.x0) : a.d + a.a.size[along] * 0.1;
      const width = fab ? (along ? fab.x1 - fab.x0 : fab.y1 - fab.y0) : a.a.size[1 - along] * 0.85;
      const part = chipPart(fp?.name);
      const thick = { resistor: 0.55, capacitor: 0.9, inductor: 0.9, led: 0.8, diode: 0.7 }[part];
      return { part, length: r6(length), width: r6(width), height: r6(width * thick), cap: r6(length * 0.2), color: '#ff3030' };
    },
    shapes(fp, p) {
      const a = axisOf(fp), rot = [0, 0, angleOf(a.ux, a.uy)];
      const body = p.part === 'resistor' ? 'plastic-black' : p.part === 'capacitor' ? 'plastic-beige' : p.part === 'inductor' ? 'plastic-grey' : p.part === 'led' ? 'led' : 'plastic-black';
      const at = (s) => [r6(a.mid[0] + a.ux * s), r6(a.mid[1] + a.uy * s), 0];
      const out = [
        { id: 'body', name: 'Body', kind: 'box', material: body, ...(p.part === 'led' ? { color: p.color || '#ff3030' } : {}), at: at(0), size: [r6(p.length - 2 * p.cap), p.width, p.height], rot },
        { id: 'cap1', name: 'End cap 1', kind: 'box', material: 'tin', at: at(-(p.length - p.cap) / 2), size: [p.cap, p.width, p.height], rot },
        { id: 'cap2', name: 'End cap 2', kind: 'box', material: 'tin', at: at((p.length - p.cap) / 2), size: [p.cap, p.width, p.height], rot },
      ];
      if (p.part === 'diode') out.push({ id: 'band', name: 'Cathode band', kind: 'box', material: 'plastic-grey', at: [...at(-(p.length / 2 - p.cap - p.length * 0.12)).slice(0, 2), r6(p.height)], size: [r6(p.length * 0.12), p.width, r6(0.01 * MM)], rot });
      return out;
    },
  },
  soic: gullwing('soic', 'SOIC / SOP / TSSOP', { height: 1.5, standoff: 0.1 }),
  qfp: (() => {
    const g = gullwing('qfp', 'QFP / TQFP / LQFP', { height: 1.0, standoff: 0.1 });
    return {
      ...g,
      defaults(fp) {
        const base = g.defaults(fp), q = quadSides(fp);
        if (!q || fabBody(fp)) return { ...base, height: r6((/LQFP/i.test(fp?.name || '') ? 1.4 : 1.0) * MM) };
        // the body ends at the pads' inner ends (a 14 mm TQFP's lands start at 7 mm), so no pad is under it
        const edge = (list, k) => list.reduce((a, p) => a + Math.abs(p.at[k] - q.c[k]) - padExt(p)[k] / 2, 0) / list.length;
        const hx = Math.min(edge(q.l, 0), edge(q.r, 0)), hy = Math.min(edge(q.t, 1), edge(q.b, 1));
        return { ...base, length: r6(2 * hx), width: r6(2 * hy), height: r6((/LQFP/i.test(fp?.name || '') ? 1.4 : 1.0) * MM) };
      },
    };
  })(),
  sot23: gullwing('sot23', 'SOT-23', { height: 1.0, standoff: 0.1, dot: false }),
  'sot23-5': gullwing('sot23-5', 'SOT-23-5', { height: 1.0, standoff: 0.1 }),
  sot223: gullwing('sot223', 'SOT-223', { height: 1.6, standoff: 0.1, dot: false }),
  qfn: {
    id: 'qfn', name: 'QFN / DFN',
    fields: [nmField('length', 'Body length (x)'), nmField('width', 'Body width (y)'), nmField('height', 'Body height')],
    defaults(fp) {
      // the body's edge just past the side pads' centres (their outer halves stick out a little)
      const fab = fabBody(fp), pads = padsOf(fp);
      if (fab) return { length: r6(fab.x1 - fab.x0), width: r6(fab.y1 - fab.y0), height: r6(0.85 * MM) };
      const hx = Math.max(...pads.map((q) => Math.abs(q.at[0]))), hy = Math.max(...pads.map((q) => Math.abs(q.at[1])));
      return { length: r6(2 * hx + 0.1 * MM), width: r6(2 * hy + 0.1 * MM), height: r6(0.85 * MM) };
    },
    shapes(fp, p) {
      const cx = 0, cy = 0;
      const out = [{ id: 'body', name: 'Body', kind: 'box', material: 'plastic-black', at: [cx, cy, r6(0.05 * MM)], size: [p.length, p.width, r6(p.height - 0.05 * MM)] }];
      for (const pad of padsOf(fp)) out.push({ id: `pad${pad.number}_${out.length}`, name: `Pad ${pad.number}`, kind: 'box', material: 'tin', at: [pad.at[0], pad.at[1], 0], size: [r6(pad.size[0] * 0.9), r6(pad.size[1] * 0.9), r6(0.05 * MM)] });
      out.push({ id: 'pin1', name: 'Pin 1 mark', kind: 'cylinder', material: 'plastic-grey', at: [r6(cx - p.length / 2 + 0.5 * MM), r6(cy - p.width / 2 + 0.5 * MM), p.height], r: r6(0.2 * MM), h: r6(0.02 * MM), axis: 'z' });
      return out;
    },
  },
  dip: {
    id: 'dip', name: 'DIP',
    fields: [nmField('length', 'Body length (x)'), nmField('width', 'Body width (y)'), nmField('height', 'Body height'), nmField('standoff', 'Standoff')],
    defaults(fp) {
      const r = padRows(fp);
      const across = r ? Math.max(MM, r.across - 1.27 * MM) : 6.35 * MM, along = r ? r.span + 1.65 * MM : 9.27 * MM;
      const [length, width] = !r || r.axis === 'y' ? [along, across] : [across, along];
      return { length: r6(length), width: r6(width), height: r6(3.3 * MM), standoff: r6(0.5 * MM) };
    },
    shapes(fp, p) {
      const r = padRows(fp), pb = padsBox(fp);
      const cx = r6(r ? r.c[0] : (pb.x0 + pb.x1) / 2), cy = r6(r ? r.c[1] : (pb.y0 + pb.y1) / 2);
      const out = [{ id: 'body', name: 'Body', kind: 'box', material: 'plastic-black', at: [cx, cy, p.standoff], size: [p.length, p.width, p.height] }];
      const zl = p.standoff + p.height * 0.3;
      const ax = !r || r.axis === 'y';
      out.push(...leadsDown(fp, zl, 0.5 * MM, 'tin', (pad) => (ax ? [pad.at[0], r6(pad.at[1] < cy ? cy - p.width / 2 : cy + p.width / 2), r6(zl)] : [r6(pad.at[0] < cx ? cx - p.length / 2 : cx + p.length / 2), pad.at[1], r6(zl)])));
      out.push({ id: 'notch', name: 'Notch', kind: 'cylinder', material: 'plastic-grey', at: [r6(cx - p.length / 2 + 0.8 * MM), cy, r6(p.standoff + p.height)], r: r6(0.5 * MM), h: r6(0.02 * MM), axis: 'z' });
      return out;
    },
  },
  header: {
    id: 'header', name: 'Pin header',
    fields: [nmField('height', 'Plastic height'), nmField('above', 'Pins above the plastic'), nmField('below', 'Pins below the board'), nmField('pin', 'Pin width'), choice('pins', 'Pins', [['gold', 'Gold'], ['tin', 'Tin']])],
    defaults() { return { height: r6(2.5 * MM), above: r6(6 * MM), below: r6(3 * MM), pin: r6(0.64 * MM), pins: 'gold' }; },
    shapes(fp, p) {
      const pb = padsBox(fp), pads = padsOf(fp);
      const pitch = pads.length > 1 ? Math.min(...pads.slice(1).map((q, i) => Math.hypot(q.at[0] - pads[i].at[0], q.at[1] - pads[i].at[1])).filter((v) => v > 0)) || 2.54 * MM : 2.54 * MM;
      const xs = pads.map((q) => q.at[0]), ys = pads.map((q) => q.at[1]);
      const x0 = Math.min(...xs) - pitch / 2, x1 = Math.max(...xs) + pitch / 2, y0 = Math.min(...ys) - pitch / 2, y1 = Math.max(...ys) + pitch / 2;
      void pb;
      const out = [{ id: 'body', name: 'Plastic', kind: 'box', material: 'plastic-black', at: [r6((x0 + x1) / 2), r6((y0 + y1) / 2), 0], size: [r6(x1 - x0), r6(y1 - y0), p.height] }];
      for (const pad of pads) out.push({ id: `pin${pad.number}_${out.length}`, name: `Pin ${pad.number}`, kind: 'box', material: p.pins, at: [pad.at[0], pad.at[1], r6(-BOARD_THICKNESS - p.below)], size: [p.pin, p.pin, r6(BOARD_THICKNESS + p.below + p.height + p.above)] });
      return out;
    },
  },
  axial: {
    id: 'axial', name: 'Axial (resistor, diode)',
    fields: [nmField('length', 'Body length'), nmField('diameter', 'Body diameter'), nmField('lead', 'Lead diameter'), choice('body', 'Body', BODY_MATERIALS)],
    defaults(fp) {
      const a = axisOf(fp), n = fp?.name || '';
      const length = nameSize(n, 'L') || Math.min(6.3 * MM, a.d * 0.6), diameter = nameSize(n, 'D') || 2.5 * MM;
      return { length: r6(length), diameter: r6(diameter), lead: r6(/DO-41/.test(n) ? 0.8 * MM : 0.6 * MM), body: /^D_/.test(n) ? 'plastic-black' : 'plastic-beige' };
    },
    shapes(fp, p) {
      const a = axisOf(fp), zc = r6(p.diameter / 2 + 0.3 * MM);
      const start = [r6(a.mid[0] - a.ux * p.length / 2), r6(a.mid[1] - a.uy * p.length / 2)];
      const end = [r6(a.mid[0] + a.ux * p.length / 2), r6(a.mid[1] + a.uy * p.length / 2)];
      return [
        { id: 'body', name: 'Body', kind: 'cylinder', material: p.body, at: [start[0], start[1], zc], r: r6(p.diameter / 2), h: p.length, axis: 'x', rot: [0, 0, angleOf(a.ux, a.uy)] },
        { id: 'lead1', name: `Lead ${a.a.number}`, kind: 'lead', material: 'tin', pad: a.a.number, from: [start[0], start[1], zc], style: 'straight', w: p.lead, t: p.lead },
        { id: 'lead2', name: `Lead ${a.b.number}`, kind: 'lead', material: 'tin', pad: a.b.number, from: [end[0], end[1], zc], style: 'straight', w: p.lead, t: p.lead },
      ];
    },
  },
  radial: {
    id: 'radial', name: 'Radial (capacitor)',
    fields: [choice('style', 'Shape', [['can', 'Can (electrolytic)'], ['disc', 'Disc (ceramic)']]), nmField('diameter', 'Diameter'), nmField('height', 'Height (a can) / thickness (a disc)'), nmField('standoff', 'Standoff'), choice('body', 'Body', BODY_MATERIALS)],
    defaults(fp) {
      const a = axisOf(fp), n = fp?.name || '', disc = /Disc/i.test(n);
      const diameter = nameSize(n, 'D') || Math.max(4 * MM, a.d * 2);
      return disc ? { style: 'disc', diameter: r6(diameter), height: r6(nameSize(n, 'W') || 2.5 * MM), standoff: r6(1.5 * MM), body: 'plastic-beige' }
        : { style: 'can', diameter: r6(diameter), height: r6(Math.max(5 * MM, diameter * 1.4)), standoff: r6(0.5 * MM), body: 'plastic-black' };
    },
    shapes(fp, p) {
      const a = axisOf(fp);
      if (p.style === 'disc') {
        // a disc standing on its edge across the line of its leads
        const across = Math.abs(a.ux) >= Math.abs(a.uy) ? 'y' : 'x', zc = r6(p.standoff + p.diameter / 2);
        const at = across === 'y' ? [r6(a.mid[0]), r6(a.mid[1] - p.height / 2), zc] : [r6(a.mid[0] - p.height / 2), r6(a.mid[1]), zc];
        return [{ id: 'body', name: 'Body', kind: 'cylinder', material: p.body, at, r: r6(p.diameter / 2), h: p.height, axis: across }, ...leadsDown(fp, p.standoff + p.diameter * 0.15)];
      }
      return [{ id: 'body', name: 'Body', kind: 'cylinder', material: p.body, at: [r6(a.mid[0]), r6(a.mid[1]), p.standoff], r: r6(p.diameter / 2), h: p.height, axis: 'z' }, ...leadsDown(fp, p.standoff)];
    },
  },
  led5: {
    id: 'led5', name: 'LED, 5 mm',
    fields: [{ key: 'color', label: 'Colour', kind: 'color' }, nmField('height', 'Height (to the top of the dome)'), nmField('standoff', 'Standoff')],
    defaults() { return { color: '#ff3030', height: r6(8.6 * MM), standoff: r6(1 * MM) }; },
    shapes(fp, p) {
      const a = axisOf(fp), c = [r6(a.mid[0]), r6(a.mid[1])], z = p.standoff;
      const dome = 2.5 * MM, wall = Math.max(MM, p.height - dome - 1 * MM);
      const out = [
        { id: 'flange', name: 'Flange', kind: 'cylinder', material: 'led', color: p.color, at: [c[0], c[1], z], r: r6(2.9 * MM), h: r6(1 * MM), axis: 'z' },
        { id: 'body', name: 'Body', kind: 'cylinder', material: 'led', color: p.color, at: [c[0], c[1], r6(z + MM)], r: r6(2.5 * MM), h: r6(wall), axis: 'z' },
      ];
      // the dome, as rings rising to the top
      const steps = 5;
      for (let i = 0; i < steps; i++) {
        const t0 = i / steps, t1 = (i + 1) / steps;
        out.push({ id: `dome${i}`, name: `Dome ${i + 1}`, kind: 'cylinder', material: 'led', color: p.color, at: [c[0], c[1], r6(z + MM + wall + dome * Math.sin((t0 * Math.PI) / 2))], r: r6(2.5 * MM * Math.cos((t1 * Math.PI) / 2) + 0.05 * MM), h: r6(dome * (Math.sin((t1 * Math.PI) / 2) - Math.sin((t0 * Math.PI) / 2))), axis: 'z' });
      }
      out.push(...leadsDown(fp, z));
      return out;
    },
  },
};

/** A new generated model for the Footprint: its best-fitting family (or `generator`), with values from its numbers. */
export function generatedModel(fp, generator = fitFamilies(fp)[0]) {
  const g = GENERATORS3D[generator] || GENERATORS3D.chip;
  return { source: 'generated', generator: g.id, params: g.defaults(fp) };
}

/** The shapes a model is made of (a generated model: its generator's; a mesh: none). */
export function modelShapes(fp, model) {
  if (!model) return [];
  if (model.source === 'shapes') return model.shapes || [];
  if (model.source === 'generated') {
    const g = GENERATORS3D[model.generator];
    if (!g) return [];
    return g.shapes(fp, { ...g.defaults(fp), ...(model.params || {}) });
  }
  return [];
}

/** "Convert to shapes": the model's shapes as a shapes model of their own (fresh ids), its placement kept. */
export function toShapesModel(fp, model) {
  return { source: 'shapes', shapes: modelShapes(fp, model).map((s) => ({ ...structuredClone(s), id: sid() })), ...(model?.placement ? { placement: structuredClone(model.placement) } : {}) };
}

/** A new shape of `kind`, sized to suit the Footprint. */
export function newShape(fp, kind) {
  const b = bodyBox(fp), cx = r6((b.x0 + b.x1) / 2), cy = r6((b.y0 + b.y1) / 2);
  const w = Math.max(MM, b.x1 - b.x0), l = Math.max(MM, b.y1 - b.y0);
  if (kind === 'cylinder') return { id: sid(), name: 'Cylinder', kind, material: 'plastic-grey', at: [cx, cy, 0], r: r6(Math.min(w, l) / 4), h: r6(MM), axis: 'z' };
  if (kind === 'extrude') {
    const hw = r6(w / 2), hl = r6(l / 2);
    return { id: sid(), name: 'Extrusion', kind, material: 'plastic-grey', at: [0, 0, 0], h: r6(MM), outline: { start: [cx - hw, cy - hl], steps: [{ to: [cx + hw, cy - hl] }, { to: [cx + hw, cy + hl] }, { to: [cx - hw, cy + hl] }, { to: [cx - hw, cy - hl] }] } };
  }
  if (kind === 'lead') {
    const pad = padsOf(fp)[0];
    return { id: sid(), name: 'Lead', kind, material: 'tin', pad: pad?.number ?? '1', from: [cx, cy, r6(0.5 * MM)], style: pad && !isSmd(pad) ? 'straight' : 'gullwing', w: r6(0.4 * MM), t: r6(0.15 * MM) };
  }
  return { id: sid(), name: 'Box', kind: 'box', material: 'plastic-black', at: [cx, cy, 0], size: [r6(w), r6(l), r6(MM)] };
}

// ---------------------------------------------------------------- meshes

// points in the mesh frame (mm, Y up)
const P = (x, y, z) => [x / MM, -y / MM, z / MM];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** Rotate point v about `o` by [rx, ry, rz] degrees (about x, then y, then z), in the mesh frame. */
function rotate(v, o, rot) {
  if (!rot || (!rot[0] && !rot[1] && !rot[2])) return v;
  let [x, y, z] = sub(v, o);
  const [ax, ay, az] = rot.map((d) => (d * Math.PI) / 180);
  if (ax) { const c = Math.cos(ax), s = Math.sin(ax); [y, z] = [y * c - z * s, y * s + z * c]; }
  if (ay) { const c = Math.cos(ay), s = Math.sin(ay); [x, z] = [x * c + z * s, -x * s + z * c]; }
  if (az) { const c = Math.cos(az), s = Math.sin(az); [x, y] = [x * c - y * s, x * s + y * c]; }
  return add([x, y, z], o);
}

// a quad as two triangles (a b c d anticlockwise seen from outside)
const quad = (out, a, b, c, d) => out.push(...a, ...b, ...c, ...a, ...c, ...d);
const tri = (out, a, b, c) => out.push(...a, ...b, ...c);

/** A cuboid from its 8 corners: bottom face b0..b3 anticlockwise from above, top t0..t3 over them. */
function cuboid(out, [b0, b1, b2, b3], [t0, t1, t2, t3]) {
  quad(out, b0, b3, b2, b1); quad(out, t0, t1, t2, t3);
  quad(out, b0, b1, t1, t0); quad(out, b1, b2, t2, t1); quad(out, b2, b3, t3, t2); quad(out, b3, b0, t0, t3);
}

/** Triangulate a simple polygon (ear clipping): index triples into `pts` ([[x, y]], anticlockwise). */
export function triangulate(pts) {
  const n = pts.length;
  if (n < 3) return [];
  let area = 0;
  for (let i = 0; i < n; i++) { const a = pts[i], b = pts[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; }
  const idx = [...Array(n).keys()];
  if (area < 0) idx.reverse();
  const out = [];
  const crossZ = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const inTri = (p, a, b, c) => crossZ(a, b, p) >= 0 && crossZ(b, c, p) >= 0 && crossZ(c, a, p) >= 0;
  let guard = 0;
  while (idx.length > 3 && guard++ < 10000) {
    let cut = false;
    for (let i = 0; i < idx.length; i++) {
      const ia = idx[(i + idx.length - 1) % idx.length], ib = idx[i], ic = idx[(i + 1) % idx.length];
      const a = pts[ia], b = pts[ib], c = pts[ic];
      if (crossZ(a, b, c) <= 0) continue;
      if (idx.some((j) => j !== ia && j !== ib && j !== ic && inTri(pts[j], a, b, c))) continue;
      out.push([ia, ib, ic]); idx.splice(i, 1); cut = true; break;
    }
    if (!cut) { out.push([idx[0], idx[1], idx[2]]); idx.splice(1, 1); }
  }
  if (idx.length === 3) out.push([idx[0], idx[1], idx[2]]);
  return out;
}

/** A prism: polygon `poly` ([[X, Y]] mm, mesh frame) from Z z0 to z1. */
function prism(out, poly, z0, z1) {
  let area = 0;
  for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; area += a[0] * b[1] - b[0] * a[1]; }
  const pts = area < 0 ? poly.slice().reverse() : poly;
  for (const [i, j, k] of triangulate(pts)) {
    tri(out, [pts[i][0], pts[i][1], z1], [pts[j][0], pts[j][1], z1], [pts[k][0], pts[k][1], z1]);
    tri(out, [pts[k][0], pts[k][1], z0], [pts[j][0], pts[j][1], z0], [pts[i][0], pts[i][1], z0]);
  }
  for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; quad(out, [a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1]); }
}

/** An outline { start, steps: [{ to, mid? }] } (nm) as a polygon in the mesh frame (mm, arcs as segments). */
function outlinePoly(outline) {
  const out = [];
  let at = outline.start;
  out.push(at);
  for (const s of outline.steps || []) {
    if (s.mid) {
      const k = arcCircle(at, s.mid, s.to);
      if (k) {
        const ang = (p) => Math.atan2(p[1] - k.c[1], p[0] - k.c[0]);
        const a0 = ang(at), am = ang(s.mid), a1 = ang(s.to);
        const nrm = (x) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        let sweep = nrm(a1 - a0);
        if (nrm(am - a0) > sweep) sweep -= 2 * Math.PI;
        const n = Math.max(2, Math.ceil(Math.abs(sweep) / (Math.PI / 16)));
        for (let i = 1; i < n; i++) out.push([k.c[0] + k.r * Math.cos(a0 + (sweep * i) / n), k.c[1] + k.r * Math.sin(a0 + (sweep * i) / n)]);
      }
    }
    out.push(s.to);
    at = s.to;
  }
  if (out.length > 1 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) out.pop();
  return out.map(([x, y]) => [x / MM, -y / MM]);
}

/** The path a lead follows (mesh frame, mm) from where it leaves the body to its pad. */
export function leadPath(fp, s) {
  const pads = padsOf(fp).filter((p) => p.number === String(s.pad));
  if (!pads.length) return null;
  const from = s.from || [0, 0, 0];
  const pad = pads.reduce((a, b) => (Math.hypot(b.at[0] - from[0], b.at[1] - from[1]) < Math.hypot(a.at[0] - from[0], a.at[1] - from[1]) ? b : a));
  const t = s.t || 0.15 * MM, zFloor = t / 2;
  const F = P(from[0], from[1], from[2]), Pz = P(pad.at[0], pad.at[1], zFloor);
  const H = [Pz[0] - F[0], Pz[1] - F[1], 0], L = Math.hypot(H[0], H[1]);
  const u = L ? [H[0] / L, H[1] / L, 0] : [1, 0, 0];
  const at = (k, z) => [F[0] + u[0] * L * k, F[1] + u[1] * L * k, z];
  if (s.style === 'straight') {
    const down = [Pz[0], Pz[1], (-BOARD_THICKNESS - 0.8 * MM) / MM];
    return L > 1e-4 ? [F, [Pz[0], Pz[1], F[2]], down] : [F, down];
  }
  if (s.style === 'flat') return [[F[0], F[1], zFloor / MM], Pz];
  if (s.style === 'jlead') return [F, at(0.45, F[2]), at(0.6, zFloor / MM), Pz];
  return [F, at(0.25, F[2]), at(0.5, zFloor / MM), Pz]; // gull-wing
}

/** A lead along `path`, w wide and t thick: a box per stretch, overlapping at the bends. */
function sweep(out, path, w, t) {
  // the way the lead runs over the board (for a stretch straight down: across that)
  const all = sub(path[path.length - 1], path[0]);
  const run = Math.hypot(all[0], all[1]) > 1e-6 ? norm([all[0], all[1], 0]) : [1, 0, 0];
  for (let i = 1; i < path.length; i++) {
    let a = path[i - 1], b = path[i];
    const d = norm(sub(b, a));
    a = sub(a, mul(d, t / 2)); b = add(b, mul(d, t / 2));
    // its width lies flat, across the way it runs; its thickness is across both
    const wd = Math.abs(d[2]) > 0.999 ? norm(cross([0, 0, 1], run)) : norm(cross([0, 0, 1], d));
    const td = norm(cross(d, wd));
    const c = (p, sw, st) => add(add(p, mul(wd, (sw * w) / 2)), mul(td, (st * t) / 2));
    cuboid(out, [c(a, -1, -1), c(a, 1, -1), c(b, 1, -1), c(b, -1, -1)], [c(a, -1, 1), c(a, 1, 1), c(b, 1, 1), c(b, -1, 1)]);
  }
}

/** One shape as a mesh part: { shapeId, material, color, positions ([x, y, z, …] mm, triangles) }. */
export function shapeMesh(fp, s) {
  const out = [];
  if (s.kind === 'box') {
    const [x, y, z] = s.at || [0, 0, 0], [sx, sy, sz] = (s.size || [MM, MM, MM]).map((v) => v / MM);
    const o = P(x, y, z), hx = sx / 2, hy = sy / 2;
    const corner = (dx, dy, dz) => rotate([o[0] + dx, o[1] + dy, o[2] + dz], o, s.rot);
    cuboid(out, [corner(-hx, -hy, 0), corner(hx, -hy, 0), corner(hx, hy, 0), corner(-hx, hy, 0)], [corner(-hx, -hy, sz), corner(hx, -hy, sz), corner(hx, hy, sz), corner(-hx, hy, sz)]);
  } else if (s.kind === 'cylinder') {
    const [x, y, z] = s.at || [0, 0, 0], o = P(x, y, z), r = (s.r || MM) / MM, h = (s.h || MM) / MM, n = 32;
    const ring = Array.from({ length: n }, (_, i) => [r * Math.cos((2 * Math.PI * i) / n), r * Math.sin((2 * Math.PI * i) / n)]);
    const local = [];
    prism(local, ring, 0, h);
    // built along +Z from the base centre, then turned to its axis (x: along X, y: along the footprint's +y)
    for (let i = 0; i < local.length; i += 3) {
      let [lx, ly, lz] = [local[i], local[i + 1], local[i + 2]];
      if (s.axis === 'x') [lx, ly, lz] = [lz, ly, -lx];
      else if (s.axis === 'y') [lx, ly, lz] = [lx, -lz, ly];
      const v = rotate([o[0] + lx, o[1] + ly, o[2] + lz], o, s.rot);
      out.push(...v);
    }
  } else if (s.kind === 'extrude') {
    if (s.outline) {
      const z0 = (s.at?.[2] || 0) / MM;
      prism(out, outlinePoly(s.outline), z0, z0 + (s.h || MM) / MM);
    }
  } else if (s.kind === 'lead') {
    const path = leadPath(fp, s);
    if (path) sweep(out, path, (s.w || 0.4 * MM) / MM, (s.t || 0.15 * MM) / MM);
  }
  return { shapeId: s.id, material: s.material, color: materialColor(s.material, s.color), clear: isClear(s.material), positions: out };
}

/** The placement as a transform of mesh points (mm): rotate about the origin, scale, then offset. */
function placeFn(pl) {
  if (!pl) return null;
  const off = pl.offset ? P(pl.offset[0], pl.offset[1], pl.offset[2]) : [0, 0, 0], k = pl.scale ?? 1, rot = pl.rotate;
  return (v) => add(mul(rotate(v, [0, 0, 0], rot), k), off);
}

/** The model as mesh parts (its placement applied). A Footprint with no model: [] (the viewer shows its box). */
export function modelMesh(fp, model) {
  const parts = modelShapes(fp, model).map((s) => shapeMesh(fp, s));
  const f = placeFn(model?.placement);
  if (f) for (const p of parts) for (let i = 0; i < p.positions.length; i += 3) { const v = f([p.positions[i], p.positions[i + 1], p.positions[i + 2]]); p.positions[i] = v[0]; p.positions[i + 1] = v[1]; p.positions[i + 2] = v[2]; }
  return parts;
}

/** The grey stand-in for a Footprint with no model: its courtyard (else body) as a box, 1 mm high. */
export function placeholderMesh(fp) {
  const b = courtyardBox(fp) || bodyBox(fp), out = [];
  prism(out, [[b.x0 / MM, -b.y0 / MM], [b.x1 / MM, -b.y0 / MM], [b.x1 / MM, -b.y1 / MM], [b.x0 / MM, -b.y1 / MM]], 0, 1);
  return { shapeId: null, material: 'plastic-grey', color: '#8a8f98', clear: false, positions: out };
}

/** The box round mesh points (mm): { min: [x, y, z], max } or null. */
export function meshBounds(parts) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) for (let i = 0; i < p.positions.length; i++) { const v = p.positions[i], a = i % 3; if (v < min[a]) min[a] = v; if (v > max[a]) max[a] = v; }
  return min[0] === Infinity ? null : { min, max };
}

// ---------------------------------------------------------------- checks (M6)

/**
 * What's wrong with a model on this Footprint: [{ shapeId, text }]. A lead whose pad isn't there, a
 * lead that doesn't end on its pad, a body that reaches outside the courtyard.
 */
export function checkModel(fp, model) {
  const out = [];
  if (!model || model.source === 'mesh') return out;
  const court = courtyardBox(fp);
  for (const s of modelShapes(fp, model)) {
    const name = s.name || s.kind;
    if (s.kind === 'lead') {
      const pads = padsOf(fp).filter((p) => p.number === String(s.pad));
      if (!pads.length) { out.push({ shapeId: s.id, text: `${name}: there is no pad ${s.pad}` }); continue; }
      const path = leadPath(fp, s), end = path[path.length - 1];
      const onPad = pads.some((p) => Math.abs(end[0] * MM - p.at[0]) <= p.size[0] / 2 + SMALL && Math.abs(-end[1] * MM - p.at[1]) <= p.size[1] / 2 + SMALL);
      if (!onPad) out.push({ shapeId: s.id, text: `${name}: doesn't land on pad ${s.pad}` });
      continue;
    }
    if (!court) continue;
    const bb = meshBounds([shapeMesh(fp, s)]);
    if (!bb) continue;
    const x0 = bb.min[0] * MM, x1 = bb.max[0] * MM, y0 = -bb.max[1] * MM, y1 = -bb.min[1] * MM;
    if (x0 < court.x0 - SMALL || x1 > court.x1 + SMALL || y0 < court.y0 - SMALL || y1 > court.y1 + SMALL) out.push({ shapeId: s.id, text: `${name}: reaches outside the courtyard` });
  }
  return out;
}

// ---------------------------------------------------------------- the board it sits on (M2)

const METALS = new Set(['tin', 'gold', 'copper']);
/** Whether a material is drawn as metal. */
export const isMetal = (material) => METALS.has(material);

/**
 * The Footprint on a piece of board, for the 3D views: viewer parts [{ key, positions, color,
 * metal?, outline? }] for a 1.6 mm slab round the courtyard, the pads (top, and bottom for
 * through-hole ones; key 'pad:<i>'), their drills, and the courtyard's outline.
 */
export function footprintBoardMesh(fp, margin = 1.5 * MM) {
  const b = courtyardBox(fp) || padsBox(fp) || { x0: -MM, y0: -MM, x1: MM, y1: MM };
  const out = [];
  const slab = [];
  prism(slab, [[(b.x0 - margin) / MM, -(b.y0 - margin) / MM], [(b.x1 + margin) / MM, -(b.y0 - margin) / MM], [(b.x1 + margin) / MM, -(b.y1 + margin) / MM], [(b.x0 - margin) / MM, -(b.y1 + margin) / MM]].reverse(), -BOARD_THICKNESS / MM, 0);
  out.push({ key: 'board', positions: slab, color: '#2c6b3f' });
  const CU = 0.035 * MM;
  (fp?.pads || []).forEach((p, i) => {
    if (!p.at || !p.size) return;
    const round = p.shape === 'circle' || (p.shape === 'oval' && p.size[0] === p.size[1]);
    const layer = (z) => (round
      ? shapeMesh(fp, { id: '', kind: 'cylinder', material: 'gold', at: [p.at[0], p.at[1], z], r: p.size[0] / 2, h: CU, axis: 'z' })
      : shapeMesh(fp, { id: '', kind: 'box', material: 'gold', at: [p.at[0], p.at[1], z], size: [p.size[0], p.size[1], CU], rot: [0, 0, p.rot || 0] })).positions;
    out.push({ key: `pad:${i}`, positions: layer(0), color: materialColor('gold'), metal: true });
    if (p.drill) {
      out.push({ key: `pad:${i}`, positions: layer(-BOARD_THICKNESS - CU), color: materialColor('gold'), metal: true });
      // the hole: a dark plug through the board, just proud of the copper
      out.push({ key: null, positions: shapeMesh(fp, { id: '', kind: 'cylinder', material: 'plastic-black', at: [p.at[0], p.at[1], -BOARD_THICKNESS - 2 * CU], r: p.drill / 2, h: BOARD_THICKNESS + 4 * CU, axis: 'z' }).positions, color: '#0a0a0a' });
    }
  });
  const court = courtyardBox(fp);
  if (court) {
    const ring = [];
    prism(ring, [[court.x0 / MM, -court.y0 / MM], [court.x1 / MM, -court.y0 / MM], [court.x1 / MM, -court.y1 / MM], [court.x0 / MM, -court.y1 / MM]].reverse(), 0.001, 0.002);
    out.push({ key: null, positions: ring, color: '#d0d4da', outline: true });
  }
  return out;
}
