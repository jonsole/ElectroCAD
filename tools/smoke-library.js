// Library journey (#13, #111), as Eagle works: make a Library; in it a Part whose two Units show
// one shared Symbol drawn here (pins named, not numbered); give it an SOIC-8 from the built-in
// footprints and connect pins to pads; the Project uses the Library, so the picker has the Part;
// place it (pad numbers on the pins); copy a built-in Part into the Library; it survives a restart.
const app = window.electrocad;
const fails = [];
const check = (name, cond, info) => { if (!cond) fails.push(name + (info !== undefined ? ' -> ' + JSON.stringify(info) : '')); };
const G = 1270000;
const tick = () => new Promise((r) => setTimeout(r, 30));
const connectStatus0 = () => (document.querySelector('.pp-card[data-variant] .pp-card-meta')?.textContent || '');
const raf = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
// answer the next prompt dialog
const answer = async (text) => { await tick(); const m = [...document.querySelectorAll('.modal')].at(-1); const i = m.querySelector('input'); i.value = text; [...m.querySelectorAll('button')].find((b) => b.textContent === 'OK').click(); await tick(); };
const menu = async (label) => { await tick(); const it = [...document.querySelectorAll('.menu .menu-item')].find((b) => b.textContent.includes(label)); it?.click(); await tick(); return !!it; };
app.setWorkspace('library');
await raf();
const ws = app.workspace('library');
const lt = app.libraryTab;
const key = (k, more = {}) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...more }));
const click = (x, y) => {
  const r = ws.view.canvas.getBoundingClientRect(); const [sx, sy] = ws.view.view.toScreen([x * G, y * G]);
  const o = { clientX: r.left + sx, clientY: r.top + sy, button: 0, buttons: 1, bubbles: true, cancelable: true, pointerId: 9, detail: 1 };
  ws.view.canvas.dispatchEvent(new PointerEvent('pointermove', { ...o, buttons: 0 }));
  ws.view.canvas.dispatchEvent(new PointerEvent('pointerdown', o)); ws.view.canvas.dispatchEvent(new PointerEvent('pointerup', { ...o, buttons: 0 }));
};
check('browser', !!document.querySelector('.lib-browser .lb-lib[data-library="builtin"]'));
// a new Library, opened
const made = lt.createLibrary(); await answer('My parts'); await made;
check('library', app.libraries.length === 1 && lt.libId === 'my-parts', app.libraries.map((l) => l.id));
// a new Part: its page says what's missing
const np = lt.newPart(); await answer('Dual buffer'); await np;
const page = lt.page, lib = app.libraries[0];
check('part-page', app.libMode === 'part' && page.draft?.name === 'Dual buffer' && /Add a unit/.test(page.el.textContent), page.el.textContent.slice(0, 200));
// Add unit -> New symbol: Unit A shows it
// the symbol picker (#120): New symbol at its foot
const pickerButton = async (label) => { await tick(); const b = [...(document.querySelector('.picker-symbol')?.querySelectorAll('button') || [])].find((x) => x.textContent === label); b?.click(); await tick(); return !!b; };
[...page.el.querySelectorAll('button')].find((b) => b.textContent === 'Add unit').click();
check('new-symbol', await pickerButton('New symbol'));
check('unit-a', page.draft.units.length === 1 && lib.symbols[page.draft.units[0].symbol], page.draft.units);
const symId = page.draft.units[0].symbol;
// open the Symbol from its card: draw three pins and a body
page.el.querySelector('.pp-card[data-unit="A"] .pp-link').click();
await raf();
const ed = lt.sym;
check('symbol-editor', app.libMode === 'symbol' && ed.symId === symId && !!document.querySelector(`.lib-browser .lb-part[data-part="dual-buffer"] + .lb-kids .lb-item.on[data-symbol="${symId}"]`));
ed.edit('Clear', (d) => { d.graphics = []; });
key('p'); click(-6, -2); click(-6, 2); click(6, 0);
check('pins', ed.draft.pins.map((p) => `${p.name}${p.dir}`).join() === '1R,2R,3L', ed.draft.pins.map((p) => `${p.name}${p.dir}`));
key('b'); click(-2, -1); click(2, 1);
check('rect', ed.draft.graphics.length === 1);
// the Project's undo history is untouched by Library edits
const projectUndo = app.history.undoStack.length;
key('z', { ctrlKey: true });
check('undo-in-library', ed.draft.graphics.length === 0 && app.history.undoStack.length === projectUndo);
key('z', { ctrlKey: true, shiftKey: true });
check('redo', ed.draft.graphics.length === 1 && lib.symbols[symId].graphics.length === 1, 'edits are in the Library');
// name pin 3 OUT (Properties)
ed.setTool('select'); ed.selection = new Set(['pin:2']); ed.openProperties();
const pname = ed.propsEl.querySelector('input[aria-label="Name"]'); pname.value = 'OUT'; pname.dispatchEvent(new Event('change'));
check('pin-named', lib.symbols[symId].pins[2].name === 'OUT');
// back to the Part (breadcrumb); Unit B shows the same Symbol
check('symbol-tab', !!document.querySelector(`.lib-tabs .lib-tab.on[data-tab="symbol:my-parts:${symId}"]`));
document.querySelector('.lib-browser .lb-part[data-part="dual-buffer"]').click(); // back to the Part: one click in the tree
check('tab-stays', !!document.querySelector(`.lib-tabs .lib-tab[data-tab="symbol:my-parts:${symId}"]`) && document.querySelector('.lib-tabs .lib-tab.on')?.textContent === 'Dual buffer', document.querySelector('.lib-tabs')?.textContent);
document.querySelector(`.lib-tabs .lib-tab[data-tab="symbol:my-parts:${symId}"]`).click();
check('tab-back', app.libMode === 'symbol' && ed.history.canUndo, 'its undo history is kept');
document.querySelector(`.lib-tabs .lib-tab[data-tab="symbol:my-parts:${symId}"] .lib-tab-x`).click();
check('tab-closed', app.libMode === 'part' && !document.querySelector('.lib-tabs .lib-tab[data-tab^="symbol"]'));
await raf();
[...page.el.querySelectorAll('button')].find((b) => b.textContent === 'Add unit').click(); await tick();
const own = document.querySelector(`.picker-symbol .lb-item[data-symbol="${symId}"][data-library="my-parts"]`);
check('pick-symbol', !!own && own.querySelector('.lb-count').textContent === '3');
own?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await tick();
check('shared', page.draft.units.length === 2 && page.draft.units[1].symbol === symId);
// Units reorder by dragging; Duplicate adds another Unit on the same Symbol
const dragCard = (from, to, after) => {
  const dt = new DataTransfer(), r = to.getBoundingClientRect();
  const at = { clientX: after ? r.right - 5 : r.left + 5, clientY: r.top + 10, bubbles: true, cancelable: true, dataTransfer: dt };
  from.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
  to.dispatchEvent(new DragEvent('dragover', at)); to.dispatchEvent(new DragEvent('drop', at));
  from.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
};
// a card's actions are on the context toolbar once it's selected (click the card)
const act = (card, what) => { card.click(); const b = [...page.strip.el.querySelectorAll('button')].find((x) => x.textContent.startsWith(what) || x.title.startsWith(what)); b?.click(); return !!b; };
check('strip-shows', act(page.el.querySelector('.pp-card[data-unit="B"]'), 'Duplicate') && !page.strip.el.hidden);
check('duplicate-unit', page.draft.units.map((u) => u.name).join() === 'A,B,C' && page.draft.units[2].symbol === symId, page.draft.units);
dragCard(page.el.querySelector('.pp-card[data-unit="C"]'), page.el.querySelector('.pp-card[data-unit="A"]'), false);
check('drag-unit', page.draft.units.map((u) => u.name).join() === 'C,A,B', page.draft.units.map((u) => u.name));
act(page.el.querySelector('.pp-card[data-unit="C"]'), 'Delete');
check('removed-c', page.draft.units.map((u) => u.name).join() === 'A,B');
// a footprint: SOIC-8 from the built-in ones; then connect the pins in order
// Add footprint: the picker (#118) shows only footprints with as many pads as the Part has pins (6)
[...page.el.querySelectorAll('button')].find((b) => b.textContent === 'Add footprint').click(); await tick();
let picker = document.querySelector('.fp-picker');
// resizable (#121): the grip makes the dialog (and its tree) taller; the split widens the preview; both are remembered
{
  const pe = (type, x, y) => new PointerEvent(type, { clientX: x, clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, pointerId: 5 });
  const tree0 = picker.querySelector('.fpp-tree').getBoundingClientRect().height, g = picker.querySelector('.modal-grip').getBoundingClientRect();
  picker.querySelector('.modal-grip').dispatchEvent(pe('pointerdown', g.left + 8, g.top + 8));
  window.dispatchEvent(pe('pointermove', g.left + 8, g.top - 92)); window.dispatchEvent(pe('pointerup', g.left + 8, g.top - 92));
  await raf();
  const tree1 = picker.querySelector('.fpp-tree').getBoundingClientRect().height;
  check('dialog-resizes', Math.abs(tree0 - tree1 - 100) < 4, [tree0, tree1]);
  const side0 = picker.querySelector('.fpp-side').getBoundingClientRect().width, sp = picker.querySelector('.splitter'), sr = sp.getBoundingClientRect();
  sp.dispatchEvent(pe('pointerdown', sr.left + 3, sr.top + 50)); sp.dispatchEvent(pe('pointermove', sr.left - 77, sr.top + 50)); sp.dispatchEvent(pe('pointerup', sr.left - 77, sr.top + 50));
  await raf(); await raf();
  const side1 = picker.querySelector('.fpp-side').getBoundingClientRect().width;
  check('split-drags', Math.abs(side1 - side0 - 80) < 3, [side0, side1]);
  // reopen: the same size and split
  const h1 = picker.getBoundingClientRect().height;
  [...picker.querySelectorAll('button')].find((b) => b.textContent === 'Cancel').click(); await tick();
  [...page.el.querySelectorAll('button')].find((b) => b.textContent === 'Add footprint').click(); await tick(); await raf();
  picker = document.querySelector('.fp-picker');
  check('layout-remembered', Math.abs(picker.getBoundingClientRect().height - h1) < 2 && Math.abs(picker.querySelector('.fpp-side').getBoundingClientRect().width - side1) < 2,
    [picker.getBoundingClientRect().height, h1, picker.querySelector('.fpp-side').getBoundingClientRect().width, side1]);
}
const rows = () => [...picker.querySelectorAll('.lb-item[data-footprint]')];
const filterBox = picker.querySelector('.fpp-filter input');
check('picker', !!picker && filterBox?.checked && /Same pin count \(6\)/.test(picker.querySelector('.fpp-filter').textContent));
check('picker-filtered', rows().length > 0 && rows().every((r) => r.querySelector('.lb-count').textContent === '6') && rows().some((r) => /^SOT-23-6/.test(r.title)), rows().map((r) => r.title).slice(0, 8));
// SOIC-8 has 8 pads: searching for it finds nothing until the filter is off
const q = picker.querySelector('input[type=search]'); q.value = 'SOIC-8_'; q.dispatchEvent(new Event('input'));
check('picker-none', rows().length === 0 && /No footprint has 6 pads/.test(picker.textContent));
[...picker.querySelectorAll('button')].find((b) => b.textContent === 'Show all').click();
check('picker-all', rows().length === 1 && /^SOIC-8_/.test(rows()[0].title), rows().map((r) => r.title));
rows()[0].click();
check('picker-preview', /SOIC-8_/.test(picker.querySelector('.fpp-info').textContent) && /8 pads/.test(picker.querySelector('.fpp-info').textContent));
// 2D / 3D preview (#119): 3D shows the selected footprint in the viewer; back to 2D
picker.querySelector('.fpp-seg-btn[data-view="3d"]').click();
for (let i = 0; i < 100 && !picker.querySelector('.fpp-3d canvas'); i++) await new Promise((r) => setTimeout(r, 50));
check('picker-3d', !picker.querySelector('.fpp-3d').hidden && picker.querySelector('.fpp-canvas').hidden && !!picker.querySelector('.fpp-3d canvas'), picker.querySelector('.fpp-3d').textContent);
picker.querySelector('.fpp-seg-btn[data-view="2d"]').click();
check('picker-2d', picker.querySelector('.fpp-3d').hidden && !picker.querySelector('.fpp-canvas').hidden);
// wildcards (#128): ? one character, * any; a wildcard word matches the whole name
q.value = 'LQFP-??_*'; q.dispatchEvent(new Event('input'));
check('picker-wildcard', rows().map((r) => r.title).join() === 'LQFP-48_7x7mm_P0.5mm,LQFP-64_10x10mm_P0.5mm', rows().map((r) => r.title));
check('search-tip', /\* matches any characters/.test(q.title));
q.value = 'SOIC-8_'; q.dispatchEvent(new Event('input'));
rows()[0].dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await tick();
check('picker-closed', !document.querySelector('.fp-picker'));
check('variant', page.draft.footprints.length === 1 && page.draft.footprints[0].name === 'SOIC-8' && Object.values(lib.footprints).some((f) => /^SOIC-8/.test(f.name)), page.draft.footprints);
act(page.el.querySelector('.pp-card[data-variant]'), 'Connect');
check('auto-order', await menu('pins in order'));
check('connected', /6 \/ 6 pins connected/.test(page.el.querySelector('.pp-card[data-variant]').textContent), page.el.querySelector('.pp-card[data-variant]')?.textContent);
// the Connect view: clear, then click pin, pad… (each connection selects the next unconnected pin)
// Duplicate the footprint: a copy as a second variant; drag it first (the default), then back
act(page.el.querySelector('.pp-card[data-variant]'), 'Duplicate');
check('duplicate-fp', page.draft.footprints.length === 2 && page.draft.footprints[1].connect.length === 6 && /copy/.test(lib.footprints[page.draft.footprints[1].footprint].name), page.draft.footprints.map((v) => v.name));
const vcards = () => [...page.el.querySelectorAll('.pp-card[data-variant]')];
dragCard(vcards()[1], vcards()[0], false);
check('drag-fp', /copy/.test(page.draft.footprints[0].name));
dragCard(vcards()[0], vcards()[1], true);
check('drag-fp-back', !/copy/.test(page.draft.footprints[0].name));
act(vcards()[1], 'Delete');
act(page.el.querySelector('.pp-card[data-variant]'), 'Connect');
check('connect-open', await menu('Connect pins to pads'));
const cv = lt.connect;
check('connect-mode', app.libMode === 'connect' && !cv.el.hidden && !!document.querySelector('.lib-browser .lb-connect.on'));
[...cv.el.querySelectorAll('.cv-actions button')].find((b) => b.textContent === 'Clear').click();
const box = () => cv.canvas.getBoundingClientRect();
const clickCv = (at) => { const r = box(); cv.canvas.dispatchEvent(new MouseEvent('click', { clientX: r.left + at[0], clientY: r.top + at[1], bubbles: true })); };
const padXY = (n) => cv.layout().pads.find((p) => p.pad.number === n).at;
const pinXY = (k) => cv.layout().pins.find((p) => p.key === k).at;
check('first-selected', cv.sel?.key === 'A.1', cv.sel);
clickCv(padXY('8')); // A.1 (selected) -> pad 8; then A.2 is selected
check('connected-8', JSON.stringify(cv.variant.connect.find((c) => c.pin === '1' && c.unit === 'A')?.pads) === '["8"]' && cv.sel?.key === 'A.2', [cv.variant.connect, cv.sel]);
clickCv(pinXY('B.OUT')); clickCv(padXY('5'));
key('Escape'); clickCv(padXY('4')); clickCv(pinXY('A.OUT')); // nothing selected: pad first, then its pin
check('connected-more', cv.variant.connect.length === 3 && JSON.stringify(cv.variant.connect.find((c) => c.pin === 'OUT' && c.unit === 'A')?.pads) === '["4"]' && lib.parts['dual-buffer'].footprints[0].connect.length === 3, cv.variant.connect);
// a pad typed in the table
const cell = cv.el.querySelector('input[aria-label="Pads for A.2"]'); cell.value = '7'; cell.dispatchEvent(new Event('change'));
check('table-edit', JSON.stringify(cv.variant.connect.find((c) => c.pin === '2' && c.unit === 'A')?.pads) === '["7"]');
key('z', { ctrlKey: true });
check('connect-undo', !cv.variant.connect.some((c) => c.pin === '2' && c.unit === 'A'));
[...cv.el.querySelectorAll('.cv-actions button')].find((b) => b.textContent === 'Auto: in order').click();
check('connect-auto', /6 \/ 6 pins connected/.test(cv.el.querySelector('.cv-status').textContent));
[...cv.el.querySelectorAll('.cv-actions button')].find((b) => b.textContent === 'Done').click();
check('back-to-part', app.libMode === 'part');
// the Project uses the Library: tick it; the picker has the Part
const use = document.querySelector('.lib-browser .lb-lib[data-library="my-parts"] .lb-act[title^="Use"]');
use.click(); await tick();
check('moved-to-project', !!document.querySelector('.lb-group:first-child .lb-lib[data-library="my-parts"]'));
check('uses', (app.project.libraries || []).includes('my-parts'));
await new Promise((r) => setTimeout(r, 400)); // saved
app.setWorkspace('schematic'); await raf();
const sch = app.workspace('schematic').editor;
const part = sch.parts.find((p) => p.name === 'Dual buffer');
check('in-picker', !!part && !!document.querySelector('.part-tile[aria-label="Dual buffer"]'));
sch.beginPlace(part); sch.placing.at = [40 * G, 40 * G]; const r = sch.commitPlace(); sch.endPlace();
const L = window.electrocadLib;
check('origin', r && app.project.parts[r.comp.partId]?.origin?.library === 'my-parts', r?.comp.partId);
check('pad-numbers', r && L.project.pinPositions(app.project, r.sym).map((x) => x.pin.number).join() === '1,2,3', r && L.project.pinPositions(app.project, r.sym).map((x) => x.pin.number));
// a built-in Part: Copy to my library
app.setWorkspace('library'); await raf();
lt.openLibrary('builtin'); lt.openItem('part', 'ne555');
[...page.el.querySelectorAll('button')].find((b) => /Copy to my library/.test(b.textContent)).click();
check('copy-menu', await menu('My parts'));
await new Promise((r) => setTimeout(r, 100));
check('copied', lt.libId === 'my-parts' && page.draft?.name === 'NE555' && Object.keys(lib.parts).length === 2, Object.keys(lib.parts));
// right-click a card (#124): Replace footprint… keeps the connections; Rename puts the cursor in the name
{
  const rclick = (el) => { const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('contextmenu', { clientX: r.left + 20, clientY: r.top + 20, bubbles: true, cancelable: true, button: 2 })); };
  const vcard = page.el.querySelector('.pp-card[data-variant]');
  const before = connectStatus0();
  rclick(vcard); await tick();
  const labels = [...document.querySelectorAll('.menu .menu-item')].map((b) => b.textContent);
  check('card-menu', ['Edit footprint', 'Rename', 'Replace footprint…', 'Duplicate', 'Connect…', 'Delete'].every((l) => labels.some((x) => x.includes(l))), labels);
  check('replace-item', await menu('Replace footprint'));
  const rp = document.querySelector('.picker-footprint');
  const rq = rp.querySelector('input[type=search]'); rq.value = 'TSSOP-8_'; rq.dispatchEvent(new Event('input'));
  rp.querySelector('.lb-item[data-footprint]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await tick();
  const v0 = page.draft.footprints[0];
  check('replaced', /^TSSOP-8/.test(lib.footprints[v0.footprint]?.name) && connectStatus0() === before && before.startsWith('8 / 8'), [lib.footprints[v0.footprint]?.name, before, connectStatus0()]);
  rclick(page.el.querySelector('.pp-card[data-unit]')); await tick();
  check('rename-item', await menu('Rename'));
  const inp = document.activeElement;
  check('rename-focus', inp?.classList.contains('pp-unit-name') && inp.selectionStart === 0 && inp.selectionEnd === inp.value.length);
  inp.value = 'T'; inp.dispatchEvent(new Event('change')); await tick();
  check('renamed', page.draft.units[0].name === 'T', page.draft.units.map((u) => u.name));
}
// the tree's right-click menus (#125)
{
  const br = lt.browser, rclick = (el) => { const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('contextmenu', { clientX: r.left + 30, clientY: r.top + 8, bubbles: true, cancelable: true, button: 2 })); };
  const items = () => [...document.querySelectorAll('.menu .menu-item')].map((b) => b.textContent);
  br.open.add('lib:my-parts'); br.open.add('grp:my-parts:footprint'); br.render();
  const fpRow = [...document.querySelectorAll('.lib-browser .lb-kids .lb-item[data-footprint]')].find((r) => !r.closest('.lb-partkids') && r.closest('.lb-libwrap')?.querySelector('.lb-lib[data-library="my-parts"]'));
  const nFp = Object.keys(lib.footprints).length, fpName = lib.footprints[fpRow.dataset.footprint].name;
  rclick(fpRow); await tick();
  check('tree-menu', ['Open', 'Rename…', 'Duplicate', 'Delete…'].every((l) => items().some((x) => x.startsWith(l))), items());
  check('tree-duplicate', await menu('Duplicate'));
  check('tree-duplicated', Object.keys(lib.footprints).length === nFp + 1 && lib.footprints[lt.fpe.fpId]?.name === `${fpName} copy` && app.libMode === 'footprint', [Object.keys(lib.footprints).length, lib.footprints[lt.fpe.fpId]?.name]);
  // a part's footprint row: the part opens with that card selected, and the card menu
  lt.openItem('part', page.partId || 'ne555'); await tick();
  br.open.add(`part:my-parts:${page.partId}`); br.render();
  const varRow = document.querySelector(`.lib-browser .lb-partkids .lb-varwrap .lb-item[data-footprint]`);
  rclick(varRow); await tick();
  check('tree-card-menu', app.libMode === 'part' && page.sel?.list === 'footprints' && items().some((x) => x.startsWith('Replace footprint')), [app.libMode, page.sel, items()]);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await tick();
  // a Built-in part: Open and Copy to my library… only
  br.open.add('lib:builtin'); br.open.add('grp:builtin:part'); br.render();
  rclick(document.querySelector('.lib-browser .lb-part[data-part="ne555"]')); await tick();
  check('builtin-menu', items().length === 2 && items()[0].startsWith('Open') && items()[1].startsWith('Copy to my library'), items());
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await tick();
  br.open.delete('lib:builtin'); br.render();
  lt.openLibrary('my-parts'); lt.openItem('part', 'ne555'); await tick();
}
// Add unit from a built-in symbol: copied into the Library; the dialog moves by its title bar
const unitsBefore = page.draft.units.length, symsBefore = Object.keys(lib.symbols).length;
[...page.el.querySelectorAll('button')].find((b) => b.textContent === 'Add unit').click(); await tick();
const sp = document.querySelector('.picker-symbol');
// nothing selected: an empty preview box, not a picture with no source (a broken link)
check('symbol-empty-preview', sp.querySelector('.fpp-sym').hidden && !sp.querySelector('.fpp-empty').hidden && !sp.querySelector('.fpp-seg'));
const r0 = sp.getBoundingClientRect(), hd = sp.querySelector('.modal-head').getBoundingClientRect();
const pe = (type, x, y) => new PointerEvent(type, { clientX: x, clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, pointerId: 3 });
sp.querySelector('.modal-head').dispatchEvent(pe('pointerdown', hd.left + 40, hd.top + 10));
window.dispatchEvent(pe('pointermove', hd.left + 140, hd.top + 60));
window.dispatchEvent(pe('pointerup', hd.left + 140, hd.top + 60));
const r1 = sp.getBoundingClientRect();
check('dialog-moves', Math.abs(r1.left - r0.left - 100) < 2 && Math.abs(r1.top - r0.top - 50) < 2, [r0.left, r0.top, r1.left, r1.top]);
const sq = sp.querySelector('input[type=search]'); sq.value = 'resistor'; sq.dispatchEvent(new Event('input'));
const bi = sp.querySelector('.lb-item[data-library="builtin"]');
bi?.click(); await tick();
check('symbol-preview', !!sp.querySelector('.fpp-sym')?.getAttribute('src') && /pins? · Built-in/.test(sp.querySelector('.fpp-info').textContent));
bi?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await tick();
check('builtin-unit', page.draft.units.length === unitsBefore + 1 && Object.keys(lib.symbols).length === symsBefore + 1 && lib.symbols[page.draft.units.at(-1).symbol], [page.draft.units.length, Object.keys(lib.symbols).length]);
// folding a group keeps the row clicked where it was (the list doesn't jump to the selected item)
lt.openLibrary('builtin');
const tree = document.querySelector('.lb-tree'), row = (t) => [...tree.querySelectorAll('[data-tkey]')].find((el) => el.dataset.tkey === t);
row('grp:builtin:footprint').click(); await tick();
row('grp:builtin:footprint:Pin headers').click(); await tick();
const sub = row('grp:builtin:footprint:Connectors');
tree.scrollTop += sub.getBoundingClientRect().top - tree.getBoundingClientRect().top - 120;
const y0 = row('grp:builtin:footprint:Connectors').getBoundingClientRect().top;
row('grp:builtin:footprint:Connectors').click(); await tick();
const y1 = row('grp:builtin:footprint:Connectors').getBoundingClientRect().top;
// a long group open above: scroll its header to the middle and fold it; the header stays put
const ph = row('grp:builtin:footprint:Pin headers');
tree.scrollTop += ph.getBoundingClientRect().top - tree.getBoundingClientRect().top - 150;
const y2 = row('grp:builtin:footprint:Pin headers').getBoundingClientRect().top;
row('grp:builtin:footprint:Pin headers').click(); await tick();
const y3 = row('grp:builtin:footprint:Pin headers').getBoundingClientRect().top;
check('fold-keeps-place', Math.abs(y1 - y0) < 2 && Math.abs(y3 - y2) < 2, [y0, y1, y2, y3]);
// a Symbol opens centred in the view, its whole drawing on screen (after a footprint was open, whose view it mustn't keep)
lt.openLibrary('builtin');
const BUILTIN = () => lt.libraries.find((l) => l.id === 'builtin');
const fpAny = Object.keys(lt.lib.footprints).find((k) => /LQFP-144/.test(lt.lib.footprints[k].name));
lt.openItem('footprint', fpAny); await raf(); await raf();
// a Symbol drawn well away from the origin (as Eagle's often are): 40 mm right, 25 mm down
lt.openLibrary('my-parts');
const src = Object.values(BUILTIN().symbols).sort((a, b) => b.pins.length - a.pins.length)[0];
const shift = (q) => [q[0] + 40e6, q[1] + 25e6];
lib.symbols['far-away'] = { ...structuredClone(src), name: 'Far away', pins: src.pins.map((p) => ({ ...p, at: shift(p.at) })), graphics: [] };
lt.openItem('symbol', 'far-away'); await raf(); await raf(); await raf();
{
  // its extent, worked out here: pins from tip to body
  const sym = lib.symbols['far-away'], D = { L: [-1, 0], R: [1, 0], U: [0, -1], D: [0, 1] }, pts = [];
  for (const p of sym.pins) { const d = D[p.dir] || [0, 0]; pts.push(p.at, [p.at[0] + d[0] * p.length, p.at[1] + d[1] * p.length]); }
  for (const g of sym.graphics) for (const k of ['a', 'b', 'c', 'start', 'end']) if (Array.isArray(g[k])) pts.push(g[k]);
  for (const g of sym.graphics) for (const q of g.pts || []) pts.push(q);
  const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]), v = ws.view;
  const tl = v.view.toScreen([Math.min(...xs), Math.min(...ys)]), br = v.view.toScreen([Math.max(...xs), Math.max(...ys)]);
  const cx = (tl[0] + br[0]) / 2, cy = (tl[1] + br[1]) / 2;
  check('symbol-centred', Math.abs(cx - v.w / 2) < 30 && Math.abs(cy - v.h / 2) < 30 && tl[0] > 0 && tl[1] > 0 && br[0] < v.w && br[1] < v.h, [cx, cy, v.w, v.h, tl, br]);
}
lt.closeTab('symbol:my-parts:far-away'); delete lib.symbols['far-away'];
await lt.flush();
localStorage.setItem('smoke.lib', JSON.stringify(Object.keys(app.libraries[0].parts).sort()));
return { fails };
