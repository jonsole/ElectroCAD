// Footprint 3D models (#110): generators fit the built-in Footprints (leads on their pads), shapes
// become meshes of the right size, leads follow their pads, and models are saved in the format.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allFootprints } from '../src/renderer/library/footprints.js';
import { fitFamilies, generatedModel, modelMesh, meshBounds, checkModel, shapeMesh, toShapesModel, newShape, leadPath, GENERATORS3D, modelShapes, triangulate, footprintBoardMesh, leadSection, filletPath, padOutline, silkMesh } from '../src/renderer/library/models.js';
import { BUILTIN_LIBRARIES } from '../src/renderer/library/starter.js';
import { newProject, addFootprint, serialize, deserialize } from '../src/renderer/core/project.js';

const MM = 1e6;
const fp = (name) => allFootprints().find((f) => f.name === name);
const tris = (parts) => parts.reduce((a, p) => a + p.positions.length / 9, 0);

test('each family is offered first for its kind of Footprint, and its leads land on their pads', () => {
  const cases = [['R_0603_1608Metric', 'chip'], ['SOIC-8_3.9x4.9mm_P1.27mm', 'soic'], ['DIP-8_W7.62mm', 'dip'], ['SOT-23', 'sot23'], ['SOT-23-5', 'sot23-5'],
    ['SOT-223-3_TabPin2', 'sot223'], ['QFN-16-1EP_3x3mm_P0.5mm_EP1.65x1.65mm', 'qfn'], ['PinHeader_2x05_P2.54mm_Vertical', 'header'],
    ['R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal', 'axial'], ['CP_Radial_D5.0mm_P2.00mm', 'radial'], ['LED_D5.0mm', 'led5']];
  for (const [name, family] of cases) {
    const f = fp(name);
    assert.equal(fitFamilies(f)[0], family, name);
    const m = generatedModel(f);
    assert.equal(m.generator, family);
    const parts = modelMesh(f, m);
    assert.ok(tris(parts) >= 12, `${name}: a mesh`);
    assert.deepEqual(checkModel(f, m).filter((p) => /pad/.test(p.text)), [], `${name}: every lead on its pad`);
    // every lead ends over its pad, on the board (SMD) or down through it (through-hole)
    for (const s of modelShapes(f, m).filter((x) => x.kind === 'lead')) {
      // (a number can be on more than one pad, a SOT-223's tab: the lead goes to the nearest)
      const end = leadPath(f, s).at(-1), pad = f.pads.filter((p) => p.number === s.pad).reduce((a, b) => (Math.hypot(b.at[0] - end[0] * MM, b.at[1] + end[1] * MM) < Math.hypot(a.at[0] - end[0] * MM, a.at[1] + end[1] * MM) ? b : a));
      assert.ok(Math.abs(end[0] * MM - pad.at[0]) < 1000 && Math.abs(-end[1] * MM - pad.at[1]) < 1000, `${name} lead ${s.pad}`);
      assert.ok(pad.drill ? end[2] < -1.6 : end[2] < 0.2, `${name} lead ${s.pad} height ${end[2]}`);
    }
  }
});

test('SMD bodies sit inside their courtyards, at package heights', () => {
  for (const name of ['R_0603_1608Metric', 'C_1206_3216Metric', 'SOIC-8_3.9x4.9mm_P1.27mm', 'SOT-23', 'QFN-16-1EP_3x3mm_P0.5mm_EP1.65x1.65mm']) {
    const f = fp(name), m = generatedModel(f);
    assert.deepEqual(checkModel(f, m), [], name);
    const top = meshBounds(modelMesh(f, m)).max[2];
    assert.ok(top > 0.2 && top < 2, `${name} is ${top} mm high`);
  }
  const soic = generatedModel(fp('SOIC-8_3.9x4.9mm_P1.27mm')).params;
  assert.ok(Math.abs(soic.length - 3.9 * MM) < 0.1 * MM && Math.abs(soic.width - 4.9 * MM) < 0.2 * MM, 'an SOIC-8 body is 3.9 × 4.9 mm');
  const axial = generatedModel(fp('R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal')).params;
  assert.deepEqual([axial.length, axial.diameter], [6.3 * MM, 2.5 * MM], 'sizes from the name');
});

test('generator parameters can be changed and the model follows', () => {
  const f = fp('SOIC-8_3.9x4.9mm_P1.27mm'), m = generatedModel(f);
  const h0 = meshBounds(modelMesh(f, m)).max[2];
  const taller = { ...m, params: { ...m.params, height: 3 * MM } };
  assert.ok(meshBounds(modelMesh(f, taller)).max[2] > h0 + 1);
  for (const g of Object.values(GENERATORS3D)) assert.ok(g.fields.length && g.name, g.id);
});

test('Convert to shapes keeps the same model, as editable shapes', () => {
  const f = fp('SOT-23'), m = generatedModel(f), s = toShapesModel(f, m);
  assert.equal(s.source, 'shapes');
  assert.equal(s.shapes.length, modelShapes(f, m).length);
  assert.deepEqual(meshBounds(modelMesh(f, s)), meshBounds(modelMesh(f, m)));
  assert.equal(new Set(s.shapes.map((x) => x.id)).size, s.shapes.length, 'fresh, distinct ids');
});

test('shapes as meshes: a box, a cylinder, an extrusion with an arc, in the mesh frame (mm, Y up)', () => {
  const f = fp('SOIC-8_3.9x4.9mm_P1.27mm');
  const box = shapeMesh(f, { id: 'b', kind: 'box', material: 'plastic-black', at: [MM, 2 * MM, 0], size: [2 * MM, 4 * MM, MM] });
  assert.equal(box.positions.length / 9, 12);
  assert.deepEqual(meshBounds([box]), { min: [0, -4, 0], max: [2, 0, 1] });
  const cyl = shapeMesh(f, { id: 'c', kind: 'cylinder', material: 'tin', at: [0, 0, 0], r: MM, h: 3 * MM, axis: 'x' });
  const cb = meshBounds([cyl]);
  assert.ok(Math.abs(cb.min[0]) < 1e-9 && Math.abs(cb.max[0] - 3) < 1e-9 && Math.abs(cb.max[2] - 1) < 1e-6, JSON.stringify(cb));
  const ex = shapeMesh(f, { id: 'e', kind: 'extrude', material: 'gold', at: [0, 0, MM], h: MM, outline: { start: [0, 0], steps: [{ to: [2 * MM, 0] }, { to: [2 * MM, 2 * MM], mid: [3 * MM, MM] }, { to: [0, 2 * MM] }, { to: [0, 0] }] } });
  const eb = meshBounds([ex]);
  assert.ok(Math.abs(eb.max[0] - 3) < 0.01 && eb.min[2] === 1 && eb.max[2] === 2, JSON.stringify(eb));
  assert.equal(triangulate([[0, 0], [2, 0], [2, 2], [1, 1], [0, 2]]).length, 3, 'a concave outline');
});

test('a lead follows its pad when the pad moves, and a lead whose pad has gone is flagged', () => {
  const f = structuredClone(fp('SOIC-8_3.9x4.9mm_P1.27mm'));
  const lead = { ...newShape(f, 'lead'), pad: '1' };
  const model = { source: 'shapes', shapes: [lead] };
  f.pads.find((p) => p.number === '1').at = [-5 * MM, -3 * MM];
  const end = leadPath(f, lead).at(-1);
  assert.ok(Math.abs(end[0] + 5) < 1e-9 && Math.abs(end[1] - 3) < 1e-9);
  f.pads = f.pads.filter((p) => p.number !== '1');
  assert.match(checkModel(f, model)[0].text, /no pad 1/);
});

test('a model reaching outside the courtyard is flagged; a placement moves the whole model', () => {
  const f = fp('R_0603_1608Metric');
  const big = { source: 'shapes', shapes: [{ ...newShape(f, 'box'), size: [10 * MM, MM, MM] }] };
  assert.match(checkModel(f, big)[0].text, /outside the courtyard/);
  const m = { ...generatedModel(f), placement: { offset: [0, 0, 2 * MM], rotate: [0, 0, 90], scale: 1 } };
  const a = meshBounds(modelMesh(f, generatedModel(f))), b = meshBounds(modelMesh(f, m));
  assert.ok(Math.abs(b.min[2] - (a.min[2] + 2)) < 1e-6, 'raised 2 mm');
  assert.ok(Math.abs((b.max[0] - b.min[0]) - (a.max[1] - a.min[1])) < 1e-6, 'turned a quarter');
});

test('a Footprint model is saved in the Native format and read back', () => {
  const p = newProject('M');
  const f = structuredClone(fp('SOIC-8_3.9x4.9mm_P1.27mm'));
  f.model = { ...toShapesModel(f, generatedModel(f)), placement: { offset: [0, 0, 0], rotate: [0, 0, 0], scale: 1 } };
  const g = structuredClone(fp('SOT-23'));
  g.model = generatedModel(g);
  addFootprint(p, 'test', f); addFootprint(p, 'test', g);
  const q = deserialize(serialize(p));
  assert.deepEqual(q.footprints['test/' + f.name].footprint.model, f.model);
  assert.deepEqual(q.footprints['test/' + g.name].footprint.model, g.model);
});

test('the board under a Footprint: a 1.6 mm slab, its pads (both sides for through-hole), drills and courtyard', () => {
  const smd = footprintBoardMesh(fp('SOIC-8_3.9x4.9mm_P1.27mm'));
  const slab = meshBounds([smd.find((p) => p.key === 'board')]);
  assert.ok(Math.abs(slab.min[2] + 1.6) < 1e-9 && slab.max[2] === 0);
  assert.equal(smd.filter((p) => p.key?.startsWith('pad:')).length, 8);
  assert.ok(smd.some((p) => p.outline), 'the courtyard');
  const dip = footprintBoardMesh(fp('DIP-8_W7.62mm'));
  assert.equal(dip.filter((p) => p.key?.startsWith('pad:')).length, 16, 'top and bottom copper');
  assert.equal(dip.filter((p) => p.key === null && p.color === '#0a0a0a').length, 8, 'a drill per pad');
  // its silkscreen, white, on the top: the DIP's box with its notch
  const silk = dip.filter((p) => p.color === '#f2f2f2');
  assert.equal(silk.length, 1);
  const sb = meshBounds(silk);
  assert.ok(sb.min[2] > 0 && sb.max[2] < 0.1, 'on the top of the board');
  assert.ok(sb.max[0] - sb.min[0] > 4 && sb.max[0] - sb.min[0] < 6, 'between the rows of pads');
});

test('silkscreen in 3D: strokes, filled shapes and text, on the top or under the board', () => {
  const g = (x) => ({ name: 'T', pads: [], graphics: [x] });
  const line = silkMesh(g({ type: 'line', layer: 'F.SilkS', pts: [[0, 0], [MM, 0]] }), 'F.SilkS');
  const b = meshBounds([{ positions: line }]);
  assert.ok(Math.abs(b.max[0] - b.min[0] - 1.12) < 0.01 && Math.abs(b.max[1] - b.min[1] - 0.12) < 0.01, 'a 0.12 mm stroke with round ends');
  const dotted = silkMesh(g({ type: 'circle', layer: 'F.SilkS', c: [0, 0], r: 0.15 * MM, fill: 'outline' }), 'F.SilkS');
  assert.ok(meshBounds([{ positions: dotted }]).max[0] < 0.25, 'a filled dot');
  const text = silkMesh(g({ type: 'text', layer: 'B.SilkS', at: [0, 0], text: '${REF}', size: MM }), 'B.SilkS');
  assert.ok(text.length > 100 && meshBounds([{ positions: text }]).max[2] < -1.6, 'REF** under the board');
  assert.deepEqual(silkMesh(g({ type: 'line', layer: 'F.Fab', pts: [[0, 0], [MM, 0]] }), 'F.SilkS'), [], 'other layers are not silk');
});

test('built-in footprints have silkscreen, clear of their pads', () => {
  const near = (f, p) => f.pads.some((q) => Math.hypot(Math.max(0, Math.abs(p[0] - q.at[0]) - q.size[0] / 2), Math.max(0, Math.abs(p[1] - q.at[1]) - q.size[1] / 2)) < 0.26 * MM - 1000);
  for (const f of allFootprints()) {
    const silk = f.graphics.filter((x) => x.layer === 'F.SilkS');
    if (/^(MountingHole|Fiducial)|_0(201|402)_/.test(f.name)) continue; // board-only, or no room (as in KiCad)
    assert.ok(silk.length, `${f.name} has silk`);
    for (const x of silk) {
      const pts = x.type === 'line' ? x.pts.flatMap((p, i) => (i ? Array.from({ length: 11 }, (_, k) => [x.pts[i - 1][0] + ((p[0] - x.pts[i - 1][0]) * k) / 10, x.pts[i - 1][1] + ((p[1] - x.pts[i - 1][1]) * k) / 10]) : []))
        : x.type === 'circle' && x.fill !== 'outline' ? Array.from({ length: 72 }, (_, i) => [x.c[0] + x.r * Math.cos(i / 11.46), x.c[1] + x.r * Math.sin(i / 11.46)]) : [];
      assert.ok(!pts.some((p) => near(f, p)), `${f.name}: silk clear of the pads`);
    }
  }
  // a DIP's notch is at pin 1's end; ICs and polarised parts mark pin 1 with a dot
  assert.ok(fp('DIP-8_W7.62mm').graphics.some((x) => x.type === 'arc' && x.layer === 'F.SilkS' && x.mid[1] < 0));
  for (const n of ['SOIC-8_3.9x4.9mm_P1.27mm', 'LQFP-64_10x10mm_P0.5mm', 'D_SOD-123', 'CP_Elec_6.3x5.4', 'SOT-23']) {
    const f = fp(n), p1 = f.pads.find((p) => p.number === '1'), d = f.graphics.find((x) => x.layer === 'F.SilkS' && x.fill === 'outline');
    assert.ok(d, `${n}: a pin 1 dot`);
    const nearest = f.pads.reduce((a, b) => (Math.hypot(b.at[0] - d.c[0], b.at[1] - d.c[1]) < Math.hypot(a.at[0] - d.c[0], a.at[1] - d.c[1]) ? b : a));
    assert.equal(nearest, p1, `${n}: by pin 1`);
  }
  assert.ok(!fp('R_0805_2012Metric').graphics.some((x) => x.fill === 'outline'), 'a resistor has no polarity');
});

test('a TQFP whose fab outline is drawn round its leads (as Eagle draws it) gets a body inside its pads, with gull-wing leads', () => {
  // TQFP-64, 0.5 mm pitch: pad centres 7.75 mm out, 1.5 mm long; the fab outline at ±8.5 mm takes in the leads
  const pads = [];
  for (let i = 0; i < 64; i++) {
    const side = Math.floor(i / 16), k = (i % 16) - 7.5, along = k * 0.5 * MM, out = 7.75 * MM;
    const at = [[-out, along], [along, out], [out, -along], [-along, -out]][side];
    pads.push({ number: String(i + 1), at, shape: 'rect', size: side % 2 ? [0.3 * MM, 1.5 * MM] : [1.5 * MM, 0.3 * MM], layers: ['F.Cu', 'F.Paste', 'F.Mask'] });
  }
  const e = 8.5 * MM;
  const f = { name: 'TQFP64', pads, graphics: [{ type: 'rect', layer: 'F.Fab', a: [-e, -e], b: [e, e], width: 0.1 * MM }] };
  assert.equal(fitFamilies(f)[0], 'qfp');
  const m = generatedModel(f);
  assert.equal(m.generator, 'qfp');
  assert.deepEqual(checkModel(f, m).filter((p) => /pad/.test(p.text)), [], 'every lead on its pad');
  // the body stops short of every pad's inner end (7.0 mm out)
  const body = modelShapes(f, m).filter((s) => s.kind !== 'lead');
  const b = meshBounds(body.map((s) => shapeMesh(f, s)));
  assert.ok(b.max[0] <= 7.0 && b.min[0] >= -7.0 && b.max[1] <= 7.0 && b.min[1] >= -7.0, `body ${JSON.stringify(b)}`);
  assert.equal(modelShapes(f, m).filter((s) => s.kind === 'lead').length, 64);
});

test('every built-in footprint gets a model of its own family: a mesh, leads on their pads, the body inside the courtyard', () => {
  const family = [[/^CP_EIA-/, 'chip'], [/^CP_Elec_/, 'elec'], [/^D_SOD-/, 'sod'], [/^D_SM[ABC]$/, 'do214'], [/MELF/, 'melf'], [/^(SOT-89|TO-252|TO-263|SOT-223)/, 'sot223'],
    [/^(SOT-23-[56]|SOT-353|SOT-363)/, 'sot23-5'], [/^(SOT-23$|SOT-323)/, 'sot23'], [/^(SOIC|MSOP|TSSOP|SSOP)/, 'soic'], [/^(TQFP|LQFP)/, 'qfp'], [/^(QFN|DFN)/, 'qfn'], [/^S?DIP-/, 'dip'],
    [/^PinHeader/, 'header'], [/^JST_/, 'shroud'], [/^TerminalBlock/, 'terminal'], [/^TO-92/, 'to92'], [/^TO-220/, 'to220'], [/^Crystal/, 'crystal'], [/^SW_/, 'switch'],
    [/_Axial_|DO-35|DO-41/, 'axial'], [/Radial|Disc/, 'radial'], [/^LED_D\d/, 'led5'], [/^(R|C|L|LED|D)_\d{4}_/, 'chip']];
  const all = allFootprints().filter((f) => !/^(MountingHole|Fiducial)/.test(f.name));
  assert.ok(all.length > 200, `${all.length} footprints`);
  for (const f of all) {
    const want = family.find(([re]) => re.test(f.name))?.[1];
    assert.ok(want, `${f.name}: a family is expected for it`);
    assert.equal(fitFamilies(f)[0], want, f.name);
    const m = generatedModel(f);
    assert.ok(tris(modelMesh(f, m)) >= 12, `${f.name}: a mesh`);
    assert.deepEqual(checkModel(f, m), [], f.name);
  }
});

test('through-hole leads are round wires with curved bends; strips keep their faces; leads are shaded smooth', () => {
  const f = fp('R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal'), m = generatedModel(f);
  const leads = modelShapes(f, m).filter((s) => s.kind === 'lead');
  assert.ok(leads.every((s) => leadSection(s) === 'round' && s.w === 0.5 * MM), 'round, 0.5 mm');
  // the corner above the hole is a curve: many points between the body and the hole
  const path = leadPath(f, leads[0]);
  assert.equal(path.length, 3, 'out, then down');
  assert.ok(filletPath(path, 1).length > 6, 'the bend is curved');
  const part = shapeMesh(f, leads[0]);
  assert.equal(part.normals.length, part.positions.length, 'a normal per corner');
  // a wire's cross-section is round: its end ring sits 0.25 mm from the axis
  const pad = f.pads.find((p) => p.number === leads[0].pad), cx = pad.at[0] / MM, cy = -pad.at[1] / MM;
  const low = [];
  for (let i = 0; i < part.positions.length; i += 3) if (part.positions[i + 2] < -2.3) low.push(Math.hypot(part.positions[i] - cx, part.positions[i + 1] - cy));
  assert.ok(low.length > 12 && low.filter((d) => d > 1e-3).every((d) => Math.abs(d - 0.25) < 0.01), 'a 0.5 mm wire');
  // a gull-wing lead is a strip, with a curved knee
  const so = fp('SOIC-8_3.9x4.9mm_P1.27mm'), gl = modelShapes(so, generatedModel(so)).find((s) => s.kind === 'lead');
  assert.equal(leadSection(gl), 'flat');
  assert.ok(filletPath(leadPath(so, gl), 0.3).length > leadPath(so, gl).length + 4);
  // a stated section wins, and survives Convert to shapes
  assert.equal(leadSection({ style: 'straight', section: 'flat' }), 'flat');
  assert.ok(toShapesModel(f, m).shapes.filter((s) => s.kind === 'lead').every((s) => s.section === 'round'));
});

test('a DIP\'s notch and pin 1 dot are at pin 1\'s end, whichever way the footprint lies', () => {
  const turn = (f, k) => ({ ...f, pads: f.pads.map((p) => { let [x, y] = p.at; for (let i = 0; i < k; i++) [x, y] = [-y, x]; return { ...p, at: [x, y] }; }), graphics: [] });
  for (const [name, k] of [['DIP-8_W7.62mm', 0], ['DIP-8_W7.62mm', 1], ['DIP-8_W7.62mm', 2], ['DIP-8_W7.62mm', 3], ['SDIP-64_W19.05mm_P1.778mm', 0], ['DIP-40_W15.24mm', 1]]) {
    const f = turn(fp(name), k), m = generatedModel(f);
    assert.equal(m.generator, 'dip', `${name} turned ${k}`);
    const shapes = modelShapes(f, m), p1 = f.pads.find((p) => p.number === '1');
    const n = Math.max(...f.pads.map((p) => +p.number)), pn = f.pads.find((p) => +p.number === n);
    const body = shapes.find((s) => s.id === 'body');
    assert.equal(body.kind, 'extrude', 'a notched outline');
    const notch = body.outline.steps.find((s) => s.mid).mid;
    // the notch is halfway between pin 1 and the last pin, and nearer them than the far end
    const mid = [(p1.at[0] + pn.at[0]) / 2, (p1.at[1] + pn.at[1]) / 2];
    const far = f.pads.find((p) => +p.number === n / 2);
    const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    assert.ok(d(notch, mid) < 2 * MM && d(notch, mid) < d(notch, far.at), `${name} turned ${k}: notch at ${notch}, pins 1/${n} at ${mid}`);
    // the dot is in the corner nearest pin 1
    const dot = shapes.find((s) => s.id === 'pin1');
    const corners = f.pads.map((p) => p.at);
    const nearest = corners.reduce((a, b) => (d(b, dot.at) < d(a, dot.at) ? b : a));
    assert.deepEqual(nearest, p1.at, `${name} turned ${k}: dot by pin 1`);
    assert.deepEqual(checkModel(f, m), [], `${name} turned ${k}`);
  }
  // both can be switched off
  const f = fp('DIP-8_W7.62mm'), m = generatedModel(f);
  const plain = modelShapes(f, { ...m, params: { ...m.params, notch: 'no', dot: 'no' } });
  assert.equal(plain.find((s) => s.id === 'body').kind, 'box');
  assert.ok(!plain.some((s) => s.id === 'pin1'));
});

test('the 3D board draws each pad in its true shape', () => {
  const inside = (pts, [x, y]) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, yi] = pts[i], [xj, yj] = pts[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; };
  const box = (pts) => [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))].map((v) => Math.round(v / 1000) / 1000);
  const pad = (shape, size, extra = {}) => ({ number: '1', at: [0, 0], shape, size: size.map((v) => v * MM), ...extra });
  const at = (x, y) => [x * MM, y * MM];
  // round: every point on the circle
  const c = padOutline(pad('circle', [1.6, 1.6]));
  assert.ok(c.length >= 24 && c.every(([x, y]) => Math.abs(Math.hypot(x, y) - 0.8 * MM) < 10), 'a circle');
  // an oval (an SDIP pad): a stadium, its ends round
  const o = padOutline(pad('oval', [1.6, 1.2]));
  assert.deepEqual(box(o), [-0.8, -0.6, 0.8, 0.6]);
  assert.ok(inside(o, at(0.79, 0)) && !inside(o, at(0.75, 0.55)), 'round ends, no corners');
  assert.deepEqual(box(padOutline(pad('oval', [1.6, 1.2], { rot: 90 }))), [-0.6, -0.8, 0.6, 0.8], 'turned');
  // a rounded rectangle: corners rounded at a quarter of the shorter side
  const rr = padOutline(pad('roundrect', [2, 1]));
  assert.deepEqual(box(rr), [-1, -0.5, 1, 0.5]);
  assert.ok(inside(rr, at(0.98, 0)) && !inside(rr, at(0.98, 0.48)), 'rounded corners');
  // a rectangle (a pin 1 pad) keeps its corners; an octagon cuts them
  assert.ok(inside(padOutline(pad('rect', [1.6, 1.6])), at(0.78, 0.78)), 'square corners');
  const oct = padOutline(pad('chamfer', [1.6, 1.6]));
  assert.ok(inside(oct, at(0.78, 0)) && !inside(oct, at(0.78, 0.78)), 'an octagon');
  // the board under a DIP: pin 1 square, the others round
  const f = fp('DIP-8_W7.62mm'), parts = footprintBoardMesh(f);
  const top = (i) => { const p = parts.find((q) => q.key === `pad:${i}`); const b = meshBounds([p]); return { w: b.max[0] - b.min[0], tris: p.positions.length / 9 }; };
  assert.ok(Math.abs(top(0).w - 1.6) < 1e-6 && top(0).tris === 12, 'pin 1: a square slab');
  assert.ok(Math.abs(top(1).w - 1.6) < 1e-3 && top(1).tris > 60, 'pin 2: a round one');
});

test('no built-in model hides a lead, sits on a bare pad (#147), floats, or misses its body outline (#155)', () => {
  const bad = [];
  for (const l of BUILTIN_LIBRARIES) for (const f of Object.values(l.footprints || {})) {
    if (!f.model) continue;
    const pr = checkModel(f, f.model).filter((p) => /hidden inside|under .*no lead|floating|start \(from\)|body outline/.test(p.text));
    if (pr.length) bad.push(`${f.name}: ${pr.map((p) => p.text).join('; ')}`);
  }
  assert.deepEqual(bad, []);
});
