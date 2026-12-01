// Libraries as Eagle has them (#111): Symbols, Footprints and Parts in a Library; copying a Part
// between Libraries takes its Symbols and Footprints along; a Library made from a Project; the
// Project's use-list; connect helpers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newLibrary, newSymbol, newLibraryPart, addLibraryFootprint, symbolUsers, footprintUsers, copyPartToLibrary, libraryFromProject, bumpPart, partProblems, parseLibrary, serializeLibrary } from '../src/renderer/core/library.js';
import { BUILTIN_LIBRARY } from '../src/renderer/library/starter.js';
import { soic } from '../src/renderer/library/footprints.js';
import { librarySource, autoConnect, connectStatus, setPads, padsOf, partMakeupProblems, variantName } from '../src/renderer/core/parts.js';
import { newProject, serialize, deserialize } from '../src/renderer/core/project.js';
import { placeSymbol } from '../src/renderer/core/schematic.js';

test('a Part made in a Library: a Unit on a new Symbol, a footprint, connected by name', () => {
  const lib = newLibrary('Mine');
  const part = newLibraryPart(lib, 'Buffer');
  assert.equal(lib.parts.buffer, part);
  const sym = newSymbol(lib, 'Buffer');
  lib.symbols[sym].pins = ['1', '2', 'OUT'].map((name, i) => ({ name, at: [0, i * 2540000], dir: 'R', length: 2540000, type: 'passive' }));
  part.units.push({ name: 'A', symbol: sym });
  const fp = addLibraryFootprint(lib, soic(8));
  assert.equal(addLibraryFootprint(lib, soic(8)), fp, 'an identical Footprint is stored once');
  const v = { id: 'SOIC-8', name: variantName(fp, lib.footprints[fp]), footprint: fp, connect: [] };
  part.footprints.push(v);
  const src = librarySource(lib);
  autoConnect(src, part, v, 'name');
  assert.deepEqual(connectStatus(src, part, v).pins, [{ unit: 'A', pin: 'OUT' }], 'OUT has no pad named OUT');
  setPads(v, 'A', 'OUT', ['6']);
  assert.deepEqual(padsOf(v, 'A', 'OUT'), ['6']);
  setPads(v, 'A', '2', ['6']);
  assert.deepEqual(padsOf(v, 'A', 'OUT'), [], 'a Pad has one Pin: taken from OUT');
  assert.match(partMakeupProblems(src, part).join(), /not connected \(OUT\)/);
  autoConnect(src, part, v, 'order');
  assert.deepEqual(partMakeupProblems(src, part), []);
  assert.deepEqual(partProblems(part, lib), []);
  assert.equal(v.name, 'SOIC-8');
  assert.deepEqual(symbolUsers(lib, sym).map((p) => p.id), ['buffer']);
  assert.deepEqual(footprintUsers(lib, fp).map((p) => p.id), ['buffer']);
  const before = part.origin.version; bumpPart(part);
  assert.equal(part.origin.version, before + 1);
  const back = parseLibrary(serializeLibrary(lib));
  assert.deepEqual(back.parts.buffer, part);
});

test('copying a built-in Part into a Library brings its Symbols and Footprints; it places from there', () => {
  const lib = newLibrary('Mine');
  const copy = copyPartToLibrary(lib, BUILTIN_LIBRARY, BUILTIN_LIBRARY.parts.lm358);
  assert.deepEqual(Object.keys(lib.symbols).sort(), ['lm358', 'lm358-c']);
  assert.equal(Object.keys(lib.footprints).length, 2);
  assert.deepEqual(copy.origin, { library: lib.id, partId: 'lm358', version: 1 });
  assert.deepEqual(partProblems(copy, lib), []);
  const again = copyPartToLibrary(lib, BUILTIN_LIBRARY, BUILTIN_LIBRARY.parts.lm358);
  assert.equal(again.id, 'lm358-2', 'a second copy gets its own id');
  assert.equal(Object.keys(lib.symbols).length, 2, 'and shares the Symbols');
  const p = newProject();
  const { comp } = placeSymbol(p, p.schematic.sheets[0], copy, [0, 0]);
  assert.equal(comp.partId, `${lib.id}/lm358@1`);
  assert.ok(p.symbols[`${lib.id}/LM358`]);
});

test('a Library from a Project: its Parts with their Symbols and Footprints', () => {
  const p = newProject();
  placeSymbol(p, p.schematic.sheets[0], BUILTIN_LIBRARY.parts.ne555, [0, 0]);
  placeSymbol(p, p.schematic.sheets[0], BUILTIN_LIBRARY.parts.resistor, [0, 0]);
  const lib = libraryFromProject(p, 'From design');
  assert.deepEqual(Object.values(lib.parts).map((x) => x.name).sort(), ['NE555', 'Resistor']);
  for (const part of Object.values(lib.parts)) assert.deepEqual(partProblems(part, lib), [], part.name);
});

test('a Project lists the Libraries it uses; new Projects use Built-in', () => {
  const p = newProject();
  assert.deepEqual(p.libraries, ['builtin']);
  p.libraries.push('my-parts');
  assert.deepEqual(deserialize(serialize(p)).libraries, ['builtin', 'my-parts']);
});

test('an imported design\'s Parts go into a Library of its name; a second import merges', async () => {
  const fs = await import('node:fs');
  const { importEagle } = await import('../src/renderer/io/eagle/index.js');
  const { addProjectToLibrary, linkProjectToLibrary } = await import('../src/renderer/core/library.js');
  const { buildNetlist } = await import('../src/renderer/core/netlist.js');
  const read = (n) => fs.readFileSync(new URL(`./fixtures/eagle/${n}`, import.meta.url), 'utf8');
  const { project } = importEagle({ sch: read('regulator.sch'), brd: read('regulator.brd'), name: 'regulator' });
  const nets = JSON.stringify(buildNetlist(project).nets.map((n) => n.pins.map((x) => `${x.ref}.${x.pad}`)));
  const lib = newLibrary('regulator');
  const r = addProjectToLibrary(lib, project);
  assert.equal(r.added.length, Object.keys(project.parts).length);
  for (const part of Object.values(lib.parts)) assert.deepEqual(partProblems(part, lib).filter((x) => /Damaged|missing/.test(x)), [], part.name);
  linkProjectToLibrary(project, lib, r.map);
  assert.ok(Object.values(project.parts).every((p) => p.origin.library === lib.id), 'Parts take the Library origin');
  assert.ok(project.libraries.includes(lib.id));
  assert.equal(JSON.stringify(buildNetlist(project).nets.map((n) => n.pins.map((x) => `${x.ref}.${x.pad}`))), nets, 'the nets are as before');
  deserialize(serialize(project));
  // the same design again: everything reused, nothing added
  const again = importEagle({ sch: read('regulator.sch'), brd: read('regulator.brd'), name: 'regulator' }).project;
  const r2 = addProjectToLibrary(lib, again);
  assert.deepEqual([r2.added.length, r2.reused], [0, Object.keys(again.parts).length]);
  assert.equal(Object.keys(lib.parts).length, r.added.length);
});

test('an Eagle .lbr becomes a Library: symbols shared, packages, devices as variants with Eagle\'s connects', async () => {
  const fs = await import('node:fs');
  const { importEagleLbr } = await import('../src/renderer/io/eagle/lbr.js');
  const { mergeLibrary } = await import('../src/renderer/core/library.js');
  const text = fs.readFileSync(new URL('./fixtures/eagle/regulator.lbr', import.meta.url), 'utf8');
  const { library: lib } = importEagleLbr(text, { name: 'regulator-parts' });
  assert.equal(lib.name, 'regulator-parts');
  const lm = Object.values(lib.parts).find((p) => p.name === 'LM358');
  assert.deepEqual(lm.units.map((u) => u.name), ['A', 'B', 'P'], 'gates as Units, Eagle\'s names kept');
  assert.equal(lm.units[0].symbol, lm.units[1].symbol, 'the two op-amps share one Symbol');
  assert.equal(lm.footprints.length, 1);
  const src = librarySource(lib);
  assert.equal(connectStatus(src, lm, lm.footprints[0]).connected, 8);
  for (const p of Object.values(lib.parts)) assert.deepEqual(partProblems(p, lib), [], p.name);
  assert.ok(Object.values(lib.parts).every((p) => /^[A-Za-z]/.test(p.prefix)), 'supply symbols get a usable prefix');
  assert.deepEqual(parseLibrary(serializeLibrary(lib)).parts, lib.parts, 'it saves and reads back');
  // imported again into a Library of the same name: nothing new
  const again = importEagleLbr(text, { name: 'regulator-parts' }).library;
  const m = mergeLibrary(lib, again);
  assert.deepEqual([m.added.length, m.reused], [0, Object.keys(lib.parts).length]);
});
