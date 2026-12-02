// Board 3D preview journey (#40): two resistors on a board, one flipped to the back; the toolbar's
// 3D switch shows the board and their bodies; moving a part rebuilds it; a click on a body selects
// its Footprint; Home frames; a drawing tool, or 2D, goes back to the 2D view as it was.
const app = window.electrocad;
const fails = [];
const check = (name, cond, info) => { if (!cond) fails.push(name + (info !== undefined ? ' -> ' + JSON.stringify(info) : '')); };
const tick = (ms = 50) => new Promise((r) => setTimeout(r, ms));
const L = window.electrocadLib, G = 1270000, MM = 1e6;
const part = (n) => app.workspace('schematic').editor.parts.find((x) => x.name === n);
app.edit('demo', (pr) => {
  const s = pr.schematic.sheets[0];
  L.project.addComponent(pr, s, part('Resistor'), [G * 20, G * 20]);
  L.project.addComponent(pr, s, part('Resistor'), [G * 40, G * 20]);
  pr.board.outline = [{ type: 'rect', a: [0, 0], b: [30 * MM, 20 * MM], layer: 'Edge.Cuts' }];
});
app.setWorkspace('board');
const ws = app.workspace('board'), ed = ws.editor;
document.dispatchEvent(new KeyboardEvent('keydown', { key: 'F8', bubbles: true }));
[...document.querySelector('.annotate-modal').querySelectorAll('button')].find((b) => b.textContent === 'Apply').click();
app.edit('place', (pr) => {
  const [a, b] = pr.board.footprints;
  a.at = [10 * MM, 10 * MM]; b.at = [20 * MM, 10 * MM]; b.side = 'B';
});
await tick(200);
const zoom = ws.view.view.scale, centre = ws.view.view.toWorld([100, 100]);

const seg = document.querySelector('[data-ws="board"] .segmented button[data-id="3d"]');
check('button live', seg && !seg.disabled && !seg.classList.contains('later'), seg?.className);
seg.click();
for (let i = 0; i < 100 && !ed.view3d.viewer; i++) await tick();
const v3 = ed.view3d, v = v3.viewer;
if (!v) return { fails: ['no viewer: ' + v3.error] };
await tick(300);
check('shown', v3.on && !v3.host.hidden && v3.host.clientWidth > 100);
check('button active', seg.classList.contains('active'));
const b = v.bounds();
check('board and bodies', b && Math.abs(b.max[0] - 30) < 0.01 && b.max[2] > 0.3 && b.min[2] < -1.8, b);
const [fa, fb] = ed.board.footprints;
check('bodies keyed', v.meshes.has(`fp:${fa.id}`) && v.meshes.has(`fp:${fb.id}`));
check('hint', /3D preview/.test(ws.hint.textContent), ws.hint.textContent);
check('strip', !ed.strip.el.hidden && /Iso/.test(ed.strip.el.textContent), ed.strip.el.textContent);

// an edit rebuilds it: move the top part right by 5 mm
const before = v3.sig;
app.edit('move', (pr) => { pr.board.footprints[0].at = [15 * MM, 10 * MM]; });
await tick(400);
check('rebuilt', v3.sig !== before);
const box = (key) => { const m = v.meshes.get(key); m.geometry.computeBoundingBox(); return m.geometry.boundingBox; };
check('moved', Math.abs((box(`fp:${fa.id}`).min.x + box(`fp:${fa.id}`).max.x) / 2 - 15) < 0.6, box(`fp:${fa.id}`));

// click the top body: its Footprint is selected
v.view('top');
const [x, y] = v.toClient(15, -10, 0.5);
const key = v.pick(x, y);
v3.pick(key);
check('picked', key === `fp:${fa.id}` && ed.fpSel.has(fa.id) && ed.fpSel.size === 1, key);
check('hint names it', /R\d selected/.test(ws.hint.textContent), ws.hint.textContent);
document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
check('keys stay in 3D', v3.on && app.project.board.footprints.length === 2);

// a drawing tool goes back to 2D, the view as it was
document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
ed.setTool('route');
check('back to 2D', !v3.on && v3.host.hidden && !seg.classList.contains('active'));
check('2D view kept', ws.view.view.scale === zoom && ws.view.view.toWorld([100, 100]).every((c, i) => Math.abs(c - centre[i]) < 1), [zoom, ws.view.view.scale]);
ed.setTool('select');
seg.click(); await tick(300);
check('again', v3.on && !v3.host.hidden);
document.querySelector('[data-ws="board"] .segmented button[data-id="2d"]').click();
check('2D button', !v3.on && v3.host.hidden);
seg.click(); await tick(300); // leave it showing for the screenshot
v.view('iso');
return { fails };
