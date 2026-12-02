// The Board's 3D preview (#40): the board body from the Outline less its holes, copper, mask and
// silk from the fab files, and a body on every Footprint on its own side of the board.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newProject } from '../src/renderer/core/project.js';
import { History } from '../src/renderer/core/history.js';
import { BUILTIN_LIBRARIES } from '../src/renderer/library/starter.js';
import { runTool } from '../src/renderer/agent/core.js';
import { AGENT_TOOLS } from '../src/renderer/agent/index.js';
import { zoneInput, fillZones } from '../src/renderer/core/zones.js';
import { circleOutline } from '../src/renderer/core/board.js';
import { boardMesh, boardSignature, BOARD_COLORS } from '../src/renderer/view/board3d.js';

async function board() {
  let project = newProject('3D');
  const history = new History(() => project, (p) => { project = p; });
  const ctx = { project: () => project, edit: (l, fn) => history.transact(l, fn), libraries: () => BUILTIN_LIBRARIES };
  const run = async (n, i) => { const r = await runTool(ctx, n, i, AGENT_TOOLS); if (!r.ok) throw new Error(r.error); return r.result; };
  await run('place_component', { part: 'Resistor' });
  await run('place_component', { part: 'Capacitor' });
  await run('connect_pins', { net: 'VCC', pins: ['R1.1', 'C1.1'] });
  await run('connect_pins', { net: 'GND', pins: ['R1.2', 'C1.2'] });
  await run('update_board', {});
  await run('set_outline', { width: 40, height: 25, at: [0, 0] });
  await run('place_footprint', { ref: 'R1', at: [10, 8] });
  await run('place_footprint', { ref: 'C1', at: [28, 8], side: 'bottom' });
  await run('add_zone', { net: 'GND', layer: 'bottom' });
  history.transact('Hole', (p) => { p.board.outline.push(...circleOutline([20e6, 18e6], 1.5e6)); });
  return { get project() { return project; }, history };
}

// is (x, y) under any triangle of a part's face at height z?
function covers(part, x, y, z) {
  const P = part.positions;
  for (let i = 0; i < P.length; i += 9) {
    if (![P[i + 2], P[i + 5], P[i + 8]].every((v) => Math.abs(v - z) < 1e-6)) continue;
    const s = (ax, ay, bx, by) => (x - bx) * (ay - by) - (ax - bx) * (y - by);
    const d1 = s(P[i], P[i + 1], P[i + 3], P[i + 4]), d2 = s(P[i + 3], P[i + 4], P[i + 6], P[i + 7]), d3 = s(P[i + 6], P[i + 7], P[i], P[i + 1]);
    if (!((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))) return true;
  }
  return false;
}
const zRange = (parts) => { const zs = parts.flatMap((p) => p.positions.filter((_, i) => i % 3 === 2)); return [Math.min(...zs), Math.max(...zs)]; };

test('the board body is the Outline less its holes, the stack thick', async () => {
  const f = await board();
  const m = boardMesh(f.project, { fills: fillZones(zoneInput(f.project)) });
  assert.equal(m.outline, true);
  assert.equal(m.thickness, 1.6);
  const body = m.parts.find((p) => p.key === 'board');
  assert.deepEqual(zRange([body]), [-1.6, 0]);
  assert.ok(covers(body, 5, -20, 0), 'solid board');
  assert.ok(!covers(body, 20, -18, 0), 'the hole is open');
  assert.ok(!covers(body, 45, -10, 0), 'nothing past the outline');
});

test('copper under the mask, exposed pads and silk on each side; the GND pour underneath', async () => {
  const f = await board();
  const m = boardMesh(f.project, { fills: fillZones(zoneInput(f.project)) });
  const at = (color, side) => m.parts.filter((p) => p.color === color && p.key == null && (side === 'F' ? p.positions[2] > 0 : p.positions[2] < -1.6));
  assert.ok(at(BOARD_COLORS.copper, 'F').length && at(BOARD_COLORS.copper, 'B').length, 'pads on both sides');
  assert.ok(at(BOARD_COLORS.silk, 'F').length && at(BOARD_COLORS.silk, 'B').length, 'silk on both sides');
  const pour = at(BOARD_COLORS.maskOnCopper, 'B')[0];
  assert.ok(pour && covers(pour, 5, -20, pour.positions[2]), 'the bottom pour, under the mask');
  assert.ok(!at(BOARD_COLORS.maskOnCopper, 'F').some((p) => covers(p, 5, -20, p.positions[2])), 'no pour on top');
});

test('each Footprint gets a body on its own side, keyed for picking', async () => {
  const f = await board();
  const m = boardMesh(f.project);
  const { footprints } = f.project.board;
  const of = (side) => m.parts.filter((p) => p.key === `fp:${footprints.find((x) => x.side === side || (side === 'F' && !x.side)).id}`);
  const [top, back] = [of('F'), of('B')];
  assert.ok(top.length && back.length);
  assert.ok(zRange(top)[0] >= -1e-6 && zRange(top)[1] > 0.2, 'on the top');
  assert.ok(zRange(back)[1] <= -1.6 + 1e-6 && zRange(back)[0] < -1.8, 'hanging under the board');
  const xs = back.flatMap((p) => p.positions.filter((_, i) => i % 3 === 0));
  assert.ok(Math.abs((Math.min(...xs) + Math.max(...xs)) / 2 - 28) < 0.5, 'where it was placed');
});

test('the signature follows edits, so the preview rebuilds', async () => {
  const f = await board();
  const a = boardSignature(f.project);
  f.history.transact('Move', (p) => { p.board.footprints[0].at = [12e6, 8e6]; });
  assert.notEqual(boardSignature(f.project), a);
  f.history.undo();
  assert.equal(boardSignature(f.project), a);
  const fills = fillZones(zoneInput(f.project));
  assert.notEqual(boardSignature(f.project, fills), a, 'new fills too');
});
