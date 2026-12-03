// The Footprint editor's 3D view and Model card (#110 M2, M5, M7): the toolbar's 2D | 3D switch shows
// the Footprint on a piece of board, with its 3D model (or a grey box when it has none). The Model
// card picks how the model is made: Generated (a package family and its numbers) or Shapes (boxes,
// cylinders, extrusions and leads, each with its own numbers), its placement, and its problems.
// Every change goes through the editor's undo history, and is saved with the Footprint.
// Import model… takes a DabbleCAD design, 3MF, GLB or STL as an Imported mesh; Export to DabbleCAD…
// writes the model (with the board and pads for reference) as a .dabble design.
import { h, button, popupMenu, toast } from '../ui/dom.js';
import { platform } from '../platform.js';
import { readModelFile } from '../io/mesh3d.js';
import { footprintDabble } from '../io/dabble.js';
import { mm } from '../core/units.js';
import { createViewer3d } from '../view/viewer3d.js';
import { GENERATORS3D, MATERIALS, fitFamilies, generatedModel, modelShapes, toShapesModel, newShape, modelMesh, meshBounds, placeholderMesh, footprintBoardMesh, checkModel, isMetal, leadSection, meshModel, meshStats, courtyardBox, padsBox, holeMeshes, extrudeAxes, roundedOutline } from '../library/models.js';
import { holeKernel, onHoleKernel } from '../library/holes.js';
import { stripLabel, stripSep, stripButton } from '../ui/contextStrip.js';

const fmt = (nm) => String(+((nm || 0) / 1e6).toFixed(4));
const KINDS = [['box', 'Box', 'lrect'], ['cylinder', 'Cylinder', 'lellipse'], ['extrude', 'Extrusion', 'pad'], ['lead', 'Lead', 'arc']];
const KIND_NAME = Object.fromEntries(KINDS.map(([k, t]) => [k, t]));
const PRESETS = [['iso', 'Iso', 'Look from the front left, above'], ['top', 'Top', 'Look down on it'], ['bottom', 'Bottom', 'Look up from under the board'], ['front', 'Front', 'Look from the front'], ['side', 'Side', 'Look from the right']];

export class FootprintModel {
  constructor(editor) {
    this.ed = editor;
    this.on = false;      // the 3D view is showing
    this.viewer = null;
    this.host = null;
    this.sel = null;      // the selected shape's id
    this._framed = false; // the camera has been framed on this Footprint
  }

  get draft() { return this.ed.draft; }
  get model() { return this.draft?.model || null; }
  get editable() { return this.model?.source === 'shapes'; }

  /** The 3D view's element, over the 2D canvas (under the cards and toolbars). */
  attach(ws) {
    this.host = h('div', { class: 'viewer3d-host', hidden: true, 'aria-label': 'Footprint in 3D' });
    ws.view.canvas.after(this.host);
  }

  /** Show the 3D view (or go back to 2D). */
  async show(on) {
    this.on = !!on;
    this.sync();
    if (this.on) {
      if (!this.viewer) {
        this._making ||= createViewer3d(this.host, { background: this._bg(), onPick: (key) => this.pick(key) });
        try { this.viewer = await this._making; } catch (e) {
          // no WebGL (switched off, or an old graphics driver): say so, and the Model card still works
          this._making = null;
          this.error = String(e?.message || e);
          this.host.replaceChildren(h('div', { class: 'viewer3d-error' }, h('strong', {}, 'The 3D view can\'t start here'), h('p', {}, `It needs WebGL, which this window doesn't have (${this.error}). The Model card still edits the model.`)));
        }
      }
      this.ed.cards?.card('model')?.toggle(true);
      this.update();
    }
    this.ed.refresh();
  }

  /** Hide or show the 3D view's element for the editor's state (the Library may be on Symbols). */
  sync() { if (this.host) this.host.hidden = !(this.on && this.ed.active); }

  _bg() { return this.ed.app.canvasColors('board').background || '#14161b'; }

  /** Rebuild what the viewer shows from the draft. */
  update() {
    this.sync();
    const v = this.viewer, d = this.draft;
    if (!v || !this.on) return;
    v.setBackground(this._bg());
    if (!d) { v.setParts([]); return; }
    if (this.sel && !modelShapes(d, this.model).some((s) => s.id === this.sel)) this.sel = null;
    // holes show as see-through ghosts, to see and pick them (#149); they cut once the kernel is in
    const parts = this.model ? [...modelMesh(d, this.model), ...holeMeshes(d, this.model)] : [placeholderMesh(d)];
    if (!holeKernel() && parts.some((p) => p.hole)) this._holes ||= onHoleKernel(() => this.update());
    v.setParts([...footprintBoardMesh(d), ...parts.map((p) => ({ key: p.shapeId ? `shape:${p.shapeId}` : null, positions: p.positions, normals: p.normals, color: p.color, clear: p.clear, metal: isMetal(p.material), opacity: p.hole ? 0.25 : p.shapeId ? undefined : 0.6 }))]);
    v.setHighlight(this.sel ? `shape:${this.sel}` : null);
    if (!this._framed) { this._framed = true; v.view('iso'); this.ed._updateStrip(); }
  }

  /** A new Footprint was opened: frame it afresh. */
  reset() { this.sel = null; this._framed = false; }

  pick(key) {
    this.sel = key?.startsWith('shape:') ? key.slice(6) : null;
    this.ed.refresh();
  }

  select(id) { this.sel = id; this.ed.refresh(); }

  edit(label, fn) { return this.ed.edit(label, (d) => { fn(d); }); }

  /** Change the model (making one if there's none). */
  setModel(label, fn) { this.edit(label, (d) => { d.model = fn(d.model ? structuredClone(d.model) : null, d); if (!d.model) delete d.model; }); }

  /** Change the selected shape of a shapes model. */
  setShape(id, label, fn) { this.edit(label, (d) => { const s = d.model?.shapes?.find((x) => x.id === id); if (s) fn(s, d); }); }

  addShape(kind) {
    let id = null;
    this.setModel(`Add ${KIND_NAME[kind].toLowerCase()}`, (m, d) => {
      const s = newShape(d, kind);
      id = s.id;
      // a box or cylinder goes on top of what's there, so it can be seen (and then moved)
      const top = meshBounds(modelMesh(d, m))?.max[2];
      if (top > 0 && (kind === 'box' || kind === 'cylinder')) s.at = [s.at[0], s.at[1], mm(+top.toFixed(3))];
      const model = m?.source === 'shapes' ? m : { source: 'shapes', shapes: [], ...(m?.placement ? { placement: m.placement } : {}) };
      model.shapes.push(s);
      return model;
    });
    this.select(id);
  }

  duplicate() {
    if (!this.editable || !this.sel) return;
    const s = this.model.shapes.find((x) => x.id === this.sel);
    if (!s) return;
    const copy = { ...structuredClone(s), id: newShape(this.draft, 'box').id, name: `${s.name || KIND_NAME[s.kind]} copy` };
    if (copy.at) copy.at = [copy.at[0] + mm(0.5), copy.at[1], copy.at[2]];
    this.setModel('Duplicate shape', (m) => { m.shapes.splice(m.shapes.findIndex((x) => x.id === s.id) + 1, 0, copy); return m; });
    this.select(copy.id);
  }

  remove() {
    if (!this.editable || !this.sel) return false;
    const id = this.sel;
    this.sel = null;
    this.setModel('Delete shape', (m) => { m.shapes = m.shapes.filter((x) => x.id !== id); return m; });
    return true;
  }

  convert() {
    if (this.model?.source !== 'generated') return;
    this.setModel('Convert to shapes', (m, d) => toShapesModel(d, m));
  }

  /** Keys while the 3D view shows: Del deletes the shape, Esc drops the selection, Home frames it. */
  onKey(e) {
    if (e.key === 'Escape') { if (this.sel) { this.select(null); } return true; }
    if (e.key === 'Delete' || e.key === 'Backspace') return this.remove();
    if (e.key === 'Home' || e.key.toLowerCase() === 'f') { this.viewer?.fit(); this.ed._updateStrip(); return true; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { this.duplicate(); return true; }
    return false;
  }

  hint() {
    if (!this.draft) return 'Pick a footprint on the left.';
    if (!this.model) return '3D: no model yet, the grey box stands in · the Model card makes one (Generated or Shapes) · drag to turn, right-drag to pan, wheel to zoom';
    return `3D: drag to turn · right or middle drag to pan · wheel to zoom · click a shape to select it${this.editable ? ' · Del deletes it' : ''} · Home frames it`;
  }

  /** The context strip in 3D: the view presets, and the selected shape. */
  strip(s) {
    const shape = this.sel && modelShapes(this.draft, this.model).find((x) => x.id === this.sel);
    s.show(`3d|${this.sel}|${this.editable}|${this.viewer?.preset}`, () => [stripLabel('3D', 'cube'), stripSep(),
      ...PRESETS.map(([id, t, title]) => stripButton({ label: t, title, active: this.viewer?.preset === id, onClick: () => { this.viewer?.view(id); this.ed._updateStrip(); } })),
      stripButton({ icon: 'fit', title: 'Frame it (Home)', onClick: () => this.viewer?.fit() }),
      ...(shape ? [stripSep(), stripLabel(shape.name || KIND_NAME[shape.kind], 'select'),
        this.editable ? stripButton({ icon: 'copy', title: 'Duplicate (Ctrl+D)', onClick: () => this.duplicate() }) : null,
        this.editable ? stripButton({ icon: 'trash', title: 'Delete (Del)', danger: true, onClick: () => this.remove() }) : null] : [])]);
  }

  // ---------------------------------------------------------------- the Model card

  render(el) {
    if (!el) return;
    const d = this.draft, m = this.model;
    if (!d) { el.replaceChildren(h('p', { class: 'side-note' }, 'Nothing open.')); return; }
    const rows = [];
    const source = select('Source', m?.source || 'none', [['none', 'None (a grey box)'], ['generated', 'Generated (a package family)'], ['shapes', 'Shapes (boxes, cylinders, leads…)'], ...(m?.source === 'mesh' ? [['mesh', 'Imported mesh']] : [])], (v) => {
      if (v === 'none') this.setModel('Remove model', () => null);
      else if (v === 'generated') this.setModel('Generated model', (old, x) => ({ ...generatedModel(x), ...(old?.placement ? { placement: old.placement } : {}) }));
      else if (v === 'shapes') this.setModel('Shapes model', (old, x) => (old?.source === 'generated' ? toShapesModel(x, old) : { source: 'shapes', shapes: [newShape(x, 'box')], ...(old?.placement ? { placement: old.placement } : {}) }));
    });
    rows.push(source);
    if (!m) rows.push(h('p', { class: 'side-note' }, 'No 3D model: the Board\'s 3D view shows a grey box the size of the courtyard. Generated fits a standard package to the pads; Shapes builds one from boxes, cylinders, extrusions and leads.'));
    if (m?.source === 'generated') rows.push(...this._generated(d, m));
    if (m?.source === 'shapes') rows.push(...this._shapes(d, m));
    if (m?.source === 'mesh') rows.push(...this._mesh(d, m));
    if (m) rows.push(...this._placement(m));
    rows.push(h('div', { class: 'model-actions model-files' },
      button({ label: 'Import model…', icon: 'import', cls: 'btn-outline btn-xs', title: 'Use a 3D model from a file as this footprint\'s model: a DabbleCAD design (.dabble), 3MF, GLB or STL', disabled: !!this.ed.readOnly, onClick: () => this.importModel() }),
      button({ label: 'Export to DabbleCAD…', icon: 'export', cls: 'btn-outline btn-xs', title: 'Save this model as a DabbleCAD design (.dabble), with the board and pads under it for reference, to change it in DabbleCAD and import it back', onClick: () => this.exportDabble() })));
    const problems = checkModel(d, m);
    if (problems.length) rows.push(h('div', { class: 'lib-warnings model-problems' }, ...problems.map((p) => h('div', { class: p.shapeId ? 'model-problem' : '', title: 'Select the shape', onClick: () => p.shapeId && this.select(p.shapeId) }, p.text))));
    el.replaceChildren(...rows);
  }

  _generated(d, m) {
    const fits = fitFamilies(d), all = Object.values(GENERATORS3D);
    const order = [...fits.map((id) => GENERATORS3D[id]).filter(Boolean), ...all.filter((g) => !fits.includes(g.id))];
    const g = GENERATORS3D[m.generator] || all[0];
    const params = { ...g.defaults(d), ...(m.params || {}) };
    const setParam = (key, v) => this.setModel(`Model ${key}`, (x) => { x.params = { ...params, [key]: v }; return x; });
    const fields = g.fields.map((f) => {
      if (f.kind === 'choice') return select(f.label, params[f.key], f.choices, (v) => setParam(f.key, v));
      if (f.kind === 'color') {
        if (params.part && params.part !== 'led' && f.key === 'color') return null;
        return colorRow(f.label, params[f.key] || '#ff3030', (v) => setParam(f.key, v));
      }
      return num(f.label, fmt(params[f.key]), (v) => setParam(f.key, mm(Math.max(0, v))));
    });
    return [
      select('Family', g.id, order.map((x) => [x.id, fits.includes(x.id) ? x.name : `${x.name} (doesn't fit the pads)`]), (v) => this.setModel('Model family', (x, dd) => ({ ...generatedModel(dd, v), ...(x.placement ? { placement: x.placement } : {}) }))),
      ...fields.filter(Boolean),
      h('div', { class: 'model-actions' },
        button({ label: 'Reset to the pads', icon: 'undo', cls: 'btn-outline btn-xs', title: 'Measure the numbers again from the pads and the name', onClick: () => this.setModel('Reset model', (x, dd) => { x.params = g.defaults(dd); return x; }) }),
        button({ label: 'Convert to shapes', icon: 'wand', cls: 'btn-outline btn-xs', title: 'Keep this model as its shapes, to change them one by one (the family\'s numbers no longer apply)', onClick: () => this.convert() })),
      h('p', { class: 'side-note' }, 'Click a part in the view to see which shape it is. Convert to shapes to change shapes one by one.'),
    ];
  }

  _shapes(d, m) {
    const list = h('div', { class: 'model-shapes', role: 'listbox', 'aria-label': 'Shapes' }, ...m.shapes.map((s) => h('button', {
      class: 'lib-row lib-part-row model-shape' + (s.id === this.sel ? ' on' : ''), type: 'button', role: 'option', 'aria-selected': String(s.id === this.sel), dataset: { shape: s.id },
      onClick: () => this.select(s.id === this.sel ? null : s.id),
    }, h('span', { class: 'swatch', style: { background: MATERIALS.find((x) => x[0] === s.material)?.[2] || '#888' } }), h('span', { class: 'lib-part-name' }, s.name || KIND_NAME[s.kind]), h('span', { class: 'lib-ver' }, s.hole ? `${KIND_NAME[s.kind]}, hole` : KIND_NAME[s.kind]))));
    const add = button({ label: 'Add', icon: 'plus', cls: 'btn-outline btn-xs', title: 'Add a box, cylinder, extrusion or lead', onClick: (e) => popupMenu(KINDS.map(([k, t, ic]) => ({ label: t, icon: ic, onClick: () => this.addShape(k) })), e.currentTarget) });
    const s = m.shapes.find((x) => x.id === this.sel);
    const out = [list, h('div', { class: 'model-actions' }, add,
      button({ label: 'Duplicate', icon: 'copy', cls: 'btn-outline btn-xs', title: 'Duplicate the selected shape (Ctrl+D)', onClick: () => this.duplicate() }),
      button({ label: 'Delete', icon: 'trash', cls: 'btn-outline btn-xs', title: 'Delete the selected shape (Del)', onClick: () => this.remove() }))];
    if (s) out.push(...this._shapeFields(d, s));
    else out.push(h('p', { class: 'side-note' }, 'Select a shape (here or in the view) to change it.'));
    return out;
  }

  _shapeFields(d, s) {
    const set = (label, fn) => this.setShape(s.id, label, fn);
    const xyz = (label, key, names = ['X', 'Y', 'Z']) => names.map((n, i) => num(`${label}${n}`, fmt(s[key]?.[i]), (v) => set(`Shape ${key}`, (x) => { const a = [...(x[key] || [0, 0, 0])]; a[i] = mm(v); x[key] = a; })));
    const name = h('input', { class: 'input', type: 'text', value: s.name || '', 'aria-label': 'Shape name' });
    name.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') name.blur(); });
    name.addEventListener('change', () => set('Shape name', (x) => { x.name = name.value.trim() || KIND_NAME[x.kind]; }));
    const rows = [h('div', { class: 'prop-title' }, KIND_NAME[s.kind]), h('label', { class: 'le-row' }, h('span', {}, 'Name'), name, h('em', {}, '')),
      select('Material', s.material, MATERIALS.map(([id, t]) => [id, t]), (v) => set('Shape material', (x) => { x.material = v; if (v === 'led') x.color ||= '#ff3030'; else delete x.color; }))];
    if (s.material === 'led') rows.push(colorRow('Colour', s.color || '#ff3030', (v) => set('Shape colour', (x) => { x.color = v; })));
    if (s.kind !== 'lead') rows.push(select('Makes', s.hole ? 'hole' : 'solid', [['solid', 'A solid'], ['hole', 'A hole (cut out of what it overlaps)']], (v) => set(v === 'hole' ? 'Make a hole' : 'Make a solid', (x) => { if (v === 'hole') x.hole = true; else delete x.hole; })));
    const rot = (axes = [0, 1, 2]) => axes.map((i) => num(`Turn ${'XYZ'[i]}`, String(s.rot?.[i] || 0), (v) => set('Turn shape', (x) => { const a = [...(x.rot || [0, 0, 0])]; a[i] = v; x.rot = a; if (!a.some(Boolean)) delete x.rot; }), '°', '1'));
    if (s.kind === 'box') rows.push(...xyz('', 'at'), ...['Width', 'Length', 'Height'].map((n, i) => num(n, fmt(s.size[i]), (v) => set('Shape size', (x) => { x.size = x.size.map((w, j) => (j === i ? mm(Math.max(0.01, v)) : w)); }))),
      num('Corner radius', fmt(s.radius || 0), (v) => set('Box corner radius', (x) => { if (v > 0) x.radius = mm(v); else delete x.radius; })),
      num('Edge radius', fmt(s.edgeRadius || 0), (v) => set('Box edge radius', (x) => { if (v > 0) x.edgeRadius = mm(v); else delete x.edgeRadius; })), ...rot());
    if (s.kind === 'cylinder') rows.push(...xyz('', 'at'), num('Radius', fmt(s.r), (v) => set('Cylinder radius', (x) => { x.r = mm(Math.max(0.01, v)); })), num('Height', fmt(s.h), (v) => set('Cylinder height', (x) => { x.h = mm(Math.max(0.01, v)); })),
      select('Axis', s.axis || 'z', [['z', 'Up (Z)'], ['x', 'Along X'], ['y', 'Along Y']], (v) => set('Cylinder axis', (x) => { x.axis = v; })), ...rot());
    if (s.kind === 'extrude') {
      const k = extrudeAxes(s.axis)[2], plane = { z: 'X and Y', y: 'X and Z (seen from the front)', x: 'Y and Z (seen from the side)' }[s.axis || 'z'];
      // the outline's box, for the presets (#149)
      const pts = [s.outline?.start, ...(s.outline?.steps || []).map((x) => x.to)].filter(Boolean);
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      const box = pts.length ? { c: [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2], s: [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)] } : null;
      const preset = (label, r) => set(`Extrusion outline: ${label}`, (x) => { x.outline = roundedOutline(box.c.map(Math.round), box.s, r(box.s)); });
      rows.push(select('Axis', s.axis || 'z', [['z', 'Up (Z)'], ['x', 'Along X'], ['y', 'Along Y']], (v) => set('Extrusion axis', (x) => { const old = x.at?.[extrudeAxes(x.axis)[2]] || 0; if (v === 'z') delete x.axis; else x.axis = v; x.at = [0, 0, 0]; x.at[extrudeAxes(v)[2]] = old; })),
        num(k === 2 ? 'Bottom' : `Start ${'XYZ'[k]}`, fmt(s.at?.[k]), (v) => set('Extrusion start', (x) => { x.at = [0, 0, 0]; x.at[k] = mm(v); })), num(k === 2 ? 'Height' : 'Length', fmt(s.h), (v) => set('Extrusion height', (x) => { x.h = mm(Math.max(0.01, v)); })),
        h('p', { class: 'side-note' }, `Outline: ${s.outline?.steps?.length || 0} sides, in ${plane}.`),
        h('div', { class: 'model-actions' },
          button({ label: 'Courtyard', icon: 'lrect', cls: 'btn-outline btn-xs', title: 'Make the outline the courtyard\'s rectangle', onClick: () => set('Extrusion outline', (x) => { x.outline = newShape(d, 'extrude').outline; }) }),
          box ? button({ label: 'Rounded', cls: 'btn-outline btn-xs', title: 'Make the outline a rectangle the size of this one with rounded corners (a quarter of its shorter side)', onClick: () => preset('rounded rectangle', (z) => Math.min(...z) / 4) }) : null,
          box ? button({ label: 'Stadium', cls: 'btn-outline btn-xs', title: 'Make the outline a stadium the size of this one: straight sides and round ends, as a USB-C opening', onClick: () => preset('stadium', (z) => Math.min(...z) / 2) }) : null));
    }
    if (s.kind === 'lead') {
      const pads = [...new Set((d.pads || []).map((p) => p.number).filter((n) => n !== ''))];
      rows.push(select('Pad', String(s.pad), pads.map((n) => [n, `Pad ${n}`]), (v) => set('Lead pad', (x) => { x.pad = v; })),
        select('Style', s.style || 'gullwing', [['gullwing', 'Gull-wing'], ['jlead', 'J-lead'], ['straight', 'Straight down (through-hole)'], ['flat', 'Flat']], (v) => set('Lead style', (x) => { x.style = v; })),
        select('Section', leadSection(s), [['round', 'Round (a wire)'], ['flat', 'Flat (a strip)']], (v) => set('Lead section', (x) => { x.section = v; })),
        ...xyz('From ', 'from'), num(leadSection(s) === 'round' ? 'Diameter' : 'Width', fmt(s.w), (v) => set('Lead width', (x) => { x.w = mm(Math.max(0.01, v)); })), num('Thickness', fmt(s.t), (v) => set('Lead thickness', (x) => { x.t = mm(Math.max(0.01, v)); })),
        h('p', { class: 'side-note' }, 'A lead runs from its start on the body to its pad, and follows the pad when it moves.'));
    }
    return rows;
  }

  /** An imported mesh: its size, and moving it onto the footprint. */
  _mesh(d, m) {
    const st = meshStats(m), b = meshBounds(modelMesh(d, m));
    const size = b ? b.max.map((v, i) => +(v - b.min[i]).toFixed(2)).join(' × ') + ' mm' : '';
    return [
      h('p', { class: 'side-note' }, `Imported: ${st.parts} part${st.parts === 1 ? '' : 's'}, ${st.triangles.toLocaleString()} triangles, ${size}. Import model… again to replace it.`),
      h('div', { class: 'model-actions' },
        button({ label: 'Centre on the footprint', icon: 'fit', cls: 'btn-outline btn-xs', title: 'Move the model so it is centred over the courtyard (else the pads)', onClick: () => this.moveMesh('centre') }),
        button({ label: 'Sit on the board', icon: 'arrowDown', cls: 'btn-outline btn-xs', title: 'Move the model up or down so its lowest point is on the board\'s top', onClick: () => this.moveMesh('sit') })),
    ];
  }

  /** Centre the model over the footprint, or sit it on the board, by its placement's offset. */
  moveMesh(how) {
    const d = this.draft, m = this.model;
    if (!d || !m) return;
    const pl = structuredClone(m.placement || { offset: [0, 0, 0], rotate: [0, 0, 0], scale: 1 });
    const b = meshBounds(modelMesh(d, { ...m, placement: { ...pl, offset: [0, 0, 0] } }));
    if (!b) return;
    if (how === 'sit') pl.offset[2] = Math.round(-b.min[2] * 1e6);
    else {
      const t = courtyardBox(d) || padsBox(d) || { x0: 0, y0: 0, x1: 0, y1: 0 };
      pl.offset[0] = Math.round(((t.x0 + t.x1) / 2) - ((b.min[0] + b.max[0]) / 2) * 1e6);
      pl.offset[1] = Math.round(((t.y0 + t.y1) / 2) + ((b.min[1] + b.max[1]) / 2) * 1e6);
    }
    this.setModel(how === 'sit' ? 'Sit model on the board' : 'Centre model', (x) => { x.placement = pl; return x; });
  }

  /** Import model…: a DabbleCAD design, 3MF, GLB or STL becomes the footprint's model (one undo step). */
  async importModel() {
    if (!this.draft || this.ed.readOnly) return;
    const f = await platform.importModel3d();
    if (!f) return;
    let r;
    try { r = await readModelFile(f.name, f.bytes); } catch (e) { toast(String(e.message || e), 'error', 9000); return; }
    const model = meshModel(r.parts);
    const st = meshStats(model);
    if (st.bytes > 30e6) { toast(`${f.name} is too big to keep in the footprint (${Math.round(st.triangles / 1000)}k triangles): simplify it first.`, 'error', 9000); return; }
    this.setModel(`Import ${f.name}`, () => model);
    const d = this.draft, b = meshBounds(modelMesh(d, model)), fpBox = courtyardBox(d) || padsBox(d);
    const notes = [...r.notes];
    if (b && fpBox) {
      const big = Math.max(...b.max.map((v, i) => v - b.min[i])), fpSize = Math.max(fpBox.x1 - fpBox.x0, fpBox.y1 - fpBox.y0) / 1e6;
      if (big > fpSize * 8) notes.push(`it is ${+big.toFixed(1)} mm across and the footprint ${+fpSize.toFixed(1)} mm: was it made in another unit? Set Scale in Placement`);
      else if (big * 8 < fpSize) notes.push(`it is only ${+big.toFixed(2)} mm across: was it made in inches? Set Scale in Placement (25.4)`);
    }
    if (st.bytes > 5e6) notes.push(`it is large (${Math.round(st.triangles / 1000)}k triangles), and is kept in every project that uses it`);
    toast(`Imported ${f.name}: ${st.parts} part${st.parts === 1 ? '' : 's'}${notes.length ? ` · ${notes.join(' · ')}` : ''}`, notes.length ? 'warn' : 'success', notes.length ? 9000 : 3000);
  }

  /** Export to DabbleCAD…: the model as a .dabble design. */
  async exportDabble() {
    const d = this.draft;
    if (!d) return;
    const name = String(d.name || 'footprint').replace(/[^A-Za-z0-9._-]+/g, '_');
    const r = await platform.exportFile(`${name}.dabble`, footprintDabble(d), 'dabble');
    if (r) toast(`Saved ${r.name}: open it in DabbleCAD. The board and pads under it are for reference, and are left out when you import it back.`, 'success', 5000);
  }

  _placement(m) {
    const p = m.placement || { offset: [0, 0, 0], rotate: [0, 0, 0], scale: 1 };
    const set = (label, fn) => this.setModel(label, (x) => { const q = structuredClone(x.placement || { offset: [0, 0, 0], rotate: [0, 0, 0], scale: 1 }); fn(q); x.placement = q; if (!q.offset.some(Boolean) && !q.rotate.some(Boolean) && q.scale === 1) delete x.placement; return x; });
    const body = h('div', {},
      ...['X', 'Y', 'Z'].map((n, i) => num(`Move ${n}`, fmt(p.offset[i]), (v) => set('Move model', (q) => { q.offset[i] = mm(v); }))),
      ...['X', 'Y', 'Z'].map((n, i) => num(`Turn ${n}`, String(p.rotate[i]), (v) => set('Turn model', (q) => { q.rotate[i] = v; }), '°', '1')),
      num('Scale', String(p.scale), (v) => set('Scale model', (q) => { q.scale = v > 0 ? v : 1; }), '×', '0.1'));
    return [h('details', { class: 'model-placement', open: !!m.placement }, h('summary', {}, 'Placement (the whole model)'), body)];
  }
}

function num(label, value, onSet, unit = 'mm', step = '0.01') {
  const i = h('input', { class: 'input', type: 'number', step, value: String(value), 'aria-label': label });
  i.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') i.blur(); });
  i.addEventListener('change', () => { const v = parseFloat(i.value); if (Number.isFinite(v)) onSet(v); });
  return h('label', { class: 'le-row' }, h('span', {}, label), i, h('em', {}, unit));
}
function select(label, value, options, onSet) {
  const s = h('select', { class: 'select', 'aria-label': label }, ...options.map(([v, t]) => h('option', { value: v, selected: v === value }, t)));
  s.addEventListener('keydown', (e) => e.stopPropagation());
  s.addEventListener('change', () => onSet(s.value));
  return h('label', { class: 'le-row' }, h('span', {}, label), s, h('em', {}, ''));
}
function colorRow(label, value, onSet) {
  const c = h('input', { class: 'input', type: 'color', value, 'aria-label': label });
  c.addEventListener('change', () => onSet(c.value));
  return h('label', { class: 'le-row' }, h('span', {}, label), c, h('em', {}, ''));
}
