// AI chat (#129), desktop: keys stay in the main process and requests go through it; a whole chat
// turn runs against a fake OpenAI-compatible server (tools/fakeai.js) from the chat window, its
// tool call reading the open Project. Run by tools/smoke.js with --fake-ai=<url> (not offline).
const app = window.electrocad, native = window.electroNative;
const fails = [];
const check = (name, ok, info) => { if (!ok) fails.push(name + (info !== undefined ? ' -> ' + JSON.stringify(info) : '')); };
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const fakeUrl = app.settings.fakeAi;
if (!fakeUrl) throw new Error('tools/smoke.js starts tools/fakeai.js and passes --fake-ai=<url>');

// the window never sees a key, and an Anthropic key can't be pointed elsewhere
check('no key getter in the bridge', !Object.keys(native).some((k) => /getKey|readKey/i.test(k)));
const evil = await native.aiFetch('t1', 'anthropic', 'https://example.com/v1/messages', { method: 'POST', headers: {}, body: '{}' });
check('anthropic key only goes to api.anthropic.com', !!evil.error);
const bad = await native.aiFetch('t2', 'nope', fakeUrl + '/v1/models', {});
check('unknown provider refused', !!bad.error);

// a key for the local server, kept by the main process
const base = fakeUrl + '/v1';
await native.aiSetKey('local', 'smoke-secret', base);
check('key saved', await native.aiHasKey('local'));
check('key not in settings', !JSON.stringify(app.settings).includes('smoke-secret'));
check('key not in storage', !JSON.stringify({ ...localStorage }).includes('smoke-secret'));

// something to talk about: two resistors
const sch = app.workspace('schematic').editor;
const G = 1270000;
for (const x of [20, 40]) { sch.beginPlace(sch.parts.find((p) => p.name === 'Resistor')); sch.placing.at = [x * G, 20 * G]; sch.commitPlace(); sch.endPlace(); }
const n = Object.keys(app.project.components).length;

// the chat window: the AI button opens it; with no key for Anthropic it says how to set up
app.settings.ai = { provider: 'anthropic' };
await app.toggleAi();
for (let i = 0; i < 50 && !app.ai; i++) await tick();
const win = app.ai?.el;
check('window open', !!win && win.style.display !== 'none' && app.aiBtn.classList.contains('active'));
await app.ai.sync();
check('setup note without a key', /add an API key/i.test(win.textContent), win?.textContent.slice(0, 200));

// a whole turn through the window: the fake model calls get_summary, then quotes it
app.settings.ai = { provider: 'local', baseURL: base, model: 'fake-model' };
await app.ai.sync();
check('footer names where data goes', /your local model/.test(app.ai.footer.textContent));
app.ai.input.value = 'How many components are there?';
await app.ai.sendFromInput();
const reply = [...app.ai.replyEls.values()].at(-1);
check('user message shown', [...win.querySelectorAll('.ai-user')].some((e) => /How many components/.test(e.textContent)));
check('reply text', new RegExp(`The project has ${n} components\\.`).test(reply?.el.textContent || ''), reply?.el.textContent);
check('tool chip', /get summary/.test(win.querySelector('.ai-chip summary')?.textContent || '') && win.querySelector('.ai-chip').classList.contains('ok'));
const seen = await (await fetch(fakeUrl + '/seen')).json();
check('main process added the key', seen.authorization === 'Bearer smoke-secret', seen);
check('two model calls', seen.calls === 2, seen);

// the key only goes to the server it was saved for; the window's own header is dropped
await native.aiFetch('t3', 'local', fakeUrl + '/elsewhere/models', { method: 'GET', headers: { authorization: 'Bearer from-window' } });
await tick(200);
const seen2 = await (await fetch(fakeUrl + '/seen')).json();
check('key not sent to another address', seen2.path === '/elsewhere/models' && !seen2.authorization, seen2);

// an edit, with Ask before edits on: it waits as a card until Apply; then Undo this reply takes it back
app.ai.askBox.checked = true; app.ai.askBox.dispatchEvent(new Event('change'));
const n0 = Object.keys(app.project.components).length;
app.ai.input.value = 'Please place a 10k resistor';
const sent = app.ai.sendFromInput();
let card = null;
for (let i = 0; i < 100 && !(card = win.querySelector('.ai-card.waiting')); i++) await tick();
check('card waits', !!card && /Place Resistor \(10k\)/.test(card.textContent) && Object.keys(app.project.components).length === n0, card?.textContent);
[...card.querySelectorAll('button')].find((b) => b.textContent === 'Apply').click();
await sent;
const r3 = Object.values(app.project.components).find((c) => c.ref === `R${n0 + 1}`);
check('applied', !!r3 && r3.value === '10k' && win.querySelector('.ai-card.applied'));
check('one AI undo step', app.history.undoStack.at(-1)?.label === 'AI: place Resistor', app.history.undoStack.at(-1)?.label);
check('reply says so', new RegExp(`Placed R${n0 + 1}, a 10k resistor`).test(win.textContent));
const undoBtn = [...win.querySelectorAll('.ai-undo')].at(-1);
check('undo this reply offered', !!undoBtn);
undoBtn?.click(); await tick(100);
check('reply undone', Object.keys(app.project.components).length === n0 && /Undone\./.test(win.textContent));
app.ai.askBox.checked = false; app.ai.askBox.dispatchEvent(new Event('change'));

// a new chat clears the window and the conversation
app.ai.newChat();
check('new chat', !win.querySelector('.ai-msg') && app.ai.session.messages.length === 0);

// Settings has an AI section; Ctrl+I closes the window
await app.openAiSettings();
const sec = document.querySelector('.modal .set-group[data-sec="ai"]');
for (let i = 0; i < 50 && !/Server address/.test(sec?.textContent || ''); i++) await tick(); // it asks the main process about the key first
check('settings AI section', !!sec && /Provider/.test(sec.textContent) && /Server address/.test(sec.textContent), sec?.textContent.slice(0, 200));
document.querySelector('.modal-backdrop .modal-head .btn')?.click();
await tick();
document.dispatchEvent(new KeyboardEvent('keydown', { key: 'i', ctrlKey: true, bubbles: true }));
await tick();
check('ctrl+i closes', win.style.display === 'none');

await native.aiClearKey('local');
check('key removed', !(await native.aiHasKey('local')));
return { fails };
