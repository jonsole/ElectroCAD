// The Agent's footprint edit tools (#148): read a footprint whole (pads, body, courtyard, model), change
// its pads one by one (move, resize, reshape, turn, renumber, add, delete) and set its body outline and
// courtyard, in place, in one of the user's Libraries. The silkscreen, pin-1 mark and courtyard are
// redrawn round the pads and body as create_footprint draws them. Parts that use the footprint follow
// a renumbered or deleted pad in their connect tables. Inputs and results in mm, +Y down. DOM-free.

import { ToolError, toMm, toNm } from './core.js';
import { NOT_UNDONE } from './library.js';
import { findFootprint } from './models.js';
import { withBody } from '../library/footprints.js';
import { layerBox, courtyardBox, checkModel } from '../library/models.js';
import { footprintUsers, footprintProblems, bumpPart, SMD_LAYERS, THT_LAYERS, PAD_SHAPES } from '../core/library.js';
import { librarySource, connectStatus } from '../core/parts.js';
import { isBuiltinLibrary } from '../library/starter.js';

const str = (description) => ({ type: 'string', description });
const low = (s) => String(s || '').trim().toLowerCase();
const XY = (description) => ({ type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description });
const SIZE = (description) => ({ type: 'array', items: { type: 'number', exclusiveMinimum: 0 }, minItems: 2, maxItems: 2, description });
const boxMm = (b) => (b ? [toMm(b.x0), toMm(b.y0), toMm(b.x1), toMm(b.y1)] : null);
const SHAPES = PAD_SHAPES.map((s) => (Array.isArray(s) ? s[0] : s));

/** A pad in mm, for the model to read. */
function padOut(p) {
  return {
    number: p.number, at: p.at.map(toMm), size: p.size.map(toMm), shape: p.shape,
    ...(p.drill ? { drill: toMm(p.drill), kind: 'through-hole' } : { kind: 'smd' }),
    ...(p.rot ? { rot: p.rot } : {}),
  };
}

/** The footprint's body as drawn on its fab layer: { circle: [cx, cy, d] } | { rect: [x0, y0, x1, y1] } (mm), or null. */
function bodyOf(fp) {
  const fab = (fp.graphics || []).filter((g) => g.layer === 'F.Fab' && g.type !== 'text');
  if (fab.length === 1 && fab[0].type === 'circle') return { circle: [toMm(fab[0].c[0]), toMm(fab[0].c[1]), toMm(2 * fab[0].r)] };
  const b = layerBox(fp, 'F.Fab');
  return b ? { rect: boxMm(b) } : null;
}

/** A footprint in one of the user's Libraries, to change: { lib, id, fp }. */
function mine(ctx, name, library) {
  const libs = ctx.libraries().filter((l) => !isBuiltinLibrary(l) && (!library || low(l.id) === low(library) || low(l.name) === low(library)));
  for (const lib of libs) for (const [id, fp] of Object.entries(lib.footprints || {})) if (low(fp.name) === low(name)) return { lib, id, fp };
  const builtin = ctx.libraries().some((l) => isBuiltinLibrary(l) && Object.values(l.footprints || {}).some((f) => low(f.name) === low(name)));
  throw new ToolError(builtin
    ? `${name} is built in and can't be changed: copy it to your library first (create_footprint with kind copy and from "${name}", under a new name), then change the copy and give it to the part.`
    : `None of the user's libraries has a footprint ${name}. Use list_footprints, or make one with create_footprint.`);
}

/**
 * Draw the silkscreen, pin-1 mark and courtyard again round the pads and `body` (as create_footprint
 * does): body { circle: [cx, cy, d] } | { rect: [x0, y0, x1, y1] } in mm, or null (round the pads).
 * `silk`: 'redraw' | 'keep' | 'none'. `court`: { margin } mm, or { rect } mm.
 */
function redraw(fp, body, { silk = 'redraw', court = {} } = {}) {
  const pads = fp.pads, margin = court.margin ?? 0.25;
  let spec, at;
  if (body?.circle) { spec = { circle: body.circle[2] }; at = [body.circle[0], body.circle[1]]; }
  else {
    const r = body?.rect || (() => { // round the pads
      const xs = pads.flatMap((p) => [p.at[0] - p.size[0] / 2, p.at[0] + p.size[0] / 2]).map(toMm), ys = pads.flatMap((p) => [p.at[1] - p.size[1] / 2, p.at[1] + p.size[1] / 2]).map(toMm);
      return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    })();
    spec = [r[2] - r[0], r[3] - r[1]]; at = [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2];
  }
  const made = withBody(fp.name, pads, spec, at, { silk: /^(P?DIP|SDIP)/i.test(fp.name) ? 'dip' : 'outline', margin }).graphics;
  const layer = (g, l) => g.layer === l && g.type !== 'text';
  const keep = (fp.graphics || []).filter((g) => !layer(g, 'F.CrtYd') && !layer(g, 'F.Fab') && (silk === 'keep' || !layer(g, 'F.SilkS')));
  const courtyard = court.rect
    ? [{ type: 'rect', layer: 'F.CrtYd', a: [toNm(court.rect[0]), toNm(court.rect[1])], b: [toNm(court.rect[2]), toNm(court.rect[3])] }]
    : made.filter((g) => layer(g, 'F.CrtYd'));
  fp.graphics = [...courtyard, ...(body || !layerBox(fp, 'F.Fab') ? made.filter((g) => layer(g, 'F.Fab')) : []), ...(silk === 'redraw' ? made.filter((g) => layer(g, 'F.SilkS')) : []), ...keep];
}

/** After a change: bump the parts that use it, save, and say what to check. */
async function finish(ctx, lib, id, fp, extra = {}) {
  const users = footprintUsers(lib, id);
  for (const part of users) bumpPart(part);
  await ctx.saveLibrary?.(lib);
  const src = librarySource(lib), parts = {};
  for (const part of users) for (const v of part.footprints || []) {
    if (v.footprint !== id) continue;
    const st = connectStatus(src, part, v);
    const issues = [...(st.pins.length ? [`pins with no pad: ${st.pins.map((p) => p.pin).join(', ')}`] : []), ...(st.missing.length ? [`pads it names that aren't there: ${st.missing.map((m) => m.pad).join(', ')}`] : []), ...(st.pads.length ? [`pads no pin uses: ${st.pads.join(', ')}`] : [])];
    parts[part.name] = issues.length ? issues.join('; ') : 'every pin has its pads';
  }
  const placed = users.length && Object.values(ctx.project().parts || {}).some((pp) => pp.origin?.library === lib.id && users.some((u) => u.id === pp.origin.partId));
  const pr = footprintProblems(fp);
  return {
    footprint: fp.name, library: lib.id, ...extra,
    pads: fp.pads.map((p) => `${p.number} [${p.at.map(toMm).join(', ')}] ${p.size.map(toMm).join('×')} ${p.shape}${p.drill ? ` drill ${toMm(p.drill)}` : ''}${p.rot ? ` rot ${p.rot}` : ''}`),
    body: bodyOf(fp), courtyard: boxMm(courtyardBox(fp)),
    ...(users.length ? { usedBy: parts } : {}),
    problems: [...pr.errors, ...pr.warnings, ...(fp.model && fp.model.source !== 'mesh' ? checkModel(fp, fp.model).map((x) => `3D model: ${x.text}`) : [])],
    ...(placed ? { next: 'Components in this project use it: run update_from_library to show the change on the board.' } : {}),
    note: NOT_UNDONE.replace('the part', 'the footprint'),
  };
}

const PAD_IN = {
  type: 'object', additionalProperties: false, required: ['number', 'at', 'size'],
  properties: {
    number: str('Pad number: 1, 2, A1, EP…'), at: XY('Centre [x, y] mm'), size: SIZE('[w, h] mm'),
    shape: { type: 'string', enum: SHAPES, description: 'Default roundrect (SMD), circle (through-hole)' },
    drill: { type: 'number', exclusiveMinimum: 0, description: 'Hole mm: a through-hole pad' },
    rot: { type: 'number', description: 'Degrees' },
  },
};

export const FOOTPRINT_EDIT_TOOLS = [
  {
    name: 'get_footprint', kind: 'read',
    description: 'A footprint whole, in mm (x right, y down): each pad (number, centre, size, shape, drill, turn), its body as drawn on the fab layer, its courtyard, the silkscreen, its 3D model, and which parts use it. By a component\'s reference or a footprint name. Read it before edit_pads or set_footprint_outline.',
    inputSchema: { type: 'object', additionalProperties: false, properties: { ref: str('A component, e.g. U1: the footprint it has'), footprint: str('A footprint name (from list_footprints)'), library: str('Library id, when the name is in more than one') } },
    run(ctx, i) {
      const { fp, where, lib, id } = findFootprint(ctx, i);
      const silk = (fp.graphics || []).filter((g) => g.layer === 'F.SilkS' && g.type !== 'text');
      return {
        footprint: fp.name, in: where, editable: !!lib && !isBuiltinLibrary(lib),
        pads: fp.pads.map(padOut),
        body: bodyOf(fp) || 'none drawn', courtyard: boxMm(courtyardBox(fp)) || 'none',
        silkscreen: `${silk.length} shape${silk.length === 1 ? '' : 's'} round ${boxMm(layerBox(fp, 'F.SilkS'))?.join(', ') || 'nothing'}`,
        model: fp.model ? (fp.model.source === 'generated' ? `generated: ${fp.model.generator}` : fp.model.source) : 'none',
        ...(lib && id ? { usedBy: footprintUsers(lib, id).map((p) => p.name) } : {}),
      };
    },
  },
  {
    name: 'edit_pads', kind: 'edit', undoable: false,
    summary: (i) => `Change the pads of ${i.footprint}`,
    description: 'Change a footprint\'s pads in place, in one of the user\'s libraries, leaving the others as they are: move (to a point, or by an offset), resize, reshape, turn, change the drill (0 makes it SMD), renumber; add pads; delete pads. pad "*" changes every pad. The silkscreen, pin-1 mark and courtyard are drawn again round the pads and body (redraw false keeps them). Parts that use it follow a renumbered pad, and say which pins lost theirs. Read get_footprint first.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['footprint'],
      properties: {
        footprint: str('Footprint name in one of the user\'s libraries'), library: str('The user\'s library (default: the one that has it)'),
        change: {
          type: 'array', minItems: 1, maxItems: 400, description: 'Changes, in order',
          items: {
            type: 'object', additionalProperties: false, required: ['pad'],
            properties: {
              pad: str('Pad number (every pad with that number), or * for all'),
              at: XY('Move its centre here, mm'), move: XY('Move it by [dx, dy] mm'), size: SIZE('[w, h] mm'),
              shape: { type: 'string', enum: SHAPES }, rot: { type: 'number', description: 'Degrees' },
              drill: { type: 'number', minimum: 0, description: 'Hole mm (0: no hole, an SMD pad)' },
              number: str('Its new number'),
            },
          },
        },
        add: { type: 'array', minItems: 1, maxItems: 400, items: PAD_IN, description: 'New pads' },
        delete: { type: 'array', minItems: 1, items: { type: 'string' }, description: 'Pad numbers to take away' },
        redraw: { type: 'boolean', description: 'Draw the silkscreen, pin-1 mark and courtyard again (default true)' },
      },
    },
    async run(ctx, i) {
      if (!i.change && !i.add && !i.delete) throw new ToolError('Give change, add or delete.');
      const { lib, id, fp } = mine(ctx, i.footprint, i.library);
      const body = bodyOf(fp);
      const pads = structuredClone(fp.pads), renamed = new Map();
      for (const [k, c] of (i.change || []).entries()) {
        const hit = c.pad === '*' ? pads : pads.filter((p) => p.number === String(c.pad));
        if (!hit.length) throw new ToolError(`Change ${k + 1}: ${fp.name} has no pad ${c.pad}. Its pads: ${[...new Set(fp.pads.map((p) => p.number))].join(', ')}.`);
        if (c.at && c.move) throw new ToolError(`Change ${k + 1}: give at or move, not both.`);
        if (c.at && hit.length > 1) throw new ToolError(`Change ${k + 1}: ${hit.length} pads are ${c.pad === '*' ? 'chosen' : `numbered ${c.pad}`}; move them by an offset (move) instead.`);
        if (c.number != null && c.pad === '*') throw new ToolError(`Change ${k + 1}: renumber pads one at a time.`);
        for (const p of hit) {
          if (c.at) p.at = c.at.map(toNm);
          if (c.move) p.at = [p.at[0] + toNm(c.move[0]), p.at[1] + toNm(c.move[1])];
          if (c.size) p.size = c.size.map(toNm);
          if (c.shape) p.shape = c.shape;
          if (c.rot != null) { if (c.rot) p.rot = c.rot; else delete p.rot; }
          if (c.drill != null) {
            if (c.drill > 0) { p.drill = toNm(c.drill); p.layers = [...THT_LAYERS]; } else { delete p.drill; p.layers = [...SMD_LAYERS]; }
          }
          if (c.number != null) { renamed.set(p.number, String(c.number)); p.number = String(c.number); }
        }
      }
      const gone = new Set((i.delete || []).map(String));
      for (const n of gone) if (!pads.some((p) => p.number === n)) throw new ToolError(`There's no pad ${n} to delete.`);
      const kept = pads.filter((p) => !gone.has(p.number));
      for (const p of i.add || []) kept.push({ number: String(p.number), at: p.at.map(toNm), shape: p.shape || (p.drill ? 'circle' : 'roundrect'), size: p.size.map(toNm), ...(p.drill ? { drill: toNm(p.drill) } : {}), ...(p.rot ? { rot: p.rot } : {}), layers: p.drill ? [...THT_LAYERS] : [...SMD_LAYERS] });
      if (!kept.length) throw new ToolError('A footprint needs at least one pad.');
      const where = new Map();
      for (const p of kept) { const k = `${p.at[0]},${p.at[1]}`; if (where.has(k) && where.get(k) !== p.number) throw new ToolError(`Pads ${where.get(k)} and ${p.number} would both be at [${p.at.map(toMm).join(', ')}].`); where.set(k, p.number); }
      fp.pads = kept;
      // parts that use it: a renumbered pad keeps its pin; a deleted one leaves it
      for (const part of footprintUsers(lib, id)) for (const v of part.footprints || []) {
        if (v.footprint !== id) continue;
        for (const c of v.connect || []) c.pads = [...new Set(c.pads.map((n) => renamed.get(n) ?? n).filter((n) => !gone.has(n)))];
        v.connect = (v.connect || []).filter((c) => c.pads.length);
      }
      if (i.redraw !== false) redraw(fp, body, { silk: 'redraw' });
      if (fp.model?.source === 'shapes') for (const s of fp.model.shapes) if (s.kind === 'lead' && renamed.has(String(s.pad))) s.pad = renamed.get(String(s.pad));
      return finish(ctx, lib, id, fp, { changed: { pads: (i.change || []).length, added: (i.add || []).length, deleted: gone.size, ...(renamed.size ? { renumbered: Object.fromEntries(renamed) } : {}) }, ...(i.redraw !== false ? { redrawn: 'silkscreen, pin-1 mark and courtyard, round the pads and body' } : {}) });
    },
  },
  {
    name: 'set_footprint_outline', kind: 'edit', undoable: false,
    summary: (i) => `Change the outline of ${i.footprint}`,
    description: 'Set a footprint\'s body outline (the fab layer: a rectangle or a circle, from the datasheet\'s package drawing) and its courtyard, in one of the user\'s libraries. The silkscreen and pin-1 mark are drawn again round the body (silk keep leaves them, none takes them away). The courtyard goes round the pads and body with a margin (default 0.25 mm), or is the rectangle you give. A generated 3D model follows the body.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['footprint'],
      properties: {
        footprint: str('Footprint name in one of the user\'s libraries'), library: str('The user\'s library (default: the one that has it)'),
        body: {
          type: 'object', additionalProperties: false, description: 'The body: size [w, h] or circle (diameter), centred on at (default [0, 0])',
          properties: { size: SIZE('[w, h] mm'), circle: { type: 'number', exclusiveMinimum: 0, description: 'Diameter mm' }, at: XY('Its centre [x, y] mm') },
        },
        courtyard: {
          type: 'object', additionalProperties: false, description: 'margin round the pads and body, or a rect',
          properties: { margin: { type: 'number', minimum: 0, description: 'mm (default 0.25)' }, rect: { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4, description: '[x0, y0, x1, y1] mm' } },
        },
        silk: { type: 'string', enum: ['redraw', 'keep', 'none'], description: 'The silkscreen outline and pin-1 mark (default redraw)' },
      },
    },
    async run(ctx, i) {
      if (!i.body && !i.courtyard && !i.silk) throw new ToolError('Give body, courtyard or silk.');
      if (i.body && !!i.body.size === !!i.body.circle) throw new ToolError('Give the body as size [w, h] or circle (a diameter).');
      if (i.courtyard?.rect && i.courtyard.margin != null) throw new ToolError('Give the courtyard as a margin or a rect, not both.');
      const r = i.courtyard?.rect;
      if (r && !(r[2] > r[0] && r[3] > r[1])) throw new ToolError('The courtyard rect is [x0, y0, x1, y1] with x1 > x0 and y1 > y0.');
      const { lib, id, fp } = mine(ctx, i.footprint, i.library);
      const at = i.body?.at || [0, 0];
      const body = i.body ? (i.body.circle ? { circle: [at[0], at[1], i.body.circle] } : { rect: [at[0] - i.body.size[0] / 2, at[1] - i.body.size[1] / 2, at[0] + i.body.size[0] / 2, at[1] + i.body.size[1] / 2] }) : bodyOf(fp);
      if (i.body) fp.graphics = (fp.graphics || []).filter((g) => !(g.layer === 'F.Fab' && g.type !== 'text')); // the new body replaces the old
      redraw(fp, body, { silk: i.silk || 'redraw', court: i.courtyard || {} });
      // a generated model's body follows the outline (its numbers come from it)
      let model = null;
      if (i.body && fp.model?.source === 'generated' && body.rect && 'length' in (fp.model.params || {})) {
        fp.model.params = { ...fp.model.params, length: toNm(body.rect[2] - body.rect[0]), width: toNm(body.rect[3] - body.rect[1]) };
        model = `generated ${fp.model.generator}: body now ${toMm(fp.model.params.length)} × ${toMm(fp.model.params.width)} mm`;
      }
      if (r) {
        const pb = fp.pads.map((p) => [p.at[0] - p.size[0] / 2, p.at[1] - p.size[1] / 2, p.at[0] + p.size[0] / 2, p.at[1] + p.size[1] / 2].map(toMm));
        const out = pb.filter((b) => b[0] < r[0] || b[1] < r[1] || b[2] > r[2] || b[3] > r[3]).length;
        if (out) model = [model, `warning: ${out} pad${out === 1 ? '' : 's'} reach outside the courtyard`].filter(Boolean).join('; ');
      }
      return finish(ctx, lib, id, fp, model ? { model } : {});
    },
  },
];
