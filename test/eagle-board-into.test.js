// An Eagle board imported on its own after its schematic (the user's bug), or a schematic after its
// board: it goes into the open Project, with the same result as importing both together.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importEagle, importEagleBoardInto, importEagleSchematicInto } from '../src/renderer/io/eagle/index.js';
import { padNets } from '../src/renderer/core/footprint.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'eagle');
const SCH = fs.readFileSync(path.join(dir, 'regulator.sch'), 'utf8');
const BRD = fs.readFileSync(path.join(dir, 'regulator.brd'), 'utf8');

test('a board imported into a project with its schematic keeps the schematic and matches a joint import', () => {
  const project = importEagle({ sch: SCH, name: 'reg' }).project;
  const sheets = JSON.stringify(project.schematic.sheets), comps = Object.keys(project.components).sort();
  project.board.tracks.push({ id: 'old', a: [0, 0], b: [1, 1], width: 1, layer: 'F.Cu', net: '' }); // replaced
  const r = importEagleBoardInto(project, BRD);
  assert.equal(r.project, project);
  assert.equal(JSON.stringify(project.schematic.sheets), sheets, 'the schematic is untouched');
  assert.deepEqual(Object.keys(project.components).sort(), comps, 'no stub parts are added');
  assert.ok(!project.board.tracks.some((t) => t.id === 'old'), 'the old board is replaced');
  const joint = importEagle({ sch: SCH, brd: BRD, name: 'reg' }).project, both = joint.board;
  const sum = (b) => [b.footprints.length, b.tracks.length, b.vias.length, b.zones.length, b.stack.copper];
  assert.deepEqual(sum(project.board), sum(both));
  const placed = (p) => p.board.footprints.map((f) => JSON.stringify([p.components[f.componentId]?.ref ?? f.ref, f.at, f.rot, f.side])).sort();
  assert.deepEqual(placed(project), placed(joint), 'the footprints are placed as in the joint import');
  assert.deepEqual(r.check.signals, [], 'every board signal matches the schematic');
});

test('a schematic imported into a project with its board keeps the board and matches a joint import', () => {
  const project = importEagle({ brd: BRD, name: 'reg' }).project, id = project.id;
  const r = importEagleSchematicInto(project, SCH);
  const joint = importEagle({ sch: SCH, brd: BRD, name: 'reg' }).project;
  assert.equal(project.id, id, 'the same Project');
  assert.ok(!Object.values(project.parts).some((p) => /stub/.test(p.id)), 'the stub parts are gone');
  assert.equal(project.schematic.sheets.length, joint.schematic.sheets.length);
  const placed = (p) => p.board.footprints.map((f) => JSON.stringify([p.components[f.componentId]?.ref ?? f.ref, f.at, f.rot, f.side])).sort();
  assert.deepEqual(placed(project), placed(joint), 'every footprint where it was, on the right part');
  const nets = (p) => [...padNets(p.board)].map(([k, v]) => `${p.components[k.slice(0, k.lastIndexOf(':'))]?.ref}${k.slice(k.lastIndexOf(':'))}=${v}`).sort();
  assert.deepEqual(nets(project), nets(joint), 'the pads on the Schematic\'s nets');
  assert.equal(project.board.tracks.length, joint.board.tracks.length);
  assert.ok(r.check.schematic.ok);
  assert.deepEqual(r.check.signals, [], 'the Schematic connects the pads as the board does');
});
