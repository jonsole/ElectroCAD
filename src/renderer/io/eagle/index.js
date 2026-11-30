// Eagle 6+ / Fusion Electronics import (#36): .sch and/or .brd XML -> an ElectroCAD Project, with a
// loss report. Formats other than ElectroCAD's own are lossy converters (ADR-0004): what can't be
// carried over is said, not guessed.
import { parseXml } from '../xml.js';
import { newProject, newBoard, addFootprint, footprintOf } from '../../core/project.js';
import { changeList, applyChanges } from '../../core/annotate.js';
import { padNets } from '../../core/footprint.js';
import { Report } from './common.js';
import { importEagleSchematic } from './schematic.js';
import { importEagleBoard } from './board.js';

/** Which Eagle file a text is: 'sch' | 'brd' | 'lbr' | null. */
export function eagleKind(text) {
  if (!/<eagle[\s>]/.test(text.slice(0, 4000))) return null;
  if (/<schematic[\s>]/.test(text)) return 'sch';
  if (/<board[\s>]/.test(text)) return 'brd';
  if (/<library[\s>]/.test(text)) return 'lbr';
  return null;
}

/**
 * Import an Eagle schematic and/or board. Returns { project, report: [text], check } where check
 * says how the Schematic's Netlist compares with Eagle's nets ({ ok, mismatches }) and which board
 * signals don't match the Schematic.
 */
export { importLog, eagleVersion, drcLines } from './log.js';

export function importEagle({ sch = null, brd = null, name = 'Imported from Eagle' } = {}) {
  if (!sch && !brd) throw new Error('Choose an Eagle .sch and/or .brd file.');
  const report = new Report();
  let project, eagle = null, verify = { ok: true, mismatches: [] };
  if (sch) {
    const r = importEagleSchematic(parseXml(sch), { name, report });
    project = r.project; eagle = r.eagle;
    verify = r.verify();
  } else project = newProject(name);
  let board = { mismatched: [] };
  if (brd) board = importEagleBoard(parseXml(brd), project, { report, eagle });
  // text in Eagle's vector-font metrics, so sizes and spacing come out as Eagle drew them (#79)
  project.schematic.textFont = 'vector';
  project.board.textFont = 'vector';
  return { project, report: report.list(), check: { schematic: verify, signals: board.mismatched || [], signalDetails: board.details || [] } };
}

/**
 * Import an Eagle board into `project`, an existing Project with a Schematic (one imported from the
 * matching .sch earlier): its Board is replaced by the board's (footprints matched to the
 * Schematic's parts by reference), the Schematic is kept. Changes `project` in place; returns
 * { project, report, check } as importEagle does.
 */
export function importEagleBoardInto(project, brd) {
  const report = new Report();
  const copper = project.board?.stack?.copper || 2;
  project.board = newBoard(copper);
  // `eagle` given: the Schematic is there already, so no stub is made for the board's parts
  const board = importEagleBoard(parseXml(brd), project, { report, eagle: { fromProject: true } });
  project.board.textFont = 'vector';
  return { project, report: report.list(), check: { schematic: { ok: true, mismatches: [] }, signals: board.mismatched || [], signalDetails: board.details || [] } };
}

/**
 * Import an Eagle schematic into `project`, an existing Project with a Board (one imported from the
 * matching .brd earlier, whose Schematic is the stub a board on its own gets): the Schematic, its
 * Parts and Components become the .sch's, and the Board stays where it is. Each placed Footprint
 * goes to the new Component with its reference, keeping the board's package (as importing both
 * together does); one with no part on the Schematic becomes a board-only Footprint, keeping its
 * pads' nets. Forward annotation then brings the Board's nets from the Schematic and adds the parts
 * the board didn't have. `check.signals` lists where the Schematic connects pads differently. Changes
 * `project` in place; returns { project, report, check } as importEagle does.
 */
export function importEagleSchematicInto(project, sch) {
  const report = new Report();
  const r = importEagleSchematic(parseXml(sch), { name: project.name, report });
  const s = r.project, verify = r.verify();
  const board = project.board;
  const newByRef = new Map(Object.values(s.components).map((c) => [c.ref, c]));
  const refOf = (p, key) => p.components[key]?.ref;
  // the board's nets as they were, by reference and pad
  const before = new Map();
  for (const [k, net] of padNets(board)) { const [key, pad] = [k.slice(0, k.lastIndexOf(':')), k.slice(k.lastIndexOf(':') + 1)]; const bf = board.footprints.find((f) => (f.componentId || f.id) === key); before.set(`${refOf(project, key) ?? bf?.ref}:${pad}`, net); }
  // board-only Footprints keep their own footprints, now in the new Project's table
  for (const bf of board.footprints) if (!bf.componentId && bf.fpKey && project.footprints?.[bf.fpKey]) bf.fpKey = addFootprint(s, project.footprints[bf.fpKey].library, project.footprints[bf.fpKey].footprint);
  const boardOnly = [];
  for (const bf of board.footprints) {
    if (!bf.componentId) continue;
    const old = project.components[bf.componentId];
    const fp = footprintOf(project, old);
    const comp = old && newByRef.get(old.ref);
    if (comp && fp) {
      // the board's package counts; it replaces the Part's own footprint, so its Pin map applies
      const part = comp.footprint?.fpId && s.parts?.[comp.partId];
      if (part?.footprints?.[comp.footprint.fpId]) part.footprints[comp.footprint.fpId] = structuredClone(fp);
      else comp.footprint = { fpKey: addFootprint(s, 'eagle', fp) };
      bf.componentId = comp.id;
    } else if (old && fp) {
      // no part on the Schematic (a mounting hole, a logo…): board-only, its pads keeping their nets
      const nets = {};
      for (const p of fp.pads || []) { const n = before.get(`${old.ref}:${p.number}`); if (n) nets[p.number] = n; }
      delete bf.componentId;
      Object.assign(bf, { ref: old.ref, ...(old.value ? { value: old.value } : {}), fpKey: addFootprint(s, 'eagle', fp), padNets: nets });
      boardOnly.push(old.ref);
    }
  }
  if (boardOnly.length) report.add(`Footprints with no part on the Schematic became board-only: ${boardOnly.join(', ')}`);
  // the new Project: the Schematic's, with the Board (and the Project's own id and name)
  const keep = { id: project.id, name: project.name };
  for (const k of Object.keys(project)) delete project[k];
  Object.assign(project, s, keep, { board });
  project.schematic.textFont = 'vector';
  applyChanges(project, changeList(project));
  // where the Schematic connects pads differently from the board (names aside: an unnamed net is
  // N$… in one and named after a pad in the other): a board net split between Schematic nets, or
  // a Schematic net joining board nets
  const after = new Map();
  for (const [k, net] of padNets(project.board)) {
    const key = k.slice(0, k.lastIndexOf(':')), pad = k.slice(k.lastIndexOf(':') + 1);
    const bf = project.board.footprints.find((f) => (f.componentId || f.id) === key);
    after.set(`${refOf(project, key) ?? bf?.ref}:${pad}`, net);
  }
  const groups = (from, to) => { const m = new Map(); for (const [k, a] of from) { const b = to.get(k); if (b == null) continue; if (!m.has(a)) m.set(a, new Set()); m.get(a).add(b); } return m; };
  const signals = [];
  for (const [a, bs] of groups(before, after)) if (bs.size > 1) signals.push(`Board net ${a} is ${[...bs].join(', ')} on the Schematic`);
  for (const [b, as] of groups(after, before)) if (as.size > 1) signals.push(`Schematic net ${b} joins board nets ${[...as].join(', ')}`);
  return { project, report: report.list(), check: { schematic: verify, signals, signalDetails: [] } };
}
