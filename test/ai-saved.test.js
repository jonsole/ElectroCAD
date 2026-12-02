// Saved AI chats and project notes (#129): a chat is kept as plain data without pictures and can be
// carried on (the conversation goes back to the provider; its replies can't be undone); project
// notes are in the file, sent with every message, and written by the AI when asked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newProject, addComponent, serialize, deserialize } from '../src/renderer/core/project.js';
import { History } from '../src/renderer/core/history.js';
import { STARTER_LIBRARY, BUILTIN_LIBRARIES } from '../src/renderer/library/starter.js';
import { ChatSession, historyFor } from '../src/renderer/ai/chat.js';
import { chatRecord, chatTitle, hasTurns } from '../src/renderer/ai/history.js';
import { projectSummary } from '../src/renderer/agent/read.js';
import { runTool } from '../src/renderer/agent/core.js';
import { AGENT_TOOLS } from '../src/renderer/agent/index.js';
import { NOTES_IN_SUMMARY } from '../src/renderer/agent/notes.js';

const G = 1270000;
function setup() {
  const app = { project: newProject('Saved chats') };
  addComponent(app.project, app.project.schematic.sheets[0], STARTER_LIBRARY.find((p) => p.name === 'Resistor'), [10 * G, 10 * G]);
  app.history = new History(() => app.project, (p) => { app.project = p; });
  const ctx = { project: () => app.project, edit: (l, fn) => app.history.transact(l, fn), libraries: () => BUILTIN_LIBRARIES };
  const scope = { ctx, tools: AGENT_TOOLS, summary: () => projectSummary(ctx), history: historyFor(app) };
  return { app, ctx, scope };
}
function scripted(steps) {
  const seen = [];
  return {
    seen, web: false,
    async stream(req) {
      seen.push(structuredClone(req.messages));
      const r = steps.shift();
      for (const c of r.content || []) if (c.type === 'text') req.onText?.(c.text);
      return r;
    },
  };
}
const call = (name, input, id = `c_${name}`) => ({ content: [{ type: 'tool_call', id, name, input }], stopReason: 'tool_use' });
const say = (text) => ({ content: [{ type: 'text', text }], stopReason: 'end' });

test('a chat is saved as plain data without pictures, and carried on where it left off', async () => {
  const { app, scope } = setup();
  const p1 = scripted([call('set_value', { ref: 'R1', value: '4k7' }), say('R1 is 4k7 now.')]);
  const chat = new ChatSession(() => scope, async () => p1);
  assert.equal(hasTurns(chat), false);
  await chat.send('Make R1 4k7\nplease', { image: { mediaType: 'image/png', data: 'AAAA', url: 'data:' } });
  const rec = chatRecord(chat, { id: 'c1', projectId: app.project.id, projectName: 'Saved chats', created: 5 }, 9);
  assert.equal(rec.title, 'Make R1 4k7');
  assert.deepEqual([rec.created, rec.modified], [5, 9]);
  assert.deepEqual(rec.turns.map((t) => t.kind), ['user', 'reply']);
  assert.equal(rec.turns[0].image, true);
  assert.deepEqual(rec.turns[1].chips.map((c) => [c.name, c.status]), [['set_value', 'ok']]);
  assert.equal(rec.turns[1].text, 'R1 is 4k7 now.');
  assert.ok(!JSON.stringify(rec).includes('AAAA'), 'the picture is not kept');
  assert.match(JSON.stringify(rec.messages[0]), /picture of the view was attached/);
  assert.equal(rec.turns[1].history, undefined, 'no undo history in the saved chat');

  // later: a new session carries it on; the earlier conversation goes to the provider
  const p2 = scripted([say('It was 10k before.')]);
  const later = new ChatSession(() => scope, async () => p2);
  later.load(structuredClone(rec));
  assert.ok(later.turns[1].restored && later.turns[1].edits === 0, 'saved replies can\'t be undone');
  await later.send('What was it before?');
  const sent = p2.seen[0];
  assert.equal(sent.length, rec.messages.length + 1);
  assert.equal(sent[0].content[0].text, 'Make R1 4k7\nplease');
  assert.equal(sent.at(-1).content[0].text, 'What was it before?');
  assert.equal(chatRecord(later, { id: 'c1' }).turns.length, 4);
  assert.equal(chatTitle([]), 'New chat');
  assert.equal(chatTitle([{ kind: 'user', text: 'x'.repeat(80) }]).length, 58);
});

test('a saved chat carried on drops its old thinking blocks (their signatures fit only the conversation they were made in)', async () => {
  const { scope } = setup();
  const raw = [{ type: 'thinking', thinking: 'Look it up.', signature: 'sig-1' }, { type: 'redacted_thinking', data: 'xx' }, { type: 'text', text: 'R1 is 10k.' }];
  const rec = { id: 'c2', turns: [{ kind: 'user', text: 'What is R1?' }, { kind: 'reply', text: 'R1 is 10k.', chips: [] }], messages: [
    { role: 'user', content: [{ type: 'text', text: 'What is R1?' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'R1 is 10k.' }], raw: { anthropic: raw } },
    { role: 'assistant', content: [{ type: 'text', text: 'Only thought.' }], raw: { anthropic: [{ type: 'thinking', thinking: 'hm', signature: 'sig-2' }] } },
  ] };
  const p = scripted([say('Still 10k.')]);
  const later = new ChatSession(() => scope, async () => p);
  later.load(structuredClone(rec));
  await later.send('And now?');
  const sent = p.seen[0];
  assert.deepEqual(sent[1].raw.anthropic, [{ type: 'text', text: 'R1 is 10k.' }]);
  assert.equal(sent[2].raw, undefined, 'nothing left of the raw blocks: its content goes instead');
  assert.ok(!JSON.stringify(sent).includes('signature'));
  assert.equal(rec.messages[1].raw.anthropic.length, 3, 'the saved chat itself is left as it was');
});

test('project notes: kept in the file, sent with each message, written by the AI when asked', async () => {
  const { app, ctx } = setup();
  const run = async (name, input) => { const r = await runTool(ctx, name, input, AGENT_TOOLS); if (!r.ok) throw new Error(r.error); return r.result; };
  assert.equal(projectSummary(ctx).notes, undefined);
  await run('write_project_notes', { text: '2026-12-02: 3V3 from an LDO, not a buck.' });
  await run('write_project_notes', { text: '2026-12-02: GND pour on the bottom.' });
  assert.equal(app.project.notes, '2026-12-02: 3V3 from an LDO, not a buck.\n\n2026-12-02: GND pour on the bottom.');
  assert.match(projectSummary(ctx).notes, /LDO[\s\S]*GND pour/);
  assert.equal(app.history.undoStack.at(-1).label, 'AI: add to the project notes');
  app.history.undo();
  assert.equal(app.project.notes, '2026-12-02: 3V3 from an LDO, not a buck.');
  // in the file, and it opens again
  const back = deserialize(serialize(app.project));
  assert.equal(back.notes, app.project.notes);
  // long notes: the summary carries the start; get_project_notes reads them all
  await run('write_project_notes', { text: 'x'.repeat(NOTES_IN_SUMMARY + 50), mode: 'replace' });
  assert.match(projectSummary(ctx).notes, /50 more characters: read them with get_project_notes\)$/);
  assert.equal((await run('get_project_notes', {})).notes.length, NOTES_IN_SUMMARY + 50);
  await run('write_project_notes', { text: '', mode: 'replace' });
  assert.equal('notes' in app.project, false, 'empty notes leave the file');
  assert.match((await runTool(ctx, 'write_project_notes', { text: '  ' }, AGENT_TOOLS)).error, /nothing to add/);
});

test('a tool\'s picture isn\'t kept with a saved chat: a note stands in', () => {
  const session = { turns: [{ kind: 'user', text: 'look' }], messages: [{ role: 'tool', results: [{ id: 't', name: 'render_footprint_model', content: '{"views":["Top"]}', images: [{ mediaType: 'image/jpeg', data: 'QQ==' }], isError: false }] }] };
  const rec = chatRecord(session, { id: 'c', projectId: 'p', projectName: 'P' });
  const r = rec.messages[0].results[0];
  assert.equal(r.images, undefined);
  assert.match(r.content, /^\{"views":\["Top"\]\}\n\[The picture this tool made is not kept/);
});
