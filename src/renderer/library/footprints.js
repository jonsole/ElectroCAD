// Footprint generators for the built-in starter Library (#12). No third-party library is
// bundled: every Footprint here is computed from a few dimensions, with pad sizes following
// IPC-7351 nominal land patterns as KiCad's generated libraries do. Names follow KiCad's, so
// exports and imports line up. All lengths integer nm (ADR-0003); +Y down; origin at the centre.
import { mm } from '../core/units.js';
import { generatedModel } from './models.js';

const SMD = ['F.Cu', 'F.Paste', 'F.Mask'];
const THT = ['*.Cu', '*.Mask'];
const r = (v) => mm(v);

/** The box round some pads and boxes ({x0, y0, x1, y1}, nm). */
function extent(pads, boxes = []) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pads) {
    x0 = Math.min(x0, p.at[0] - p.size[0] / 2); x1 = Math.max(x1, p.at[0] + p.size[0] / 2);
    y0 = Math.min(y0, p.at[1] - p.size[1] / 2); y1 = Math.max(y1, p.at[1] + p.size[1] / 2);
  }
  for (const b of boxes) { x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0); x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1); }
  return { x0, y0, x1, y1 };
}
const q10 = (v) => Math.round(v / 10_000) * 10_000;

/** A courtyard rectangle around everything (the pads, and the body), with IPC's 0.25 mm excess, rounded to 0.01 mm. */
function courtyard(pads, extra = 0.25, boxes = []) {
  const b = extent(pads, boxes), e = r(extra);
  return { type: 'rect', layer: 'F.CrtYd', a: [q10(b.x0 - e), q10(b.y0 - e)], b: [q10(b.x1 + e), q10(b.y1 + e)] };
}
const footprint = (name, pads) => ({ name, pads, graphics: [courtyard(pads)] });

/**
 * A Footprint with its package's body on the fab layer: `body` is [w, h] mm centred on `at` (mm),
 * or { circle: d } round `at`. The courtyard takes in the pads and the body, `margin` mm out (IPC's 0.25).
 */
export function withBody(name, pads, body, at = [0, 0], { silk = 'outline', margin = 0.25 } = {}) {
  const [cx, cy] = at.map(r);
  if (body.circle) {
    const rad = r(body.circle / 2), box = { x0: cx - rad, y0: cy - rad, x1: cx + rad, y1: cy + rad };
    const ext = extent(pads), roundYard = ext.x0 >= box.x0 && ext.x1 <= box.x1 && ext.y0 >= box.y0 && ext.y1 <= box.y1;
    return { name, pads, graphics: [
      roundYard ? { type: 'circle', layer: 'F.CrtYd', c: [cx, cy], r: q10(rad + r(margin)) } : courtyard(pads, margin, [box]),
      { type: 'circle', layer: 'F.Fab', c: [cx, cy], r: rad, width: r(0.1) },
      ...silkCircle(pads, [cx, cy], rad), ...pin1Dot(name, pads, box),
    ] };
  }
  const [w, h] = body.map(r), box = { x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2 };
  return { name, pads, graphics: [courtyard(pads, margin, [box]), { type: 'rect', layer: 'F.Fab', a: [box.x0, box.y0], b: [box.x1, box.y1], width: r(0.1) },
    ...(silk === 'dip' ? silkDip(pads, box) : [...silkRect(pads, box), ...pin1Dot(name, pads, box)])] };
}

// ---------------------------------------------------------------- silkscreen (#117)

const SILK_OUT = r(0.11), SILK_CLEAR = r(0.2) + r(0.06), SILK_MIN = r(0.2);
/** Pads as boxes grown by the silk's clearance (to its centre line). */
const keepOuts = (pads) => pads.map((p) => ({ x0: p.at[0] - p.size[0] / 2 - SILK_CLEAR, x1: p.at[0] + p.size[0] / 2 + SILK_CLEAR, y0: p.at[1] - p.size[1] / 2 - SILK_CLEAR, y1: p.at[1] + p.size[1] / 2 + SILK_CLEAR }));
const inBox = ([x, y], b) => x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1;
/** A straight run from a to b (axis-aligned), less the stretches over pads: [[a', b']] pieces. */
function clipRun(a, b, boxes) {
  const k = a[0] === b[0] ? 1 : 0, j = 1 - k, lo = Math.min(a[k], b[k]), hi = Math.max(a[k], b[k]);
  const cuts = boxes.filter((q) => (j === 0 ? a[0] > q.x0 && a[0] < q.x1 : a[1] > q.y0 && a[1] < q.y1)).map((q) => (k === 0 ? [q.x0, q.x1] : [q.y0, q.y1])).sort((u, v) => u[0] - v[0]);
  const out = [];
  let at = lo;
  for (const [c0, c1] of cuts) { if (c0 > at) out.push([at, Math.min(c0, hi)]); at = Math.max(at, c1); if (at >= hi) break; }
  if (at < hi) out.push([at, hi]);
  const pt = (v) => (k === 0 ? [Math.round(v), a[1]] : [a[0], Math.round(v)]);
  return out.filter(([u, v]) => v - u >= SILK_MIN).map(([u, v]) => [pt(u), pt(v)]);
}
const silkLine = (pts) => ({ type: 'line', layer: 'F.SilkS', pts });
/** The body's outline just outside it, broken clear of the pads (chips: lines between the pads; QFP: corners). */
function silkRect(pads, box) {
  const x0 = box.x0 - SILK_OUT, x1 = box.x1 + SILK_OUT, y0 = box.y0 - SILK_OUT, y1 = box.y1 + SILK_OUT, ko = keepOuts(pads);
  const pieces = [[[x0, y0], [x1, y0]], [[x1, y0], [x1, y1]], [[x1, y1], [x0, y1]], [[x0, y1], [x0, y0]]].flatMap(([a, b]) => clipRun(a, b, ko));
  // pieces meeting at a corner become one line
  const lines = [];
  for (const [a, b] of pieces) {
    const prev = lines.find((l) => { const e = l[l.length - 1]; return (e[0] === a[0] && e[1] === a[1]) || (e[0] === b[0] && e[1] === b[1]); });
    if (prev) prev.push(prev[prev.length - 1][0] === a[0] && prev[prev.length - 1][1] === a[1] ? b : a);
    else lines.push([a, b]);
  }
  return lines.map(silkLine);
}
/** A round body's circle, broken clear of the pads. */
function silkCircle(pads, c, rad) {
  const R = rad + SILK_OUT, n = 72, ko = keepOuts(pads), out = [];
  let run = [];
  const at = (i) => [Math.round(c[0] + R * Math.cos((2 * Math.PI * i) / n)), Math.round(c[1] + R * Math.sin((2 * Math.PI * i) / n))];
  const free = (i) => ![at(i), at(i + 1), at(i + 0.5)].some((p) => ko.some((b) => inBox(p, b)));
  if (Array.from({ length: n }, (_, i) => free(i)).every(Boolean)) return [{ type: 'circle', layer: 'F.SilkS', c, r: R }];
  for (let i = 0; i < n; i++) {
    if (free(i)) { if (!run.length) run.push(at(i)); run.push(at(i + 1)); } else if (run.length) { out.push(run); run = []; }
  }
  if (run.length) out.push(run);
  return out.filter((l) => l.length > 2).map(silkLine);
}
/** A DIP's silk: a box between the rows of pads, just past the body's ends, with a half-round notch at pin 1's end. */
function silkDip(pads, box) {
  const xs = pads.map((p) => p.at[0]), ys = pads.map((p) => p.at[1]), padW = Math.max(...pads.map((p) => p.size[0]));
  const pitch = Math.min(...[...new Set(ys)].sort((a, b) => a - b).slice(1).map((v, i, a) => v - [...new Set(ys)].sort((u, w) => u - w)[i]));
  // across: between the rows of pads (the body covers it); along: just past the body's ends, as round an SMD body
  const xh = Math.max(...xs) - padW / 2 - SILK_CLEAR, yh = Math.max(box.y1 + SILK_OUT, Math.max(...ys) + Math.round(pitch * 0.52)), nr = Math.min(r(1), xh * 0.4);
  return [
    silkLine([[-nr, -yh], [-xh, -yh], [-xh, yh], [xh, yh], [xh, -yh], [nr, -yh]]),
    { type: 'arc', layer: 'F.SilkS', start: [-nr, -yh], mid: [0, -yh + nr], end: [nr, -yh] },
  ];
}
/** Parts that mark pin 1 (or a polarity) with a dot: ICs and transistors, diodes, LEDs, polarised capacitors; not those whose pin 1 pad is square. */
const marksPin1 = (name, pads) => !/^(PinHeader|JST|TerminalBlock|SW_|Crystal_HC49|TO-92|TO-220|MountingHole|Fiducial)/.test(name)
  && (/^(D_|LED_|CP_)/.test(name) || new Set(pads.map((p) => p.number)).size >= 3);
/** A dot just outside pin 1's pad, on its side away from the body. */
function pin1Dot(name, pads, box) {
  const p1 = pads.find((p) => p.number === '1');
  if (!p1 || !marksPin1(name, pads)) return [];
  const c = [(box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2], half = [(box.x1 - box.x0) / 2 || 1, (box.y1 - box.y0) / 2 || 1];
  const d = [p1.at[0] - c[0], p1.at[1] - c[1]], k = Math.abs(d[0]) / half[0] >= Math.abs(d[1]) / half[1] ? 0 : 1;
  const at = [...p1.at];
  at[k] = Math.round(p1.at[k] + Math.sign(d[k] || -1) * (p1.size[k] / 2 + r(0.45)));
  return [{ type: 'circle', layer: 'F.SilkS', c: at, r: r(0.15), fill: 'outline' }];
}
const smdPad = (n, x, y, w, h, shape = 'roundrect') => ({ number: n, at: [r(x), r(y)], shape, size: [r(w), r(h)], layers: SMD });

// ---------------------------------------------------------------- two-terminal SMD chips

/** Chip sizes, smallest first. (An explicit list: '1206' looks like an integer, so object key order would put it first.) */
export const CHIP_ORDER = ['0201', '0402', '0603', '0805', '1206', '1210', '1812', '2010', '2512'];

/** IPC-7351 nominal (density B) lands for chip resistors/capacitors/inductors, as in KiCad. */
export const CHIP_SIZES = {
  '0201': { metric: '0603', pad: [0.46, 0.4], x: 0.32 },
  '0402': { metric: '1005', pad: [0.54, 0.64], x: 0.51 },
  '0603': { metric: '1608', pad: [0.8, 0.95], x: 0.825 },
  '0805': { metric: '2012', pad: [1.025, 1.4], x: 0.9125 },
  '1206': { metric: '3216', pad: [1.125, 1.75], x: 1.4625 },
  '1210': { metric: '3225', pad: [1.125, 2.65], x: 1.4625 },
  '1812': { metric: '4532', pad: [1.3, 3.4], x: 2.1 },
  '2010': { metric: '5025', pad: [1.25, 2.65], x: 2.3 },
  '2512': { metric: '6332', pad: [1.4, 3.35], x: 2.95 },
};
/** The chip sizes each kind of part comes in. */
const CHIP_KINDS = {
  R: CHIP_ORDER,
  C: ['0201', '0402', '0603', '0805', '1206', '1210', '1812'],
  L: ['0402', '0603', '0805', '1206', '1210', '1812'],
  LED: ['0402', '0603', '0805', '1206'],
  D: ['0402', '0603', '0805', '1206'],
};

/** A chip Footprint, e.g. chip('R', '0603') -> R_0603_1608Metric. */
export function chip(prefix, size) {
  const s = CHIP_SIZES[size];
  const pad = (n, sign) => ({ number: n, at: [sign * r(s.x), 0], shape: 'roundrect', size: [r(s.pad[0]), r(s.pad[1])], layers: SMD });
  // the body from its metric size: 1608 is 1.6 × 0.8 mm
  const body = [Number(s.metric.slice(0, 2)) / 10, Number(s.metric.slice(2)) / 10];
  return withBody(`${prefix}_${size}_${s.metric}Metric`, [pad('1', -1), pad('2', 1)], body);
}

/** Moulded tantalum capacitors, EIA case A–D (pad 1 is +). */
const TANTALUM = [['3216-18', 'A', [3.2, 1.6], [1.25, 1.35], 1.4], ['3528-21', 'B', [3.5, 2.8], [1.35, 2.35], 1.5], ['6032-28', 'C', [6.0, 3.2], [2.25, 2.35], 2.55], ['7343-31', 'D', [7.3, 4.3], [2.25, 2.55], 3.1]];
export function tantalum([eia, kase, body, pad, x]) {
  return withBody(`CP_EIA-${eia}_Kemet-${kase}`, [smdPad('1', -x, 0, ...pad), smdPad('2', x, 0, ...pad)], body);
}

/** SMD aluminium electrolytics: a can `d` across on a square base (pad 1 is +). */
const ELEC_SMD = [[4, 5.4], [5, 5.4], [6.3, 5.4], [8, 10.2]];
export function elecSmd([d, hgt]) {
  const x = Math.round(d * 0.43 * 100) / 100, len = Math.round((d * 0.45 + 0.5) * 100) / 100, w = d >= 8 ? 2.0 : 1.6;
  return withBody(`CP_Elec_${d}x${hgt}`, [smdPad('1', -x, 0, len, w), smdPad('2', x, 0, len, w)], [d + 0.3, d + 0.3]);
}

/** SMD diodes: [name, body [l, w], pad [w, h], pad centre x]. Pad 1 is the cathode. */
const SMD_DIODES = [
  ['D_SOD-523', [1.2, 0.8], [0.6, 0.7], 0.7], ['D_SOD-323', [1.7, 1.25], [0.6, 0.45], 1.05], ['D_SOD-123', [2.7, 1.6], [0.91, 1.22], 1.635],
  ['D_SMA', [4.3, 2.6], [2.5, 1.7], 2.0], ['D_SMB', [4.3, 3.6], [2.5, 2.3], 2.15], ['D_SMC', [6.9, 5.9], [2.5, 3.3], 3.4],
  ['D_MiniMELF', [3.5, 1.5], [1.0, 1.6], 1.7], ['D_MELF', [5.0, 2.5], [1.5, 2.7], 2.4],
];
export const smdDiode = ([name, body, pad, x]) => withBody(name, [smdPad('1', -x, 0, ...pad), smdPad('2', x, 0, ...pad)], body);

// ---------------------------------------------------------------- two-terminal through-hole

const thtPad = (n, at, size, drill, square = false) => ({ number: n, at: at.map(r), shape: square ? 'rect' : 'circle', size: [r(size), r(size)], drill: r(drill), layers: THT });

/** Two through-hole pads `pitch` mm apart, pad 1 square (KiCad's convention for polarity); `body` as withBody's. */
export function twoPinTht(name, pitch, { pad = 1.6, drill = 0.8, body = null } = {}) {
  const pads = [thtPad('1', [-pitch / 2, 0], pad, drill, true), thtPad('2', [pitch / 2, 0], pad, drill)];
  return body ? withBody(name, pads, body) : footprint(name, pads);
}
export const AXIAL_RESISTOR = () => twoPinTht('R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal', 10.16, { body: [6.3, 2.5] });
export const AXIAL_INDUCTOR = () => twoPinTht('L_Axial_L6.6mm_D2.7mm_P10.16mm_Horizontal', 10.16, { body: [6.6, 2.7] });
export const AXIAL_DIODE = () => twoPinTht('D_DO-41_SOD81_P10.16mm_Horizontal', 10.16, { pad: 2.2, drill: 1.1, body: [5.2, 2.7] });
export const DISC_CAPACITOR = () => twoPinTht('C_Disc_D5.0mm_W2.5mm_P5.00mm', 5.0, { body: [5.0, 2.5] });
export const RADIAL_ELECTROLYTIC = () => twoPinTht('CP_Radial_D5.0mm_P2.00mm', 2.0, { body: { circle: 5.0 } });
export const LED_5MM = () => twoPinTht('LED_D5.0mm', 2.54, { pad: 1.8, drill: 0.9, body: { circle: 5.8 } });

/** More through-hole two-pin parts: axial resistors and diodes, radial and disc capacitors, a 3 mm LED. */
function moreTwoPin() {
  return [
    twoPinTht('R_Axial_DIN0204_L3.6mm_D1.6mm_P7.62mm_Horizontal', 7.62, { pad: 1.4, drill: 0.7, body: [3.6, 1.6] }),
    twoPinTht('R_Axial_DIN0309_L9.0mm_D3.2mm_P12.70mm_Horizontal', 12.7, { body: [9.0, 3.2] }),
    twoPinTht('R_Axial_DIN0411_L9.9mm_D3.6mm_P15.24mm_Horizontal', 15.24, { pad: 2.0, drill: 1.0, body: [9.9, 3.6] }),
    twoPinTht('D_DO-35_SOD27_P7.62mm_Horizontal', 7.62, { body: [3.8, 1.9] }),
    ...[[4, 1.5], [6.3, 2.5], [8, 3.5], [10, 5], [12.5, 5]].map(([d, p]) => twoPinTht(`CP_Radial_D${d.toFixed(1)}mm_P${p.toFixed(2)}mm`, p, { pad: p < 2 ? 1.2 : p >= 5 ? 2.0 : 1.6, drill: p < 2 ? 0.6 : p >= 5 ? 1.0 : 0.8, body: { circle: d } })),
    twoPinTht('C_Disc_D3.0mm_W1.6mm_P2.50mm', 2.5, { pad: 1.4, drill: 0.7, body: [3.0, 1.6] }),
    twoPinTht('C_Disc_D7.5mm_W2.5mm_P5.00mm', 5.0, { body: [7.5, 2.5] }),
    twoPinTht('LED_D3.0mm', 2.54, { pad: 1.8, drill: 0.9, body: { circle: 3.8 } }),
  ];
}

// ---------------------------------------------------------------- pin headers and connectors

/**
 * A 2.54 mm pin header: 1xN (pins down one column) or 2xN (odd pins in the left column, even in
 * the right, as KiCad numbers them). Pad 1 is square.
 */
export function pinHeader(rows, n) {
  const pads = [];
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < rows; c++) {
      const num = rows === 1 ? i + 1 : i * 2 + c + 1;
      const x = rows === 1 ? 0 : (c - 0.5) * 2.54;
      pads.push({ number: String(num), at: [r(x), r((i - (n - 1) / 2) * 2.54)], shape: num === 1 ? 'rect' : 'oval', size: [r(1.7), r(1.7)], drill: r(1.0), layers: THT });
    }
  }
  // the plastic is 2.54 mm a pin, wider than the pads' rings
  return withBody(`PinHeader_${rows}x${String(n).padStart(2, '0')}_P2.54mm_Vertical`, pads, [rows * 2.54, n * 2.54]);
}

/** A row of `n` through-hole pins `pitch` apart along x (pad 1 square, on the left), and its body [x0, y0, x1, y1] past the end pins. */
function pinRow(name, n, pitch, { pad, drill, ends, y0, y1 }) {
  const pads = Array.from({ length: n }, (_, i) => ({ number: String(i + 1), at: [r((i - (n - 1) / 2) * pitch), 0], shape: i === 0 ? 'rect' : 'oval', size: pad.map(r), drill: r(drill), layers: THT }));
  const half = ((n - 1) * pitch) / 2 + ends;
  return withBody(name, pads, [2 * half, y1 - y0], [0, (y0 + y1) / 2]);
}
const nn = (n) => String(n).padStart(2, '0');
export const jstPH = (n) => pinRow(`JST_PH_B${n}B-PH-K_1x${nn(n)}_P2.00mm_Vertical`, n, 2.0, { pad: [1.2, 1.75], drill: 0.75, ends: 1.95, y0: -1.7, y1: 2.8 });
export const jstXH = (n) => pinRow(`JST_XH_B${n}B-XH-A_1x${nn(n)}_P2.50mm_Vertical`, n, 2.5, { pad: [1.7, 2.0], drill: 0.95, ends: 2.45, y0: -2.35, y1: 3.4 });
export const terminal508 = (n) => pinRow(`TerminalBlock_Phoenix_MKDS-1,5-${n}-5.08_1x${nn(n)}_P5.08mm_Horizontal`, n, 5.08, { pad: [2.6, 2.6], drill: 1.3, ends: 2.54, y0: -4.2, y1: 4.6 });
export const terminal35 = (n) => pinRow(`TerminalBlock_Phoenix_PT-1,5-${n}-3.5-H_1x${nn(n)}_P3.50mm_Horizontal`, n, 3.5, { pad: [2.0, 2.0], drill: 1.0, ends: 1.75, y0: -3.3, y1: 3.9 });

// ---------------------------------------------------------------- IC packages

/** Dual-row package pads: 1…n/2 down the left, the rest up the right (pin 1 top left). */
function dualRow(n, pitch, x, padSize, extra = {}) {
  const half = n / 2;
  return Array.from({ length: n }, (_, i) => {
    const left = i < half;
    const row = left ? i : n - 1 - i;
    return { number: String(i + 1), at: [r(left ? -x : x), r((row - (half - 1) / 2) * pitch)], shape: 'roundrect', size: padSize.map(r), layers: SMD, ...extra };
  });
}

const SOIC_LENGTH = { 8: 4.9, 14: 8.7, 16: 9.9 };
/** SOIC-n, 3.9 mm body, 1.27 mm pitch. */
export function soic(n) {
  return withBody(`SOIC-${n}_3.9x${SOIC_LENGTH[n].toFixed(1)}mm_P1.27mm`, dualRow(n, 1.27, 2.475, [1.95, 0.6]), [3.9, SOIC_LENGTH[n]]);
}
const SOICW_LENGTH = { 16: 10.3, 20: 12.8, 24: 15.4, 28: 17.9 };
/** Wide SOIC-n: 7.5 mm body, 1.27 mm pitch. */
export const soicWide = (n) => withBody(`SOIC-${n}W_7.5x${SOICW_LENGTH[n].toFixed(1)}mm_P1.27mm`, dualRow(n, 1.27, 4.65, [2.0, 0.6]), [7.5, SOICW_LENGTH[n]]);
/** MSOP-8 (0.65 mm) and MSOP-10 (0.5 mm), 3 × 3 mm. */
export const msop = (n) => withBody(`MSOP-${n}_3x3mm_P${n === 8 ? '0.65' : '0.5'}mm`, dualRow(n, n === 8 ? 0.65 : 0.5, 2.15, [1.45, n === 8 ? 0.42 : 0.3]), [3, 3]);
const TSSOP_LENGTH = { 8: 3.0, 14: 5.0, 16: 5.0, 20: 6.5, 24: 7.8, 28: 9.7 };
/** TSSOP-n: 4.4 mm body, 0.65 mm pitch. */
export const tssop = (n) => withBody(`TSSOP-${n}_4.4x${TSSOP_LENGTH[n].toFixed(1)}mm_P0.65mm`, dualRow(n, 0.65, 2.85, [1.5, 0.45]), [4.4, TSSOP_LENGTH[n]]);
const SSOP_LENGTH = { 20: 7.2, 28: 10.2 };
/** SSOP-n: 5.3 mm body, 0.65 mm pitch. */
export const ssop = (n) => withBody(`SSOP-${n}_5.3x${SSOP_LENGTH[n].toFixed(1)}mm_P0.65mm`, dualRow(n, 0.65, 3.6, [1.75, 0.45]), [5.3, SSOP_LENGTH[n]]);

/** DIP-n, row spacing `w` (7.62 or 15.24 mm), 2.54 mm pitch, pad 1 square. */
export function dip(n, w = 7.62) {
  const pads = dualRow(n, 2.54, w / 2, [1.6, 1.6]).map((p) => ({ ...p, shape: p.number === '1' ? 'rect' : 'circle', drill: r(0.8), layers: THT }));
  return withBody(`DIP-${n}_W${w.toFixed(2)}mm`, pads, [w - 1.27, (n / 2) * 2.54], [0, 0], { silk: 'dip' });
}

/** Shrink DIP (SDIP): 1.778 mm pitch, row spacing `w`; oval pads, narrow along the row so neighbours keep their clearance. */
export function sdip(n, w) {
  const pads = dualRow(n, 1.778, w / 2, [1.6, 1.2]).map((p) => ({ ...p, shape: p.number === '1' ? 'rect' : 'oval', drill: r(0.8), layers: THT }));
  return withBody(`SDIP-${n}_W${w.toFixed(2)}mm_P1.778mm`, pads, [w - 1.27, (n / 2) * 1.778 + 0.6], [0, 0], { silk: 'dip' });
}

/** SOT-23 (3 pins: 1 and 2 on the left, 3 on the right). */
export function sot23() {
  const pad = (n, x, y) => ({ number: n, at: [r(x), r(y)], shape: 'roundrect', size: [r(1.475), r(0.6)], layers: SMD });
  return withBody('SOT-23', [pad('1', -1.1375, -0.95), pad('2', -1.1375, 0.95), pad('3', 1.1375, 0)], [1.3, 2.9]);
}

/** SOT-23-5 (1–3 down the left, 4–5 up the right). */
export function sot23_5() {
  const pad = (n, x, y) => ({ number: n, at: [r(x), r(y)], shape: 'roundrect', size: [r(1.325), r(0.6)], layers: SMD });
  return withBody('SOT-23-5', [pad('1', -1.1375, -0.95), pad('2', -1.1375, 0), pad('3', -1.1375, 0.95), pad('4', 1.1375, 0.95), pad('5', 1.1375, -0.95)], [1.6, 2.9]);
}
/** SOT-23-6 (1–3 down the left, 4–6 up the right). */
export const sot23_6 = () => withBody('SOT-23-6', dualRow(6, 0.95, 1.1375, [1.325, 0.6]), [1.6, 2.9]);
/** SC-70 packages: SOT-323 (3 pins), SOT-353 (5), SOT-363 (6); 0.65 mm pitch, 1.25 × 2.0 mm body. */
export function sc70(n) {
  const name = { 3: 'SOT-323_SC-70', 5: 'SOT-353_SC-70-5', 6: 'SOT-363_SC-70-6' }[n];
  const pad = (k, x, y) => smdPad(k, x, y, 0.9, 0.4);
  const pads = n === 3 ? [pad('1', -0.95, -0.65), pad('2', -0.95, 0.65), pad('3', 0.95, 0)]
    : n === 5 ? [pad('1', -0.95, -0.65), pad('2', -0.95, 0), pad('3', -0.95, 0.65), pad('4', 0.95, 0.65), pad('5', 0.95, -0.65)]
      : dualRow(6, 0.65, 0.95, [0.9, 0.4]);
  return withBody(name, pads, [1.25, 2.0]);
}

/** SOT-223 with the tab joined to pin 2 (regulators). */
export function sot223() {
  const pad = (n, x, y, w, h) => ({ number: n, at: [r(x), r(y)], shape: 'roundrect', size: [r(w), r(h)], layers: SMD });
  return withBody('SOT-223-3_TabPin2', [pad('1', -3.15, -2.3, 2, 1.5), pad('2', -3.15, 0, 2, 1.5), pad('3', -3.15, 2.3, 2, 1.5), pad('2', 3.15, 0, 2, 3.8)], [3.5, 6.5]);
}
/** SOT-89-3: pins 1–3 down the left, the tab (pin 2) under the body. */
export const sot89 = () => withBody('SOT-89-3', [smdPad('1', -1.9, -1.5, 1.4, 0.9), smdPad('2', -1.9, 0, 1.4, 0.9), smdPad('3', -1.9, 1.5, 1.4, 0.9), smdPad('2', 0.65, 0, 2.2, 1.8)], [2.5, 4.5]);
/** TO-252 (DPAK) and TO-263 (D²PAK): pins 1 and 3 on the left, the tab (pin 2) on the right. */
export const dpak = () => withBody('TO-252-2', [smdPad('1', -4.3, -2.28, 2.2, 1.2), smdPad('3', -4.3, 2.28, 2.2, 1.2), smdPad('2', 1.6, 0, 6.0, 5.8)], [6.1, 6.5], [0.15, 0]);
export const d2pak = () => withBody('TO-263-2', [smdPad('1', -6.4, -2.54, 3.0, 1.6), smdPad('3', -6.4, 2.54, 3.0, 1.6), smdPad('2', 2.2, 0, 8.0, 10.0)], [8.6, 10.1], [0.3, 0]);

/** Pads round four sides, `n`/4 a side at `pitch`, `d` out from the centre, counter-clockwise from pin 1 at the top of the left side. */
function quadPads(n, pitch, d, len, w) {
  const k = n / 4, pads = [];
  for (let i = 0; i < n; i++) {
    const side = Math.floor(i / k), j = i % k, off = (j - (k - 1) / 2) * pitch;
    const [x, y, sw, sh] = [[-d, off, len, w], [off, d, w, len], [d, -off, len, w], [-off, -d, w, len]][side];
    pads.push({ number: String(i + 1), at: [r(x), r(y)], shape: 'roundrect', size: [r(sw), r(sh)], layers: SMD });
  }
  return pads;
}

/**
 * QFN-n with an exposed pad (numbered n+1): n/4 pads a side at `pitch`, numbered
 * counter-clockwise from pin 1 at the top of the left side.
 */
export function qfn(n, body, pitch) {
  const pads = quadPads(n, pitch, body / 2 - 0.05, 0.8, Math.round(pitch * 0.55 * 100) / 100);
  const ep = Math.round(body * 0.55 * 100) / 100;
  pads.push({ number: String(n + 1), at: [0, 0], shape: 'rect', size: [r(ep), r(ep)], layers: SMD });
  return withBody(`QFN-${n}-1EP_${body}x${body}mm_P${pitch}mm_EP${ep}x${ep}mm`, pads, [body, body]);
}
/** DFN-8, 3 × 3 mm, 0.5 mm pitch, with an exposed pad (9). */
export function dfn8() {
  const pads = dualRow(8, 0.5, 1.45, [0.8, 0.28]);
  pads.push({ number: '9', at: [0, 0], shape: 'rect', size: [r(1.6), r(2.4)], layers: SMD });
  return withBody('DFN-8-1EP_3x3mm_P0.5mm_EP1.6x2.4mm', pads, [3, 3]);
}
/** A TQFP / LQFP: `n` pins, `body` mm square, at `pitch`; pads 1.5 mm long reaching 0.65 mm past the body's middle. */
export function qfp(kind, n, body, pitch) {
  return withBody(`${kind}-${n}_${body}x${body}mm_P${pitch}mm`, quadPads(n, pitch, body / 2 + 0.65, 1.5, pitch >= 0.8 ? 0.55 : 0.3), [body, body]);
}

// ---------------------------------------------------------------- transistors, crystals, switches

/** TO-92, three leads in line at 1.27 mm (the flat face to the front, +y). */
export const to92 = () => withBody('TO-92_Inline', [-1.27, 0, 1.27].map((x, i) => ({ number: String(i + 1), at: [r(x), 0], shape: i === 0 ? 'rect' : 'oval', size: [r(1.05), r(1.5)], drill: r(0.75), layers: THT })), [4.8, 3.8], [0, -0.6]);
/** TO-220-3, standing up: the tab at the back (-y). */
export const to220 = () => withBody('TO-220-3_Vertical', [-2.54, 0, 2.54].map((x, i) => ({ number: String(i + 1), at: [r(x), 0], shape: i === 0 ? 'rect' : 'oval', size: [r(1.905), r(2.0)], drill: r(1.1), layers: THT })), [10.0, 4.6], [0, 0.5]);
/** An HC-49/U crystal, standing up. */
export const hc49 = () => withBody('Crystal_HC49-U_Vertical', [thtPad('1', [-2.44, 0], 1.5, 0.8), thtPad('2', [2.44, 0], 1.5, 0.8)], [11.05, 4.65]);
/** A 3.2 × 2.5 mm SMD crystal, four pads (1 and 3 the crystal, 2 and 4 ground). */
export const crystal3225 = () => withBody('Crystal_SMD_3225-4Pin_3.2x2.5mm', [smdPad('1', -1.1, 0.85, 1.4, 1.15, 'rect'), smdPad('2', 1.1, 0.85, 1.4, 1.15, 'rect'), smdPad('3', 1.1, -0.85, 1.4, 1.15, 'rect'), smdPad('4', -1.1, -0.85, 1.4, 1.15, 'rect')], [3.2, 2.5]);
/** A 6 mm tactile switch: through-hole (legs 6.5 × 4.5 mm) or SMD. Pins 1 and 2 are each joined pairs. */
export const tactTht = () => withBody('SW_PUSH_6mm', [[-3.25, -2.25, '1'], [3.25, -2.25, '2'], [-3.25, 2.25, '1'], [3.25, 2.25, '2']].map(([x, y, n]) => thtPad(n, [x, y], 2.0, 1.1)), [6, 6]);
export const tactSmd = () => withBody('SW_Push_SMD_6x6mm', [[-4.0, -2.25, '1'], [4.0, -2.25, '2'], [-4.0, 2.25, '1'], [4.0, 2.25, '2']].map(([x, y, n]) => smdPad(n, x, y, 1.6, 1.4)), [6, 6]);

// ---------------------------------------------------------------- board-only parts (#74)

/** A round courtyard `extra` mm outside radius `rad` (nm). */
const roundYard = (rad, extra = 0.25) => ({ type: 'circle', layer: 'F.CrtYd', c: [0, 0], r: rad + r(extra) });

/**
 * A mounting hole for screw `m` (M2, M2.5, M3, M4), KiCad's names: plain (non-plated, no copper)
 * or `_Pad` (plated, with a copper ring for a ground connection), e.g. MountingHole_3.2mm_M3_Pad.
 */
export function mountingHole(m, plated = false) {
  const { d, ring } = { M2: { d: 2.2, ring: 4 }, 'M2.5': { d: 2.7, ring: 5 }, M3: { d: 3.2, ring: 6 }, M4: { d: 4.3, ring: 8 } }[m];
  const pad = plated
    ? { number: '1', at: [0, 0], shape: 'circle', size: [r(ring), r(ring)], drill: r(d), layers: THT }
    : { number: '', at: [0, 0], shape: 'circle', size: [r(d), r(d)], drill: r(d), layers: ['*.Mask'] };
  return { name: `MountingHole_${d}mm_${m}${plated ? '_Pad' : ''}`, pads: [pad], graphics: [roundYard(r(plated ? ring : d) / 2)] };
}

/** A fiducial: a round copper dot `dot` mm across, its mask opening grown by the board's mask margin. */
export function fiducial(dot = 1) {
  return { name: `Fiducial_${dot}mm`, pads: [{ number: '1', at: [0, 0], shape: 'circle', size: [r(dot), r(dot)], layers: ['F.Cu', 'F.Mask'] }], graphics: [roundYard(r(dot) / 2 + r(0.5))] };
}

/** The kind of package a Footprint is, from its name: the Built-in library's footprints are grouped by it. */
export const FOOTPRINT_GROUPS = [
  ['Chip resistors, capacitors, inductors', /^(R|C|L)_\d{4}_/],
  ['Tantalum and electrolytic', /^CP_(EIA|Elec)/],
  ['Diodes and LEDs (SMD)', /^(D|LED)_(\d{4}|SOD|SM[ABC]|MiniMELF|MELF)/],
  ['Transistors and regulators', /^(SOT|TO-252|TO-263)/],
  ['ICs (SMD)', /^(SOIC|MSOP|TSSOP|SSOP|QFN|DFN|TQFP|LQFP)/],
  ['ICs (through-hole)', /^S?DIP-/],
  ['Through-hole', /^(R_Axial|L_Axial|D_DO|C_Disc|CP_Radial|LED_D|TO-92|TO-220)/],
  ['Pin headers', /^PinHeader/],
  ['Connectors', /^(JST|TerminalBlock)/],
  ['Crystals and switches', /^(Crystal|SW_)/],
  ['Mounting holes and fiducials', /^(MountingHole|Fiducial)/],
];
export const footprintGroup = (name = '') => FOOTPRINT_GROUPS.find(([, re]) => re.test(name))?.[0] || 'Other';

/** Every generated Footprint, for "Other…" and the Built-in library (any Footprint, identity Pin map). */
export function allFootprints() {
  const out = [];
  for (const [p, sizes] of Object.entries(CHIP_KINDS)) for (const s of sizes) out.push(chip(p, s));
  out.push(...TANTALUM.map(tantalum), ...ELEC_SMD.map(elecSmd), ...SMD_DIODES.map(smdDiode));
  out.push(AXIAL_RESISTOR(), AXIAL_INDUCTOR(), AXIAL_DIODE(), DISC_CAPACITOR(), RADIAL_ELECTROLYTIC(), LED_5MM(), ...moreTwoPin());
  for (let n = 1; n <= 40; n++) out.push(pinHeader(1, n));
  for (let n = 2; n <= 40; n++) out.push(pinHeader(2, n));
  for (let n = 2; n <= 8; n++) out.push(jstPH(n), jstXH(n));
  for (let n = 2; n <= 4; n++) out.push(terminal508(n), terminal35(n));
  for (const n of [8, 14, 16]) out.push(soic(n));
  for (const n of [16, 20, 24, 28]) out.push(soicWide(n));
  out.push(msop(8), msop(10));
  for (const n of [8, 14, 16, 20, 24, 28]) out.push(tssop(n));
  out.push(ssop(20), ssop(28));
  for (const n of [4, 6, 8, 14, 16, 18, 20, 22, 24, 28]) out.push(dip(n));
  for (const n of [24, 28, 32, 40, 48]) out.push(dip(n, 15.24));
  out.push(dip(64, 22.86));
  for (const [n, w] of [[24, 7.62], [28, 10.16], [30, 10.16], [32, 10.16], [42, 15.24], [52, 15.24], [56, 15.24], [64, 19.05]]) out.push(sdip(n, w));
  out.push(sot23(), sot23_5(), sot23_6(), sc70(3), sc70(5), sc70(6), sot223(), sot89(), dpak(), d2pak());
  for (const [n, b, p] of [[16, 3, 0.5], [20, 4, 0.5], [24, 4, 0.5], [32, 5, 0.5], [48, 7, 0.5], [64, 9, 0.5]]) out.push(qfn(n, b, p));
  out.push(dfn8());
  out.push(qfp('TQFP', 32, 7, 0.8), qfp('TQFP', 44, 10, 0.8), qfp('LQFP', 48, 7, 0.5), qfp('LQFP', 64, 10, 0.5), qfp('LQFP', 100, 14, 0.5), qfp('LQFP', 144, 20, 0.5));
  out.push(to92(), to220(), hc49(), crystal3225(), tactTht(), tactSmd());
  for (const m of ['M2', 'M2.5', 'M3', 'M4']) out.push(mountingHole(m), mountingHole(m, true));
  out.push(fiducial(1), fiducial(1.5));
  return out.map(withModel);
}

/** The Footprint with its generated 3D model (ADR-0016), unless it is board-only (a hole, a fiducial) or has one. */
export function withModel(f) {
  if (f.model || /^(MountingHole|Fiducial)/.test(f.name) || !f.pads.some((p) => p.number)) return f;
  return { ...f, model: generatedModel(f) };
}
