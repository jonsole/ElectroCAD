// Eagle board imported after its schematic (the user's bug): Import the .sch, then later the .brd on
// its own → asked, "Add to <project>" puts the board into the same Project, the Schematic kept;
// one undo takes the board back out. "New project" still makes a separate one.
const app = window.electrocad;
const fails = [];
const check = (name, cond, info) => { if (!cond) fails.push(name + (info !== undefined ? ' -> ' + JSON.stringify(info) : '')); };
const native = window.electroNative;
const raf = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
const waitFor = async (cond, n = 60) => { for (let i = 0; i < n && !cond(); i++) await new Promise((r) => setTimeout(r, 100)); };
const closeReport = () => [...(document.querySelector('.import-report')?.querySelectorAll('button') || [])].find((x) => x.textContent === 'Done')?.click();
// the schematic on its own
await native.smokeDialog(['test/fixtures/eagle/regulator.sch']);
await app.importEagle();
await raf(); closeReport(); await raf();
const p = app.project, id = p.id, parts = Object.keys(p.components).length, sheets = JSON.stringify(p.schematic.sheets);
check('sch-only', parts === 4 && p.board.footprints.length === 0, [parts, p.board.footprints.length]);
// later, the board on its own: asked where it goes
await native.smokeDialog(['test/fixtures/eagle/regulator.brd']);
const done = app.importEagle();
await waitFor(() => document.querySelector('.board-import-choice'));
const choice = document.querySelector('.board-import-choice');
check('asked', !!choice && /regulator\.brd/.test(choice.textContent));
[...(choice?.querySelectorAll('button') || [])].find((b) => /^Add to/.test(b.textContent))?.click();
await done; await raf();
const q = app.project;
check('same-project', q.id === id && q === app.project, [q.id, id]);
check('schematic-kept', JSON.stringify(q.schematic.sheets) === sheets && Object.keys(q.components).length === parts);
check('board-in', q.board.footprints.length === 4 && q.board.tracks.length === 5 && q.board.vias.length === 1, [q.board.footprints.length, q.board.tracks.length]);
check('report', /Every board signal matches/.test(document.querySelector('.import-report')?.textContent || ''));
closeReport(); await raf();
check('on-board', app.active.id === 'board');
// one undo: the board goes, the schematic stays
app.undo(); await raf();
check('undo', app.project.board.footprints.length === 0 && Object.keys(app.project.components).length === parts);
app.redo(); await raf();
check('redo', app.project.board.footprints.length === 4);
// "New project" still makes a separate project
await native.smokeDialog(['test/fixtures/eagle/regulator.brd']);
const done2 = app.importEagle();
await waitFor(() => document.querySelector('.board-import-choice'));
[...(document.querySelector('.board-import-choice')?.querySelectorAll('button') || [])].find((b) => b.textContent === 'New project')?.click();
await done2; await raf(); closeReport();
check('new-project', app.project.id !== id && app.project.board.footprints.length === 4, app.project.id);
return { fails };
