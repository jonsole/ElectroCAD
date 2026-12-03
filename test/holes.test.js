// Holes, extrusions along any axis, rounded boxes and outline presets (#149). A USB-C-like shell (a
// stadium tube along y) with its opening cut out: its bounds stay the shell's, the cut adds the
// opening's walls, and its volume is the shell less the opening. The hole kernel (manifold-3d) is
// loaded only when a model has a hole: before it loads, holes cut nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import Module from 'manifold-3d';
import { modelMesh, shapeMesh, meshBounds, holeMeshes, checkModel, roundedOutline, stadiumOutline, roundedBoxMesh } from '../src/renderer/library/models.js';
import { holeKernel, loadHoleKernel, cutHoles } from '../src/renderer/library/holes.js';
import { footprintDabble, readDabble } from '../src/renderer/io/dabble.js';
import { readModelFile } from '../src/renderer/io/mesh3d.js';
import { newProject } from '../src/renderer/core/project.js';
import { History } from '../src/renderer/core/history.js';
import { BUILTIN_LIBRARIES } from '../src/renderer/library/starter.js';
import { bindLibrary } from '../src/renderer/core/parts.js';
import { runTool } from '../src/renderer/agent/core.js';
import { AGENT_TOOLS } from '../src/renderer/agent/index.js';

const MM = 1e6, fp = { name: 'USB-C-like', pads: [] };
const tris = (p) => p.positions.length / 9;
const near = (a, b, tol = 0.011) => a.min.every((v, i) => Math.abs(v - b.min[i]) <= tol) && a.max.every((v, i) => Math.abs(v - b.max[i]) <= tol);
// the shell: 8.94 × 3.26 mm outside, 7.35 mm deep (y from -3.6), its opening 8.34 × 2.56 and 7 mm deep from the front
const SHELL = { id: 'shell', name: 'Shell', kind: 'extrude', material: 'tin', axis: 'y', at: [0, -3.6 * MM, 0], h: 7.35 * MM, outline: stadiumOutline([0, 1.63 * MM], [8.94 * MM, 3.26 * MM]) };
const OPENING = { id: 'open', name: 'Opening', kind: 'extrude', material: 'tin', hole: true, axis: 'y', at: [0, -4 * MM, 0], h: 7 * MM, outline: stadiumOutline([0, 1.63 * MM], [8.34 * MM, 2.56 * MM]) };
const usbc = { source: 'shapes', shapes: [SHELL, OPENING] };
const stadiumArea = (w, h) => (w - h) * h + Math.PI * (h / 2) ** 2;

let api;
function volume(positions) {
  const m = new api.Mesh({ numProp: 3, vertProperties: Float32Array.from(positions), triVerts: Uint32Array.from({ length: positions.length / 3 }, (_, i) => i) });
  m.merge();
  const s = new api.Manifold(m);
  try { assert.equal(s.status(), 'NoError', 'a closed solid'); return s.volume(); } finally { s.delete(); }
}

test('before the kernel has loaded, holes cut nothing (and are left out)', () => {
  assert.equal(holeKernel(), null);
  const parts = modelMesh(fp, usbc);
  assert.equal(parts.length, 1, 'the hole isn\'t drawn');
  assert.equal(tris(parts[0]), tris(shapeMesh(fp, SHELL)), 'the shell, uncut');
});

test('the kernel loads on demand', async () => {
  const k = await loadHoleKernel();
  assert.ok(k && holeKernel() === k);
  api = await Module(); api.setup();
});

test('a USB-C-like shell with its opening cut out: bounds, triangles, volume', () => {
  const whole = shapeMesh(fp, SHELL), [cut] = modelMesh(fp, usbc);
  // the shell: a stadium (two 16-step half circles and two sides) along y from -3.6 to 3.75 mm
  assert.ok(near(meshBounds([whole]), { min: [-4.47, -3.75, 0], max: [4.47, 3.6, 3.26] }));
  assert.ok(near(meshBounds([cut]), meshBounds([whole])), 'cutting keeps the outside');
  assert.equal(cut.shapeId, 'shell');
  assert.equal(cut.material, 'tin');
  assert.ok(tris(cut) > tris(whole) * 1.8 && tris(cut) < tris(whole) * 3, `the opening's walls and floor are added: ${tris(whole)} -> ${tris(cut)}`);
  const v = volume(cut.positions), outside = stadiumArea(8.94, 3.26) * 7.35, opening = stadiumArea(8.34, 2.56) * (7 - 0.4);
  assert.ok(Math.abs(v - (outside - opening)) < 0.02 * outside, `volume ${v} ≈ ${outside - opening}`);
  // cutting again is the same (cached) and the placement doesn't move the cache
  const moved = modelMesh(fp, { ...usbc, placement: { offset: [MM, 0, 0], rotate: [0, 0, 0], scale: 1 } })[0];
  assert.equal(tris(moved), tris(cut));
  assert.ok(near(meshBounds([moved]), { min: [-3.47, -3.75, 0], max: [5.47, 3.6, 3.26] }));
  assert.ok(near(meshBounds(modelMesh(fp, usbc)), meshBounds([whole])), 'the cached cut wasn\'t moved');
  // a hole reaching nothing changes nothing; holes are shown in the Model card as ghosts
  const off = { ...OPENING, outline: stadiumOutline([20 * MM, 1.63 * MM], [8.34 * MM, 2.56 * MM]) };
  assert.equal(tris(modelMesh(fp, { source: 'shapes', shapes: [SHELL, off] })[0]), tris(whole));
  assert.deepEqual(holeMeshes(fp, usbc).map((p) => [p.shapeId, p.hole, p.clear]), [['open', true, true]]);
  assert.deepEqual(checkModel(fp, usbc).filter((p) => p.shapeId === 'open'), [], 'holes aren\'t checked as bodies');
});

test('cutHoles leaves a part that isn\'t a closed solid as it is', () => {
  const flat = { positions: [0, 0, 0, 1, 0, 0, 0, 1, 0] };
  assert.equal(cutHoles([flat], [shapeMesh(fp, OPENING).positions])[0], flat);
});

test('rounded boxes: upright edges, all edges, and a sphere', () => {
  const box = (extra) => shapeMesh(fp, { id: 'b', kind: 'box', material: 'tin', at: [0, 0, 0], size: [9 * MM, 3.2 * MM, 7 * MM], ...extra });
  assert.equal(tris(box({})), 12);
  const upright = box({ radius: 1 * MM }), all = box({ radius: 1.6 * MM, edgeRadius: 0.3 * MM });
  for (const b of [upright, all]) assert.ok(near(meshBounds([b]), { min: [-4.5, -1.6, 0], max: [4.5, 1.6, 7] }));
  assert.equal(tris(upright), 2 * 32 + 2 * 32, 'sides between two rings of 32 points (8 a corner), and their caps');
  assert.ok(tris(all) > tris(upright) * 5);
  assert.ok(Math.abs(volume(upright.positions) - (9 * 3.2 - (4 - Math.PI)) * 7) < 0.3, 'four rounded corners of radius 1 (each 7 straight steps)');
  assert.ok(volume(all.positions) < volume(upright.positions));
  const ball = roundedBoxMesh(1, 1, 2, 1, 1);
  assert.ok(Math.abs(volume(ball) - (4 / 3) * Math.PI) < 0.15, 'a box rounded to half its size is a ball');
  // turned, it stays rounded
  assert.ok(near(meshBounds([box({ radius: MM, rot: [0, 0, 90] })]), { min: [-1.6, -4.5, 0], max: [1.6, 4.5, 7] }));
});

test('extrusions along x, y and z, and the outline presets', () => {
  const o = stadiumOutline([0, 2 * MM], [4 * MM, 2 * MM]);
  assert.equal(o.steps.filter((s) => s.mid).length, 4, 'four quarter arcs');
  assert.equal(o.steps.length, 6, 'and two straight sides (the ends have none)');
  const ex = (axis, at) => meshBounds([shapeMesh(fp, { id: 'e', kind: 'extrude', material: 'tin', axis, at, h: 3 * MM, outline: o })]);
  // z: [x, y] from z = at[2]; y: [x, z] from y = at[1]; x: [y, z] from x = at[0] (footprint y is down, the mesh's up)
  assert.ok(near(ex('z', [0, 0, MM]), { min: [-2, -3, 1], max: [2, -1, 4] }));
  assert.ok(near(ex('y', [0, MM, 0]), { min: [-2, -4, 1], max: [2, -1, 3] }));
  assert.ok(near(ex('x', [MM, 0, 0]), { min: [1, -2, 1], max: [4, 2, 3] }));
  for (const axis of ['x', 'y', 'z']) assert.ok(Math.abs(volume(shapeMesh(fp, { id: 'e', kind: 'extrude', material: 'tin', axis, at: [0, 0, 0], h: 2 * MM, outline: o }).positions) - 2 * stadiumArea(4, 2)) < 0.05, `${axis}: outward faces`);
  const sq = roundedOutline([0, 0], [4 * MM, 2 * MM], 0);
  assert.deepEqual([sq.start, ...sq.steps.map((s) => s.to)], [[-2e6, -1e6], [2e6, -1e6], [2e6, 1e6], [-2e6, 1e6], [-2e6, -1e6]]);
  assert.equal(roundedOutline([0, 0], [4 * MM, 2 * MM], 0.5 * MM).steps.length, 8);
});

test('DabbleCAD round trip: holes as DabbleCAD holes, rounded boxes with its radius', async () => {
  const model = { source: 'shapes', shapes: [SHELL, OPENING, { id: 'cap', name: 'Cap', kind: 'box', material: 'plastic-black', at: [10 * MM, 0, 0], size: [2 * MM, 2 * MM, 2 * MM], edgeRadius: 0.5 * MM }] };
  const d = JSON.parse(footprintDabble({ ...fp, model }));
  const group = d.nodes.find((n) => n.type === 'group' && n.name === 'Shell');
  assert.equal(group.mode, 'union');
  assert.deepEqual(group.children.map((c) => c.hole), [false, true], 'the shell and a copy of its opening');
  const cap = d.nodes.find((n) => n.name === 'Cap');
  assert.equal(cap.kind, 'box');
  assert.equal(cap.params.radius, 5, '0.5 mm on a 2 mm box is 5 on DabbleCAD\'s 20 mm one');
  const back = (await readModelFile('usbc.dabble', new TextEncoder().encode(JSON.stringify(d)))).parts;
  const want = modelMesh(fp, model);
  assert.equal(back.length, 2);
  back.forEach((p, i) => assert.ok(near(meshBounds([{ positions: Array.from(p.positions) }]), meshBounds([want[i]])), p.name));
  assert.ok(Math.abs(volume(back[0].positions) - volume(want[0].positions)) < 0.01, 'the opening is cut out again');
  assert.ok(Math.abs(volume(back[1].positions) - volume(want[1].positions)) < 0.01, 'the cap is as round');
  // a box rounded only on its upright edges has no DabbleCAD box: it goes as a mesh
  const tab = JSON.parse(footprintDabble({ ...fp, model: { source: 'shapes', shapes: [{ id: 't', name: 'Tab', kind: 'box', material: 'tin', at: [0, 0, 0], size: [2 * MM, 1 * MM, 0.2 * MM], radius: 0.3 * MM }] } }));
  assert.equal(tab.nodes[0].kind, 'mesh');
  // a hole that reaches nothing goes as a lone hole, and comes back left out
  const lone = JSON.parse(footprintDabble({ ...fp, model: { source: 'shapes', shapes: [SHELL, { ...OPENING, outline: stadiumOutline([20 * MM, 1.63 * MM], [8.34 * MM, 2.56 * MM]) }] } }));
  assert.deepEqual(lone.nodes.filter((n) => n.type === 'shape' && n.electrocad !== 'reference').map((n) => n.hole), [false, true]);
  assert.match(readDabble(JSON.stringify(lone)).notes.join(), /holes not in a group/);
});

test('the AI builds with holes, axes, rounded boxes and profiles, and reads them back', async () => {
  let project = newProject('AI holes');
  const history = new History(() => project, (p) => { project = p; });
  const mine = [];
  const ctx = { project: () => project, edit: (l, fn) => history.transact(l, fn), libraries: () => [...BUILTIN_LIBRARIES, ...mine], saveLibrary: async (lib) => { if (!mine.includes(lib)) mine.push(lib); bindLibrary(lib); } };
  const run = async (name, input) => { const r = await runTool(ctx, name, input, AGENT_TOOLS); if (!r.ok) throw new Error(r.error); return r.result; };
  const tryRun = (name, input) => runTool(ctx, name, input, AGENT_TOOLS);
  await run('create_footprint', { kind: 'soic', n: 8, name: 'Shell_Test' });
  const set = await run('set_footprint_model', { footprint: 'Shell_Test', shapes: [
    { kind: 'extrude', name: 'Shell', material: 'tin', axis: 'y', at: [0, -3.6, 0], h: 7.35, profile: { shape: 'stadium', size: [8.94, 3.26], centre: [0, 1.63] } },
    { kind: 'extrude', name: 'Opening', material: 'tin', hole: true, axis: 'y', at: [0, -4, 0], h: 7, profile: { shape: 'stadium', size: [8.34, 2.56], centre: [0, 1.63] } },
    { kind: 'box', name: 'Cap', at: [0, 0, 3.3], size: [2, 2, 1], radius: 0.4, edgeRadius: 0.2 },
  ] });
  assert.deepEqual(set.extent.y, [-3.6, 3.75], 'the shell along y');
  assert.equal(set.height, 4.3);
  const fp2 = mine[0].footprints[Object.keys(mine[0].footprints).find((k) => mine[0].footprints[k].name === 'Shell_Test')];
  const [shell, opening, capS] = fp2.model.shapes;
  assert.equal(shell.axis, 'y');
  assert.deepEqual(shell.at, [0, -3.6e6, 0]);
  assert.equal(shell.outline.steps.filter((s) => s.mid).length, 4);
  assert.equal(opening.hole, true);
  assert.deepEqual([capS.radius, capS.edgeRadius], [0.4e6, 0.2e6]);
  const got = await run('get_footprint_model', { footprint: 'Shell_Test' });
  const gs = got.model.shapes;
  assert.equal(gs[1].hole, true);
  assert.equal(gs[2].radius, 0.4);
  assert.ok(gs[0].outline.some((p) => p.length === 4), 'arcs read back as [a, b, through a, through b]');
  // a round trip through the AI keeps the arcs; moving an extrusion along y moves its start
  const ed = await run('edit_model_shapes', { footprint: 'Shell_Test', change: [{ shape: 'Shell', move: [1, 0.5, 0.2] }, { shape: 'Cap', edgeRadius: 0 }] });
  assert.deepEqual(ed.changed, ['Shell', 'Cap']);
  const [s2, , c2] = fp2.model.shapes.length ? mine[0].footprints[Object.keys(mine[0].footprints).find((k) => mine[0].footprints[k].name === 'Shell_Test')].model.shapes : [];
  assert.deepEqual(s2.at, [0, -3.1e6, 0]);
  assert.deepEqual(s2.outline.start, [shell.outline.start[0] + 1e6, shell.outline.start[1] + 0.2e6]);
  assert.equal(s2.outline.steps.filter((s) => s.mid).length, 4);
  assert.equal(c2.edgeRadius, undefined);
  assert.match((await tryRun('set_footprint_model', { footprint: 'Shell_Test', shapes: [{ kind: 'extrude', h: 1, profile: { shape: 'rounded', size: [2, 1] } }] })).error, /rounded profile needs r/);
  assert.match((await tryRun('set_footprint_model', { footprint: 'Shell_Test', shapes: [{ kind: 'extrude', h: 1, outline: [[0, 0], [1, 0, 2]] }] })).error, /point 2 has 3 numbers/);
});
