// The Agent's library tools (#129 M5): make a Part from a description in the user's Library (a new
// one if they have none), with its footprint and pins on pads; place it; add a footprint; fix a
// pad; and choose the Libraries the Project uses (that one is an undo step; Library changes aren't).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newProject } from '../src/renderer/core/project.js';
import { History } from '../src/renderer/core/history.js';
import { BUILTIN_LIBRARIES } from '../src/renderer/library/starter.js';
import { bindLibrary } from '../src/renderer/core/parts.js';
import { buildNetlist } from '../src/renderer/core/netlist.js';
import { runTool } from '../src/renderer/agent/core.js';
import { AGENT_TOOLS } from '../src/renderer/agent/index.js';

function setup() {
  let project = newProject('AI library');
  const history = new History(() => project, (p) => { project = p; });
  const mine = [], saved = [];
  const ctx = {
    project: () => project, edit: (l, fn) => history.transact(l, fn),
    libraries: () => [...BUILTIN_LIBRARIES, ...mine],
    saveLibrary: async (lib) => { if (!mine.includes(lib)) mine.push(lib); bindLibrary(lib); saved.push(lib.id); },
  };
  const tryRun = (name, input) => runTool(ctx, name, input, AGENT_TOOLS);
  const run = async (name, input) => { const r = await tryRun(name, input); if (!r.ok) throw new Error(r.error); return r; };
  return { ctx, history, mine, saved, run, tryRun, get project() { return project; } };
}

test('create_part: an LM7805 in TO-220, in a new library, its pins on the datasheet\'s pads', async () => {
  const f = setup();
  const r = await f.run('create_part', {
    name: 'LM7805', prefix: 'U', description: '5 V 1.5 A linear regulator', category: 'Power',
    units: [{ symbol: 'box', left: ['IN', 'GND'], right: ['OUT'], types: { IN: 'power_in', OUT: 'power_out' } }],
    footprint: 'TO-220-3_Vertical', pin_pads: { IN: '1', GND: '2', OUT: '3' },
  });
  assert.equal(r.edited, false, 'a library change is not a project undo step');
  const res = r.result;
  assert.equal(res.library, 'my-parts', 'a library was made: the user had none');
  assert.deepEqual(f.saved, ['my-parts', 'my-parts']);
  assert.equal(res.footprint.connected, '3 / 3 pins');
  assert.deepEqual(res.footprint.table, { IN: '1', GND: '2', OUT: '3' });
  assert.deepEqual(res.units[0].pins, ['IN (power_in)', 'GND (power_in)', 'OUT (power_out)']);
  assert.match(res.note, /aren't undone by Undo this reply/);
  assert.equal(f.history.undoStack.length, 0);
  // place it and put its pins on nets: the pads follow the table
  await f.run('place_component', { part: 'LM7805' });
  await f.run('connect_pins', { net: 'VIN', pins: ['U1.IN'] });
  await f.run('connect_pins', { net: '+5V', pins: ['U1.OUT'] });
  await f.run('connect_pins', { net: 'GND', pins: ['U1.GND'] });
  const nets = Object.fromEntries(buildNetlist(f.project).nets.map((n) => [n.name, n.pins.map((x) => x.pads.join()).join()]));
  assert.deepEqual(nets, { VIN: '1', '+5V': '3', GND: '2' });
  assert.ok(f.project.libraries.includes('my-parts'), 'the project uses the library it placed from');
  // the same name again: refused
  assert.match((await f.tryRun('create_part', { name: 'lm7805', units: [{ symbol: 'resistor' }] })).error, /already has a part lm7805/);
});

test('units: a quad gate as four units and a power unit; pins without pads are reported', async () => {
  const f = setup();
  const res = (await f.run('create_part', { name: 'Quad NAND', units: [{ symbol: 'box', left: ['A', 'B'], right: ['Y'], count: 4 }, { symbol: 'power' }], footprint: 'SOIC-14_3.9x8.7mm_P1.27mm', pin_pads: { 'A.A': '1', 'A.B': '2', 'A.Y': '3' } })).result;
  assert.deepEqual(res.units.map((u) => u.name), ['A', 'B', 'C', 'D', 'E']);
  assert.equal(res.footprint.connected, '3 / 14 pins');
  assert.ok(res.footprint.pinsWithoutPads.includes('B.A') && res.footprint.unusedPads.includes('14'));
  // set the rest
  const set = (await f.run('set_pin_pads', { part: 'Quad NAND', pin_pads: { 'B.A': '4', 'B.B': '5', 'B.Y': '6', 'E.V+': '14', 'E.V-': '7' } })).result;
  assert.equal(set.connected, '8 / 14 pins');
  assert.match((await f.tryRun('set_pin_pads', { part: 'Quad NAND', footprint: 'DIP-14', pin_pads: {} })).error, /no footprint DIP-14/);
  // a second footprint: connected like the first
  const add = (await f.run('add_part_footprint', { part: 'Quad NAND', footprint: 'DIP-14_W7.62mm' })).result;
  assert.equal(add.connected, '8 / 14 pins');
  assert.equal(add.variant, 'DIP-14');
});

test('built-in libraries can\'t be changed; use_library is an undo step', async () => {
  const f = setup();
  assert.match((await f.tryRun('create_part', { library: 'Built-in', name: 'X', units: [{ symbol: 'resistor' }] })).error, /built in and can't be changed/);
  assert.match((await f.tryRun('create_part', { name: 'X', units: [{ symbol: 'box' }] })).error, /box unit needs pins/);
  assert.match((await f.tryRun('create_part', { name: 'X', units: [{ symbol: 'resistor' }], footprint: 'NOPE' })).error, /no footprint NOPE/);
  const logic = BUILTIN_LIBRARIES[1];
  const r = await f.run('use_library', { library: logic.name });
  assert.equal(r.edited, true);
  assert.ok(f.project.libraries.includes(logic.id));
  f.history.undo();
  assert.ok(!f.project.libraries.includes(logic.id));
});
