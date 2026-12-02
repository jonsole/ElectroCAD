// The Agent's 3D model tools (#129, ADR-0016): a footprint it makes gets a generated model; it reads a
// model and the families that fit; it changes a generator's numbers or builds a model from shapes in
// mm; problems come back; built-in footprints can't be changed; placed components get the new model
// with update_from_library (one undo step).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newProject, footprintOf, serialize, deserialize } from '../src/renderer/core/project.js';
import { History } from '../src/renderer/core/history.js';
import { BUILTIN_LIBRARIES } from '../src/renderer/library/starter.js';
import { bindLibrary } from '../src/renderer/core/parts.js';
import { runTool } from '../src/renderer/agent/core.js';
import { AGENT_TOOLS } from '../src/renderer/agent/index.js';

function setup() {
  let project = newProject('AI models');
  const history = new History(() => project, (p) => { project = p; });
  const mine = [];
  const ctx = {
    project: () => project, edit: (l, fn) => history.transact(l, fn),
    libraries: () => [...BUILTIN_LIBRARIES, ...mine],
    saveLibrary: async (lib) => { if (!mine.includes(lib)) mine.push(lib); bindLibrary(lib); },
  };
  const tryRun = (name, input = {}) => runTool(ctx, name, input, AGENT_TOOLS);
  const run = async (name, input) => { const r = await tryRun(name, input); if (!r.ok) throw new Error(r.error); return r.result; };
  return { history, mine, run, tryRun, get project() { return project; } };
}

test('a made footprint gets a generated model; the AI reads and changes its numbers', async () => {
  const f = setup();
  const made = await f.run('create_footprint', { kind: 'soic', n: 8, name: 'SOIC-8_Custom' });
  assert.match(made.model, /^generated: soic/);
  const g = await f.run('get_footprint_model', { footprint: 'SOIC-8_Custom' });
  assert.equal(g.editable, true);
  assert.equal(g.model.generator, 'soic');
  assert.ok(g.families.soic && g.families.soic.parameters.height.startsWith('mm'), JSON.stringify(g.families));
  assert.equal(g.pads.length, 8);
  const s = await f.run('set_footprint_model', { footprint: 'SOIC-8_Custom', generator: 'soic', params: { height: 2.2, body: 'plastic-grey' } });
  assert.equal(s.model.params.height, 2.2);
  assert.equal(s.model.params.body, 'plastic-grey');
  assert.ok(Math.abs(s.height - (2.2 + g.model.params.standoff + 0.02)) < 0.005, `height ${s.height} (the body on its standoff, a 0.02 mm pin 1 mark on top)`);
  assert.match((await f.tryRun('set_footprint_model', { footprint: 'SOIC-8_Custom', generator: 'soic', params: { colour: 1 } })).error, /no parameter colour/);
  assert.match((await f.tryRun('set_footprint_model', { footprint: 'SOIC-8_Custom', generator: 'soic', params: { body: 'wood' } })).error, /one of plastic-black/);
  assert.match((await f.tryRun('set_footprint_model', { footprint: 'SOIC-8_3.9x4.9mm_P1.27mm', generator: 'soic' })).error, /built in and can't be changed/);
  assert.match((await f.tryRun('set_footprint_model', { footprint: 'SOIC-8_Custom' })).error, /one of generator/);
  // a built-in footprint can be read
  assert.equal((await f.run('get_footprint_model', { footprint: 'SOIC-8_3.9x4.9mm_P1.27mm' })).editable, false);
});

test('a model built from shapes, on a placed part, shown after update_from_library', async () => {
  const f = setup();
  await f.run('create_footprint', { kind: 'pads', name: 'Sensor_3pin', body: [4, 3], pads: [-1.27, 0, 1.27].map((x, k) => ({ number: String(k + 1), at: [x, 0], size: [1, 1.4], drill: 0.7 })) });
  await f.run('create_part', { name: 'MySensor', prefix: 'U', units: [{ symbol: 'box', left: ['VDD', 'GND'], right: ['OUT'] }], footprint: 'Sensor_3pin', pin_pads: { VDD: '1', GND: '2', OUT: '3' } });
  await f.run('place_component', { part: 'MySensor' });
  const shapes = [
    { kind: 'box', name: 'Body', material: 'plastic-black', at: [0, 0, 1], size: [4, 3, 3] },
    { kind: 'cylinder', name: 'Window', material: 'glass', at: [0, 0, 4], r: 0.8, h: 0.3 },
    { kind: 'extrude', name: 'Tab', material: 'plastic-grey', at: [0, 0, 4], h: 0.2, outline: [[-2, -1.5], [-1, -1.5], [-1, -0.5], [-2, -0.5]] },
    ...[1, 2, 3].map((n, k) => ({ kind: 'lead', material: 'tin', pad: String(n), from: [-1.27 + 1.27 * k, 0, 1], style: 'straight', w: 0.45 })),
  ];
  const s = await f.run('set_footprint_model', { footprint: 'Sensor_3pin', shapes });
  assert.deepEqual(s.problems, []);
  assert.equal(s.height, 4.3);
  assert.deepEqual(s.usedBy, ['MySensor']);
  assert.match(s.next, /update_from_library/);
  const back = await f.run('get_footprint_model', { footprint: 'Sensor_3pin' });
  assert.equal(back.model.shapes.length, 6);
  assert.deepEqual(back.model.shapes[2].outline, [[-2, -1.5], [-1, -1.5], [-1, -0.5], [-2, -0.5]]);
  assert.deepEqual(back.model.shapes[0], { kind: 'box', name: 'Body', material: 'plastic-black', at: [0, 0, 1], size: [4, 3, 3] });
  // too big for its courtyard, a lead to a pad it hasn't got, a shape missing what it needs
  assert.match((await f.run('set_footprint_model', { footprint: 'Sensor_3pin', shapes: [{ kind: 'box', name: 'Body', at: [0, 0, 0], size: [20, 3, 3] }] })).problems[0], /Body: reaches outside the courtyard/);
  assert.match((await f.tryRun('set_footprint_model', { footprint: 'Sensor_3pin', shapes: [{ kind: 'lead', pad: '9', from: [0, 0, 1] }] })).error, /no pad 9/);
  assert.match((await f.tryRun('set_footprint_model', { footprint: 'Sensor_3pin', shapes: [{ kind: 'box', at: [0, 0, 0] }] })).error, /needs size/);
  await f.run('set_footprint_model', { footprint: 'Sensor_3pin', shapes });
  // the placed component still has the old copy until updated
  const u1 = () => Object.values(f.project.components).find((c) => c.ref === 'U1');
  assert.equal(footprintOf(f.project, u1()).model.source, 'generated');
  const up = await f.run('update_from_library', {});
  assert.deepEqual(up.updated.map((x) => x.part), ['MySensor']);
  assert.equal(footprintOf(f.project, u1()).model.source, 'shapes');
  assert.equal((await f.run('get_footprint_model', { ref: 'U1' })).model.shapes.length, 6);
  assert.equal(f.history.undoStack.at(-1).label, 'AI: update MySensor from library');
  const reopened = deserialize(serialize(f.project)); // the format's schema accepts the model
  assert.equal(footprintOf(reopened, Object.values(reopened.components)[0]).model.shapes.length, 6);
  assert.match((await f.run('update_from_library', {})).note, /same as in its library/);
});
