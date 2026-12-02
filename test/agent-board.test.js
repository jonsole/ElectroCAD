// The Agent's board tools (#129 M6): update the board from the schematic, set the outline, place a
// footprint, and arrange footprints inside the outline or along an edge, without overlapping.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newProject } from '../src/renderer/core/project.js';
import { History } from '../src/renderer/core/history.js';
import { BUILTIN_LIBRARIES } from '../src/renderer/library/starter.js';
import { footprintBox, fpTransform, bfFootprint } from '../src/renderer/core/footprint.js';
import { outlineBounds } from '../src/renderer/core/board.js';
import { runTool } from '../src/renderer/agent/core.js';
import { AGENT_TOOLS } from '../src/renderer/agent/index.js';

function setup() {
  let project = newProject('AI board');
  const history = new History(() => project, (p) => { project = p; });
  const ctx = { project: () => project, edit: (l, fn) => history.transact(l, fn), libraries: () => BUILTIN_LIBRARIES };
  const tryRun = (name, input = {}) => runTool(ctx, name, input, AGENT_TOOLS);
  const run = async (name, input) => { const r = await tryRun(name, input); if (!r.ok) throw new Error(r.error); return r.result; };
  return { history, run, tryRun, get project() { return project; } };
}
const boxOf = (p, bf) => { const b = footprintBox(bfFootprint(p, bf)), t = fpTransform(bf); const pts = [[b.x0, b.y0], [b.x1, b.y1], [b.x0, b.y1], [b.x1, b.y0]].map(t); return { x0: Math.min(...pts.map((q) => q[0])), y0: Math.min(...pts.map((q) => q[1])), x1: Math.max(...pts.map((q) => q[0])), y1: Math.max(...pts.map((q) => q[1])) }; };
const overlap = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const inside = (a, o) => a.x0 >= o.x0 && a.y0 >= o.y0 && a.x1 <= o.x1 && a.y1 <= o.y1;

test('update the board, set its outline, arrange inside it and put connectors on the left edge', async () => {
  const f = setup();
  for (const part of ['Resistor', 'Resistor', 'Capacitor', 'NE555']) await f.run('place_component', { part });
  await f.run('place_component', { part: 'Conn_01x04' });
  await f.run('place_component', { part: 'Conn_01x02' });
  await f.run('connect_pins', { net: 'VCC', pins: ['R1.1', 'U1.VCC', 'J1.1'] });
  const up = await f.run('update_board');
  assert.deepEqual(up.added, ['C1', 'J1', 'J2', 'R1', 'R2', 'U1']);
  assert.ok(up.netChanges >= 1);
  assert.deepEqual(await f.run('update_board'), { upToDate: true });
  assert.match((await f.tryRun('arrange_footprints')).error, /no outline yet/);
  await f.run('set_outline', { width: 50, height: 40, at: [0, 0], corner_radius: 2 });
  const ob = outlineBounds(f.project.board.outline);
  assert.equal((ob.x1 - ob.x0) / 1e6, 50);
  const a = await f.run('arrange_footprints', {});
  assert.ok(!a.warning, a.warning);
  const p = f.project, fps = p.board.footprints, boxes = fps.map((bf) => boxOf(p, bf));
  for (let i = 0; i < boxes.length; i++) {
    assert.ok(inside(boxes[i], ob), `${p.components[fps[i].componentId].ref} inside the outline`);
    for (let j = i + 1; j < boxes.length; j++) assert.ok(!overlap(boxes[i], boxes[j]), 'no overlap');
  }
  // the connectors along the left edge, just inside it
  const e = await f.run('arrange_footprints', { refs: ['J1', 'J2'], edge: 'left' });
  assert.deepEqual(e.arranged.map((x) => x.ref), ['J1', 'J2']);
  for (const ref of ['J1', 'J2']) {
    const bf = fps.find((x) => p.components[x.componentId].ref === ref), b = boxOf(p, bf);
    assert.ok(Math.abs(b.x0 - (ob.x0 + 1e6)) < 1000, `${ref} 1 mm in from the left edge`);
  }
  const [j1, j2] = ['J1', 'J2'].map((r) => boxOf(p, fps.find((x) => p.components[x.componentId].ref === r)));
  assert.ok(!overlap(j1, j2));
  // one undo step each
  assert.equal(f.history.undoStack.at(-1).label, 'AI: arrange 2 footprints');
});

test('place_footprint: position, rotation, side and locks', async () => {
  const f = setup();
  await f.run('place_component', { part: 'Resistor' });
  assert.match((await f.tryRun('place_footprint', { ref: 'R1', at: [10, 10] })).error, /isn't on the board yet/);
  await f.run('update_board');
  const r = await f.run('place_footprint', { ref: 'R1', at: [12.5, 7], rot: 450, side: 'bottom', locked: true });
  assert.deepEqual(r, { ref: 'R1', at: [12.5, 7], rot: 90, side: 'bottom' });
  assert.match((await f.tryRun('place_footprint', { ref: 'R1', at: [0, 0] })).error, /R1 is locked/);
  await f.run('set_outline', { width: 20, height: 20 });
  assert.match((await f.tryRun('arrange_footprints', { refs: ['R1'] })).error, /R1 is locked/);
  await f.run('place_footprint', { ref: 'R1', at: [5, 5], locked: false });
  assert.equal(f.project.board.footprints[0].locked, false);
});
