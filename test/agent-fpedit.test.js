// The Agent's footprint edit tools (#148): read a footprint whole; built-in ones are copied first; pads
// change one at a time (the rest stay put), are added, deleted and renumbered, with the silkscreen and
// courtyard drawn again; a part using the footprint follows a renumbered pad and says which pin lost
// one; the body outline and courtyard are set from the datasheet's numbers, and a generated model follows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newProject } from '../src/renderer/core/project.js';
import { History } from '../src/renderer/core/history.js';
import { BUILTIN_LIBRARIES } from '../src/renderer/library/starter.js';
import { bindLibrary } from '../src/renderer/core/parts.js';
import { runTool } from '../src/renderer/agent/core.js';
import { AGENT_TOOLS } from '../src/renderer/agent/index.js';
import { layerBox, courtyardBox, modelMesh, meshBounds } from '../src/renderer/library/models.js';

const SOIC = 'SOIC-8_3.9x4.9mm_P1.27mm';
function setup() {
  let project = newProject('AI footprints');
  const history = new History(() => project, (p) => { project = p; });
  const mine = [], saved = [];
  const ctx = {
    project: () => project, edit: (l, fn) => history.transact(l, fn),
    libraries: () => [...BUILTIN_LIBRARIES, ...mine],
    saveLibrary: async (lib) => { if (!mine.includes(lib)) mine.push(lib); bindLibrary(lib); saved.push(lib.id); },
  };
  const tryRun = (name, input = {}) => runTool(ctx, name, input, AGENT_TOOLS);
  const run = async (name, input) => { const r = await tryRun(name, input); if (!r.ok) throw new Error(r.error); return r.result; };
  const fp = (name) => mine.flatMap((l) => Object.values(l.footprints)).find((f) => f.name === name);
  return { ctx, mine, saved, run, tryRun, fp };
}
const mm = (nm) => Math.round(nm / 1000) / 1000;

test('get_footprint reads it whole; a built-in one is copied before it is changed', async () => {
  const f = setup();
  const g = await f.run('get_footprint', { footprint: SOIC });
  assert.equal(g.editable, false);
  assert.equal(g.pads.length, 8);
  assert.deepEqual(g.pads[0], { number: '1', at: [-2.475, -1.905], size: [1.95, 0.6], shape: 'roundrect', kind: 'smd' });
  assert.deepEqual(g.body, { rect: [-1.95, -2.45, 1.95, 2.45] });
  assert.equal(g.model, 'generated: soic');
  const no = await f.tryRun('edit_pads', { footprint: SOIC, change: [{ pad: '1', move: [-0.1, 0] }] });
  assert.match(no.error, /built in and can't be changed: copy it to your library first \(create_footprint with kind copy/);
  const c = await f.run('create_footprint', { kind: 'copy', from: SOIC, name: 'SOIC8_mine' });
  assert.equal(c.name, 'SOIC8_mine');
  assert.equal(f.fp('SOIC8_mine').model.generator, 'soic', 'the copy keeps its model');
  assert.equal((await f.run('get_footprint', { footprint: 'SOIC8_mine' })).editable, true);
});

test('edit_pads: one pad moves and the rest stay; all resize; add, delete; silkscreen and courtyard redrawn', async () => {
  const f = setup();
  await f.run('create_footprint', { kind: 'copy', from: SOIC, name: 'SOIC8_mine' });
  const before = structuredClone(f.fp('SOIC8_mine'));
  const r = await f.run('edit_pads', { footprint: 'SOIC8_mine', change: [{ pad: '1', move: [-0.5, 0] }] });
  const fp = f.fp('SOIC8_mine');
  assert.deepEqual(fp.pads[0].at, [before.pads[0].at[0] - 500000, before.pads[0].at[1]]);
  assert.deepEqual(fp.pads.slice(1), before.pads.slice(1), 'the other pads are as they were');
  assert.ok(courtyardBox(fp).x0 < courtyardBox(before).x0, 'the courtyard takes in the moved pad');
  assert.deepEqual(layerBox(fp, 'F.Fab'), layerBox(before, 'F.Fab'), 'the body stays');
  assert.equal(r.redrawn, 'silkscreen, pin-1 mark and courtyard, round the pads and body');
  assert.deepEqual(r.problems, []);
  // every pad a new size; a thermal pad added; pad 8 taken away
  await f.run('edit_pads', { footprint: 'SOIC8_mine', change: [{ pad: '*', size: [1.6, 0.5] }], add: [{ number: '9', at: [0, 0], size: [2.4, 3.1], shape: 'rect' }], delete: ['8'] });
  assert.deepEqual(fp.pads.map((p) => p.number), ['1', '2', '3', '4', '5', '6', '7', '9']);
  assert.ok(fp.pads.filter((p) => p.number !== '9').every((p) => mm(p.size[0]) === 1.6 && mm(p.size[1]) === 0.5));
  assert.deepEqual(fp.pads.at(-1).layers, ['F.Cu', 'F.Paste', 'F.Mask']);
  // a pad made through-hole, and back
  await f.run('edit_pads', { footprint: 'SOIC8_mine', change: [{ pad: '9', drill: 1 }] });
  assert.equal(mm(fp.pads.at(-1).drill), 1);
  await f.run('edit_pads', { footprint: 'SOIC8_mine', change: [{ pad: '9', drill: 0 }] });
  assert.equal(fp.pads.at(-1).drill, undefined);
  // mistakes are explained
  assert.match((await f.tryRun('edit_pads', { footprint: 'SOIC8_mine', change: [{ pad: '12', size: [1, 1] }] })).error, /has no pad 12\. Its pads: 1, 2/);
  assert.match((await f.tryRun('edit_pads', { footprint: 'SOIC8_mine', change: [{ pad: '*', at: [0, 0] }] })).error, /move them by an offset/);
  assert.match((await f.tryRun('edit_pads', { footprint: 'SOIC8_mine', change: [{ pad: '2', at: [-2.975, -1.905] }] })).error, /Pads 1 and 2 would both be at/);
});

test('a part using the footprint follows a renumbered pad, and says which pin lost its pad', async () => {
  const f = setup();
  await f.run('create_footprint', { kind: 'copy', from: SOIC, name: 'SOIC8_mine' });
  await f.run('create_part', { name: 'Buffer', units: [{ symbol: 'box', left: ['A', 'VCC'], right: ['Y', 'GND'] }], footprint: 'SOIC8_mine', pin_pads: { A: '1', VCC: '8', Y: '2', GND: '4' } });
  const r = await f.run('edit_pads', { footprint: 'SOIC8_mine', change: [{ pad: '8', number: 'V' }], delete: ['2'] });
  assert.deepEqual(r.changed.renumbered, { 8: 'V' });
  assert.match(r.usedBy.Buffer, /pins with no pad: Y/);
  const part = f.mine[0] && Object.values(f.mine[0].parts).find((p) => p.name === 'Buffer');
  const v = part.footprints[0];
  assert.deepEqual(v.connect.find((c) => c.pin === 'VCC').pads, ['V']);
  assert.equal(v.connect.find((c) => c.pin === 'Y'), undefined);
  assert.ok(part.origin.version >= 1, 'the part is newer, for update_from_library');
});

test('set_footprint_outline: the body from the datasheet, the courtyard by margin or rect; a generated model follows', async () => {
  const f = setup();
  await f.run('create_footprint', { kind: 'copy', from: SOIC, name: 'SOIC8_mine' });
  const fp = f.fp('SOIC8_mine');
  const r = await f.run('set_footprint_outline', { footprint: 'SOIC8_mine', body: { size: [4, 5.2] }, courtyard: { margin: 0.5 } });
  assert.deepEqual(r.body, { rect: [-2, -2.6, 2, 2.6] });
  assert.deepEqual(r.courtyard, [-3.95, -3.1, 3.95, 3.1]);
  assert.match(r.model, /body now 4 × 5\.2 mm/);
  const b = meshBounds(modelMesh(fp, fp.model));
  assert.deepEqual([b.min[1], b.max[1]].map((v) => +v.toFixed(3)), [-2.6, 2.6], 'the 3D body is the new size');
  assert.equal(fp.graphics.filter((g) => g.layer === 'F.Fab').length, 1, 'the old body is replaced');
  // a round body, a courtyard given as a rect, no silkscreen
  await f.run('set_footprint_outline', { footprint: 'SOIC8_mine', body: { circle: 6, at: [0, 0.5] }, courtyard: { rect: [-4, -4, 4, 4] }, silk: 'none' });
  assert.deepEqual(fp.graphics.find((g) => g.layer === 'F.Fab'), { type: 'circle', layer: 'F.Fab', c: [0, 500000], r: 3000000, width: 100000 });
  assert.deepEqual(courtyardBox(fp), { x0: -4e6, y0: -4e6, x1: 4e6, y1: 4e6 });
  assert.equal(fp.graphics.filter((g) => g.layer === 'F.SilkS').length, 0);
  const w = await f.run('set_footprint_outline', { footprint: 'SOIC8_mine', courtyard: { rect: [-1, -1, 1, 1] } });
  assert.match(w.model, /8 pads reach outside the courtyard/);
  assert.match((await f.tryRun('set_footprint_outline', { footprint: 'SOIC8_mine', body: { size: [1, 1], circle: 2 } })).error, /size \[w, h\] or circle/);
});
