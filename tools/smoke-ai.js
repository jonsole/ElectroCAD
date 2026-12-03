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

// a new chat clears the window and the conversation; the old one is saved on this computer
await tick(400); // the save after each reply waits a moment
app.ai.newChat();
check('new chat', !win.querySelector('.ai-msg') && app.ai.session.messages.length === 0);
const saved = await native.listChats();
const mine = saved.filter((c) => c.projectId === app.project.id);
check('chat saved', mine.length === 1 && /How many components/.test(mine[0].title) && mine[0].count === 2, saved);

// Chats lists it; opening it shows the conversation again, ready to carry on
app.ai.historyBtn.click();
let row = null;
for (let i = 0; i < 50 && !(row = win.querySelector('.ai-chat-row')); i++) await tick();
check('chats list', !!row && /How many components/.test(row.textContent) && /2 messages/.test(row.textContent), win.querySelector('.ai-panel')?.textContent);
row?.querySelector('.ai-chat-open').click();
for (let i = 0; i < 50 && !win.querySelector('.ai-resumed'); i++) await tick();
check('chat reopened', [...win.querySelectorAll('.ai-user')].length === 2 && new RegExp(`The project has ${n} components`).test(win.textContent) && !win.querySelector('.ai-undo'), win.querySelector('.ai-list')?.textContent.slice(0, 300));
check('conversation back', app.ai.session.messages.length > 2 && app.ai.chat?.id === mine[0].id);

// the chat's words can be selected and copied: Ctrl+C copies them, not the Schematic's selection
const lastCopy = async () => { await tick(100); const t = await native.readClipboard(); await native.copyText(''); return t; };
await native.copyText('');
const said = win.querySelector('.ai-bot .ai-body');
check('selectable', getComputedStyle(said).userSelect === 'text' && getComputedStyle(win.querySelector('.ai-head')).userSelect === 'none', getComputedStyle(said).userSelect);
const range = document.createRange(); range.selectNodeContents(said);
getSelection().removeAllRanges(); getSelection().addRange(range);
const schClip = app.workspace('schematic').editor.clipboard;
document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, bubbles: true }));
const clip = await lastCopy();
check('ctrl+c copies the chat', new RegExp(`The project has ${n} components`).test(clip) && app.workspace('schematic').editor.clipboard === schClip, clip);
check('selection kept', !getSelection().isCollapsed && said.contains(getSelection().anchorNode));
// right-click a message: Copy (the selection) and Copy message
said.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 200 }));
const menu = document.querySelector('.menu');
check('copy menu', !!menu && /Copy message/.test(menu.textContent), menu?.textContent);
[...(menu?.querySelectorAll('.menu-item') || [])].find((b) => /Copy message/.test(b.textContent))?.click();
check('copy message', new RegExp(`The project has ${n} components`).test(await lastCopy()));
// a click outside the chat lets go of the text, so Ctrl+C belongs to the editor again
document.querySelector('[data-ws="schematic"] canvas')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
check('click outside drops it', getSelection().isCollapsed);
app.ai.newChat();

// project notes: edited in the window, kept in the project (one undo step)
app.ai.notesBtn.click();
const notes = win.querySelector('.ai-notes');
check('notes panel', !!notes && notes.value === '');
notes.value = 'Use an LDO for 3V3.';
[...win.querySelectorAll('.ai-panel button')].find((b) => b.textContent === 'Save').click();
check('notes saved', app.project.notes === 'Use an LDO for 3V3.' && app.history.undoStack.at(-1)?.label === 'Project notes', app.project.notes);
app.history.undo();
check('notes undone', !app.project.notes);

// the AI looks at a 3D model (#147): the picture goes to the model with the tool's result, and shows in its box
app.ai.newChat();
app.ai.input.value = 'Look at the SOIC-8 model';
await app.ai.sendFromInput();
const looked = [...app.ai.replyEls.values()].at(-1);
check('the model saw the picture', /I saw a picture \(\d+ characters\)/.test(looked?.el.textContent || ''), looked?.el.textContent.slice(0, 300));
const pic = looked?.el.querySelector('.ai-chip img.ai-tool-pic');
check('picture in the chip', !!pic && looked.el.querySelector('.ai-chip').open && /render footprint model/.test(looked.el.querySelector('.ai-chip summary').textContent));
pic?.click(); await tick();
check('bigger on a click', !!document.querySelector('.ai-pic-modal .ai-pic-full'));
document.querySelector('.modal-backdrop .modal-head .btn')?.click();
await tick();
app.ai.newChat();

// the AI reads a datasheet's drawing (#151): page 2 of a PDF on the web (fetched by the desktop app,
// opened with pdf.js), then of a PDF attached in the chat, comes back to the model as a picture
app.ai.input.value = 'Read the datasheet drawing';
await app.ai.sendFromInput();
const read = [...app.ai.replyEls.values()].at(-1);
check('pdf from the web: picture', /I saw a picture \(\d+ characters\)/.test(read?.el.textContent || ''), read?.el.textContent.slice(0, 400));
check('pdf chip', /read pdf pages/.test(read?.el.querySelector('.ai-chip summary')?.textContent || '') && !!read.el.querySelector('.ai-chip img.ai-tool-pic'));
check('pdf text', /Package Dimensions: SOT-23-5/.test(read?.el.querySelector('.ai-chip pre:last-of-type')?.textContent || read?.el.textContent || ''));
app.ai.newChat();
const pdfBytes = new Uint8Array(await (await fetch(`${fakeUrl}/datasheet.pdf`)).arrayBuffer());
await app.ai.attachPdf('TST1234.pdf', pdfBytes);
check('pdf pending', /TST1234\.pdf \(2 KB\)/.test(win.querySelector('.ai-pending')?.textContent || ''), win.querySelector('.ai-pending')?.textContent);
app.ai.input.value = 'Here is the datasheet';
await app.ai.sendFromInput();
const att = [...app.ai.replyEls.values()].at(-1);
check('attached pdf: picture', /I saw a picture/.test(att?.el.textContent || '') && win.querySelector('.ai-pending').style.display === 'none', att?.el.textContent.slice(0, 400));
check('attached pdf shown', [...win.querySelectorAll('.ai-user')].some((m) => /PDF: TST1234\.pdf/.test(m.textContent)));
await native.smokeShot('/tmp/electrocad-ai-pdf.png');
{ // the page as the AI saw it, to look at (the save adds .ecad)
  const src = att?.el.querySelector('.ai-chip img.ai-tool-pic')?.src || '', bin = atob(src.slice(src.indexOf(',') + 1)), b = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
  await native.smokeDialog('/tmp/electrocad-ai-pdf-page.jpg.ecad'); await native.exportFile('page.jpg', b, 'project');
}
app.ai.newChat();

// a reply's usage shows under it: requests, tokens, the share from the cache, and the cost at list prices
{
  const r = { id: 'usage1', kind: 'reply', text: 'Done.', chips: [], cards: [], sources: [], error: null, refusal: null, done: true, edits: 0, restored: true,
    usage: { input: 1200, cacheRead: 40000, cacheWrite: 3000, cacheWrite1h: 0, output: 2100, requests: 3 }, model: 'claude-opus-5-5' };
  app.ai._event({ type: 'reply', reply: r });
  app.ai._event({ type: 'done', reply: r });
  const line = [...win.querySelectorAll('.ai-usage')].at(-1)?.textContent || '';
  check('usage line', /^≈ \$0\.07 · 3 requests · 44k tokens in \(90% from the cache\) · 2\.1k out$/.test(line), line);
}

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
