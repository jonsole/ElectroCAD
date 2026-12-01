// Update from Library (#39, #111 M5): a Project's Parts are frozen copies (ADR-0004), each knowing
// the Library and version it came from. This finds those whose Library has a newer version (or is
// missing), says what changed (fields, Units, their Symbols' pins and drawing, Footprint variants,
// their Footprints and Connect tables), and swaps in the new copy with its Symbols and Footprints,
// keeping each Component's footprint variant where it still exists. Wires left at a Pin that moved
// or went are counted, so the user can be warned. DOM-free.
import { importPart, pinPositions, pruneOrphans } from './project.js';
import { librarySource, projectSource, isInline } from './parts.js';
import { key as ptKey } from './geom.js';

const FIELDS = [['name', 'Name'], ['prefix', 'Prefix'], ['defaultValue', 'Value'], ['description', 'Description'], ['keywords', 'Keywords']];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The Project's Parts with a Library origin, against `libraries` ([Library]): [{ key, part, lib,
 * libPart, from, to, state: 'newer' | 'missing' | 'current', changes: [text] }], newer first.
 */
export function libraryUpdates(project, libraries) {
  const out = [];
  for (const [key, part] of Object.entries(project.parts)) {
    const o = part.origin;
    if (!o) continue;
    const lib = libraries.find((l) => l.id === o.library) || null;
    const libPart = lib?.parts?.[o.partId] || null;
    if (!lib || !libPart || isInline(libPart)) { out.push({ key, part, lib, libPart: null, from: o.version, to: null, state: 'missing', changes: [lib ? `${o.partId} is no longer in ${lib.name}` : `The Library ${o.library} isn't here`] }); continue; }
    const to = libPart.origin?.version || 1;
    const changes = to > o.version ? partChanges(projectSource(project), part, librarySource(lib), libPart) : [];
    out.push({ key, part, lib, libPart, from: o.version, to, state: to > o.version && changes.length ? 'newer' : 'current', changes });
  }
  const rank = { newer: 0, missing: 1, current: 2 };
  return out.sort((a, b) => rank[a.state] - rank[b.state] || a.part.name.localeCompare(b.part.name));
}

/** What differs between Part `a` (read through `sa`) and Part `b` (through `sb`), in plain words. */
export function partChanges(sa, a, sb, b) {
  const out = [];
  for (const [k, label] of FIELDS) if ((a[k] ?? '') !== (b[k] ?? '')) out.push(`${label}: ${a[k] ?? '—'} → ${b[k] ?? '—'}`);
  const ua = new Map(a.units.map((u) => [u.name, u])), ub = new Map(b.units.map((u) => [u.name, u]));
  for (const n of ub.keys()) if (!ua.has(n)) out.push(`Unit ${n} added`);
  for (const n of ua.keys()) if (!ub.has(n)) out.push(`Unit ${n} removed`);
  for (const [n, u] of ua) {
    const v = ub.get(n);
    if (!v) continue;
    const x = sa.symbol(u.symbol), y = sb.symbol(v.symbol);
    if (!x || !y) continue;
    const px = new Map(x.pins.map((p) => [p.name, p])), py = new Map(y.pins.map((p) => [p.name, p]));
    const added = [...py.keys()].filter((k) => !px.has(k)), removed = [...px.keys()].filter((k) => !py.has(k));
    // a pin removed and one added at the same place: a rename
    const renamed = [];
    for (const r of [...removed]) {
      const at = px.get(r).at, to = added.find((k) => same(py.get(k).at, at));
      if (to) { renamed.push(`${r} → ${to}`); removed.splice(removed.indexOf(r), 1); added.splice(added.indexOf(to), 1); }
    }
    const tag = a.units.length > 1 ? `Unit ${n}: ` : '';
    if (renamed.length) out.push(`${tag}pin${renamed.length === 1 ? '' : 's'} renamed: ${renamed.join(', ')}`);
    if (added.length) out.push(`${tag}pin${added.length === 1 ? '' : 's'} added: ${added.join(', ')}`);
    if (removed.length) out.push(`${tag}pin${removed.length === 1 ? '' : 's'} removed: ${removed.join(', ')}`);
    const moved = [...px.keys()].filter((k) => py.has(k) && !same(px.get(k).at, py.get(k).at));
    if (moved.length) out.push(`${tag}pin${moved.length === 1 ? '' : 's'} moved: ${moved.join(', ')}`);
    const typed = [...px.keys()].filter((k) => py.has(k) && px.get(k).type !== py.get(k).type);
    if (typed.length) out.push(`${tag}pin type changed: ${typed.join(', ')}`);
    if (!same(x.graphics, y.graphics)) out.push(`${tag}the symbol's drawing changed`);
  }
  const va = new Map((a.footprints || []).map((v) => [v.id, v])), vb = new Map((b.footprints || []).map((v) => [v.id, v]));
  for (const [id, v] of vb) if (!va.has(id)) out.push(`Footprint ${v.name} added`);
  for (const [id, v] of va) if (!vb.has(id)) out.push(`Footprint ${v.name} removed`);
  for (const [id, v] of va) {
    const w = vb.get(id);
    if (!w) continue;
    const fx = sa.footprint(v.footprint), fy = sb.footprint(w.footprint);
    if (fx && fy && !same({ ...fx, name: '' }, { ...fy, name: '' })) out.push(`Footprint ${w.name}: its pads or drawing changed`);
    const norm = (c) => JSON.stringify([...c].map((q) => `${q.unit}.${q.pin}=${[...q.pads].sort()}`).sort());
    if (norm(v.connect) !== norm(w.connect)) out.push(`Footprint ${w.name}: pins go to different pads`);
  }
  return out;
}

/**
 * Swap Project Part `key` for its Library's current copy (with its Symbols and Footprints). Each
 * Component keeps its footprint variant where the new Part has it (else the first); a placed Unit
 * the new Part hasn't got is removed. Returns { key: the new key, dangling: wire ends left where a
 * Pin was, unitsRemoved }.
 */
export function applyUpdate(project, key, lib) {
  const old = project.parts[key];
  if (!old?.origin) throw new Error('That part has no Library origin.');
  const libPart = lib.parts[old.origin.partId];
  if (!libPart) throw new Error(`${old.name} is no longer in ${lib.name}.`);
  const comps = Object.values(project.components).filter((c) => c.partId === key);
  const ids = new Set(comps.map((c) => c.id));
  // where the Pins were, sheet by sheet (to find wires left behind)
  const tips = (sheet) => new Set(sheet.symbols.filter((y) => ids.has(y.componentId)).flatMap((y) => pinPositions(project, y).map((x) => ptKey(x.at))));
  const before = project.schematic.sheets.map(tips);
  // the Library's copy, under its own key (its version is in the key, so it differs from the old one)
  const newKey = importPart(project, libPart, lib);
  if (newKey === key) return { key, dangling: 0, unitsRemoved: 0 }; // nothing newer to swap in
  const fresh = project.parts[newKey];
  let unitsRemoved = 0;
  for (const c of comps) {
    c.partId = newKey;
    if (c.footprint && !fresh.footprints.some((v) => v.id === c.footprint.variant)) c.footprint = fresh.footprints[0] ? { variant: fresh.footprints[0].id } : null;
    if (!c.footprint && fresh.footprints[0] && !old.footprints?.length) c.footprint = { variant: fresh.footprints[0].id };
  }
  for (const s of project.schematic.sheets) {
    const n = s.symbols.length;
    s.symbols = s.symbols.filter((y) => !ids.has(y.componentId) || fresh.units[y.unit || 0]);
    unitsRemoved += n - s.symbols.length;
  }
  delete project.parts[key];
  const after = project.schematic.sheets.map(tips);
  let dangling = 0;
  project.schematic.sheets.forEach((s, i) => {
    for (const w of s.wires) for (const p of [w.a, w.b]) { const k = ptKey(p); if (before[i].has(k) && !after[i].has(k)) dangling++; }
  });
  pruneOrphans(project);
  return { key: newKey, dangling, unitsRemoved };
}
