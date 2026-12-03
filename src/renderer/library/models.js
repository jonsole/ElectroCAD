// Footprint 3D models (#110, ADR-0016): package generators and simple shapes, turned into
// triangle meshes for the 3D views. DOM-free.
//
// A model is described in the Footprint's frame: x to the right, y down (as in 2D), z up from the
// board's top surface, in nm (ADR-0003). A generated model is its generator's shapes, built from its
// parameters (so "Convert to shapes" is just keeping them); a shapes model is its own list. Meshes
// come out in mm, in a right-handed frame for the viewer: X = x, Y = -y, Z = z, as flat lists of
// triangles (no index), one part per shape so a shape can be picked and highlighted.

import { arcCircle } from '../core/geom.js';
import { padShape } from '../core/collision.js';
import { strokeText } from '../core/strokefont.js';
import { cutHoles, holeKernel, loadHoleKernel } from './holes.js';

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
  ['aluminium', 'Aluminium', '#b9bec6'],
  ['tantalum', 'Tantalum orange', '#c98a2b'],
  ['glass', 'Glass', '#9fc7a8'],
  ['plastic-white', 'White plastic', '#ecebe6'],
  ['plastic-green', 'Green plastic', '#2f8a4c'],
  ['plastic-blue', 'Blue plastic', '#2b62b8'],
];
/** The colour a shape is drawn in. */
export const materialColor = (material, color) => (material === 'led' && color ? color : (MATERIALS.find((m) => m[0] === material) || MATERIALS[0])[2]);
/** Materials that are see-through. */
export const isClear = (material) => material === 'led-clear' || material === 'led' || material === 'glass';

let next = 1;
const sid = (p = 's') => `${p}${Date.now().toString(36)}${(next++).toString(36)}`;
const r6 = (v) => Math.round(v);

// ---------------------------------------------------------------- the Footprint's geometry

const SMALL = 0.05 * MM;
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
 * (Eagle's tDocu often is), has SMD edge pads wholly inside it, so it isn't. (A QFN's pads reach
 * out past its body; a pad in the middle, a thermal pad, doesn't count; through-hole pads sit
 * under their bodies.)
 */
export function fabBody(fp) {
  const fab = layerBox(fp, 'F.Fab');
  if (!fab || !(fab.x1 > fab.x0 && fab.y1 > fab.y0)) return null;
  const hx = (fab.x1 - fab.x0) / 2, hy = (fab.y1 - fab.y0) / 2, cx = (fab.x0 + fab.x1) / 2, cy = (fab.y0 + fab.y1) / 2;
  const wholly = (p) => { const [w, h] = padExt(p); return Math.abs(p.at[0] - cx) + w / 2 <= hx + SMALL && Math.abs(p.at[1] - cy) + h / 2 <= hy + SMALL; };
  const edgePadInside = padsOf(fp).filter(isSmd).some((p) => wholly(p) && (Math.abs(p.at[0] - cx) > hx * 0.5 || Math.abs(p.at[1] - cy) > hy * 0.5));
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
  if (/^LED_D\d/i.test(n)) return ['led5'];
  if (/PinHeader|PinSocket|Header/i.test(n)) return ['header'];
  if (/^JST_|Molex_KK/i.test(n)) return ['shroud'];
  if (/TerminalBlock/i.test(n)) return ['terminal'];
  if (/Crystal|HC-?49/i.test(n)) return ['crystal'];
  if (/^SW_PUSH|^SW_Push|Tactile/i.test(n)) return ['switch'];
  if (/^TO-92/i.test(n)) return ['to92'];
  if (/^TO-220/i.test(n)) return ['to220'];
  if (/^CP_Elec_/i.test(n)) return ['elec'];
  if (/^CP_EIA-|Tantal/i.test(n)) return ['chip'];
  if (/^D_SOD-/i.test(n)) return ['sod'];
  if (/^D_SM[ABC]\b|DO-214/i.test(n)) return ['do214'];
  if (/MELF/i.test(n)) return ['melf'];
  if (/SOT-89|TO-252|TO-263|DPAK/i.test(n)) return ['sot223'];
  if (/SOT-353|SOT-363|SC-70-[56]/i.test(n)) return ['sot23-5'];
  if (/SOT-323|SC-70/i.test(n)) return ['sot23'];
  if (/QFN|DFN/i.test(n)) return ['qfn'];
  if (/QFP|TQFP|LQFP|PQFP/i.test(n)) return ['qfp'];
  if (/SOT-223/i.test(n)) return ['sot223'];
  if (/SOT-23-5|SOT-23-6/i.test(n)) return ['sot23-5'];
  if (/SOT-23/i.test(n)) return ['sot23'];
  if (/^S?DIP|_DIP/i.test(n)) return ['dip'];
  if (/SOIC|SOP|SSOP|TSSOP/i.test(n)) return ['soic'];
  if (/Axial|DO-41|DO-35/i.test(n)) return ['axial'];
  if (/Radial|Disc/i.test(n)) return ['radial'];
  if (/^(R|C|L|LED|D)_\d{4}/.test(n)) return ['chip'];
  return [];
}
const chipPart = (name = '') => (/^CP_EIA-|Tantal/i.test(name) ? 'tantalum' : /^R_/.test(name) ? 'resistor' : /^LED_/.test(name) ? 'led' : /^L_/.test(name) ? 'inductor' : /^D_/.test(name) ? 'diode' : 'capacitor');
/** A package's body height (mm) its name implies, or null. */
const NAME_HEIGHT = [[/TO-263/, 4.4], [/TO-252/, 2.3], [/SOT-89/, 1.5], [/SOT-323|SOT-353|SOT-363|SC-70/, 0.9], [/MSOP/, 0.85], [/TSSOP/, 1.0], [/SSOP/, 1.75], [/SOIC-\d+W/, 2.35], [/SOD-523/, 0.6], [/SOD-323/, 0.9], [/SOD-123/, 1.1], [/SOT-23-6/, 1.0]];
const nameHeight = (name = '') => NAME_HEIGHT.find(([re]) => re.test(name))?.[1] ?? null;
/** A size the name states, e.g. "D" in "…_D5.0mm_…": mm as nm, or null. */
const nameSize = (name = '', key) => { const m = new RegExp(`_${key}(\\d+(?:\\.\\d+)?)mm`).exec(name); return m ? Number(m[1]) * MM : null; };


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
const BODY_MATERIALS = MATERIALS.filter(([id]) => !['tin', 'gold', 'copper', 'aluminium'].includes(id)).map(([id, l]) => [id, l]);

function gullwing(id, name, { height: h0, standoff, dot = true, band = false }) {
  return {
    id, name,
    fields: [nmField('length', 'Body length (x)'), nmField('width', 'Body width (y)'), nmField('height', 'Body height'), nmField('standoff', 'Standoff'), nmField('leadThick', 'Lead thickness'), choice('body', 'Body', BODY_MATERIALS)],
    defaults(fp) {
      // the body between the rows of pads (they reach under it a little), and past the row's ends
      const r = padRows(fp), fab = fabBody(fp), height = nameHeight(fp?.name) ?? h0;
      if (fab) return { length: r6(fab.x1 - fab.x0), width: r6(fab.y1 - fab.y0), height: r6(height * MM), standoff: r6(standoff * MM), leadThick: r6(0.15 * MM), body: 'plastic-black' };
      const across = r ? Math.max(0.6 * MM, r.across - 0.54 * r.padLen) : 2 * MM, along = r ? r.span + Math.max(1.0 * MM, r.pitch * 0.8) : 2 * MM;
      const [length, width] = !r || r.axis === 'x' ? [across, along] : [along, across];
      return { length: r6(length), width: r6(width), height: r6(height * MM), standoff: r6(standoff * MM), leadThick: r6(0.15 * MM), body: 'plastic-black' };
    },
    shapes(fp, p) {
      // centred on the body outline (fab) when it has one: a DPAK's body is over its tab, not between its pads
      const r = padRows(fp), b = bodyBox(fp), q = quadSides(fp), fab = fabBody(fp);
      const cx = fab ? r6((fab.x0 + fab.x1) / 2) : q ? q.c[0] : r ? r.c[0] : (b.x0 + b.x1) / 2, cy = fab ? r6((fab.y0 + fab.y1) / 2) : q ? q.c[1] : r ? r.c[1] : (b.y0 + b.y1) / 2;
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
      if (band && p1) {
        // a diode's cathode (pin 1) band, across the body at that end
        const alongX = p.length >= p.width, sgn = (alongX ? p1.at[0] - cx : p1.at[1] - cy) < 0 ? -1 : 1, L = alongX ? p.length : p.width, t = L * 0.15;
        const off = sgn * (L / 2 - t * 1.2);
        out.push({ id: 'band', name: 'Cathode band', kind: 'box', material: 'plastic-grey', at: alongX ? [r6(cx + off), r6(cy), r6(p.standoff + p.height)] : [r6(cx), r6(cy + off), r6(p.standoff + p.height)], size: alongX ? [r6(t), r6(p.width), r6(0.02 * MM)] : [r6(p.length), r6(t), r6(0.02 * MM)] });
      }
      return out;
    },
  };
}

const LEAD_D = 0.5 * MM;
/** Round leads (or flat ones, `section` 'flat', w × t) straight down from the body into each through-hole pad. */
function leadsDown(fp, zFrom, d = LEAD_D, mat = 'tin', fromOf = null, { section = 'round', t = d } = {}) {
  return padsOf(fp).filter((p) => !isSmd(p)).map((pad, i) => ({ id: `lead${pad.number}_${i}`, name: `Lead ${pad.number}`, kind: 'lead', material: mat, pad: pad.number, from: fromOf ? fromOf(pad) : [pad.at[0], pad.at[1], r6(zFrom)], style: 'straight', section, w: r6(d), t: r6(section === 'round' ? d : t) }));
}
const tinPad = (pad, k = 0.9, h = 0.05 * MM) => ({ id: `pad${pad.number}_${pad.at.join('_')}`, name: `Pad ${pad.number}`, kind: 'box', material: 'tin', at: [pad.at[0], pad.at[1], 0], size: [r6(padExt(pad)[0] * k), r6(padExt(pad)[1] * k), r6(h)] });
/** The body's box: the fab outline, else the courtyard less a margin, else the pads (nm). */
const bodyOf = (fp) => { const b = bodyBox(fp); return { ...b, cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2, w: b.x1 - b.x0, h: b.y1 - b.y0 }; };

export const GENERATORS3D = {
  chip: {
    id: 'chip', name: 'Chip (R, C, L, LED, diode, tantalum)',
    fields: [choice('part', 'Part', [['resistor', 'Resistor'], ['capacitor', 'Capacitor'], ['inductor', 'Inductor'], ['led', 'LED'], ['diode', 'Diode'], ['tantalum', 'Tantalum capacitor']]), nmField('length', 'Length'), nmField('width', 'Width'), nmField('height', 'Height'), nmField('cap', 'End cap'), { key: 'color', label: 'LED colour', kind: 'color' }],
    defaults(fp) {
      // from the pads: the body spans their centres and a little more, and is a bit narrower than them
      const a = axisOf(fp), along = Math.abs(a.ux) >= Math.abs(a.uy) ? 0 : 1;
      const fab = layerBox(fp, 'F.Fab');
      const length = fab ? (along ? fab.y1 - fab.y0 : fab.x1 - fab.x0) : a.d + a.a.size[along] * 0.1;
      const width = fab ? (along ? fab.x1 - fab.x0 : fab.y1 - fab.y0) : a.a.size[1 - along] * 0.85;
      const part = chipPart(fp?.name);
      const thick = { resistor: 0.55, capacitor: 0.9, inductor: 0.9, led: 0.8, diode: 0.7, tantalum: 0.9 }[part];
      // a tantalum's height is in its EIA name (3216-18: 1.8 mm)
      const eia = /EIA-\d{4}-(\d{2})/.exec(fp?.name || '');
      const height = eia ? (Number(eia[1]) / 10) * MM : Math.min(width * thick, 2.5 * MM);
      return { part, length: r6(length), width: r6(width), height: r6(height), cap: r6(length * (part === 'tantalum' ? 0.1 : 0.2)), color: '#ff3030' };
    },
    shapes(fp, p) {
      const a = axisOf(fp), rot = [0, 0, angleOf(a.ux, a.uy)];
      const body = p.part === 'resistor' ? 'plastic-black' : p.part === 'capacitor' ? 'plastic-beige' : p.part === 'inductor' ? 'plastic-grey' : p.part === 'led' ? 'led' : p.part === 'tantalum' ? 'tantalum' : 'plastic-black';
      const at = (s) => [r6(a.mid[0] + a.ux * s), r6(a.mid[1] + a.uy * s), 0];
      if (p.part === 'tantalum') {
        // a moulded body, its terminals folding down its ends onto the pads, a band at the + end (pad 1)
        const t = r6(0.12 * MM);
        return [
          { id: 'body', name: 'Body', kind: 'box', material: body, at: [...at(0).slice(0, 2), r6(0.05 * MM)], size: [r6(p.length - 2 * t), p.width, r6(p.height - 0.05 * MM)], rot },
          { id: 'cap1', name: 'Terminal 1', kind: 'box', material: 'tin', at: at(-(p.length - t) / 2), size: [t, r6(p.width * 0.6), r6(p.height * 0.5)], rot },
          { id: 'cap2', name: 'Terminal 2', kind: 'box', material: 'tin', at: at((p.length - t) / 2), size: [t, r6(p.width * 0.6), r6(p.height * 0.5)], rot },
          { id: 'foot1', name: 'Foot 1', kind: 'box', material: 'tin', at: at(-(p.length / 2 - p.cap)), size: [r6(p.cap * 2), r6(p.width * 0.6), r6(0.06 * MM)], rot },
          { id: 'foot2', name: 'Foot 2', kind: 'box', material: 'tin', at: at(p.length / 2 - p.cap), size: [r6(p.cap * 2), r6(p.width * 0.6), r6(0.06 * MM)], rot },
          { id: 'band', name: 'Plus band', kind: 'box', material: 'plastic-beige', at: [...at(-(p.length / 2 - t - p.length * 0.1)).slice(0, 2), r6(p.height)], size: [r6(p.length * 0.15), p.width, r6(0.01 * MM)], rot },
        ];
      }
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
  sod: gullwing('sod', 'SOD (SOD-123, -323, -523)', { height: 1.1, standoff: 0.05, dot: false, band: true }),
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
    fields: [nmField('length', 'Body length (x)'), nmField('width', 'Body width (y)'), nmField('height', 'Body height'), nmField('standoff', 'Standoff'),
      choice('notch', 'Notch', [['yes', 'At pin 1\'s end'], ['no', 'None']]), choice('dot', 'Pin 1 dot', [['yes', 'Yes'], ['no', 'No']])],
    defaults(fp) {
      // the body drawn on the fab layer (it runs half a pitch past the end pins, as the silk does), else from the pads
      const r = padRows(fp), fab = fabBody(fp);
      const across = r ? Math.max(MM, r.across - 1.27 * MM) : 6.35 * MM, along = r ? r.span + r.pitch : 10.16 * MM;
      const [length, width] = fab ? [fab.x1 - fab.x0, fab.y1 - fab.y0] : !r || r.axis === 'y' ? [along, across] : [across, along];
      return { length: r6(length), width: r6(width), height: r6(3.3 * MM), standoff: r6(0.5 * MM), notch: 'yes', dot: 'yes' };
    },
    shapes(fp, p) {
      const r = padRows(fp), pb = padsBox(fp);
      const cx = r6(r ? r.c[0] : (pb.x0 + pb.x1) / 2), cy = r6(r ? r.c[1] : (pb.y0 + pb.y1) / 2);
      const x0 = cx - p.length / 2, x1 = cx + p.length / 2, y0 = cy - p.width / 2, y1 = cy + p.width / 2;
      // rows above and below (the package runs along x, its ends left and right), or left and right
      const ax = !r || r.axis === 'y';
      // pin 1's end: the short edge nearest pin 1 (pin 1 and the last pin sit at the same end)
      const pads = padsOf(fp), p1 = pads.find((q) => q.number === '1');
      const last = pads.reduce((m, q) => (Number(q.number) > Number(m?.number ?? -Infinity) ? q : m), null);
      const end = !p1 ? null : ax ? (p1.at[0] < cx ? 'left' : 'right') : (p1.at[1] < cy ? 'top' : 'bottom');
      // halfway between pin 1 and the last pin, across the package
      const mid = p1 && last ? (ax ? (p1.at[1] + last.at[1]) / 2 : (p1.at[0] + last.at[0]) / 2) : (ax ? cy : cx);
      const rn = Math.min(0.9 * MM, (ax ? p.width : p.length) * 0.15);
      const pt = (x, y) => [r6(x), r6(y)];
      let body;
      if (p.notch !== 'no' && end) {
        // the outline round the body, with a half-round bite out of pin 1's end
        const corners = { top: [pt(x0, y0), pt(x1, y0)], right: [pt(x1, y0), pt(x1, y1)], bottom: [pt(x1, y1), pt(x0, y1)], left: [pt(x0, y1), pt(x0, y0)] };
        const steps = [];
        let start = null;
        for (const side of ['top', 'right', 'bottom', 'left']) {
          const [a, b] = corners[side];
          if (!start) start = a;
          if (side === end) {
            const horiz = side === 'top' || side === 'bottom', dir = horiz ? Math.sign(b[0] - a[0]) : Math.sign(b[1] - a[1]);
            const inward = { top: [0, 1], bottom: [0, -1], left: [1, 0], right: [-1, 0] }[side];
            const at = (k) => (horiz ? pt(mid + k, a[1]) : pt(a[0], mid + k));
            const deep = (horiz ? pt(mid, a[1] + inward[1] * rn) : pt(a[0] + inward[0] * rn, mid));
            steps.push({ to: at(-dir * rn) }, { to: at(dir * rn), mid: deep });
          }
          steps.push({ to: b });
        }
        body = { id: 'body', name: 'Body', kind: 'extrude', material: 'plastic-black', at: [0, 0, p.standoff], h: p.height, outline: { start, steps } };
      } else body = { id: 'body', name: 'Body', kind: 'box', material: 'plastic-black', at: [cx, cy, p.standoff], size: [p.length, p.width, p.height] };
      const out = [body];
      const zl = p.standoff + p.height * 0.3;
      out.push(...leadsDown(fp, zl, 0.5 * MM, 'tin', (pad) => (ax ? [pad.at[0], r6(pad.at[1] < cy ? y0 : y1), r6(zl)] : [r6(pad.at[0] < cx ? x0 : x1), pad.at[1], r6(zl)]), { section: 'flat', t: 0.25 * MM }));
      if (p.dot !== 'no' && p1) {
        // a dot on the top in pin 1's corner
        const inset = Math.min(1.2 * MM, Math.min(p.length, p.width) * 0.25);
        const dx = p1.at[0] < cx ? x0 + inset : x1 - inset, dy = p1.at[1] < cy ? y0 + inset : y1 - inset;
        out.push({ id: 'pin1', name: 'Pin 1 dot', kind: 'cylinder', material: 'plastic-grey', at: [r6(dx), r6(dy), r6(p.standoff + p.height)], r: r6(Math.min(0.5 * MM, inset * 0.45)), h: r6(0.02 * MM), axis: 'z' });
      }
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
      const a = axisOf(fp), n = fp?.name || '', fab = layerBox(fp, 'F.Fab');
      const fl = fab ? Math.max(fab.x1 - fab.x0, fab.y1 - fab.y0) : 0, fd = fab ? Math.min(fab.x1 - fab.x0, fab.y1 - fab.y0) : 0;
      const length = nameSize(n, 'L') || fl || Math.min(6.3 * MM, a.d * 0.6), diameter = nameSize(n, 'D') || fd || 2.5 * MM;
      return { length: r6(length), diameter: r6(diameter), lead: r6(/DO-41|DIN0411|DO-201/.test(n) ? 0.8 * MM : 0.5 * MM), body: /DO-35/.test(n) ? 'glass' : /^D_/.test(n) ? 'plastic-black' : 'plastic-beige' };
    },
    shapes(fp, p) {
      const a = axisOf(fp), zc = r6(p.diameter / 2 + 0.3 * MM), rot = [0, 0, angleOf(a.ux, a.uy)];
      const along = (k) => [r6(a.mid[0] + a.ux * k), r6(a.mid[1] + a.uy * k)];
      const start = along(-p.length / 2), end = along(p.length / 2);
      const out = [
        { id: 'body', name: 'Body', kind: 'cylinder', material: p.body, at: [start[0], start[1], zc], r: r6(p.diameter / 2), h: p.length, axis: 'x', rot },
        { id: 'lead1', name: `Lead ${a.a.number}`, kind: 'lead', material: 'tin', pad: a.a.number, from: [start[0], start[1], zc], style: 'straight', section: 'round', w: p.lead, t: p.lead },
        { id: 'lead2', name: `Lead ${a.b.number}`, kind: 'lead', material: 'tin', pad: a.b.number, from: [end[0], end[1], zc], style: 'straight', section: 'round', w: p.lead, t: p.lead },
      ];
      // a diode's cathode band, at pad 1's end
      if (/^D_/.test(fp?.name || '') || p.body === 'glass') {
        const b = along(-p.length / 2 + p.length * 0.1);
        out.push({ id: 'band', name: 'Cathode band', kind: 'cylinder', material: p.body === 'glass' ? 'plastic-black' : 'plastic-grey', at: [b[0], b[1], zc], r: r6(p.diameter / 2 * 1.03), h: r6(p.length * 0.12), axis: 'x', rot });
      }
      return out;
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
        return [{ id: 'body', name: 'Body', kind: 'cylinder', material: p.body, at, r: r6(p.diameter / 2), h: p.height, axis: across }, ...leadsDown(fp, 0, LEAD_D, 'tin', (pad) => {
          // into the disc's lower edge, kinked out to the pad when it's wider than the disc
          const r = p.diameter / 2, dx = pad.at[0] - a.mid[0], dy = pad.at[1] - a.mid[1], d = Math.hypot(dx, dy) || 1, k = Math.min(d, 0.7 * r);
          return [r6(a.mid[0] + (dx / d) * k), r6(a.mid[1] + (dy / d) * k), r6(zc - Math.sqrt(r * r - k * k) + 0.2 * MM)];
        })];
      }
      return [{ id: 'body', name: 'Body', kind: 'cylinder', material: p.body, at: [r6(a.mid[0]), r6(a.mid[1]), p.standoff], r: r6(p.diameter / 2), h: p.height, axis: 'z' }, ...leadsDown(fp, p.standoff)];
    },
  },
  led5: {
    id: 'led5', name: 'LED, round (3 mm, 5 mm)',
    fields: [{ key: 'color', label: 'Colour', kind: 'color' }, nmField('diameter', 'Diameter'), nmField('height', 'Height (to the top of the dome)'), nmField('standoff', 'Standoff')],
    defaults(fp) {
      const d = nameSize(fp?.name, 'D') || 5 * MM;
      return { color: '#ff3030', diameter: r6(d), height: r6(d * 1.72), standoff: r6(1 * MM) };
    },
    shapes(fp, p) {
      const a = axisOf(fp), c = [r6(a.mid[0]), r6(a.mid[1])], z = p.standoff, rad = (p.diameter || 5 * MM) / 2;
      const dome = rad, rim = Math.min(MM, rad * 0.4), wall = Math.max(rim, p.height - dome - rim);
      const out = [
        { id: 'flange', name: 'Flange', kind: 'cylinder', material: 'led', color: p.color, at: [c[0], c[1], z], r: r6(rad + 0.4 * MM), h: r6(rim), axis: 'z' },
        { id: 'body', name: 'Body', kind: 'cylinder', material: 'led', color: p.color, at: [c[0], c[1], r6(z + rim)], r: r6(rad), h: r6(wall), axis: 'z' },
      ];
      // the dome, as rings rising to the top
      const steps = 5;
      for (let i = 0; i < steps; i++) {
        const t0 = i / steps, t1 = (i + 1) / steps;
        out.push({ id: `dome${i}`, name: `Dome ${i + 1}`, kind: 'cylinder', material: 'led', color: p.color, at: [c[0], c[1], r6(z + rim + wall + dome * Math.sin((t0 * Math.PI) / 2))], r: r6(rad * Math.cos((t1 * Math.PI) / 2) + 0.05 * MM), h: r6(dome * (Math.sin((t1 * Math.PI) / 2) - Math.sin((t0 * Math.PI) / 2))), axis: 'z' });
      }
      out.push(...leadsDown(fp, z, 0.45 * MM));
      return out;
    },
  },
  do214: {
    id: 'do214', name: 'SMA / SMB / SMC (DO-214)',
    fields: [nmField('length', 'Body length'), nmField('width', 'Body width'), nmField('height', 'Body height'), choice('body', 'Body', BODY_MATERIALS)],
    defaults(fp) {
      const b = bodyOf(fp), n = fp?.name || '';
      return { length: r6(Math.max(b.w, b.h)), width: r6(Math.min(b.w, b.h)), height: r6((/SMA/.test(n) ? 2.1 : 2.3) * MM), body: 'plastic-black' };
    },
    shapes(fp, p) {
      // a moulded body; each terminal comes out of an end, down it, and folds under onto its pad
      const a = axisOf(fp), rot = [0, 0, angleOf(a.ux, a.uy)], t = r6(0.15 * MM);
      const at = (k, z = 0) => [r6(a.mid[0] + a.ux * k), r6(a.mid[1] + a.uy * k), r6(z)];
      const w = r6(Math.min(p.width * 0.55, Math.min(...padsOf(fp).map((q) => Math.min(...padExt(q)))) * 0.9));
      const out = [{ id: 'body', name: 'Body', kind: 'box', material: p.body, at: at(0, 0.1 * MM), size: [p.length, p.width, r6(p.height - 0.1 * MM)], rot }];
      for (const [i, sg] of [[1, -1], [2, 1]]) {
        out.push({ id: `end${i}`, name: `Terminal ${i}`, kind: 'box', material: 'tin', at: at(sg * (p.length / 2 + t / 2)), size: [t, w, r6(p.height * 0.45)], rot });
        out.push({ id: `foot${i}`, name: `Foot ${i}`, kind: 'box', material: 'tin', at: at(sg * (p.length / 2 - 0.4 * MM)), size: [r6(1.1 * MM), w, t], rot });
      }
      out.push({ id: 'band', name: 'Cathode band', kind: 'box', material: 'plastic-grey', at: at(-(p.length / 2 - p.length * 0.12), p.height), size: [r6(p.length * 0.1), p.width, r6(0.02 * MM)], rot });
      return out;
    },
  },
  melf: {
    id: 'melf', name: 'MELF (MiniMELF, MELF)',
    fields: [nmField('length', 'Length'), nmField('diameter', 'Diameter'), choice('body', 'Body', BODY_MATERIALS)],
    defaults(fp) { const b = bodyOf(fp); return { length: r6(Math.max(b.w, b.h)), diameter: r6(Math.min(b.w, b.h)), body: 'glass' }; },
    shapes(fp, p) {
      // a glass cylinder lying on the board, metal caps on its ends, a band at the cathode (pad 1)
      const a = axisOf(fp), rot = [0, 0, angleOf(a.ux, a.uy)], rad = p.diameter / 2, zc = r6(rad), cap = r6(p.length * 0.13);
      const at = (k) => [r6(a.mid[0] + a.ux * k), r6(a.mid[1] + a.uy * k), zc];
      return [
        { id: 'body', name: 'Body', kind: 'cylinder', material: p.body, at: at(-p.length / 2 + cap), r: r6(rad * 0.97), h: r6(p.length - 2 * cap), axis: 'x', rot },
        { id: 'cap1', name: 'End cap 1', kind: 'cylinder', material: 'tin', at: at(-p.length / 2), r: r6(rad), h: cap, axis: 'x', rot },
        { id: 'cap2', name: 'End cap 2', kind: 'cylinder', material: 'tin', at: at(p.length / 2 - cap), r: r6(rad), h: cap, axis: 'x', rot },
        { id: 'band', name: 'Cathode band', kind: 'cylinder', material: 'plastic-black', at: at(-p.length / 2 + cap + p.length * 0.05), r: r6(rad * 0.99), h: r6(p.length * 0.1), axis: 'x', rot },
      ];
    },
  },
  elec: {
    id: 'elec', name: 'Electrolytic, SMD (can on a base)',
    fields: [nmField('diameter', 'Can diameter'), nmField('height', 'Height'), choice('body', 'Can', [['aluminium', 'Aluminium'], ...BODY_MATERIALS])],
    defaults(fp) {
      const m = /CP_Elec_(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)/.exec(fp?.name || ''), b = bodyOf(fp);
      return { diameter: r6(m ? Number(m[1]) * MM : Math.min(b.w, b.h) - 0.3 * MM), height: r6(m ? Number(m[2]) * MM : 5.4 * MM), body: 'aluminium' };
    },
    shapes(fp, p) {
      const b = bodyOf(fp), base = r6(0.5 * MM), side = r6(p.diameter + 0.3 * MM), cx = r6(b.cx), cy = r6(b.cy);
      // the minus side (pad 2) is marked on the top
      const minus = padsOf(fp).find((q) => q.number === '2'), sg = minus && minus.at[0] < cx ? -1 : 1;
      return [
        { id: 'base', name: 'Base', kind: 'box', material: 'plastic-black', at: [cx, cy, 0], size: [side, side, base] },
        { id: 'can', name: 'Can', kind: 'cylinder', material: p.body, at: [cx, cy, base], r: r6(p.diameter / 2), h: r6(p.height - base), axis: 'z' },
        { id: 'mark', name: 'Minus mark', kind: 'box', material: 'plastic-black', at: [r6(cx + sg * p.diameter * 0.3), cy, r6(p.height)], size: [r6(p.diameter * 0.22), r6(p.diameter * 0.6), r6(0.02 * MM)] },
        ...padsOf(fp).map((q) => ({ ...tinPad(q, 0.85, 0.1 * MM), size: [r6(padExt(q)[0] * 0.85), r6(Math.min(padExt(q)[1] * 0.6, 0.9 * MM)), r6(0.1 * MM)] })),
      ];
    },
  },
  to92: {
    id: 'to92', name: 'TO-92 (transistor)',
    fields: [nmField('height', 'Body height'), nmField('standoff', 'Standoff'), choice('body', 'Body', BODY_MATERIALS)],
    defaults() { return { height: r6(4.5 * MM), standoff: r6(3 * MM), body: 'plastic-black' }; },
    shapes(fp, p) {
      // a D-shaped body, its flat face to the front (+y), standing on three straight leads
      const b = bodyOf(fp), rad = b.w / 2, front = b.y1, back = b.y0, cy = back + rad;
      const half = Math.sqrt(Math.max(0, rad * rad - (front - cy) ** 2));
      const outline = { start: [r6(b.cx - half), r6(front)], steps: [{ to: [r6(b.cx + half), r6(front)] }, { to: [r6(b.cx - half), r6(front)], mid: [r6(b.cx), r6(back)] }] };
      return [{ id: 'body', name: 'Body', kind: 'extrude', material: p.body, at: [0, 0, p.standoff], h: p.height, outline }, ...leadsDown(fp, p.standoff, 0.45 * MM)];
    },
  },
  to220: {
    id: 'to220', name: 'TO-220 (standing up)',
    fields: [nmField('height', 'Body height'), nmField('tab', 'Tab height'), nmField('standoff', 'Standoff'), choice('body', 'Body', BODY_MATERIALS)],
    defaults() { return { height: r6(9 * MM), tab: r6(15.5 * MM), standoff: r6(2.5 * MM), body: 'plastic-black' }; },
    shapes(fp, p) {
      // the tab at the back (-y), the body in front of it round the leads
      const b = bodyOf(fp), tabT = r6(1.3 * MM), z = p.standoff;
      const holeZ = r6(z + p.height + (p.tab - p.height) / 2);
      return [
        { id: 'tab', name: 'Tab', kind: 'box', material: 'aluminium', at: [r6(b.cx), r6(b.y0 + tabT / 2), z], size: [r6(b.w), tabT, p.tab] },
        { id: 'body', name: 'Body', kind: 'box', material: p.body, at: [r6(b.cx), r6((b.y0 + tabT + b.y1) / 2), z], size: [r6(b.w), r6(b.h - tabT), p.height] },
        { id: 'hole', name: 'Mounting hole', kind: 'cylinder', material: 'plastic-black', at: [r6(b.cx), r6(b.y0 - 0.05 * MM), holeZ], r: r6(1.8 * MM), h: r6(tabT + 0.1 * MM), axis: 'y' },
        ...leadsDown(fp, z, 0.8 * MM, 'tin', null, { section: 'flat', t: 0.5 * MM }),
      ];
    },
  },
  crystal: {
    id: 'crystal', name: 'Crystal (HC-49 can, SMD)',
    fields: [nmField('height', 'Height'), nmField('standoff', 'Standoff (a can)')],
    defaults(fp) { const tht = padsOf(fp).some((q) => !isSmd(q)); return { height: r6((tht ? 13.5 : 0.8) * MM), standoff: r6((tht ? 0.5 : 0) * MM) }; },
    shapes(fp, p) {
      const b = bodyOf(fp), tht = padsOf(fp).some((q) => !isSmd(q));
      if (tht) {
        // a can with round ends, on two leads
        const rad = Math.min(b.w, b.h) / 2, along = b.w >= b.h, s = (Math.max(b.w, b.h) / 2) - rad;
        const pt = (u, v) => (along ? [r6(b.cx + u), r6(b.cy + v)] : [r6(b.cx + v), r6(b.cy + u)]);
        const outline = { start: pt(-s, -rad), steps: [{ to: pt(s, -rad) }, { to: pt(s, rad), mid: pt(s + rad, 0) }, { to: pt(-s, rad) }, { to: pt(-s, -rad), mid: pt(-s - rad, 0) }] };
        return [{ id: 'can', name: 'Can', kind: 'extrude', material: 'aluminium', at: [0, 0, p.standoff], h: r6(p.height - p.standoff), outline }, ...leadsDown(fp, p.standoff, 0.45 * MM)];
      }
      // a ceramic base with a metal lid
      const base = r6(Math.min(0.3 * MM, p.height * 0.4)), inset = r6(0.2 * MM);
      return [
        { id: 'base', name: 'Base', kind: 'box', material: 'ceramic', at: [r6(b.cx), r6(b.cy), 0], size: [r6(b.w), r6(b.h), base] },
        { id: 'lid', name: 'Lid', kind: 'box', material: 'aluminium', at: [r6(b.cx), r6(b.cy), base], size: [r6(b.w - 2 * inset), r6(b.h - 2 * inset), r6(p.height - base)] },
        ...padsOf(fp).map((q) => tinPad(q, 0.8, 0.06 * MM)),
      ];
    },
  },
  switch: {
    id: 'switch', name: 'Tactile switch',
    fields: [nmField('height', 'Body height'), nmField('button', 'Button height'), nmField('buttonD', 'Button diameter')],
    defaults(fp) { const b = bodyOf(fp); return { height: r6(3.4 * MM), button: r6(1.5 * MM), buttonD: r6(Math.min(b.w, b.h) * 0.58) }; },
    shapes(fp, p) {
      const b = bodyOf(fp), cx = r6(b.cx), cy = r6(b.cy), lid = r6(0.3 * MM);
      const out = [
        { id: 'body', name: 'Body', kind: 'box', material: 'plastic-black', at: [cx, cy, 0], size: [r6(b.w), r6(b.h), r6(p.height - lid)] },
        { id: 'lid', name: 'Top plate', kind: 'box', material: 'aluminium', at: [cx, cy, r6(p.height - lid)], size: [r6(b.w), r6(b.h), lid] },
        { id: 'button', name: 'Button', kind: 'cylinder', material: 'plastic-black', at: [cx, cy, p.height], r: r6(p.buttonD / 2), h: p.button, axis: 'z' },
      ];
      // legs from the body's sides out to their pads (down through the board, or onto it)
      padsOf(fp).forEach((q, i) => {
        const from = [r6(q.at[0] < cx ? b.x0 : b.x1), q.at[1], r6(0.5 * MM)];
        out.push({ id: `lead${q.number}_${i}`, name: `Leg ${q.number}`, kind: 'lead', material: 'tin', pad: q.number, from, style: isSmd(q) ? 'gullwing' : 'straight', section: 'flat', w: r6(0.7 * MM), t: r6(0.25 * MM) });
      });
      return out;
    },
  },
  shroud: {
    id: 'shroud', name: 'Wire-to-board header (JST)',
    fields: [nmField('height', 'Height'), nmField('pin', 'Pin width'), choice('body', 'Body', BODY_MATERIALS)],
    defaults(fp) { const xh = /XH/.test(fp?.name || ''); return { height: r6((xh ? 7.0 : 6.0) * MM), pin: r6((xh ? 0.64 : 0.5) * MM), body: xh ? 'plastic-white' : 'plastic-beige' }; },
    shapes(fp, p) {
      // a shroud open at the top: a floor and four walls, the pins standing inside it
      const b = bodyOf(fp), wall = r6(0.5 * MM), floor = r6(1.0 * MM), cx = r6(b.cx), cy = r6(b.cy);
      const out = [
        { id: 'floor', name: 'Floor', kind: 'box', material: p.body, at: [cx, cy, 0], size: [r6(b.w), r6(b.h), floor] },
        { id: 'back', name: 'Back wall', kind: 'box', material: p.body, at: [cx, r6(b.y0 + wall / 2), 0], size: [r6(b.w), wall, p.height] },
        { id: 'front', name: 'Front wall', kind: 'box', material: p.body, at: [cx, r6(b.y1 - wall / 2), 0], size: [r6(b.w), wall, p.height] },
        { id: 'left', name: 'Left wall', kind: 'box', material: p.body, at: [r6(b.x0 + wall / 2), cy, 0], size: [wall, r6(b.h), p.height] },
        { id: 'right', name: 'Right wall', kind: 'box', material: p.body, at: [r6(b.x1 - wall / 2), cy, 0], size: [wall, r6(b.h), p.height] },
      ];
      padsOf(fp).forEach((q, i) => out.push({ id: `pin${q.number}_${i}`, name: `Pin ${q.number}`, kind: 'box', material: 'tin', at: [q.at[0], q.at[1], r6(-BOARD_THICKNESS - 2.5 * MM)], size: [p.pin, p.pin, r6(BOARD_THICKNESS + 2.5 * MM + p.height - 1.5 * MM)] }));
      return out;
    },
  },
  terminal: {
    id: 'terminal', name: 'Screw terminal',
    fields: [nmField('height', 'Height'), choice('body', 'Body', BODY_MATERIALS)],
    defaults(fp) { const big = /5\.08/.test(fp?.name || ''); return { height: r6((big ? 10 : 8.5) * MM), body: big ? 'plastic-green' : 'plastic-blue' }; },
    shapes(fp, p) {
      // a block; each pole has a screw in the top and a wire entry in the front (+y)
      const b = bodyOf(fp), pads = padsOf(fp);
      const pitch = pads.length > 1 ? Math.abs(pads[1].at[0] - pads[0].at[0]) : 5 * MM;
      const out = [{ id: 'body', name: 'Body', kind: 'box', material: p.body, at: [r6(b.cx), r6(b.cy), 0], size: [r6(b.w), r6(b.h), p.height] }];
      pads.forEach((q, i) => {
        const sy = r6(b.y0 + b.h * 0.4);
        out.push({ id: `screw${i}`, name: `Screw ${q.number}`, kind: 'cylinder', material: 'tin', at: [q.at[0], sy, r6(p.height - 0.4 * MM)], r: r6(pitch * 0.3), h: r6(0.45 * MM), axis: 'z' });
        out.push({ id: `slot${i}`, name: `Slot ${q.number}`, kind: 'box', material: 'plastic-black', at: [q.at[0], sy, r6(p.height + 0.05 * MM)], size: [r6(pitch * 0.5), r6(0.25 * MM), r6(0.02 * MM)] });
        out.push({ id: `entry${i}`, name: `Wire entry ${q.number}`, kind: 'box', material: 'plastic-black', at: [q.at[0], r6(b.y1 - 0.04 * MM), r6(p.height * 0.25)], size: [r6(pitch * 0.55), r6(0.1 * MM), r6(p.height * 0.3)] });
      });
      out.push(...leadsDown(fp, 0, 1.0 * MM));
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

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The lead's cross-section: 'round' (a wire) or 'flat' (a strip); a straight-down lead is round unless it says. */
export const leadSection = (s) => s.section || (s.style === 'straight' ? 'round' : 'flat');

/** `path` (mesh frame, mm) with each corner turned into a curve of radius about `r` (Bézier, a few steps). */
export function filletPath(path, r) {
  if (path.length < 3 || !(r > 0)) return path;
  const out = [path[0]];
  for (let i = 1; i < path.length - 1; i++) {
    const A = path[i - 1], B = path[i], C = path[i + 1];
    const ab = sub(B, A), bc = sub(C, B), lab = Math.hypot(...ab), lbc = Math.hypot(...bc);
    if (lab < 1e-6 || lbc < 1e-6) { out.push(B); continue; }
    const d1 = mul(ab, 1 / lab), d2 = mul(bc, 1 / lbc);
    const turn = Math.acos(Math.max(-1, Math.min(1, dot(d1, d2))));
    if (turn < 1e-3) { out.push(B); continue; }
    const cut = Math.min(r * Math.tan(turn / 2), lab * 0.45, lbc * 0.45);
    const p0 = sub(B, mul(d1, cut)), p2 = add(B, mul(d2, cut));
    const n = Math.max(3, Math.ceil(turn / (Math.PI / 16)));
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      out.push(add(add(mul(p0, (1 - t) ** 2), mul(B, 2 * (1 - t) * t)), mul(p2, t * t)));
    }
  }
  out.push(path[path.length - 1]);
  return out;
}

/**
 * A lead along `path` (mm), as one continuous tube: a round wire `w` across, or a strip `w` wide
 * and `t` thick, its bends curved. Pushes positions to `out` and their normals to `nrm`.
 */
function sweep(out, nrm, path, w, t, round) {
  // the lead lies in one upright plane: its width (or a wire's side) is across the way it runs
  const all = sub(path[path.length - 1], path[0]);
  const run = Math.hypot(all[0], all[1]) > 1e-6 ? norm([all[0], all[1], 0]) : [1, 0, 0];
  const across = norm(cross([0, 0, 1], run));
  const pts = filletPath(path, round ? Math.max(2 * w, 0.5) : Math.max(2 * t, 0.15));
  const n = pts.length;
  // the cross-section, as [x (across), y (in the bend's plane), nx, ny] points; a strip's faces kept sharp
  const prof = round
    ? Array.from({ length: 13 }, (_, i) => { const a = (2 * Math.PI * (i % 12)) / 12; return [(w / 2) * Math.cos(a), (w / 2) * Math.sin(a), Math.cos(a), Math.sin(a)]; })
    : [[-1, -1, 0, -1], [1, -1, 0, -1], [1, -1, 1, 0], [1, 1, 1, 0], [1, 1, 0, 1], [-1, 1, 0, 1], [-1, 1, -1, 0], [-1, -1, -1, 0]].map(([a, b, nx, ny]) => [(a * w) / 2, (b * t) / 2, nx, ny]);
  const pairs = round ? prof.length - 1 : 4;
  const seg = (i) => norm(sub(pts[Math.min(i + 1, n - 1)], pts[Math.max(i - 1, 0)]));
  const rings = pts.map((p, i) => {
    const tg = seg(i), up = norm(cross(tg, across));
    // keep the section its full size through a sharp corner (a mitre)
    const din = i > 0 ? norm(sub(p, pts[i - 1])) : tg, k = 1 / Math.max(0.35, dot(tg, din));
    return prof.map(([x, y, nx, ny]) => ({ at: add(add(p, mul(across, x)), mul(up, y * k)), n: norm(add(mul(across, nx), mul(up, ny))) }));
  });
  const v = (q) => { out.push(...q.at); nrm.push(...q.n); };
  for (let i = 1; i < n; i++) {
    const A = rings[i - 1], B = rings[i];
    for (let j = 0; j < pairs; j++) {
      const a = round ? j : 2 * j, b = round ? j + 1 : 2 * j + 1;
      v(A[a]); v(A[b]); v(B[b]); v(A[a]); v(B[b]); v(B[a]);
    }
  }
  // the two ends
  for (const [ring, tg] of [[rings[0], mul(seg(0), -1)], [rings[n - 1], seg(n - 1)]]) {
    const loop = round ? ring.slice(0, -1) : ring.filter((_, i) => i % 2 === 0);
    const c = loop.reduce((m, q) => add(m, mul(q.at, 1 / loop.length)), [0, 0, 0]);
    for (let j = 0; j < loop.length; j++) {
      const q = loop[j], r = loop[(j + 1) % loop.length];
      for (const p of [c, q.at, r.at]) { out.push(...p); nrm.push(...tg); }
    }
  }
}

/**
 * A box with rounded edges, in its own frame (mm, base centre at the origin): half sizes hx, hy, height
 * h; its upright edges rounded to `rv` and, with `re`, all its edges to `re` (#149). Pushes the corners
 * of its triangles through `at` (which places them) to `out`.
 */
function roundedBox(out, hx, hy, h, rv, re, at) {
  const e = Math.max(0, Math.min(re || 0, hx, hy, h / 2)), R = Math.max(e, Math.min(rv || 0, hx, hy));
  const nc = R > 0 ? 8 : 1;
  // a ring at inset d: the plan shrunk by d, its corners rounded to R - d (anticlockwise from above)
  const ring = (d, z) => {
    const r = Math.max(0, R - d), pts = [];
    for (const [k, sx, sy] of [[0, 1, 1], [1, -1, 1], [2, -1, -1], [3, 1, -1]]) {
      const cx = sx * (hx - R), cy = sy * (hy - R);
      for (let i = 0; i < nc; i++) { const a = ((k + (nc > 1 ? i / (nc - 1) : 0.5)) * Math.PI) / 2; pts.push(at([cx + r * Math.cos(a), cy + r * Math.sin(a), z])); }
    }
    return pts;
  };
  const layers = [];
  if (e > 0) {
    const m = 6;
    for (let i = 0; i <= m; i++) { const t = (-Math.PI / 2) * (1 - i / m); layers.push(ring(e * (1 - Math.cos(t)), e + e * Math.sin(t))); }
    for (let i = 0; i <= m; i++) { const t = (Math.PI / 2) * (i / m); layers.push(ring(e * (1 - Math.cos(t)), h - e + e * Math.sin(t))); }
  } else layers.push(ring(0, 0), ring(0, h));
  const same = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
  const t3 = (a, b, c) => { if (!same(a, b) && !same(b, c) && !same(a, c)) tri(out, a, b, c); };
  const n = layers[0].length;
  for (let j = 1; j < layers.length; j++) {
    const A = layers[j - 1], B = layers[j];
    for (let i = 0; i < n; i++) { const i2 = (i + 1) % n; t3(A[i], A[i2], B[i2]); t3(A[i], B[i2], B[i]); }
  }
  const centre = (L) => L.reduce((m, q) => add(m, mul(q, 1 / L.length)), [0, 0, 0]);
  const bot = layers[0], top = layers[layers.length - 1], cb = centre(bot), ct = centre(top);
  for (let i = 0; i < n; i++) { const i2 = (i + 1) % n; t3(cb, bot[i2], bot[i]); t3(ct, top[i], top[i2]); }
}

/** A rounded box as triangles (mm): base centre at the origin, half sizes hx, hy, height h (as roundedBox). */
export function roundedBoxMesh(hx, hy, h, rv, re) {
  const out = [];
  roundedBox(out, hx, hy, h, rv, re, (v) => v);
  return out;
}

/** For an extrusion along `axis`: its outline's two coordinates and the one it rises along (indices into [x, y, z]). */
export const extrudeAxes = (axis) => (axis === 'x' ? [1, 2, 0] : axis === 'y' ? [0, 2, 1] : [0, 1, 2]);

/**
 * An outline preset (#149): a rectangle `size` [w, h] centred on `centre` with its corners rounded to
 * `r` (nm, clamped to half the shorter side), as { start, steps } with arcs. A stadium is r = half the
 * shorter side.
 */
export function roundedOutline(centre, size, r = 0) {
  const [cx, cy] = centre, [w, h] = size, x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - h / 2, y1 = cy + h / 2;
  const k = Math.max(0, Math.min(r, w / 2, h / 2)), q = k * Math.SQRT1_2, R = (v) => Math.round(v);
  if (!k) return { start: [R(x0), R(y0)], steps: [[x1, y0], [x1, y1], [x0, y1], [x0, y0]].map((p) => ({ to: p.map(R) })) };
  const pts = [], arc = (to, mid) => pts.push({ to: to.map(R), mid: mid.map(R) });
  const line = (to) => { const last = pts.length ? pts[pts.length - 1].to : null; if (!last || last[0] !== R(to[0]) || last[1] !== R(to[1])) pts.push({ to: to.map(R) }); };
  const start = [x0 + k, y0];
  line([x1 - k, y0]); arc([x1, y0 + k], [x1 - k + q, y0 + k - q]);
  line([x1, y1 - k]); arc([x1 - k, y1], [x1 - k + q, y1 - k + q]);
  line([x0 + k, y1]); arc([x0, y1 - k], [x0 + k - q, y1 - k + q]);
  line([x0, y0 + k]); arc([x0 + k, y0], [x0 + k - q, y0 + k - q]);
  const st = start.map(R);
  return { start: st, steps: pts.filter((x, i) => i > 0 || x.to[0] !== st[0] || x.to[1] !== st[1]) };
}
export const stadiumOutline = (centre, size) => roundedOutline(centre, size, Math.min(size[0], size[1]) / 2);

/** One shape as a mesh part: { shapeId, material, color, positions ([x, y, z, …] mm, triangles) }. */
export function shapeMesh(fp, s) {
  const out = [];
  if (s.kind === 'box') {
    const [x, y, z] = s.at || [0, 0, 0], [sx, sy, sz] = (s.size || [MM, MM, MM]).map((v) => v / MM);
    const o = P(x, y, z), hx = sx / 2, hy = sy / 2;
    const corner = (dx, dy, dz) => rotate([o[0] + dx, o[1] + dy, o[2] + dz], o, s.rot);
    if (s.radius > 0 || s.edgeRadius > 0) roundedBox(out, hx, hy, sz, (s.radius || 0) / MM, (s.edgeRadius || 0) / MM, ([dx, dy, dz]) => corner(dx, dy, dz));
    else cuboid(out, [corner(-hx, -hy, 0), corner(hx, -hy, 0), corner(hx, hy, 0), corner(-hx, hy, 0)], [corner(-hx, -hy, sz), corner(hx, -hy, sz), corner(hx, hy, sz), corner(-hx, hy, sz)]);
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
      // built in the outline's plane, rising along +w, then laid along its axis (#149)
      const [iu, iv, iw] = extrudeAxes(s.axis), w0 = (s.at?.[iw] || 0) / MM, local = [];
      prism(local, outlinePoly(s.outline).map(([u, v]) => [u, -v]), w0, w0 + (s.h || MM) / MM);
      const put = ([u, v, w]) => { const f = [0, 0, 0]; f[iu] = u; f[iv] = v; f[iw] = w; return [f[0], -f[1], f[2]]; };
      // the footprint frame is left-handed (y down) and an axis may turn it again: keep the faces outward
      const det = [[1, 0, 0], [0, -1, 0], [0, 0, 1]], m = [0, 1, 2].map((r) => [iu, iv, iw].map((c) => det[r][c]));
      const flip = m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]) < 0;
      for (let i = 0; i < local.length; i += 9) for (const k of flip ? [0, 2, 1] : [0, 1, 2]) out.push(...put(local.slice(i + 3 * k, i + 3 * k + 3)));
    }
  } else if (s.kind === 'lead') {
    const path = leadPath(fp, s), normals = [];
    if (path) sweep(out, normals, path, (s.w || 0.4 * MM) / MM, (s.t || 0.15 * MM) / MM, leadSection(s) === 'round');
    return { shapeId: s.id, material: s.material, color: materialColor(s.material, s.color), clear: isClear(s.material), positions: out, normals };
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
  let parts;
  if (model?.source === 'mesh') parts = meshParts(model);
  else {
    // holes are cut from the shapes they overlap, once the kernel has loaded (holes.js)
    const shapes = modelShapes(fp, model), holes = shapes.filter((s) => s.hole);
    parts = shapes.filter((s) => !s.hole).map((s) => shapeMesh(fp, s));
    if (holes.length && !holeKernel()) loadHoleKernel(); // the views draw again when it's in (onHoleKernel)
    if (holes.length) parts = cutHoles(parts, holes.map((s) => shapeMesh(fp, s).positions));
  }
  const f = placeFn(model?.placement);
  if (f) for (const p of parts) for (let i = 0; i < p.positions.length; i += 3) { const v = f([p.positions[i], p.positions[i + 1], p.positions[i + 2]]); p.positions[i] = v[0]; p.positions[i + 1] = v[1]; p.positions[i + 2] = v[2]; }
  const rot = model?.placement?.rotate;
  if (f && rot) for (const p of parts) if (p.normals) for (let i = 0; i < p.normals.length; i += 3) { const v = rotate([p.normals[i], p.normals[i + 1], p.normals[i + 2]], [0, 0, 0], rot); p.normals[i] = v[0]; p.normals[i + 1] = v[1]; p.normals[i + 2] = v[2]; }
  return parts;
}

/** A model's holes as see-through parts, to show and pick them in the Model card (#149). */
export function holeMeshes(fp, model) {
  if (!model || model.source === 'mesh') return [];
  return modelShapes(fp, model).filter((s) => s.hole).map((s) => ({ ...shapeMesh(fp, s), color: '#9fb4d8', clear: true, hole: true }));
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
  for (const s of modelShapes(fp, model).filter((x) => !x.hole)) {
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
  out.push(...hiddenProblems(fp, model), ...joinProblems(fp, model));
  return out;
}

const NEAR = 0.05; // mm: shapes this close touch
const OFFS = [[0, 0, 0], [NEAR, 0, 0], [-NEAR, 0, 0], [0, NEAR, 0], [0, -NEAR, 0], [0, 0, NEAR], [0, 0, -NEAR]];
/** Points spread over a mesh's faces (mm). */
function facePoints(tris) {
  const pts = [];
  for (let i = 0; i < tris.length; i += 9) {
    const a = [tris[i], tris[i + 1], tris[i + 2]], b = [tris[i + 3], tris[i + 4], tris[i + 5]], c = [tris[i + 6], tris[i + 7], tris[i + 8]];
    for (let u = 0; u <= 4; u++) for (let v = 0; v <= 4 - u; v++) { const w = 4 - u - v; pts.push([(a[0] * u + b[0] * v + c[0] * w) / 4, (a[1] * u + b[1] * v + c[1] * w) / 4, (a[2] * u + b[2] * v + c[2] * w) / 4]); }
  }
  return pts;
}
const grown = (b, e) => ({ min: b.min.map((v) => v - e), max: b.max.map((v) => v + e) });
const boxesMeet = (a, b, e) => a.min.every((v, i) => v <= b.max[i] + e && b.min[i] <= a.max[i] + e);
/** `p` inside or within NEAR of the closed mesh `o` ({ tris, box }). */
const near = (o, p) => boxContains(grown(o.box, NEAR), p) && OFFS.some((d) => { const q = add(p, d); return boxContains(o.box, q) && inside(o.tris, q); });
const touch = (a, b) => boxesMeet(a.box, b.box, NEAR) && (a.pts.some((p) => near(b, p)) || b.pts.some((p) => near(a, p)));

/**
 * Problems with how the shapes join up (#155): a shape that nothing joins to the board (it touches no
 * shape that does, nor the board, nor a lead), a lead that doesn't start on a body, and a body (the
 * biggest shape seen from above) more than 0.2 mm off the fab outline on a side.
 */
function joinProblems(fp, model) {
  const out = [], shapes = modelShapes(fp, model).filter((x) => !x.hole);
  const bodies = shapes.filter((s) => s.kind !== 'lead').map((s) => { const m = shapeMesh(fp, s); return { s, tris: m.positions, box: meshBounds([m]) }; }).filter((x) => x.box);
  for (const o of bodies) o.pts = facePoints(o.tris);
  const leads = shapes.filter((s) => s.kind === 'lead').map((s) => ({ s, path: leadPath(fp, s) })).filter((x) => x.path);
  // on the board, or held by a lead, then whatever touches those
  const held = new Set(bodies.filter((o) => o.box.min[2] <= NEAR || leads.some((l) => along(l.path).some((p) => near(o, p)))));
  for (let grew = true; grew;) {
    grew = false;
    for (const o of bodies) if (!held.has(o) && [...held].some((h) => touch(o, h))) { held.add(o); grew = true; }
  }
  for (const o of bodies) if (!held.has(o)) out.push({ shapeId: o.s.id, text: `${o.s.name || o.s.kind}: floating: it touches nothing that reaches the board` });
  for (const l of leads) if (bodies.length && !bodies.some((o) => near(o, l.path[0]))) out.push({ shapeId: l.s.id, text: `${l.s.name || 'Lead'}: its start (from) isn't on a body` });
  // the body against the fab outline
  const fab = fabBody(fp), solids = bodies.filter((o) => o.box.max[2] - o.box.min[2] > NEAR);
  if (fab && solids.length) {
    // all of them seen from above. A metal terminal on a pad may reach past the outline (an SMD
    // can's terminals), but counts towards filling it (a chip's end caps).
    const pads = padsOf(fp).map((pd) => { const [w, h] = padExt(pd); return { x0: (pd.at[0] - w / 2) / MM, x1: (pd.at[0] + w / 2) / MM, y0: -(pd.at[1] + h / 2) / MM, y1: -(pd.at[1] - h / 2) / MM }; });
    const terminal = (o) => isMetal(o.s.material) && o.box.min[2] <= NEAR && pads.some((q) => o.box.min[0] < q.x1 && q.x0 < o.box.max[0] && o.box.min[1] < q.y1 && q.y0 < o.box.max[1]);
    const body = solids.filter((o) => !terminal(o));
    const sides = [['on the left', (o) => fab.x0 / MM - o.box.min[0]], ['on the right', (o) => o.box.max[0] - fab.x1 / MM], ['at the top', (o) => o.box.max[1] + fab.y0 / MM], ['at the bottom', (o) => -fab.y1 / MM - o.box.min[1]]];
    const furthest = (list, gap) => list.reduce((a, b) => (gap(b) > gap(a) ? b : a), list[0]);
    for (const [where, gap] of sides) {
      const past = body.length && furthest(body, gap), all = furthest(solids, gap);
      const mm = (d) => Math.round(Math.abs(d) * 100) / 100;
      if (past && gap(past) > 0.2 + 1e-6) out.push({ shapeId: past.s.id, text: `${past.s.name || past.s.kind} reaches ${mm(gap(past))} mm past the body outline ${where}` });
      else if (gap(all) < -0.2 - 1e-6) out.push({ shapeId: all.s.id, text: `The model stops ${mm(gap(all))} mm short of the body outline ${where} (${all.s.name || all.s.kind} reaches furthest)` });
    }
  }
  return out;
}

/**
 * Fit box `s` (a shape, nm) to the fab outline seen from above: its x/y size and centre (#155). Throws
 * an Error with the reason when it can't.
 */
export function fitBodyShape(fp, s) {
  if (s.kind !== 'box') throw new Error(`${s.name || s.kind} is a ${s.kind}: only a box can be fitted to the body outline.`);
  const r = s.rot || [0, 0, 0], q = (((r[2] || 0) % 180) + 180) % 180;
  if (r[0] || r[1] || (q !== 0 && q !== 90)) throw new Error(`${s.name || 'The box'} is tilted: only a box square to the board can be fitted.`);
  const fab = fabBody(fp);
  if (!fab) throw new Error(`${fp.name} has no body outline on the fab layer to fit to (set one with set_footprint_outline).`);
  const w = fab.x1 - fab.x0, l = fab.y1 - fab.y0;
  s.at = [Math.round((fab.x0 + fab.x1) / 2), Math.round((fab.y0 + fab.y1) / 2), s.at?.[2] ?? 0];
  s.size = q === 90 ? [l, w, s.size[2]] : [w, l, s.size[2]];
  return s;
}

// A point inside a closed mesh: count the crossings of a ray (Möller–Trumbore). The ray leans a little
// off the axes so it doesn't run along a box's edges.
const RAY = norm([0.1234, 0.0567, 1]);
function inside(tris, p) {
  let n = 0;
  for (let i = 0; i < tris.length; i += 9) {
    const a = [tris[i], tris[i + 1], tris[i + 2]], e1 = sub([tris[i + 3], tris[i + 4], tris[i + 5]], a), e2 = sub([tris[i + 6], tris[i + 7], tris[i + 8]], a);
    const h = cross(RAY, e2), det = dot(e1, h);
    if (Math.abs(det) < 1e-12) continue;
    const f = 1 / det, s = sub(p, a), u = f * dot(s, h);
    if (u < 0 || u > 1) continue;
    const q = cross(s, e1), v = f * dot(RAY, q);
    if (v < 0 || u + v > 1) continue;
    if (f * dot(e2, q) > 1e-9) n++;
  }
  return n % 2 === 1;
}
function boxContains(b, p) { return p[0] >= b.min[0] && p[0] <= b.max[0] && p[1] >= b.min[1] && p[1] <= b.max[1] && p[2] >= b.min[2] && p[2] <= b.max[2]; }

/** Points along a path (mm), about every 0.05 mm. */
function along(path) {
  const pts = [];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], d = sub(path[i], a), n = Math.max(1, Math.ceil(Math.hypot(...d) / 0.05));
    for (let k = i === 1 ? 0 : 1; k <= n; k++) pts.push(add(a, mul(d, k / n)));
  }
  return pts;
}

/**
 * Problems only a look at the model shows (#147): a lead mostly hidden inside another shape (a body or
 * shell drawn over the leads), and an SMD pad a body sits on with no lead or metal terminal on it.
 */
function hiddenProblems(fp, model) {
  const out = [], shapes = modelShapes(fp, model).filter((x) => !x.hole);
  const all = shapes.filter((s) => s.kind !== 'lead').map((s) => { const m = shapeMesh(fp, s); return { s, tris: m.positions, box: meshBounds([m]), metal: isMetal(s.material) }; }).filter((x) => x.box);
  const solids = all.filter((x) => x.box.max[2] - x.box.min[2] > 0.05); // a printed mark or a flat terminal isn't a body
  const within = (x, p) => boxContains(x.box, p) && inside(x.tris, p);
  for (const s of shapes.filter((x) => x.kind === 'lead')) {
    const path = leadPath(fp, s);
    if (!path) continue;
    const pts = along(path), by = new Map();
    let hid = 0;
    for (const p of pts) { const x = solids.find((o) => within(o, p)); if (x) { hid++; by.set(x, (by.get(x) || 0) + 1); } }
    if (hid / pts.length >= 0.5) {
      const top = [...by.entries()].sort((a, b) => b[1] - a[1])[0][0].s;
      out.push({ shapeId: s.id, text: `${s.name || 'Lead'}: hidden inside ${top.name || top.kind} (${Math.round((100 * hid) / pts.length)}% of it)` });
    }
  }
  const leadPads = new Set(shapes.filter((x) => x.kind === 'lead').map((x) => String(x.pad)));
  for (const pad of padsOf(fp).filter((p) => isSmd(p) && !leadPads.has(p.number))) {
    const turned = Math.abs(((pad.rot || 0) % 180 + 180) % 180 - 90) < 1;
    const [w, h] = turned ? [pad.size[1], pad.size[0]] : pad.size;
    const samples = [];
    for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) samples.push([(pad.at[0] + ((i + 0.5) / 5 - 0.5) * w * 0.9) / MM, -(pad.at[1] + ((j + 0.5) / 5 - 0.5) * h * 0.9) / MM]);
    if (samples.some(([x, y]) => all.some((o) => o.metal && within(o, [x, y, Math.min(0.02, (o.box.max[2] + Math.max(0, o.box.min[2])) / 2)])))) continue; // a terminal on it
    const over = samples.map(([x, y]) => solids.find((o) => !o.metal && within(o, [x, y, 0.1]))).filter(Boolean);
    if (over.length / samples.length >= 0.5) out.push({ shapeId: over[0].s.id, text: `Pad ${pad.number}: under ${over[0].s.name || over[0].s.kind}, with no lead or terminal on it` });
  }
  return out;
}

// ---------------------------------------------------------------- imported meshes

// An imported model (a DabbleCAD design, 3MF, GLB or STL) is kept in the Footprint as its parts:
// { source: 'mesh', parts: [{ name, color, clear?, data }], placement? }, where data is the part's
// triangles as little-endian float32 [x, y, z, …] in the mesh frame (mm), in base64. So a Project
// or Library carries its models with it (ADR-0016).

/** Float32 triangles -> base64. */
export function encodeTriangles(positions) {
  const f = positions instanceof Float32Array ? positions : Float32Array.from(positions);
  const bytes = new Uint8Array(f.buffer, f.byteOffset, f.byteLength);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
/** base64 -> Float32 triangles. */
export function decodeTriangles(data) {
  const bin = atob(data || ''), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Float32Array(bytes.buffer, 0, Math.floor(bytes.length / 4));
}

const decoded = new Map(); // data -> Float32Array (the last few, so redraws don't decode again)
function triangles(data) {
  let f = decoded.get(data);
  if (!f) {
    f = decodeTriangles(data);
    decoded.set(data, f);
    if (decoded.size > 64) decoded.delete(decoded.keys().next().value);
  }
  return f;
}

/** A mesh model from parts [{ name, color, clear?, positions (mm, mesh frame) }]. */
export function meshModel(parts, placement = null) {
  return {
    source: 'mesh',
    parts: parts.filter((p) => p.positions?.length >= 9).map((p) => ({ name: p.name || 'Part', color: /^#[0-9a-f]{6}$/i.test(p.color || '') ? p.color.toLowerCase() : '#8a8f98', ...(p.clear ? { clear: true } : {}), data: encodeTriangles(p.positions) })),
    ...(placement ? { placement } : {}),
  };
}

/** A mesh model's parts as viewer parts (copies: the caller may move them). */
function meshParts(model) {
  return (model.parts || []).map((p, i) => ({ shapeId: null, partIndex: i, name: p.name, material: null, color: p.color || '#8a8f98', clear: !!p.clear, positions: Array.from(triangles(p.data)) }));
}

/** An imported model's size: { parts, triangles, bytes } (bytes as stored). */
export function meshStats(model) {
  const parts = model?.parts || [];
  const bytes = parts.reduce((a, p) => a + (p.data?.length || 0), 0);
  return { parts: parts.length, triangles: Math.round((bytes * 3) / 4 / 36), bytes };
}

// ---------------------------------------------------------------- the board it sits on (M2)

const METALS = new Set(['tin', 'gold', 'copper', 'aluminium']);
/** Whether a material is drawn as metal. */
export const isMetal = (material) => METALS.has(material);

/**
 * A pad's copper outline (nm, the Footprint's frame), as the 2D view and the Gerber draw it: a
 * circle, an oval's stadium, a rounded rectangle (corners a quarter of the shorter side), a
 * chamfered pad (an octagon), else a rectangle; turned by the pad's rotation.
 */
export function padOutline(p) {
  const [w, h] = p.size, n = 32;
  if (p.shape === 'circle') return Array.from({ length: n }, (_, i) => [p.at[0] + (w / 2) * Math.cos((2 * Math.PI * i) / n), p.at[1] + (w / 2) * Math.sin((2 * Math.PI * i) / n)]);
  const sh = padShape(p);
  if (sh.type === 'capsule') {
    // a stadium: half circles round each end of the line a–b
    const [a, b] = [sh.a, sh.b], ang = Math.atan2(b[1] - a[1], b[0] - a[0]), out = [];
    for (const [c, a0] of [[b, ang - Math.PI / 2], [a, ang + Math.PI / 2]]) for (let i = 0; i <= n / 2; i++) { const t = a0 + (i / (n / 2)) * Math.PI; out.push([c[0] + sh.r * Math.cos(t), c[1] + sh.r * Math.sin(t)]); }
    return out;
  }
  if (p.shape === 'roundrect') {
    const r = Math.min(w, h) * 0.25, t = ((p.rot || 0) * Math.PI) / 180, cs = Math.cos(t), sn = Math.sin(t);
    const R = ([x, y]) => [p.at[0] + x * cs + y * sn, p.at[1] - x * sn + y * cs];
    const hw = w / 2 - r, hh = h / 2 - r, out = [];
    for (const [cx, cy, a0] of [[hw, -hh, -Math.PI / 2], [hw, hh, 0], [-hw, hh, Math.PI / 2], [-hw, -hh, Math.PI]]) for (let i = 0; i <= 6; i++) { const a = a0 + (i / 6) * (Math.PI / 2); out.push(R([cx + r * Math.cos(a), cy + r * Math.sin(a)])); }
    return out;
  }
  return sh.pts;
}

const SILK_W = 0.12 * MM;
/**
 * A Footprint's silkscreen on `layer` ('F.SilkS' on the top, 'B.SilkS' under the board) as triangles
 * (mesh frame, mm): strokes 0.12 mm wide with round joins, filled shapes filled, text in the
 * stroke font (${REF} as REF**, ${VALUE} as VAL**; mirrored underneath).
 */
export function silkMesh(fp, layer) {
  const out = [], bottom = /^B\./.test(layer), T = 0.008 * MM;
  const z0 = bottom ? -BOARD_THICKNESS - 0.036 * MM - T : 0.036 * MM, z1 = z0 + T;
  const M = ([x, y]) => [x / MM, -y / MM];
  const fill = (pts) => { if (pts.length >= 3) prism(out, pts.map(M), z0 / MM, z1 / MM); };
  const dot = (c, w) => fill(Array.from({ length: 10 }, (_, i) => [c[0] + (w / 2) * Math.cos((i / 10) * 2 * Math.PI), c[1] + (w / 2) * Math.sin((i / 10) * 2 * Math.PI)]));
  const stroke = (pts, w = SILK_W, closed = false) => {
    const list = closed ? [...pts, pts[0]] : pts;
    for (let i = 1; i < list.length; i++) {
      const [a, b] = [list[i - 1], list[i]], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 1) continue;
      const nx = (-(b[1] - a[1]) / L) * (w / 2), ny = ((b[0] - a[0]) / L) * (w / 2);
      fill([[a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny], [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny]]);
    }
    for (const p of list) dot(p, w);
  };
  const ring = (c, rad, n = 48) => Array.from({ length: n }, (_, i) => [c[0] + rad * Math.cos((i / n) * 2 * Math.PI), c[1] + rad * Math.sin((i / n) * 2 * Math.PI)]);
  for (const g of fp?.graphics || []) {
    if (g.layer !== layer) continue;
    const w = g.width || SILK_W, solid = g.fill === 'outline' || g.fill === true || g.fill === 'solid';
    if (g.type === 'line') stroke(g.pts || [], w);
    else if (g.type === 'rect') { const pts = [g.a, [g.b[0], g.a[1]], g.b, [g.a[0], g.b[1]]]; if (solid) fill(pts); stroke(pts, w, true); }
    else if (g.type === 'poly' || g.type === 'polygon') { if (solid) fill(g.pts); stroke(g.pts || [], w, true); }
    else if (g.type === 'circle') { if (solid) fill(ring(g.c, g.r + w / 2)); else stroke(ring(g.c, g.r), w, true); }
    else if (g.type === 'arc') {
      const k = arcCircle(g.start, g.mid, g.end);
      if (!k) { stroke([g.start, g.end], w); continue; }
      const ang = (q) => Math.atan2(q[1] - k.c[1], q[0] - k.c[0]), nrm = (x) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      const a0 = ang(g.start); let sw = nrm(ang(g.end) - a0);
      if (nrm(ang(g.mid) - a0) > sw) sw -= 2 * Math.PI;
      const n = Math.max(4, Math.ceil(Math.abs(sw) / (Math.PI / 24)));
      stroke(Array.from({ length: n + 1 }, (_, i) => [k.c[0] + k.r * Math.cos(a0 + (sw * i) / n), k.c[1] + k.r * Math.sin(a0 + (sw * i) / n)]), w);
    } else if (g.type === 'text' && g.text) {
      const str = String(g.text).replace(/\$\{REF\}/g, 'REF**').replace(/\$\{VALUE\}/g, 'VAL**');
      const size = g.size || 1 * MM, t = ((g.rot || 0) * Math.PI) / 180, cs = Math.cos(t), sn = Math.sin(t);
      const turn = ([x, y]) => { const dx = x - g.at[0], dy = y - g.at[1]; return [g.at[0] + dx * cs + dy * sn, g.at[1] - dx * sn + dy * cs]; };
      for (const pl of strokeText(str, { at: g.at, size, mirror: bottom })) stroke(pl.map(turn), Math.max(SILK_W, size * 0.15));
    }
  }
  return out;
}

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
    // its true outline (a square pad 1 among round ones, an SDIP's ovals, rounded corners…)
    const poly = padOutline(p).map(([x, y]) => [x / MM, -y / MM]);
    const layer = (z) => { const m = []; prism(m, poly, z / MM, (z + CU) / MM); return m; };
    out.push({ key: `pad:${i}`, positions: layer(0), color: materialColor('gold'), metal: true });
    if (p.drill) {
      out.push({ key: `pad:${i}`, positions: layer(-BOARD_THICKNESS - CU), color: materialColor('gold'), metal: true });
      // the hole: a dark plug through the board, just proud of the copper
      out.push({ key: null, positions: shapeMesh(fp, { id: '', kind: 'cylinder', material: 'plastic-black', at: [p.at[0], p.at[1], -BOARD_THICKNESS - 2 * CU], r: p.drill / 2, h: BOARD_THICKNESS + 4 * CU, axis: 'z' }).positions, color: '#0a0a0a' });
    }
  });
  // the silkscreen, white on the top and under the board
  for (const layer of ['F.SilkS', 'B.SilkS']) { const silk = silkMesh(fp, layer); if (silk.length) out.push({ key: null, positions: silk, color: '#f2f2f2' }); }
  const court = courtyardBox(fp);
  if (court) {
    const ring = [];
    prism(ring, [[court.x0 / MM, -court.y0 / MM], [court.x1 / MM, -court.y0 / MM], [court.x1 / MM, -court.y1 / MM], [court.x0 / MM, -court.y1 / MM]].reverse(), 0.001, 0.002);
    out.push({ key: null, positions: ring, color: '#d0d4da', outline: true });
  }
  return out;
}
