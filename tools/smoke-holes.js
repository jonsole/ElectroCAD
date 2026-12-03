// Holes and rounded boxes in the Model card (#149): a shapes model of one box, rounded; an extrusion
// along Y made a stadium and then a hole: the box is cut once the hole kernel (manifold-3d, loaded
// only now) is in; undo makes it a solid again.
const app = window.electrocad;
const fails = [];
const check = (name, cond, info) => { if (!cond) fails.push(name + (info !== undefined ? ' -> ' + JSON.stringify(info) : '')); };
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
app.setWorkspace('library');
await tick();
const answer = async (text) => { await tick(); const m = [...document.querySelectorAll('.modal')].at(-1); const i = m.querySelector('input'); i.value = text; [...m.querySelectorAll('button')].find((b) => b.textContent === 'OK').click(); await tick(); };
const lt = app.libraryTab;
const made = lt.createLibrary(); await answer('Holes'); await made;
lt.pickFootprint(document.body, (fp) => lt.addFootprint(fp));
await tick();
const pk = document.querySelector('.fp-picker'); const q = pk.querySelector('input[type=search]'); q.value = 'SOIC-8_'; q.dispatchEvent(new Event('input'));
pk.querySelector('.lb-item[data-footprint]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await tick();
const fe = lt.fpe;
document.querySelector('[data-ws="library"] .lib-mode-bar .segmented button[data-id="3d"]').click();
for (let i = 0; i < 100 && !fe.model3d.viewer; i++) await tick(50);
const v = fe.model3d.viewer;
if (!v) return { fails: ['no-viewer: ' + fe.model3d.error] };
const card = () => fe.modelEl;
const pickSel = (label, value) => { const s = card().querySelector(`select[aria-label="${label}"]`); s.value = value; s.dispatchEvent(new Event('change')); };
const setNum = (label, value) => { const i = card().querySelector(`input[aria-label="${label}"]`); i.value = String(value); i.dispatchEvent(new Event('change')); };
const press = (text) => [...card().querySelectorAll('button')].find((b) => b.textContent.trim() === text).click();
const tris = (id) => { const m = v.meshes.get(`shape:${id}`); return m ? m.geometry.attributes.position.count / 3 : 0; };
pickSel('Source', 'shapes');
const box = fe.draft.model.shapes[0];
check('a-box', box?.kind === 'box' && tris(box.id) === 12, [box?.kind, tris(box?.id)]);
fe.model3d.select(box.id);
setNum('Corner radius', 0.5);
check('rounded', fe.draft.model.shapes[0].radius === 0.5e6 && tris(box.id) > 12, tris(box.id));
const before = tris(box.id);
// an extrusion along Y, a stadium, through the box's front
fe.model3d.addShape('extrude');
const ex = fe.draft.model.shapes.at(-1);
pickSel('Axis', 'y');
setNum('Start Y', -5);
setNum('Length', 10);
press('Stadium');
check('stadium', fe.draft.model.shapes.at(-1).axis === 'y' && fe.draft.model.shapes.at(-1).outline.steps.some((s) => s.mid), fe.draft.model.shapes.at(-1));
fe.edit('Opening outline', (d) => { const s = d.model.shapes.at(-1); s.outline = { start: [-1e6, 0.3e6], steps: [{ to: [1e6, 0.3e6] }, { to: [1e6, 1e6] }, { to: [-1e6, 1e6] }, { to: [-1e6, 0.3e6] }] }; });
pickSel('Makes', 'hole');
check('hole', fe.draft.model.shapes.at(-1).hole === true);
check('hole-row', /hole/.test(card().querySelector(`.model-shape[data-shape="${ex.id}"]`)?.textContent || ''));
// the kernel loads on demand, then the view is drawn again with the box cut
for (let i = 0; i < 200 && tris(box.id) <= before; i++) await tick(50);
check('cut', tris(box.id) > before, [before, tris(box.id)]);
check('ghost', v.meshes.get(`shape:${ex.id}`)?.material.opacity < 0.5);
fe.undo();
check('undo', !fe.draft.model.shapes.at(-1).hole && tris(box.id) === before, tris(box.id));
fe.redo();
check('redo', fe.draft.model.shapes.at(-1).hole && tris(box.id) > before);
await lt.flush();
return { fails };
