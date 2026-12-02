// DabbleCAD in and out: a Footprint's model goes to DabbleCAD from the Model card and comes back by
// Import model… where it was; DabbleCAD's own 3MF export of it imports with its parts and colours (one
// undo step); the Board's 3D strip exports the populated board as a .dabble design.
const app = window.electrocad, native = window.electroNative;
const fails = [];
const check = (name, cond, info) => { if (!cond) fails.push(name + (info !== undefined ? ' -> ' + JSON.stringify(info) : '')); };
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const answer = async (text) => { await tick(); const m = [...document.querySelectorAll('.modal')].at(-1); m.querySelector('input').value = text; [...m.querySelectorAll('button')].find((b) => b.textContent === 'OK').click(); await tick(); };
const L = window.electrocadLib, G = 1270000, MM = 1e6;
const stamp = Date.now();
const box = (b) => [...b.min, ...b.max].map((v) => Math.round(v * 100) / 100 + 0);

// a Library of the user's with an SOIC-8 copied in, open in the Footprint editor's 3D view
app.setWorkspace('library');
await tick();
const lt = app.libraryTab;
const made = lt.createLibrary(); await answer('Dabble models'); await made;
lt.pickFootprint(document.body, (fp) => lt.addFootprint(fp));
await tick();
const pk = document.querySelector('.fp-picker'); const q = pk.querySelector('input[type=search]'); q.value = 'SOIC-8_'; q.dispatchEvent(new Event('input'));
pk.querySelector('.lb-item[data-footprint]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await tick();
const fe = lt.fpe;
document.querySelector('[data-ws="library"] .lib-mode-bar .segmented button[data-id="3d"]').click();
for (let i = 0; i < 100 && !fe.model3d.viewer; i++) await tick(50);
const v = fe.model3d.viewer;
if (!v) return { fails: ['no viewer: ' + fe.model3d.error] };
const card = () => fe.modelEl;
const btn = (label) => [...card().querySelectorAll('button')].find((b) => b.textContent.trim() === label);
check('buttons', btn('Import model…') && btn('Export to DabbleCAD…') && !btn('Import model…').disabled);
const before = box(v.bounds()), gen = fe.draft.model;

// Export to DabbleCAD… writes a design: the model's shapes and the board and pads for reference
const out = `/tmp/electrocad-smoke-${stamp}.dabble`;
await native.smokeDialog(out);
await fe.model3d.exportDabble();
await native.smokeDialog(out);
const back = await native.importBytes('model3d');
const design = JSON.parse(new TextDecoder().decode(back[0].bytes));
check('exported', design.app === 'DabbleCAD' && design.nodes.some((n) => n.name === 'Body') && design.nodes.some((n) => n.electrocad === 'reference'), design.nodes?.map((n) => n.name));

// ...and Import model… takes it back as an Imported mesh in the same place (the reference parts left out)
await native.smokeDialog(out);
btn('Import model…').click();
for (let i = 0; i < 100 && fe.draft.model?.source !== 'mesh'; i++) await tick(50);
const m = fe.draft.model;
check('imported', m?.source === 'mesh' && m.parts.length === 10 && m.parts[0].name === 'Body' && !m.parts.some((p) => /reference/i.test(p.name)), m?.parts?.map((p) => p.name));
await tick(300);
check('same place', JSON.stringify(box(v.bounds())) === JSON.stringify(before), [before, box(v.bounds())]);
check('mesh card', /10 parts/.test(card().textContent) && !!btn('Centre on the footprint'), card().textContent.slice(0, 300));
check('one undo step', /^Import /.test(fe.history.undoStack.at(-1)?.label || ''), fe.history.undoStack.at(-1)?.label);
fe.undo();
check('undone', fe.draft.model?.generator === gen.generator && fe.draft.model?.source !== 'mesh', fe.draft.model);

// DabbleCAD's own 3MF export of that design: parts and colours as DabbleCAD shows them
await native.smokeDialog('test/fixtures/dabble/soic.3mf');
btn('Import model…').click();
for (let i = 0; i < 100 && fe.draft.model?.source !== 'mesh'; i++) await tick(50);
const m3 = fe.draft.model;
check('3mf', m3?.source === 'mesh' && m3.parts.length === 10 && m3.parts[0].name === 'Body' && m3.parts[0].color === '#262626' && m3.parts[1].color === '#c9ccd1', m3?.parts?.map((p) => [p.name, p.color]));
await lt.flush?.();
check('kept in the library', fe.lib.footprints[fe.fpId].model?.source === 'mesh');

// the Board's 3D strip: Export to DabbleCAD saves the populated board
const part = (n) => app.workspace('schematic').editor.parts.find((x) => x.name === n);
app.edit('demo', (pr) => {
  const s = pr.schematic.sheets[0];
  L.project.addComponent(pr, s, part('Resistor'), [G * 20, G * 20]);
  L.project.addComponent(pr, s, part('Resistor'), [G * 40, G * 20]);
  pr.board.outline = [{ type: 'rect', a: [0, 0], b: [30 * MM, 20 * MM], layer: 'Edge.Cuts' }];
});
app.setWorkspace('board');
const ed = app.workspace('board').editor;
document.dispatchEvent(new KeyboardEvent('keydown', { key: 'F8', bubbles: true }));
[...document.querySelector('.annotate-modal').querySelectorAll('button')].find((b) => b.textContent === 'Apply').click();
app.edit('place', (pr) => { const [a, b] = pr.board.footprints; a.at = [10 * MM, 10 * MM]; b.at = [20 * MM, 10 * MM]; b.side = 'B'; });
document.querySelector('[data-ws="board"] .segmented button[data-id="3d"]').click();
for (let i = 0; i < 100 && !ed.view3d.viewer; i++) await tick(50);
await tick(300);
const exp = [...ed.strip.el.querySelectorAll('button')].find((b) => /DabbleCAD/.test(b.textContent));
check('strip button', !!exp);
const bout = `/tmp/electrocad-smoke-board-${stamp}.dabble`;
await native.smokeDialog(bout);
exp?.click();
await tick(300);
await native.smokeDialog(bout);
const bb = await native.importBytes('model3d');
const bd = bb && JSON.parse(new TextDecoder().decode(bb[0].bytes));
check('board exported', bd?.app === 'DabbleCAD' && bd.nodes.map((n) => n.name).sort().join() === 'Board,R1,R2', bd?.nodes?.map((n) => n.name));
document.querySelector('[data-ws="board"] .segmented button[data-id="2d"]').click();
return { fails };
