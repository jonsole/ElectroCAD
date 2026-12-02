// The Agent's copper tools (#129): the pads of a placed footprint, the board's Tracks, Vias and
// Zones by id, and adding and deleting them: a Track through points (from and to pads by name), a
// Via, a Zone (a ground pour, say) over the board or a rectangle or polygon. Each edit is one
// "AI: …" undo step; Zones refill by themselves in the app. DOM-free.

import { ToolError, aiEdit, toMm, toNm, ptMm, capped } from './core.js';
import { compByRef } from './read.js';
import { placedPads, padNets, bfRef } from '../core/footprint.js';
import { copperLayerNames, outlineBounds } from '../core/board.js';
import { netRules } from '../core/collision.js';
import { newVia } from '../core/router.js';
import { netAt } from '../core/copper.js';
import { newZone } from '../core/zones.js';
import { pinPads } from '../core/project.js';
import { uid } from '../core/project.js';

const project = (ctx) => ctx.project();
const str = (description) => ({ type: 'string', description });
const point = { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: '[x, y] in mm on the board (+Y down)' };
const layerProp = str('Copper layer: top, bottom, inner1 or inner2 (4-layer boards), or F.Cu, In1.Cu, In2.Cu, B.Cu');
const low = (s) => String(s || '').toLowerCase();

/** A copper layer's name from what the model says ("top", "bottom", "inner1", "F.Cu"). */
function layerName(p, l) {
  const names = copperLayerNames(p.board.stack?.copper ?? 2);
  const alias = { top: 'F.Cu', front: 'F.Cu', bottom: 'B.Cu', back: 'B.Cu', inner1: 'In1.Cu', inner2: 'In2.Cu' };
  const want = alias[low(l)] || names.find((n) => low(n) === low(l));
  if (!want || !names.includes(want)) throw new ToolError(`There's no copper layer ${l} on this ${names.length}-layer board: it has ${names.join(', ')} (top, bottom${names.length === 4 ? ', inner1, inner2' : ''}).`);
  return want;
}

/** The placed footprint of `ref`. */
function placed(p, ref) {
  const c = compByRef(p, ref);
  const bf = (p.board.footprints || []).find((f) => f.componentId === c.id);
  if (!bf) throw new ToolError(`${c.ref} isn't on the board yet: update_board puts the schematic's components on it.`);
  return { c, bf };
}

/** A pad from "REF.PAD" (a pad number, or a pin name whose pad it is): its placed pad (nm). */
export function resolvePad(p, spec) {
  const s = String(spec).trim(), dot = s.lastIndexOf('.');
  if (dot < 1) throw new ToolError(`"${spec}" should be REF.PAD, e.g. U1.3 or U1.VCC.`);
  const ref = s.slice(0, dot), want = s.slice(dot + 1);
  const { c, bf } = placed(p, ref);
  const pads = placedPads(p, bf, padNets(p.board));
  let hit = pads.filter((x) => String(x.number) === want);
  if (!hit.length) {
    // a pin name: the pad its footprint variant connects it to
    const part = p.parts?.[c.partId];
    const keys = [];
    for (const u of part?.units || []) for (const pin of p.symbols?.[u.symbol]?.symbol?.pins || []) if (low(pin.name) === low(want)) keys.push(`${u.name}.${pin.name}`);
    const nums = new Set(keys.flatMap((k) => pinPads(p, c, k).map(String)));
    hit = pads.filter((x) => nums.has(String(x.number)));
  }
  if (!hit.length) throw new ToolError(`${c.ref} has no pad ${want}. Its pads: ${[...new Set(pads.map((x) => x.number).filter(Boolean))].slice(0, 60).join(', ')}.`);
  return { ref: c.ref, ...hit[0] };
}

const padOn = (pad, layer) => pad.layers.includes('*.Cu') || pad.layers.includes(layer);
const trackOut = (t) => ({ id: t.id, net: t.net || null, layer: t.layer, a: ptMm(t.a), b: ptMm(t.b), width: toMm(t.width) });
const viaOut = (v) => ({ id: v.id, net: v.net || null, at: ptMm(v.at), drill: toMm(v.drill), diameter: toMm(v.diameter) });
const zoneOut = (z) => ({ id: z.id, net: z.net || null, layer: z.layer, priority: z.priority || 0, outline: z.outline.map(ptMm) });

export const COPPER_TOOLS = [
  {
    name: 'get_pads', kind: 'read',
    description: 'The pads of a footprint on the board: number, centre, size, the copper layers it is on (through-hole: all), its net. Use them to route tracks and place vias.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['ref'], properties: { ref: str('Reference, e.g. U1') } },
    run(ctx, { ref }) {
      const p = project(ctx), { bf } = placed(p, ref), names = copperLayerNames(p.board.stack?.copper ?? 2);
      return {
        ref: bfRef(p, bf), at: ptMm(bf.at), rot: bf.rot || 0, side: bf.side === 'B' ? 'bottom' : 'top',
        pads: placedPads(p, bf).filter((x) => x.number !== '' && x.number != null).map((x) => ({ number: x.number, at: ptMm(x.at), size: [toMm(x.size[0]), toMm(x.size[1])], rot: x.rot, layers: x.layers.includes('*.Cu') ? 'all' : x.layers.filter((l) => names.includes(l)), net: x.net || null })),
      };
    },
  },
  {
    name: 'list_copper', kind: 'read',
    description: 'The board\'s tracks (id, net, layer, ends, width), vias (id, net, position, size) and zones (id, net, layer, priority, outline). Filter by net.',
    inputSchema: { type: 'object', additionalProperties: false, properties: { net: str('Only this net (case ignored)') } },
    run(ctx, { net }) {
      const b = project(ctx).board, keep = (x) => net == null || low(x.net) === low(net);
      return {
        tracks: capped((b.tracks || []).filter(keep).map(trackOut), 200, 'tracks'),
        vias: capped((b.vias || []).filter(keep).map(viaOut), 150, 'vias'),
        zones: (b.zones || []).filter(keep).map(zoneOut),
      };
    },
  },
  {
    name: 'add_track', kind: 'edit', summary: (i) => `Track${i.from ? ` from ${i.from}` : ''}${i.to ? ` to ${i.to}` : ''} on ${i.layer}`,
    description: 'Add a track on one copper layer through points, starting at the pad `from` and ending at the pad `to` when given (pads as REF.PAD, e.g. U1.3 or C1.1). Runs go straight from point to point, so give corners (45° or 90° looks tidy). Its net comes from the pads, or give it; the width defaults to the net class\'s. Change layer with add_via. Check with run_drc.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['layer'],
      properties: {
        layer: layerProp,
        from: str('Start pad, REF.PAD'), to: str('End pad, REF.PAD'),
        points: { type: 'array', items: point, maxItems: 100, description: 'Points in order (after from, before to), mm' },
        net: str('Net name (default: the pads\')'),
        width: { type: 'number', exclusiveMinimum: 0, description: 'mm (default: the net class\'s)' },
      },
    },
    run(ctx, i) {
      const check = (p) => {
        const layer = layerName(p, i.layer);
        const ends = [i.from && resolvePad(p, i.from), i.to && resolvePad(p, i.to)].filter(Boolean);
        for (const e of ends) if (!padOn(e, layer)) throw new ToolError(`${e.ref}.${e.number} isn't on ${layer} (it's an SMD pad on ${e.layers.find((l) => /\.Cu$/.test(l))}): route on that layer, or add a via next to it.`);
        const pts = [...(i.from ? [resolvePad(p, i.from).at] : []), ...(i.points || []).map((q) => q.map(toNm)), ...(i.to ? [resolvePad(p, i.to).at] : [])];
        if (pts.length < 2) throw new ToolError('A track needs at least two points: a from pad, a to pad, or points.');
        const padNetsSeen = [...new Set(ends.map((e) => e.net).filter(Boolean))];
        if (padNetsSeen.length > 1) throw new ToolError(`${i.from} is on ${ends[0].net} and ${i.to} on ${ends[1].net}: a track between them would short them.`);
        if (i.net && padNetsSeen.length && low(i.net) !== low(padNetsSeen[0])) throw new ToolError(`The pads are on ${padNetsSeen[0]}, not ${i.net}.`);
        const net = padNetsSeen[0] || i.net || netAt(p, pts[0]) || netAt(p, pts.at(-1));
        if (!net) throw new ToolError('Which net is it? Start or end on a pad, or give net.');
        return { layer, pts, net };
      };
      check(project(ctx));
      return aiEdit(ctx, `track on ${i.layer}`, (p) => {
        const { layer, pts, net } = check(p);
        const width = i.width ? toNm(i.width) : netRules(p.board, net).trackWidth;
        const tracks = [];
        for (let k = 1; k < pts.length; k++) if (pts[k][0] !== pts[k - 1][0] || pts[k][1] !== pts[k - 1][1]) tracks.push({ id: uid('t'), a: [...pts[k - 1]], b: [...pts[k]], width, layer, net });
        (p.board.tracks ||= []).push(...tracks);
        return { net, layer, width: toMm(width), tracks: tracks.map((t) => t.id), length: toMm(tracks.reduce((s, t) => s + Math.hypot(t.b[0] - t.a[0], t.b[1] - t.a[1]), 0)) };
      });
    },
  },
  {
    name: 'add_via', kind: 'edit', summary: (i) => `Via at ${i.at.join(', ')}`,
    description: 'Add a through via (top to bottom, every layer) at a point, to change a track\'s layer or reach a plane. Its net is what it lands on (a track or pad), or give it; its size defaults to the net class\'s.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['at'], properties: { at: point, net: str('Net name (default: what it lands on)'), drill: { type: 'number', exclusiveMinimum: 0, description: 'mm' }, diameter: { type: 'number', exclusiveMinimum: 0, description: 'mm' } } },
    run(ctx, i) {
      const at = i.at.map(toNm), found = netAt(project(ctx), at);
      if (found && i.net && low(found) !== low(i.net)) throw new ToolError(`That point is on ${found}, not ${i.net}: a via there would short them.`);
      if (!found && !i.net) throw new ToolError('Which net is it? Put it on a track or pad of the net, or give net.');
      return aiEdit(ctx, `via at ${i.at.join(', ')}`, (p) => {
        const v = newVia(p, at, found || i.net, i.drill || i.diameter ? { drill: i.drill && toNm(i.drill), diameter: i.diameter && toNm(i.diameter) } : null);
        (p.board.vias ||= []).push(v);
        return viaOut(v);
      });
    },
  },
  {
    name: 'add_zone', kind: 'edit', summary: (i) => `${i.net} zone on ${i.layer}`,
    description: 'Add a copper zone (a pour, e.g. a GND plane) on a layer for a net: over the whole board (the default), a rectangle, or a polygon. It fills around other nets\' copper with clearance, connecting its net\'s pads with thermal reliefs (or solid). A higher priority fills first where zones overlap.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['net', 'layer'],
      properties: {
        net: str('Net name, e.g. GND'), layer: layerProp,
        rect: { type: 'object', additionalProperties: false, required: ['at', 'width', 'height'], properties: { at: { ...point, description: 'Top-left corner [x, y] in mm' }, width: { type: 'number', exclusiveMinimum: 0 }, height: { type: 'number', exclusiveMinimum: 0 } }, description: 'A rectangle, mm' },
        points: { type: 'array', items: point, minItems: 3, maxItems: 100, description: 'A polygon\'s corners, mm' },
        priority: { type: 'integer', minimum: 0, maximum: 100 },
        connect: { type: 'string', enum: ['thermal', 'solid'], description: 'How its net\'s pads join it (default thermal)' },
      },
    },
    run(ctx, i) {
      if (i.rect && i.points) throw new ToolError('Give rect or points, not both.');
      const check = (p) => {
        const layer = layerName(p, i.layer);
        let pts;
        if (i.points) pts = i.points.map((q) => q.map(toNm));
        else if (i.rect) { const [x, y] = i.rect.at.map(toNm), w = toNm(i.rect.width), h = toNm(i.rect.height); pts = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]; }
        else {
          const ob = outlineBounds(p.board.outline || []);
          if (!ob) throw new ToolError('The board has no outline yet: set one with set_outline, or give rect or points.');
          pts = [[ob.x0, ob.y0], [ob.x1, ob.y0], [ob.x1, ob.y1], [ob.x0, ob.y1]];
        }
        return { layer, pts };
      };
      check(project(ctx));
      return aiEdit(ctx, `${i.net} zone on ${i.layer}`, (p) => {
        const { layer, pts } = check(p);
        const z = newZone(layer, i.net.trim(), pts, { priority: i.priority ?? 0, connect: i.connect || 'thermal' });
        (p.board.zones ||= []).push(z);
        const known = Object.keys(p.board.annotation?.nets || {}).some((n) => low(n) === low(i.net));
        return { ...zoneOut(z), ...(known ? {} : { warning: `No pad is on a net called ${i.net}: check the name (list_nets), or run update_board.` }) };
      });
    },
  },
  {
    name: 'delete_copper', kind: 'edit', summary: (i) => (i.ids ? `Delete ${i.ids.length} copper item${i.ids.length === 1 ? '' : 's'}` : `Rip up ${i.net}`),
    description: 'Delete tracks, vias and zones by id (from list_copper), or rip up every track and via of a net (zones stay unless listed).',
    inputSchema: { type: 'object', additionalProperties: false, properties: { ids: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 500 }, net: str('Rip up all of this net\'s tracks and vias') } },
    run(ctx, { ids, net }) {
      if (!ids === !net) throw new ToolError('Give ids or net (one of them).');
      const b0 = project(ctx).board;
      const all = new Set([...(b0.tracks || []), ...(b0.vias || []), ...(b0.zones || [])].map((x) => x.id));
      if (ids) { const missing = ids.filter((id) => !all.has(id)); if (missing.length) throw new ToolError(`There's no track, via or zone ${missing.join(', ')}. Use list_copper.`); }
      return aiEdit(ctx, ids ? `delete ${ids.length} copper item${ids.length === 1 ? '' : 's'}` : `rip up ${net}`, (p) => {
        const b = p.board, gone = ids ? new Set(ids) : new Set([...(b.tracks || []), ...(b.vias || [])].filter((x) => low(x.net) === low(net)).map((x) => x.id));
        const n = (list) => (list || []).filter((x) => gone.has(x.id)).length;
        const out = { tracks: n(b.tracks), vias: n(b.vias), zones: n(b.zones) };
        b.tracks = (b.tracks || []).filter((x) => !gone.has(x.id));
        b.vias = (b.vias || []).filter((x) => !gone.has(x.id));
        b.zones = (b.zones || []).filter((x) => !gone.has(x.id));
        return { deleted: out };
      });
    },
  },
];
