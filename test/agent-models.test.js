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
  return { ctx, history, mine, run, tryRun, get project() { return project; } };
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

test('render_footprint_model: the picture comes from the app\'s renderer, with the model\'s problems', async () => {
  const f = setup();
  const r0 = await f.tryRun('render_footprint_model', { footprint: 'SOIC-8_3.9x4.9mm_P1.27mm' });
  assert.equal(r0.ok, false);
  assert.match(r0.error, /can't be made here/);
  const asked = [];
  const ctx2 = { ...f.ctx, renderModel: async (fp, o) => { asked.push([fp.name, o]); return { mediaType: 'image/jpeg', data: 'QQ==', width: 800, height: 800, views: o.views.map((id) => ({ id, label: id })) }; } };
  const r = await runTool(ctx2, 'render_footprint_model', { footprint: 'SOIC-8_3.9x4.9mm_P1.27mm', views: ['top', 'side'], xray: true }, AGENT_TOOLS);
  assert.ok(r.ok, r.error);
  assert.deepEqual(asked, [['SOIC-8_3.9x4.9mm_P1.27mm', { views: ['top', 'side'], xray: true, frame: null, zoom: 1, size: 400 }]]);
  assert.deepEqual(r.result.images, [{ mediaType: 'image/jpeg', data: 'QQ==' }]);
  assert.deepEqual(r.result.views, ['top', 'side']);
  assert.deepEqual(r.result.problems, []);
  assert.ok(r.result.height > 1.4);
  // a close-up (#157): the box round lead 1 and its pad, with a margin; unknown names are listed
  asked.length = 0;
  const c = await runTool(ctx2, 'render_footprint_model', { footprint: 'SOIC-8_3.9x4.9mm_P1.27mm', views: ['top'], frame: ['lead 1', 'pad:1'], zoom: 2, size: 800 }, AGENT_TOOLS);
  assert.ok(c.ok, c.error);
  const o = asked[0][1], fr = o.frame;
  assert.equal(o.zoom, 2); assert.equal(o.size, 800);
  assert.ok(fr.min[0] < -3.4 && fr.max[0] > -2 && fr.max[0] < -1, `x ${fr.min[0]}..${fr.max[0]}: round the lead and pad 1 (x -3.45..-1.95)`);
  assert.ok(fr.max[1] - fr.min[1] < 1.6, 'only pin 1\'s row');
  const no = await runTool(ctx2, 'render_footprint_model', { footprint: 'SOIC-8_3.9x4.9mm_P1.27mm', frame: ['Tab'] }, AGENT_TOOLS);
  assert.match(no.error, /no shape Tab\. The model's shapes: Body, Lead 1, .*Pin 1 mark\. Pads go as pad:1/);
  assert.match((await runTool(ctx2, 'render_footprint_model', { footprint: 'SOIC-8_3.9x4.9mm_P1.27mm', frame: ['pad:9'] }, AGENT_TOOLS)).error, /has no pad 9\. Its pads: 1, 2/);
});

test('a shell drawn over the leads: each lead is reported hidden inside it', async () => {
  const f = setup();
  await f.run('create_footprint', { kind: 'soic', n: 8, name: 'SOIC8_shell' });
  await f.run('set_footprint_outline', { footprint: 'SOIC8_shell', body: { size: [3.9, 4.9] } }); // as the model below
  const fp = f.mine[0] && Object.values(f.mine[0].footprints).find((x) => x.name === 'SOIC8_shell');
  const leads = fp.pads.map((p) => ({ kind: 'lead', pad: p.number, from: [Math.sign(p.at[0]) * 1.95, p.at[1] / 1e6, 0.9], style: 'gullwing' }));
  const ok = await f.run('set_footprint_model', { footprint: 'SOIC8_shell', shapes: [{ kind: 'box', name: 'Body', at: [0, 0, 0.1], size: [3.9, 4.9, 1.5] }, ...leads] });
  assert.deepEqual(ok.problems, []);
  const bad = await f.run('set_footprint_model', { footprint: 'SOIC8_shell', shapes: [{ kind: 'box', name: 'Shell', material: 'tin', at: [0, 0, 0], size: [7, 5, 1.8] }, ...leads] });
  assert.equal(bad.problems.filter((t) => /^Lead \d+: hidden inside Shell \(\d+% of it\)$/.test(t) || /hidden inside Shell/.test(t)).length, 8, bad.problems.join('; '));
  // a body over pads with nothing on them
  const bare = await f.run('set_footprint_model', { footprint: 'SOIC8_shell', shapes: [{ kind: 'box', name: 'Slab', at: [0, 0, 0], size: [7, 5, 1] }] });
  assert.equal(bare.problems.filter((t) => /^Pad \d: under Slab, with no lead or terminal on it$/.test(t)).length, 8, bare.problems.join('; '));
});

// #156: change shapes by name, leave the rest; leads snap to the body
const toMm = (nm) => Math.round(nm / 1000) / 1000;
async function shapesFp(f) {
  await f.run('create_footprint', { kind: 'soic', n: 8, name: 'SOIC8_shapes' });
  const fp = f.mine.flatMap((l) => Object.values(l.footprints)).find((x) => x.name === 'SOIC8_shapes');
  return fp;
}

test('edit_model_shapes: a generated model becomes shapes; one moves and the rest stay; add, rename, remove', async () => {
  const f = setup();
  const fp = await shapesFp(f);
  const r = await f.run('edit_model_shapes', { footprint: 'SOIC8_shapes', change: [{ shape: 'Body', move: [0, 0, 0.1] }] });
  assert.match(r.converted, /generated soic model is now its \d+ shapes/);
  assert.equal(fp.model.source, 'shapes');
  const before = structuredClone(fp.model.shapes);
  const body = before.find((x) => x.name === 'Body');
  await f.run('edit_model_shapes', { footprint: 'SOIC8_shapes', change: [{ shape: 'body', move: [0.5, -0.2, 0] }] });
  const after = fp.model.shapes;
  const k = before.indexOf(body);
  assert.deepEqual(after[k].at, [body.at[0] + 500000, body.at[1] - 200000, body.at[2]]);
  assert.equal(after[k].id, body.id);
  assert.deepEqual(after.filter((_, j) => j !== k), before.filter((_, j) => j !== k), 'the other shapes are as they were');
  // a tab added, the body renamed and resized, then the tab taken away
  const a = await f.run('edit_model_shapes', { footprint: 'SOIC8_shapes', add: [{ kind: 'box', name: 'Tab', material: 'tin', at: [0, 2.6, 0.5], size: [1, 0.5, 0.2] }], change: [{ shape: 'Body', name: 'Case', size: [3.9, 4.9, 1.5] }] });
  assert.deepEqual(a.added, ['Tab']);
  assert.deepEqual(a.changed, ['Case']);
  const tab = fp.model.shapes.at(-1);
  assert.equal(tab.name, 'Tab');
  assert.ok(!before.some((x) => x.id === tab.id), 'a new id');
  assert.equal(toMm(fp.model.shapes[k].size[2]), 1.5);
  assert.ok(Array.isArray(a.problems) && a.shapes.some((t) => /Tab \(box\)/.test(t)));
  await f.run('edit_model_shapes', { footprint: 'SOIC8_shapes', remove: ['Tab'] });
  assert.equal(fp.model.shapes.length, before.length);
  // mistakes name the shape and list what's there
  const no = await f.tryRun('edit_model_shapes', { footprint: 'SOIC8_shapes', change: [{ shape: 'Lid', move: [0, 0, 1] }] });
  assert.match(no.error, /There's no shape Lid\. The model's shapes: .*Case \(#\d+\)/);
  assert.match((await f.tryRun('edit_model_shapes', { footprint: 'SOIC8_shapes', change: [{ shape: '#99', h: 1 }] })).error, /no shape #99/);
  assert.match((await f.tryRun('edit_model_shapes', { footprint: 'SOIC8_shapes', add: [{ kind: 'box', name: 'case', at: [0, 0, 0], size: [1, 1, 1] }] })).error, /called case already/);
  assert.match((await f.tryRun('edit_model_shapes', { footprint: 'SOIC-8_3.9x4.9mm_P1.27mm', remove: ['Body'] })).error, /built in/);
});

test('edit_model_shapes: duplicate names are picked by #n', async () => {
  const f = setup();
  await shapesFp(f);
  const box = (x) => ({ kind: 'box', name: 'Block', at: [x, 0, 0], size: [1, 1, 1] });
  await f.run('set_footprint_model', { footprint: 'SOIC8_shapes', shapes: [box(-1), box(1)] });
  assert.match((await f.tryRun('edit_model_shapes', { footprint: 'SOIC8_shapes', remove: ['Block'] })).error, /2 shapes are called Block: say which by its place, #1 or #2/);
  const r = await f.run('edit_model_shapes', { footprint: 'SOIC8_shapes', remove: ['#2'] });
  assert.deepEqual(r.removed, ['Block']);
});

test('lead snap: from outside to the nearest side, from inside out towards the pad; boxes, cylinders and extrusions', async () => {
  const f = setup();
  const fp = await shapesFp(f);
  const pad1 = fp.pads.find((p) => p.number === '1'); // left side, x about -2.5 mm
  const lead = (s) => fp.model.shapes.find((x) => x.name === s);
  // a box body 3.9 × 4.9 × 1.5
  await f.run('set_footprint_model', { footprint: 'SOIC8_shapes', shapes: [
    { kind: 'box', name: 'Body', at: [0, 0, 0.1], size: [3.9, 4.9, 1.5] },
    { kind: 'lead', name: 'L1', pad: '1', snap: true }, // default: over its pad
    { kind: 'lead', name: 'L2', pad: '2', from: [-3, toMm(fp.pads.find((p) => p.number === '2').at[1]), 0.8], snap: true }, // outside
    { kind: 'lead', name: 'L3', pad: '3', from: [0, toMm(fp.pads.find((p) => p.number === '3').at[1]), 0.8], snap: true }, // inside
  ] });
  assert.deepEqual(lead('L1').from.map(toMm), [-1.95, toMm(pad1.at[1]), 0.6], 'on the side over the pad, a third up');
  assert.deepEqual(lead('L2').from.map(toMm).slice(0, 1), [-1.95]);
  assert.equal(toMm(lead('L2').from[2]), 0.8);
  assert.equal(toMm(lead('L3').from[0]), -1.95, 'out the side facing the pad');
  // a cylinder (its bounding box) and an extrusion by its bounding box
  await f.run('set_footprint_model', { footprint: 'SOIC8_shapes', shapes: [
    { kind: 'cylinder', name: 'Can', at: [0, 0, 0], r: 1.5, h: 2 },
    { kind: 'lead', name: 'L1', pad: '1', snap: true },
  ] });
  assert.equal(toMm(lead('L1').from[0]), -1.5);
  await f.run('set_footprint_model', { footprint: 'SOIC8_shapes', shapes: [
    { kind: 'extrude', name: 'Ext', outline: [[-1, -2], [1, -2], [1, 2], [-1, 2]], h: 1 },
    { kind: 'lead', name: 'L1', pad: '1', from: [-3, -1.905, 0.5] },
  ] });
  const r = await f.run('edit_model_shapes', { footprint: 'SOIC8_shapes', change: [{ shape: 'L1', snap: true }] });
  assert.deepEqual(lead('L1').from.map(toMm), [-1, -1.905, 0.5]);
  assert.match(r.snapped[0], /^L1 from \[-1, -1.905, 0.5\]/);
  // a lead snapped with no body
  assert.match((await f.tryRun('set_footprint_model', { footprint: 'SOIC8_shapes', shapes: [{ kind: 'lead', pad: '1', snap: true }] })).error, /no body to snap it to/);
});

// #155: shapes that float, leads that don't start on a body, a body off its outline, and fit_body
test('model checks: a floating box, a lead off the body, a shell past the fab; fit_body fixes it', async () => {
  const f = setup();
  const fp = await shapesFp(f);
  await f.run('set_footprint_outline', { footprint: 'SOIC8_shapes', body: { size: [3.9, 4.9] } });
  const pad = (n) => fp.pads.find((p) => p.number === n).at.map(toMm);
  const body = { kind: 'box', name: 'Body', at: [0, 0, 0], size: [3.9, 4.9, 1.5] };
  const lead = (n, from) => ({ kind: 'lead', name: `L${n}`, pad: n, from });
  let r = await f.run('set_footprint_model', { footprint: 'SOIC8_shapes', shapes: [body, { kind: 'box', name: 'Stake', at: [0, 0, 3], size: [0.5, 0.5, 0.5] }, { kind: 'box', name: 'Cap', at: [0, 0, 1.5], size: [1, 1, 0.3] }, lead('1', [-1.95, pad('1')[1], 0.6]), lead('2', [-2.3, pad('2')[1], 0.6])] });
  assert.deepEqual(r.problems.filter((t) => /floating|start/.test(t)), ['Stake: floating: it touches nothing that reaches the board', 'L2: its start (from) isn\'t on a body'], 'the cap sits on the body; lead 1 starts on it');
  assert.deepEqual(r.problems.filter((t) => /outline/.test(t)), []);
  // a shell 0.6 mm too wide on the right
  r = await f.run('set_footprint_model', { footprint: 'SOIC8_shapes', shapes: [{ ...body, name: 'Shell', at: [0.3, 0, 0], size: [4.5, 4.9, 1.5] }] });
  assert.ok(r.problems.includes('Shell reaches 0.6 mm past the body outline on the right'), JSON.stringify(r.problems));
  r = await f.run('set_footprint_model', { footprint: 'SOIC8_shapes', shapes: [{ ...body, at: [0, 0, 0], size: [3, 4, 1.5] }] });
  assert.ok(r.problems.some((t) => /The model stops 0\.45 mm short of the body outline on the left \(Body reaches furthest\)/.test(t)), JSON.stringify(r.problems));
  // fit_body: the box takes the outline's size and centre, its height stays
  r = await f.run('edit_model_shapes', { footprint: 'SOIC8_shapes', fit_body: 'Body' });
  const b = fp.model.shapes[0];
  assert.deepEqual([b.at, b.size].map((v) => v.map(toMm)), [[0, 0, 0], [3.9, 4.9, 1.5]]);
  assert.deepEqual(r.problems.filter((t) => /outline/.test(t)), []);
  r = await f.run('set_footprint_model', { footprint: 'SOIC8_shapes', shapes: [{ ...body, size: [9, 9, 1], rot: [0, 0, 90] }], fit_body: 'body' });
  assert.deepEqual(fp.model.shapes[0].size.map(toMm), [4.9, 3.9, 1], 'a box turned 90° gets the sizes the other way round');
  assert.match((await f.tryRun('set_footprint_model', { footprint: 'SOIC8_shapes', shapes: [{ kind: 'cylinder', name: 'Can', at: [0, 0, 0], r: 1, h: 1 }], fit_body: 'Can' })).error, /Can is a cylinder: only a box/);
  assert.match((await f.tryRun('set_footprint_model', { footprint: 'SOIC8_shapes', shapes: [body], fit_body: 'Lid' })).error, /no shape Lid\. The shapes: Body/);
});
