// The Symbol editor (#13, #111): edits one Symbol of the open Library, a drawing with named Pins
// that every Part using it shares (ADR-0017). Pins have names, not numbers: the numbers come from
// each Part's Footprint variants. Edits go straight into the Library (the Library tab saves it);
// the editor keeps its own undo history. A Built-in Symbol is shown read-only.
//
// The editor lives on the app and survives Project switches; attach() hooks it to the new canvas.
import { h, button, popupMenu, toast } from '../ui/dom.js';
import { History } from '../core/history.js';
import { SCH_GRID as G, mm } from '../core/units.js';
import { shapePoints, distToSegment2 } from '../core/geom.js';
import { PIN_TYPES, symbolUsers, pinDirToward } from '../core/library.js';
import { drawUnit } from '../schematic/render.js';
import { shapeHandles, hitHandle, dragHandle, snapPoint } from '../core/handles.js';
import { drawHandles, drawSnapMark } from '../view/handles.js';
import { SCHEMATIC_GRIDS, DEFAULT_SCHEMATIC_GRID, gridLabel, setGridStep, snapToGrid } from '../core/grid.js';
import { watchAlt } from '../ui/grid.js';
import { GridCard } from '../ui/gridCard.js';
import { ContextStrip, stripLabel, stripSep, stripButton, stripProps } from '../ui/contextStrip.js';
import { CardSet } from '../ui/cards.js';
import { highlight, screenBox } from '../view/highlight.js';

const HALF = G / 2;
const snap = (v, step) => Math.round(v / step) * step;
const snapPt = ([x, y], step) => [snap(x, step), snap(y, step)];
const DIRS = { L: [-1, 0], R: [1, 0], U: [0, -1], D: [0, 1] };
// a Pin's mark and which of its name and number show (#63)
const PIN_SHAPES = [['line', 'None'], ['inverted', 'Inverted (bubble)'], ['clock', 'Clock'], ['inverted-clock', 'Inverted clock']];
const PIN_SHOWS = [['both', 'Name and number'], ['name', 'Name only'], ['number', 'Number only'], ['none', 'Neither']];
const pinShows = (p) => (p.showName === false ? (p.showNumber === false ? 'none' : 'number') : p.showNumber === false ? 'name' : 'both');
function setPinShape(pin, v) { if (v === 'line') delete pin.shape; else pin.shape = v; }
function setPinShows(pin, v) {
  if (v === 'both' || v === 'name') delete pin.showName; else pin.showName = false;
  if (v === 'both' || v === 'number') delete pin.showNumber; else pin.showNumber = false;
}
const DIR_NAMES = { R: 'Right (pin on the left)', L: 'Left (pin on the right)', D: 'Down (pin on top)', U: 'Up (pin at the bottom)' };
const ROTATE_DIR = { R: 'U', U: 'L', L: 'D', D: 'R' };

/** The drawing tools: key, icon, title, how many clicks. */
export const LIB_TOOLS = {
  select: { icon: 'select', title: 'Select (V)', key: 'v' },
  pin: { icon: 'pin', title: 'Pin (P): click to add; it points into the body', key: 'p' },
  line: { icon: 'lline', title: 'Line (L): click points, double-click or Enter to finish', key: 'l' },
  rect: { icon: 'lrect', title: 'Rectangle (B): click two corners', key: 'b' },
  circle: { icon: 'lellipse', title: 'Circle (C): click the centre, then a point on the edge', key: 'c' },
  arc: { icon: 'arc', title: 'Arc (A): click the start, a point on the arc, then the end', key: 'a' },
  text: { icon: 'ltext', title: 'Text (T): click, then type', key: 't' },
  origin: { icon: 'target', title: 'Origin (O): click to make that point the Symbol\'s anchor (where it is placed from); the drawing moves, not the point', key: 'o' },
};

const LIB_GRID_KEY = 'electrocad.libGrid';
function loadLibGrid() {
  try { const g = JSON.parse(localStorage.getItem(LIB_GRID_KEY)); if (g && g.main > 0 && g.alt > 0) return g; } catch { /* none yet */ }
  return { ...DEFAULT_SCHEMATIC_GRID };
}

export class SymbolEditor {
  constructor(app) {
    this.app = app;
    this.ownHistory = true; // Ctrl+Z here undoes Symbol edits, not the Project
    this.draft = null;      // the Symbol being edited (a copy, written back into the Library on each edit)
    this.lib = null;        // the open Library, and the Symbol's id in it
    this.symId = null;
    this.readOnly = false;  // Built-in
    this.onChange = null;   // (lib, symId) after each edit: the Library tab saves the Library
    this.selection = new Set(); // 'pin:<i>' / 'g:<i>'
    this.tool = 'select';
    this.drawing = null;    // points clicked so far for line/rect/circle/arc
    this.query = '';
    this.grid = loadLibGrid(); // the Symbol editor's grids are a per-browser preference
    this.history = new History(() => this.draft, (d) => { this.draft = d; }, () => { this._commit(); this.refresh(); });
  }

  /** Open Symbol `symId` of Library `lib` (read-only when `readOnly`). */
  open(lib, symId, readOnly = false) {
    if (this.lib === lib && this.symId === symId && this.draft) return;
    this.lib = lib; this.symId = symId; this.readOnly = readOnly;
    this.draft = structuredClone(lib.symbols[symId]);
    this.history.clear();
    this.selection.clear(); this.tool = 'select'; this.drawing = null;
    this.refresh();
    this.fit();
  }

  /** The Symbol's extent (nm): its drawing, and each pin from its tip to where it meets the body. */
  _bounds() {
    const d = this.draft, pts = [];
    const DIRS = { L: [-1, 0], R: [1, 0], U: [0, -1], D: [0, 1] };
    for (const g of d?.graphics || []) pts.push(...shapePoints(g));
    for (const p of d?.pins || []) { const v = DIRS[p.dir] || [0, 0]; pts.push(p.at, [p.at[0] + v[0] * (p.length || 0), p.at[1] + v[1] * (p.length || 0)]); }
    if (!pts.length) pts.push([-G, -G], [G, G]); // an empty Symbol: round the origin
    return { x0: Math.min(...pts.map((q) => q[0])), y0: Math.min(...pts.map((q) => q[1])), x1: Math.max(...pts.map((q) => q[0])), y1: Math.max(...pts.map((q) => q[1])) };
  }

  /** Frame the Symbol in the middle of the view, with room round it for its pin names and to work. */
  fit() {
    const v = this.ws?.view;
    if (!v || !this.draft) return;
    const b = this._bounds(), pad = Math.max(b.x1 - b.x0, b.y1 - b.y0) * 0.3 + 2 * G;
    v.home = { x0: b.x0 - pad, y0: b.y0 - pad, x1: b.x1 + pad, y1: b.y1 + pad };
    v.fitHome?.();
  }

  /** Nothing open (the Symbol was deleted, or another Library opened). */
  close() { this.lib = null; this.symId = null; this.draft = null; this.history.clear(); this.selection.clear(); this.refresh(); }

  /** Write the draft back into its Library. */
  _commit() {
    if (!this.draft || this.readOnly || !this.lib?.symbols?.[this.symId]) return;
    // a pin renamed (the same pin, a new name; undo too): the Parts' Connect tables follow it
    const old = this.lib.symbols[this.symId].pins, now = this.draft.pins;
    const renames = old.length === now.length ? old.map((p, i) => [p.name, now[i].name]).filter(([a, b]) => a !== b) : [];
    this.lib.symbols[this.symId] = structuredClone(this.draft);
    this.onChange?.(this.lib, this.symId, renames);
  }

  get unitObj() { return this.draft; }
  /** The grid in use: the Alt grid while Alt is held. Pins snap to it, graphics to half of it. */
  get gridStep() { return this.alt ? this.grid.alt : this.grid.main; }

  /** The Library tab shows the Symbol editor. */
  get active() { return this.app.libMode === 'symbol'; }

  setAlt(on) {
    if (!this.active || !!on === !!this.alt) return;
    this.alt = !!on;
    if (this.ws) { this.ws.view.grid = this.gridStep; this.ws.renderBar(); this.ws.view.invalidate(); }
  }

  setGrid(which, nm) {
    setGridStep(this.grid, which, nm);
    try { localStorage.setItem(LIB_GRID_KEY, JSON.stringify(this.grid)); } catch { /* private mode */ }
    this.refresh();
  }

  /** Snap onto a Pin tip, a graphic's handle or the origin within the Settings distance, else the grid. */
  snapAt(w, { step = this.gridStep, skip = null, not = null } = {}) {
    const u = this.unitObj, targets = [[0, 0]];
    if (u) {
      for (const p of u.pins) targets.push(p.at);
      u.graphics.forEach((g, i) => { if (i !== skip) for (const hd of shapeHandles(g)) targets.push(hd.at); });
    }
    const tol = this.app.snapDistance() / (this.ws?.view.view.scale || 1);
    const r = snapPoint(w, targets.filter((t) => !not || t[0] !== not[0] || t[1] !== not[1]), tol, (p) => snapToGrid(p, step));
    this.snapMark = r.target;
    return r.at;
  }

  /** Origin tool: shift the whole Part (every Unit) so the clicked point becomes its anchor. */
  placeOrigin(w) {
    const at = this.snapAt(w, { not: [0, 0] });
    this.snapMark = null;
    if (at[0] || at[1]) {
      this.edit('Move origin', (p) => moveItems(p, new Set([...p.pins.map((_, k) => `pin:${k}`), ...p.graphics.map((_, k) => `g:${k}`)]), [-at[0], -at[1]]));
      // keep the drawing where it was on screen: the origin mark moves instead
      const v = this.ws.view.view;
      v.pan(-at[0] * v.scale, -at[1] * v.scale);
    }
    this.setTool('select');
  }

  get dirty() { return false; } // every edit is in the Library at once

  // ---------------------------------------------------------------- panels

  buildSide() {
    this.symEl = h('div', { class: 'lib-part' });
    this.propsEl = h('div', { class: 'lib-props' });
    // floating, dockable cards (toolbar buttons open them), like the Board's
    this.cards = new CardSet('library-symbol');
    this.cards.add({ id: 'symbol', title: 'Symbol', icon: 'schematic', cls: 'lib-side', tip: 'Symbol: its name, pin text, and the Parts that use it', body: [this.symEl] });
    this.cards.add({ id: 'props', title: 'Properties', icon: 'sliders', cls: 'lib-side', tip: 'Properties: the selected Pin or graphic', body: [this.propsEl], open: false, toolbar: false, onClose: () => { this._propsFor = null; this._propsClosed = this._selSig(); } }).toggle(false); // opens with a selection (#123)
    return this.cards;
  }

  /** The Symbol card: name, pin text sizes, and which Parts use it. */
  renderSymbol() {
    const el = this.symEl;
    if (!el) return;
    const d = this.draft;
    if (!d) { el.replaceChildren(h('p', { class: 'side-note' }, 'Open a Symbol from the Library on the left.')); return; }
    const name = h('input', { class: 'input', type: 'text', value: d.name || '', 'aria-label': 'Symbol name', spellcheck: false, disabled: this.readOnly });
    name.addEventListener('change', () => { if (name.value.trim()) this.edit('Rename symbol', (p) => { p.name = name.value.trim(); }); });
    name.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') name.blur(); });
    // pin text (#79): sizes and the gap before a name, in mm; empty is the default
    const mmIn = (key, label, placeholder, title) => {
      const inp = h('input', { class: 'input', type: 'number', step: '0.05', min: '0.2', value: d[key] ? String(+(d[key] / 1e6).toFixed(3)) : '', placeholder, 'aria-label': label, title, disabled: this.readOnly });
      inp.addEventListener('keydown', (e) => e.stopPropagation());
      inp.addEventListener('change', () => this.edit(`Pin ${label.toLowerCase()}`, (p) => { const v = Number(inp.value); if (inp.value === '' || !(v > 0)) delete p[key]; else p[key] = Math.round(v * 1e6); }));
      return h('label', { class: 'param' }, h('label', {}, label), inp);
    };
    const users = this.lib ? symbolUsers(this.lib, this.symId) : [];
    const dup = d.pins.map((p) => p.name).filter((n, i, a) => a.indexOf(n) !== i);
    el.replaceChildren(...[
      h('div', { class: 'param param-wide' }, h('label', {}, 'Name'), name),
      h('div', { class: 'param param-wide' }, h('label', {}, 'Pin text (mm)'),
        h('div', { class: 'param-pair pin-text' },
          mmIn('pinNameSize', 'Name size', '1.0', 'Pin name height; empty for the default'),
          mmIn('pinNumberSize', 'Number size', '1.0', 'Pad number height; empty for the default'),
          mmIn('pinNameOffset', 'Name gap', '0.6', 'Gap between the inner end of a pin and its name'))),
      dup.length ? h('div', { class: 'lib-problems', role: 'status' }, `Pin names must be different: ${[...new Set(dup)].join(', ')} ${dup.length === 1 ? 'is' : 'are'} used twice (call a second GND "GND@2").`) : null,
      h('p', { class: 'side-note' }, users.length ? `Used by ${users.length} part${users.length === 1 ? '' : 's'}: ${users.map((u) => u.name).join(', ')}. A change here changes ${users.length === 1 ? 'it' : 'them all'}.` : 'No part uses it yet.'),
      this.readOnly ? h('p', { class: 'side-note' }, 'Built-in symbols are read-only: copy a Part that uses it into one of your Libraries to change it.') : null,
    ].filter(Boolean));
  }

  toolbar() {
    this.btn = {
      undo: button({ icon: 'undo', title: 'Undo (Ctrl+Z)', onClick: () => this.undo() }),
      redo: button({ icon: 'redo', title: 'Redo (Ctrl+Shift+Z)', onClick: () => this.redo() }),
    };
    // delete and turn live on the context strip over the canvas
    this.strip = new ContextStrip('Selection actions', 'library');
    this.gridCard = new GridCard({
      key: 'library-grid', choices: SCHEMATIC_GRIDS,
      state: () => ({ grid: this.grid, origin: [0, 0], scope: 'Symbol editor', originEditable: false, originNote: 'The Symbol\'s anchor: pick a point and the Part moves so that point is the anchor.' }),
      onGrid: (which, nm) => this.setGrid(which, nm),
      onPick: () => { if (this.draft) this.setTool('origin'); },
    });
    return [this.btn.undo, this.btn.redo, h('span', { class: 'sep' }), this.gridCard.button];
  }

  tools() {
    this.toolBtn = {};
    for (const [id, t] of Object.entries(LIB_TOOLS)) this.toolBtn[id] = button({ icon: t.icon, title: t.title, onClick: () => this.setTool(id) });
    return [this.toolBtn.select, this.toolBtn.pin, null, this.toolBtn.line, this.toolBtn.rect, this.toolBtn.circle, this.toolBtn.arc, this.toolBtn.text, null, this.toolBtn.origin];
  }

  chips() { return []; }

  status() {
    if (!this.draft) return 'No symbol open';
    const n = this.draft.pins.length;
    return `Symbol ${this.draft.name}${this.readOnly ? ' (read-only)' : ''} · ${this.lib?.name || ''} · ${n} pin${n === 1 ? '' : 's'} · grid ${gridLabel(this.gridStep)}${this.alt ? ' (Alt)' : ''}`;
  }

  renderProps() {
    const el = this.propsEl;
    if (!el) return;
    const u = this.unitObj;
    const sel = [...this.selection];
    if (!u || !sel.length) {
      el.replaceChildren(h('p', { class: 'side-note' }, this.draft ? 'Select a Pin or a graphic on the canvas. Pins snap to the grid, graphics to half of it (the Grid button on the toolbar sets both); hold Alt for the Alt grid. Keep Pins on 50 mil so they meet wires on the Schematic.' : 'Nothing selected.'));
      return;
    }
    const pins = sel.filter((s) => s.startsWith('pin:')).map((s) => +s.slice(4));
    const gs = sel.filter((s) => s.startsWith('g:')).map((s) => +s.slice(2));
    const rows = [];
    const field = (label, value, onCommit, attrs = {}) => {
      const input = h('input', { class: 'input', type: 'text', value: String(value ?? ''), 'aria-label': label, spellcheck: false, ...attrs });
      input.addEventListener('change', () => onCommit(input.value));
      input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') input.blur(); });
      return h('div', { class: 'param' }, h('label', {}, label), input);
    };
    const select = (label, value, options, onChange) => {
      const s = h('select', { class: 'select', 'aria-label': label }, ...options.map(([v, t]) => h('option', { value: v }, t)));
      s.value = value;
      s.addEventListener('change', () => onChange(s.value));
      return h('div', { class: 'param' }, h('label', {}, label), s);
    };
    if (pins.length === 1 && !gs.length) {
      const i = pins[0], p = u.pins[i];
      rows.push(h('div', { class: 'insp-note' }, `Pin ${p.name}`),
        field('Name', p.name, (v) => {
          const n = v.trim();
          if (!n || n === p.name) return;
          if (u.pins.some((x, k) => k !== i && x.name === n)) { toast(`There is already a pin ${n}: call a second one ${n}@2.`, 'warn'); this.renderProps(); return; }
          this.edit('Pin name', (d) => { d.pins[i].name = n; });
        }),
        select('Points', p.dir, Object.entries(DIR_NAMES), (v) => this.edit('Pin direction', (d) => { d.pins[i].dir = v; })),
        field('Length', +(p.length / G).toFixed(2), (v) => { const n = Number(v); if (n > 0) this.edit('Pin length', (d) => { d.pins[i].length = Math.round(n * G); }); }, { 'aria-label': 'Length (grid steps)', title: 'In grid steps (50 mil)' }),
        select('Type', p.type, PIN_TYPES.map((t) => [t, t.replace('_', ' ')]), (v) => this.edit('Pin type', (d) => { d.pins[i].type = v; })),
        select('Mark', p.shape || 'line', PIN_SHAPES, (v) => this.edit('Pin mark', (d) => setPinShape(d.pins[i], v))),
        select('Shows', pinShows(p), PIN_SHOWS, (v) => this.edit('Pin shows', (d) => setPinShows(d.pins[i], v))),
        h('div', { class: 'insp-note' }, 'The name is how a Part connects this pin to a pad; each pin needs its own. ~{…} draws a bar over the text inside, e.g. ~{RESET}; GND@2 shows as GND. Pad numbers come from the Part.'));
    } else if (pins.length > 1 && !gs.length) {
      rows.push(h('div', { class: 'insp-note' }, `${pins.length} pins`),
        select('Type', '', [['', 'Set type…'], ...PIN_TYPES.map((t) => [t, t.replace('_', ' ')])], (v) => v && this.edit('Pin type', (d) => { for (const i of pins) d.pins[i].type = v; })),
        select('Mark', '', [['', 'Set mark…'], ...PIN_SHAPES], (v) => v && this.edit('Pin mark', (d) => { for (const i of pins) setPinShape(d.pins[i], v); })),
        select('Shows', '', [['', 'Set…'], ...PIN_SHOWS], (v) => v && this.edit('Pin shows', (d) => { for (const i of pins) setPinShows(d.pins[i], v); })));
    } else if (gs.length === 1 && !pins.length) {
      const i = gs[0], g = u.graphics[i];
      rows.push(h('div', { class: 'insp-note' }, { rect: 'Rectangle', line: 'Line', poly: 'Polygon', circle: 'Circle', arc: 'Arc', text: 'Text' }[g.type] || g.type));
      if (g.type === 'text') {
        rows.push(field('Text', g.text, (v) => v.trim() && this.edit('Text', (d) => { d.graphics[i].text = v; })),
          field('Size', +(g.size / mm(1)).toFixed(2), (v) => { const n = Number(v); if (n > 0) this.edit('Text size', (d) => { d.graphics[i].size = mm(n); }); }, { 'aria-label': 'Size (mm)' }));
      } else {
        if (g.type !== 'line' && g.type !== 'arc') rows.push(select('Fill', g.fill || 'none', [['none', 'None'], ['background', 'Body colour'], ['outline', 'Line colour']], (v) => this.edit('Fill', (d) => { d.graphics[i].fill = v; })));
        rows.push(field('Width', g.width || 1, (v) => { const n = Number(v); if (n > 0) this.edit('Line width', (d) => { d.graphics[i].width = n; }); }, { 'aria-label': 'Line width (× standard)' }));
      }
    } else rows.push(h('div', { class: 'insp-note' }, `${sel.length} items`));
    rows.push(h('div', { class: 'insp-btns' }, button({ icon: 'trash', label: 'Delete', cls: 'btn-outline', onClick: () => this.deleteSelection() })));
    el.replaceChildren(...rows);
  }

  // ---------------------------------------------------------------- refresh

  refresh() {
    const u = this.unitObj;
    for (const s of [...this.selection]) {
      const [k, i] = s.split(':');
      if (!u || (k === 'pin' ? !u.pins[+i] : !u.graphics[+i])) this.selection.delete(s);
    }
    // the Properties card belongs to the selection it was opened for
    // the Properties card follows the selection (#123): it opens when something is selected and closes
    // when nothing is; closed by hand, it stays closed for that selection
    const pc = this.cards?.card('props');
    if (pc) {
      const sig = this._selSig();
      if (!sig) { if (pc.isOpen) pc.toggle(false); this._propsFor = null; this._propsClosed = null; }
      else if (sig !== this._propsClosed) { this._propsFor = sig; if (!pc.isOpen) pc.toggle(true); }
      else if (pc.isOpen) pc.toggle(false);
    }
    if (this.btn) {
      this.btn.undo.disabled = !this.history.canUndo;
      this.btn.redo.disabled = !this.history.canRedo;
    }
    if (this.toolBtn) for (const [id, b] of Object.entries(this.toolBtn)) { b.classList.toggle('active', this.tool === id); b.disabled = (!this.draft || this.readOnly) && id !== 'select'; }
    this.renderSymbol();
    this.renderProps();
    this.gridCard?.render();
    this._updateStrip();
    if (!this.active) return;
    if (this.ws) { this.ws.view.grid = this.gridStep; this.ws.view.origin = [0, 0]; }
    this.ws?.renderBar();
    this._hint();
    this.ws?.view.invalidate();
  }

  _hint() {
    if (!this.ws) return;
    let t = 'Open a Symbol from the Library on the left.';
    if (this.draft) {
      if (this.tool === 'pin') t = 'Pin: click a grid point to add a Pin (it points into the body; it is named 1, 2…: rename it in Properties). R turns the selected Pin. Esc back to Select.';
      else if (this.tool === 'line') t = this.drawing ? 'Line: click to add a point · double-click or Enter to finish · Esc cancel' : 'Line: click the first point';
      else if (this.tool === 'rect') t = this.drawing ? 'Rectangle: click the opposite corner' : 'Rectangle: click a corner';
      else if (this.tool === 'circle') t = this.drawing ? 'Circle: click a point on the edge' : 'Circle: click the centre';
      else if (this.tool === 'arc') t = !this.drawing ? 'Arc: click the start' : this.drawing.length === 1 ? 'Arc: click a point the arc passes through' : 'Arc: click the end';
      else if (this.tool === 'text') t = 'Text: click where the text goes, then type and press Enter';
      else if (this.tool === 'origin') t = 'Origin: click the point the Symbol should be placed from; the drawing moves so that point is its anchor (it snaps onto Pin tips and handles) · Esc back to Select';
      else if (this.readOnly) t = `${this.draft.name} is a Built-in symbol (read-only)`;
      else t = `Editing symbol ${this.draft.name}: click to select, drag to move (Pins snap to 50 mil, graphics to 25 mil) · Del delete · R turn Pins · changes are saved in the Library as you go`;
    }
    this.ws.hint.textContent = t;
  }

  // ---------------------------------------------------------------- canvas

  attach(ws) {
    this.ws = ws;
    this.strip.mount(ws.view.el);
    const c = ws.view.canvas;
    const world = (e) => ws.view.view.toWorld(ws.view.local(e));
    // double-clicking a pin, pad or graphic opens its Properties
    c.addEventListener('dblclick', (e) => {
      if (!this.active || this.tool !== 'select' || !this.draft) return;
      const hit = this.hitTest(world(e), 5 / ws.view.view.scale);
      if (!hit) return;
      e.preventDefault();
      this.selection = new Set([hit]);
      this.openProperties();
    });
    watchAlt(ws, (on) => this.setAlt(on));
    this.gridCard.mount(ws);
    c.addEventListener('pointerdown', (e) => {
      if (!this.active || e.button !== 0 || !this.draft) return;
      const w = world(e);
      this.setAlt(e.altKey);
      if (this.tool === 'origin') { this.placeOrigin(w); return; }
      if (this.tool === 'select') {
        const handle = !e.shiftKey && this._handleAt(w, 5 / ws.view.view.scale);
        if (handle) {
          this.handleDrag = { ...handle, startPx: [e.clientX, e.clientY], snapshot: structuredClone(this.draft), moved: false };
          try { c.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
          return;
        }
        const hit = this.hitTest(w, 5 / ws.view.view.scale);
        if (e.shiftKey && hit) { if (this.selection.has(hit)) this.selection.delete(hit); else this.selection.add(hit); this.refresh(); return; }
        if (hit) {
          if (!this.selection.has(hit)) this.selection = new Set([hit]);
          this.drag = { start: w, startPx: [e.clientX, e.clientY], snapshot: structuredClone(this.draft), moved: false };
          c.setPointerCapture(e.pointerId);
        } else this.selection.clear();
        this.refresh();
        return;
      }
      if (this.tool === 'text') e.preventDefault(); // keep focus in the text box that opens
      this.toolClick(w, e.detail >= 2);
    });
    c.addEventListener('pointermove', (e) => {
      if (!this.active) return;
      const w = world(e);
      this.setAlt(e.altKey);
      this.cursor = w;
      this.snapMark = null;
      if (this.tool !== 'select' && this.draft) this.snapped = this.snapAt(w, { step: this.tool === 'pin' || this.tool === 'origin' ? this.gridStep : this.gridStep / 2 });
      if (this.handleDrag && (e.buttons & 1)) {
        const d = this.handleDrag;
        if (!d.moved && Math.hypot(e.clientX - d.startPx[0], e.clientY - d.startPx[1]) < 3) return;
        d.moved = true;
        this.draft = structuredClone(d.snapshot);
        const gs = this.draft.graphics;
        const from = shapeHandles(d.snapshot.graphics[d.index]).find((x) => x.key === d.key)?.at;
        gs[d.index] = dragHandle(gs[d.index], d.key, this.snapAt(w, { step: this.gridStep / 2, skip: d.index, not: from }));
        ws.view.invalidate();
        return;
      }
      if (this.tool === 'select' && !e.buttons) {
        const h = this._handleAt(w, 5 / ws.view.view.scale);
        if (h) { c.style.cursor = h.cursor; this._onHandle = true; } else if (this._onHandle) { c.style.cursor = ''; this._onHandle = false; }
      }
      if (this.drag && (e.buttons & 1)) {
        const d = this.drag;
        if (!d.moved && Math.hypot(e.clientX - d.startPx[0], e.clientY - d.startPx[1]) < 4) return;
        d.moved = true;
        const onlyGraphics = ![...this.selection].some((s) => s.startsWith('pin:'));
        const step = onlyGraphics ? this.gridStep / 2 : this.gridStep;
        const delta = [snap(w[0] - d.start[0], step), snap(w[1] - d.start[1], step)];
        this.draft = structuredClone(d.snapshot);
        moveItems(this.draft, this.selection, delta);
        d.delta = delta;
        ws.view.invalidate();
      } else if (this.tool !== 'select') ws.view.invalidate();
    });
    c.addEventListener('pointerup', () => {
      if (!this.active) return;
      if (this.handleDrag) {
        const d = this.handleDrag; this.handleDrag = null;
        const g = this.draft.graphics[d.index];
        this.draft = d.snapshot;
        if (d.moved && JSON.stringify(g) !== JSON.stringify(d.snapshot.graphics[d.index])) this.edit('Resize', (p) => { p.graphics[d.index] = g; });
        else this.refresh();
        return;
      }
      if (!this.drag) return;
      const d = this.drag; this.drag = null;
      const delta = d.delta;
      this.draft = d.snapshot;
      if (d.moved && delta && (delta[0] || delta[1])) this.edit('Move', (p) => moveItems(p, this.selection, delta));
      else this.refresh();
    });
    this.refresh();
  }

  /** The one selected graphic (not text) shows resize handles. */
  _handleGraphic() {
    if (this.tool !== 'select' || this.selection.size !== 1 || this.drag?.moved) return null;
    const [k, i] = [...this.selection][0].split(':');
    const g = k === 'g' && this.unitObj?.graphics[+i];
    return g && g.type !== 'text' ? { g, index: +i } : null;
  }

  _handleAt(w, tol) {
    const sel = this._handleGraphic();
    const h = sel && hitHandle(sel.g, w, tol);
    return h ? { index: sel.index, key: h.key, cursor: h.cursor } : null;
  }

  /** What's under a point: a Pin (its tip or line) or a graphic; returns a selection key or null. */
  hitTest(w, tol) {
    const u = this.unitObj;
    if (!u) return null;
    for (let i = u.pins.length - 1; i >= 0; i--) {
      const p = u.pins[i], d = DIRS[p.dir] || [0, 0];
      const end = [p.at[0] + d[0] * p.length, p.at[1] + d[1] * p.length];
      if (distToSegment2(w, p.at, end) <= (tol + mm(0.3)) ** 2) return `pin:${i}`;
    }
    for (let i = u.graphics.length - 1; i >= 0; i--) {
      const g = u.graphics[i];
      const pts = shapePoints(g);
      if (g.type === 'line' || g.type === 'poly') {
        for (let k = 1; k < g.pts.length; k++) if (distToSegment2(w, g.pts[k - 1], g.pts[k]) <= tol * tol) return `g:${i}`;
        continue;
      }
      if (g.type === 'circle') { const r = Math.hypot(w[0] - g.c[0], w[1] - g.c[1]); if (Math.abs(r - g.r) <= tol || (g.fill && g.fill !== 'none' && r < g.r)) return `g:${i}`; continue; }
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      const inside = w[0] >= box[0] - tol && w[0] <= box[2] + tol && w[1] >= box[1] - tol && w[1] <= box[3] + tol;
      if (!inside) continue;
      if (g.type === 'rect' && (!g.fill || g.fill === 'none')) {
        const nearEdge = [box[0], box[2]].some((x) => Math.abs(w[0] - x) <= tol) || [box[1], box[3]].some((y) => Math.abs(w[1] - y) <= tol);
        if (!nearEdge) continue;
      }
      return `g:${i}`;
    }
    return null;
  }

  toolClick(w, dbl) {
    const t = this.tool;
    if (t === 'pin') {
      const at = this.snapAt(w);
      const idx = this.unitObj.pins.length;
      this.edit('Add pin', (p) => { p.pins.push({ name: nextPinName(p), at, dir: pinDirToward(at), length: 2 * G, type: 'passive' }); });
      this.selection = new Set([`pin:${idx}`]);
      this.refresh();
      return;
    }
    const p = this.snapAt(w, { step: this.gridStep / 2 });
    this.snapMark = null;
    if (t === 'text') { this.textAt(p); return; }
    const pts = this.drawing || [];
    if (t === 'line') {
      if (dbl || (pts.length && pts[pts.length - 1][0] === p[0] && pts[pts.length - 1][1] === p[1])) { this.finishLine(); return; }
      this.drawing = [...pts, p];
    } else if (t === 'rect' && pts.length === 1) { if (p[0] !== pts[0][0] && p[1] !== pts[0][1]) this.addGraphic('Rectangle', { type: 'rect', a: pts[0], b: p, fill: 'background' }); this.drawing = null; }
    else if (t === 'circle' && pts.length === 1) { const r = Math.round(Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1])); if (r) this.addGraphic('Circle', { type: 'circle', c: pts[0], r, fill: 'none' }); this.drawing = null; }
    else if (t === 'arc' && pts.length === 2) { this.addGraphic('Arc', { type: 'arc', start: pts[0], mid: pts[1], end: p }); this.drawing = null; }
    else this.drawing = [...pts, p];
    this.refresh();
  }

  finishLine() {
    const pts = this.drawing || [];
    this.drawing = null;
    if (pts.length >= 2) this.addGraphic('Line', { type: 'line', pts });
    else this.refresh();
  }

  addGraphic(label, g) {
    const idx = this.unitObj.graphics.length;
    this.edit(label, (p) => { p.graphics.push(g); });
    this.selection = new Set([`g:${idx}`]);
    this.refresh();
  }

  /** Text tool: a box over the canvas; Enter adds the text. */
  textAt(at) {
    const v = this.ws.view.view;
    const [x, y] = v.toScreen(at);
    const input = h('input', { class: 'field-edit', type: 'text', placeholder: 'Text', 'aria-label': 'Text', spellcheck: false });
    Object.assign(input.style, { left: `${x - 70}px`, top: `${y - 14}px`, width: '140px', height: '28px', fontSize: '13px' });
    let done = false;
    const close = () => { done = true; input.remove(); this.ws.view.canvas.focus({ preventScroll: true }); };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { const t = input.value.trim(); close(); if (t) this.addGraphic('Text', { type: 'text', at, text: t, size: mm(1.27) }); }
      else if (e.key === 'Escape') close();
    });
    input.addEventListener('blur', () => { if (!done) { const t = input.value.trim(); close(); if (t) this.addGraphic('Text', { type: 'text', at, text: t, size: mm(1.27) }); } });
    this.ws.view.el.append(input);
    input.focus();
  }

  draw(ctx, view, C) {
    const toScreen = (p) => view.toScreen(p);
    // the origin (where the Symbol is placed from) is drawn by the canvas, as in every workspace
    if (!this.draft) return;
    const u = this.unitObj;
    drawUnit(ctx, toScreen, view.scale, symView(u), { at: [0, 0], rot: 0, mirror: false }, null, C, {});
    // the selection, highlighted in the style chosen in Settings (the same in every editor)
    if (this.selection.size) {
      const boxes = [];
      const only = { pins: [], graphics: [] };
      for (const sel of this.selection) {
        const [k, i] = sel.split(':');
        let pts;
        if (k === 'pin') { const p = u.pins[+i]; if (!p) continue; only.pins.push(p); const d = DIRS[p.dir] || [0, 0]; pts = [p.at, [p.at[0] + d[0] * p.length, p.at[1] + d[1] * p.length]]; }
        else { const g = u.graphics[+i]; if (!g) continue; only.graphics.push(g); pts = shapePoints(g); }
        if (!pts.length) continue;
        const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
        boxes.push(screenBox(view, { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }));
      }
      highlight(ctx, C, this.app.highlightStyle(), (c, Cx) => drawUnit(c, toScreen, view.scale, symView({ ...u, pins: only.pins, graphics: only.graphics }), { at: [0, 0], rot: 0, mirror: false }, null, Cx, {}), boxes);
    }
    const hg = this._handleGraphic();
    if (hg) drawHandles(ctx, view, C, shapeHandles(hg.g), this.handleDrag?.key);
    drawSnapMark(ctx, view, C, this.snapMark);
    // a shape being drawn, to the cursor
    if (this.drawing && this.cursor) {
      const cur = this.snapped || this.cursor;
      const pts = [...this.drawing, cur].map(toScreen);
      ctx.save(); ctx.strokeStyle = C.selection; ctx.lineWidth = 1.5; ctx.globalAlpha = 0.8; ctx.beginPath();
      if (this.tool === 'rect') { const [a, b] = pts; ctx.rect(a[0], a[1], b[0] - a[0], b[1] - a[1]); }
      else if (this.tool === 'circle') { const [a, b] = pts; ctx.arc(a[0], a[1], Math.hypot(b[0] - a[0], b[1] - a[1]), 0, Math.PI * 2); }
      else pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke(); ctx.restore();
    }
    // the Pin tool's ghost
    if (this.tool === 'pin' && this.cursor) {
      const at = this.snapped || snapPt(this.cursor, G);
      drawUnit(ctx, toScreen, view.scale, symView({ ...u, graphics: [], pins: [{ name: nextPinName(u), at, dir: pinDirLocal(at), length: 2 * G, type: 'passive' }] }), { at: [0, 0], rot: 0, mirror: false }, null, C, { alpha: 0.5 });
    }
  }

  // ---------------------------------------------------------------- commands

  edit(label, fn) {
    if (!this.draft) return null;
    if (this.readOnly) { toast('Built-in symbols are read-only.', 'info', 2200); return null; }
    return this.history.transact(label, fn);
  }
  undo() { this.history.undo(); }
  redo() { this.history.redo(); }

  setTool(t) {
    if (!LIB_TOOLS[t]) return;
    if (this.tool === 'line' && this.drawing) this.finishLine();
    this.tool = t; this.drawing = null;
    if (t !== 'select') this.selection.clear();
    if (this.ws) this.ws.view.canvas.style.cursor = t === 'select' ? '' : 'crosshair';
    this.refresh();
  }

  _selSig() { return [...this.selection].sort().join(); }

  /** Show the selection's Properties card, until the selection changes or it's closed. */
  openProperties() {
    if (!this.selection.size) return;
    this._propsFor = this._selSig(); this._propsClosed = null;
    this.cards.card('props').toggle(true);
    this.refresh();
  }

  closeProperties() { this._propsFor = null; this._propsClosed = this._selSig(); this.cards.card('props').toggle(false); this.refresh(); }

  /** Right-click: select what's under the pointer and offer what applies to it. */
  contextMenu(e) {
    if (!this.active || !this.draft) return;
    if (this.tool !== 'select') { this.setTool('select'); return; }
    const v = this.ws.view, w = v.view.toWorld(v.local(e));
    const hit = this.hitTest(w, 5 / v.view.scale);
    if (hit && !this.selection.has(hit)) this.selection = new Set([hit]);
    if (!hit) this.selection.clear();
    this.refresh();
    const at = { x: e.clientX, y: e.clientY };
    if (!hit) { popupMenu([{ label: 'Fit in view', icon: 'fit', shortcut: 'Home', onClick: () => this.fit() }], at); return; }
    const turn = [...this.selection].some((x) => x.startsWith('pin:'));
    popupMenu([{ label: 'Properties…', icon: 'sliders', shortcut: 'Double-click', onClick: () => this.openProperties() }, 'sep',
      turn ? { label: 'Turn', icon: 'rotate', shortcut: 'R', onClick: () => this.rotatePins() } : null,
      { label: 'Delete', icon: 'trash', shortcut: 'Del', onClick: () => this.deleteSelection() }], at);
  }

  /** The context strip: actions for the selection (only while this editor is the one shown). */
  _updateStrip() {
    const s = this.strip;
    if (!s || !this.ws) return;
    if (!this.active || this.tool !== 'select' || !this.selection.size) { s.hide(); return; }
    const sel = [...this.selection];
    const nK = sel.filter((x) => x.startsWith('pin:')).length, nG = sel.length - nK;
    const what = [[nK, 'pin'], [nG, 'shape']].filter(([k]) => k).map(([k, w]) => `${k} ${w}${k === 1 ? '' : 's'}`).join(', ');
    s.show(`sel|${sel.sort().join()}|${!!this.cards?.card('props')?.isOpen}`, () => [stripLabel(what, nK ? 'pin' : 'select'), stripSep(),
      nK ? stripButton({ icon: 'rotate', title: 'Turn the selected pins (R)', onClick: () => this.rotatePins() }) : null,
      stripButton({ icon: 'trash', title: 'Delete (Del)', danger: true, onClick: () => this.deleteSelection() }),
      stripSep(), stripProps({ open: !!this.cards?.card('props')?.isOpen, onToggle: () => (this.cards.card('props').isOpen ? this.closeProperties() : this.openProperties()) })]);
  }

  deleteSelection() {
    if (!this.selection.size) return;
    const sel = [...this.selection];
    this.edit('Delete', (p) => {
      const u = p;
      const pins = new Set(sel.filter((s) => s.startsWith('pin:')).map((s) => +s.slice(4)));
      const gs = new Set(sel.filter((s) => s.startsWith('g:')).map((s) => +s.slice(2)));
      u.pins = u.pins.filter((_, i) => !pins.has(i));
      u.graphics = u.graphics.filter((_, i) => !gs.has(i));
    });
    this.selection.clear();
    this.refresh();
  }

  rotatePins() {
    const pins = [...this.selection].filter((s) => s.startsWith('pin:')).map((s) => +s.slice(4));
    if (!pins.length) return;
    this.edit('Turn pins', (p) => { for (const i of pins) { const pin = p.pins[i]; pin.dir = ROTATE_DIR[pin.dir] || 'R'; } });
  }

  onModKey(e) {
    void e; // Ctrl+S: nothing to do, every edit is already in the Library
    return false;
  }

  onKey(e) {
    const k = e.key.toLowerCase();
    if (e.key === 'Escape') {
      if (this.drawing) { if (this.tool === 'line' && this.drawing.length > 1) this.finishLine(); else { this.drawing = null; this.refresh(); } }
      else if (this.tool !== 'select') this.setTool('select');
      else if (this.selection.size) { this.selection.clear(); this.refresh(); }
      return true;
    }
    if (e.key === 'Enter' && this.tool === 'line' && this.drawing) { this.finishLine(); return true; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.selection.size) { this.deleteSelection(); return true; }
    if (k === 'r') { this.rotatePins(); return true; }
    const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (arrows[e.key] && this.selection.size) {
      const step = [...this.selection].some((s) => s.startsWith('pin:')) ? this.grid.main : this.grid.main / 2;
      const [dx, dy] = arrows[e.key];
      this.edit('Move', (p) => moveItems(p, this.selection, [dx * step, dy * step]));
      return true;
    }
    for (const [id, t] of Object.entries(LIB_TOOLS)) if (k === t.key && this.draft) { this.setTool(id); return true; }
    return false;
  }
}

/** A Symbol as drawUnit draws it: Pins keyed by name, with no Pad numbers (those come from Parts). */
const symView = (sym) => ({ ...sym, pins: sym.pins.map((p) => ({ ...p, key: p.name, number: '' })) });

/** The next Pin name: the lowest whole number not used as a name. */
export function nextPinName(sym) {
  const used = new Set(sym.pins.map((p) => p.name));
  let n = 1;
  while (used.has(String(n))) n++;
  return String(n);
}

/** Which way a Pin at `at` points into the body (as core/library pinDirToward). */
function pinDirLocal([x, y]) {
  if (Math.abs(x) >= Math.abs(y)) return x <= 0 ? 'R' : 'L';
  return y <= 0 ? 'D' : 'U';
}

/** Move the selected Pins and graphics of a Unit by `delta`. */
export function moveItems(unit, selection, [dx, dy]) {
  const mv = ([x, y]) => [x + dx, y + dy];
  for (const s of selection) {
    const [k, i] = s.split(':');
    if (k === 'pin') { const p = unit.pins[+i]; if (p) p.at = mv(p.at); continue; }
    const g = unit.graphics[+i];
    if (!g) continue;
    for (const key of ['a', 'b', 'c', 'at', 'start', 'mid', 'end']) if (g[key]) g[key] = mv(g[key]);
    if (g.pts) g.pts = g.pts.map(mv);
  }
}
