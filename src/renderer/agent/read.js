// The Agent's read tools and the Project summary each chat message carries (#129). DOM-free.
// Tools return plain JSON in mm, using the glossary's words: Components by Reference designator,
// Nets by name, Parts by Library and id.

import { ToolError, toMm, ptMm, capped } from './core.js';
import { buildNetlist, compareRefs } from '../core/netlist.js';
import { runErc } from '../core/erc.js';
import { runDrc, drcCounts } from '../core/drc.js';
import { partOf, compVariant, footprintOf, compUnit, pinPads } from '../core/project.js';
import { librarySource, isInline, partPins, connectStatus } from '../core/parts.js';
import { outlineBounds } from '../core/board.js';
import { searchMatcher } from '../core/search.js';
import { libraryParts } from '../library/starter.js';
import { notesForSummary } from './notes.js';

const project = (ctx) => ctx.project();
const comps = (p) => Object.values(p.components).sort((a, b) => compareRefs(a.ref, b.ref));
const sheetOf = (p, compId) => p.schematic.sheets.filter((s) => s.symbols.some((y) => y.componentId === compId)).map((s) => s.name);

/** The Component with Reference designator `ref` (case ignored), or a ToolError naming some that exist. */
export function compByRef(p, ref) {
  const r = String(ref).trim().toLowerCase();
  const c = Object.values(p.components).find((x) => x.ref.toLowerCase() === r);
  if (!c) throw new ToolError(`There's no component ${ref}. ${Object.keys(p.components).length ? `There are: ${comps(p).slice(0, 30).map((x) => x.ref).join(', ')}.` : 'The schematic is empty.'}`);
  return c;
}

/** The pin → Net map of a netlist: "componentId:pinKey" -> net name. */
function netOfPins(nl) {
  const m = new Map();
  for (const n of nl.nets) for (const x of n.pins) m.set(`${x.componentId}:${x.pin}`, n.name);
  return m;
}

/** A Component in one line's worth of fields. */
function compBrief(p, c) {
  const part = partOf(p, c), v = compVariant(p, c);
  return { ref: c.ref, value: c.value, part: part?.name || null, footprint: v ? v.name : null };
}

/** The board in brief: its outline's size, footprints placed, tracks and vias. */
function boardBrief(p) {
  const b = p.board, ob = outlineBounds(b.outline || []);
  const placed = new Set((b.footprints || []).filter((f) => f.componentId).map((f) => f.componentId));
  const withFp = Object.values(p.components).filter((c) => footprintOf(p, c));
  return {
    outline: ob ? { width: toMm(ob.x1 - ob.x0), height: toMm(ob.y1 - ob.y0), at: ptMm([ob.x0, ob.y0]) } : null,
    copperLayers: b.stack?.copper ?? 2,
    footprints: (b.footprints || []).length,
    componentsNotOnBoard: withFp.filter((c) => !placed.has(c.id)).map((c) => c.ref).sort(compareRefs),
    tracks: (b.tracks || []).length, vias: (b.vias || []).length, zones: (b.zones || []).length,
  };
}

/** The Libraries a Project uses (its use-list), from those the user has. */
const librariesInUse = (ctx) => { const ids = new Set(project(ctx).libraries || []); return ctx.libraries().filter((l) => ids.has(l.id)); };

/**
 * The Project in brief, sent with every chat message: its sheets, components, nets, Libraries in
 * use, the board, and the ERC counts. The model reads more with the read tools.
 */
export function projectSummary(ctx) {
  const p = project(ctx), nl = buildNetlist(p), erc = runErc(p);
  const list = comps(p);
  return {
    project: p.name,
    ...(p.notes ? { notes: notesForSummary(p) } : {}),
    workspace: ctx.workspace?.() || null,
    units: 'mm, +Y down; schematic grid 1.27 mm',
    sheets: p.schematic.sheets.map((s) => ({ name: s.name, components: new Set(s.symbols.map((y) => y.componentId)).size })),
    components: list.length > 80 ? { count: list.length, first: list.slice(0, 80).map((c) => `${c.ref} ${c.value || ''}`.trim()) } : list.map((c) => { const b = compBrief(p, c); return `${b.ref} ${b.value || ''} (${b.part || '?'}${b.footprint ? `, ${b.footprint}` : ', no footprint'})`; }),
    nets: nl.nets.length > 60 ? { count: nl.nets.length } : nl.nets.map((n) => `${n.name} (${n.pins.length})`),
    unconnectedPins: nl.unconnected.length,
    librariesInUse: librariesInUse(ctx).map((l) => l.name),
    board: boardBrief(p),
    erc: { errors: erc.filter((v) => v.severity === 'error').length, warnings: erc.filter((v) => v.severity === 'warning').length },
  };
}

const str = (description) => ({ type: 'string', description });
const query = str('Words that must all match, case ignored; * and ? are wildcards (74HC* , R?).');

export const READ_TOOLS = [
  {
    name: 'get_summary', kind: 'read',
    description: 'The Project in brief: sheets, components (ref, value, part, footprint), nets with their pin counts, libraries in use, the board, and ERC counts.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run: (ctx) => projectSummary(ctx),
  },
  {
    name: 'list_components', kind: 'read',
    description: 'Components on the schematic, by reference: value, part, footprint variant, sheet, and whether each is on the board.',
    inputSchema: { type: 'object', properties: { query }, additionalProperties: false },
    run(ctx, { query: q }) {
      const p = project(ctx), match = searchMatcher(q);
      const onBoard = new Set((p.board.footprints || []).map((f) => f.componentId));
      const out = comps(p).map((c) => ({ ...compBrief(p, c), sheets: sheetOf(p, c.id), onBoard: onBoard.has(c.id) }))
        .filter((c) => match(`${c.ref} ${c.value || ''} ${c.part || ''} ${c.footprint || ''}`));
      return capped(out, 100, 'components');
    },
  },
  {
    name: 'get_component', kind: 'read',
    description: 'One component in full: its part, value and fields, footprint, each placed unit (sheet, position, rotation), every pin with its pads and net, and where it is on the board.',
    inputSchema: { type: 'object', properties: { ref: str('Reference designator, e.g. U1') }, required: ['ref'], additionalProperties: false },
    run(ctx, { ref }) {
      const p = project(ctx), c = compByRef(p, ref), part = partOf(p, c), v = compVariant(p, c), fp = footprintOf(p, c);
      const nets = netOfPins(buildNetlist(p));
      const units = [];
      for (const s of p.schematic.sheets) for (const y of s.symbols) if (y.componentId === c.id) units.push({ unit: part?.units?.[y.unit || 0]?.name ?? String(y.unit || 0), sheet: s.name, at: ptMm(y.at), rot: y.rot || 0, mirror: !!y.mirror });
      const pins = [];
      (part?.units || []).forEach((u, i) => {
        const view = compUnit(p, c, i);
        for (const pin of view?.pins || []) pins.push({ unit: u.name, pin: pin.name ?? pin.key, type: pin.type, pads: pinPads(p, c, pin.key), net: nets.get(`${c.id}:${pin.key}`) || null });
      });
      const bf = (p.board.footprints || []).find((f) => f.componentId === c.id);
      return {
        ref: c.ref, value: c.value, mpn: c.mpn || null, fields: c.fields || {},
        part: part ? { name: part.name, library: part.origin?.library || null, description: part.description || null } : null,
        footprint: v ? { variant: v.name, name: fp?.name || null, pads: fp ? new Set(fp.pads.map((q) => q.number).filter(Boolean)).size : 0, choices: (part?.footprints || []).map((x) => x.name) } : null,
        units, pins,
        board: bf ? { at: ptMm(bf.at), rot: bf.rot || 0, side: bf.side || 'F', locked: !!bf.locked } : null,
      };
    },
  },
  {
    name: 'list_nets', kind: 'read',
    description: 'Nets: name and the pins on each ("R1.2" is R1 pad 2). Also how many pins are unconnected.',
    inputSchema: { type: 'object', properties: { query }, additionalProperties: false },
    run(ctx, { query: q }) {
      const nl = buildNetlist(project(ctx)), match = searchMatcher(q);
      const out = nl.nets.filter((n) => match(n.name)).map((n) => ({ name: n.name, pins: n.pins.slice(0, 30).map((x) => `${x.ref}.${x.pads?.length ? x.pads.join(',') : x.pinName}`), ...(n.pins.length > 30 ? { morePins: n.pins.length - 30 } : {}) }));
      return { ...capped(out, 150, 'nets'), unconnectedPins: nl.unconnected.length };
    },
  },
  {
    name: 'get_net', kind: 'read',
    description: 'One net in full: every pin on it (component, pin name, pads).',
    inputSchema: { type: 'object', properties: { name: str('Net name, case ignored') }, required: ['name'], additionalProperties: false },
    run(ctx, { name }) {
      const nl = buildNetlist(project(ctx)), want = String(name).trim().toLowerCase();
      const n = nl.nets.find((x) => x.name.toLowerCase() === want || x.name.toLowerCase().replace(/^.*\//, '') === want);
      if (!n) throw new ToolError(`There's no net ${name}. Use list_nets to see them.`);
      return { name: n.name, pins: n.pins.map((x) => ({ ref: x.ref, pin: x.pinName, pads: x.pads || [] })) };
    },
  },
  {
    name: 'list_parts', kind: 'read',
    description: 'Parts that can be placed, from the libraries the project uses (or every library with all: true): library, id, name, prefix, default value, units, footprint variants.',
    inputSchema: { type: 'object', properties: { query, all: { type: 'boolean', description: 'Search every library, not just those the project uses' } }, additionalProperties: false },
    run(ctx, { query: q, all = false }) {
      const match = searchMatcher(q), out = [];
      for (const lib of all ? ctx.libraries() : librariesInUse(ctx)) {
        for (const part of libraryParts(lib)) {
          if (isInline(part)) continue;
          if (!match(`${part.name} ${part.keywords || ''} ${part.prefix || ''} ${part.defaultValue || ''} ${part.description || ''}`)) continue;
          out.push({ library: lib.id, id: part.id, name: part.name, prefix: part.prefix, value: part.defaultValue || null, units: part.units.length, footprints: (part.footprints || []).map((v) => v.name) });
        }
      }
      return capped(out, 60, 'parts');
    },
  },
  {
    name: 'get_part', kind: 'read',
    description: 'A library part in full: its units with each symbol\'s pins (name, type), and each footprint variant with its footprint and how many pins connect to pads.',
    inputSchema: { type: 'object', properties: { library: str('Library id (from list_parts)'), id: str('Part id (from list_parts)') }, required: ['library', 'id'], additionalProperties: false },
    run(ctx, { library, id }) {
      const lib = ctx.libraries().find((l) => l.id === library);
      if (!lib) throw new ToolError(`There's no library ${library}. Libraries: ${ctx.libraries().map((l) => l.id).join(', ')}.`);
      const part = lib.parts?.[id];
      if (!part || isInline(part)) throw new ToolError(`${lib.name} has no part ${id}. Use list_parts.`);
      const src = librarySource(lib);
      return {
        library: lib.id, id: part.id, name: part.name, prefix: part.prefix, value: part.defaultValue || null, description: part.description || null, keywords: part.keywords || null,
        units: part.units.map((u) => { const s = src.symbol(u.symbol); return { name: u.name, symbol: s?.name || null, pins: (s?.pins || []).map((x) => ({ name: x.name, type: x.type })) }; }),
        pins: partPins(src, part).length,
        footprints: (part.footprints || []).map((v) => { const st = connectStatus(src, part, v), f = src.footprint(v.footprint); return { variant: v.name, footprint: f?.name || null, connected: `${st.connected} / ${st.total}` }; }),
      };
    },
  },
  {
    name: 'list_footprints', kind: 'read',
    description: 'Footprints in every library (the built-in ones have most common packages), with their pad count. Filter by pads to find ones that fit a part.',
    inputSchema: { type: 'object', properties: { query, pads: { type: 'integer', minimum: 1, description: 'Only footprints with this many numbered pads' } }, additionalProperties: false },
    run(ctx, { query: q, pads }) {
      const match = searchMatcher(q), seen = new Set(), out = [];
      for (const lib of ctx.libraries()) {
        for (const [id, f] of Object.entries(lib.footprints || {})) {
          if (seen.has(f.name) || !match(f.name)) continue;
          const n = new Set(f.pads.map((x) => x.number).filter((x) => x !== '' && x != null)).size;
          if (pads != null && n !== pads) continue;
          seen.add(f.name);
          out.push({ library: lib.id, id, name: f.name, pads: n });
        }
      }
      return capped(out.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })), 80, 'footprints');
    },
  },
  {
    name: 'run_erc', kind: 'read',
    description: 'Check the schematic (electrical rules): unconnected pins, outputs shorted, nets with one pin, missing footprints and so on.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run(ctx) {
      const list = runErc(project(ctx));
      const out = list.map((v) => ({ severity: v.severity, rule: v.rule, message: v.message, refs: v.refs, nets: v.nets }));
      return { errors: list.filter((v) => v.severity === 'error').length, warnings: list.filter((v) => v.severity === 'warning').length, ...capped(out, 60, 'problems') };
    },
  },
  {
    name: 'run_drc', kind: 'read',
    description: 'Check the board (design rules): clearances, track widths, unrouted connections, parts off the board, courtyards overlapping and so on.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run(ctx) {
      const list = runDrc(project(ctx), ctx.fills?.() || new Map());
      const out = list.map((v) => ({ severity: v.severity, rule: v.rule, message: v.message, at: ptMm(v.at), layer: v.layer || null }));
      return { ...drcCounts(list), ...capped(out, 60, 'problems') };
    },
  },
  {
    name: 'get_board', kind: 'read',
    description: 'The board: its outline, copper layers, and each footprint placed (ref, position, rotation, side), plus the components not on it yet.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run(ctx) {
      const p = project(ctx);
      const byId = new Map(Object.values(p.components).map((c) => [c.id, c]));
      const fps = (p.board.footprints || []).map((f) => ({ ref: byId.get(f.componentId)?.ref || f.ref || null, at: ptMm(f.at), rot: f.rot || 0, side: f.side || 'F', locked: !!f.locked })).sort((a, b) => compareRefs(a.ref || '', b.ref || ''));
      return { ...boardBrief(p), placed: capped(fps, 150, 'footprints') };
    },
  },
];
