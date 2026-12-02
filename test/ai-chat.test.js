// The AI chat loop (#129) against a scripted provider: tool calls run through the Agent tools and
// their results go back; Ask mode holds edits as cards; a reply's edits come back off as a whole
// (plain undo steps, or put back as before when the user edited since); refusals and stops leave
// the conversation valid.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newProject, addComponent } from '../src/renderer/core/project.js';
import { History } from '../src/renderer/core/history.js';
import { STARTER_LIBRARY, BUILTIN_LIBRARIES } from '../src/renderer/library/starter.js';
import { ChatSession, historyFor } from '../src/renderer/ai/chat.js';
import { READ_TOOLS, projectSummary } from '../src/renderer/agent/read.js';
import { aiEdit } from '../src/renderer/agent/core.js';

const G = 1270000;
const RENAME = {
  name: 'set_value', kind: 'edit', description: 'Set a value', summary: (i) => `Set ${i.ref} to ${i.value}`,
  inputSchema: { type: 'object', properties: { ref: { type: 'string' }, value: { type: 'string' } }, required: ['ref', 'value'], additionalProperties: false },
  run: (ctx, { ref, value }) => aiEdit(ctx, `${ref} = ${value}`, (p) => { Object.values(p.components).find((c) => c.ref === ref).value = value; return `${ref} is ${value}.`; }),
};

function setup() {
  const app = { project: newProject('Chat test') };
  addComponent(app.project, app.project.schematic.sheets[0], STARTER_LIBRARY.find((p) => p.name === 'Resistor'), [10 * G, 10 * G]);
  app.history = new History(() => app.project, (p) => { app.project = p; });
  const ctx = { project: () => app.project, edit: (l, fn) => app.history.transact(l, fn), libraries: () => BUILTIN_LIBRARIES };
  const scope = { ctx, tools: [...READ_TOOLS, RENAME], summary: () => projectSummary(ctx), history: historyFor(app) };
  return { app, scope, value: () => Object.values(app.project.components)[0].value };
}

/** A provider that answers from a script: each entry is a stream() result, or a function of the request. */
function scripted(steps) {
  const seen = [];
  return {
    seen, web: false,
    async stream(req) {
      seen.push(structuredClone({ messages: req.messages, tools: req.tools.map((t) => t.name) }));
      const s = steps.shift();
      const r = typeof s === 'function' ? await s(req) : s;
      for (const c of r.content || []) if (c.type === 'text') req.onText?.(c.text);
      return r;
    },
  };
}
const call = (name, input, id = `c_${name}`) => ({ content: [{ type: 'tool_call', id, name, input }], stopReason: 'tool_use' });
const say = (text) => ({ content: [{ type: 'text', text }], stopReason: 'end' });

test('a read tool call: its result goes back, and the summary rides with the user message', async () => {
  const { scope } = setup();
  const p = scripted([call('get_component', { ref: 'R1' }), say('R1 is a 10k resistor.')]);
  const chat = new ChatSession(() => scope, async () => p);
  const reply = await chat.send('What is R1?');
  assert.equal(reply.text, 'R1 is a 10k resistor.');
  assert.deepEqual(reply.chips.map((c) => [c.name, c.status]), [['get_component', 'ok']]);
  const first = p.seen[0].messages[0].content;
  assert.equal(first[0].text, 'What is R1?');
  assert.match(first[1].text, /^<project_summary>[\s\S]*"R1 10k/);
  const toolMsg = p.seen[1].messages.at(-1);
  assert.equal(toolMsg.role, 'tool');
  assert.match(toolMsg.results[0].content, /"ref":"R1"/);
  assert.ok(p.seen[0].tools.includes('set_value') && p.seen[0].tools.includes('run_erc'));
});

test('an edit is one undo step; Undo this reply takes the reply back', async () => {
  const { scope, app, value } = setup();
  const chat = new ChatSession(() => scope, async () => scripted([call('set_value', { ref: 'R1', value: '4k7' }), say('Done.')]));
  const reply = await chat.send('Make R1 4k7');
  assert.equal(value(), '4k7');
  assert.equal(reply.edits, 1);
  assert.equal(app.history.undoStack.at(-1).label, 'AI: R1 = 4k7');
  assert.ok(chat.canUndoCleanly(reply));
  assert.deepEqual(chat.undoReply(reply), { ok: true });
  assert.equal(value(), '10k');
});

test('after the user edits, Undo this reply asks, then puts the Project back as one new step', async () => {
  const { scope, app, value } = setup();
  const chat = new ChatSession(() => scope, async () => scripted([call('set_value', { ref: 'R1', value: '1k' }), say('Done.')]));
  const reply = await chat.send('Make R1 1k');
  app.history.transact('user renames the project', (p) => { p.name = 'Mine'; });
  assert.deepEqual(chat.undoReply(reply), { ok: false, reason: 'changed-since' });
  assert.deepEqual(chat.undoReply(reply, { force: true }), { ok: true });
  assert.equal(value(), '10k');
  assert.equal(app.project.name, 'Chat test', 'back as before the reply');
  assert.equal(app.history.undoStack.at(-1).label, 'AI: put back as before the reply');
  app.history.undo();
  assert.equal(value(), '1k', 'and that can be undone too');
});

test('Ask before edits: an edit waits as a card; skipped, it is not made and the model is told', async () => {
  const { scope, value } = setup();
  const p = scripted([call('set_value', { ref: 'R1', value: '2k2' }), say('OK, left it.')]);
  const chat = new ChatSession(() => scope, async () => p, { askBeforeEdits: () => true });
  chat.on((ev) => { if (ev.type === 'card' && ev.card.state === 'waiting') { assert.equal(ev.card.summary, 'Set R1 to 2k2'); ev.card.decide(false); } });
  const reply = await chat.send('Make R1 2k2');
  assert.equal(value(), '10k');
  assert.equal(reply.chips[0].status, 'skipped');
  assert.match(p.seen[1].messages.at(-1).results[0].content, /skipped this edit/);
});

test('mistakes go back to the model; a refusal drops the turn; Stop leaves the conversation valid', async () => {
  const { scope } = setup();
  const p = scripted([call('get_component', { ref: 'Q7' }), say('There is no Q7.')]);
  const chat = new ChatSession(() => scope, async () => p);
  const r = await chat.send('Show Q7');
  assert.equal(r.chips[0].status, 'error');
  assert.match(p.seen[1].messages.at(-1).results[0].content, /no component Q7/);
  const before = chat.messages.length;
  const refused = new ChatSession(() => scope, async () => scripted([{ content: [], stopReason: 'refusal', refusal: 'No.' }]));
  const rr = await refused.send('something');
  assert.equal(rr.refusal, 'No.');
  assert.equal(refused.messages.length, 0, 'the declined turn left the conversation');
  // Stop part-way through a tool round: the unanswered call is trimmed
  const stopper = new ChatSession(() => scope, async () => scripted([() => { stopper.stop(); return call('get_summary', {}); }, say('never')]));
  const sr = await stopper.send('summary please');
  assert.equal(sr.error?.kind, 'cancelled');
  assert.ok(!stopper.messages.some((m) => m.role === 'assistant' && m.content.some((c) => c.type === 'tool_call') && !stopper.messages.some((x) => x.role === 'tool')));
  assert.equal(chat.messages.length, before);
});
