// The Agent's schematic tools (#129 M4): place Components in free space (every Unit), connect pins
// by Net name with stubs and labels (power and ground symbols for rails), and set values,
// footprints and fields, move, delete and mark no-connects; one undo step each.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newProject } from '../src/renderer/core/project.js';
import { History } from '../src/renderer/core/history.js';
import { BUILTIN_LIBRARIES } from '../src/renderer/library/starter.js';
import { buildNetlist } from '../src/renderer/core/netlist.js';
import { symbolBounds } from '../src/renderer/core/schematic.js';
import { runTool } from '../src/renderer/agent/core.js';
import { AGENT_TOOLS } from '../src/renderer/agent/index.js';
import { labelKindFor } from '../src/renderer/agent/schematic.js';

function setup() {
  let project = newProject('AI schematic');
  const history = new History(() => project, (p) => { project = p; });
  const ctx = { project: () => project, edit: (l, fn) => history.transact(l, fn), libraries: () => BUILTIN_LIBRARIES };
  const run = async (name, input) => { const r = await runTool(ctx, name, input, AGENT_TOOLS); if (!r.ok) throw new Error(r.error); return r.result; };
  const tryRun = (name, input) => runTool(ctx, name, input, AGENT_TOOLS);
  return { ctx, history, run, tryRun, get project() { return project; } };
}
const netOf = (p, ref, pad) => buildNetlist(p).nets.find((n) => n.pins.some((x) => x.ref === ref && x.pads.includes(String(pad))))?.name;
const overlap = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

test('place_component: in free space, every unit, one undo step', async () => {
  const f = setup();
  const r1 = await f.run('place_component', { part: 'Resistor', value: '4k7' });
  const r2 = await f.run('place_component', { part: 'Resistor' });
  assert.equal(r1.ref, 'R1'); assert.equal(r1.value, '4k7'); assert.equal(r2.ref, 'R2');
  const u1 = await f.run('place_component', { part: 'LM358' });
  assert.equal(u1.ref, 'U1');
  assert.ok(u1.units.length >= 3, 'both op-amps and the power unit');
  const s = f.project.schematic.sheets[0];
  const boxes = s.symbols.map((y) => symbolBounds(f.project, y));
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) assert.ok(!overlap(boxes[i], boxes[j]), `symbols ${i} and ${j} overlap`);
  assert.equal(f.history.undoStack.at(-1).label, 'AI: place LM358');
  f.history.undo();
  assert.equal(Object.keys(f.project.components).length, 2, 'undo takes the whole placement');
  const at = await f.run('place_component', { part: 'Capacitor', at: [50.8, 25.4], footprint: '0603' });
  assert.deepEqual(at.units[0].at, [50.8, 25.4]);
  assert.equal(at.footprint, '0603');
  const bad = await f.tryRun('place_component', { part: 'Resistr' });
  assert.match(bad.error, /no part called Resistr\. Close: Resistor/);
  assert.match((await f.tryRun('place_component', { part: 'Resistor', footprint: 'SOT-23' })).error, /no footprint SOT-23\. It has: 0805/);
});

test('connect_pins: stubs and labels make nets; rails get power and ground symbols', async () => {
  const f = setup();
  await f.run('place_component', { part: 'Resistor' });
  await f.run('place_component', { part: 'LED' });
  const r = await f.run('connect_pins', { net: 'LED_A', pins: ['R1.2', 'D1.A'] });
  assert.deepEqual(r.pins, ['R1.2: on LED_A', 'D1.A: on LED_A']);
  await f.run('connect_pins', { net: '+3V3', pins: ['R1.1'] });
  await f.run('connect_pins', { net: 'GND', pins: ['D1.K'] });
  const p = f.project, s = p.schematic.sheets[0];
  assert.equal(netOf(p, 'R1', 2), 'LED_A');
  assert.equal(netOf(p, 'D1', 2), 'LED_A', 'the LED anode is pad 2');
  assert.equal(netOf(p, 'R1', 1), '+3V3');
  assert.equal(netOf(p, 'D1', 1), 'GND');
  assert.deepEqual(s.labels.map((l) => l.style).sort(), ['gnd', 'label', 'label', 'power']);
  // again: already there
  assert.deepEqual((await f.run('connect_pins', { net: 'led_a', pins: ['R1.2'] })).pins, ['R1.2: already on led_a']);
  assert.match((await f.tryRun('connect_pins', { net: 'X', pins: ['R1.9'] })).error, /R1 has no pin 9\. Its pins: 1, 2/);
  assert.match((await f.tryRun('connect_pins', { net: 'X', pins: ['Q1.1'] })).error, /no component Q1/);
  // ERC: nothing unconnected now
  const erc = (await f.run('run_erc', {}));
  assert.ok(!erc.items.some((v) => v.rule === 'unconnected-pin'), JSON.stringify(erc.items));
});

test('pins of multi-unit parts: by unit, by pad, or asked which', async () => {
  const f = setup();
  await f.run('place_component', { part: 'LM358' });
  const amb = await f.tryRun('connect_pins', { net: 'OUT1', pins: ['U1.OUT'] });
  assert.match(amb.error, /more than one unit: say which, e\.g\. U1\.A\.OUT or U1\.B\.OUT/);
  await f.run('connect_pins', { net: 'OUT1', pins: ['U1A.OUT'] });
  await f.run('connect_pins', { net: 'OUT2', pins: ['U1.B.OUT'] });
  await f.run('connect_pins', { net: 'VCC', pins: ['U1.8'] });
  const p = f.project;
  assert.equal(netOf(p, 'U1', 1), 'OUT1');
  assert.equal(netOf(p, 'U1', 7), 'OUT2');
  assert.equal(netOf(p, 'U1', 8), 'VCC');
});

test('values, footprints, fields, moving, deleting and no-connects', async () => {
  const f = setup();
  await f.run('place_component', { part: 'Resistor' });
  await f.run('set_value', { ref: 'r1', value: '220' });
  assert.equal(Object.values(f.project.components)[0].value, '220');
  assert.equal((await f.run('set_footprint', { ref: 'R1', footprint: '1206' })).footprint, '1206');
  const lib = await f.run('set_footprint', { ref: 'R1', footprint: 'R_2512_6332Metric' });
  assert.equal(lib.footprint, 'R_2512_6332Metric');
  assert.ok(!lib.warning, 'pins connect to its pads by name');
  assert.match((await f.tryRun('set_footprint', { ref: 'R1', footprint: 'NOPE' })).error, /no footprint NOPE/);
  await f.run('set_field', { ref: 'R1', name: 'MPN', value: 'RC2512FK-07220RL' });
  await f.run('set_field', { ref: 'R1', name: 'Tolerance', value: '1%' });
  const c = Object.values(f.project.components)[0];
  assert.equal(c.mpn, 'RC2512FK-07220RL'); assert.equal(c.fields.Tolerance, '1%');
  const m = await f.run('move_component', { ref: 'R1', at: [101.6, 50.8], rot: 90 });
  assert.deepEqual([m.at, m.rot], [[101.6, 50.8], 90]);
  await f.run('place_component', { part: 'NE555' });
  const nc = await f.run('add_no_connect', { pins: ['U1.CV'] });
  assert.deepEqual(nc, ['U1.CV: marked']);
  assert.deepEqual(await f.run('add_no_connect', { pins: ['U1.CV'] }), ['U1.CV: already marked']);
  await f.run('delete_component', { ref: 'R1' });
  assert.deepEqual(Object.values(f.project.components).map((x) => x.ref), ['U1']);
  assert.ok(!Object.values(f.project.parts).some((p) => p.name === 'Resistor'), 'its part left the project too');
  const l = await f.run('add_label', { net: 'GND', at: [10, 10] });
  assert.equal(l.kind, 'gnd');
});

test('a label kind from the net name', () => {
  for (const n of ['GND', 'agnd', 'VSS']) assert.equal(labelKindFor(n), 'gnd', n);
  for (const n of ['VCC', '+3V3', '+5V', '3V3', '-12V', 'VBUS']) assert.equal(labelKindFor(n), 'power', n);
  for (const n of ['SDA', 'LED_A', 'RESET', 'V_SENSE']) assert.equal(labelKindFor(n), 'label', n);
});

test('a failed edit part-way leaves nothing behind', async () => {
  const f = setup();
  await f.run('place_component', { part: 'Resistor' });
  const before = JSON.stringify(f.project);
  // the second pin is wrong: checked up front, so nothing is drawn for the first
  const r = await f.tryRun('connect_pins', { net: 'N1', pins: ['R1.1', 'R1.7'] });
  assert.ok(!r.ok);
  assert.equal(JSON.stringify(f.project), before);
});
