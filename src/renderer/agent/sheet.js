// The Agent's sheet tools (#129): what is where on a Sheet (its paper, the title block, each
// Symbol's box, every Wire, label and no-connect by id) with the problems a picture would show
// (things off the page or on the title block, overlaps, Wires through a part's body, and shorts:
// two Net names joined), a paper size setting, and deleting Wires, labels and no-connects by id so
// the model can fix a short itself. DOM-free.

import { ToolError, aiEdit, toMm, ptMm, capped } from './core.js';
import { symbolBounds, deleteItems } from '../core/schematic.js';
import { paperRect, titleBlockLayout, PAPER_SIZES } from '../core/drawings.js';
import { buildNetlist } from '../core/netlist.js';
import { partOf } from '../core/project.js';
import { unitLetter } from '../core/library.js';
import { SCH_GRID as G } from '../core/units.js';

const project = (ctx) => ctx.project();
const str = (description) => ({ type: 'string', description });

/** The Sheet called `name` (case ignored), or the first. */
export function sheetByName(p, name) {
  if (!name) return p.schematic.sheets[0];
  const s = p.schematic.sheets.find((x) => x.name.toLowerCase() === String(name).trim().toLowerCase());
  if (!s) throw new ToolError(`There's no sheet ${name}. Sheets: ${p.schematic.sheets.map((x) => x.name).join(', ')}.`);
  return s;
}

/**
 * The part of a Sheet's paper to draw on (nm): inside a 10 mm border, and above the title block
 * (the strip it sits in is kept clear across the whole width only where the block is).
 */
export function usableArea(sheet) {
  const r = paperRect(sheet), m = 10 * 1e6;
  return { x0: r.x0 + m, y0: r.y0 + m, x1: r.x1 - m, y1: r.y1 - m, titleBlock: titleBlockLayout(sheet).box };
}

const boxMm = (b) => [toMm(b.x0), toMm(b.y0), toMm(b.x1), toMm(b.y1)];
const overlaps = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const shrink = (b, d) => ({ x0: b.x0 + d, y0: b.y0 + d, x1: b.x1 - d, y1: b.y1 - d });
const inside = (b, r) => b.x0 >= r.x0 && b.y0 >= r.y0 && b.x1 <= r.x1 && b.y1 <= r.y1;

/** A label's box, roughly: its text (about 1 mm a letter) running the way it faces, nm. */
export function labelBox(l) {
  const power = l.style === 'power' || l.style === 'gnd';
  const len = power ? 3 * G : (String(l.net).length * 0.8 + 1.5) * 1e6, h = 0.8 * G;
  const rot = ((l.rot || 0) % 360 + 360) % 360;
  // power and ground symbols point away from the pin; their name sits beyond the symbol
  const dir = (l.style === 'power' ? { 0: [0, -1], 90: [-1, 0], 180: [0, 1], 270: [1, 0] } : l.style === 'gnd' ? { 0: [0, 1], 90: [1, 0], 180: [0, -1], 270: [-1, 0] } : { 0: [1, 0], 90: [0, -1], 180: [-1, 0], 270: [0, 1] })[rot];
  const [x, y] = l.at, e = [x + (dir?.[0] ?? 1) * len, y + (dir?.[1] ?? 0) * len];
  const across = dir && dir[0] === 0 ? [h, 0] : [0, h];
  return { x0: Math.min(x, e[0]) - across[0], y0: Math.min(y, e[1]) - across[1], x1: Math.max(x, e[0]) + across[0], y1: Math.max(y, e[1]) + across[1] };
}

/** Does segment a–b pass through the inside of box `r`? (Liang–Barsky clip.) */
function segThroughBox(a, b, r) {
  let t0 = 0, t1 = 1;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  for (const [p, q] of [[-dx, a[0] - r.x0], [dx, r.x1 - a[0]], [-dy, a[1] - r.y0], [dy, r.y1 - a[1]]]) {
    if (p === 0) { if (q <= 0) return false; continue; }
    const t = q / p;
    if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return t1 - t0 > 1e-9;
}

/** A placed Symbol's name for results: "R1", or "U1A" for one unit of several. */
function symName(p, sym) {
  const c = p.components[sym.componentId];
  if (!c) return '?';
  const part = partOf(p, c);
  if (!part || part.units.length < 2) return c.ref;
  return `${c.ref}${unitLetter(part, sym.unit || 0, { symbol: (id) => p.symbols?.[id]?.symbol })}`;
}

/** What a picture of the Sheet would show is wrong: off the page, overlaps, shorts. */
export function sheetProblems(p, sheet) {
  const out = [];
  const page = paperRect(sheet), area = usableArea(sheet), tb = area.titleBlock;
  const syms = sheet.symbols.map((y) => ({ y, name: symName(p, y), b: symbolBounds(p, y) })).filter((x) => x.b);
  const labels = (sheet.labels || []).filter((l) => !l.bus).map((l) => ({ l, b: labelBox(l) }));
  const place = (what, b) => {
    if (!inside(b, page)) out.push({ problem: 'off-page', what, box: boxMm(b) });
    else if (overlaps(b, tb)) out.push({ problem: 'on-title-block', what, box: boxMm(b) });
  };
  for (const s of syms) place(s.name, s.b);
  for (const { l, b } of labels) place(`label ${l.net} (${l.id})`, b);
  for (const w of sheet.wires) for (const pt of [w.a, w.b]) if (pt[0] < page.x0 || pt[1] < page.y0 || pt[0] > page.x1 || pt[1] > page.y1) { out.push({ problem: 'off-page', what: `wire ${w.id}`, at: ptMm(pt) }); break; }
  for (let i = 0; i < syms.length; i++) for (let j = i + 1; j < syms.length; j++) {
    if (overlaps(shrink(syms[i].b, G / 4), shrink(syms[j].b, G / 4))) out.push({ problem: 'overlap', what: `${syms[i].name} and ${syms[j].name}` });
  }
  for (const { l, b } of labels) {
    for (const s of syms) if (overlaps(b, shrink(s.b, G / 2))) out.push({ problem: 'overlap', what: `label ${l.net} (${l.id}) on ${s.name}` });
  }
  for (let i = 0; i < labels.length; i++) for (let j = i + 1; j < labels.length; j++) {
    const A = labels[i], B = labels[j];
    if (A.l.net.toLowerCase() !== B.l.net.toLowerCase() && overlaps(A.b, B.b)) out.push({ problem: 'overlap', what: `labels ${A.l.net} (${A.l.id}) and ${B.l.net} (${B.l.id})` });
  }
  for (const w of sheet.wires) for (const s of syms) {
    if (segThroughBox(w.a, w.b, shrink(s.b, G / 2))) out.push({ problem: 'wire-through-part', what: `wire ${w.id} crosses ${s.name}'s body` });
  }
  // shorts: one Net with two names; its labels and Wires on this Sheet, to find where it happens
  const labelIds = new Set(labels.map((x) => x.l.id)), wireIds = new Set(sheet.wires.map((w) => w.id));
  for (const n of buildNetlist(p).nets) {
    if (!n.conflict) continue;
    const ls = (n.labels || []).filter((id) => labelIds.has(id));
    if (!ls.length) continue;
    out.push({ problem: 'short', nets: n.conflict, labels: ls, wires: (n.wires || []).filter((id) => wireIds.has(id)), pins: n.pins.map((x) => `${x.ref}.${x.pad ?? x.pinName}`) });
  }
  return out;
}

export const SHEET_TOOLS = [
  {
    name: 'get_sheet', kind: 'read',
    description: 'A sheet as a picture would show it, in mm: its paper size and the area to draw in (inside the border, clear of the title block), each part\'s box, every wire (id, ends), label (id, net, kind, rough box) and no-connect, and the problems: things off the page or on the title block, overlapping parts and labels, wires through a part\'s body, and shorts (two net names joined, with the labels and wires that carry it). Check it after placing and connecting.',
    inputSchema: { type: 'object', additionalProperties: false, properties: { sheet: str('Sheet name (default: the first)'), items: { type: 'boolean', description: 'List every part, wire and label (default true); false for just the paper and problems' } } },
    run(ctx, { sheet: name, items = true }) {
      const p = project(ctx), sheet = sheetByName(p, name), area = usableArea(sheet), page = paperRect(sheet);
      const paper = sheet.paper || { size: 'A4', orientation: 'landscape' };
      const out = {
        sheet: sheet.name,
        paper: { size: paper.size, orientation: paper.orientation, width: toMm(page.x1), height: toMm(page.y1) },
        drawArea: boxMm(area), titleBlock: boxMm(area.titleBlock),
        boxes: '[x0, y0, x1, y1] in mm, +Y down',
      };
      if (items) {
        out.parts = capped(sheet.symbols.map((y) => { const b = symbolBounds(p, y); return { ref: symName(p, y), at: ptMm(y.at), rot: y.rot || 0, box: b ? boxMm(b) : null }; }), 150, 'parts');
        out.wires = capped(sheet.wires.map((w) => ({ id: w.id, a: ptMm(w.a), b: ptMm(w.b) })), 300, 'wires');
        out.labels = capped((sheet.labels || []).filter((l) => !l.bus).map((l) => ({ id: l.id, net: l.net, kind: l.style === 'label' ? (l.scope === 'global' ? 'global' : 'label') : l.style, at: ptMm(l.at), rot: l.rot || 0, box: boxMm(labelBox(l)) })), 300, 'labels');
        out.noConnects = (sheet.noConnects || []).map((n) => ({ id: n.id, at: ptMm(n.at) }));
      }
      out.problems = capped(sheetProblems(p, sheet), 80, 'problems');
      return out;
    },
  },
  {
    name: 'set_paper', kind: 'edit', summary: (i) => `Paper ${i.size}${i.orientation ? ` ${i.orientation}` : ''}`,
    description: 'Set a sheet\'s paper size and orientation, e.g. A3 landscape when the parts don\'t fit on A4.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['size'], properties: { size: { type: 'string', enum: Object.keys(PAPER_SIZES) }, orientation: { type: 'string', enum: ['landscape', 'portrait'] }, sheet: str('Sheet name (default: the first)') } },
    run(ctx, { size, orientation, sheet: name }) {
      sheetByName(project(ctx), name);
      return aiEdit(ctx, `paper ${size}`, (p) => {
        const s = sheetByName(p, name);
        s.paper = { size, orientation: orientation || s.paper?.orientation || 'landscape' };
        const r = paperRect(s);
        return { sheet: s.name, size, orientation: s.paper.orientation, width: toMm(r.x1), height: toMm(r.y1) };
      });
    },
  },
  {
    name: 'delete_schematic_items', kind: 'edit', summary: (i) => `Delete ${i.ids.length} item${i.ids.length === 1 ? '' : 's'}`,
    description: 'Delete wires, labels (net labels, power and ground symbols) and no-connect marks by id (from get_sheet), e.g. to undo a short. To delete a part use delete_component.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['ids'], properties: { ids: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 200, description: 'Ids from get_sheet' } } },
    run(ctx, { ids }) {
      const p0 = project(ctx), known = new Map();
      for (const s of p0.schematic.sheets) {
        for (const w of s.wires) known.set(w.id, 'wire');
        for (const l of s.labels || []) known.set(l.id, 'label');
        for (const n of s.noConnects || []) known.set(n.id, 'no-connect');
        for (const y of s.symbols) known.set(y.id, 'part');
      }
      const missing = ids.filter((id) => !known.has(id)), parts = ids.filter((id) => known.get(id) === 'part');
      if (missing.length) throw new ToolError(`There's nothing with id ${missing.join(', ')}. Use get_sheet for the ids.`);
      if (parts.length) throw new ToolError(`${parts.join(', ')} ${parts.length === 1 ? 'is a part' : 'are parts'}: use delete_component.`);
      return aiEdit(ctx, `delete ${ids.length} item${ids.length === 1 ? '' : 's'}`, (p) => {
        deleteItems(p, ids);
        const count = (k) => ids.filter((id) => known.get(id) === k).length;
        return { deleted: { wires: count('wire'), labels: count('label'), noConnects: count('no-connect') } };
      });
    },
  },
];
