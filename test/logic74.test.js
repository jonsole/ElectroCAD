import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LOGIC74_LIBRARY, BUILTIN_LIBRARIES, isBuiltinLibrary, libraryParts, CATEGORIES } from '../src/renderer/library/starter.js';
import { librarySource, connectStatus, partMakeupProblems } from '../src/renderer/core/parts.js';
import { partProblems, unitLetter } from '../src/renderer/core/library.js';
import { newProject, footprintOf, pinPads } from '../src/renderer/core/project.js';
import { placeSymbol } from '../src/renderer/core/schematic.js';
import { SCH_GRID as G } from '../src/renderer/core/units.js';

const parts = Object.values(LOGIC74_LIBRARY.parts);
const src = librarySource(LOGIC74_LIBRARY);
const isTht = (fp) => fp.pads.every((p) => p.layers.includes('*.Cu'));

test('the 74 Series Library is built in and read-only, beside Built-in', () => {
  assert.deepEqual(BUILTIN_LIBRARIES.map((l) => l.id), ['builtin', '74xx']);
  assert.ok(isBuiltinLibrary(LOGIC74_LIBRARY) && isBuiltinLibrary('74xx') && !isBuiltinLibrary('my-parts'));
  assert.equal(LOGIC74_LIBRARY.name, '74 Series');
  assert.ok(parts.length >= 50, `${parts.length} parts`);
  assert.equal(libraryParts(LOGIC74_LIBRARY).length, parts.length);
  for (const name of ['74HC00', '74HC04', '74HC14', '74HC74', '74HC138', '74HC245', '74HC595', '74HC4051', '74LVC1G00', '74LVC1G04', '74LVC1G125', '74LVC1G3157']) assert.ok(parts.some((p) => p.name === name), name);
});

test('every 74 Series Part: sound, Pins on the grid, every Pin on a Pad in SMD and through-hole packages', () => {
  for (const part of parts) {
    assert.equal(part.category, 'Logic', part.name);
    assert.ok(CATEGORIES.includes(part.category));
    assert.deepEqual(partProblems(part, LOGIC74_LIBRARY), [], part.name);
    assert.deepEqual(partMakeupProblems(src, part), [], part.name);
    for (const u of part.units) {
      for (const p of src.symbol(u.symbol).pins) {
        assert.ok(p.at.every((v) => v % G === 0), `${part.name} ${u.name}.${p.name} off the grid`);
        assert.equal(p.length % G, 0, `${part.name} ${u.name}.${p.name} length`);
      }
    }
    const fps = part.footprints.map((v) => LOGIC74_LIBRARY.footprints[v.footprint]);
    if (/1G/.test(part.name)) {
      // single gates are SMD only: SOT-23 (the default) and SC-70
      assert.deepEqual(fps.map((f) => f.name.split('_')[0]), [fps[0].pads.length === 5 ? 'SOT-23-5' : 'SOT-23-6', fps[0].pads.length === 5 ? 'SOT-353' : 'SOT-363'], part.name);
      assert.ok(!fps.some(isTht), part.name);
    } else {
      assert.ok(fps.some(isTht) && fps.some((f) => !isTht(f)), `${part.name}: SMD and through-hole`);
      assert.match(fps[0].name, /^SOIC/, `${part.name}: SOIC is the default`);
    }
    const pads = fps[0].pads.length;
    for (const v of part.footprints) {
      const st = connectStatus(src, part, v);
      assert.equal(st.connected, st.total, `${part.name} on ${v.name}: every Pin has a Pad`);
      // the only Pads left over are the NC pins of the 4-input and 8-input gates
      assert.ok(st.pads.length <= 3, `${part.name} on ${v.name}: Pads ${st.pads} unused`);
      assert.equal(LOGIC74_LIBRARY.footprints[v.footprint].pads.length, pads, `${part.name}: every package has the same pin count`);
    }
  }
});

test('gates carry a power Unit on VCC and GND; box parts have them on the box', () => {
  const pins = (name) => { const p = parts.find((x) => x.name === name); return p.units.map((u) => src.symbol(u.symbol).pins); };
  const hc00 = parts.find((p) => p.name === '74HC00');
  assert.deepEqual(hc00.units.map((u) => u.name), ['A', 'B', 'C', 'D', 'E']);
  assert.ok(pins('74HC00')[4].every((p) => p.type === 'power_in'));
  assert.ok(pins('74HC595')[0].some((p) => p.name === 'VCC') && pins('74HC595')[0].some((p) => p.name === '~{OE}'));
  assert.ok(pins('74HC125')[0].some((p) => p.type === 'tri_state'));
});

test('a 74 Series Part places, and its pins reach the right pads', () => {
  const p = newProject();
  const hc595 = LOGIC74_LIBRARY.parts['74hc595'];
  const a = placeSymbol(p, p.schematic.sheets[0], hc595, [0, 0]);
  assert.match(footprintOf(p, a.comp).name, /^SOIC-16/);
  assert.deepEqual(pinPads(p, a.comp, 'A.Q0'), ['15']);
  assert.deepEqual(pinPads(p, a.comp, 'A.DS'), ['14']);
  const dipVariant = hc595.footprints.find((v) => /DIP/.test(v.name));
  const b = placeSymbol(p, p.schematic.sheets[0], hc595, [0, 0], { footprint: { variant: dipVariant.id } });
  assert.match(footprintOf(p, b.comp).name, /^DIP-16/);
  assert.ok(Object.keys(p.parts).every((k) => k.startsWith('74xx/')));
});

test('a single gate: SOT-23-5 by default, its pins on the standard pads, a bare Reference', () => {
  const p = newProject();
  const g = LOGIC74_LIBRARY.parts['74lvc1g00'];
  const a = placeSymbol(p, p.schematic.sheets[0], g, [0, 0]);
  assert.equal(footprintOf(p, a.comp).name, 'SOT-23-5');
  assert.deepEqual(['A.A', 'A.B', 'A.Y', 'B.VCC', 'B.GND'].map((k) => pinPads(p, a.comp, k)[0]), ['1', '2', '4', '5', '3']);
  assert.equal(unitLetter(g, 0, src), '', 'one gate and a power Unit: U1, not U1A');
  const inv = LOGIC74_LIBRARY.parts['74lvc1g04'];
  const st = connectStatus(src, inv, inv.footprints[0]);
  assert.deepEqual(st.pads, ['1'], 'pin 1 of a buffer or inverter is NC');
});
