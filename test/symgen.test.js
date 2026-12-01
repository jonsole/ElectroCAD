// Generated Symbols (#111 M4): pins on the 50 mil grid with unique names; a box from names or a count.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateSymbol, SYMBOL_KINDS, pinNames, typeFromName } from '../src/renderer/core/symgen.js';
import { SCH_GRID } from '../src/renderer/core/units.js';
import { ECAD_SCHEMA } from '../src/renderer/core/ecad-schema.js';
import { checkSchema } from '../src/renderer/core/schema-check.js';

const onGrid = ([x, y]) => x % SCH_GRID === 0 && y % SCH_GRID === 0;

test('every kind: pins on the grid, unique names, a valid Symbol', () => {
  for (const [kind] of SYMBOL_KINDS) {
    const s = generateSymbol(kind, { pins: 'VCC, GND, A0-A3, OUT', name: kind });
    assert.ok(s.pins.length >= 2, kind);
    for (const p of s.pins) assert.ok(onGrid(p.at), `${kind} ${p.name} ${p.at}`);
    assert.equal(new Set(s.pins.map((p) => p.name)).size, s.pins.length, kind);
    assert.deepEqual(checkSchema({ ...ECAD_SCHEMA, ...ECAD_SCHEMA.$defs.partSymbol, $defs: ECAD_SCHEMA.$defs }, s), [], kind);
  }
});

test('a box: names from text or a count, split left and right, types guessed from names', () => {
  assert.deepEqual(pinNames('8'), ['1', '2', '3', '4', '5', '6', '7', '8']);
  assert.deepEqual(pinNames('VCC, D0-D2, GND, GND'), ['VCC', 'D0', 'D1', 'D2', 'GND', 'GND@2']);
  const s = generateSymbol('box', { pins: 'VCC, D0-D2, GND, OUT', left: 4 });
  assert.deepEqual(s.pins.filter((p) => p.dir === 'R').map((p) => p.name), ['VCC', 'D0', 'D1', 'D2']);
  assert.deepEqual(s.pins.filter((p) => p.dir === 'L').map((p) => p.name), ['GND', 'OUT']);
  assert.deepEqual(['VCC', 'GND', 'OUT', 'D0'].map(typeFromName), ['power_in', 'power_in', 'output', 'passive']);
});
