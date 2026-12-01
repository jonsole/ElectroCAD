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
