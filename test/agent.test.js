// The Agent tool layer (#129): running tools (schema checks, mistakes as sentences, one undo step
// per edit that leaves nothing behind when it fails), the Project summary and the read tools.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newProject, addComponent, pinPositions } from '../src/renderer/core/project.js';
import { addWire, addLabel } from '../src/renderer/core/schematic.js';
import { History } from '../src/renderer/core/history.js';
import { STARTER_LIBRARY, BUILTIN_LIBRARIES } from '../src/renderer/library/starter.js';
import { applyChanges, changeList } from '../src/renderer/core/annotate.js';
import { rectOutline } from '../src/renderer/core/board.js';
import { runTool, aiEdit, ToolError, toMm, toNm } from '../src/renderer/agent/core.js';
import { READ_TOOLS, projectSummary } from '../src/renderer/agent/read.js';

const G = 1270000;
const part = (n) => STARTER_LIBRARY.find((p) => p.name === n);

/** Two resistors in series between VCC and GND, on a board. */
function fixture() {
  let project = newProject('Agent test');
  const s = project.schematic.sheets[0];
  const r1 = addComponent(project, s, part('Resistor'), [10 * G, 10 * G]);
  const r2 = addComponent(project, s, part('Resistor'), [30 * G, 10 * G]);
  const [a1, b1] = pinPositions(project, r1.sym), [a2] = pinPositions(project, r2.sym);
  addWire(project, s, [b1.at, a2.at]);
  addLabel(project, s, { at: a1.at, net: 'VCC' });
  applyChanges(project, changeList(project));
  project.board.outline = rectOutline([0, 0], [toNm(40), toNm(30)]);
  const history = new History(() => project, (p) => { project = p; });
  const ctx = { project: () => project, edit: (label, fn) => history.transact(label, fn), libraries: () => BUILTIN_LIBRARIES, workspace: () => 'schematic' };
  return { ctx, history, get project() { return project; } };
}

const run = (ctx, name, input = {}) => runTool(ctx, name, input, READ_TOOLS);

test('mm in and out', () => {
  assert.equal(toMm(1270000), 1.27);
  assert.equal(toNm(2.54), 2540000);
});

test('running a tool: unknown names and bad inputs come back as sentences', async () => {
  const { ctx } = fixture();
  assert.match((await run(ctx, 'no_such_tool')).error, /no tool called "no_such_tool"/);
  assert.match((await run(ctx, 'get_component', {})).error, /input\.ref is required/);
  assert.match((await run(ctx, 'get_component', { ref: 'R1', x: 1 })).error, /input\.x is not a known field/);
  assert.match((await run(ctx, 'get_component', { ref: 'Q9' })).error, /no component Q9\. There are: R1, R2/);
});

test('an edit is one undo step labelled "AI: …", and one that fails part-way leaves nothing behind', async () => {
  const f = fixture();
  const before = Object.keys(f.project.components).length;
  const tools = [{
    name: 'boom', kind: 'edit', inputSchema: { type: 'object', properties: {} },
    run: (ctx) => aiEdit(ctx, 'boom', (p) => { delete p.components[Object.keys(p.components)[0]]; throw new ToolError('Not today.'); }),
  }, {
    name: 'rename_project', kind: 'edit', inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
    run: (ctx, { name }) => aiEdit(ctx, `rename the project ${name}`, (p) => { p.name = name; return `Renamed it ${name}.`; }),
  }];
  const r = await runTool(f.ctx, 'boom', {}, tools);
  assert.deepEqual(r, { ok: false, error: 'Not today.' });
  assert.equal(Object.keys(f.project.components).length, before, 'nothing deleted');
  assert.equal(f.history.undoStack.length, 0, 'no undo step');
  const ok = await runTool(f.ctx, 'rename_project', { name: 'Blinky' }, tools);
  assert.deepEqual(ok, { ok: true, result: 'Renamed it Blinky.', edited: true });
  assert.equal(f.history.undoStack.at(-1).label, 'AI: rename the project Blinky');
  f.history.undo();
  assert.equal(f.project.name, 'Agent test');
});

test('the summary: components, nets, libraries, the board and ERC, in mm', () => {
  const { ctx } = fixture();
  const s = projectSummary(ctx);
  assert.equal(s.project, 'Agent test');
  assert.deepEqual(s.components, ['R1 10k (Resistor, 0805)', 'R2 10k (Resistor, 0805)']);
  assert.ok(s.nets.includes('VCC (1)') && s.nets.some((n) => /\(2\)$/.test(n)), s.nets);
  assert.deepEqual(s.board.outline, { width: 40, height: 30, at: [0, 0] });
  assert.equal(s.board.footprints, 2);
  assert.ok(s.erc.errors >= 1, 'R2 pin 2 is unconnected');
  assert.ok(s.librariesInUse.includes('Built-in'));
});

test('read tools: components, nets, parts, footprints, ERC, DRC and the board', async () => {
  const { ctx } = fixture();
  const c = (await run(ctx, 'get_component', { ref: 'r2' })).result;
  assert.equal(c.ref, 'R2');
  assert.equal(c.part.name, 'Resistor');
  assert.equal(c.footprint.variant, '0805');
  assert.deepEqual(c.pins.map((x) => [x.pin, x.pads.join(), !!x.net]), [['1', '1', true], ['2', '2', false]]);
  assert.ok(c.board && c.board.side === 'F');
  const nets = (await run(ctx, 'list_nets')).result;
  assert.ok(nets.items.some((n) => n.name === 'VCC' && n.pins.join() === 'R1.1'));
  assert.equal(nets.unconnectedPins, 1);
  assert.deepEqual((await run(ctx, 'get_net', { name: 'vcc' })).result, { name: 'VCC', pins: [{ ref: 'R1', pin: '1', pads: ['1'] }] });
  const comps = (await run(ctx, 'list_components', { query: 'R?' })).result.items;
  assert.deepEqual(comps.map((x) => x.ref), ['R1', 'R2']);
  const parts = (await run(ctx, 'list_parts', { query: 'LM3*' })).result.items;
  assert.ok(parts.some((p) => p.name === 'LM358') && parts.every((p) => /^LM3/.test(p.name)), parts.map((p) => p.name));
  const lm = (await run(ctx, 'get_part', { library: parts[0].library, id: parts[0].id })).result;
  assert.ok(lm.units.length >= 2 && lm.units[0].pins.length >= 3);
  const fps = (await run(ctx, 'list_footprints', { query: 'SOT-23*', pads: 3 })).result.items;
  assert.ok(fps.some((f) => f.name === 'SOT-23') && fps.every((f) => f.pads === 3), fps.map((f) => f.name));
  const erc = (await run(ctx, 'run_erc')).result;
  assert.ok(erc.errors >= 1 && erc.items.some((v) => v.rule === 'unconnected-pin' && v.refs.includes('R2')));
  const drc = (await run(ctx, 'run_drc')).result;
  assert.ok('error' in drc && Array.isArray(drc.items));
  const board = (await run(ctx, 'get_board')).result;
  assert.deepEqual(board.placed.items.map((f) => f.ref), ['R1', 'R2']);
  assert.deepEqual(board.componentsNotOnBoard, []);
  assert.equal(READ_TOOLS.every((t) => t.kind === 'read' && t.description && t.inputSchema.type === 'object'), true);
});
