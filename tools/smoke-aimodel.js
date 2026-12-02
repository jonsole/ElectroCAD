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

// #148: the AI moves a pad and sets the body of the open footprint: the editor shows both at once,
// and Undo there takes them back
const x0 = fe.draft.pads[0].at[0], fab0 = JSON.stringify(fe.draft.graphics.filter((g) => g.layer === 'F.Fab'));
const ep = scope.tools.find((t) => t.name === 'edit_pads'), so = scope.tools.find((t) => t.name === 'set_footprint_outline');
const er = await ep.run(scope.ctx, { footprint: 'SOIC8_AI_model', library: lib.name, change: [{ pad: '1', move: [-0.5, 0] }] });
await tick(100);
check('pad moved in the editor', fe.draft.pads[0].at[0] === x0 - 500000 && fe.draft.pads[1].at[0] !== x0 - 500000, [x0, fe.draft.pads[0].at[0], er.problems]);
await so.run(scope.ctx, { footprint: 'SOIC8_AI_model', library: lib.name, body: { size: [4.2, 5.2] } });
await tick(100);
const fab = fe.draft.graphics.find((g) => g.layer === 'F.Fab');
check('body in the editor', fab && fab.a[0] === -2100000 && fab.b[1] === 2600000, fab);
check('footprint undo steps', fe.history.undoStack.slice(-2).every((s) => s.label === 'AI: change the footprint'), fe.history.undoStack.slice(-2).map((s) => s.label));
fe.undo(); fe.undo();
await lt.flush?.();
check('footprint undone', fe.draft.pads[0].at[0] === x0 && JSON.stringify(fe.draft.graphics.filter((g) => g.layer === 'F.Fab')) === fab0 && lib.footprints[fe.fpId].pads[0].at[0] === x0);

// #156: the AI moves one shape of the open footprint's model by name: the generated model becomes
// shapes, the editor shows the move, and Undo there takes it back
const ms = scope.tools.find((t) => t.name === 'edit_model_shapes');
const before3d = fe.draft.model;
const mr = await ms.run(scope.ctx, { footprint: 'SOIC8_AI_model', library: lib.name, change: [{ shape: 'Body', move: [0, 0, 1] }] });
await tick(100);
check('shapes in the editor', fe.draft.model?.source === 'shapes' && /now its/.test(mr.converted || '') && fe.draft.model.shapes.find((x) => x.name === 'Body')?.at[2] > 900000, [mr.converted, fe.draft.model?.source]);
check('shapes undo step', fe.history.undoStack.at(-1)?.label === 'AI: change the footprint');
fe.undo();
await lt.flush?.();
check('shapes undone', JSON.stringify(fe.draft.model) === JSON.stringify(before3d) && lib.footprints[fe.fpId].model?.source !== 'shapes', fe.draft.model?.source);
await app.toggleAi();
return { fails };
