// The Agent's 3D model tools (#129, ADR-0016, #110): read a footprint's model and what fits it, give a
// footprint in the user's library a model (a package generator with its numbers, or shapes: boxes,
// cylinders, extruded outlines and leads onto pads), and bring the project's parts up to date with
// their libraries so placed components show it. Inputs and results in mm, +Y down, z up from the
// board's top surface. DOM-free.

import { ToolError, aiEdit, toMm, toNm } from './core.js';
import { writableLib, NOT_UNDONE } from './library.js';
import { compByRef } from './read.js';
import { GENERATORS3D, MATERIALS, fitFamilies, modelShapes, modelMesh, meshBounds, checkModel, layerBox, padsBox, courtyardBox } from '../library/models.js';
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
const NM1 = ['r', 'h', 'w', 't'];

/** A model's shape in mm, for the model to read. */
function shapeOut(s) {
  const o = { kind: s.kind, ...(s.name ? { name: s.name } : {}), material: s.material };
  if (s.color) o.color = s.color;
  for (const k of NM3) if (s[k]) o[k] = s[k].map(toMm);
  for (const k of NM1) if (s[k] != null) o[k] = toMm(s[k]);
  if (s.rot && s.rot.some(Boolean)) o.rot = s.rot;
  for (const k of ['axis', 'pad', 'style', 'section']) if (s[k] != null) o[k] = s[k];
  if (s.outline) {
    const pts = [s.outline.start, ...s.outline.steps.map((x) => x.to)];
    if (pts.length > 1 && pts.at(-1)[0] === pts[0][0] && pts.at(-1)[1] === pts[0][1]) pts.pop(); // it closes itself
    o.outline = pts.map((p) => p.map(toMm));
  }
  return o;
}

/** A shape from the model's input (mm) as the Footprint stores it (nm). */
function shapeIn(s, i) {
  const need = { box: ['at', 'size'], cylinder: ['at', 'r', 'h'], extrude: ['outline', 'h'], lead: ['pad', 'from'] }[s.kind];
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
    o.outline = { start: pts[0], steps: [...pts.slice(1), pts[0]].map((to) => ({ to })) };
    o.at = [0, 0, toNm(s.at?.[2] ?? 0)];
  }
  if (s.kind === 'lead') {
    o.pad = String(s.pad);
    o.style = s.style || 'gullwing';
    if (s.section) o.section = s.section;
    o.w ??= toNm(0.4); o.t ??= toNm(0.15);
  }
  return o;
}

/** A generator's parameters in mm (lengths) and as they are (choices, colours). */
function paramsOut(gen, params) {
  return Object.fromEntries(gen.fields.filter((f) => params[f.key] != null).map((f) => [f.key, f.kind === 'nm' ? toMm(params[f.key]) : params[f.key]]));
}
/** A generator's fields, for the model: { key: 'mm' | [choices] | 'colour #rrggbb' }. */
const fieldsOut = (gen) => Object.fromEntries(gen.fields.map((f) => [f.key, f.kind === 'nm' ? `mm: ${f.label}` : f.kind === 'choice' ? f.choices.map((c) => c[0]) : `${f.label} (#rrggbb)`]));

/** The model's size and problems, for results. */
function report(fp, model) {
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

const SHAPE = {
  type: 'object', additionalProperties: false, required: ['kind'],
  properties: {
    kind: { type: 'string', enum: ['box', 'cylinder', 'extrude', 'lead'] },
    name: str('What it is: Body, Lens, Tab…'),
    material: { type: 'string', enum: MATERIAL_IDS },
    color: str('material led: its colour, #rrggbb'),
    at: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'box, cylinder: the centre of its base [x, y, z] mm (z up from the board\'s top). extrude: only z (its base height) is used' },
    size: { type: 'array', items: { type: 'number', exclusiveMinimum: 0 }, minItems: 3, maxItems: 3, description: 'box: [x, y, z] mm' },
    rot: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'box, cylinder: degrees about x, y, z, round `at`' },
    r: { type: 'number', exclusiveMinimum: 0, description: 'cylinder: radius mm' },
    h: { type: 'number', exclusiveMinimum: 0, description: 'cylinder, extrude: height (length along its axis) mm' },
    axis: { type: 'string', enum: ['x', 'y', 'z'], description: 'cylinder: the way it points from `at` (default z, up)' },
    outline: { type: 'array', items: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 }, minItems: 3, maxItems: 200, description: 'extrude: its outline\'s corners [x, y] mm, in order (it closes itself)' },
    pad: str('lead: the pad number it ends on'),
    from: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'lead: where it leaves the body [x, y, z] mm' },
    style: { type: 'string', enum: ['gullwing', 'jlead', 'straight', 'flat'], description: 'lead: gullwing (SOIC), jlead (bent under), straight (down through a through-hole pad), flat (along the board)' },
    section: { type: 'string', enum: ['round', 'flat'] },
    w: { type: 'number', exclusiveMinimum: 0, description: 'lead: width (round: diameter) mm, default 0.4' },
    t: { type: 'number', exclusiveMinimum: 0, description: 'lead: thickness mm, default 0.15' },
  },
};

export const MODEL_TOOLS = [
  {
    name: 'get_footprint_model', kind: 'read',
    description: 'A footprint\'s 3D model and what to build it from, in mm (x right, y down, z up from the board\'s top): its pads, body outline (fab) and courtyard, its model (a generator and its numbers, or its shapes), the package families that fit it (best first) with their parameters, and the model\'s extent, height and problems. By a component\'s reference, or a footprint name.',
    inputSchema: { type: 'object', additionalProperties: false, properties: { ref: str('A component, e.g. U1: the footprint it has'), footprint: str('A footprint name (from list_footprints)'), library: str('Library id, when the name is in more than one') } },
    run(ctx, i) {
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
        ...(m && m.source !== 'mesh' ? report(fp, m) : {}),
        families: Object.fromEntries(fits.map((id) => { const g = GENERATORS3D[id]; return [id, { name: g.name, parameters: fieldsOut(g), defaults: paramsOut(g, g.defaults(fp)) }]; })),
        otherFamilies: Object.keys(GENERATORS3D).filter((id) => !fits.includes(id)),
        materials: MATERIAL_IDS,
      };
    },
  },
  {
    name: 'render_footprint_model', kind: 'read',
    description: 'Look at a footprint\'s 3D model: a picture of it on a piece of board with its pads, from several sides in one image (iso, and square-on top, front and side views with rulers in the footprint\'s mm: x right, y down, z up from the board\'s top). Use it after building or changing a model, to see that the body, leads and marks are where they should be; xray makes the body and every other shape but the leads see-through, to show leads inside a body or shell. Also gives the model\'s problems.',
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: {
        ref: str('A component, e.g. U1: the footprint it has'), footprint: str('A footprint name (from list_footprints)'), library: str('Library id, when the name is in more than one'),
        views: { type: 'array', items: { type: 'string', enum: ['iso', 'top', 'front', 'side', 'bottom'] }, minItems: 1, maxItems: 5, description: 'Which views (default iso, top, front, side)' },
        xray: { type: 'boolean', description: 'Everything but the leads see-through, to show leads inside a body or shell' },
      },
    },
    async run(ctx, i) {
      if (!ctx.renderModel) throw new ToolError('Pictures can\'t be made here (there\'s no 3D renderer). Use get_footprint_model\'s extent and problems instead.');
      const { fp, where } = findFootprint(ctx, i);
      const m = fp.model || null;
      let pic;
      try { pic = await ctx.renderModel(fp, { views: i.views || ['iso', 'top', 'front', 'side'], xray: !!i.xray }); } catch (e) { throw new ToolError(`The picture couldn't be made: ${e?.message || e}`); }
      return {
        footprint: fp.name, in: where,
        model: m ? m.source : 'none (shown as a grey box the size of its courtyard)',
        views: pic.views.map((v) => v.label), ...(i.xray ? { xray: 'everything but the leads is drawn see-through' } : {}),
        ...(m && m.source !== 'mesh' ? report(fp, m) : {}),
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
      },
    },
    async run(ctx, i) {
      const ways = ['generator', 'shapes', 'remove'].filter((k) => i[k] != null && i[k] !== false);
      if (ways.length !== 1) throw new ToolError('Give one of generator (with params), shapes, or remove: true.');
      if (i.params && !i.generator) throw new ToolError('params go with generator.');
      const mine = ctx.libraries().filter((l) => !isBuiltinLibrary(l) && (!i.library || low(l.id) === low(i.library) || low(l.name) === low(i.library)));
      let lib = null, id = null;
      for (const l of mine) for (const [k, f] of Object.entries(l.footprints || {})) if (!lib && low(f.name) === low(i.footprint)) { lib = l; id = k; }
      if (!lib) {
        const builtin = ctx.libraries().some((l) => isBuiltinLibrary(l) && Object.values(l.footprints || {}).some((f) => low(f.name) === low(i.footprint)));
        throw new ToolError(builtin ? `${i.footprint} is built in and can't be changed (its model is generated already). To give a part another model, make your own footprint with create_footprint and set its model.` : `None of the user's libraries has a footprint ${i.footprint}. Make one with create_footprint.`);
      }
      const fp = lib.footprints[id];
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
      }
      if (model && fp.model?.placement && model.source === 'shapes') model.placement = fp.model.placement;
      if (model) fp.model = model; else delete fp.model;
      const users = footprintUsers(lib, id);
      for (const part of users) bumpPart(part);
      await ctx.saveLibrary?.(lib);
      const placed = users.length && Object.values(ctx.project().parts || {}).some((pp) => pp.origin?.library === lib.id && users.some((u) => u.id === pp.origin.partId));
      return {
        footprint: fp.name, library: lib.id, model: model ? (model.source === 'generated' ? { generator: model.generator, params: paramsOut(GENERATORS3D[model.generator], model.params) } : { shapes: model.shapes.length }) : 'none',
        ...(model ? report(fp, model) : {}),
        usedBy: users.map((u) => u.name),
        ...(placed ? { next: 'Components in this project use it: run update_from_library to show the new model on the board.' } : {}),
        note: NOT_UNDONE,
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
