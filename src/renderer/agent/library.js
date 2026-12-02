// The Agent's library tools (#129 M5): make a Part in one of the user's Libraries from a description
// (Units with generated Symbols, a footprint from any Library, pins connected to pads), add a
// footprint variant to a Part, set which pads a pin goes to, and choose which Libraries the Project
// uses. Library changes are saved with the Library; they aren't part of the Project's undo, so
// these tools say where to take them back. DOM-free.

import { ToolError, aiEdit } from './core.js';
import { newLibrary, newLibraryPart, addLibrarySymbol, addLibraryFootprint, bumpPart, unitName, PIN_TYPES, PART_CATEGORIES } from '../core/library.js';
import { generateSymbol, SYMBOL_KINDS } from '../core/symgen.js';
import { librarySource, autoConnect, connectStatus, setPads, variantName, isInline } from '../core/parts.js';
import { isBuiltinLibrary } from '../library/starter.js';

const str = (description) => ({ type: 'string', description });
const NOT_UNDONE = 'Library changes are saved with the library and aren\'t undone by Undo this reply: change or delete the part in the Library tab.';

/** A Library the user can change, by id or name; with `make`, a new one (default "My parts") when none matches. */
async function writableLib(ctx, name, { make = true } = {}) {
  const mine = ctx.libraries().filter((l) => !isBuiltinLibrary(l));
  if (name) {
    const low = String(name).trim().toLowerCase();
    const hit = mine.find((l) => l.id.toLowerCase() === low || l.name.toLowerCase() === low);
    if (hit) return hit;
    if (ctx.libraries().some((l) => isBuiltinLibrary(l) && (l.id.toLowerCase() === low || l.name.toLowerCase() === low))) throw new ToolError(`${name} is built in and can't be changed: use one of your libraries${mine.length ? ` (${mine.map((l) => l.name).join(', ')})` : ''}, or a new name to make one.`);
    if (!make) throw new ToolError(`You have no library ${name}. Yours: ${mine.map((l) => l.name).join(', ') || 'none'}.`);
  } else if (mine.length) return mine[0];
  const lib = newLibrary(name || 'My parts', ctx.libraries().map((l) => l.id));
  await ctx.saveLibrary?.(lib);
  return lib;
}

/** A Part of `lib` by name or id. */
function partIn(lib, name) {
  const low = String(name).trim().toLowerCase();
  const p = Object.values(lib.parts || {}).find((x) => !isInline(x) && (x.id.toLowerCase() === low || x.name.toLowerCase() === low));
  if (!p) throw new ToolError(`${lib.name} has no part ${name}. Its parts: ${Object.values(lib.parts || {}).map((x) => x.name).slice(0, 30).join(', ') || 'none'}.`);
  return p;
}

/** A footprint by name from any Library: { lib, fp }. */
function footprintNamed(ctx, name) {
  const low = String(name).trim().toLowerCase();
  for (const lib of ctx.libraries()) {
    const fp = Object.values(lib.footprints || {}).find((f) => f.name.toLowerCase() === low);
    if (fp) return { lib, fp };
  }
  throw new ToolError(`There's no footprint ${name}. Use list_footprints to find one (filter by pads).`);
}

/** Apply { "PIN": pad | [pads] } (PIN a pin name, or "UNIT.PIN") to a variant; pins it can't find are reported. */
function applyPinPads(src, part, variant, pinPads) {
  const missing = [];
  for (const [k, v] of Object.entries(pinPads || {})) {
    const pads = (Array.isArray(v) ? v : String(v).split(/[,\s]+/)).map(String).filter(Boolean);
    const [u, n] = k.includes('.') ? k.split('.') : [null, k];
    const hits = part.units.filter((unit) => !u || unit.name.toLowerCase() === u.toLowerCase()).flatMap((unit) => (src.symbol(unit.symbol)?.pins || []).filter((p) => p.name.toLowerCase() === n.toLowerCase()).map((p) => [unit.name, p.name]));
    if (!hits.length) { missing.push(k); continue; }
    setPads(variant, hits[0][0], hits[0][1], pads);
  }
  return missing;
}

/** What a variant's Connect table says, for the model to check. */
function connectReport(src, part, variant) {
  const st = connectStatus(src, part, variant), fp = src.footprint(variant.footprint);
  return {
    footprint: fp?.name || null, connected: `${st.connected} / ${st.total} pins`,
    table: Object.fromEntries((variant.connect || []).map((c) => [part.units.length > 1 ? `${c.unit}.${c.pin}` : c.pin, c.pads.join(',')])),
    ...(st.pins.length ? { pinsWithoutPads: st.pins.map((p) => (part.units.length > 1 ? `${p.unit}.${p.pin}` : p.pin)) } : {}),
    ...(st.pads.length ? { unusedPads: st.pads } : {}),
  };
}

const PIN_PADS = { type: 'object', additionalProperties: { anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] }, description: 'Which pad(s) each pin goes to, from the datasheet: {"IN": "1", "GND": ["2", "4"], "OUT": "3"} (a pin of one unit of several as "B.OUT")' };
const UNIT = {
  type: 'object', additionalProperties: false, required: ['symbol'],
  properties: {
    symbol: { type: 'string', enum: SYMBOL_KINDS.map((k) => k[0]), description: 'box (an IC: pins on the left and right), resistor, capacitor, inductor, diode, led (pins A, K), opamp (pins -, +, OUT), power (pins V+, V-)' },
    left: { type: 'array', items: { type: 'string' }, description: 'box: pin names down the left side, top to bottom (inputs, usually)' },
    right: { type: 'array', items: { type: 'string' }, description: 'box: pin names down the right side, top to bottom (outputs, usually)' },
    types: { type: 'object', additionalProperties: { type: 'string', enum: PIN_TYPES }, description: `box: pin types where the name doesn't say (default: power_in for VCC/GND names, output for OUT…, else passive): ${PIN_TYPES.join(', ')}` },
    count: { type: 'integer', minimum: 1, maximum: 16, description: 'How many units showing this symbol (e.g. 4 for a quad gate); default 1' },
  },
};

export const LIBRARY_TOOLS = [
  {
    name: 'create_part', kind: 'edit', undoable: false,
    summary: (i) => `Make part ${i.name}${i.footprint ? ` (${i.footprint})` : ''}`,
    description: 'Make a new part in one of the user\'s libraries (made if needed): its units with generated symbols, and optionally a footprint from any library with its pins connected to pads (give pin_pads from the datasheet; pins and pads with the same names connect by themselves). Then place it with place_component. Check the result\'s connect table.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['name', 'units'],
      properties: {
        library: str('One of the user\'s libraries (default: their first; a new name makes one)'),
        name: str('Part name, e.g. LM7805 or 74HC14'),
        prefix: str('Reference prefix: R, C, L, D, Q, U, J, SW, Y…'),
        value: str('Default value (default: the name)'),
        description: str('What it is, e.g. "5 V 1.5 A linear regulator"'),
        keywords: str('Search words'),
        category: { type: 'string', enum: PART_CATEGORIES },
        units: { type: 'array', items: UNIT, minItems: 1, maxItems: 16, description: 'Its units, e.g. [{"symbol":"box","left":["IN"],"right":["OUT"],"types":{"OUT":"power_out"}}]; a power pin left out of gate units can go in a power unit' },
        footprint: str('Footprint name from list_footprints, e.g. TO-220-3_Vertical'),
        pin_pads: PIN_PADS,
      },
    },
    async run(ctx, i) {
      const fpHit = i.footprint ? footprintNamed(ctx, i.footprint) : null;
      for (const u of i.units) if (u.symbol === 'box' && !(u.left?.length || u.right?.length)) throw new ToolError('A box unit needs pins: give left and/or right pin names.');
      const lib = await writableLib(ctx, i.library);
      if (Object.values(lib.parts || {}).some((p) => p.name.toLowerCase() === i.name.trim().toLowerCase())) throw new ToolError(`${lib.name} already has a part ${i.name}: use add_part_footprint or set_pin_pads to change it, or another name.`);
      const part = newLibraryPart(lib, i.name.trim());
      part.prefix = i.prefix || part.prefix;
      part.defaultValue = i.value || i.name.trim();
      if (i.description) part.description = i.description;
      if (i.keywords) part.keywords = i.keywords;
      if (i.category) part.category = i.category;
      let k = 0;
      for (const u of i.units) {
        let sym;
        if (u.symbol === 'box') {
          const left = u.left || [], right = u.right || [];
          // the generator reads the right side bottom to top (as an IC's pins go round)
          sym = generateSymbol('box', { name: i.name, pins: [...left, ...[...right].reverse()].join(', '), left: left.length });
          for (const p of sym.pins) { const t = u.types?.[p.name] ?? u.types?.[p.name.replace(/@\d+$/, '')]; if (t) p.type = t; }
        } else sym = generateSymbol(u.symbol, { name: u.symbol === 'power' ? `${i.name} power` : i.name });
        const symId = addLibrarySymbol(lib, sym);
        for (let c = 0; c < (u.count || 1); c++) part.units.push({ name: unitName(k++), symbol: symId });
      }
      const src = librarySource(lib);
      let report = null;
      if (fpHit) {
        const fpId = addLibraryFootprint(lib, fpHit.fp);
        const v = { id: variantName(fpId, lib.footprints[fpId]), name: variantName(fpId, lib.footprints[fpId]), footprint: fpId, connect: [] };
        const missing = applyPinPads(src, part, v, i.pin_pads);
        autoConnect(src, part, v, 'name', { replace: false });
        part.footprints.push(v);
        report = { ...connectReport(src, part, v), ...(missing.length ? { unknownPins: missing } : {}) };
      }
      await ctx.saveLibrary?.(lib);
      return { library: lib.id, part: part.id, name: part.name, units: part.units.map((u) => ({ name: u.name, pins: (src.symbol(u.symbol)?.pins || []).map((p) => `${p.name} (${p.type})`) })), footprint: report, note: NOT_UNDONE };
    },
  },
  {
    name: 'add_part_footprint', kind: 'edit', undoable: false,
    summary: (i) => `Add ${i.footprint} to ${i.part}`,
    description: 'Give a part in one of the user\'s libraries another footprint variant (from any library), its pins connected like the first variant, by name, and by pin_pads.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['part', 'footprint'], properties: { library: str('The user\'s library (default: their first)'), part: str('Part name or id'), footprint: str('Footprint name from list_footprints'), pin_pads: PIN_PADS } },
    async run(ctx, i) {
      const lib = await writableLib(ctx, i.library, { make: false }), part = partIn(lib, i.part), { fp } = footprintNamed(ctx, i.footprint);
      const fpId = addLibraryFootprint(lib, fp), src = librarySource(lib);
      const ids = new Set(part.footprints.map((v) => v.id));
      let id = variantName(fpId, lib.footprints[fpId]);
      for (let n = 2; ids.has(id); n++) id = `${variantName(fpId, lib.footprints[fpId])}-${n}`;
      const v = { id, name: id, footprint: fpId, connect: [] };
      if (part.footprints[0]) autoConnect(src, part, v, 'like', { from: part.footprints[0] });
      const missing = applyPinPads(src, part, v, i.pin_pads);
      autoConnect(src, part, v, 'name', { replace: false });
      part.footprints.push(v);
      bumpPart(part);
      await ctx.saveLibrary?.(lib);
      return { part: part.name, variant: v.name, ...connectReport(src, part, v), ...(missing.length ? { unknownPins: missing } : {}), note: NOT_UNDONE };
    },
  },
  {
    name: 'set_pin_pads', kind: 'edit', undoable: false,
    summary: (i) => `Connect pins of ${i.part}`,
    description: 'Set which pad(s) pins of a part go to on one of its footprint variants (a pad has one pin: giving it to a pin takes it from another). An empty list disconnects a pin.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['part', 'pin_pads'], properties: { library: str('The user\'s library (default: their first)'), part: str('Part name or id'), footprint: str('Variant name (default: the first)'), pin_pads: PIN_PADS } },
    async run(ctx, i) {
      const lib = await writableLib(ctx, i.library, { make: false }), part = partIn(lib, i.part), src = librarySource(lib);
      const v = i.footprint ? part.footprints.find((x) => x.name.toLowerCase() === i.footprint.toLowerCase() || x.id.toLowerCase() === i.footprint.toLowerCase()) : part.footprints[0];
      if (!v) throw new ToolError(`${part.name} has no footprint ${i.footprint || ''}. Its variants: ${part.footprints.map((x) => x.name).join(', ') || 'none (add one with add_part_footprint)'}.`);
      const missing = applyPinPads(src, part, v, i.pin_pads);
      bumpPart(part);
      await ctx.saveLibrary?.(lib);
      return { part: part.name, variant: v.name, ...connectReport(src, part, v), ...(missing.length ? { unknownPins: missing } : {}), note: NOT_UNDONE };
    },
  },
  {
    name: 'use_library', kind: 'edit', summary: (i) => `${i.use === false ? 'Stop using' : 'Use'} ${i.library}`,
    description: 'Choose whether the project uses a library: the parts of the ones it uses are in the schematic\'s part picker (place_component finds parts in any library either way).',
    inputSchema: { type: 'object', additionalProperties: false, required: ['library'], properties: { library: str('Library id or name'), use: { type: 'boolean', description: 'true (default) to use it, false to stop' } } },
    run(ctx, { library, use = true }) {
      const low = String(library).trim().toLowerCase();
      const lib = ctx.libraries().find((l) => l.id.toLowerCase() === low || l.name.toLowerCase() === low);
      if (!lib) throw new ToolError(`There's no library ${library}. Libraries: ${ctx.libraries().map((l) => l.name).join(', ')}.`);
      return aiEdit(ctx, `${use ? 'use' : 'stop using'} ${lib.name}`, (p) => {
        const set = new Set(p.libraries || []);
        if (use) set.add(lib.id); else set.delete(lib.id);
        p.libraries = [...set];
        return `The project ${use ? 'uses' : 'no longer uses'} ${lib.name}.`;
      });
    },
  },
];
