// The Agent's 3D model tools (#129, ADR-0016, #110): read a footprint's model and what fits it, give a
// footprint in the user's library a model (a package generator with its numbers, or shapes: boxes,
// cylinders, extruded outlines and leads onto pads), and bring the project's parts up to date with
// their libraries so placed components show it. Inputs and results in mm, +Y down, z up from the
// board's top surface. DOM-free.

import { ToolError, aiEdit, toMm, toNm } from './core.js';
import { writableLib, NOT_UNDONE } from './library.js';
import { compByRef } from './read.js';
import { GENERATORS3D, MATERIALS, fitFamilies, modelShapes, modelMesh, meshBounds, checkModel, layerBox, padsBox, courtyardBox, shapeMesh, toShapesModel, fitBodyShape, extrudeAxes, roundedOutline } from '../library/models.js';
import { loadHoleKernel } from '../library/holes.js';
import { footprintUsers, bumpPart } from '../core/library.js';
import { footprintOf } from '../core/project.js';
import { isBuiltinLibrary } from '../library/starter.js';
import { libraryUpdates, applyUpdate } from '../core/update.js';

const str = (description) => ({ type: 'string', description });
const low = (s) => String(s || '').trim().toLowerCase();
const MATERIAL_IDS = MATERIALS.map((m) => m[0]);
const boxMm = (b) => (b ? [toMm(b.x0), toMm(b.y0), toMm(b.x1), toMm(b.y1)] : null);
const r3 = (v) => Math.round(v * 1000) / 1000;

// shape fields in nm (converted to and from mm); rot stays in degrees
const NM3 = ['at', 'size', 'from'];
const NM1 = ['r', 'h', 'w', 't', 'radius', 'edgeRadius'];

/** A model's shape in mm, for the model to read. */
function shapeOut(s) {
  const o = { kind: s.kind, ...(s.name ? { name: s.name } : {}), material: s.material };
  if (s.color) o.color = s.color;
  for (const k of NM3) if (s[k]) o[k] = s[k].map(toMm);
  for (const k of NM1) if (s[k] != null) o[k] = toMm(s[k]);
  if (s.rot && s.rot.some(Boolean)) o.rot = s.rot;
  for (const k of ['axis', 'pad', 'style', 'section']) if (s[k] != null) o[k] = s[k];
  if (s.hole) o.hole = true;
  if (s.outline) {
    // corners [a, b], and arcs [a, b, through a, through b] to that corner (#149)
    const pts = [s.outline.start, ...s.outline.steps.map((x) => (x.mid ? [...x.to, ...x.mid] : x.to))];
    const last = pts.at(-1);
    if (pts.length > 1 && last.length === 2 && last[0] === pts[0][0] && last[1] === pts[0][1]) pts.pop(); // it closes itself (an arc back to the start stays)
    o.outline = pts.map((p) => p.map(toMm));
  }
  return o;
}

/** A shape from the model's input (mm) as the Footprint stores it (nm). */
function shapeIn(s, i) {
  if (s.kind === 'extrude' && s.profile) {
    if (s.outline) throw new ToolError(`Shape ${i + 1}: give outline or profile, not both.`);
    const pr = s.profile, r = pr.shape === 'stadium' ? Math.min(...pr.size) / 2 : pr.shape === 'rounded' ? pr.r ?? 0 : 0;
    if (pr.shape === 'rounded' && pr.r == null) throw new ToolError(`Shape ${i + 1}: a rounded profile needs r.`);
    const o = roundedOutline((pr.centre || [0, 0]).map(toNm), pr.size.map(toNm), toNm(r));
    s = { ...s, outline: [o.start, ...o.steps.map((x) => (x.mid ? [...x.to, ...x.mid] : x.to))].map((p) => p.map(toMm)) };
  }
  const need = { box: ['at', 'size'], cylinder: ['at', 'r', 'h'], extrude: ['outline', 'h'], lead: s.snap ? ['pad'] : ['pad', 'from'] }[s.kind];
  const miss = need.filter((k) => s[k] == null);
  if (miss.length) throw new ToolError(`Shape ${i + 1} (${s.kind}) needs ${miss.join(', ')}.`);
  const o = { id: `s${i + 1}`, name: s.name || `${s.kind[0].toUpperCase()}${s.kind.slice(1)} ${i + 1}`, kind: s.kind, material: s.material || (s.kind === 'lead' ? 'tin' : 'plastic-black') };
  if (s.color) o.color = s.color;
  for (const k of NM3) if (s[k]) o[k] = s[k].map(toNm);
  for (const k of NM1) if (s[k] != null) o[k] = toNm(s[k]);
  if (s.rot) o.rot = s.rot;
  if (s.kind === 'cylinder') o.axis = s.axis || 'z';
  if (s.kind === 'extrude') {
    const pts = s.outline.map((p) => p.map(toNm));
    if (pts[0].length !== 2) throw new ToolError(`Shape ${i + 1}: an outline starts at a corner [a, b].`);
    const bad = pts.findIndex((p) => p.length !== 2 && p.length !== 4);
    if (bad >= 0) throw new ToolError(`Shape ${i + 1}: outline point ${bad + 1} has ${pts[bad].length} numbers: a corner is [a, b], an arc [a, b, through a, through b].`);
    const end = pts.at(-1), closed = end[0] === pts[0][0] && end[1] === pts[0][1];
    const steps = pts.slice(1).map((p) => (p.length === 4 ? { to: p.slice(0, 2), mid: p.slice(2) } : { to: p }));
    if (!closed) steps.push({ to: pts[0] });
    o.outline = { start: pts[0], steps };
    if (s.axis && s.axis !== 'z') o.axis = s.axis;
    const k = extrudeAxes(o.axis)[2];
    o.at = [0, 0, 0]; o.at[k] = toNm(s.at?.[k] ?? 0);
  }
  if (s.kind === 'box') {
    if (!o.radius) delete o.radius;
    if (!o.edgeRadius) delete o.edgeRadius;
  } else { delete o.radius; delete o.edgeRadius; }
  if (s.hole) o.hole = true;
  if (s.kind === 'lead') {
    o.pad = String(s.pad);
    o.style = s.style || 'gullwing';
    if (s.section) o.section = s.section;
    o.w ??= toNm(0.4); o.t ??= toNm(0.15);
  }
  return o;
}

/**
 * Leads asked to `snap` start on the nearest body shape (#156): from where they're given (default: over
 * their pad, a third of the way up the body), to the nearest point of that shape's box, or, from
 * inside it, out to its side facing the pad. Shapes in nm, as stored; changes `shapes` in place.
 */
function snapLeads(fp, shapes, snaps) {
  if (!snaps.size) return;
  const bodies = shapes.filter((x) => x.kind !== 'lead' && !x.hole).map((x) => {
    const b = meshBounds([shapeMesh(fp, x)]);
    return b && { s: x, x0: b.min[0] * 1e6, x1: b.max[0] * 1e6, y0: -b.max[1] * 1e6, y1: -b.min[1] * 1e6, z0: b.min[2] * 1e6, z1: b.max[2] * 1e6 };
  }).filter((b) => b && b.z1 - b.z0 > 50000);
  for (const lead of shapes.filter((x) => snaps.has(x))) {
    if (!bodies.length) throw new ToolError(`${lead.name}: there's no body to snap it to.`);
    const pads = (fp.pads || []).filter((p) => p.number === String(lead.pad));
    const pad = pads[0];
    const want = snaps.get(lead);
    const dist = (b, p) => Math.hypot(Math.max(b.x0 - p[0], 0, p[0] - b.x1), Math.max(b.y0 - p[1], 0, p[1] - b.y1), Math.max(b.z0 - p[2], 0, p[2] - b.z1));
    const start = want || (() => { const b = bodies.reduce((a, c) => (dist(c, [pad.at[0], pad.at[1], 0]) < dist(a, [pad.at[0], pad.at[1], 0]) ? c : a)); return [pad.at[0], pad.at[1], b.z0 + (b.z1 - b.z0) / 3]; })();
    const b = bodies.reduce((a, c) => (dist(c, start) < dist(a, start) ? c : a));
    const z = Math.max(b.z0, Math.min(b.z1, start[2]));
    let from;
    if (dist(b, start) > 0) from = [Math.max(b.x0, Math.min(b.x1, start[0])), Math.max(b.y0, Math.min(b.y1, start[1])), z];
    else {
      // inside: out along the way to the pad (or to the nearest side when it's right over the pad)
      let d = [pad.at[0] - start[0], pad.at[1] - start[1]];
      if (Math.hypot(...d) < 1000) { const gaps = [start[0] - b.x0, b.x1 - start[0], start[1] - b.y0, b.y1 - start[1]], k = gaps.indexOf(Math.min(...gaps)); d = [[-1, 0], [1, 0], [0, -1], [0, 1]][k]; }
      const ts = [d[0] > 0 ? (b.x1 - start[0]) / d[0] : d[0] < 0 ? (b.x0 - start[0]) / d[0] : Infinity, d[1] > 0 ? (b.y1 - start[1]) / d[1] : d[1] < 0 ? (b.y0 - start[1]) / d[1] : Infinity];
      const t = Math.min(...ts);
      from = [start[0] + d[0] * t, start[1] + d[1] * t, z];
    }
    lead.from = from.map(Math.round);
  }
}

/** A generator's parameters in mm (lengths) and as they are (choices, colours). */
function paramsOut(gen, params) {
  return Object.fromEntries(gen.fields.filter((f) => params[f.key] != null).map((f) => [f.key, f.kind === 'nm' ? toMm(params[f.key]) : params[f.key]]));
}
/** A generator's fields, for the model: { key: 'mm' | [choices] | 'colour #rrggbb' }. */
const fieldsOut = (gen) => Object.fromEntries(gen.fields.map((f) => [f.key, f.kind === 'nm' ? `mm: ${f.label}` : f.kind === 'choice' ? f.choices.map((c) => c[0]) : `${f.label} (#rrggbb)`]));

/** Load the hole kernel when a model has holes (#149), so its meshes are cut. */
const ready = async (fp, model) => { if (model && model.source !== 'mesh' && modelShapes(fp, model).some((x) => x.hole)) await loadHoleKernel(); };

/** The model's size and problems, for results. */
async function report(fp, model) {
  await ready(fp, model);
  const b = meshBounds(modelMesh(fp, model));
  return {
    ...(b ? { extent: { x: [r3(b.min[0]), r3(b.max[0])], y: [r3(-b.max[1]), r3(-b.min[1])], z: [r3(b.min[2]), r3(b.max[2])] }, height: r3(b.max[2]) } : {}),
    problems: checkModel(fp, model).map((x) => x.text),
  };
}

/**
 * A footprint to read: by a component's reference (its own, as placed in the project), else by name
 * in the user's libraries, the built-in ones, then the project. { fp, where, lib? }.
 */
export function findFootprint(ctx, { ref, footprint, library }) {
  if (ref) {
    const p = ctx.project(), c = compByRef(p, ref), fp = footprintOf(p, c);
    if (!fp) throw new ToolError(`${c.ref} has no footprint.`);
    return { fp, where: `the project (${c.ref})` };
  }
  if (!footprint) throw new ToolError('Give ref or footprint.');
  const libs = ctx.libraries().filter((l) => !library || low(l.id) === low(library) || low(l.name) === low(library));
  libs.sort((a, b) => (isBuiltinLibrary(a) ? 1 : 0) - (isBuiltinLibrary(b) ? 1 : 0));
  for (const lib of libs) for (const [id, f] of Object.entries(lib.footprints || {})) if (low(f.name) === low(footprint)) return { fp: f, id, lib, where: lib.name };
  for (const e of Object.values(ctx.project().footprints || {})) if (low(e.footprint?.name) === low(footprint)) return { fp: e.footprint, where: 'the project' };
  throw new ToolError(`There's no footprint ${footprint}. Use list_footprints.`);
}

/** A footprint in one of the user's Libraries, to change: { lib, id, fp }. */
function usersFootprint(ctx, i) {
  const mine = ctx.libraries().filter((l) => !isBuiltinLibrary(l) && (!i.library || low(l.id) === low(i.library) || low(l.name) === low(i.library)));
  for (const l of mine) for (const [k, f] of Object.entries(l.footprints || {})) if (low(f.name) === low(i.footprint)) return { lib: l, id: k, fp: f };
  const builtin = ctx.libraries().some((l) => isBuiltinLibrary(l) && Object.values(l.footprints || {}).some((f) => low(f.name) === low(i.footprint)));
  throw new ToolError(builtin ? `${i.footprint} is built in and can't be changed: copy it to your library (create_footprint with kind copy), then change the copy's model.` : `None of the user's libraries has a footprint ${i.footprint}. Make one with create_footprint.`);
}

/** Save a changed footprint, bump the parts that use it, and say what's next. */
async function saved(ctx, lib, id) {
  const users = footprintUsers(lib, id);
  for (const part of users) bumpPart(part);
  await ctx.saveLibrary?.(lib);
  const placed = users.length && Object.values(ctx.project().parts || {}).some((pp) => pp.origin?.library === lib.id && users.some((u) => u.id === pp.origin.partId));
  return { usedBy: users.map((u) => u.name), ...(placed ? { next: 'Components in this project use it: run update_from_library to show the new model on the board.' } : {}), note: NOT_UNDONE };
}

/**
 * The box (mesh frame, mm) round the shapes named and pads (pad:3) in `refs`, with a margin, for a
 * close-up (#157). An unknown name is refused with the names there are.
 */
async function frameBox(fp, m, refs) {
  await ready(fp, m);
  const parts = m ? modelMesh(fp, m) : [];
  const named = m && m.source !== 'mesh' ? new Map(modelShapes(fp, m).map((x) => [x.id, x.name || x.kind])) : null;
  const nameOf = (p) => (named ? named.get(p.shapeId) : p.name) || '';
  const pick = [];
  for (const ref of refs) {
    const pn = /^pad\s*:?\s*(.+)$/i.exec(String(ref).trim());
    if (pn) {
      const pads = (fp.pads || []).filter((p) => String(p.number) === pn[1].trim());
      if (!pads.length) throw new ToolError(`frame: ${fp.name} has no pad ${pn[1].trim()}. Its pads: ${[...new Set((fp.pads || []).map((p) => p.number).filter(Boolean))].join(', ')}.`);
      for (const p of pads) {
        const turned = Math.abs((((p.rot || 0) % 180) + 180) % 180 - 90) < 1, [w, h] = (turned ? [p.size[1], p.size[0]] : p.size).map((v) => v / 2e6);
        pick.push({ positions: [p.at[0] / 1e6 - w, -p.at[1] / 1e6 - h, -0.05, p.at[0] / 1e6 + w, -p.at[1] / 1e6 + h, 0.05] });
      }
      continue;
    }
    const hit = parts.filter((p) => low(nameOf(p)) === low(ref));
    if (!hit.length) {
      const names = [...new Set(parts.map(nameOf).filter(Boolean))];
      throw new ToolError(`frame: there's no shape ${ref}.${names.length ? ` The model's shapes: ${names.join(', ')}.` : ' The model has no named shapes.'} Pads go as pad:1.`);
    }
    pick.push(...hit);
  }
  const b = meshBounds(pick);
  const ext = Math.max(...b.max.map((v, k) => v - b.min[k])), e = Math.max(0.25, 0.15 * ext);
  return { min: b.min.map((v) => v - e), max: b.max.map((v) => v + e) };
}

/** Fit the shape called `name` to the fab outline (#155); `find` picks it (default: by name). */
function fitBody(fp, shapes, name, find) {
  const s = find ? find(name) : shapes.find((x) => low(x.name) === low(name));
  if (!s) throw new ToolError(`fit_body: there's no shape ${name}. The shapes: ${shapes.map((x) => x.name || x.kind).join(', ')}.`);
  try { return fitBodyShape(fp, s); } catch (e) { throw new ToolError(`fit_body: ${e.message}`); }
}

const SHAPE = {
  type: 'object', additionalProperties: false, required: ['kind'],
  properties: {
    kind: { type: 'string', enum: ['box', 'cylinder', 'extrude', 'lead'] },
    name: str('What it is: Body, Lens, Tab…'),
    material: { type: 'string', enum: MATERIAL_IDS },
    color: str('material led: its colour, #rrggbb'),
    at: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'box, cylinder: the centre of its base [x, y, z] mm (z up from the board\'s top). extrude: where it starts on its axis (z: its base height; only that coordinate is used)' },
    size: { type: 'array', items: { type: 'number', exclusiveMinimum: 0 }, minItems: 3, maxItems: 3, description: 'box: [x, y, z] mm' },
    rot: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'box, cylinder: degrees about x, y, z, round `at`' },
    r: { type: 'number', exclusiveMinimum: 0, description: 'cylinder: radius mm' },
    h: { type: 'number', exclusiveMinimum: 0, description: 'cylinder, extrude: height (length along its axis) mm' },
    axis: { type: 'string', enum: ['x', 'y', 'z'], description: 'cylinder: the way it points from `at` (default z, up). extrude: the way it rises from at (default z; y for a connector\'s shell seen from its front)' },
    radius: { type: 'number', minimum: 0, description: 'box: round its upright edges (seen from above) to this radius mm' },
    edgeRadius: { type: 'number', minimum: 0, description: 'box: round all its edges to this radius mm' },
    hole: { type: 'boolean', description: 'A cut-out: taken away from the shapes it overlaps (a connector\'s opening, a recess), not drawn itself' },
    outline: { type: 'array', items: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 4 }, minItems: 2, maxItems: 300, description: 'extrude: its outline in mm, in order (it closes itself): corners [a, b], and arcs [a, b, through a, through b] that curve to the corner through the second point. For axis z the points are [x, y]; for y, [x, z]; for x, [y, z]' },
    profile: {
      type: 'object', additionalProperties: false, required: ['shape', 'size'],
      description: 'extrude, instead of outline: a ready-made outline in the same plane as outline',
      properties: {
        shape: { type: 'string', enum: ['rect', 'rounded', 'stadium'], description: 'stadium: round ends (a USB-C opening); rounded: corners rounded to r' },
        size: { type: 'array', items: { type: 'number', exclusiveMinimum: 0 }, minItems: 2, maxItems: 2, description: '[width, height] mm' },
        centre: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: 'Its centre, default [0, 0]' },
        r: { type: 'number', minimum: 0, description: 'rounded: the corners\' radius mm' },
      },
    },
    pad: str('lead: the pad number it ends on'),
    from: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'lead: where it leaves the body [x, y, z] mm' },
    style: { type: 'string', enum: ['gullwing', 'jlead', 'straight', 'flat'], description: 'lead: gullwing (SOIC), jlead (bent under), straight (down through a through-hole pad), flat (along the board)' },
    section: { type: 'string', enum: ['round', 'flat'] },
    w: { type: 'number', exclusiveMinimum: 0, description: 'lead: width (round: diameter) mm, default 0.4' },
    t: { type: 'number', exclusiveMinimum: 0, description: 'lead: thickness mm, default 0.15' },
    snap: { type: 'boolean', description: 'lead: start it on the nearest body shape (from `from`, or over its pad), so it always joins the body' },
  },
};
// a change to one shape: any of its fields, or move it
const CHANGE = {
  type: 'object', additionalProperties: false, required: ['shape'],
  properties: {
    shape: str('The shape\'s name (or #n, its place in the list, when names repeat)'),
    move: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'Move it by [dx, dy, dz] mm (a lead\'s start; an extrusion\'s outline and base)' },
    ...Object.fromEntries(Object.entries(SHAPE.properties).filter(([k]) => k !== 'kind')),
  },
};

export const MODEL_TOOLS = [
  {
    name: 'get_footprint_model', kind: 'read',
    description: 'A footprint\'s 3D model and what to build it from, in mm (x right, y down, z up from the board\'s top): its pads, body outline (fab) and courtyard, its model (a generator and its numbers, or its shapes), the package families that fit it (best first) with their parameters, and the model\'s extent, height and problems. By a component\'s reference, or a footprint name.',
    inputSchema: { type: 'object', additionalProperties: false, properties: { ref: str('A component, e.g. U1: the footprint it has'), footprint: str('A footprint name (from list_footprints)'), library: str('Library id, when the name is in more than one') } },
    async run(ctx, i) {
      const { fp, where, lib } = findFootprint(ctx, i);
      const m = fp.model || null;
      let model = null;
      if (m?.source === 'generated') { const g = GENERATORS3D[m.generator]; model = { source: 'generated', generator: m.generator, params: g ? paramsOut(g, { ...g.defaults(fp), ...m.params }) : m.params }; }
      else if (m?.source === 'shapes') model = { source: 'shapes', shapes: m.shapes.map(shapeOut) };
      else if (m) model = { source: m.source, note: 'An imported mesh: it can be replaced, not edited, here.' };
      const fits = fitFamilies(fp).slice(0, 4);
      return {
        footprint: fp.name, in: where, editable: !!lib && !isBuiltinLibrary(lib),
        pads: (fp.pads || []).filter((p) => p.number).map((p) => `${p.number} [${p.at.map(toMm).join(', ')}] ${p.size.map(toMm).join('×')}${p.drill ? ` drill ${toMm(p.drill)}` : ''}`),
        fab: boxMm(layerBox(fp, 'F.Fab')), courtyard: boxMm(courtyardBox(fp)), padsExtent: boxMm(padsBox(fp)),
        model: model || 'none (shown as a grey box)',
        ...(m && m.source !== 'mesh' ? await report(fp, m) : {}),
        families: Object.fromEntries(fits.map((id) => { const g = GENERATORS3D[id]; return [id, { name: g.name, parameters: fieldsOut(g), defaults: paramsOut(g, g.defaults(fp)) }]; })),
        otherFamilies: Object.keys(GENERATORS3D).filter((id) => !fits.includes(id)),
        materials: MATERIAL_IDS,
      };
    },
  },
  {
    name: 'render_footprint_model', kind: 'read',
    description: 'Look at a footprint\'s 3D model: a picture of it on a piece of board with its pads, from several sides in one image (iso, and square-on top, front and side views with rulers in the footprint\'s mm: x right, y down, z up from the board\'s top). Use it after building or changing a model, to see that the body, leads and marks are where they should be; xray makes the body and every other shape but the leads see-through, to show leads inside a body or shell. For small details, a close-up: frame shapes by name or pads (pad:3), and zoom. Also gives the model\'s problems.',
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: {
        ref: str('A component, e.g. U1: the footprint it has'), footprint: str('A footprint name (from list_footprints)'), library: str('Library id, when the name is in more than one'),
        views: { type: 'array', items: { type: 'string', enum: ['iso', 'top', 'front', 'side', 'bottom'] }, minItems: 1, maxItems: 5, description: 'Which views (default iso, top, front, side)' },
        xray: { type: 'boolean', description: 'Everything but the leads see-through, to show leads inside a body or shell' },
        frame: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 50, description: 'A close-up: the views frame just these shapes (by name) and pads (pad:3), with a margin; the rest stays drawn round them, and the rulers cover the close-up' },
        zoom: { type: 'number', minimum: 1, maximum: 50, description: 'Closer in on the centre of what\'s framed (default 1)' },
        size: { type: 'integer', minimum: 200, maximum: 800, description: 'Each view\'s size in pixels (default 400; up to 800 for one view, 500 for more)' },
      },
    },
    async run(ctx, i) {
      if (!ctx.renderModel) throw new ToolError('Pictures can\'t be made here (there\'s no 3D renderer). Use get_footprint_model\'s extent and problems instead.');
      const { fp, where } = findFootprint(ctx, i);
      const m = fp.model || null;
      const frame = i.frame ? await frameBox(fp, m, i.frame) : null;
      let pic;
      try { pic = await ctx.renderModel(fp, { views: i.views || ['iso', 'top', 'front', 'side'], xray: !!i.xray, frame, zoom: i.zoom || 1, size: i.size || 400 }); } catch (e) { throw new ToolError(`The picture couldn't be made: ${e?.message || e}`); }
      const rg = pic.region;
      return {
        footprint: fp.name, in: where,
        model: m ? m.source : 'none (shown as a grey box the size of its courtyard)',
        views: pic.views.map((v) => v.label), ...(i.xray ? { xray: 'everything but the leads is drawn see-through' } : {}),
        ...((frame || i.zoom > 1) && rg ? { closeUp: { x: [r3(rg.min[0]), r3(rg.max[0])], y: [r3(-rg.max[1]), r3(-rg.min[1])], z: [r3(rg.min[2]), r3(rg.max[2])] } } : {}),
        ...(m && m.source !== 'mesh' ? await report(fp, m) : {}),
        picture: `${pic.width}×${pic.height}, attached. The board is green, pads and metal are silver. Rulers: the footprint's coordinates in mm.`,
        images: [{ mediaType: pic.mediaType, data: pic.data }],
      };
    },
  },
  {
    name: 'set_footprint_model', kind: 'edit', undoable: false,
    summary: (i) => `3D model for ${i.footprint}`,
    description: 'Give a footprint in one of the user\'s libraries a 3D model: a package family (generator) with any numbers changed from its defaults (params, mm), or a model built from shapes (boxes, cylinders, extruded outlines, and leads that run from the body to a pad). Read get_footprint_model first, and use the datasheet\'s package drawing for the sizes. Every part using the footprint changes; placed components show it after update_from_library. Check the problems it reports, and look at it with render_footprint_model.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['footprint'],
      properties: {
        footprint: str('Footprint name in one of the user\'s libraries'),
        library: str('The user\'s library (default: the one that has it)'),
        generator: { type: 'string', enum: Object.keys(GENERATORS3D), description: 'A package family (get_footprint_model lists those that fit)' },
        params: { type: 'object', description: 'generator: numbers to change from its defaults (lengths in mm), choices by id, colours #rrggbb' },
        shapes: { type: 'array', items: SHAPE, minItems: 1, maxItems: 200, description: 'A model made of these shapes (instead of a generator)' },
        remove: { type: 'boolean', description: 'Take its model away (it shows as a grey box)' },
        fit_body: str('With shapes: fit this box (by name) to the body outline on the fab layer, its x/y size and centre (its height stays)'),
      },
    },
    async run(ctx, i) {
      if (i.fit_body && !i.shapes) throw new ToolError('fit_body goes with shapes (or use edit_model_shapes with fit_body to fit a shape of the model it has).');
      const ways = ['generator', 'shapes', 'remove'].filter((k) => i[k] != null && i[k] !== false);
      if (ways.length !== 1) throw new ToolError('Give one of generator (with params), shapes, or remove: true.');
      if (i.params && !i.generator) throw new ToolError('params go with generator.');
      const { lib, id, fp } = usersFootprint(ctx, i);
      let model = null;
      if (i.generator) {
        const g = GENERATORS3D[i.generator], params = g.defaults(fp);
        for (const [k, v] of Object.entries(i.params || {})) {
          const f = g.fields.find((x) => x.key === k);
          if (!f) throw new ToolError(`${i.generator} has no parameter ${k}. Its parameters: ${g.fields.map((x) => x.key).join(', ')}.`);
          if (f.kind === 'nm') { if (typeof v !== 'number' || !(v >= 0)) throw new ToolError(`${k} should be a length in mm.`); params[k] = toNm(v); }
          else if (f.kind === 'choice') { if (!f.choices.some((c) => c[0] === v)) throw new ToolError(`${k} should be one of ${f.choices.map((c) => c[0]).join(', ')}.`); params[k] = v; }
          else { if (!/^#[0-9a-f]{6}$/i.test(String(v))) throw new ToolError(`${k} should be a colour, #rrggbb.`); params[k] = v; }
        }
        model = { source: 'generated', generator: g.id, params };
      } else if (i.shapes) {
        const pads = new Set((fp.pads || []).map((p) => String(p.number)));
        i.shapes.forEach((s, k) => { if (s.kind === 'lead' && !pads.has(String(s.pad))) throw new ToolError(`Shape ${k + 1}: ${fp.name} has no pad ${s.pad}.`); });
        model = { source: 'shapes', shapes: i.shapes.map(shapeIn) };
        if (i.fit_body) fitBody(fp, model.shapes, i.fit_body);
        snapLeads(fp, model.shapes, new Map(model.shapes.map((x, k) => [x, i.shapes[k].snap ? (i.shapes[k].from ? x.from : null) : undefined]).filter(([, v]) => v !== undefined)));
      }
      if (model && fp.model?.placement && model.source === 'shapes') model.placement = fp.model.placement;
      if (model) fp.model = model; else delete fp.model;
      return {
        footprint: fp.name, library: lib.id, model: model ? (model.source === 'generated' ? { generator: model.generator, params: paramsOut(GENERATORS3D[model.generator], model.params) } : { shapes: model.shapes.length }) : 'none',
        ...(model ? await report(fp, model) : {}),
        ...(await saved(ctx, lib, id)),
      };
    },
  },
  {
    name: 'edit_model_shapes', kind: 'edit', undoable: false,
    summary: (i) => `Change the 3D model of ${i.footprint}`,
    description: 'Change some shapes of a footprint\'s 3D model and leave the rest as they are, by shape name (from get_footprint_model): add shapes, change any field of a shape or move it by an offset, rename (change with name), remove. A generated model is turned into its shapes first. A lead with snap: true starts on the nearest body shape. fit_body fits a box to the body outline (fab). Use it instead of set_footprint_model for small changes; check the problems it reports and look with render_footprint_model.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['footprint'],
      properties: {
        footprint: str('Footprint name in one of the user\'s libraries'), library: str('The user\'s library (default: the one that has it)'),
        change: { type: 'array', items: CHANGE, minItems: 1, maxItems: 200, description: 'Changes to shapes, by name, in order' },
        add: { type: 'array', items: SHAPE, minItems: 1, maxItems: 200, description: 'New shapes (as in set_footprint_model)' },
        remove: { type: 'array', items: { type: 'string' }, minItems: 1, description: 'Shapes to take away, by name (or #n)' },
        fit_body: str('Fit this box (by name) to the body outline on the fab layer: its x/y size and centre (its height stays). After the changes.'),
      },
    },
    async run(ctx, i) {
      if (!i.change && !i.add && !i.remove && !i.fit_body) throw new ToolError('Give change, add, remove or fit_body.');
      const { lib, id, fp } = usersFootprint(ctx, i);
      const m = fp.model;
      if (!m || m.source === 'mesh') throw new ToolError(m ? `${fp.name}'s model is an imported mesh: it has no shapes to change. Replace it with set_footprint_model.` : `${fp.name} has no model yet: make one with set_footprint_model.`);
      const converted = m.source === 'generated';
      const model = converted ? toShapesModel(fp, m) : structuredClone(m);
      if (m.placement && !model.placement) model.placement = structuredClone(m.placement);
      const shapes = model.shapes;
      const names = () => shapes.map((x, k) => `${x.name || x.kind} (#${k + 1})`).join(', ');
      const find = (ref) => {
        const n = /^#(\d+)$/.exec(String(ref).trim());
        if (n) { const x = shapes[+n[1] - 1]; if (!x) throw new ToolError(`There's no shape #${n[1]}: the model has ${shapes.length}.`); return x; }
        const hit = shapes.filter((x) => low(x.name) === low(ref));
        if (hit.length > 1) throw new ToolError(`${hit.length} shapes are called ${ref}: say which by its place, ${hit.map((x) => `#${shapes.indexOf(x) + 1}`).join(' or ')}.`);
        if (!hit.length) throw new ToolError(`There's no shape ${ref}. The model's shapes: ${names()}.`);
        return hit[0];
      };
      const pads = new Set((fp.pads || []).map((p) => String(p.number)));
      const snaps = new Map();
      const counter = { n: shapes.length };
      const fresh = (x) => { do counter.n++; while (shapes.some((y) => y.id === `s${counter.n}`)); x.id = `s${counter.n}`; return x; };
      const changed = [], removed = [], added = [];
      for (const [k, c] of (i.change || []).entries()) {
        const old = find(c.shape), at = shapes.indexOf(old);
        const { shape: _s, move, ...fields } = c; void _s;
        if (fields.kind) throw new ToolError(`Change ${k + 1}: a shape's kind can't change; remove it and add another.`);
        const o = { ...shapeOut(old), ...fields };
        if (fields.profile && !fields.outline) delete o.outline; // a new outline from the profile
        if (move) {
          if (old.kind === 'lead') o.from = (o.from || [0, 0, 0]).map((v, j) => v + move[j]);
          else if (old.kind === 'extrude') {
            const [iu, iv, iw] = extrudeAxes(o.axis), sh = (p) => [p[0] + move[iu], p[1] + move[iv], ...(p.length === 4 ? [p[2] + move[iu], p[3] + move[iv]] : [])];
            if (o.profile) o.profile = { ...o.profile, centre: sh(o.profile.centre || [0, 0]) }; else o.outline = o.outline.map(sh);
            o.at = [0, 0, 0]; o.at[iw] = (shapeOut(old).at?.[iw] ?? 0) + move[iw];
          }
          else o.at = o.at.map((v, j) => v + move[j]);
        }
        if (old.kind === 'lead' && !pads.has(String(o.pad))) throw new ToolError(`Change ${k + 1}: ${fp.name} has no pad ${o.pad}.`);
        if (fields.name && shapes.some((x) => x !== old && low(x.name) === low(fields.name))) throw new ToolError(`Change ${k + 1}: there's a shape called ${fields.name} already.`);
        const nu = { ...shapeIn(o, at), id: old.id };
        shapes[at] = nu;
        if (c.snap && nu.kind === 'lead') snaps.set(nu, nu.from);
        changed.push(nu.name);
      }
      for (const ref of i.remove || []) { const x = find(ref); shapes.splice(shapes.indexOf(x), 1); removed.push(x.name || x.kind); }
      for (const [k, a] of (i.add || []).entries()) {
        if (a.kind === 'lead' && !pads.has(String(a.pad))) throw new ToolError(`Added shape ${k + 1}: ${fp.name} has no pad ${a.pad}.`);
        if (a.name && shapes.some((x) => low(x.name) === low(a.name))) throw new ToolError(`Added shape ${k + 1}: there's a shape called ${a.name} already.`);
        const x = fresh(shapeIn(a, shapes.length));
        shapes.push(x);
        if (a.snap) snaps.set(x, a.from ? x.from : null);
        added.push(x.name);
      }
      if (i.fit_body) { const x = fitBody(fp, shapes, i.fit_body, find); if (!changed.includes(x.name)) changed.push(x.name); }
      if (!shapes.length) throw new ToolError('That would leave no shapes: use set_footprint_model with remove: true to take the model away.');
      snapLeads(fp, shapes, snaps);
      fp.model = model;
      return {
        footprint: fp.name, library: lib.id,
        ...(converted ? { converted: `The generated ${m.generator} model is now its ${shapes.length} shapes.` } : {}),
        ...(changed.length ? { changed } : {}), ...(added.length ? { added } : {}), ...(removed.length ? { removed } : {}),
        ...(snaps.size ? { snapped: [...snaps.keys()].map((x) => `${x.name} from [${x.from.map(toMm).join(', ')}]`) } : {}),
        shapes: shapes.map((x, k) => `#${k + 1} ${x.name || x.kind} (${x.kind})`),
        ...(await report(fp, model)),
        ...(await saved(ctx, lib, id)),
      };
    },
  },
  {
    name: 'update_from_library', kind: 'edit', summary: (i) => `Update ${i.parts ? i.parts.join(', ') : 'parts'} from their libraries`,
    description: 'Bring the project\'s parts up to date with their libraries (the project keeps its own copies): after changing a part, a footprint or its 3D model in a library. Without parts, every part with a newer library version. Pins that moved can leave wire ends where they were: check run_erc after.',
    inputSchema: { type: 'object', additionalProperties: false, properties: { parts: { type: 'array', items: { type: 'string' }, minItems: 1, description: 'Part names (default: all that are newer)' } } },
    run(ctx, { parts }) {
      const list = libraryUpdates(ctx.project(), ctx.libraries()).filter((u) => u.state === 'newer' && (!parts || parts.some((n) => low(n) === low(u.part.name))));
      if (!list.length) return { updated: [], note: parts ? `None of ${parts.join(', ')} has a newer library version.` : 'Every part is the same as in its library.' };
      return aiEdit(ctx, `update ${list.length === 1 ? list[0].part.name : `${list.length} parts`} from library`, (p) => {
        let dangling = 0;
        for (const u of list) dangling += applyUpdate(p, u.key, u.lib).dangling;
        return { updated: list.map((u) => ({ part: u.part.name, changes: u.changes })), ...(dangling ? { warning: `${dangling} wire end${dangling === 1 ? ' is' : 's are'} left where a pin was: run run_erc.` } : {}) };
      });
    },
  },
];
