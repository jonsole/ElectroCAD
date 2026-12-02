// Wildcards in every search (#128): one matcher for every search box.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchMatcher, matchesQuery, globRegex, hasWildcard } from '../src/renderer/core/search.js';
import { searchParts } from '../src/renderer/library/starter.js';
import { filterViolations } from '../src/renderer/core/erc.js';

const pick = (query, names) => names.filter(searchMatcher(query));

test('plain words match anywhere, every word must, and case is ignored', () => {
  const names = ['R_0805_2012Metric', 'C_0805_2012Metric', 'R_0603_1608Metric', 'SOIC-8_3.9x4.9mm_P1.27mm'];
  assert.deepEqual(pick('0805', names), ['R_0805_2012Metric', 'C_0805_2012Metric']);
  assert.deepEqual(pick('r_ 0805', names), ['R_0805_2012Metric']);
  assert.deepEqual(pick('soic', names), ['SOIC-8_3.9x4.9mm_P1.27mm']);
  assert.deepEqual(pick('', names), names, 'an empty query matches everything');
  assert.deepEqual(pick('   ', names), names);
});

test('* is any run of characters and ? one, matching a whole word', () => {
  const names = ['74HC00', '74HC595', 'SN74HC00', '74LS00', 'LQFP-48_7x7mm_P0.5mm', 'LQFP-64_10x10mm_P0.5mm', 'LQFP-100_14x14mm_P0.5mm', 'TQFP-32_7x7mm_P0.8mm', 'R1', 'R10', 'R2'];
  assert.deepEqual(pick('74HC*', names), ['74HC00', '74HC595'], 'anchored: not SN74HC00');
  assert.deepEqual(pick('*74hc*', names), ['74HC00', '74HC595', 'SN74HC00']);
  assert.deepEqual(pick('74??00', names), ['74HC00', '74LS00']);
  assert.deepEqual(pick('LQFP-??_*', names), ['LQFP-48_7x7mm_P0.5mm', 'LQFP-64_10x10mm_P0.5mm']);
  assert.deepEqual(pick('R?', names), ['R1', 'R2'], 'one character: not R10');
  assert.deepEqual(pick('*', names), names);
  // a wildcard word against each word of a longer text (a name and its keywords)
  assert.ok(matchesQuery('Op-amp dual LM358', 'LM3*'));
  assert.ok(!matchesQuery('Op-amp dual LM358', 'amp*'), 'amp* would need a word starting with amp');
  assert.ok(matchesQuery('Op-amp dual LM358', '*amp dual'), 'mixed: a wildcard word and a plain word');
  // regular-expression characters in a word are taken literally
  assert.ok(globRegex('C_0.1*').test('C_0.1uF') && !globRegex('C_0.1*').test('C_041uF'));
  assert.ok(hasWildcard('a*') && hasWildcard('a?') && !hasWildcard('abc'));
});

test('the part search takes wildcards', () => {
  const parts = [{ name: 'Resistor', prefix: 'R', keywords: 'res', category: 'Passives' }, { name: '74HC00', prefix: 'U', keywords: 'nand gate', category: 'ICs' }, { name: 'SN74HC00', prefix: 'U', category: 'ICs' }];
  assert.deepEqual(searchParts(parts, '74HC*').map((p) => p.name), ['74HC00']);
  assert.deepEqual(searchParts(parts, 'nand 74*').map((p) => p.name), ['74HC00']);
  assert.deepEqual(searchParts(parts, 'res').map((p) => p.name), ['Resistor']);
});

test('the ERC filter: a plain word starts a reference or net; a wildcard matches the whole of one', () => {
  const v = (refs, nets) => ({ severity: 'error', refs, nets });
  const list = [v(['R1'], ['VCC']), v(['R10'], ['GND']), v(['U1A'], ['/sheet/VCC_3V3'])];
  const refs = (q) => filterViolations(list, { query: q }).map((x) => x.refs[0]);
  assert.deepEqual(refs('r1'), ['R1', 'R10'], 'as before: starts with');
  assert.deepEqual(refs('R?'), ['R1'], 'a whole reference');
  assert.deepEqual(refs('VCC*'), ['R1', 'U1A'], 'a net, also without its sheet path');
  assert.deepEqual(refs('*'), ['R1', 'R10', 'U1A']);
});
