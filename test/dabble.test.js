// DabbleCAD designs and 3D model files (ADR-0016): a Footprint's model and the populated Board go
// to DabbleCAD as .dabble designs (boxes and cylinders as DabbleCAD shapes); designs, 3MF, GLB and
// STL come back as a Footprint's mesh model, which the file then carries.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUILTIN_LIBRARIES } from '../src/renderer/library/starter.js';
import { modelMesh, meshBounds, meshModel, meshStats } from '../src/renderer/library/models.js';
import { footprintDabble, boardDabble, readDabble } from '../src/renderer/io/dabble.js';
import { readModelFile, readStl, read3mf, readGlb } from '../src/renderer/io/mesh3d.js';
import { makeZip } from '../src/renderer/core/zip.js';
import { newProject, serialize, deserialize } from '../src/renderer/core/project.js';
import { History } from '../src/renderer/core/history.js';
import { runTool } from '../src/renderer/agent/core.js';
import { AGENT_TOOLS } from '../src/renderer/agent/index.js';

const fps = BUILTIN_LIBRARIES.flatMap((l) => Object.values(l.footprints || {}));
const fpWith = (gen) => fps.find((f) => f.model?.generator === gen);
const bounds = (positions) => meshBounds([{ positions: Array.from(positions) }]);
const near = (a, b, tol = 0.01) => a.min.every((v, i) => Math.abs(v - b.min[i]) <= tol) && a.max.every((v, i) => Math.abs(v - b.max[i]) <= tol);

test('a Footprint\'s model goes to DabbleCAD shape by shape and comes back where it was', () => {
  for (const gen of ['soic', 'axial', 'led5', 'to220', 'radial']) {
    const fp = fpWith(gen);
    for (const placement of [null, { offset: [1e6, -2e6, 0.5e6], rotate: [0, 0, 90], scale: 2 }]) {
      const model = placement ? { ...fp.model, placement } : fp.model;
      const want = modelMesh(fp, model);
      const d = JSON.parse(footprintDabble({ ...fp, model }));
      assert.equal(d.app, 'DabbleCAD');
      const kinds = d.nodes.filter((n) => n.type === 'shape').map((n) => n.kind);
      assert.ok(kinds.includes('box') || kinds.includes('cylinder'), `${gen}: DabbleCAD shapes, not only meshes`);
      const back = readDabble(JSON.stringify(d)).parts;
      assert.equal(back.length, want.length, `${gen}: one part a shape, the reference left out`);
      back.forEach((p, i) => assert.ok(near(bounds(p.positions), meshBounds([want[i]])), `${gen} ${p.name}${placement ? ' placed' : ''}`));
    }
  }
  // the reference: the board under it and the pads, marked and locked
  const d = JSON.parse(footprintDabble(fpWith('soic')));
  const ref = d.nodes.at(-1);
  assert.equal(ref.electrocad, 'reference');
  assert.deepEqual(ref.children.map((c) => c.name), ['Board (reference)', 'Pads (reference)']);
  assert.ok(ref.locked);
});

test('reading a design: groups and colours as DabbleCAD draws them; what it can\'t rebuild is refused', () => {
  const box = (color, x, extra = {}) => ({ type: 'shape', kind: 'box', params: { radius: 0 }, color, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0.5, 0, x, 0, 0, 1], ...extra });
  const design = (nodes) => JSON.stringify({ app: 'DabbleCAD', version: 1, name: 'Test', nodes, meshes: {} });
  // a union group is one colour (its own); a bundle keeps each part's
  const r = readDabble(design([{ type: 'group', mode: 'union', color: '#00ff00', matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 5, 1], children: [box('#ff0000', 0), box('#0000ff', 30)] }]));
  assert.deepEqual(r.parts.map((p) => p.color), ['#00ff00', '#00ff00']);
  assert.deepEqual(bounds(r.parts[1].positions), { min: [20, -10, 5], max: [40, 10, 15] });
  assert.deepEqual(readDabble(design([{ type: 'group', mode: 'bundle', multicolor: true, color: '#00ff00', matrix: null, children: [box('#ff0000', 0), box('#0000ff', 30)] }])).parts.map((p) => p.color), ['#ff0000', '#0000ff']);
  // a bundle's parts carry its name (a board's parts are groups named by Reference)
  assert.deepEqual(readDabble(design([{ type: 'group', mode: 'bundle', name: 'R1', multicolor: true, matrix: null, children: [{ ...box('#ff0000', 0), name: 'Body' }] }])).parts.map((p) => p.name), ['R1: Body']);
  // a rounded box comes in rounded (#149): still its box, more triangles; a hole on its own cuts nothing
  const round = readDabble(design([box('#ff0000', 0, { params: { radius: 2 } })]));
  assert.deepEqual(round.notes, []);
  assert.ok(near(bounds(round.parts[0].positions), { min: [-10, -10, 0], max: [10, 10, 10] }) && round.parts[0].positions.length > 36 * 3);
  assert.match(readDabble(design([box('#ff0000', 0), box('#ff0000', 0, { hole: true })])).notes.join(), /holes not in a group/);
  assert.throws(() => readDabble(design([box('#ff0000', 0), { type: 'shape', kind: 'cone', matrix: null }])), /uses cones, which only DabbleCAD can build.*export it as 3MF/);
  assert.throws(() => readDabble('{"app":"Other"}'), /isn't a DabbleCAD design/);
  assert.throws(() => readDabble(design([box('#ff0000', 0, { hidden: true })])), /nothing to import/);
});

async function placedBoard() {
  let project = newProject('Box me');
  const history = new History(() => project, (p) => { project = p; });
  const ctx = { project: () => project, edit: (l, fn) => history.transact(l, fn), libraries: () => BUILTIN_LIBRARIES };
  const run = async (n, i) => { const x = await runTool(ctx, n, i, AGENT_TOOLS); if (!x.ok) throw new Error(x.error); return x.result; };
  await run('place_component', { part: 'Resistor' });
  await run('place_component', { part: 'Capacitor' });
  await run('connect_pins', { net: 'VCC', pins: ['R1.1', 'C1.1'] });
  await run('update_board', {});
  await run('set_outline', { width: 30, height: 20, at: [0, 0] });
  await run('place_footprint', { ref: 'R1', at: [10, 10] });
  await run('place_footprint', { ref: 'C1', at: [20, 10], side: 'bottom' });
  return project;
}

test('the populated Board goes to DabbleCAD on the workplane, a named group per part', async () => {
  const project = await placedBoard();
  const d = JSON.parse(boardDabble(project));
  assert.deepEqual(d.nodes.map((n) => n.name).sort(), ['Board', 'C1', 'R1']);
  assert.equal(d.nodes[0].name, 'Board');
  const parts = readDabble(JSON.stringify(d)).parts;
  const board = bounds(parts[0].positions);
  assert.deepEqual(board.min.map((v) => +v.toFixed(3)), [0, -20, 0], 'its bottom face on the workplane');
  assert.deepEqual(board.max.map((v) => +v.toFixed(3)), [30, 0, 1.6]);
  const of = (name) => bounds(readDabble(JSON.stringify({ ...d, nodes: d.nodes.filter((n) => n.name === name) })).parts.flatMap((p) => Array.from(p.positions)));
  const r1 = of('R1'), c1 = of('C1');
  assert.ok(r1.min[2] >= 1.6 - 1e-3 && Math.abs((r1.min[0] + r1.max[0]) / 2 - 10) < 0.5, 'R1 on top, where it is');
  assert.ok(c1.max[2] <= 1e-3 && Math.abs((c1.min[0] + c1.max[0]) / 2 - 20) < 0.5, 'C1 under the board');
});

// ---------------------------------------------------------------- model files

const tri = [0, 0, 0, 10, 0, 0, 0, 5, 2];
function binaryStl(t) {
  const b = new Uint8Array(84 + 50 * (t.length / 9)), dv = new DataView(b.buffer);
  dv.setUint32(80, t.length / 9, true);
  t.forEach((v, i) => dv.setFloat32(84 + Math.floor(i / 9) * 50 + 12 + (i % 9) * 4, v, true));
  return b;
}

test('STL, binary and text, in millimetres', async () => {
  assert.deepEqual(Array.from(readStl(binaryStl(tri)).parts[0].positions), tri);
  const text = new TextEncoder().encode('solid x\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 10 0 0\nvertex 0 5 2\nendloop\nendfacet\nendsolid x\n');
  assert.deepEqual(Array.from(readStl(text).parts[0].positions), tri);
  const r = await readModelFile('Body.stl', binaryStl(tri));
  assert.equal(r.name, 'Body');
  await assert.rejects(readModelFile('x.step', new Uint8Array(4)), /can't read \.step/);
});

test('3MF as DabbleCAD writes it: a part per object colour, components moved, its unit', async () => {
  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="inch" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02"><resources>
<basematerials id="1"><base name="Red" displaycolor="#FF0000FF"/><base name="Blue" displaycolor="#0000FF"/></basematerials>
<m:colorgroup id="5"><m:color color="#00FF00FF"/></m:colorgroup>
<object id="2" name="Lens" type="model" pid="1" pindex="1"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="1"/></vertices>
<triangles><triangle v1="0" v2="1" v3="2"/><triangle v1="0" v2="2" v3="1" pid="5" p1="0"/></triangles></mesh></object>
<object id="3" name="Assembly" type="model"><components><component objectid="2" transform="1 0 0 0 1 0 0 0 1 2 0 0"/></components></object>
</resources><build><item objectid="3" transform="1 0 0 0 1 0 0 0 1 0 0 1"/></build></model>`;
  const zip = makeZip([{ name: '3D/3dmodel.model', text: model }]);
  const r = await read3mf(zip);
  assert.deepEqual(r.parts.map((p) => [p.name, p.color]), [['Lens', '#0000ff'], ['Lens', '#00ff00']]);
  const b = bounds(r.parts[0].positions);
  assert.deepEqual([...b.min, ...b.max].map((v) => +v.toFixed(3)), [50.8, 0, 25.4, 76.2, 25.4, 50.8], 'inches, moved by the component and the item');
});

function glb(json, bin) {
  const enc = new TextEncoder().encode(JSON.stringify(json));
  const jl = Math.ceil(enc.length / 4) * 4, bl = Math.ceil(bin.length / 4) * 4;
  const out = new Uint8Array(12 + 8 + jl + 8 + bl), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.length, true);
  dv.setUint32(12, jl, true); dv.setUint32(16, 0x4e4f534a, true); out.fill(0x20, 20, 20 + jl); out.set(enc, 20);
  dv.setUint32(20 + jl, bl, true); dv.setUint32(24 + jl, 0x004e4942, true); out.set(bin, 28 + jl);
  return out;
}

test('GLB: metres with Y up become millimetres with Z up; a part per material', () => {
  const pos = new Float32Array([0, 0, 0, 0.01, 0, 0, 0, 0.002, -0.005]); // 10 mm along x, 2 mm up, 5 mm away
  const idx = new Uint16Array([0, 1, 2, 0]);
  const bin = new Uint8Array(pos.byteLength + idx.byteLength);
  bin.set(new Uint8Array(pos.buffer), 0); bin.set(new Uint8Array(idx.buffer), pos.byteLength);
  const json = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }],
    nodes: [{ name: 'Root', children: [1] }, { name: 'Cap', mesh: 0, translation: [0.001, 0, 0] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 0.2158605, 0, 1] } }],
    buffers: [{ byteLength: bin.length }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: pos.byteLength }, { buffer: 0, byteOffset: pos.byteLength, byteLength: 6 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }, { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' }],
  };
  const r = readGlb(glb(json, bin));
  assert.deepEqual(r.parts.map((p) => [p.name, p.color]), [['Cap', '#ff8000']]);
  const b = bounds(r.parts[0].positions);
  assert.deepEqual([...b.min, ...b.max].map((v) => +v.toFixed(3)), [1, 0, 0, 11, 5, 2]);
  // vertex colours with no base colour: glTF's default is white, so the colours show as they are
  const col = new Float32Array([1, 0.2158605, 0, 1, 0.2158605, 0, 1, 0.2158605, 0]);
  const bin2 = new Uint8Array(bin.length + col.byteLength); bin2.set(bin); bin2.set(new Uint8Array(col.buffer), bin.length);
  const json2 = { ...json, materials: [{ pbrMetallicRoughness: { metallicFactor: 0 } }], buffers: [{ byteLength: bin2.length }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, COLOR_0: 2 }, indices: 1, material: 0 }] }],
    bufferViews: [...json.bufferViews, { buffer: 0, byteOffset: bin.length, byteLength: col.byteLength }],
    accessors: [...json.accessors, { bufferView: 2, componentType: 5126, count: 3, type: 'VEC3' }] };
  assert.deepEqual(readGlb(glb(json2, bin2)).parts.map((p) => p.color), ['#ff8000']);
  assert.throws(() => readGlb(glb({ ...json, extensionsRequired: ['KHR_draco_mesh_compression'] }, bin)), /compressed/);
});

test('an imported model is kept in the Footprint: the project file carries it', async () => {
  const project = await placedBoard();
  const { parts } = readDabble(footprintDabble(fpWith('soic')));
  const m = meshModel(parts, { offset: [0, 0, 0], rotate: [0, 0, 45], scale: 1 });
  assert.equal(meshStats(m).parts, parts.length);
  const key = Object.keys(project.footprints)[0];
  project.footprints[key].footprint.model = m;
  const back = deserialize(serialize(project));
  const fp = back.footprints[key].footprint;
  assert.deepEqual(fp.model, m);
  assert.equal(modelMesh(fp, fp.model).length, parts.length);
  // and the Board's export takes it as it is
  assert.ok(JSON.parse(boardDabble(back)).nodes.some((n) => n.children?.some((c) => c.kind === 'mesh')));
});

test('DabbleCAD numbers the objects it exports (Body_1, Lead 1_2): the numbers are dropped', async () => {
  const obj = (id, name) => `<object id="${id}" name="${name}" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="1"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object>`;
  const model = `<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>${obj(1, 'Body_1')}${obj(2, 'Lead 1_2')}</resources><build><item objectid="1"/><item objectid="2"/></build></model>`;
  const r = await readModelFile('soic.3mf', makeZip([{ name: '3D/3dmodel.model', text: model }]));
  assert.deepEqual(r.parts.map((p) => p.name), ['Body', 'Lead 1']);
  assert.equal(r.name, 'soic');
});

test('DabbleCAD\'s own 3MF and GLB of an SOIC (exported from the design ElectroCAD wrote) read back the same', async () => {
  const fs = await import('node:fs');
  for (const f of ['soic.3mf', 'soic.glb']) {
    const r = await readModelFile(f, new Uint8Array(fs.readFileSync(new URL(`./fixtures/dabble/${f}`, import.meta.url))));
    assert.deepEqual(r.parts.map((p) => p.name), ['Body', ...Array.from({ length: 8 }, (_, i) => `Lead ${i + 1}`), 'Pin 1 mark'].slice(0, r.parts.length), f);
    assert.equal(r.parts.length, 10, f);
    assert.deepEqual([...new Set(r.parts.map((p) => p.color))].slice(0, 2), ['#262626', '#c9ccd1'], f);
    const b = meshBounds(r.parts);
    assert.deepEqual([...b.min, ...b.max].map((v) => Math.round(v * 100) / 100 + 0), [-2.47, -2.45, 0, 2.47, 2.45, 1.62], f); // DabbleCAD's own bounds
  }
});
