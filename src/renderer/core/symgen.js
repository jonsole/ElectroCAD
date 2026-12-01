// Generated Symbols (#111 M4): the common drawings made from a few numbers, so a new Part rarely
// needs one drawn by hand. Pins land on the 50 mil grid and have names (unique in the Symbol, as
// Connect needs them). DOM-free.
import { SCH_GRID as G } from './units.js';

export const SYMBOL_KINDS = [
  ['box', 'Box with pins (an IC)'],
  ['resistor', 'Resistor (two pins)'],
  ['capacitor', 'Capacitor (two pins)'],
  ['inductor', 'Inductor (two pins)'],
  ['diode', 'Diode (A, K)'],
  ['led', 'LED (A, K)'],
  ['opamp', 'Op-amp (−, +, OUT)'],
  ['power', 'Power unit (V+, V−)'],
];

const POWER = /^(V(CC|DD|EE|SS|BAT|IN|\+|-)?\d*|GND\w*|AGND|DGND|PGND|VS[+-]?)$/i;
const OUTPUT = /^(OUT\w*|Q\d*|~?\{?Q\}?|DO|TX\w*|SDO|MISO)$/i;
/** A sensible electrical type from a pin name (power for VCC / GND…, output for OUT / Q…). */
export const typeFromName = (n) => (POWER.test(n) ? 'power_in' : OUTPUT.test(n) ? 'output' : 'passive');

/** Pin names from text: "1-8", "VCC, GND, A0-A3" or a count ("8": 1…8). Repeats get @2, @3…. */
export function pinNames(text) {
  const s = String(text || '').trim();
  if (/^\d+$/.test(s)) return Array.from({ length: Math.min(+s, 512) }, (_, i) => String(i + 1));
  const out = [];
  for (const part of s.split(/[,\s]+/).filter(Boolean)) {
    const m = /^(\D*?)(\d+)-\1?(\d+)$/.exec(part);
    if (m && Math.abs(+m[3] - +m[2]) < 512) { const a = +m[2], b = +m[3], d = a <= b ? 1 : -1; for (let i = a; i !== b + d; i += d) out.push(`${m[1]}${i}`); }
    else out.push(part);
  }
  const seen = new Map();
  return out.map((n) => { const k = (seen.get(n) || 0) + 1; seen.set(n, k); return k > 1 ? `${n}@${k}` : n; });
}

const pin = (name, at, dir, length = 2 * G, type = 'passive', extra = {}) => ({ name, at, dir, length, type, ...extra });
const r = (v) => Math.round(v / G) * G;

/**
 * A Symbol of `kind` (SYMBOL_KINDS). Options:
 *  name: the Symbol's name;
 *  box: pins (names text, or a count), left / right (how many on each side; the rest go right),
 *       showNumbers.
 */
export function generateSymbol(kind, opts = {}) {
  const name = opts.name || (SYMBOL_KINDS.find((k) => k[0] === kind)?.[1].replace(/ \(.*$/, '') ?? 'Symbol');
  if (kind === 'resistor') return { name, hidePinNames: true, hidePinNumbers: true, graphics: [{ type: 'rect', a: [-2 * G, -0.8 * G].map(Math.round), b: [2 * G, 0.8 * G].map(Math.round), fill: 'background' }], pins: [pin('1', [-4 * G, 0], 'R'), pin('2', [4 * G, 0], 'L')] };
  if (kind === 'capacitor') return { name, hidePinNames: true, hidePinNumbers: true, graphics: [{ type: 'line', pts: [[-0.4 * G, -1.6 * G], [-0.4 * G, 1.6 * G]].map((p) => p.map(Math.round)), width: 2 }, { type: 'line', pts: [[0.4 * G, -1.6 * G], [0.4 * G, 1.6 * G]].map((p) => p.map(Math.round)), width: 2 }], pins: [pin('1', [-2 * G, 0], 'R', Math.round(1.6 * G)), pin('2', [2 * G, 0], 'L', Math.round(1.6 * G))] };
  if (kind === 'inductor') {
    const arcs = [-1.5, -0.5, 0.5, 1.5].map((c) => ({ type: 'arc', start: [Math.round((c - 0.5) * G), 0], mid: [Math.round(c * G), Math.round(-0.5 * G)], end: [Math.round((c + 0.5) * G), 0] }));
    return { name, hidePinNames: true, hidePinNumbers: true, graphics: arcs, pins: [pin('1', [-4 * G, 0], 'R'), pin('2', [4 * G, 0], 'L')] };
  }
  if (kind === 'diode' || kind === 'led') {
    const g = [{ type: 'poly', pts: [[-G, -G], [G, 0], [-G, G], [-G, -G]], fill: 'background' }, { type: 'line', pts: [[G, -G], [G, G]], width: 1.5 }];
    if (kind === 'led') g.push({ type: 'line', pts: [[0, -1.4 * G], [0.8 * G, -2.2 * G]].map((p) => p.map(Math.round)) }, { type: 'line', pts: [[0.6 * G, -1.2 * G], [1.4 * G, -2 * G]].map((p) => p.map(Math.round)) });
    return { name, hidePinNames: true, hidePinNumbers: true, graphics: g, pins: [pin('A', [-3 * G, 0], 'R'), pin('K', [3 * G, 0], 'L')] };
  }
  if (kind === 'opamp') return { name, graphics: [{ type: 'poly', pts: [[-3 * G, -3 * G], [3 * G, 0], [-3 * G, 3 * G], [-3 * G, -3 * G]], fill: 'background' }], pins: [pin('-', [-5 * G, -G], 'R', 2 * G, 'input'), pin('+', [-5 * G, G], 'R', 2 * G, 'input'), pin('OUT', [5 * G, 0], 'L', 2 * G, 'output', { showName: false })] };
  if (kind === 'power') return { name, graphics: [{ type: 'rect', a: [Math.round(-1.5 * G), -2 * G], b: [Math.round(1.5 * G), 2 * G], fill: 'background' }], pins: [pin('V+', [0, -4 * G], 'D', 2 * G, 'power_in'), pin('V-', [0, 4 * G], 'U', 2 * G, 'power_in')] };
  // a box: pins down the left and right, 100 mil apart
  const names = pinNames(opts.pins ?? 8);
  const nl = Math.max(0, Math.min(names.length, opts.left ?? Math.ceil(names.length / 2)));
  const left = names.slice(0, nl), right = names.slice(nl);
  const rows = Math.max(left.length, right.length, 1);
  const longest = Math.max(1, ...names.map((n) => n.replace(/@\d+$/, '').length));
  const hw = r(Math.max(4 * G, (longest * 0.6 + 1.5) * G)); // room for the names from both sides
  const top = -(rows - 1) * G, hh = (rows - 1) * G + 2 * G;
  const pins = [
    ...left.map((n, i) => pin(n, [-hw - 3 * G, top + i * 2 * G], 'R', 3 * G, typeFromName(n))),
    // the right side reads bottom to top, as an IC's pins go round
    ...right.map((n, i) => pin(n, [hw + 3 * G, top + (right.length - 1 - i) * 2 * G], 'L', 3 * G, typeFromName(n))),
  ];
  return { name, ...(opts.showNumbers === false ? { hidePinNumbers: true } : {}), graphics: [{ type: 'rect', a: [-hw, -hh], b: [hw, hh], fill: 'background' }], pins };
}
