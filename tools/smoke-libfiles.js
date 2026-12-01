// Library files (#111 M2b): Add… → Import Eagle library (.lbr) makes a Library named after the
// file; export it to an .ecadlib; Add… → Open library file brings it back as a second Library
// (its id was taken); Add… → Library from this project, which the project then uses.
const app = window.electrocad;
const fails = [];
const check = (name, cond, info) => { if (!cond) fails.push(name + (info !== undefined ? ' -> ' + JSON.stringify(info) : '')); };
const native = window.electroNative;
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const answer = async (text) => { await tick(); const m = [...document.querySelectorAll('.modal')].at(-1); const i = m.querySelector('input'); i.value = text; [...m.querySelectorAll('button')].find((b) => b.textContent === 'OK').click(); await tick(); };
const add = async (label) => { [...document.querySelectorAll('[data-ws="library"] .lb-actions button')].find((b) => b.textContent.includes('Add')).click(); await tick(); [...document.querySelectorAll('.menu .menu-item')].find((b) => b.textContent.includes(label)).click(); };
app.setWorkspace('library');
await tick(100);
const lt = app.libraryTab;
// an Eagle .lbr
await native.smokeDialog(['test/fixtures/eagle/regulator.lbr']);
await add('Import Eagle library'); await tick(400);
const lib = app.libraries.find((l) => l.name === 'regulator');
check('lbr', !!lib && Object.keys(lib.parts).length >= 4 && lt.libId === lib?.id, app.libraries.map((l) => [l.name, Object.keys(l.parts).length]));
const lm = lib && Object.values(lib.parts).find((p) => p.name === 'LM358');
check('lbr-units', lm && lm.units.length === 3 && lm.units[0].symbol === lm.units[1].symbol);
// export, then open the file again: a second Library
const file = `/tmp/electrocad-smoke-lib-${Date.now()}.ecadlib`;
await native.smokeDialog(file);
await lt.exportLibrary(lib);
await native.smokeDialog([file]);
await add('Open library file'); await tick(400);
const opened = app.libraries.find((l) => /\(opened\)/.test(l.name));
check('opened', !!opened && opened.id !== lib.id && Object.keys(opened.parts).length === Object.keys(lib.parts).length && Object.values(opened.parts).every((p) => p.origin.library === opened.id), app.libraries.map((l) => [l.id, l.name]));
// a Library from this project (place a part first)
const sch = app.workspace('schematic').editor;
app.edit('place', (pr) => window.electrocadLib.project.addComponent(pr, pr.schematic.sheets[0], sch.parts.find((p) => p.name === 'NE555'), [40 * 1270000, 40 * 1270000]));
await add('Library from this project'); await answer('Design parts'); await tick(300);
const mine = app.libraries.find((l) => l.name === 'Design parts');
check('from-project', !!mine && Object.values(mine.parts).some((p) => p.name === 'NE555') && (app.project.libraries || []).includes(mine?.id), app.libraries.map((l) => l.name));
return { fails };
