// Update from Library (#39, #111 M5): a Part copied into a Library and placed; its Symbol is edited
// in the Library (a pin renamed), so the Part's version goes up; the Libraries card says an update
// is waiting; the dialog lists the change; applying it brings the new Symbol in (one undo step).
const app = window.electrocad;
const fails = [];
const check = (name, cond, info) => { if (!cond) fails.push(name + (info !== undefined ? ' -> ' + JSON.stringify(info) : '')); };
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const L = window.electrocadLib;
app.setWorkspace('library'); await tick(100);
const lt = app.libraryTab;
const lib = (() => { const l = { format: 'electrocad-library', version: 3, id: 'mine', name: 'Mine', symbols: {}, footprints: {}, parts: {} }; return l; })();
await app.saveLibrary(lib);
lt.openLibrary('builtin'); lt.openItem('part', 'ne555');
[...lt.page.el.querySelectorAll('button')].find((b) => /Copy to my library/.test(b.textContent)).click(); await tick();
[...document.querySelectorAll('.menu .menu-item')].find((b) => b.textContent.includes('Mine')).click(); await tick(200);
const part = lib.parts.ne555;
check('copied', !!part && lt.libId === 'mine');
// the Project uses Mine; place it
lt.setUse('mine', true);
app.edit('place', (pr) => L.project.addComponent(pr, pr.schematic.sheets[0], part, [40 * 1270000, 40 * 1270000], { library: lib }));
const key0 = Object.keys(app.project.parts).find((k) => k.startsWith('mine/'));
check('placed', !!key0 && app.project.parts[key0].origin.version === 1, Object.keys(app.project.parts));
// edit its Symbol in the Library: rename pin DIS to DISCH
lt.openItem('symbol', part.units[0].symbol, { from: 'ne555' });
lt.sym.edit('Rename', (d) => { d.pins.find((p) => p.name === 'DIS').name = 'DISCH'; });
await tick();
check('bumped', lib.parts.ne555.origin.version === 2, lib.parts.ne555.origin);
// the Part's Connect tables follow the rename by themselves
check('connect-follows', lib.parts.ne555.footprints.every((v) => v.connect.some((c) => c.pin === 'DISCH') && !v.connect.some((c) => c.pin === 'DIS')));
lt.sym.undo(); await tick();
check('undo-follows', lib.parts.ne555.footprints.every((v) => v.connect.some((c) => c.pin === 'DIS')));
lt.sym.redo(); await tick();
await lt.flush();
lt.renderTree();
check('note', /1 part of this project has a newer version/.test(document.querySelector('.lib-updates')?.textContent || ''), document.querySelector('.lib-updates')?.textContent);
document.querySelector('.lib-updates button').click(); await tick();
const m = document.querySelector('.updates-modal');
check('dialog', /NE555/.test(m?.textContent || '') && /renamed: DIS → DISCH/.test(m?.textContent || ''), m?.textContent);
[...m.querySelectorAll('button')].find((b) => /Update the ticked/.test(b.textContent)).click(); await tick();
const comp = Object.values(app.project.components)[0];
const p2 = app.project.parts[comp.partId];
check('updated', p2.origin.version === 2 && Object.values(app.project.symbols).some((s) => s.symbol.pins.some((q) => q.name === 'DISCH')) && !app.project.parts[key0], Object.keys(app.project.parts));
check('pad-kept', L.project.pinPositions(app.project, app.project.schematic.sheets[0].symbols[0]).find((x) => x.pin.name === 'DISCH')?.pin.number === '7');
app.setWorkspace('schematic'); await tick(); app.undo(); await tick(); // (in the Library tab, undo is the Library's)
check('undo', !!app.project.parts[key0]);
return { fails };
