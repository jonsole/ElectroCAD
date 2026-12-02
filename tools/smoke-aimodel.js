// The AI changes the 3D model of the Footprint open in the editor (#129): the editor shows it at
// once (no closing and reopening), a later edit in the editor keeps it (its old copy isn't written
// back), and Undo in the editor takes the AI's change back. The tool runs through the chat
// window's own context, as a reply's tool call would, without a provider.
const app = window.electrocad;
const fails = [];
const check = (name, cond, info) => { if (!cond) fails.push(name + (info !== undefined ? ' -> ' + JSON.stringify(info) : '')); };
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const answer = async (text) => { await tick(); const m = [...document.querySelectorAll('.modal')].at(-1); m.querySelector('input').value = text; [...m.querySelectorAll('button')].find((b) => b.textContent === 'OK').click(); await tick(); };

// a Library of the user's with an SOIC-8 copied in, open in the Footprint editor's 3D view
app.setWorkspace('library');
await tick();
const lt = app.libraryTab;
const made = lt.createLibrary(); await answer('AI models'); await made;
lt.pickFootprint(document.body, (fp) => lt.addFootprint(fp));
await tick();
const pk = document.querySelector('.fp-picker'); const q = pk.querySelector('input[type=search]'); q.value = 'SOIC-8_'; q.dispatchEvent(new Event('input'));
pk.querySelector('.lb-item[data-footprint]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await tick();
const fe = lt.fpe, lib = fe.lib, name = fe.draft?.name;
check('opened', app.libMode === 'footprint' && /^SOIC-8_/.test(name || ''), name);
document.querySelector('[data-ws="library"] .lib-mode-bar .segmented button[data-id="3d"]').click();
for (let i = 0; i < 100 && !fe.model3d.viewer; i++) await tick(50);
const v = fe.model3d.viewer;
if (!v) return { fails: ['no viewer: ' + fe.model3d.error] };
const h0 = v.bounds().max[2];

// the AI makes it a generated SOIC 3 mm tall, through the chat window's context
await app.toggleAi();
for (let i = 0; i < 50 && !app.ai; i++) await tick();
const scope = app.ai.session.getScope();
const tool = scope.tools.find((t) => t.name === 'set_footprint_model');
const r = await tool.run(scope.ctx, { footprint: name, library: lib.name, generator: 'soic', params: { height: 3 } });
await tick(100);
check('tool ran', r && r.height > 2.9, r);
const tall = (m) => m?.generator === 'soic' && m.params?.height === 3e6;
check('editor shows it', tall(fe.draft.model), fe.draft.model);
check('3D view shows it', v.bounds().max[2] > 2.9 && v.bounds().max[2] > h0 + 1, [h0, v.bounds().max[2]]);
check('undo step', fe.history.undoStack.at(-1)?.label === 'AI: change the footprint', fe.history.undoStack.at(-1)?.label);

// the user's next edit in the editor keeps the AI's model in the Library
fe.edit('Rename', (d) => { d.name = 'SOIC8_AI_model'; });
await lt.flush?.();
check('kept', tall(lib.footprints[fe.fpId].model) && lib.footprints[fe.fpId].name === 'SOIC8_AI_model', lib.footprints[fe.fpId].model);

// Undo here: the rename, then the AI's change
fe.undo(); fe.undo();
await lt.flush?.();
check('undone', !tall(lib.footprints[fe.fpId].model) && v.bounds().max[2] < 2.9, lib.footprints[fe.fpId].model);
fe.redo(); fe.redo();
check('redone', tall(lib.footprints[fe.fpId].model) && fe.draft.name === 'SOIC8_AI_model');
await app.toggleAi();
return { fails };
