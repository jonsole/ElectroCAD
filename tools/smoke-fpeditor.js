// Footprint editor journey (#19, #111): in a new Library, a new Footprint drawn by hand (two pads,
// one turned through-hole; a courtyard); the problems update; it's in the Library as you go; the
// Generator makes a 2x3 pin header with a live preview, as another Footprint; a new Part gets the
// hand-made one as a footprint variant, its two pins connected by name; it survives a restart.
const app = window.electrocad;
const fails = [];
const check = (name, cond, info) => { if (!cond) fails.push(name + (info !== undefined ? ' -> ' + JSON.stringify(info) : '')); };
const MM = 1e6;
app.setWorkspace('library');
await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); // the canvas is sized
const ws = app.workspace('library');
const tick = () => new Promise((r) => setTimeout(r, 30));
const answer = async (text) => { await tick(); const m = [...document.querySelectorAll('.modal')].at(-1); const i = m.querySelector('input'); i.value = text; [...m.querySelectorAll('button')].find((b) => b.textContent === 'OK').click(); await tick(); };
const menu = async (label) => { await tick(); const it = [...document.querySelectorAll('.menu .menu-item')].find((b) => b.textContent.includes(label)); it?.click(); await tick(); return !!it; };
const lt = app.libraryTab;
const made = lt.createLibrary(); await answer('My parts'); await made;
const fpId = lt.newFootprint();
lt.openItem('footprint', fpId);
const fe = lt.fpe;
check('mode', app.libMode === 'footprint' && ws.editor === fe);
const key = (k, more = {}) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...more }));
const click = (x, y) => {
  const r = ws.view.canvas.getBoundingClientRect(); const [sx, sy] = ws.view.view.toScreen([x * MM, y * MM]);
  const o = { clientX: r.left + sx, clientY: r.top + sy, button: 0, buttons: 1, bubbles: true, cancelable: true, pointerId: 31, detail: 1 };
  ws.view.canvas.dispatchEvent(new PointerEvent('pointermove', { ...o, buttons: 0 }));
  ws.view.canvas.dispatchEvent(new PointerEvent('pointerdown', o)); ws.view.canvas.dispatchEvent(new PointerEvent('pointerup', { ...o, buttons: 0 }));
};
fe.setTool('pad');
ws.view.view.fit({ x0: -5 * MM, y0: -4 * MM, x1: 5 * MM, y1: 4 * MM }, ws.view.w, ws.view.h, 10);
check('pad-tool', fe.tool === 'pad');
click(-1.5, 0); click(1.5, 0);
check('two-pads', fe.draft.pads.map((p) => `${p.number}@${p.at[0] / MM}`).join() === '1@-1.5,2@1.5', fe.draft.pads.map((p) => [p.number, p.at]));
// make pad 2 through-hole from Properties
key('Escape'); click(1.5, 0);
// selecting a pad shows its Properties (#123); nothing selected hides them; closed by hand, they stay closed for that pad
const propsOpen = () => !!fe.cards.card('props').isOpen;
check('props-on-select', propsOpen() && !!fe.propsEl.querySelector('select[aria-label="Type"]'));
click(0, 3.5);
check('props-off-empty', fe.selection.size === 0 && !propsOpen());
click(-1.5, 0);
check('props-follow', propsOpen());
fe.cards.card('props').el.querySelector('.card-close').click();
check('props-closed-by-hand', !propsOpen());
click(1.5, 0);
check('props-reopen', propsOpen());
const type = fe.propsEl.querySelector('select[aria-label="Type"]');
type.value = 'tht'; type.dispatchEvent(new Event('change'));
check('tht', fe.draft.pads[1].layers.includes('*.Cu') && fe.draft.pads[1].drill > 0);
check('warn-courtyard', /no courtyard/.test(fe.fpEl.textContent));
// a courtyard rectangle on F.CrtYd
fe.activeLayer = 'F.CrtYd'; key('b'); click(-3, -1.5); click(3, 1.5);
check('courtyard', fe.draft.graphics.some((g) => g.layer === 'F.CrtYd' && g.type === 'rect') && !/no courtyard/.test(fe.fpEl.textContent), [fe.tool, fe.activeLayer, fe.draft.graphics, fe.drawing]);
const name = fe.fpEl.querySelector('input[aria-label="Footprint name"]');
name.value = 'Smoke_2pad'; name.dispatchEvent(new Event('change'));
const lib = app.libraries[0];
check('in-library', lib.footprints[fpId]?.name === 'Smoke_2pad' && lib.footprints[fpId].pads.length === 2, 'edits are in the Library as you go');
// the Generator: a 2x3 header
const m = fe.generator();
const pk = document.querySelector('.gen-modal select[aria-label="Package"]'); pk.value = 'header'; pk.dispatchEvent(new Event('change'));
const rows = document.querySelector('.gen-modal select[aria-label="Rows"]'); rows.value = '2'; rows.dispatchEvent(new Event('change'));
const n = document.querySelector('.gen-modal input[aria-label="Pins per row"]'); n.value = '3'; n.dispatchEvent(new Event('input'));
check('preview', /PinHeader_2x03/.test(document.querySelector('.gen-modal .gen-name').textContent) && !!document.querySelector('.gen-modal canvas'));
[...document.querySelectorAll('.gen-modal button')].find((b) => b.textContent === 'Create').click();
await new Promise((r) => setTimeout(r, 50));
check('generated', fe.draft?.pads.length === 6 && fe.draft.pads.every((p) => p.drill > 0) && fe.fpId !== fpId, fe.draft?.pads.length);
void m;
check('generated-in-library', Object.values(lib.footprints).some((f) => /PinHeader_2x03/.test(f.name)));
// a Part: a Unit with a new two-pin Symbol, and Smoke_2pad as its footprint (pins connect by name)
const np = lt.newPart(); await answer('Two pin'); await np;
const page = lt.page;
[...page.el.querySelectorAll('button')].find((x) => x.textContent === 'Add unit').click(); await tick();
[...document.querySelectorAll('.picker-symbol button')].find((x) => x.textContent === 'New symbol').click(); await tick();
page.el.querySelector('.pp-card[data-unit="A"] .pp-link').click();
const se = lt.sym;
check('symbol-mode', app.libMode === 'symbol' && ws.editor === se);
ws.view.view.fit({ x0: -20 * 1270000, y0: -15 * 1270000, x1: 20 * 1270000, y1: 15 * 1270000 }, ws.view.w, ws.view.h, 10);
const G = 1270000;
const clickG = (x, y) => {
  const r = ws.view.canvas.getBoundingClientRect(); const [sx, sy] = ws.view.view.toScreen([x * G, y * G]);
  const o = { clientX: r.left + sx, clientY: r.top + sy, button: 0, buttons: 1, bubbles: true, cancelable: true, pointerId: 32, detail: 1 };
  ws.view.canvas.dispatchEvent(new PointerEvent('pointermove', { ...o, buttons: 0 }));
  ws.view.canvas.dispatchEvent(new PointerEvent('pointerdown', o)); ws.view.canvas.dispatchEvent(new PointerEvent('pointerup', { ...o, buttons: 0 }));
};
se.setTool('pin'); clickG(-6, 0); clickG(6, 0);
check('pins', se.draft.pins.map((p) => p.name).join() === '1,2');
// selecting a pin shows its Properties (#123)
se.setTool('select'); key('Escape'); clickG(6, 0);
check('pin-props', se.selection.size === 1 && !!se.cards.card('props').isOpen && se.propsEl.textContent.length > 0, [[...se.selection], se.cards.card('props').isOpen]);
key('Escape');
check('pin-props-off', se.selection.size === 0 && !se.cards.card('props').isOpen);
lt.openItem('part', 'two-pin');
[...page.el.querySelectorAll('button')].find((x) => x.textContent === 'Add footprint').click(); await tick();
// the picker lists this Library's footprint first (it has 2 pads, as the Part has 2 pins)
const own = [...document.querySelectorAll('.fp-picker .lb-item[data-footprint]')].find((r) => r.title === 'Smoke_2pad');
check('menu-has-user-fp', !!own);
own?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await tick();
check('connected', /2 \/ 2 pins connected/.test(page.el.querySelector('.pp-card[data-variant]')?.textContent || ''), page.el.querySelector('.pp-card[data-variant]')?.textContent);
await lt.flush();
localStorage.setItem('smoke.fp', lib.id);
return { fails };
