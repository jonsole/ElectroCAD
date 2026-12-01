// Update from Library (#39, #111 M5): which Parts have a newer Library version, what changed (pin
// rename, pin removal, a Unit added, a footprint's pads), and applying it: the new copy with its
// Symbols, the origin version recorded, dangling wires counted, one undo step via History.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newLibrary, copyPartToLibrary, bumpPart, addLibrarySymbol } from '../src/renderer/core/library.js';
import { BUILTIN_LIBRARY } from '../src/renderer/library/starter.js';
import { newProject, pinPositions, serialize, deserialize } from '../src/renderer/core/project.js';
import { placeSymbol, addWire } from '../src/renderer/core/schematic.js';
import { libraryUpdates, applyUpdate } from '../src/renderer/core/update.js';
import { History } from '../src/renderer/core/history.js';

function setup() {
  const lib = newLibrary('Mine');
  const part = copyPartToLibrary(lib, BUILTIN_LIBRARY, BUILTIN_LIBRARY.parts.lm358);
  const p = newProject();
  const s = p.schematic.sheets[0];
  const a = placeSymbol(p, s, part, [0, 0]);
  return { lib, part, p, s, a };
}

test('nothing to update until the Library Part changes; then its changes are listed', () => {
  const { lib, part, p } = setup();
  assert.deepEqual(libraryUpdates(p, [lib]).map((u) => u.state), ['current']);
  // rename a pin (same place), remove one, add a Unit, change a pad
  const sym = lib.symbols[part.units[0].symbol];
  sym.pins.find((x) => x.name === 'OUT').name = 'Y';
  sym.pins = sym.pins.filter((x) => x.name !== '+');
  part.units.push({ name: 'D', symbol: addLibrarySymbol(lib, { name: 'Extra', graphics: [], pins: [{ name: 'X', at: [0, 0], dir: 'R', length: 2540000, type: 'passive' }] }) });
  lib.footprints[part.footprints[0].footprint].pads[0].size = [2000000, 600000];
  bumpPart(part);
  const [u] = libraryUpdates(p, [lib]);
  assert.equal(u.state, 'newer');
  assert.deepEqual([u.from, u.to], [1, 2]);
  const t = u.changes.join('\n');
  assert.match(t, /pins? renamed: OUT → Y/);
  assert.match(t, /pins? removed: \+/);
  assert.match(t, /Unit D added/);
  assert.match(t, /SOIC-8: its pads or drawing changed/);
});

test('applying: the new copy and its Symbols, the version recorded, wires left behind counted, undoable', () => {
  let { lib, part, p, s, a } = setup();
  const plus = pinPositions(p, a.sym).find((x) => x.pin.name === '+').at;
  addWire(p, s, [plus, [plus[0] - 5080000, plus[1]]]);
  const sym = lib.symbols[part.units[0].symbol];
  sym.pins = sym.pins.filter((x) => x.name !== '+');
  bumpPart(part);
  const h = new History(() => p, (x) => { p = x; });
  let r;
  h.transact('Update from Library', (pr) => { r = applyUpdate(pr, Object.keys(pr.parts)[0], lib); });
  assert.equal(r.dangling, 1, 'the wire on the removed pin');
  const comp = Object.values(p.components)[0];
  assert.equal(p.parts[comp.partId].origin.version, 2);
  assert.equal(Object.keys(p.parts).length, 1, 'the old copy is gone');
  assert.ok(!Object.values(p.symbols).some((x) => x.symbol.pins.some((q) => q.name === '+')), 'the old Symbol is gone');
  assert.deepEqual(libraryUpdates(p, [lib]).map((u) => u.state), ['current']);
  deserialize(serialize(p));
  h.undo();
  assert.equal(p.parts[Object.values(p.components)[0].partId].origin.version, 1);
});

test('a Part whose Library is missing is listed as such', () => {
  const { p } = setup();
  assert.deepEqual(libraryUpdates(p, []).map((u) => u.state), ['missing']);
});
