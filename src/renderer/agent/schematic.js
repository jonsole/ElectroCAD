// The Agent's schematic tools (#129 M4, ADR-0009): place Components, set their values, footprints
// and fields, move and delete them, and connect pins by Net name with wire stubs and labels (no
// wire geometry for the model to get wrong). Each edit is one "AI: …" undo step. DOM-free.

import { ToolError, aiEdit, toMm, toNm, ptMm } from './core.js';
import { compByRef } from './read.js';
import { partOf, compUnit, pinPositions, pinPads, footprintChoice, pruneOrphans } from '../core/project.js';
import { librarySource, isInline, partPins } from '../core/parts.js';
import { addComponent } from '../core/project.js';
import { addWire, addLabel, symbolBounds, deleteItems, toggleNoConnect, moveSelection } from '../core/schematic.js';
import { usableArea } from './sheet.js';
import { buildNetlist, compareRefs } from '../core/netlist.js';
import { unitLetter } from '../core/library.js';
import { rot90, key as ptKey, onSegment } from '../core/geom.js';
import { snapPt, SCH_GRID as G } from '../core/units.js';
import { searchMatcher } from '../core/search.js';
import { libraryParts } from '../library/starter.js';

const project = (ctx) => ctx.project();
const str = (description) => ({ type: 'string', description });
const point = { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: '[x, y] in mm (+Y down), snapped to the 1.27 mm grid' };
const ROTS = [0, 90, 180, 270];

/** The Sheet called `name` (case ignored), or the first. */
function sheetOf(p, name) {
  if (!name) return p.schematic.sheets[0];
  const s = p.schematic.sheets.find((x) => x.name.toLowerCase() === String(name).trim().toLowerCase());
  if (!s) throw new ToolError(`There's no sheet ${name}. Sheets: ${p.schematic.sheets.map((x) => x.name).join(', ')}.`);
  return s;
}

/**
 * A Library Part by name (or "library/id"): the libraries the Project uses first, then every other.
 * Returns { lib, part }, or a ToolError listing near matches.
 */
export function findPart(ctx, name, library = null) {
  const used = new Set(project(ctx).libraries || []);
  const libs = ctx.libraries().filter((l) => !library || l.id === library || l.name.toLowerCase() === String(library).toLowerCase());
  if (!libs.length) throw new ToolError(`There's no library ${library}. Libraries: ${ctx.libraries().map((l) => l.id).join(', ')}.`);
  libs.sort((a, b) => (used.has(b.id) ? 1 : 0) - (used.has(a.id) ? 1 : 0));
  const want = String(name).trim(), low = want.toLowerCase();
  const all = libs.flatMap((lib) => libraryParts(lib).filter((p) => !isInline(p)).map((part) => ({ lib, part })));
  const hit = all.find((x) => `${x.lib.id}/${x.part.id}`.toLowerCase() === low) || all.find((x) => x.part.id.toLowerCase() === low) || all.find((x) => x.part.name.toLowerCase() === low);
  if (hit) return hit;
  const match = searchMatcher(want);
  // close: the query's words in it, or a name a couple of letters off (a typo), or starting the same
  const near = all.filter((x) => match(`${x.part.name} ${x.part.keywords || ''} ${x.part.defaultValue || ''}`)
    || editDistance(x.part.name.toLowerCase(), low) <= 2 || (low.length >= 4 && x.part.name.toLowerCase().startsWith(low.slice(0, 4)))).slice(0, 12);
  throw new ToolError(`There's no part called ${want}.${near.length ? ` Close: ${near.map((x) => `${x.part.name} (${x.lib.id}/${x.part.id})`).join(', ')}.` : ' Use list_parts to search, or create_part to make one.'}`);
}

/** Levenshtein distance (small strings: part names). */
function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/** Everything on a Sheet that a new Symbol should keep clear of, as boxes (nm). */
function occupied(p, sheet, skip = new Set()) {
  const out = [];
  for (const y of sheet.symbols) { if (skip.has(y.id)) continue; const b = symbolBounds(p, y); if (b) out.push(b); }
  for (const w of sheet.wires) out.push({ x0: Math.min(w.a[0], w.b[0]), y0: Math.min(w.a[1], w.b[1]), x1: Math.max(w.a[0], w.b[0]), y1: Math.max(w.a[1], w.b[1]) });
  for (const l of sheet.labels || []) out.push({ x0: l.at[0] - 2 * G, y0: l.at[1] - 2 * G, x1: l.at[0] + 6 * G, y1: l.at[1] + 2 * G });
  return out;
}
const overlaps = (a, b, m) => a.x0 - m < b.x1 && b.x0 - m < a.x1 && a.y0 - m < b.y1 && b.y0 - m < a.y1;

/**
 * Move Symbol `sym` to the first free grid spot on the page (inside the border, clear of the title
 * block), scanning rows from the top left (to the right of `after`'s box, when given), clear of
 * everything else by 4 grid steps. Returns false when the page is full (it goes to the right of
 * everything, off the page).
 */
function placeFree(p, sheet, sym, after = null) {
  const b0 = symbolBounds(p, sym);
  if (!b0) return true;
  const off = [b0.x0 - sym.at[0], b0.y0 - sym.at[1]], w = b0.x1 - b0.x0, h = b0.y1 - b0.y0;
  const area = usableArea(sheet);
  const busy = [...occupied(p, sheet, new Set([sym.id])), area.titleBlock], m = 4 * G, step = 4 * G;
  const onPage = (x, y) => x >= area.x0 && y >= area.y0 && x + w <= area.x1 && y + h <= area.y1;
  const fits = (x, y) => onPage(x, y) && !busy.some((b) => overlaps({ x0: x, y0: y, x1: x + w, y1: y + h }, b, m));
  const tryAt = (x, y) => { if (!fits(x, y)) return false; sym.at = snapPt([x - off[0], y - off[1]], G); return true; };
  if (after) { for (let dx = 0; dx < 60 * G; dx += step) if (tryAt(after.x1 + m + dx, after.y0)) return true; }
  for (let y = area.y0; y + h <= area.y1; y += step) for (let x = area.x0; x + w <= area.x1; x += step) if (tryAt(x, y)) return true;
  // a full page: to the right of everything
  const right = Math.max(area.x1, ...busy.map((b) => b.x1));
  sym.at = snapPt([right + m - off[0], area.y0 - off[1]], G);
  return false;
}

/**
 * The stubs on a Symbol's pins that end in labels and nothing else (what connect_pins draws), with
 * those labels: ids that move with the Symbol as they are, so each label stays by its pin instead of
 * a long stretched stub (moveSelection keeps stretched runs off other labels either way).
 */
function stubsOf(p, sheet, sym) {
  const tips = new Set(pinPositions(p, sym).map((x) => ptKey(x.at))), ids = [];
  const ends = new Map();
  for (const w of sheet.wires) for (const e of [w.a, w.b]) ends.set(ptKey(e), (ends.get(ptKey(e)) || 0) + 1);
  const pinsElsewhere = new Set(sheet.symbols.filter((y) => y !== sym).flatMap((y) => pinPositions(p, y).map((x) => ptKey(x.at))));
  for (const w of sheet.wires) {
    const [near, far] = tips.has(ptKey(w.a)) ? [w.a, w.b] : tips.has(ptKey(w.b)) ? [w.b, w.a] : [];
    if (!near) continue;
    const k = ptKey(far), labels = (sheet.labels || []).filter((l) => ptKey(l.at) === k);
    if (!labels.length || ends.get(k) > 1 || pinsElsewhere.has(k) || sheet.wires.some((x) => x !== w && onSegment(far, x.a, x.b))) continue;
    ids.push(w.id, ...labels.map((l) => l.id));
  }
  return ids;
}

/** A placed Unit's Symbols: [{ sheet, sym }] for Component `comp`. */
const placedSyms = (p, comp) => p.schematic.sheets.flatMap((sheet) => sheet.symbols.filter((y) => y.componentId === comp.id).map((sym) => ({ sheet, sym })));

/**
 * A pin, from "REF.PIN" (PIN a pin name or pad number; for a multi-Unit Part the Unit as "U1A.OUT"
 * or "U1.A.OUT"): { comp, part, unitIndex, pinKey, pinName, sheet, sym, at (nm), out (unit vector
 * away from the body) }.
 */
export function resolvePin(p, spec) {
  const s = String(spec).trim();
  const parts = s.split('.');
  if (parts.length < 2) throw new ToolError(`"${spec}" should be REF.PIN, e.g. R1.1, U1.VCC or U1A.OUT.`);
  const pinPart = parts.pop(), head = parts.join('.');
  let comp = null, unitName = null;
  const comps = Object.values(p.components);
  const byRef = (r) => comps.find((c) => c.ref.toLowerCase() === r.toLowerCase());
  if (parts.length === 2 && byRef(parts[0])) { comp = byRef(parts[0]); unitName = parts[1]; }
  else if (byRef(head)) comp = byRef(head);
  else {
    // "U1A": a reference followed by a Unit letter
    const m = /^(.*?)([A-Za-z])$/.exec(head);
    if (m && byRef(m[1])) { comp = byRef(m[1]); unitName = m[2]; }
  }
  if (!comp) compByRef(p, head); // the "no such component" message
  const part = partOf(p, comp), src = { symbol: (id) => p.symbols?.[id]?.symbol, footprint: (id) => p.footprints?.[id]?.footprint };
  const pins = partPins(src, part);
  const want = pinPart.toLowerCase();
  let cands = pins.filter((x) => String(x.pin).toLowerCase() === want);
  if (!cands.length) cands = pins.filter((x) => pinPads(p, comp, `${x.unit}.${x.pin}`).map(String).includes(pinPart));
  if (unitName != null) cands = cands.filter((x) => x.unit.toLowerCase() === unitName.toLowerCase() || unitLetter(part, x.unitIndex, src).toLowerCase() === unitName.toLowerCase());
  if (!cands.length) throw new ToolError(`${comp.ref} has no pin ${pinPart}${unitName ? ` in unit ${unitName}` : ''}. Its pins: ${pins.slice(0, 40).map((x) => (part.units.length > 1 ? `${x.unit}.${x.pin}` : x.pin)).join(', ')}.`);
  if (cands.length > 1) throw new ToolError(`${comp.ref}.${pinPart} is on more than one unit: say which, e.g. ${cands.map((x) => `${comp.ref}.${x.unit}.${x.pin}`).join(' or ')}.`);
  const c = cands[0], pinKey = `${c.unit}.${c.pin}`;
  const placed = placedSyms(p, comp).find((x) => (x.sym.unit || 0) === c.unitIndex);
  if (!placed) throw new ToolError(`${comp.ref} unit ${c.unit} isn't on the schematic: place it first (place_component with units: "all").`);
  const pp = pinPositions(p, placed.sym).find((x) => x.pin.key === pinKey);
  const DIRS = { L: [-1, 0], R: [1, 0], U: [0, -1], D: [0, 1] };
  const d = DIRS[pp.pin.dir] || [1, 0];
  const out = rot90([-d[0], -d[1]], placed.sym.rot || 0, !!placed.sym.mirror);
  return { comp, part, unitIndex: c.unitIndex, pinKey, pinName: c.pin, sheet: placed.sheet, sym: placed.sym, at: pp.at, out };
}

/** The kind of label a Net name suggests: ground, a power rail, or a plain Net label. */
export function labelKindFor(net) {
  const n = String(net).trim().toUpperCase();
  if (/^(GND|AGND|DGND|PGND|GNDA|GNDD|VSS|0V|EARTH|CHASSIS)$/.test(n)) return 'gnd';
  if (/^(VCC|VDD|VBAT|VIN|VBUS|AVCC|DVCC|AVDD|DVDD|VPP|VEE|V\+|V-|[+-]\d+V\d*|[+-]?\d+V\d+|\+?\d+V)$/.test(n)) return 'power';
  return 'label';
}

/** Label rotation facing direction `v` (a unit grid vector) for a label style. */
function rotFor(style, v) {
  const dir = v[0] > 0 ? 'R' : v[0] < 0 ? 'L' : v[1] < 0 ? 'U' : 'D';
  if (style === 'power') return { U: 0, L: 90, D: 180, R: 270 }[dir];
  if (style === 'gnd') return { D: 0, R: 90, U: 180, L: 270 }[dir];
  return { R: 0, U: 90, L: 180, D: 270 }[dir];
}

/** Which Net each pin is on now: "componentId:pinKey" -> name. */
function netsNow(p) {
  const m = new Map();
  for (const n of buildNetlist(p).nets) for (const x of n.pins) m.set(`${x.componentId}:${x.pin}`, n.name);
  return m;
}

export const SCHEMATIC_TOOLS = [
  {
    name: 'place_component', kind: 'edit',
    summary: (i) => `Place ${i.part}${i.value ? ` (${i.value})` : ''}`,
    description: 'Place a part from a library on the schematic as a new component (its reference is given automatically). Without a position it goes in free space. A part with several units (an op-amp, a gate package) has them all placed unless units is "first".',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['part'],
      properties: {
        part: str('The part\'s name or id, e.g. Resistor, LM358 or builtin/ne555 (from list_parts)'),
        library: str('Library id, when the name is in more than one'),
        value: str('Its value, e.g. 10k or 100n (default: the part\'s)'),
        footprint: str('Footprint variant name, e.g. 0805 or SOIC-8 (default: the part\'s first)'),
        at: point,
        rot: { type: 'integer', enum: ROTS },
        sheet: str('Sheet name (default: the first)'),
        units: { type: 'string', enum: ['all', 'first'], description: 'Place every unit (default) or just the first' },
      },
    },
    run(ctx, i) {
      const { lib, part } = findPart(ctx, i.part, i.library);
      const variant = i.footprint ? (part.footprints || []).find((v) => v.name.toLowerCase() === i.footprint.toLowerCase() || v.id.toLowerCase() === i.footprint.toLowerCase()) : null;
      if (i.footprint && !variant) throw new ToolError(`${part.name} has no footprint ${i.footprint}. It has: ${(part.footprints || []).map((v) => v.name).join(', ') || 'none'}. Use set_footprint to give it another.`);
      return aiEdit(ctx, `place ${part.name}`, (p) => {
        const sheet = sheetOf(p, i.sheet);
        if (!(p.libraries || []).includes(lib.id)) (p.libraries ||= []).push(lib.id);
        const opts = { library: lib, rot: i.rot || 0, ...(i.value ? { value: i.value } : {}), ...(variant ? { footprint: { variant: variant.id } } : {}) };
        const first = addComponent(p, sheet, part, i.at ? snapPt(i.at.map(toNm), G) : [0, 0], opts);
        let full = !i.at && !placeFree(p, sheet, first.sym);
        const syms = [first.sym];
        const stored = p.parts[first.comp.partId];
        if (i.units !== 'first') {
          for (let u = 1; u < stored.units.length; u++) {
            const r = addComponent(p, sheet, first.comp.partId, [0, 0], { unit: u, component: first.comp, rot: i.rot || 0 });
            if (!placeFree(p, sheet, r.sym, symbolBounds(p, syms.at(-1)))) full = true;
            syms.push(r.sym);
          }
        }
        const src = { symbol: (id) => p.symbols?.[id]?.symbol };
        return {
          ref: first.comp.ref, value: first.comp.value, part: stored.name,
          footprint: stored.footprints?.find((v) => v.id === first.comp.footprint?.variant)?.name || null,
          units: syms.map((y) => ({ unit: stored.units[y.unit || 0].name, letter: unitLetter(stored, y.unit || 0, src), at: ptMm(y.at), sheet: sheet.name })),
          ...(full ? { warning: `The sheet is full: it went off the page. Make room (move_component), or use a bigger paper size (set_paper).` } : {}),
        };
      });
    },
  },
  {
    name: 'set_value', kind: 'edit', summary: (i) => `${i.ref} value ${i.value}`,
    description: 'Set a component\'s value (10k, 100n, 3V3 regulator…).',
    inputSchema: { type: 'object', additionalProperties: false, required: ['ref', 'value'], properties: { ref: str('Reference, e.g. R1'), value: str('The value') } },
    run(ctx, { ref, value }) {
      compByRef(project(ctx), ref);
      return aiEdit(ctx, `${ref} = ${value}`, (p) => { const c = compByRef(p, ref); c.value = value; return `${c.ref} is ${value}.`; });
    },
  },
  {
    name: 'set_footprint', kind: 'edit', summary: (i) => `${i.ref} footprint ${i.footprint}`,
    description: 'Give a component another footprint: one of its part\'s variants by name (0805, SOIC-8), or any footprint from a library by its name (from list_footprints); a library footprint is added to the part as a new variant, pins connected to pads by name.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['ref', 'footprint'], properties: { ref: str('Reference, e.g. U1'), footprint: str('Variant name or library footprint name'), library: str('Library id of the footprint, when it\'s a library footprint in more than one') } },
    run(ctx, { ref, footprint, library }) {
      const p0 = project(ctx), c0 = compByRef(p0, ref), part0 = partOf(p0, c0), want = footprint.toLowerCase();
      const variant = (part0.footprints || []).find((v) => v.name.toLowerCase() === want || v.id.toLowerCase() === want);
      let found = null;
      if (!variant) {
        for (const lib of ctx.libraries()) {
          if (library && lib.id !== library) continue;
          const f = Object.values(lib.footprints || {}).find((x) => x.name.toLowerCase() === want);
          if (f) { found = { lib, f }; break; }
        }
        if (!found) throw new ToolError(`There's no footprint ${footprint}: ${part0.name}'s variants are ${(part0.footprints || []).map((v) => v.name).join(', ') || 'none'}, and no library has one by that name. Use list_footprints.`);
      }
      return aiEdit(ctx, `${ref} footprint ${footprint}`, (p) => {
        const c = compByRef(p, ref);
        c.footprint = variant ? { variant: variant.id } : footprintChoice(p, c.partId, { library: found.lib.id, footprint: found.f });
        const v = partOf(p, c).footprints.find((x) => x.id === c.footprint.variant);
        const pins = partPins({ symbol: (id) => p.symbols?.[id]?.symbol }, partOf(p, c));
        const unpadded = pins.filter((x) => !pinPads(p, c, `${x.unit}.${x.pin}`).length).map((x) => x.pin);
        return { ref: c.ref, footprint: v?.name || footprint, ...(unpadded.length ? { warning: `These pins have no pad on it: ${unpadded.join(', ')}. Fix the part's Connect table in the Library, or choose another footprint.` } : {}) };
      });
    },
  },
  {
    name: 'set_field', kind: 'edit', summary: (i) => `${i.ref} ${i.name} = ${i.value}`,
    description: 'Set a component field: MPN (manufacturer part number), or any other named field (Tolerance, Voltage, Supplier…). An empty value removes it.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['ref', 'name', 'value'], properties: { ref: str('Reference'), name: str('Field name, e.g. MPN or Tolerance'), value: str('Its value') } },
    run(ctx, { ref, name, value }) {
      compByRef(project(ctx), ref);
      return aiEdit(ctx, `${ref} ${name}`, (p) => {
        const c = compByRef(p, ref);
        if (/^mpn$/i.test(name)) c.mpn = value || null;
        else if (value) (c.fields ||= {})[name] = value;
        else delete c.fields?.[name];
        return `${c.ref} ${name} is ${value || '(removed)'}.`;
      });
    },
  },
  {
    name: 'move_component', kind: 'edit', summary: (i) => `Move ${i.ref}`,
    description: 'Move and/or rotate a placed unit of a component on the schematic. A move takes its wires along (they stretch, with a corner where needed, and their labels stay connected) unless wires: "leave". Rotating or mirroring doesn\'t: the wires on its pins come off, so rotate before connecting (or delete and redo the connections).',
    inputSchema: { type: 'object', additionalProperties: false, required: ['ref'], properties: { ref: str('Reference, e.g. U1 (or U1B for unit B)'), at: point, by: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: 'Move by [dx, dy] in mm instead of to a point' }, rot: { type: 'integer', enum: ROTS }, mirror: { type: 'boolean' }, wires: { type: 'string', enum: ['follow', 'leave'], description: 'follow (default): wires stay attached; leave: they stay where they are' } } },
    run(ctx, i) {
      if (i.at && i.by) throw new ToolError('Give at or by, not both.');
      const p0 = project(ctx);
      const target = (p) => {
        const comps = Object.values(p.components);
        let c = comps.find((x) => x.ref.toLowerCase() === i.ref.toLowerCase()), unit = null;
        if (!c) { const m = /^(.*?)([A-Za-z])$/.exec(i.ref); c = m && comps.find((x) => x.ref.toLowerCase() === m[1].toLowerCase()); if (c) unit = m[2].toUpperCase(); }
        if (!c) compByRef(p, i.ref);
        const part = partOf(p, c), src = { symbol: (id) => p.symbols?.[id]?.symbol };
        const list = placedSyms(p, c).filter((x) => unit == null || unitLetter(part, x.sym.unit || 0, src).toUpperCase() === unit || part.units[x.sym.unit || 0]?.name.toUpperCase() === unit);
        if (!list.length) throw new ToolError(`${i.ref} isn't on the schematic.`);
        if (unit == null && list.length > 1 && (i.at || i.rot != null || i.mirror != null)) throw new ToolError(`${c.ref} has ${list.length} units placed: say which, e.g. ${list.slice(0, 2).map((x) => `${c.ref}${unitLetter(part, x.sym.unit || 0, src)}`).join(' or ')}.`);
        return list;
      };
      const t0 = target(p0);
      if (t0.some((x) => x.sym.locked) && (i.at || i.by)) throw new ToolError(`${i.ref} is locked on the schematic: the user locked it, so ask before moving it.`);
      return aiEdit(ctx, `move ${i.ref}`, (p) => {
        const list = target(p), out = [];
        for (const { sheet, sym } of list) {
          const to = i.at ? snapPt(i.at.map(toNm), G) : i.by ? snapPt([sym.at[0] + toNm(i.by[0]), sym.at[1] + toNm(i.by[1])], G) : null;
          if (to) {
            const delta = [to[0] - sym.at[0], to[1] - sym.at[1]];
            if (i.wires === 'leave') sym.at = to;
            else moveSelection(p, sheet, [sym.id, ...stubsOf(p, sheet, sym)], delta);
          }
          if (i.rot != null) sym.rot = i.rot;
          if (i.mirror != null) sym.mirror = i.mirror;
          out.push({ at: ptMm(sym.at), rot: sym.rot || 0, mirror: !!sym.mirror });
        }
        const turned = i.rot != null || i.mirror != null;
        return { ref: i.ref, ...(out.length === 1 ? out[0] : { units: out }), ...(turned ? { note: 'Wires don\'t follow a rotation or mirror: check get_sheet and run_erc, and reconnect pins that came off.' } : {}) };
      });
    },
  },
  {
    name: 'delete_component', kind: 'edit', summary: (i) => `Delete ${i.ref}`,
    description: 'Delete a component (every unit of it) from the schematic. Its wires stay; its footprint leaves the board when the board is updated.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['ref'], properties: { ref: str('Reference') } },
    run(ctx, { ref }) {
      compByRef(project(ctx), ref);
      return aiEdit(ctx, `delete ${ref}`, (p) => {
        const c = compByRef(p, ref);
        deleteItems(p, placedSyms(p, c).map((x) => x.sym.id));
        pruneOrphans(p);
        return `Deleted ${c.ref}.`;
      });
    },
  },
  {
    name: 'connect_pins', kind: 'edit', summary: (i) => `Connect ${i.pins.join(', ')} to ${i.net}`,
    description: 'Put pins on a net by name: each pin gets a short wire out from its tip and a label with the net name (a power symbol for rails like VCC or +3V3, a ground symbol for GND), so pins with the same net name are connected. Pins are "REF.PIN", PIN a pin name or pad number (R1.1, U1.VCC, U1A.OUT or U1.A.OUT for one unit of several).',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['net', 'pins'],
      properties: {
        net: str('Net name, e.g. VCC, GND, SDA, LED_K'),
        pins: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 64, description: 'Pins, e.g. ["U1.VCC", "C1.1"]' },
        kind: { type: 'string', enum: ['auto', 'label', 'global', 'power', 'gnd'], description: 'Label kind: auto (default) picks power/ground symbols for rail names, else a net label; global joins across sheets' },
      },
    },
    run(ctx, { net, pins, kind = 'auto' }) {
      const p0 = project(ctx), name = String(net).trim();
      if (!name) throw new ToolError('Give the net a name.');
      pins.forEach((s) => resolvePin(p0, s)); // check them all first
      const style = kind === 'auto' ? labelKindFor(name) : kind === 'global' ? 'label' : kind;
      return aiEdit(ctx, `connect ${pins.length} pin${pins.length === 1 ? '' : 's'} to ${name}`, (p) => {
        const before = netsNow(p), out = [], merged = new Set();
        for (const spec of pins) {
          const r = resolvePin(p, spec), was = before.get(`${r.comp.id}:${r.pinKey}`);
          if (was && was.toLowerCase().replace(/^.*\//, '') === name.toLowerCase()) { out.push(`${spec}: already on ${name}`); continue; }
          if (was && !/^Net-\(/.test(was)) merged.add(was);
          const end = [r.at[0] + r.out[0] * 2 * G, r.at[1] + r.out[1] * 2 * G];
          addWire(p, r.sheet, [r.at, end]);
          addLabel(p, r.sheet, { at: end, net: name, rot: rotFor(style, r.out), scope: kind === 'global' ? 'global' : 'local', style: style === 'label' ? 'label' : style });
          out.push(`${spec}: on ${name}`);
        }
        return { net: name, pins: out, ...(merged.size ? { note: `This joins ${[...merged].join(', ')} to ${name}: they are one net now.` } : {}) };
      });
    },
  },
  {
    name: 'add_no_connect', kind: 'edit', summary: (i) => `No-connect on ${i.pins.join(', ')}`,
    description: 'Mark pins as deliberately not connected (an X on the pin), so ERC doesn\'t report them.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['pins'], properties: { pins: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 64, description: 'Pins, e.g. ["U1.NC", "U2.7"]' } } },
    run(ctx, { pins }) {
      const p0 = project(ctx);
      pins.forEach((s) => resolvePin(p0, s));
      return aiEdit(ctx, `no-connect ${pins.join(', ')}`, (p) => {
        const out = [];
        for (const spec of pins) {
          const r = resolvePin(p, spec);
          const had = (r.sheet.noConnects || []).some((n) => ptKey(n.at) === ptKey(r.at));
          if (!had) toggleNoConnect(p, r.sheet, r.at);
          out.push(`${spec}: ${had ? 'already marked' : 'marked'}`);
        }
        return out;
      });
    },
  },
  {
    name: 'add_label', kind: 'edit', summary: (i) => `Label ${i.net}`,
    description: 'Put a net label (or a power or ground symbol) at a point on the schematic, e.g. on a wire end. To put pins on a net, use connect_pins instead.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['net', 'at'], properties: { net: str('Net name'), at: point, kind: { type: 'string', enum: ['auto', 'label', 'global', 'power', 'gnd'] }, rot: { type: 'integer', enum: ROTS }, sheet: str('Sheet name') } },
    run(ctx, { net, at, kind = 'auto', rot = 0, sheet }) {
      sheetOf(project(ctx), sheet);
      const style = kind === 'auto' ? labelKindFor(net) : kind === 'global' ? 'label' : kind;
      return aiEdit(ctx, `label ${net}`, (p) => {
        const l = addLabel(p, sheetOf(p, sheet), { at: at.map(toNm), net, rot, scope: kind === 'global' ? 'global' : 'local', style });
        return { net: l.net, at: ptMm(l.at), kind: style };
      });
    },
  },
];

export { toMm, compareRefs };
