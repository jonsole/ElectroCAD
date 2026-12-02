// The Agent's board tools (#129 M6): bring the Board up to date with the Schematic (forward
// annotation), set its Outline, place a footprint, arrange footprints inside the Outline or along
// one of its edges (connectors on the left edge…), and autoroute (#137). Each edit is one "AI: …"
// undo step. DOM-free.

import { ToolError, aiEdit, toMm, toNm, ptMm } from './core.js';
import { compByRef } from './read.js';
import { changeList, applyChanges, isEmpty } from '../core/annotate.js';
import { rectOutline, outlineBounds } from '../core/board.js';
import { footprintBox, fpTransform, bfFootprint, normRot } from '../core/footprint.js';
import { compareRefs } from '../core/netlist.js';
import { autoroute, applyAutoroute, ROUTE_STYLES } from '../core/autoroute.js';
import { ratsnest } from '../core/ratsnest.js';

const project = (ctx) => ctx.project();
const str = (description) => ({ type: 'string', description });
const point = { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: '[x, y] in mm on the board (+Y down)' };
const MM = 1e6;

/** A placed footprint by its Component's reference. */
function bfByRef(p, ref) {
  const c = compByRef(p, ref);
  const bf = (p.board.footprints || []).find((f) => f.componentId === c.id);
  if (!bf) throw new ToolError(`${c.ref} isn't on the board yet: update_board puts the schematic's components on it.`);
  return { c, bf };
}

/** A placed footprint's box on the board (its courtyard, turned and flipped as placed), nm. */
function boxOn(p, bf) {
  const b = footprintBox(bfFootprint(p, bf)), t = fpTransform(bf);
  const pts = [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]].map(t);
  const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/** Where a footprint is, for results. */
const where = (p, bf) => ({ ref: p.components[bf.componentId]?.ref || null, at: ptMm(bf.at), rot: bf.rot || 0, side: bf.side === 'B' ? 'bottom' : 'top' });

export const BOARD_TOOLS = [
  {
    name: 'update_board', kind: 'edit', summary: () => 'Update the board from the schematic',
    description: 'Bring the board up to date with the schematic (forward annotation): footprints for new components are added (next to the board), removed ones go, references and values follow, and the pads\' nets change to match. Run it after changing the schematic, before placing or checking the board.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    run(ctx) {
      const list = changeList(project(ctx));
      if (isEmpty(list)) return { upToDate: true, ...(list.warnings?.length ? { warnings: list.warnings } : {}) };
      return aiEdit(ctx, 'update the board', (p) => {
        const l = changeList(p);
        applyChanges(p, l);
        const of = (k) => l.changes.filter((c) => c.kind === k);
        return {
          added: of('add').map((c) => c.ref).sort(compareRefs), removed: of('remove').map((c) => c.ref).sort(compareRefs),
          renamed: of('ref').map((c) => `${c.from} → ${c.to}`), values: of('value').map((c) => `${c.ref}: ${c.from} → ${c.to}`),
          netChanges: l.changes.filter((c) => /^net-/.test(c.kind)).length,
          ...(l.warnings?.length ? { warnings: l.warnings } : {}),
        };
      });
    },
  },
  {
    name: 'set_outline', kind: 'edit', summary: (i) => `Board outline ${i.width} × ${i.height} mm`,
    description: 'Make the board\'s outline a rectangle (replacing the outline it has), optionally with rounded corners.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['width', 'height'], properties: { width: { type: 'number', exclusiveMinimum: 0, description: 'mm' }, height: { type: 'number', exclusiveMinimum: 0, description: 'mm' }, at: { ...point, description: 'Its top-left corner [x, y] in mm (default: where the outline is now, else 0, 0)' }, corner_radius: { type: 'number', minimum: 0, description: 'mm' } } },
    run(ctx, i) {
      return aiEdit(ctx, `board outline ${i.width} × ${i.height} mm`, (p) => {
        const ob = outlineBounds(p.board.outline || []);
        const a = i.at ? i.at.map(toNm) : ob ? [ob.x0, ob.y0] : [0, 0];
        p.board.outline = rectOutline(a, [a[0] + toNm(i.width), a[1] + toNm(i.height)], toNm(i.corner_radius || 0));
        return { width: i.width, height: i.height, at: ptMm(a) };
      });
    },
  },
  {
    name: 'place_footprint', kind: 'edit', summary: (i) => `Place ${i.ref} on the board`,
    description: 'Move a component\'s footprint on the board: its position (its origin, the middle of most footprints), rotation and side (bottom mirrors it). Locked footprints stay put unless unlocked here.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['ref'], properties: { ref: str('Reference, e.g. J1'), at: point, rot: { type: 'number', description: 'Degrees, anticlockwise' }, side: { type: 'string', enum: ['top', 'bottom'] }, locked: { type: 'boolean' } } },
    run(ctx, i) {
      const { bf: f0 } = bfByRef(project(ctx), i.ref);
      if (f0.locked && i.locked !== false && (i.at || i.rot != null || i.side)) throw new ToolError(`${i.ref} is locked: pass locked: false to move it.`);
      return aiEdit(ctx, `place ${i.ref}`, (p) => {
        const { bf } = bfByRef(p, i.ref);
        if (i.locked != null) bf.locked = i.locked;
        if (i.at) bf.at = i.at.map(toNm);
        if (i.rot != null) bf.rot = normRot(i.rot);
        if (i.side) bf.side = i.side === 'bottom' ? 'B' : 'F';
        return where(p, bf);
      });
    },
  },
  {
    name: 'arrange_footprints', kind: 'edit', summary: (i) => `Arrange ${i.refs ? i.refs.join(', ') : 'the footprints'}${i.edge && i.edge !== 'inside' ? ` on the ${i.edge} edge` : ''}`,
    description: 'Arrange footprints without overlapping: "inside" (default) packs them in rows inside the board outline; an edge (left, right, top, bottom) lines them up along it, just inside, e.g. connectors on the left edge. Without refs it takes every footprint that isn\'t locked. Fine-tune with place_footprint.',
    inputSchema: { type: 'object', additionalProperties: false, properties: { refs: { type: 'array', items: { type: 'string' }, minItems: 1, description: 'References, e.g. ["J1", "J2"]' }, edge: { type: 'string', enum: ['inside', 'left', 'right', 'top', 'bottom'] }, gap: { type: 'number', minimum: 0, description: 'Space between footprints and from the edge, mm (default 1)' } } },
    run(ctx, { refs, edge = 'inside', gap = 1 }) {
      const p0 = project(ctx);
      const ob0 = outlineBounds(p0.board.outline || []);
      if (!ob0) throw new ToolError('The board has no outline yet: set one with set_outline.');
      const pick = (p) => (refs ? refs.map((r) => bfByRef(p, r).bf) : (p.board.footprints || []).filter((f) => f.componentId && !f.locked));
      const chosen = pick(p0);
      if (!chosen.length) throw new ToolError('There are no footprints to arrange: update_board puts the schematic\'s components on the board.');
      const locked = chosen.filter((f) => f.locked).map((f) => p0.components[f.componentId]?.ref);
      if (locked.length) throw new ToolError(`${locked.join(', ')} ${locked.length === 1 ? 'is' : 'are'} locked: unlock with place_footprint (locked: false) first.`);
      return aiEdit(ctx, `arrange ${chosen.length} footprint${chosen.length === 1 ? '' : 's'}`, (p) => {
        const list = pick(p).sort((a, b) => compareRefs(p.components[a.componentId]?.ref || '', p.components[b.componentId]?.ref || ''));
        const ob = outlineBounds(p.board.outline), g = toNm(gap);
        // move a footprint so its box's top-left lands at (x, y)
        const put = (bf, x, y) => { const b = boxOn(p, bf); bf.at = [bf.at[0] + (x - b.x0), bf.at[1] + (y - b.y0)]; };
        let overflow = false;
        if (edge === 'inside') {
          let x = ob.x0 + g, y = ob.y0 + g, row = 0;
          for (const bf of list) {
            const b = boxOn(p, bf), w = b.x1 - b.x0, h = b.y1 - b.y0;
            if (x + w > ob.x1 - g && x > ob.x0 + g) { x = ob.x0 + g; y += row + g; row = 0; }
            put(bf, x, y);
            if (y + h > ob.y1 - g || x + w > ob.x1 - g) overflow = true;
            x += w + g; row = Math.max(row, h);
          }
        } else {
          // along an edge, just inside it: stacked down (left/right) or across (top/bottom), centred
          const along = edge === 'left' || edge === 'right' ? 'y' : 'x';
          const sizes = list.map((bf) => { const b = boxOn(p, bf); return [b.x1 - b.x0, b.y1 - b.y0]; });
          const total = sizes.reduce((s, [w, h]) => s + (along === 'y' ? h : w), 0) + g * (list.length - 1);
          const span = along === 'y' ? ob.y1 - ob.y0 : ob.x1 - ob.x0;
          let pos = (along === 'y' ? ob.y0 : ob.x0) + Math.max(g, (span - total) / 2);
          if (total + 2 * g > span) overflow = true;
          list.forEach((bf, k) => {
            const [w, h] = sizes[k];
            const x = edge === 'left' ? ob.x0 + g : edge === 'right' ? ob.x1 - g - w : pos;
            const y = edge === 'top' ? ob.y0 + g : edge === 'bottom' ? ob.y1 - g - h : pos;
            put(bf, along === 'y' ? x : pos, along === 'y' ? pos : y);
            pos += (along === 'y' ? h : w) + g;
          });
        }
        return { arranged: list.map((bf) => where(p, bf)), ...(overflow ? { warning: 'They don\'t all fit inside the outline: make the board bigger (set_outline) or arrange fewer.' } : {}) };
      });
    },
  },
  {
    name: 'autoroute', kind: 'edit', summary: (i) => `Autoroute ${i.nets ? i.nets.join(', ') : 'the unrouted nets'}`,
    description: 'Route the board\'s unrouted connections (its airwires) automatically, on the outer copper layers, leaving the copper that is there in place. Place the footprints well first: connectors on edges, parts that share many nets close together, short airwires. Nets that join the same parts (a bus) are routed side by side in pin order. Returns what it routed and, for each net it could not, why; move parts, change the outline or route those nets by hand, then run it again. Undo takes the whole run back.',
    inputSchema: { type: 'object', additionalProperties: false, properties: { nets: { type: 'array', items: { type: 'string' }, minItems: 1, description: 'Net names to route (default: every net with airwires)' }, style: { type: 'string', enum: Object.keys(ROUTE_STYLES), description: 'diagonal (default): 45° runs, few vias, as by hand; clean: top layer across, bottom down; compact: shortest' }, time_limit: { type: 'number', minimum: 5, maximum: 600, description: 'Seconds (default 30)' }, plan_corridors: { type: 'boolean', description: 'Plan each bus\'s corridor before routing (experimental; default false)' }, bus_spacing: { type: 'number', minimum: 0, maximum: 5, description: 'Tracks running side by side (a bus), centre to centre, mm (default 0.35; never under the design rules\' minimum)' } } },
    async run(ctx, { nets, style = 'diagonal', time_limit = 30, bus_spacing, plan_corridors = false }) {
      const p0 = project(ctx), fills = ctx.fills?.() || new Map();
      if (!(p0.board.outline || []).length) throw new ToolError('The board has no outline yet: set one with set_outline.');
      const before = ratsnest(p0, p0.board, fills).wires.length;
      if (!before) return { routed: 0, message: 'Nothing to route: there are no airwires.' };
      const opts = { style, timeLimit: time_limit * 1000, corridors: plan_corridors, ...(bus_spacing != null ? { busSpacing: toNm(bus_spacing) } : {}), ...(nets ? { nets } : {}) };
      const res = ctx.autoroute ? await ctx.autoroute(p0, fills, opts) : autoroute(p0, p0.board, { ...opts, fills });
      if (res.tracks.length || res.vias.length) aiEdit(ctx, `autoroute ${res.routed.length} net${res.routed.length === 1 ? '' : 's'}`, (p) => applyAutoroute(p.board, res));
      const after = ratsnest(project(ctx), project(ctx).board, ctx.fills?.() || fills).wires.length;
      return {
        routedNets: res.routed.length, nets: res.stats.nets, tracks: res.tracks.length, vias: res.vias.length,
        airwiresBefore: before, airwiresLeft: after, seconds: Math.round(res.stats.ms / 100) / 10,
        ...(res.failed.length ? { notRouted: res.failed.map((f) => ({ net: f.net, why: f.reason, partlyRouted: f.partial })) } : {}),
      };
    },
  },
];

export { toMm, MM };
