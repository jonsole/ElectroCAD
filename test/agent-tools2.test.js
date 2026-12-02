// The Agent's sheet, copper, footprint and undo tools (#129): get_sheet's paper and problems (off the
// page, overlaps, shorts), deleting wires and labels by id, moving a part with its wires attached,
// tracks, vias and zones, making a footprint, and undoing its own steps (never the user's).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newProject } from '../src/renderer/core/project.js';
import { History } from '../src/renderer/core/history.js';
import { BUILTIN_LIBRARIES } from '../src/renderer/library/starter.js';
import { bindLibrary } from '../src/renderer/core/parts.js';
import { buildNetlist } from '../src/renderer/core/netlist.js';
import { symbolBounds } from '../src/renderer/core/schematic.js';
import { usableArea } from '../src/renderer/agent/sheet.js';
import { runTool } from '../src/renderer/agent/core.js';
import { AGENT_TOOLS } from '../src/renderer/agent/index.js';

function setup() {
  let project = newProject('AI tools');
  const history = new History(() => project, (p) => { project = p; });
  const mine = [];
  const ctx = {
    project: () => project, edit: (l, fn) => history.transact(l, fn),
    libraries: () => [...BUILTIN_LIBRARIES, ...mine],
    saveLibrary: async (lib) => { if (!mine.includes(lib)) mine.push(lib); bindLibrary(lib); },
    history: { top: () => history.undoStack.at(-1)?.label || null, undo: () => history.undo() },
  };
  const tryRun = (name, input = {}) => runTool(ctx, name, input, AGENT_TOOLS);
  const run = async (name, input) => { const r = await tryRun(name, input); if (!r.ok) throw new Error(r.error); return r.result; };
  return { history, mine, run, tryRun, get project() { return project; } };
}
const netOf = (p, ref, pad) => buildNetlist(p).nets.find((n) => n.pins.some((x) => x.ref === ref && x.pads.includes(String(pad))))?.name;

test('place_component keeps parts on the page; get_sheet reports the paper and what is off it', async () => {
  const f = setup();
  for (let k = 0; k < 40; k++) await f.run('place_component', { part: 'Resistor' });
  const s = f.project.schematic.sheets[0], area = usableArea(s);
  for (const y of s.symbols) {
    const b = symbolBounds(f.project, y);
    assert.ok(b.x0 >= area.x0 && b.y0 >= area.y0 && b.x1 <= area.x1 && b.y1 <= area.y1, 'inside the border');
    assert.ok(!(b.x0 < area.titleBlock.x1 && area.titleBlock.x0 < b.x1 && b.y0 < area.titleBlock.y1 && area.titleBlock.y0 < b.y1), 'clear of the title block');
  }
  const g = await f.run('get_sheet', {});
  assert.deepEqual([g.paper.size, g.paper.width, g.paper.height], ['A4', 297, 210]);
  assert.equal(g.parts.items.length, 40);
  assert.deepEqual(g.problems.items, []);
  await f.run('move_component', { ref: 'R1', at: [400, 50] });
  assert.ok((await f.run('get_sheet', {})).problems.items.some((x) => x.problem === 'off-page' && x.what === 'R1'));
  await f.run('set_paper', { size: 'A3' });
  assert.equal((await f.run('get_sheet', { items: false })).paper.width, 420);
});

test('a short shows in get_sheet, and deleting the stray label fixes it', async () => {
  const f = setup();
  await f.run('place_component', { part: 'Resistor', at: [50.8, 50.8] });
  await f.run('connect_pins', { net: 'VCC', pins: ['R1.1'] });
  // a GND symbol dropped on the VCC stub's end: a short
  const stub = f.project.schematic.sheets[0].labels[0].at.map((v) => v / 1e6);
  await f.run('add_label', { net: 'GND', at: stub });
  const g = await f.run('get_sheet', {});
  const short = g.problems.items.find((x) => x.problem === 'short');
  assert.deepEqual(short.nets.sort(), ['GND', 'VCC']);
  const gnd = g.labels.items.find((l) => l.net === 'GND');
  assert.ok(short.labels.includes(gnd.id));
  const d = await f.run('delete_schematic_items', { ids: [gnd.id] });
  assert.deepEqual(d.deleted, { wires: 0, labels: 1, noConnects: 0 });
  assert.ok(!(await f.run('get_sheet', {})).problems.items.some((x) => x.problem === 'short'));
  assert.match((await f.tryRun('delete_schematic_items', { ids: ['nope'] })).error, /nothing with id nope/);
  assert.match((await f.tryRun('delete_schematic_items', { ids: [f.project.schematic.sheets[0].symbols[0].id] })).error, /delete_component/);
});

test('move_component takes the wires along: the nets stay', async () => {
  const f = setup();
  await f.run('place_component', { part: 'Resistor', at: [50.8, 50.8] });
  await f.run('place_component', { part: 'LED', at: [101.6, 50.8] });
  await f.run('connect_pins', { net: 'LED_A', pins: ['R1.2', 'D1.A'] });
  await f.run('connect_pins', { net: 'GND', pins: ['D1.K', 'R1.1'] });
  await f.run('move_component', { ref: 'D1', by: [12.7, 25.4] });
  const p = f.project;
  assert.equal(netOf(p, 'D1', 2), 'LED_A');
  assert.equal(netOf(p, 'R1', 2), 'LED_A');
  assert.equal(netOf(p, 'D1', 1), 'GND');
  await f.run('move_component', { ref: 'R1', at: [25.4, 25.4], wires: 'leave' });
  assert.notEqual(netOf(f.project, 'R1', 2), 'LED_A', 'left behind: off the net');
});

async function boardWithParts(f) {
  await f.run('place_component', { part: 'Resistor' });
  await f.run('place_component', { part: 'Capacitor' });
  await f.run('connect_pins', { net: 'VCC', pins: ['R1.1', 'C1.1'] });
  await f.run('connect_pins', { net: 'GND', pins: ['R1.2', 'C1.2'] });
  await f.run('update_board', {});
  await f.run('set_outline', { width: 30, height: 20, at: [0, 0] });
  await f.run('place_footprint', { ref: 'R1', at: [10, 10] });
  await f.run('place_footprint', { ref: 'C1', at: [20, 10] });
}

test('tracks pad to pad, a via, a GND zone, and ripping them up', async () => {
  const f = setup();
  await boardWithParts(f);
  const pads = await f.run('get_pads', { ref: 'R1' });
  assert.deepEqual(pads.pads.map((x) => [x.number, x.net]), [['1', 'VCC'], ['2', 'GND']]);
  const t = await f.run('add_track', { layer: 'top', from: 'R1.1', to: 'C1.1', points: [[pads.pads[0].at[0], 7], [19, 7]] });
  assert.equal(t.net, 'VCC'); assert.equal(t.tracks.length, 3); assert.equal(t.width, 0.25);
  assert.match((await f.tryRun('add_track', { layer: 'top', from: 'R1.1', to: 'C1.2' })).error, /short them/);
  assert.match((await f.tryRun('add_track', { layer: 'inner1', from: 'R1.1', to: 'C1.1' })).error, /no copper layer inner1 on this 2-layer board/);
  assert.match((await f.tryRun('add_track', { layer: 'bottom', from: 'R1.1', to: 'C1.1' })).error, /isn't on B\.Cu/);
  const v = await f.run('add_via', { at: [19, 7] });
  assert.equal(v.net, 'VCC');
  assert.match((await f.tryRun('add_via', { at: [19, 7], net: 'GND' })).error, /short them/);
  const z = await f.run('add_zone', { net: 'GND', layer: 'bottom' });
  assert.deepEqual(z.outline, [[0, 0], [30, 0], [30, 20], [0, 20]]);
  assert.ok(!z.warning);
  assert.match((await f.run('add_zone', { net: 'GNDD', layer: 'top', rect: { at: [1, 1], width: 5, height: 5 } })).warning, /No pad is on a net called GNDD/);
  const c = await f.run('list_copper', { net: 'vcc' });
  assert.equal(c.tracks.items.length, 3); assert.equal(c.vias.items.length, 1);
  assert.deepEqual((await f.run('delete_copper', { net: 'VCC' })).deleted, { tracks: 3, vias: 1, zones: 0 });
  assert.deepEqual((await f.run('delete_copper', { ids: [z.id] })).deleted, { tracks: 0, vias: 0, zones: 1 });
  assert.match((await f.tryRun('delete_copper', {})).error, /ids or net/);
});

test('create_footprint: a generated SOIC and one from listed pads, then on a part', async () => {
  const f = setup();
  const so = await f.run('create_footprint', { kind: 'soic', n: 14, pitch: 1.27, span: 5.4, pad_size: [1.5, 0.6] });
  assert.equal(so.pads.length, 14);
  assert.match(so.pads[0], /^1 \[-2\.7, -3\.81\] 1\.5×0\.6$/);
  const own = await f.run('create_footprint', {
    kind: 'pads', name: 'SW_Custom_3pad', body: [4, 3],
    pads: [{ number: '1', at: [-1.5, 0], size: [1, 1.2] }, { number: '2', at: [1.5, 0], size: [1, 1.2] }, { number: 'MH', at: [0, 1], size: [1.6, 1.6], drill: 1 }],
  });
  assert.deepEqual(own.pads, ['1 [-1.5, 0] 1×1.2', '2 [1.5, 0] 1×1.2', 'MH [0, 1] 1.6×1.6 drill 1']);
  const fp = f.mine[0].footprints[own.id];
  assert.ok(fp.graphics.some((g) => g.layer === 'F.CrtYd'), 'a courtyard');
  assert.deepEqual(fp.pads[2].layers, ['*.Cu', '*.Mask']);
  assert.match((await f.tryRun('create_footprint', { kind: 'soic', n: 8, name: 'SOIC-8_3.9x4.9mm_P1.27mm' })).error, /already has a footprint/);
  assert.match((await f.tryRun('create_footprint', { kind: 'pads', name: 'X', pads: [{ number: '1', at: [0, 0], size: [1, 1] }, { number: '2', at: [0, 0], size: [1, 1] }] })).error, /both at/);
  assert.match((await f.tryRun('create_footprint', { kind: 'qfn', n: 14, pitch: 0.5, body: [3] })).error, /multiple of 4/);
  const part = await f.run('create_part', { name: 'MySwitch', prefix: 'SW', units: [{ symbol: 'box', left: ['1'], right: ['2'] }], footprint: 'SW_Custom_3pad' });
  assert.equal(part.footprint.footprint, 'SW_Custom_3pad');
});

test('undo_ai_edit takes back the AI\'s own steps and stops at the user\'s', async () => {
  const f = setup();
  f.history.transact('Place R', (p) => { p.name = 'user touched'; });
  await f.run('place_component', { part: 'Resistor' });
  await f.run('place_component', { part: 'Capacitor' });
  const u = await f.run('undo_ai_edit', { steps: 5 });
  assert.deepEqual(u.undone, ['place Capacitor', 'place Resistor']);
  assert.match(u.note, /isn't yours/);
  assert.equal(Object.keys(f.project.components).length, 0);
  assert.equal(f.project.name, 'user touched');
  assert.match((await f.tryRun('undo_ai_edit', {})).error, /user's own \(Place R\)/);
});
