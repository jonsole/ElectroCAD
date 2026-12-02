// The built-in 74 Series Library: the common 74xx logic parts, generated like the starter Library
// (./starter.js) and read-only beside it. Every Part comes in an SMD package (SOIC, the default,
// and TSSOP) and through-hole (DIP). The pinouts are the industry-standard ones shared by the
// HC, HCT, AC, ACT, LS… families, so one Part serves them all: change its Value to the family used.
//
// Gates are drawn as gates (one Unit per gate, plus a power Unit, as KiCad's 74xx); everything
// else is a box with its inputs on the left, outputs on the right, VCC on top and GND underneath.
// Active-low pins carry an overbar (~{OE}); clock inputs the clock wedge.
//
// The single-gate parts (74LVC1G…, also made as AHC, AUC, HC…) only come as SMD: SOT-23 (the
// default) and SC-70, five or six pins.
import { mm } from '../core/units.js';
import { soic, soicWide, tssop, dip, sot23_5, sot23_6, sc70 } from './footprints.js';

const G = mm(1.27); // one schematic grid step (50 mil)
export const LOGIC74_ID = '74xx';
const origin = (partId) => ({ library: LOGIC74_ID, partId, version: 1 });
const rp = (p) => p.map((v) => Math.round(v));

// ---------------------------------------------------------------- packages

const PKG = {
  14: () => ({ SOIC14: soic(14), TSSOP14: tssop(14), DIP14: dip(14) }),
  16: () => ({ SOIC16: soic(16), TSSOP16: tssop(16), DIP16: dip(16) }),
  20: () => ({ SOIC20: soicWide(20), TSSOP20: tssop(20), DIP20: dip(20) }),
  24: () => ({ SOIC24: soicWide(24), TSSOP24: tssop(24), DIP24: dip(24, 15.24) }),
};
const PKG1G = {
  5: () => ({ SOT23_5: sot23_5(), SC70_5: sc70(5) }),
  6: () => ({ SOT23_6: sot23_6(), SC70_6: sc70(6) }),
};

// ---------------------------------------------------------------- gate drawings

const bez = (p0, p1, p2, steps = 10) => Array.from({ length: steps + 1 }, (_, i) => {
  const t = i / steps, u = 1 - t;
  return rp([u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]]);
});
const ellipse = (cx, rx, ry, from, to, steps = 14) => Array.from({ length: steps + 1 }, (_, i) => {
  const a = from + ((to - from) * i) / steps;
  return rp([cx + rx * Math.cos(a), ry * Math.sin(a)]);
});
const line = (pts, extra = {}) => ({ type: 'line', pts: pts.map(rp), ...extra });
/** The Schmitt-trigger mark (two overlapping steps), centred near (cx, 0). */
const schmittMark = (cx) => [
  line([[cx - 0.8 * G, 0.5 * G], [cx, 0.5 * G], [cx, -0.5 * G]]),
  line([[cx - 0.4 * G, 0.5 * G], [cx - 0.4 * G, -0.5 * G], [cx + 0.4 * G, -0.5 * G]]),
];

const INPUT_NAMES = 'ABCDEFGH';

/**
 * One gate. `kind`: and | or | xor | buf; `invert`: a bubble on the output; `inputs`: pad numbers
 * (top to bottom); `output`: its pad. Options: schmitt (the mark inside), outType (the output's
 * electrical type), enable: { number, low } (a tri-state enable pin from underneath).
 */
function gate(name, kind, invert, inputs, output, { schmitt = false, outType = 'output', enable = null } = {}) {
  const n = inputs.length;
  const hh = Math.max(2, n) * G; // half height
  const back = -2 * G;
  const g = [];
  let tip; // where the body ends on the right
  let backAt = () => back; // where an input lead meets the body
  if (kind === 'buf') {
    tip = 2 * G;
    g.push({ type: 'poly', pts: [[back, -2 * G], [tip, 0], [back, 2 * G], [back, -2 * G]], fill: 'background' });
  } else if (kind === 'and') {
    const rx = Math.min(hh, 3 * G);
    tip = rx;
    g.push({ type: 'poly', pts: [[0, hh], [back, hh], [back, -hh], [0, -hh], ...ellipse(0, rx, hh, -Math.PI / 2, Math.PI / 2).slice(1, -1), [0, hh]].map(rp), fill: 'background' });
  } else {
    tip = Math.min(hh, 3 * G) + G;
    const k = Math.round(hh * 0.5);
    const backCurve = bez([back, hh], [back + k, 0], [back, -hh]);
    const front = [...bez([back, -hh], [Math.round(tip * 0.35), -hh], [tip, 0]).slice(1), ...bez([tip, 0], [Math.round(tip * 0.35), hh], [back, hh]).slice(1)];
    g.push({ type: 'poly', pts: [...backCurve, ...front], fill: 'background' });
    backAt = (y) => { const t = (y + hh) / (2 * hh); return Math.round(back + 2 * t * (1 - t) * k); };
    if (kind === 'xor') g.push(line(bez([back - 0.6 * G, hh], [back - 0.6 * G + k, 0], [back - 0.6 * G, -hh])));
  }
  if (schmitt) g.push(...schmittMark(kind === 'buf' ? -0.6 * G : 0));
  let end = tip;
  if (invert) { g.push({ type: 'circle', c: [tip + Math.round(0.5 * G), 0], r: Math.round(0.5 * G), fill: 'none' }); end = tip + G; }
  const ys = inputs.map((_, i) => (2 * i - (n - 1)) * G);
  // inputs that land past the back of an OR body: a lead to it
  ys.forEach((y) => { const x = backAt(y); if (x - back > G / 10) g.push(line([[back, y], [x, y]])); });
  const pins = inputs.map((num, i) => ({ number: num, name: n === 1 ? 'A' : INPUT_NAMES[i], at: [-5 * G, ys[i]], dir: 'R', length: 3 * G, type: 'input' }));
  pins.push({ number: output, name: 'Y', at: [end + 2 * G, 0], dir: 'L', length: 2 * G, type: outType });
  if (enable) {
    // the triangle's lower edge is G below the axis at x = 0
    if (enable.low) g.push({ type: 'circle', c: [0, Math.round(1.5 * G)], r: Math.round(0.5 * G), fill: 'none' });
    pins.push({ number: enable.number, name: enable.low ? '~{OE}' : 'OE', at: [0, 4 * G], dir: 'U', length: enable.low ? 2 * G : 3 * G, type: 'input' });
  }
  return { name, hidePinNumbers: false, hidePinNames: true, graphics: g, pins };
}

/** The power Unit: VCC on top, GND underneath (and VEE beside it for the analogue switches). */
function powerUnit(name, vcc, gnd, vee = null) {
  const pins = [
    { number: vcc, name: 'VCC', at: [0, -4 * G], dir: 'D', length: 2 * G, type: 'power_in' },
    { number: gnd, name: 'GND', at: [0, 4 * G], dir: 'U', length: 2 * G, type: 'power_in' },
  ];
  const hw = vee ? 2.5 * G : 1.5 * G;
  if (vee) { pins[1].at = [-G, 4 * G]; pins.push({ number: vee, name: 'VEE', at: [G, 4 * G], dir: 'U', length: 2 * G, type: 'power_in' }); }
  return { name, hidePinNumbers: false, hidePinNames: false, graphics: [{ type: 'rect', a: rp([-hw, -2 * G]), b: rp([hw, 2 * G]), fill: 'background' }], pins };
}

// ---------------------------------------------------------------- boxes

/** A pin of a box: [pad, name, type?, shape?]. */
const pinSpec = ([number, name, type = 'input', shape]) => ({ number: String(number), name, type, ...(shape ? { shape } : {}) });
const shown = (s) => s.replace(/~\{([^}]*)\}/g, '$1').replace(/@\d+$/, '').length;

/**
 * A box Unit: `left` and `right` are lists of pins (null leaves a gap), top to bottom, 100 mil
 * apart; `top` and `bottom` go across the top and bottom edges (VCC, GND…).
 */
function box(name, { left = [], right = [], top = [], bottom = [] }) {
  const rows = Math.max(left.length, right.length, 1);
  const L = left.filter(Boolean).map(pinSpec), R = right.filter(Boolean).map(pinSpec);
  const longest = (list) => Math.max(0, ...list.map((p) => shown(p.name)));
  const across = Math.max(top.length, bottom.length);
  const need = (longest(L) + longest(R)) * 0.75 * G + 3 * G;
  const hw = Math.max(4 * G, Math.ceil(need / 2 / G) * G, across * G + G);
  const hh = Math.max(rows * G + G, top.length || bottom.length ? 4 * G : 0); // room for VCC and GND's names
  const y0 = -(rows - 1) * G;
  const pins = [];
  left.forEach((p, i) => { if (p) pins.push({ ...pinSpec(p), at: [-hw - 3 * G, y0 + 2 * i * G], dir: 'R', length: 3 * G }); });
  right.forEach((p, i) => { if (p) pins.push({ ...pinSpec(p), at: [hw + 3 * G, y0 + 2 * i * G], dir: 'L', length: 3 * G }); });
  const xs = (k) => Array.from({ length: k }, (_, i) => (2 * i - (k - 1)) * G);
  top.forEach((p, i) => pins.push({ ...pinSpec(p), at: [xs(top.length)[i], -hh - 3 * G], dir: 'D', length: 3 * G }));
  bottom.forEach((p, i) => pins.push({ ...pinSpec(p), at: [xs(bottom.length)[i], hh + 3 * G], dir: 'U', length: 3 * G }));
  return { name, hidePinNumbers: false, hidePinNames: false, graphics: [{ type: 'rect', a: [-hw, -hh], b: [hw, hh], fill: 'background' }], pins };
}
const VCC = (n) => [n, 'VCC', 'power_in'];
const GND = (n) => [n, 'GND', 'power_in'];

// ---------------------------------------------------------------- Parts

const FAMILIES = ['HC', 'HCT', 'LS', 'AC', 'ACT', 'LVC', 'AHC'];
/** A 74xx Part: `num` the type number ("00"), named and valued 74HC<num>. */
function part(num, what, keywords, units, pins) {
  const name = `74HC${num}`;
  const id = name.toLowerCase();
  return {
    id, name, prefix: 'U', defaultValue: name, category: 'Logic',
    keywords: `${FAMILIES.map((f) => `74${f.toLowerCase()}${num}`).join(' ')} 74${num} 74xx${num} ${what} ${keywords} logic`.toLowerCase(),
    description: what,
    origin: origin(id),
    units,
    footprints: PKG[pins](),
    pinMap: {},
  };
}
const unitNames = 'ABCDEFGH';

const FAMILIES_1G = ['LVC', 'AHC', 'AHCT', 'AUC', 'HC', 'HCT', 'AUP'];
/** A single-gate Part: `num` the type number ("00"), named and valued 74LVC1G<num>; 5 or 6 pins. */
function part1g(num, what, keywords, units, pins = 5) {
  const name = `74LVC1G${num}`;
  const id = name.toLowerCase();
  return {
    id, name, prefix: 'U', defaultValue: name, category: 'Logic',
    keywords: `${FAMILIES_1G.map((f) => `74${f.toLowerCase()}1g${num}`).join(' ')} 1g${num} single gate little logic ${what} ${keywords} logic`.toLowerCase(),
    description: what,
    origin: origin(id),
    units,
    footprints: PKG1G[pins](),
    pinMap: {},
  };
}
/** A single 2-input gate: A 1, B 2, GND 3, Y 4, VCC 5. */
const single2 = (num, what, kind, invert, keywords = '') => part1g(num, what, keywords, [gate('A', kind, invert, ['1', '2'], '4'), powerUnit('B', '5', '3')]);
/** A single 3-input gate (6 pins): A 1, GND 2, B 3, Y 4, VCC 5, C 6. */
const single3 = (num, what, kind, invert, keywords = '') => part1g(num, what, keywords, [gate('A', kind, invert, ['1', '3', '6'], '4'), powerUnit('B', '5', '2')], 6);
/** A single buffer or inverter: NC 1, A 2, GND 3, Y 4, VCC 5. */
const single1 = (num, what, invert, extra = {}, keywords = '') => part1g(num, what, keywords, [gate('A', 'buf', invert, ['2'], '4', extra), powerUnit('B', '5', '3')]);

/** Quad 2-input gates in the common layout (gates on 1-2/3, 4-5/6, 9-10/8, 12-13/11). */
const quad2 = (num, what, kind, invert, extra = {}, keywords = '') => part(num, what, keywords, [
  gate('A', kind, invert, ['1', '2'], '3', extra), gate('B', kind, invert, ['4', '5'], '6', extra),
  gate('C', kind, invert, ['9', '10'], '8', extra), gate('D', kind, invert, ['12', '13'], '11', extra),
  powerUnit('E', '14', '7')], 14);

/** Hex single-input gates (1/2, 3/4, 5/6, 9/8, 11/10, 13/12). */
const hex1 = (num, what, invert, extra = {}, keywords = '') => part(num, what, keywords, [
  ...[['1', '2'], ['3', '4'], ['5', '6'], ['9', '8'], ['11', '10'], ['13', '12']].map(([a, y], i) => gate(unitNames[i], 'buf', invert, [a], y, extra)),
  powerUnit('G', '14', '7')], 14);

/** Triple 3-input gates (1-2-13/12, 3-4-5/6, 9-10-11/8). */
const triple3 = (num, what, kind, invert) => part(num, what, 'triple 3-input', [
  gate('A', kind, invert, ['1', '2', '13'], '12'), gate('B', kind, invert, ['3', '4', '5'], '6'), gate('C', kind, invert, ['9', '10', '11'], '8'),
  powerUnit('D', '14', '7')], 14);

/** Dual 4-input gates (1-2-4-5/6, 9-10-12-13/8). */
const dual4 = (num, what, kind, invert) => part(num, what, 'dual 4-input', [
  gate('A', kind, invert, ['1', '2', '4', '5'], '6'), gate('B', kind, invert, ['9', '10', '12', '13'], '8'),
  powerUnit('C', '14', '7')], 14);

/** Dual D flip-flop with set and reset (74): one Unit each. */
const dff = (u, rd, d, cp, sd, q, qn) => box(u, {
  left: [[d, 'D'], [cp, 'CP', 'input', 'clock']], right: [[q, 'Q', 'output'], [qn, '~{Q}', 'output']],
  top: [[sd, '~{SD}']], bottom: [[rd, '~{RD}']],
});
const jkff = (u, j, cp, k, sd, rd, q, qn) => box(u, {
  left: [[j, 'J'], [cp, '~{CP}', 'input', 'inverted-clock'], [k, 'K']], right: [[q, 'Q', 'output'], null, [qn, '~{Q}', 'output']],
  top: [[sd, '~{SD}']], bottom: [[rd, '~{RD}']],
});
const mono = (u, a, b, rd, q, qn, cext, rcext) => box(u, {
  left: [[a, '~{A}'], [b, 'B'], [rd, '~{RD}']], right: [[q, 'Q', 'output'], [qn, '~{Q}', 'output'], null],
  top: [[cext, 'CEXT', 'passive'], [rcext, 'REXT/CEXT', 'passive']],
});
const range = (prefix, from, to) => Array.from({ length: to - from + 1 }, (_, i) => `${prefix}${from + i}`);
const out = (list, type = 'output') => list.map((p) => p && [p[0], p[1], type]);

export const LOGIC74_PARTS = [
  // ------------------------------------------------ gates
  quad2('00', 'Quad 2-input NAND gate', 'and', true, {}, 'nand'),
  quad2('03', 'Quad 2-input NAND gate, open drain', 'and', true, { outType: 'open_collector' }, 'nand open-drain open-collector'),
  part('02', 'Quad 2-input NOR gate', 'nor', [
    gate('A', 'or', true, ['2', '3'], '1'), gate('B', 'or', true, ['5', '6'], '4'),
    gate('C', 'or', true, ['8', '9'], '10'), gate('D', 'or', true, ['11', '12'], '13'),
    powerUnit('E', '14', '7')], 14),
  quad2('08', 'Quad 2-input AND gate', 'and', false, {}, 'and'),
  quad2('32', 'Quad 2-input OR gate', 'or', false, {}, 'or'),
  quad2('86', 'Quad 2-input XOR gate', 'xor', false, {}, 'xor exclusive-or'),
  quad2('7266', 'Quad 2-input XNOR gate', 'xor', true, {}, 'xnor exclusive-nor'),
  quad2('132', 'Quad 2-input NAND gate, Schmitt trigger', 'and', true, { schmitt: true }, 'nand schmitt trigger'),
  hex1('04', 'Hex inverter', true, {}, 'inverter not'),
  hex1('05', 'Hex inverter, open drain', true, { outType: 'open_collector' }, 'inverter not open-drain open-collector'),
  hex1('14', 'Hex inverter, Schmitt trigger', true, { schmitt: true }, 'inverter not schmitt trigger'),
  hex1('34', 'Hex buffer', false, {}, 'buffer non-inverting'),
  hex1('07', 'Hex buffer, open drain', false, { outType: 'open_collector' }, 'buffer open-drain open-collector'),
  triple3('10', 'Triple 3-input NAND gate', 'and', true),
  triple3('11', 'Triple 3-input AND gate', 'and', false),
  triple3('27', 'Triple 3-input NOR gate', 'or', true),
  dual4('20', 'Dual 4-input NAND gate', 'and', true),
  dual4('21', 'Dual 4-input AND gate', 'and', false),
  part('4002', 'Dual 4-input NOR gate', 'dual 4-input nor', [
    gate('A', 'or', true, ['2', '3', '4', '5'], '1'), gate('B', 'or', true, ['9', '10', '11', '12'], '13'),
    powerUnit('C', '14', '7')], 14),
  part('30', '8-input NAND gate', 'nand 8-input', [
    gate('A', 'and', true, ['1', '2', '3', '4', '5', '6', '11', '12'], '8'), powerUnit('B', '14', '7')], 14),
  part('125', 'Quad buffer, 3-state, active-low enable', 'buffer tri-state', [
    ...[['2', '3', '1'], ['5', '6', '4'], ['9', '8', '10'], ['12', '11', '13']].map(([a, y, oe], i) => gate(unitNames[i], 'buf', false, [a], y, { outType: 'tri_state', enable: { number: oe, low: true } })),
    powerUnit('E', '14', '7')], 14),
  part('126', 'Quad buffer, 3-state, active-high enable', 'buffer tri-state', [
    ...[['2', '3', '1'], ['5', '6', '4'], ['9', '8', '10'], ['12', '11', '13']].map(([a, y, oe], i) => gate(unitNames[i], 'buf', false, [a], y, { outType: 'tri_state', enable: { number: oe, low: false } })),
    powerUnit('E', '14', '7')], 14),

  // ------------------------------------------------ flip-flops and monostables
  part('74', 'Dual D flip-flop with set and reset', 'd-type flip-flop latch', [
    dff('A', '1', '2', '3', '4', '5', '6'), dff('B', '13', '12', '11', '10', '9', '8'), powerUnit('C', '14', '7')], 14),
  part('112', 'Dual JK flip-flop with set and reset', 'jk flip-flop', [
    jkff('A', '3', '1', '2', '4', '15', '5', '6'), jkff('B', '11', '13', '12', '10', '14', '9', '7'), powerUnit('C', '16', '8')], 16),
  part('175', 'Quad D flip-flop with reset', 'd-type flip-flop register', [box('A', {
    left: [['4', 'D0'], ['5', 'D1'], ['12', 'D2'], ['13', 'D3'], null, ['9', 'CP', 'input', 'clock'], ['1', '~{MR}']],
    right: out([['2', 'Q0'], ['3', '~{Q0}'], ['7', 'Q1'], ['6', '~{Q1}'], ['10', 'Q2'], ['11', '~{Q2}'], ['15', 'Q3'], ['14', '~{Q3}']]),
    top: [VCC('16')], bottom: [GND('8')] })], 16),
  part('273', 'Octal D flip-flop with reset', 'd-type flip-flop register', [box('A', {
    left: [['3', 'D0'], ['4', 'D1'], ['7', 'D2'], ['8', 'D3'], ['13', 'D4'], ['14', 'D5'], ['17', 'D6'], ['18', 'D7'], null, ['11', 'CP', 'input', 'clock'], ['1', '~{MR}']],
    right: out([['2', 'Q0'], ['5', 'Q1'], ['6', 'Q2'], ['9', 'Q3'], ['12', 'Q4'], ['15', 'Q5'], ['16', 'Q6'], ['19', 'Q7']]),
    top: [VCC('20')], bottom: [GND('10')] })], 20),
  part('123', 'Dual retriggerable monostable multivibrator', 'monostable one-shot multivibrator timer', [
    mono('A', '1', '2', '3', '13', '4', '14', '15'), mono('B', '9', '10', '11', '5', '12', '6', '7'), powerUnit('C', '16', '8')], 16),

  // ------------------------------------------------ latches, registers, buffers (octal)
  ...[['373', 'Octal D latch, 3-state', 'transparent latch', ['11', 'LE']], ['374', 'Octal D flip-flop, 3-state', 'register flip-flop', ['11', 'CP', 'input', 'clock']]].map(([num, what, kw, ctl]) => part(num, what, `${kw} octal tri-state`, [box('A', {
    left: [['3', 'D0'], ['4', 'D1'], ['7', 'D2'], ['8', 'D3'], ['13', 'D4'], ['14', 'D5'], ['17', 'D6'], ['18', 'D7'], null, ctl, ['1', '~{OE}']],
    right: out([['2', 'Q0'], ['5', 'Q1'], ['6', 'Q2'], ['9', 'Q3'], ['12', 'Q4'], ['15', 'Q5'], ['16', 'Q6'], ['19', 'Q7']], 'tri_state'),
    top: [VCC('20')], bottom: [GND('10')] })], 20)),
  ...[['573', 'Octal D latch, 3-state', 'transparent latch', ['11', 'LE']], ['574', 'Octal D flip-flop, 3-state', 'register flip-flop', ['11', 'CP', 'input', 'clock']]].map(([num, what, kw, ctl]) => part(num, what, `${kw} octal tri-state`, [box('A', {
    left: [...range('D', 0, 7).map((n, i) => [String(2 + i), n]), null, ctl, ['1', '~{OE}']],
    right: range('Q', 0, 7).map((n, i) => [String(19 - i), n, 'tri_state']),
    top: [VCC('20')], bottom: [GND('10')] })], 20)),
  ...[['244', 'Octal buffer, 3-state', false], ['240', 'Octal inverting buffer, 3-state', true]].map(([num, what, inv]) => {
    const y = (n) => (inv ? `~{${n}}` : n);
    return part(num, what, 'octal buffer line driver tri-state', [box('A', {
      left: [['2', '1A0'], ['4', '1A1'], ['6', '1A2'], ['8', '1A3'], ['1', '~{1OE}'], null, ['17', '2A0'], ['15', '2A1'], ['13', '2A2'], ['11', '2A3'], ['19', '~{2OE}']],
      right: [['18', y('1Y0')], ['16', y('1Y1')], ['14', y('1Y2')], ['12', y('1Y3')], null, null, ['3', y('2Y0')], ['5', y('2Y1')], ['7', y('2Y2')], ['9', y('2Y3')]].map((p) => p && [...p, 'tri_state']),
      top: [VCC('20')], bottom: [GND('10')] })], 20);
  }),
  ...[['541', 'Octal buffer, 3-state', false], ['540', 'Octal inverting buffer, 3-state', true]].map(([num, what, inv]) => part(num, what, 'octal buffer line driver tri-state', [box('A', {
    left: [...range('A', 0, 7).map((n, i) => [String(2 + i), n]), null, ['1', '~{OE1}'], ['19', '~{OE2}']],
    right: range('Y', 0, 7).map((n, i) => [String(18 - i), inv ? `~{${n}}` : n, 'tri_state']),
    top: [VCC('20')], bottom: [GND('10')] })], 20)),
  part('245', 'Octal bus transceiver, 3-state', 'transceiver bidirectional bus octal tri-state', [box('A', {
    left: [...range('A', 0, 7).map((n, i) => [String(2 + i), n, 'tri_state']), null, ['1', 'DIR'], ['19', '~{OE}']],
    right: range('B', 0, 7).map((n, i) => [String(18 - i), n, 'tri_state']),
    top: [VCC('20')], bottom: [GND('10')] })], 20),

  // ------------------------------------------------ shift registers
  part('595', '8-bit shift register with output latches, 3-state', 'shift register serial parallel sipo latch spi', [box('A', {
    left: [['14', 'DS'], null, ['11', 'SHCP', 'input', 'clock'], ['12', 'STCP', 'input', 'clock'], null, ['10', '~{MR}'], ['13', '~{OE}']],
    right: [...range('Q', 0, 7).map((n, i) => [i ? String(i) : '15', n, 'tri_state']), null, ['9', 'Q7S', 'output']],
    top: [VCC('16')], bottom: [GND('8')] })], 16),
  part('164', '8-bit serial-in, parallel-out shift register', 'shift register serial parallel sipo', [box('A', {
    left: [['1', 'DSA'], ['2', 'DSB'], null, ['8', 'CP', 'input', 'clock'], ['9', '~{MR}']],
    right: out([['3', 'Q0'], ['4', 'Q1'], ['5', 'Q2'], ['6', 'Q3'], ['10', 'Q4'], ['11', 'Q5'], ['12', 'Q6'], ['13', 'Q7']]),
    top: [VCC('14')], bottom: [GND('7')] })], 14),
  part('165', '8-bit parallel-in, serial-out shift register', 'shift register parallel serial piso', [box('A', {
    left: [['11', 'D0'], ['12', 'D1'], ['13', 'D2'], ['14', 'D3'], ['3', 'D4'], ['4', 'D5'], ['5', 'D6'], ['6', 'D7'], null, ['10', 'DS'], ['2', 'CP', 'input', 'clock'], ['15', '~{CE}'], ['1', '~{PL}']],
    right: out([['9', 'Q7'], ['7', '~{Q7}']]),
    top: [VCC('16')], bottom: [GND('8')] })], 16),
  part('4094', '8-bit shift and store register, 3-state', 'shift register serial parallel sipo latch strobe', [box('A', {
    left: [['2', 'D'], null, ['3', 'CP', 'input', 'clock'], ['1', 'STR'], ['15', 'OE']],
    right: [...[['4', 'QP0'], ['5', 'QP1'], ['6', 'QP2'], ['7', 'QP3'], ['14', 'QP4'], ['13', 'QP5'], ['12', 'QP6'], ['11', 'QP7']].map((p) => [...p, 'tri_state']), null, ['9', 'QS1', 'output'], ['10', 'QS2', 'output']],
    top: [VCC('16')], bottom: [GND('8')] })], 16),

  // ------------------------------------------------ counters
  ...[['161', 'asynchronous reset'], ['163', 'synchronous reset']].map(([num, rst]) => part(num, `Presettable synchronous 4-bit binary counter, ${rst}`, 'counter binary synchronous presettable', [box('A', {
    left: [['3', 'D0'], ['4', 'D1'], ['5', 'D2'], ['6', 'D3'], null, ['7', 'CEP'], ['10', 'CET'], ['2', 'CP', 'input', 'clock'], ['9', '~{PE}'], ['1', '~{MR}']],
    right: out([['14', 'Q0'], ['13', 'Q1'], ['12', 'Q2'], ['11', 'Q3'], null, ['15', 'TC']]),
    top: [VCC('16')], bottom: [GND('8')] })], 16)),
  part('193', 'Presettable synchronous 4-bit binary up/down counter', 'counter binary up down presettable', [box('A', {
    left: [['15', 'D0'], ['1', 'D1'], ['10', 'D2'], ['9', 'D3'], null, ['5', 'CPU', 'input', 'clock'], ['4', 'CPD', 'input', 'clock'], ['11', '~{PL}'], ['14', 'MR']],
    right: out([['3', 'Q0'], ['2', 'Q1'], ['6', 'Q2'], ['7', 'Q3'], null, ['12', '~{TCU}'], ['13', '~{TCD}']]),
    top: [VCC('16')], bottom: [GND('8')] })], 16),
  part('393', 'Dual 4-bit binary ripple counter', 'counter binary ripple dual', [
    ...[['1', '2', ['3', '4', '5', '6']], ['13', '12', ['11', '10', '9', '8']]].map(([cp, mr, qs], i) => box(unitNames[i], {
      left: [['' + cp, '~{CP}', 'input', 'inverted-clock'], ['' + mr, 'MR']], right: qs.map((n, j) => [n, `Q${j}`, 'output']) })),
    powerUnit('C', '14', '7')], 14),
  part('4017', 'Johnson decade counter with 10 decoded outputs', 'counter decade johnson divider 4017', [box('A', {
    left: [['14', 'CP0', 'input', 'clock'], ['13', '~{CP1}'], ['15', 'MR']],
    right: [...[['3', 'Q0'], ['2', 'Q1'], ['4', 'Q2'], ['7', 'Q3'], ['10', 'Q4'], ['1', 'Q5'], ['5', 'Q6'], ['6', 'Q7'], ['9', 'Q8'], ['11', 'Q9']], null, ['12', '~{Q5-9}']].map((p) => p && [...p, 'output']),
    top: [VCC('16')], bottom: [GND('8')] })], 16),
  part('4020', '14-stage binary ripple counter', 'counter binary ripple divider', [box('A', {
    left: [['10', '~{CP}', 'input', 'inverted-clock'], ['11', 'MR']],
    right: out([['9', 'Q0'], ['7', 'Q3'], ['5', 'Q4'], ['4', 'Q5'], ['6', 'Q6'], ['13', 'Q7'], ['12', 'Q8'], ['14', 'Q9'], ['15', 'Q10'], ['1', 'Q11'], ['2', 'Q12'], ['3', 'Q13']]),
    top: [VCC('16')], bottom: [GND('8')] })], 16),
  part('4040', '12-stage binary ripple counter', 'counter binary ripple divider', [box('A', {
    left: [['10', '~{CP}', 'input', 'inverted-clock'], ['11', 'MR']],
    right: out([['9', 'Q0'], ['7', 'Q1'], ['6', 'Q2'], ['5', 'Q3'], ['3', 'Q4'], ['2', 'Q5'], ['4', 'Q6'], ['13', 'Q7'], ['12', 'Q8'], ['14', 'Q9'], ['15', 'Q10'], ['1', 'Q11']]),
    top: [VCC('16')], bottom: [GND('8')] })], 16),
  part('4060', '14-stage binary ripple counter with oscillator', 'counter binary ripple divider oscillator crystal', [box('A', {
    left: [['11', 'RS'], ['10', 'RTC', 'output'], ['9', 'CTC', 'output'], null, ['12', 'MR']],
    right: out([['7', 'Q3'], ['5', 'Q4'], ['4', 'Q5'], ['6', 'Q6'], ['14', 'Q7'], ['13', 'Q8'], ['15', 'Q9'], ['1', 'Q11'], ['2', 'Q12'], ['3', 'Q13']]),
    top: [VCC('16')], bottom: [GND('8')] })], 16),

  // ------------------------------------------------ decoders, encoders, multiplexers
  part('138', '3-to-8 line decoder/demultiplexer, inverting', 'decoder demultiplexer demux 3-to-8', [box('A', {
    left: [['1', 'A0'], ['2', 'A1'], ['3', 'A2'], null, ['4', '~{E1}'], ['5', '~{E2}'], ['6', 'E3']],
    right: out([['15', '~{Y0}'], ['14', '~{Y1}'], ['13', '~{Y2}'], ['12', '~{Y3}'], ['11', '~{Y4}'], ['10', '~{Y5}'], ['9', '~{Y6}'], ['7', '~{Y7}']]),
    top: [VCC('16')], bottom: [GND('8')] })], 16),
  part('139', 'Dual 2-to-4 line decoder/demultiplexer, inverting', 'decoder demultiplexer demux 2-to-4 dual', [
    ...[['2', '3', '1', ['4', '5', '6', '7']], ['14', '13', '15', ['12', '11', '10', '9']]].map(([a0, a1, e, ys], i) => box(unitNames[i], {
      left: [[a0, 'A0'], [a1, 'A1'], null, [e, '~{E}']], right: ys.map((n, j) => [n, `~{Y${j}}`, 'output']) })),
    powerUnit('C', '16', '8')], 16),
  part('154', '4-to-16 line decoder/demultiplexer, inverting', 'decoder demultiplexer demux 4-to-16', [box('A', {
    left: [['23', 'A0'], ['22', 'A1'], ['21', 'A2'], ['20', 'A3'], null, ['18', '~{E0}'], ['19', '~{E1}']],
    right: range('Y', 0, 15).map((n, i) => [String(i < 11 ? i + 1 : i + 2), `~{${n}}`, 'output']),
    top: [VCC('24')], bottom: [GND('12')] })], 24),
  part('148', '8-to-3 line priority encoder', 'encoder priority 8-to-3', [box('A', {
    left: [...[['10', 'I0'], ['11', 'I1'], ['12', 'I2'], ['13', 'I3'], ['1', 'I4'], ['2', 'I5'], ['3', 'I6'], ['4', 'I7']].map(([n, s]) => [n, `~{${s}}`]), null, ['5', '~{EI}']],
    right: out([['9', '~{A0}'], ['7', '~{A1}'], ['6', '~{A2}'], null, ['14', '~{GS}'], ['15', '~{EO}']]),
    top: [VCC('16')], bottom: [GND('8')] })], 16),
  part('4511', 'BCD to 7-segment latch/decoder/driver', 'bcd 7-segment seven segment decoder display driver', [box('A', {
    left: [['7', 'A'], ['1', 'B'], ['2', 'C'], ['6', 'D'], null, ['5', 'LE'], ['4', '~{BL}'], ['3', '~{LT}']],
    right: out([['13', 'Qa'], ['12', 'Qb'], ['11', 'Qc'], ['10', 'Qd'], ['9', 'Qe'], ['15', 'Qf'], ['14', 'Qg']]),
    top: [VCC('16')], bottom: [GND('8')] })], 16),
  part('151', '8-input multiplexer', 'multiplexer mux selector 8-to-1', [box('A', {
    left: [...[['4', 'I0'], ['3', 'I1'], ['2', 'I2'], ['1', 'I3'], ['15', 'I4'], ['14', 'I5'], ['13', 'I6'], ['12', 'I7']], null, ['11', 'S0'], ['10', 'S1'], ['9', 'S2'], ['7', '~{E}']],
    right: out([['5', 'Y'], ['6', '~{Y}']]),
    top: [VCC('16')], bottom: [GND('8')] })], 16),
  part('153', 'Dual 4-input multiplexer', 'multiplexer mux selector 4-to-1 dual', [box('A', {
    left: [['6', '1I0'], ['5', '1I1'], ['4', '1I2'], ['3', '1I3'], ['1', '~{1E}'], null, ['10', '2I0'], ['11', '2I1'], ['12', '2I2'], ['13', '2I3'], ['15', '~{2E}'], null, ['14', 'S0'], ['2', 'S1']],
    right: out([['7', '1Y'], null, null, null, null, null, ['9', '2Y']]),
    top: [VCC('16')], bottom: [GND('8')] })], 16),
  part('157', 'Quad 2-input multiplexer', 'multiplexer mux selector 2-to-1 quad', [box('A', {
    left: [['2', '1I0'], ['3', '1I1'], ['5', '2I0'], ['6', '2I1'], ['11', '3I0'], ['10', '3I1'], ['14', '4I0'], ['13', '4I1'], null, ['1', 'S'], ['15', '~{E}']],
    right: out([['4', '1Y'], null, ['7', '2Y'], null, ['9', '3Y'], null, ['12', '4Y']]),
    top: [VCC('16')], bottom: [GND('8')] })], 16),
  part('4051', '8-channel analog multiplexer/demultiplexer', 'analog analogue multiplexer mux switch 8-channel', [box('A', {
    left: [...[['13', 'Y0'], ['14', 'Y1'], ['15', 'Y2'], ['12', 'Y3'], ['1', 'Y4'], ['5', 'Y5'], ['2', 'Y6'], ['4', 'Y7']].map((p) => [...p, 'passive']), null, ['11', 'S0'], ['10', 'S1'], ['9', 'S2'], ['6', '~{E}']],
    right: [['3', 'Z', 'passive']],
    top: [VCC('16')], bottom: [GND('8'), ['7', 'VEE', 'power_in']] })], 16),
  part('4052', 'Dual 4-channel analog multiplexer/demultiplexer', 'analog analogue multiplexer mux switch 4-channel dual', [box('A', {
    left: [...[['12', '1Y0'], ['14', '1Y1'], ['15', '1Y2'], ['11', '1Y3'], null, ['1', '2Y0'], ['5', '2Y1'], ['2', '2Y2'], ['4', '2Y3']].map((p) => p && [...p, 'passive']), null, ['10', 'S0'], ['9', 'S1'], ['6', '~{E}']],
    right: [['13', '1Z', 'passive'], null, null, null, null, ['3', '2Z', 'passive']],
    top: [VCC('16')], bottom: [GND('8'), ['7', 'VEE', 'power_in']] })], 16),
  part('4053', 'Triple 2-channel analog multiplexer/demultiplexer', 'analog analogue multiplexer mux switch 2-channel triple spdt', [box('A', {
    left: [...[['12', '1Y0'], ['13', '1Y1'], null, ['2', '2Y0'], ['1', '2Y1'], null, ['5', '3Y0'], ['3', '3Y1']].map((p) => p && [...p, 'passive']), null, ['11', 'S1'], ['10', 'S2'], ['9', 'S3'], ['6', '~{E}']],
    right: [['14', '1Z', 'passive'], null, null, ['15', '2Z', 'passive'], null, null, ['4', '3Z', 'passive']],
    top: [VCC('16')], bottom: [GND('8'), ['7', 'VEE', 'power_in']] })], 16),
  part('4066', 'Quad bilateral analog switch', 'analog analogue switch bilateral spst quad', [
    ...[['1', '2', '13'], ['4', '3', '5'], ['8', '9', '6'], ['11', '10', '12']].map(([y, z, e], i) => box(unitNames[i], { left: [[y, 'Y', 'passive']], right: [[z, 'Z', 'passive']], top: [[e, 'E']] })),
    powerUnit('E', '14', '7')], 14),

  // ------------------------------------------------ arithmetic
  part('85', '4-bit magnitude comparator', 'comparator magnitude 4-bit', [box('A', {
    left: [['10', 'A0'], ['12', 'A1'], ['13', 'A2'], ['15', 'A3'], ['9', 'B0'], ['11', 'B1'], ['14', 'B2'], ['1', 'B3'], null, ['4', 'I(A>B)'], ['3', 'I(A=B)'], ['2', 'I(A<B)']],
    right: out([['5', 'Q(A>B)'], ['6', 'Q(A=B)'], ['7', 'Q(A<B)']]),
    top: [VCC('16')], bottom: [GND('8')] })], 16),
  part('283', '4-bit binary full adder with fast carry', 'adder full binary 4-bit arithmetic', [box('A', {
    left: [['5', 'A0'], ['3', 'A1'], ['14', 'A2'], ['12', 'A3'], ['6', 'B0'], ['2', 'B1'], ['15', 'B2'], ['11', 'B3'], null, ['7', 'CIN']],
    right: out([['4', 'S0'], ['1', 'S1'], ['13', 'S2'], ['10', 'S3'], null, null, null, null, null, ['9', 'COUT']]),
    top: [VCC('16')], bottom: [GND('8')] })], 16),

  // ------------------------------------------------ single gates (74LVC1G…)
  single2('00', 'Single 2-input NAND gate', 'and', true, 'nand'),
  single2('02', 'Single 2-input NOR gate', 'or', true, 'nor'),
  single2('08', 'Single 2-input AND gate', 'and', false, 'and'),
  single2('32', 'Single 2-input OR gate', 'or', false, 'or'),
  single2('86', 'Single 2-input XOR gate', 'xor', false, 'xor exclusive-or'),
  single3('10', 'Single 3-input NAND gate', 'and', true, 'nand 3-input'),
  single3('11', 'Single 3-input AND gate', 'and', false, 'and 3-input'),
  single3('27', 'Single 3-input NOR gate', 'or', true, 'nor 3-input'),
  single1('04', 'Single inverter', true, {}, 'inverter not'),
  single1('14', 'Single inverter, Schmitt trigger', true, { schmitt: true }, 'inverter not schmitt trigger'),
  single1('06', 'Single inverter, open drain', true, { outType: 'open_collector' }, 'inverter not open-drain open-collector'),
  single1('34', 'Single buffer', false, {}, 'buffer non-inverting'),
  single1('17', 'Single buffer, Schmitt trigger', false, { schmitt: true }, 'buffer schmitt trigger'),
  single1('07', 'Single buffer, open drain', false, { outType: 'open_collector' }, 'buffer open-drain open-collector'),
  part1g('125', 'Single buffer, 3-state, active-low enable', 'buffer tri-state', [gate('A', 'buf', false, ['2'], '4', { outType: 'tri_state', enable: { number: '1', low: true } }), powerUnit('B', '5', '3')]),
  part1g('126', 'Single buffer, 3-state, active-high enable', 'buffer tri-state', [gate('A', 'buf', false, ['2'], '4', { outType: 'tri_state', enable: { number: '1', low: false } }), powerUnit('B', '5', '3')]),
  ...[['79', 'Q', 'Single D flip-flop'], ['80', '~{Q}', 'Single D flip-flop, inverted output']].map(([num, q, what]) => part1g(num, what, 'd-type flip-flop', [box('A', {
    left: [['1', 'D'], ['2', 'CP', 'input', 'clock']], right: [[ '4', q, 'output']], top: [VCC('5')], bottom: [GND('3')] })])),
  part1g('175', 'Single D flip-flop with reset', 'd-type flip-flop clear', [box('A', {
    left: [['3', 'D'], ['1', 'CP', 'input', 'clock'], ['6', '~{CLR}']], right: [['4', 'Q', 'output']], top: [VCC('5')], bottom: [GND('2')] })], 6),
  part1g('66', 'Single bilateral analog switch', 'analog analogue switch bilateral spst', [box('A', {
    left: [['1', 'Y', 'passive']], right: [['2', 'Z', 'passive']], top: [VCC('5')], bottom: [['4', 'E'], GND('3')] })]),
  part1g('3157', 'Single SPDT analog switch (2:1 multiplexer)', 'analog analogue switch spdt multiplexer mux', [box('A', {
    left: [['4', 'A', 'passive'], null, ['6', 'S']], right: [['3', 'B1', 'passive'], ['1', 'B2', 'passive']], top: [VCC('5')], bottom: [GND('2')] })], 6),
].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
