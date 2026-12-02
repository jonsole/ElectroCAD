// User Libraries (#13): the user's own Parts, kept outside Projects (folders on desktop,
// IndexedDB in the browser, through the platform bridge). DOM-free.
//
// A Library file (.ecadlib) is JSON, as an Eagle library (#111, ADR-0017):
//   { format: 'electrocad-library', version: 3, id, name, symbols: { [symbolId]: Symbol },
//     footprints: { [footprintId]: Footprint }, parts: { [partId]: Part } }
// A Part is the Native format's Part (core/ecad-schema.js) plus the Library-only keys `category`
// and `manufacturer`; its Units' symbols and its variants' footprints are ids in this Library. Its
// origin is { library: <Library id>, partId, version }; the version goes up each time the Part is
// saved with changes, so a Project records which edition it used. Version 2 files (Units with
// their own drawings) are upgraded when read.
import { SCH_GRID as G } from './units.js';
import { ECAD_SCHEMA } from './ecad-schema.js';
import { checkSchema } from './schema-check.js';
import { isInline, fromInline, librarySource, partMakeupProblems, bindLibrary } from './parts.js';

export const LIBRARY_FORMAT = 'electrocad-library';
export const LIBRARY_VERSION = 3; // 2: Footprints (#19); 3: shared Symbols, Footprint variants (#111)
export const LIBRARY_EXTENSION = 'ecadlib';
export const PIN_TYPES = ['passive', 'input', 'output', 'bidirectional', 'tri_state', 'power_in', 'power_out', 'open_collector', 'open_emitter', 'unspecified', 'no_connect'];
export const PART_CATEGORIES = ['Passives', 'Semiconductors', 'Connectors', 'ICs', 'Logic', 'Power', 'Other'];

export class LibraryError extends Error {
  constructor(message) { super(message); this.name = 'LibraryError'; }
}

/** A lower-case id from a name ("My parts" -> "my-parts"), unique among `taken`. */
export function slugId(name, taken = []) {
  const base = String(name || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'item';
  const used = new Set(taken);
  let id = base;
  for (let i = 2; used.has(id); i++) id = `${base}-${i}`;
  return id;
}

export function newLibrary(name, takenIds = []) {
  const n = String(name || '').trim() || 'My parts';
  return { format: LIBRARY_FORMAT, version: LIBRARY_VERSION, id: slugId(n, takenIds), name: n, symbols: {}, footprints: {}, parts: {} };
}

/** A new Part in `library`: one Unit with a body rectangle and no Pins yet. */
export function newPart(library, name = 'New part') {
  const id = slugId(name, Object.keys(library.parts));
  return {
    id, name, prefix: 'U', defaultValue: name, category: 'ICs', keywords: '',
    origin: { library: library.id, partId: id, version: 0 },
    units: [newUnit(0)],
    footprints: {},
    pinMap: {},
  };
}

export const unitName = (i) => String.fromCharCode(65 + i);

/** A Unit whose Pins are all power inputs (a 74xx or op-amp power gate). */
export const isPowerUnit = (u, src = null) => { const pins = u?.pins || src?.symbol(u?.symbol)?.pins; return !!pins?.length && pins.every((p) => p.type === 'power_in'); };

/**
 * What follows a Reference for a Unit, on Parts with more than one Unit: the Unit's own name when
 * it's a short label unique in the Part (A, B, P, -1… as Eagle names gates), else A, B… by position.
 * Power-only Units don't count (`src` reads the Symbols of a Part in the new shape, core/parts.js): a Part with one ordinary Unit and a power Unit shows a bare
 * Reference on the ordinary one (IC9, not IC9A), and the power Unit keeps its tag (IC9P).
 */
export function unitLetter(part, unit = 0, src = null) {
  if (!part || part.units.length <= 1) return '';
  const i = unit || 0, u = part.units[i];
  if (!isPowerUnit(u, src) && part.units.filter((x) => !isPowerUnit(x, src)).length <= 1) return '';
  const name = String(u?.name ?? '');
  const short = (n) => /^[^\s]{1,4}$/.test(n);
  const names = part.units.map((x) => String(x.name ?? ''));
  return short(name) && names.every(short) && new Set(names).size === names.length ? name : unitName(i);
}

export function newUnit(index) {
  return { name: unitName(index), hidePinNumbers: false, hidePinNames: false, graphics: [{ type: 'rect', a: [-4 * G, -4 * G], b: [4 * G, 4 * G], fill: 'background' }], pins: [] };
}

/** Add a Unit (a copy of the body of Unit `copyFrom`, without its Pins). Returns its index. */
export function addUnit(part, copyFrom = null) {
  const u = copyFrom != null && part.units[copyFrom]
    ? { ...structuredClone(part.units[copyFrom]), pins: [] }
    : newUnit(part.units.length);
  part.units.push(u);
  part.units.forEach((x, i) => { x.name = unitName(i); });
  return part.units.length - 1;
}

export function removeUnit(part, index) {
  if (part.units.length < 2) throw new LibraryError('A part keeps at least one unit.');
  part.units.splice(index, 1);
  part.units.forEach((x, i) => { x.name = unitName(i); });
}

/** The lowest whole Pin number not used by any Unit. */
export function nextPinNumber(part) {
  const used = new Set(part.units.flatMap((u) => u.pins.map((p) => p.number)));
  let n = 1;
  while (used.has(String(n))) n++;
  return String(n);
}

/** Which way a Pin placed at `at` should point: into the body, from the side it is on. */
export function pinDirToward([x, y]) {
  if (Math.abs(x) >= Math.abs(y)) return x <= 0 ? 'R' : 'L';
  return y <= 0 ? 'D' : 'U';
}

/** Add a Pin at a grid point with the next free number, pointing into the body. */
export function addPin(part, unitIndex, at, opts = {}) {
  const pin = { number: nextPinNumber(part), name: '~', at: [snapG(at[0]), snapG(at[1])], dir: pinDirToward(at), length: 2 * G, type: 'passive', ...opts };
  part.units[unitIndex].pins.push(pin);
  return pin;
}

const snapG = (v) => Math.round(v / G) * G;

const schemaOf = (def) => ({ ...ECAD_SCHEMA, ...ECAD_SCHEMA.$defs[def], $defs: ECAD_SCHEMA.$defs });
const damaged = (def, x) => checkSchema(schemaOf(def), x).map((e) => `Damaged: ${e.replace(/^\$\.?/, '')}`);

/**
 * Everything wrong with a Part, in plain words (an empty list means it can be saved). A Part in the
 * inline shape (the Symbol editor's draft): the schema shape, a name, a usable prefix, Pin numbers
 * unique across Units, every Unit with a Pin, Pins on the 50 mil grid, and every Pin with a Pad on
 * each Preferred footprint. A Part in the new shape (with its `library`): the schema shape, a name,
 * a prefix, and its make-up (core/parts.js partMakeupProblems).
 */
export function partProblems(part, library = null) {
  const out = [];
  if (!part || typeof part !== 'object') return ['This is not a part.'];
  if (!String(part.name || '').trim()) out.push('The part needs a name.');
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(String(part.prefix || ''))) out.push('The prefix must be letters (and digits), e.g. R, U or SW.');
  if (!Array.isArray(part.units) || !part.units.length) { out.push('The part needs at least one unit.'); return out; }
  const { category, manufacturer, ...native } = part;
  void category; void manufacturer;
  if (!isInline(part)) {
    out.push(...damaged('part', native).slice(0, 5));
    if (library && !out.some((x) => x.startsWith('Damaged'))) out.push(...partMakeupProblems(librarySource(library), part));
    return out;
  }
  let conv = null;
  try { conv = fromInline(native); } catch (e) { out.push(`Damaged: ${e.message}`); }
  if (conv) out.push(...[...damaged('part', conv.part), ...Object.values(conv.symbols).flatMap((x) => damaged('partSymbol', x))].slice(0, 5));
  const seen = new Map();
  part.units.forEach((u, i) => {
    const label = part.units.length > 1 ? `Unit ${unitName(i)}` : 'The part';
    if (!u.pins.length) out.push(`${label} has no pins.`);
    for (const p of u.pins) {
      const n = String(p.number ?? '').trim();
      if (!n) { out.push(`${label} has a pin without a number.`); continue; }
      if (seen.has(n)) out.push(`Pin number ${n} is used twice (${seen.get(n)} and ${part.units.length > 1 ? `unit ${unitName(i)}` : 'again'}).`);
      else seen.set(n, part.units.length > 1 ? `unit ${unitName(i)}` : 'once');
      if (p.at.some((v) => v % G !== 0)) out.push(`Pin ${n} is off the 50 mil grid, so wires can't reach it.`);
    }
  });
  for (const [fpId, fp] of Object.entries(part.footprints || {})) {
    const pads = new Set(fp.pads.map((p) => p.number));
    const missing = [...seen.keys()].filter((n) => !pads.has(part.pinMap?.[fpId]?.[n] ?? n));
    if (missing.length) out.push(`${fp.name} has no pad for pin${missing.length === 1 ? '' : 's'} ${missing.join(', ')}.`);
  }
  return out;
}

/**
 * Put an inline Part into a Library in the new shape: its Units' drawings become the Library's
 * Symbols (ids from the Part's id, replacing the Part's own earlier ones), its Preferred footprints
 * the Library's Footprints (an identical one is reused; a different one with that id gets a new id).
 * Returns the Part in the new shape (not yet stored).
 */
function intoLibrary(library, part) {
  library.symbols ||= {}; library.footprints ||= {};
  const conv = fromInline(part, { symbolId: part.id });
  const own = new Set(Object.keys(conv.symbols));
  for (const [id, sym] of Object.entries(conv.symbols)) library.symbols[id] = sym;
  // this Part's Symbols from an earlier save that it no longer uses go, unless another Part uses them
  const before = library.parts[part.id];
  if (before && !isInline(before)) for (const u of before.units) if (!own.has(u.symbol) && !Object.values(library.parts).some((p) => p !== before && p.units.some((x) => x.symbol === u.symbol))) delete library.symbols[u.symbol];
  const fpIds = {};
  for (const [id, fp] of Object.entries(conv.footprints)) {
    const same = JSON.stringify(fp);
    let k = id;
    for (let i = 2; library.footprints[k] && JSON.stringify(library.footprints[k]) !== same; i++) k = `${id}-${i}`;
    library.footprints[k] = fp;
    fpIds[id] = k;
  }
  conv.part.footprints = conv.part.footprints.map((v) => ({ ...v, footprint: fpIds[v.footprint] }));
  return conv.part;
}

/**
 * Save a Part into a Library: refused with a LibraryError listing the problems when it isn't
 * sound; otherwise stored with its origin pointing at this Library and the version raised when
 * the content changed. A Part in the inline shape is stored in the new shape. Returns the stored Part.
 */
export function savePart(library, part) {
  const problems = partProblems(part, library);
  if (problems.length) throw new LibraryError(`This part can't be saved yet:\n• ${problems.join('\n• ')}`);
  const before = library.parts[part.id];
  const shaped = isInline(part) ? intoLibrary(library, part) : structuredClone(part);
  const strip = (p) => { const { origin, ...rest } = p; void origin; return JSON.stringify(rest); };
  const changed = !before || strip(before) !== strip(shaped);
  const version = (before?.origin?.version || part.origin?.version || 0) + (changed ? 1 : 0);
  const stored = { ...shaped, origin: { library: library.id, partId: part.id, version: Math.max(1, version) } };
  library.parts[part.id] = stored;
  bindLibrary(library);
  return stored;
}

export function renameLibrary(library, name) {
  const n = String(name || '').trim();
  if (!n) throw new LibraryError('A library needs a name.');
  library.name = n; // the id stays, so Projects' Library origins still match
}

export const serializeLibrary = (library) => JSON.stringify(library, null, 1) + '\n';

/** Read a Library file. Throws LibraryError with a user-facing message. */
export function parseLibrary(text) {
  let j;
  try { j = JSON.parse(text); } catch { throw new LibraryError('This file is not an ElectroCAD library (it is not valid JSON).'); }
  if (!j || j.format !== LIBRARY_FORMAT) throw new LibraryError('This file is not an ElectroCAD library.');
  // version 1 had no Footprints, version 2 kept each Unit's drawing in its Part: both are upgraded
  if (j.version === 1 && !j.footprints) { j.footprints = {}; j.version = 2; }
  if (j.version === 2 && j.parts && typeof j.parts === 'object') upgradeLibrary(j);
  if (j.version !== LIBRARY_VERSION) throw new LibraryError(`This library was saved by a different version of ElectroCAD (library version ${j.version}; this app reads ${LIBRARY_VERSION}).`);
  if (typeof j.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,40}$/.test(j.id) || typeof j.name !== 'string' || !j.parts || typeof j.parts !== 'object' || !j.footprints || typeof j.footprints !== 'object' || !j.symbols || typeof j.symbols !== 'object') throw new LibraryError('This library file is damaged.');
  for (const [id, sym] of Object.entries(j.symbols)) {
    const bad = damaged('partSymbol', sym);
    if (bad.length) throw new LibraryError(`This library file is damaged: symbol ${sym?.name || id} (${bad[0].replace('Damaged: ', '')}).`);
  }
  for (const [id, fp] of Object.entries(j.footprints)) {
    const bad = footprintSchemaErrors(fp);
    if (bad.length) throw new LibraryError(`This library file is damaged: footprint ${fp?.name || id} (${bad[0]}).`);
  }
  for (const [id, p] of Object.entries(j.parts)) {
    const problems = partProblems(p).filter((x) => x.startsWith('Damaged'));
    if (p.id !== id || problems.length) throw new LibraryError(`This library file is damaged: part ${p.name || id}${problems.length ? ` (${problems[0]})` : ''}.`);
  }
  return bindLibrary(j);
}

/** A version 2 Library in the new shape (version 3): each Part's Units become Symbols (#111). */
export function upgradeLibrary(j) {
  j.symbols ||= {}; j.footprints ||= {};
  const parts = j.parts;
  j.parts = {};
  for (const [id, p] of Object.entries(parts)) {
    if (!isInline(p)) { j.parts[id] = p; continue; }
    try { j.parts[id] = { ...intoLibrary(j, p), origin: p.origin }; } catch { j.parts[id] = p; } // left as it was: reported as damaged
  }
  j.version = LIBRARY_VERSION;
  return j;
}

// ---------------------------------------------------------------- Footprints (#19)

/** Layers a Pad can be on: SMD pads on the top; through-hole pads on every copper and mask layer. */
export const SMD_LAYERS = ['F.Cu', 'F.Paste', 'F.Mask'];
export const THT_LAYERS = ['*.Cu', '*.Mask'];
/** Layers a Footprint's graphics can be drawn on (its own side; flipping puts them on B.*). */
export const FOOTPRINT_LAYERS = ['F.SilkS', 'F.CrtYd', 'F.Fab'];
export const PAD_SHAPES = ['rect', 'roundrect', 'circle', 'oval', 'chamfer'];

export function newFootprint(name = 'New footprint') {
  return { name, pads: [], graphics: [] };
}

const footprintSchemaErrors = (fp) => checkSchema({ ...ECAD_SCHEMA, ...ECAD_SCHEMA.$defs.footprint, $defs: ECAD_SCHEMA.$defs }, fp).map((e) => e.replace(/^\$\.?/, ''));

/**
 * What is wrong with a Footprint: `errors` stop it being saved, `warnings` don't.
 *  errors: no name, no pads, a pad without a number, sizes not above zero, a through-hole pad
 *          without a drill or with a drill as big as the pad, damage (the schema)
 *  warnings: pad numbers used twice (they are joined: one Net), no courtyard
 */
export function footprintProblems(fp) {
  const errors = [], warnings = [];
  if (!fp || typeof fp !== 'object') return { errors: ['This is not a footprint.'], warnings };
  if (!String(fp.name || '').trim()) errors.push('The footprint needs a name.');
  for (const e of footprintSchemaErrors(fp).slice(0, 3)) errors.push(`Damaged: ${e}`);
  const pads = Array.isArray(fp.pads) ? fp.pads : [];
  if (!pads.length) errors.push('The footprint has no pads.');
  const count = new Map();
  for (const p of pads) {
    const n = String(p.number ?? '').trim();
    if (!n) { errors.push('A pad has no number.'); continue; }
    count.set(n, (count.get(n) || 0) + 1);
    if (!(p.size?.[0] > 0 && p.size?.[1] > 0)) errors.push(`Pad ${n} needs a width and height above zero.`);
    const tht = (p.layers || []).includes('*.Cu');
    if (tht && !(p.drill > 0)) errors.push(`Through-hole pad ${n} needs a drill.`);
    if (p.drill > 0 && p.size && p.drill >= Math.min(p.size[0], p.size[1])) errors.push(`Pad ${n}'s drill is as big as the pad: no copper is left around it.`);
    if (!tht && p.drill > 0) errors.push(`Pad ${n} has a drill but is SMD: make it through-hole.`);
  }
  const twice = [...count].filter(([, c]) => c > 1).map(([n]) => n);
  if (twice.length) warnings.push(`Pad number${twice.length === 1 ? '' : 's'} ${twice.join(', ')} ${twice.length === 1 ? 'is' : 'are'} used more than once: those pads are joined (one net), as for a tab.`);
  if (!(fp.graphics || []).some((g) => /CrtYd$/.test(g.layer || ''))) warnings.push('There is no courtyard (F.CrtYd): DRC can\'t check that parts keep apart.');
  return { errors, warnings };
}

/**
 * Save a Footprint into a Library under `id` (a new id from its name when null). Refused with a
 * LibraryError when it has errors. Returns the id.
 */
export function saveFootprint(library, fp, id = null) {
  const { errors } = footprintProblems(fp);
  if (errors.length) throw new LibraryError(`This footprint can't be saved yet:\n• ${errors.join('\n• ')}`);
  library.footprints ||= {};
  const key = id || slugId(fp.name, Object.keys(library.footprints));
  library.footprints[key] = structuredClone({ name: fp.name, pads: fp.pads, graphics: fp.graphics || [], ...(fp.model ? { model: fp.model } : {}) });
  return key;
}

/** Every Footprint in these Libraries: [{ library, id, footprint }]. */
export const libraryFootprints = (libraries) => libraries.flatMap((l) => Object.entries(l.footprints || {}).map(([id, footprint]) => ({ library: l, id, footprint })));

// ---------------------------------------------------------------- Libraries as Eagle has them (#111)

/** A new, empty Symbol in a Library: a body rectangle and no Pins. Returns its id. */
export function newSymbol(library, name = 'New symbol') {
  library.symbols ||= {};
  const id = slugId(name, Object.keys(library.symbols));
  library.symbols[id] = { name, graphics: [{ type: 'rect', a: [-4 * G, -4 * G], b: [4 * G, 4 * G], fill: 'background' }], pins: [] };
  return id;
}

/** A new Part in a Library (the new shape): no Units or Footprints yet. Returns it, stored. */
export function newLibraryPart(library, name = 'New part') {
  const id = slugId(name, Object.keys(library.parts));
  const part = { id, name, prefix: 'U', defaultValue: name, category: 'ICs', keywords: '', origin: { library: library.id, partId: id, version: 1 }, units: [], footprints: [] };
  library.parts[id] = part;
  bindLibrary(library);
  return part;
}

/** Put an item into a Library table under an id from its name; an identical one already there is reused. */
function putItem(table, item) {
  const same = JSON.stringify(item);
  for (const [id, x] of Object.entries(table)) if (JSON.stringify(x) === same) return id;
  const id = slugId(item.name, Object.keys(table));
  table[id] = structuredClone(item);
  return id;
}
/** Add a Footprint to a Library (a copy; an identical one is reused). Returns its id. */
export const addLibraryFootprint = (library, fp) => putItem((library.footprints ||= {}), fp);
/** Add a Symbol to a Library (a copy; an identical one is reused). Returns its id. */
export const addLibrarySymbol = (library, sym) => putItem((library.symbols ||= {}), sym);

/** The Parts of a Library that use Symbol `id`. */
export const symbolUsers = (library, id) => Object.values(library.parts || {}).filter((p) => !isInline(p) && p.units.some((u) => u.symbol === id));
/** The Parts of a Library that use Footprint `id` in a variant. */
export const footprintUsers = (library, id) => Object.values(library.parts || {}).filter((p) => !isInline(p) && (p.footprints || []).some((v) => v.footprint === id));

/**
 * Copy a Part from one Library (or anything with symbols and footprints tables: a Project's items
 * are { library, symbol }) into another, with the Symbols and Footprints it uses. A new id if its
 * own is taken. Returns the stored copy.
 */
export function copyPartToLibrary(dst, src, part, { name = part.name } = {}) {
  const read = (table, k, key) => { const x = table?.[k]; return x && x[key] && x.library !== undefined ? x[key] : x; };
  const { category, manufacturer, origin, ...rest } = structuredClone(part);
  const id = slugId(part.id.replace(/^.*\//, '').replace(/@\d+$/, '') || name, Object.keys(dst.parts));
  const copy = {
    ...rest, id, name, category: category || 'Other', ...(manufacturer ? { manufacturer } : {}),
    origin: { library: dst.id, partId: id, version: 1 },
    units: part.units.map((u) => ({ ...u, symbol: addLibrarySymbol(dst, read(src.symbols, u.symbol, 'symbol')) })),
    footprints: (part.footprints || []).filter((v) => read(src.footprints, v.footprint, 'footprint')).map((v) => ({ ...structuredClone(v), footprint: addLibraryFootprint(dst, read(src.footprints, v.footprint, 'footprint')) })),
  };
  dst.parts[id] = copy;
  bindLibrary(dst);
  return copy;
}

/** A new Library made of the Parts a Project has (with their Symbols and Footprints). */
export function libraryFromProject(project, name, takenIds = []) {
  const lib = newLibrary(name, takenIds);
  for (const part of Object.values(project.parts)) copyPartToLibrary(lib, project, part);
  return lib;
}

/** Raise a Part's version (its content changed since a Project last took it). */
export function bumpPart(part) {
  part.origin = { ...(part.origin || {}), version: (part.origin?.version || 0) + 1 };
}

// JSON with keys in order, so two copies of a Part compare equal however they were built
const canon = (v) => (Array.isArray(v) ? `[${v.map(canon).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}` : JSON.stringify(v));
const sameContent = (a, b) => { const k = ({ id, origin, ...rest }) => { void id; void origin; return canon(rest); }; return k(a) === k(b); };

/**
 * Put a Project's Parts (with their Symbols and Footprints) and its board-only Footprints into a
 * Library, merging: an identical Part already there is reused, a different one gets an id of its
 * own. `skip(key, part)`: Parts left out (their Footprints still go in). Returns
 * { map: Map(project part key -> Library part id), added: [part names], reused: n }.
 */
export function addProjectToLibrary(lib, project, { skip = () => false } = {}) {
  const map = new Map(), added = [];
  let reused = 0;
  const before = new Set(Object.keys(lib.parts));
  const skipped = Object.entries(project.parts).filter(([key, part]) => skip(key, part));
  for (const [, part] of skipped) for (const v of part.footprints || []) { const f = project.footprints?.[v.footprint]; if (f) addLibraryFootprint(lib, f.footprint); }
  for (const [key, part] of Object.entries(project.parts)) {
    if (skipped.some(([k]) => k === key)) continue;
    const copy = copyPartToLibrary(lib, project, part);
    const same = [...before].map((id) => lib.parts[id]).find((p) => p && p.name === copy.name && sameContent({ ...p, category: copy.category }, copy));
    if (same) { delete lib.parts[copy.id]; map.set(key, same.id); reused++; } else { map.set(key, copy.id); added.push(copy.name); }
  }
  const used = new Set(Object.values(project.parts).flatMap((p) => (p.footprints || []).map((v) => v.footprint)));
  for (const [k, f] of Object.entries(project.footprints || {})) if (!used.has(k)) addLibraryFootprint(lib, f.footprint); // board-only (#74)
  bindLibrary(lib);
  return { map, added, reused };
}

/**
 * Link a Project's Parts to their copies in a Library (from addProjectToLibrary): each takes the
 * Library origin, under its new key, and the Project uses the Library.
 */
export function linkProjectToLibrary(project, lib, map) {
  const rekey = new Map();
  for (const [key, id] of map) {
    const part = project.parts[key], lp = lib.parts[id];
    if (!part || !lp) continue;
    const origin = { library: lib.id, partId: id, version: lp.origin?.version || 1 };
    const nk = `${origin.library}/${origin.partId}@${origin.version}`;
    if (nk === key) continue;
    delete project.parts[key];
    project.parts[nk] = { ...part, id: nk, origin };
    rekey.set(key, nk);
  }
  for (const c of Object.values(project.components)) if (rekey.has(c.partId)) c.partId = rekey.get(c.partId);
  project.libraries = [...new Set([...(project.libraries || []), lib.id])];
}

/**
 * Merge Library `src` into `dst`: its Parts (with their Symbols and Footprints) and its other
 * Symbols and Footprints. An identical Part already there is reused; a different one with the
 * same name gets an id of its own. Returns { added: [part names], reused: n }.
 */
export function mergeLibrary(dst, src) {
  const added = [];
  let reused = 0;
  const before = new Set(Object.keys(dst.parts));
  for (const part of Object.values(src.parts || {})) {
    if (isInline(part)) continue;
    const copy = copyPartToLibrary(dst, src, part);
    const same = [...before].map((id) => dst.parts[id]).find((p) => p && p.name === copy.name && sameContent({ ...p, category: copy.category }, copy));
    if (same) { delete dst.parts[copy.id]; reused++; } else added.push(copy.name);
  }
  for (const s of Object.values(src.symbols || {})) addLibrarySymbol(dst, s);
  for (const f of Object.values(src.footprints || {})) addLibraryFootprint(dst, f);
  bindLibrary(dst);
  return { added, reused };
}
