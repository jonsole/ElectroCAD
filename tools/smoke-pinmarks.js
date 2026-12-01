// Pin marks and overbars (#63): in the Symbol editor, a Pin's name takes ~{…} markup, its Mark
// (inverted, clock) and what it Shows are set from Properties; placed, the Schematic and the
// print draw the overbar and the marks, with the markup itself never shown.
const app = window.electrocad;
const fails = [];
const check = (name, cond, info) => { if (!cond) fails.push(name + (info !== undefined ? ' -> ' + JSON.stringify(info) : '')); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const G = 1270000;
app.setWorkspace('library');
const ws = app.workspace('library');
const tick = () => new Promise((r) => setTimeout(r, 30));
const answer = async (text) => { await tick(); const m = [...document.querySelectorAll('.modal')].at(-1); const i = m.querySelector('input'); i.value = text; [...m.querySelectorAll('button')].find((b) => b.textContent === 'OK').click(); await tick(); };
const lt = app.libraryTab;
// a Library, a Part 'Marks' with one Unit on a new Symbol, open in the Symbol editor
const made = lt.createLibrary(); await answer('My parts'); await made;
const np = lt.newPart(); await answer('Marks'); await np;
const symId = lt.newSymbol('Marks');
lt.page.edit('Add unit', (p) => { p.units.push({ name: 'A', symbol: symId }); });
lt.openItem('symbol', symId, { from: 'marks' });
const ed = lt.sym;
ed.edit('Clear', (d) => { d.graphics = []; });
const key = (k, more = {}) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...more }));
const click = (x, y) => {
  const r = ws.view.canvas.getBoundingClientRect(); const [sx, sy] = ws.view.view.toScreen([x * G, y * G]);
  const o = { clientX: r.left + sx, clientY: r.top + sy, button: 0, buttons: 1, bubbles: true, cancelable: true, pointerId: 9, detail: 1 };
  ws.view.canvas.dispatchEvent(new PointerEvent('pointermove', { ...o, buttons: 0 }));
  ws.view.canvas.dispatchEvent(new PointerEvent('pointerdown', o)); ws.view.canvas.dispatchEvent(new PointerEvent('pointerup', { ...o, buttons: 0 }));
};
key('p'); click(-6, -2); click(-6, 2); click(6, 0);
key('b'); click(-2, -3); click(2, 3);
ed.setTool('select');
const props = () => document.querySelector('.lib-props');
const set = (label, v) => { const el = props().querySelector(`[aria-label="${label}"]`); el.value = v; el.dispatchEvent(new Event('change')); };
// pin 1: an active-low reset, inverted, its name only
ed.selection = new Set(['pin:0']); ed.refresh(); ed.openProperties(); await wait(50);
set('Name', '~{RST}'); await wait(20);
set('Mark', 'inverted'); await wait(20);
set('Shows', 'name'); await wait(20);
let p = ed.draft.pins[0];
check('pin1', p.name === '~{RST}' && p.shape === 'inverted' && p.showNumber === false && p.showName === undefined, p);
// pin 2: a clock
ed.selection = new Set(['pin:1']); ed.refresh(); ed.openProperties(); await wait(50);
set('Name', 'CLK'); await wait(20); set('Mark', 'clock'); await wait(20);
check('pin2', ed.draft.pins[1].shape === 'clock');
// both: neither shown, then back; the mark cleared back to none
ed.selection = new Set(['pin:0', 'pin:1']); ed.refresh(); ed.openProperties(); await wait(50);
set('Shows', 'none'); await wait(20);
check('multi-none', ed.draft.pins.slice(0, 2).every((q) => q.showName === false && q.showNumber === false));
set('Shows', 'both'); await wait(20);
check('multi-both', ed.draft.pins.slice(0, 2).every((q) => q.showName === undefined && q.showNumber === undefined));
ed.selection = new Set(['pin:2']); ed.refresh(); ed.openProperties(); await wait(50);
set('Name', 'Q'); set('Mark', 'inverted-clock'); await wait(20); set('Mark', 'line'); await wait(20);
check('mark-cleared', !('shape' in ed.draft.pins[2]));
ed.selection = new Set(['pin:0']); ed.refresh(); ed.openProperties(); await wait(50); set('Shows', 'name'); await wait(20);
// a footprint for it (pins connect by name), so it shows pad numbers when placed
lt.openItem('part', 'marks');
const fpId = lt.newFootprint('Marks_3');
lt.lib.footprints[fpId].pads = [1, 2, 3].map((n) => ({ number: String(n), at: [n * 2540000, 0], shape: 'rect', size: [1000000, 1000000], layers: ['F.Cu'] }));
lt.page.addVariant(fpId);
await lt.flush();
// place it and draw it
const part = app.libraries[0].parts.marks;
check('saved', !!part && part.units.length === 1);
app.edit('place', (pr) => { const L = window.electrocadLib; L.project.addComponent(pr, pr.schematic.sheets[0], part, [40 * G, 40 * G], { library: app.libraries[0] }); });
app.setWorkspace('schematic');
const sws = app.workspace('schematic');
sws.view.view.fit({ x0: 30 * G, y0: 34 * G, x1: 50 * G, y1: 46 * G }, sws.view.w, sws.view.h, 10);
sws.view.draw();
await wait(100);
// the print: the name without its markup
document.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', ctrlKey: true, bubbles: true }));
await wait(200);
const modal = () => document.querySelector('.print-modal') || document.querySelector('.modal');
const textSel = modal().querySelector('select[aria-label="Text"]');
textSel.value = 'sans'; textSel.dispatchEvent(new Event('change'));
await wait(150);
const svg = decodeURIComponent(modal().querySelector('.print-preview').src);
check('print-name', svg.includes('>RST<') && !svg.includes('~{'), svg.length);
document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
await wait(100);
return { fails };
