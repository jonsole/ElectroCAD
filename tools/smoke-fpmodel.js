// Footprint 3D model journey (#110): open the built-in SOIC-8, switch to 3D (a grey box stands in),
// make a Generated model (SOIC family fits first), raise its body, Convert to shapes, add a
// cylinder (it sits on top) and make it gold, pick it in the view, undo and redo, save; after a
// restart the saved footprint still has its model (smoke-fpmodel-restart.js).
const app = window.electrocad;
const fails = [];
const check = (name, cond, info) => { if (!cond) fails.push(name + (info !== undefined ? ' -> ' + JSON.stringify(info) : '')); };
const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
app.setWorkspace('library');
await frame();
// a Library of the user's, with the built-in SOIC-8 copied in (Built-in itself is read-only)
const tick = () => new Promise((r) => setTimeout(r, 30));
const answer = async (text) => { await tick(); const m = [...document.querySelectorAll('.modal')].at(-1); const i = m.querySelector('input'); i.value = text; [...m.querySelectorAll('button')].find((b) => b.textContent === 'OK').click(); await tick(); };
const lt = app.libraryTab;
const made = lt.createLibrary(); await answer('Models'); await made;
lt.pickFootprint(document.body, (fp) => lt.addFootprint(fp));
await tick();
const pk = document.querySelector('.fp-picker'); const q = pk.querySelector('input[type=search]'); q.value = 'SOIC-8_'; q.dispatchEvent(new Event('input'));
pk.querySelector('.lb-item[data-footprint]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await tick();
const fe = lt.fpe;
check('opened', app.libMode === 'footprint' && fe.draft?.name.startsWith('SOIC-8_'), fe.draft?.name);
document.querySelector('[data-ws="library"] .lib-mode-bar .segmented button[data-id="3d"]').click();
for (let i = 0; i < 100 && !fe.model3d.viewer; i++) await new Promise((r) => setTimeout(r, 50));
const v = fe.model3d.viewer, host = fe.model3d.host;
if (!v) return { fails: ['no-viewer: ' + fe.model3d.error] };
check('3d-shown', fe.model3d.on && v && !host.hidden && host.clientWidth > 100, { on: fe.model3d.on, v: !!v, hidden: host.hidden });
check('model-card', fe.cards.card('model').isOpen && !!fe.modelEl.querySelector('select[aria-label="Source"]'));
check('placeholder', v && v.bounds() && v.bounds().max[2] > 0.9, v?.bounds());
check('2d-tools-off', fe.toolBtn.pad.disabled);
const card = () => fe.modelEl;
const pickSel = (label, value) => { const s = card().querySelector(`select[aria-label="${label}"]`); s.value = value; s.dispatchEvent(new Event('change')); };
const setNum = (label, value) => { const i = card().querySelector(`input[aria-label="${label}"]`); i.value = String(value); i.dispatchEvent(new Event('change')); };
pickSel('Source', 'generated');
check('generated', fe.draft.model?.source === 'generated' && fe.draft.model.generator === 'soic', fe.draft.model);
const fam = [...card().querySelectorAll('select[aria-label="Family"] option')].map((o) => o.value);
check('family-first', fam[0] === 'soic', fam);
const h0 = v.bounds().max[2];
setNum('Body height', 3);
check('taller', v.bounds().max[2] > h0 + 1, [h0, v.bounds().max[2]]);
[...card().querySelectorAll('button')].find((b) => /Convert to shapes/.test(b.textContent)).click();
check('converted', fe.draft.model.source === 'shapes' && fe.draft.model.shapes.length > 8, fe.draft.model.source);
const n0 = fe.draft.model.shapes.length;
fe.model3d.addShape('cylinder');
const cyl = fe.draft.model.shapes.at(-1);
check('cylinder', cyl.kind === 'cylinder' && fe.model3d.sel === cyl.id && cyl.at[2] > 3e6, cyl);
pickSel('Material', 'gold');
check('gold', fe.draft.model.shapes.at(-1).material === 'gold');
// a click on the cylinder in the view selects it (after selecting nothing)
fe.model3d.select(null);
v.view('top');
const [x, y] = v.toClient(cyl.at[0] / 1e6, -cyl.at[1] / 1e6, 5);
check('picked', v.pick(x, y) === `shape:${cyl.id}`, v.pick(x, y));
fe.undo();
check('undo', fe.draft.model.shapes.at(-1).material !== 'gold');
fe.redo();
check('redo', fe.draft.model.shapes.at(-1).material === 'gold' && fe.draft.model.shapes.length === n0 + 1);
fe.edit('Rename', (d) => { d.name = 'Smoke_SOIC8_3D'; });
await lt.flush();
check('saved', app.libraries[0].footprints[fe.fpId]?.model?.source === 'shapes');
localStorage.setItem('smoke.fpm', app.libraries[0].id);
// back to 2D: the canvas shows, the 3D view hides
document.querySelector('[data-ws="library"] .lib-mode-bar .segmented button[data-id="2d"]').click();
check('2d', !fe.model3d.on && host.hidden && !fe.toolBtn.pad.disabled);
document.querySelector('[data-ws="library"] .lib-mode-bar .segmented button[data-id="3d"]').click();
await frame();
v.view('iso');
return { fails };
