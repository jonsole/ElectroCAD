// The autorouter (#137): routes airwires on the lattice, round other nets' copper and through Vias,
// legal by the exact clearance check, in straight tidy runs; reports what it can't route and why.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newProject, addComponent, pinPositions } from '../src/renderer/core/project.js';
import { addWire } from '../src/renderer/core/schematic.js';
import { changeList, applyChanges } from '../src/renderer/core/annotate.js';
import { placedPads } from '../src/renderer/core/footprint.js';
import { ratsnest, netIslands } from '../src/renderer/core/ratsnest.js';
import { rectOutline } from '../src/renderer/core/board.js';
import { runDrc } from '../src/renderer/core/drc.js';
import { History } from '../src/renderer/core/history.js';
import { autoroute, applyAutoroute, routingLayers, ROUTE_STYLES, MAX_PITCH, findBuses, DEFAULT_BUS_SPACING } from '../src/renderer/core/autoroute.js';
import { runTool } from '../src/renderer/agent/core.js';
import { AGENT_TOOLS } from '../src/renderer/agent/index.js';
import { STARTER_LIBRARY, BUILTIN_LIBRARIES } from '../src/renderer/library/starter.js';
import { mm, SCH_GRID as G } from '../src/renderer/core/units.js';

const part = (n) => STARTER_LIBRARY.find((p) => p.name === n);

/** Two resistors joined by a wire, on a 30 × 20 mm board, `dx`, `dy` apart. */
function board(dx = 12, dy = 0) {
  const p = newProject('AR');
  const s = p.schematic.sheets[0];
  const r1 = addComponent(p, s, part('Resistor'), [G * 10, G * 10]).comp, r2 = addComponent(p, s, part('Resistor'), [G * 30, G * 10]).comp;
  const pin = (c, n) => pinPositions(p, s.symbols.find((y) => y.componentId === c.id)).find((x) => x.pin.number === n).at;
  addWire(p, s, [pin(r1, '2'), pin(r2, '1')]);
  applyChanges(p, changeList(p));
  p.board.outline = rectOutline([0, 0], [mm(30), mm(20)]);
  const f1 = p.board.footprints.find((f) => f.componentId === r1.id), f2 = p.board.footprints.find((f) => f.componentId === r2.id);
  f1.at = [mm(8), mm(10)]; f2.at = [mm(8 + dx), mm(10 + dy)];
  const pad = (f, n) => placedPads(p, f).find((x) => x.number === n);
  return { p, from: pad(f1, '2'), to: pad(f2, '1') };
}
const errors = (p) => runDrc(p).filter((v) => v.severity === 'error');
const octilinear = (t) => { const dx = Math.abs(t.b[0] - t.a[0]), dy = Math.abs(t.b[1] - t.a[1]); return !dx || !dy || Math.abs(dx - dy) <= 2; };

test('routes an airwire: the ratsnest empties, nothing breaks a design rule, one straight run', () => {
  const { p, from } = board();
  assert.equal(ratsnest(p).wires.length, 1);
  const res = autoroute(p);
  assert.deepEqual(res.routed, [from.net]);
  assert.equal(res.failed.length, 0);
  assert.ok(res.stats.pitch <= MAX_PITCH);
  applyAutoroute(p.board, res);
  assert.equal(ratsnest(p).wires.length, 0);
  assert.deepEqual(errors(p), []);
  // pads level with each other: one straight track pad to pad, on the top (the pads' layer)
  assert.equal(res.tracks.length, 1, JSON.stringify(res.tracks.map((t) => [t.a, t.b])));
  assert.equal(res.tracks[0].layer, 'F.Cu');
  assert.equal(res.tracks[0].a[1], res.tracks[0].b[1]);
  assert.equal(res.vias.length, 0);
});

test('goes round other nets\' copper, or under it through Vias, and stays clear of it', () => {
  // a wall of another net's track on the top between the pads, edge to edge
  const { p, from } = board();
  p.board.tracks.push({ id: 'wall', a: [mm(14), mm(0.6)], b: [mm(14), mm(19.4)], width: mm(0.5), layer: 'F.Cu', net: 'X' });
  const res = autoroute(p);
  assert.deepEqual(res.routed, [from.net]);
  applyAutoroute(p.board, res);
  assert.equal(ratsnest(p).wires.length, 0);
  assert.deepEqual(errors(p), []);
  assert.equal(res.vias.length, 2);                         // down and back up
  assert.ok(res.tracks.some((t) => t.layer === 'B.Cu'));
  assert.ok(res.tracks.every(octilinear));
});

test('clean style: corners come out as few long runs, each layer its own way', () => {
  const { p } = board(14, 6);
  const res = autoroute(p, p.board, { style: 'clean' });
  applyAutoroute(p.board, res);
  assert.deepEqual(errors(p), []);
  assert.equal(ratsnest(p).wires.length, 0);
  assert.ok(res.tracks.length <= 4, `${res.tracks.length} tracks`);   // an L (or a chamfered one), into the pads
  assert.ok(res.tracks.every(octilinear));
  // no two collinear tracks in a row (they'd be one)
  for (let i = 1; i < res.tracks.length; i++) {
    const a = res.tracks[i - 1], b = res.tracks[i];
    const cross = (a.b[0] - a.a[0]) * (b.b[1] - b.a[1]) - (a.b[1] - a.a[1]) * (b.b[0] - b.a[0]);
    assert.ok(a.layer !== b.layer || cross !== 0 || a.b[0] !== b.a[0] || a.b[1] !== b.a[1], 'collinear neighbours');
  }
  assert.deepEqual(Object.keys(ROUTE_STYLES), ['diagonal', 'clean', 'compact']);
});

test('a pad walled in by another net is reported, with nothing added for it', () => {
  const { p, from } = board();
  // a ring of another net's copper round the first pad, on both layers (it's a through-hole pad)
  const [x, y] = from.at, r = mm(2);
  const ring = [[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r], [x - r, y - r]];
  for (const layer of ['F.Cu', 'B.Cu']) ring.slice(1).forEach((q, i) => p.board.tracks.push({ id: layer + i, a: ring[i], b: q, width: mm(0.4), layer, net: 'X' }));
  const res = autoroute(p, p.board, { passes: 2 });
  assert.equal(res.routed.length, 0);
  assert.equal(res.failed.length, 1);
  assert.match(res.failed[0].reason, /no way found|no room/);
  assert.match(res.failed[0].reason, /R\d\.\d/);           // names the pad it couldn't reach
  assert.equal(res.tracks.length + res.vias.length, 0);
});

test('only the nets asked for; the outer layers by default, not plane layers', () => {
  const { p, from } = board();
  assert.equal(autoroute(p, p.board, { nets: ['nope'] }).stats.nets, 0);
  assert.equal(autoroute(p, p.board, { nets: [from.net.toLowerCase()] }).routed.length, 1);
  p.board.stack.copper = 4;
  p.board.zones = [{ id: 'z', layer: 'In1.Cu', net: 'GND', outline: [] }];
  assert.deepEqual(routingLayers(p.board), ['F.Cu', 'In2.Cu', 'B.Cu']);
  // each island of a net, with the pads in it (the ratsnest's own grouping)
  const isl = netIslands(p, p.board);
  assert.equal(isl.find((n) => n.name === from.net).islands.length, 2);
});

test('the AI\'s autoroute tool: one undo step, and what is left', async () => {
  let { p: project } = board(14, 6);
  const history = new History(() => project, (q) => { project = q; });
  const ctx = { project: () => project, edit: (l, fn) => history.transact(l, fn), libraries: () => BUILTIN_LIBRARIES };
  const r = await runTool(ctx, 'autoroute', { style: 'compact' }, AGENT_TOOLS);
  assert.ok(r.ok, r.error);
  assert.equal(r.result.routedNets, 1);
  assert.equal(r.result.airwiresBefore, 1);
  assert.equal(r.result.airwiresLeft, 0);
  assert.equal(history.undoStack.at(-1).label, 'AI: autoroute 1 net');
  history.undo();
  assert.equal(project.board.tracks.length, 0);
  const again = await runTool(ctx, 'autoroute', { style: 'nope' }, AGENT_TOOLS);
  assert.ok(!again.ok);
});

/** Two four-pin connectors, pin k to pin k: a bus of four nets. */
async function busBoard() {
  let project = newProject('Bus');
  const history = new History(() => project, (q) => { project = q; });
  const ctx = { project: () => project, edit: (l, fn) => history.transact(l, fn), libraries: () => BUILTIN_LIBRARIES };
  const run = async (name, input) => { const r = await runTool(ctx, name, input, AGENT_TOOLS); if (!r.ok) throw new Error(r.error); return r.result; };
  await run('place_component', { part: 'Conn_01x04' });
  await run('place_component', { part: 'Conn_01x04' });
  for (const k of [1, 2, 3, 4]) await run('connect_pins', { net: `D${k}`, pins: [`J1.${k}`, `J2.${k}`] });
  await run('update_board');
  await run('set_outline', { width: 40, height: 30, at: [0, 0] });
  await run('place_footprint', { ref: 'J1', at: [6, 8] });
  await run('place_footprint', { ref: 'J2', at: [32, 18] });
  return project;
}

/** The distances between neighbours' long stretches side by side (parallel, overlapping, within `within`). */
function busGaps(res, within) {
  const segs = (net) => res.tracks.filter((t) => t.net === net && Math.hypot(t.b[0] - t.a[0], t.b[1] - t.a[1]) > 2e6);
  const alongside = (a, b) => {
    const ux = a.b[0] - a.a[0], uy = a.b[1] - a.a[1], L = Math.hypot(ux, uy), vx = b.b[0] - b.a[0], vy = b.b[1] - b.a[1];
    if (Math.abs(ux * vy - uy * vx) / L / Math.hypot(vx, vy) > 0.001) return null; // not parallel
    const p0 = ((b.a[0] - a.a[0]) * ux + (b.a[1] - a.a[1]) * uy) / L, p1 = ((b.b[0] - a.a[0]) * ux + (b.b[1] - a.a[1]) * uy) / L;
    if (Math.min(L, Math.max(p0, p1)) - Math.max(0, Math.min(p0, p1)) < 1e6) return null;  // not side by side
    return Math.abs(((b.a[0] - a.a[0]) * uy - (b.a[1] - a.a[1]) * ux) / L);
  };
  const out = [];
  for (let k = 1; k < 4; k++) for (const a of segs(`D${k}`)) for (const b of segs(`D${k + 1}`)) {
    const gap = alongside(a, b);
    if (gap !== null && gap <= within) out.push({ pair: `D${k}–D${k + 1}`, gap });
  }
  return out;
}

test('a bus: nets that join the same parts are found in pin order and routed side by side, without crossing', async () => {
  const project = await busBoard();
  const isl = netIslands(project, project.board).map((n) => ({ name: n.name, islands: n.islands }));
  const buses = findBuses(isl);
  assert.equal(buses.length, 1);
  assert.deepEqual(buses[0].map((n) => n.name), ['D1', 'D2', 'D3', 'D4']);      // pin order
  assert.equal(findBuses(isl, 5).length, 0);
  const res = autoroute(project, project.board, { passes: 4 });
  assert.deepEqual(res.stats.buses, [['D1', 'D2', 'D3', 'D4']]);
  assert.equal(res.routed.length, 4);
  applyAutoroute(project.board, res);
  assert.equal(ratsnest(project).wires.length, 0);
  assert.deepEqual(errors(project), []);
  assert.equal(res.vias.length, 0);                                           // in order: nothing crosses
  assert.ok(res.tracks.every(octilinear), 'every track straight or at 45°');
  // side by side at even spacing: wherever neighbours run alongside each other, straight or at
  // 45°, they're exactly one spacing apart: here the rules' minimum (0.45 mm), more than the
  // default bus spacing (0.35 mm)
  const pitch = project.board.rules.trackWidth + project.board.rules.clearance;
  assert.ok(pitch > DEFAULT_BUS_SPACING);
  const gaps = busGaps(res, 2 * pitch);
  for (const { pair, gap } of gaps) assert.ok(Math.abs(gap - pitch) < 10_000, `${pair}: ${gap / 1e6} mm apart, not ${pitch / 1e6}`);
  assert.ok(gaps.length >= 6, `${gaps.length} stretches side by side`);        // straight and 45° legs of each pair
});

test('bus spacing: side-by-side tracks at the spacing asked for, never under the rules\' minimum', async () => {
  const project = await busBoard();
  const res = autoroute(project, project.board, { passes: 4, busSpacing: 600_000 });
  assert.equal(res.routed.length, 4);
  applyAutoroute(project.board, res);
  assert.deepEqual(errors(project), []);
  assert.ok(res.tracks.every(octilinear), 'every track straight or at 45°');
  const gaps = busGaps(res, 1_200_000);
  assert.ok(gaps.length >= 6, `${gaps.length} stretches side by side`);
  for (const { pair, gap } of gaps) assert.ok(Math.abs(gap - 600_000) < 10_000, `${pair}: ${gap / 1e6} mm apart, not 0.6`);
  // under the minimum: the minimum
  const p2 = await busBoard();
  const tight = autoroute(p2, p2.board, { passes: 4, busSpacing: 100_000 });
  const min = p2.board.rules.trackWidth + p2.board.rules.clearance;
  for (const { pair, gap } of busGaps(tight, 2 * min)) assert.ok(Math.abs(gap - min) < 10_000, `${pair}: ${gap / 1e6} mm`);
});


test('bus corridors (opt-in): planned between the bus\'s parts before routing, then routed side by side in it', async () => {
  const project = await busBoard();
  const res = autoroute(project, project.board, { passes: 4, corridors: true });
  assert.equal(res.stats.corridors.length, 1);
  const c = res.stats.corridors[0];
  assert.deepEqual(c.nets, ['D1', 'D2', 'D3', 'D4']);
  assert.ok(c.width >= 4 * DEFAULT_BUS_SPACING, `${c.width / 1e6} mm wide`);
  // from among J1's pins (x 6 mm) to among J2's (x 32 mm)
  const xs = c.path.map((q) => q[0] / 1e6);
  assert.ok(Math.min(...xs) < 8 && Math.max(...xs) > 30, `${Math.min(...xs)}…${Math.max(...xs)}`);
  assert.equal(res.routed.length, 4);
  applyAutoroute(project.board, res);
  assert.equal(ratsnest(project).wires.length, 0);
  assert.deepEqual(errors(project), []);
  assert.ok(res.tracks.every(octilinear));
  // off by default
  assert.deepEqual(autoroute(await busBoard(), undefined, { passes: 1 }).stats.corridors, []);
});
