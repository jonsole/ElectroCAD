// The Part page (#111): a Part of the open Library on one page, as Eagle's device editor shows a
// device set. Its fields; its Units, each showing a Symbol of the Library; its Footprint variants,
// each with its Connect status; and what is still wrong. Edits go straight into the Library (the
// Library tab saves it) and have their own undo history. A Built-in Part is shown read-only, with
// a button to copy it into one of your Libraries.
import { h, button, popupMenu, toast } from '../ui/dom.js';
import { ContextStrip, stripLabel, stripSep, stripButton } from '../ui/contextStrip.js';
import { History } from '../core/history.js';
import { PART_CATEGORIES, unitName, addLibraryFootprint, addLibrarySymbol } from '../core/library.js';
import { librarySource, unitView, connectStatus, partMakeupProblems, autoConnect, pinText, variantName, partPins } from '../core/parts.js';
import { unitThumbnail, drawFootprintPreview } from '../schematic/render.js';
import { openFootprintPicker, openSymbolPicker } from './fppicker.js';

export class PartPage {
  constructor(app, host) {
    this.app = app;
    this.host = host;            // the Library tab: opens Symbols and Footprints, saves the Library
    this.ownHistory = true;
    this.lib = null; this.partId = null; this.readOnly = false;
    this.draft = null;
    this.history = new History(() => this.draft, (d) => { this.draft = d; }, () => { this._commit(); this.refresh(); });
    this.el = h('div', { class: 'part-page', hidden: true, role: 'region', 'aria-label': 'Part' });
    this.strip = new ContextStrip('Unit or footprint actions', 'library-part');
    this.sel = null; // the selected card: { list: 'units' | 'footprints', i }
  }

  get active() { return this.app.libMode === 'part'; }
  get src() { return librarySource(this.lib); }

  open(lib, partId, readOnly = false) {
    if (this.lib === lib && this.partId === partId && this.draft) { this.refresh(); return; }
    this.lib = lib; this.partId = partId; this.readOnly = readOnly; this.sel = null;
    this.draft = structuredClone(lib.parts[partId]);
    this.history.clear();
    this.refresh();
  }

  close() { this.lib = null; this.partId = null; this.draft = null; this.history.clear(); this.refresh(); }

  _commit() {
    if (!this.draft || this.readOnly || !this.lib?.parts?.[this.partId]) return;
    // the Library tab keeps the version (it goes up once a session): don't write the draft's over it
    this.lib.parts[this.partId] = { ...structuredClone(this.draft), origin: this.lib.parts[this.partId].origin };
    this.host.changed(this.lib, { part: this.partId });
  }

  edit(label, fn) {
    if (!this.draft) return null;
    if (this.readOnly) { toast('Built-in parts are read-only: Copy to my library first.', 'info', 2500); return null; }
    return this.history.transact(label, fn);
  }
  undo() { this.history.undo(); }
  redo() { this.history.redo(); }

  // the Library tab's editor interface (the page covers the canvas)
  toolbar() {
    this.btn = {
      undo: button({ icon: 'undo', title: 'Undo (Ctrl+Z)', onClick: () => this.undo() }),
      redo: button({ icon: 'redo', title: 'Redo (Ctrl+Shift+Z)', onClick: () => this.redo() }),
    };
    return [this.btn.undo, this.btn.redo];
  }
  tools() { return []; }
  chips() { return []; }
  draw() {}
  status() { return this.draft ? `Part ${this.draft.name}${this.readOnly ? ' (read-only)' : ''} · ${this.lib?.name || ''} · ${this.draft.units.length} unit${this.draft.units.length === 1 ? '' : 's'} · ${this.draft.footprints.length} footprint${this.draft.footprints.length === 1 ? '' : 's'}` : 'No part open'; }
  onKey(e) {
    if (!this.selected) return false;
    if (e.key === 'Escape') { this.select(null); return true; }
    if (e.key === 'Delete' || e.key === 'Backspace') { this.deleteSelected(); return true; }
    if (e.key === 'Enter') { this.editSelected(); return true; }
    return false;
  }

  onModKey(e) { if (e.key.toLowerCase() === 'd' && this.selected) { this.duplicateSelected(); return true; } return false; }

  refresh() {
    if (this.btn) { this.btn.undo.disabled = !this.history.canUndo; this.btn.redo.disabled = !this.history.canRedo; }
    this.el.hidden = !this.active;
    if (!this.active) { this.strip?.hide(); return; }
    this.render();
    this.host.ws?.renderBar?.();
  }

  // ---------------------------------------------------------------- the page

  render() {
    this.updateStrip();
    const d = this.draft;
    if (!d) { this.renderOverview(); return; }
    const C = this.app.canvasColors('schematic');
    const ro = this.readOnly;
    const text = (label, key, opts = {}) => {
      const input = h('input', { class: 'input', type: 'text', value: d[key] ?? '', 'aria-label': label, spellcheck: false, placeholder: opts.placeholder || '', disabled: ro });
      input.addEventListener('change', () => this.edit(label, (p) => { const v = input.value.trim(); if (v || !opts.required) p[key] = v; }));
      input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') input.blur(); });
      return h('label', { class: `pp-field ${opts.cls || ''}` }, h('span', {}, label), input);
    };
    const cat = h('select', { class: 'select', 'aria-label': 'Category', disabled: ro }, ...PART_CATEGORIES.map((c) => h('option', { value: c }, c)));
    cat.value = d.category || 'Other';
    cat.addEventListener('change', () => this.edit('Category', (p) => { p.category = cat.value; }));
    const problems = partMakeupProblems(this.src, d);
    if (!d.units.length) problems.unshift('Add a unit: the symbol it shows on the Schematic.');
    if (!d.footprints.length) problems.push('Add a footprint, so it can go on the Board.');
    this.el.replaceChildren(
      h('div', { class: 'pp-head' },
        h('h2', {}, d.name, ro ? h('span', { class: 'pp-ro' }, 'Built-in, read-only') : null),
        ro ? button({ label: 'Copy to my library…', icon: 'copy', cls: 'btn-primary', onClick: (e) => this.host.copyPartMenu(this.lib, d, e.currentTarget) }) : null),
      h('section', { class: 'pp-fields' },
        text('Name', 'name', { required: true, cls: 'wide' }), text('Prefix', 'prefix', { placeholder: 'U', required: true }), text('Value', 'defaultValue'),
        h('label', { class: 'pp-field' }, h('span', {}, 'Category'), cat), text('Manufacturer', 'manufacturer', { placeholder: 'Generic' }),
        text('Description', 'description', { cls: 'wide', placeholder: 'What it is' }), text('Keywords', 'keywords', { cls: 'wide', placeholder: 'for the picker search' })),
      h('section', { class: 'pp-section' },
        h('div', { class: 'pp-title' }, h('h3', {}, 'Units'), h('span', { class: 'pp-sub' }, 'Each is placed on the Schematic on its own (U1A, U1B…) and shows a Symbol · drag to reorder'),
          ro ? null : button({ label: 'Add unit', icon: 'plus', cls: 'btn-outline btn-xs', onClick: (e) => this.addUnitMenu(e.currentTarget) })),
        h('div', { class: 'pp-cards' }, ...d.units.map((u, i) => this.unitCard(u, i, C)), d.units.length ? null : h('div', { class: 'pp-none' }, 'No units yet.'))),
      h('section', { class: 'pp-section' },
        h('div', { class: 'pp-title' }, h('h3', {}, 'Footprints'), h('span', { class: 'pp-sub' }, 'Each variant joins the pins to its pads; a Component chooses one · drag to reorder (the first is the default)'),
          ro ? null : button({ label: 'Add footprint', icon: 'plus', cls: 'btn-outline btn-xs', onClick: () => this.addFootprintMenu() })),
        h('div', { class: 'pp-cards' }, ...d.footprints.map((v, i) => this.variantCard(v, i)), d.footprints.length ? null : h('div', { class: 'pp-none' }, 'No footprints yet.'))),
      problems.length
        ? h('section', { class: 'pp-problems lib-problems', role: 'status' }, h('b', {}, 'To finish this part:'), h('ul', {}, ...problems.map((x) => h('li', {}, x))))
        : h('section', { class: 'pp-ok lib-ok' }, 'Ready to place: every pin has a pad in every footprint.'),
    );
  }

  /** No Part open: the open Library's Parts as tiles (click one to open it). */
  renderOverview() {
    const lib = this.host.lib;
    if (!lib) { this.el.replaceChildren(h('div', { class: 'pp-empty' }, 'Open a Library on the Libraries card.')); return; }
    const C = this.app.canvasColors('schematic');
    const parts = Object.values(lib.parts || {}).filter((p) => Array.isArray(p.footprints)).sort((a, b) => a.name.localeCompare(b.name));
    const src = librarySource(lib);
    const tile = (p) => {
      const view = p.units.length ? unitView(src, p, 0, p.footprints[0] || null) : null;
      return h('button', { class: 'pp-tile', type: 'button', title: `Open ${p.name}`, dataset: { part: p.id }, onClick: () => this.host.openItem('part', p.id) },
        h('img', { alt: '', src: view ? unitThumbnail(view, C, 150) : '', style: { background: C.paper || C.background } }),
        h('span', { class: 'pp-tile-name' }, p.name),
        h('span', { class: 'pp-tile-meta' }, `${p.units.length > 1 ? `${p.units.length} units · ` : ''}${p.footprints.map((v) => v.name).join(', ') || 'no footprint'}`));
    };
    const ro = this.host.readOnly;
    this.el.replaceChildren(
      h('div', { class: 'pp-head' }, h('h2', {}, lib.name, ro ? h('span', { class: 'pp-ro' }, 'Built-in, read-only') : null),
        ro ? null : button({ label: 'New part…', icon: 'plus', cls: 'btn-primary', onClick: () => this.host.newPartWizard() })),
      h('p', { class: 'side-note' }, `${parts.length} part${parts.length === 1 ? '' : 's'}, ${Object.keys(lib.symbols || {}).length} symbols, ${Object.keys(lib.footprints || {}).length} footprints. Click a part to open it; the tree on the left has its symbols and footprints too.`),
      parts.length ? h('div', { class: 'pp-tiles' }, ...parts.map(tile)) : h('div', { class: 'pp-empty' }, ro ? 'No parts.' : 'No parts yet: New part… makes one.'));
  }

  unitCard(u, i, C) {
    const d = this.draft, ro = this.readOnly;
    const sym = this.src.symbol(u.symbol);
    const view = unitView(this.src, d, i, d.footprints[0] || null);
    const img = h('img', { alt: '', src: view ? unitThumbnail(view, C, 220, { labels: true, height: 150 }) : '', class: 'pp-thumb', style: { background: C.paper || C.background } });
    const name = h('input', { class: 'input pp-unit-name', type: 'text', value: u.name, 'aria-label': 'Unit name', disabled: ro, title: 'The Unit\'s name: U1A, U1B… use it' });
    name.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') name.blur(); });
    name.addEventListener('change', () => this.renameUnit(i, name.value.trim()));
    return this.dragCard(h('div', { class: 'pp-card', dataset: { unit: u.name } },
      img,
      h('div', { class: 'pp-card-row' }, name,
        h('button', { class: 'pp-link', type: 'button', title: 'Open the Symbol (shared by every Part that uses it)', onClick: () => this.host.openItem('symbol', u.symbol, { from: this.partId }) }, sym ? sym.name : `${u.symbol} (missing)`)),
      h('div', { class: 'pp-card-meta' }, `${sym?.pins.length ?? 0} pin${sym?.pins.length === 1 ? '' : 's'}`),
    ), 'units', i);
  }

  variantCard(v, i) {
    const ro = this.readOnly;
    const fp = this.src.footprint(v.footprint);
    const c = h('canvas', { width: 220, height: 150, class: 'pp-thumb' });
    if (fp) drawFootprintPreview(c, fp, this.app.canvasColors('board'));
    const st = connectStatus(this.src, this.draft, v);
    const ok = st.footprint && !st.pins.length && !st.missing.length;
    const name = h('input', { class: 'input pp-unit-name', type: 'text', value: v.name, 'aria-label': 'Variant name', disabled: ro, title: 'Shown in the part picker (0805, SOIC-8…)' });
    name.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') name.blur(); });
    name.addEventListener('change', () => { if (name.value.trim()) this.edit('Rename footprint variant', (p) => { p.footprints[i].name = name.value.trim(); }); });
    const status = !st.footprint ? 'Its footprint is missing'
      : `${st.connected} / ${st.total} pins connected${st.pads.length ? ` · ${st.pads.length} pad${st.pads.length === 1 ? '' : 's'} unused` : ''}${st.missing.length ? ` · ${st.missing.length} to pads it hasn't got` : ''}`;
    return this.dragCard(h('div', { class: 'pp-card', dataset: { variant: v.id } },
      c,
      h('div', { class: 'pp-card-row' }, name,
        h('button', { class: 'pp-link', type: 'button', title: 'Open the Footprint (shared by every Part that uses it)', onClick: () => this.host.openItem('footprint', v.footprint, { from: this.partId }) }, fp ? fp.name : `${v.footprint} (missing)`)),
      h('div', { class: 'pp-card-meta ' + (ok ? 'pp-good' : 'pp-bad'), title: st.pins.length ? `Not connected: ${st.pins.map((p) => (this.draft.units.length > 1 ? `${p.unit}.` : '') + pinText(p.pin)).join(', ')}` : '' }, status),
    ), 'footprints', i);
  }

  /**
   * Cards in a row reorder by dragging (#112): drop one before or after another. The first footprint
   * is the default for a new Component.
   */
  dragCard(card, list, i) {
    // click selects it (the context toolbar has its actions); double-click edits it
    const sel = this.sel?.list === list && this.sel.i === i;
    card.classList.toggle('sel', sel);
    card.addEventListener('click', (e) => { if (e.target.closest('input, button')) return; this.select(list, i); });
    card.addEventListener('dblclick', (e) => { if (e.target.closest('input, button')) return; this.select(list, i); this.editSelected(); });
    card.addEventListener('contextmenu', (e) => { if (e.target.closest('input')) return; e.preventDefault(); this.select(list, i); this.cardMenu({ x: e.clientX, y: e.clientY }); });
    if (this.readOnly) return card;
    card.draggable = true;
    card.classList.add('pp-drag');
    card.title = list === 'footprints' ? 'Drag to reorder: the first is the default for a new part' : 'Drag to reorder';
    // fields and buttons inside work as usual; the card drags from anywhere else
    for (const el of card.querySelectorAll('input, button')) { el.draggable = false; el.addEventListener('dragstart', (e) => e.preventDefault()); }
    card.addEventListener('dragstart', (e) => {
      if (e.target !== card) return;
      this._drag = { list, i };
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', `${list}:${i}`); } catch { /* some browsers */ }
      card.classList.add('dragging');
    });
    card.addEventListener('dragend', () => { this._drag = null; card.classList.remove('dragging'); this.el.querySelectorAll('.drop-before, .drop-after').forEach((x) => x.classList.remove('drop-before', 'drop-after')); });
    const side = (e) => { const r = card.getBoundingClientRect(); return e.clientX < r.left + r.width / 2 ? 'before' : 'after'; };
    card.addEventListener('dragover', (e) => {
      if (this._drag?.list !== list) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const sd = side(e);
      card.classList.toggle('drop-before', sd === 'before'); card.classList.toggle('drop-after', sd === 'after');
    });
    card.addEventListener('dragleave', () => card.classList.remove('drop-before', 'drop-after'));
    card.addEventListener('drop', (e) => {
      if (this._drag?.list !== list) return;
      e.preventDefault();
      const from = this._drag.i;
      let to = side(e) === 'before' ? i : i + 1;
      if (from < to) to--;
      this._drag = null;
      if (to !== from) this.move(list, from, to);
    });
    return card;
  }

  // ---------------------------------------------------------------- the selected card and its toolbar

  select(list, i) { this.sel = list ? { list, i } : null; this.render(); }

  /** The selected Unit or variant: { list, i, item }, or null. */
  get selected() {
    const s = this.sel, item = s && this.draft?.[s.list]?.[s.i];
    return item ? { ...s, item } : null;
  }

  editSelected() {
    const s = this.selected;
    if (!s) return;
    if (s.list === 'units') this.host.openItem('symbol', s.item.symbol, { from: this.partId });
    else this.host.openItem('footprint', s.item.footprint, { from: this.partId });
  }

  duplicateSelected() {
    const s = this.selected;
    if (!s || this.readOnly) return;
    if (s.list === 'units') this.duplicateUnit(s.i); else this.duplicateVariant(s.i);
    this.select(s.list, s.i + 1);
  }

  /** Right-click on a card (#124): what can be done with that Unit or footprint. */
  cardMenu(at) {
    const s = this.selected;
    if (!s) return;
    const unit = s.list === 'units', ro = this.readOnly;
    popupMenu([
      { label: unit ? 'Edit symbol' : 'Edit footprint', icon: 'external', shortcut: 'Enter', onClick: () => this.editSelected() },
      ...(ro ? [] : [
        { label: 'Rename', icon: 'ltext', onClick: () => this.renameSelected() },
        { label: unit ? 'Replace symbol…' : 'Replace footprint…', icon: 'swapVert', onClick: () => this.replaceSelected() },
        { label: 'Duplicate', icon: 'duplicate', shortcut: 'Ctrl+D', onClick: () => this.duplicateSelected() },
        unit ? null : { label: 'Connect…', icon: 'wire', onClick: () => this.connectMenu(s.i, at) },
        'sep',
        { label: 'Delete', icon: 'trash', shortcut: 'Del', danger: true, onClick: () => this.deleteSelected() },
      ]),
    ].filter(Boolean), at);
  }

  /** Rename the selected card: its name field, with the name selected. */
  renameSelected() {
    const s = this.selected;
    if (!s || this.readOnly) return;
    const card = this.el.querySelector(s.list === 'units' ? `.pp-card[data-unit="${CSS.escape(s.item.name)}"]` : `.pp-card[data-variant="${CSS.escape(s.item.id)}"]`);
    const input = card?.querySelector('input.pp-unit-name');
    if (input) { input.focus(); input.select(); }
  }

  /** Replace the selected Unit's Symbol, or the selected variant's Footprint, from the pickers. */
  replaceSelected() {
    const s = this.selected;
    if (!s || this.readOnly) return;
    if (s.list === 'units') {
      this.symbolMenu(null, (id) => this.edit('Replace symbol', (p) => {
        p.units[s.i].symbol = id;
        for (const v of p.footprints) autoConnect(this.src, p, v, 'name', { replace: false });
      }), { title: `Replace unit ${s.item.name}'s symbol`, addLabel: 'Replace' });
      return;
    }
    const n = partPins(this.src, this.draft).length;
    openFootprintPicker(this.host, {
      lib: this.lib, pins: n || null, title: `Replace footprint ${s.item.name}`,
      onPick: (l, id, fp) => this.replaceFootprint(s.i, l === this.lib ? id : addLibraryFootprint(this.lib, fp)),
    });
  }

  /** Variant `i` uses Footprint `fpId` instead: its connections kept where the new one has those pads, the rest by name. */
  replaceFootprint(i, fpId) {
    const fp = this.lib.footprints[fpId];
    if (!fp) return;
    const pads = new Set(fp.pads.map((q) => String(q.number)).filter(Boolean));
    this.edit(`Replace with ${fp.name}`, (p) => {
      const v = p.footprints[i];
      v.footprint = fpId;
      v.connect = v.connect.map((c) => ({ ...c, pads: c.pads.filter((x) => pads.has(String(x))) })).filter((c) => c.pads.length);
      autoConnect(this.src, p, v, 'name', { replace: false });
    });
  }

  deleteSelected() {
    const s = this.selected;
    if (!s || this.readOnly) return;
    this.sel = null;
    if (s.list === 'units') this.removeUnit(s.i); else this.edit('Remove footprint', (p) => { p.footprints.splice(s.i, 1); });
  }

  /** The context toolbar: what can be done with the selected Unit or footprint. */
  updateStrip() {
    const st = this.strip;
    if (!st) return;
    const s = this.active && this.selected;
    if (!s) { st.hide(); return; }
    const unit = s.list === 'units', ro = this.readOnly;
    const name = unit ? `Unit ${s.item.name}` : `Footprint ${s.item.name}`;
    st.show(`pp|${s.list}|${s.i}|${name}|${ro}`, () => [stripLabel(name, unit ? 'schematic' : 'pad'), stripSep(),
      stripButton({ icon: 'pencil', label: 'Edit', title: unit ? 'Edit its Symbol (Enter, or double-click the card)' : 'Edit its Footprint (Enter, or double-click the card)', onClick: () => this.editSelected() }),
      ro ? null : stripButton({ icon: 'duplicate', label: 'Duplicate', title: unit ? 'Another Unit showing the same Symbol (Ctrl+D)' : 'A copy of the Footprint as another variant, its pins on the same pads (Ctrl+D)', onClick: () => this.duplicateSelected() }),
      ro ? null : unit
        ? stripButton({ icon: 'swapVert', label: 'Replace…', title: 'Show another Symbol (right-click the card for more)', onClick: () => this.replaceSelected() })
        : stripButton({ icon: 'swapVert', label: 'Replace…', title: 'Use another Footprint, keeping the connections it can (right-click the card for more)', onClick: () => this.replaceSelected() }),
      ro || unit ? null : stripButton({ icon: 'wire', label: 'Connect…', title: 'Which pad each pin goes to', onClick: (e) => this.connectMenu(s.i, e.currentTarget) }),
      ro ? null : stripSep(),
      ro ? null : stripButton({ icon: 'trash', title: 'Delete (Del)', danger: true, onClick: () => this.deleteSelected() })]);
  }

  /** Move a Unit or footprint variant from `from` to `to` in its list. */
  move(list, from, to) {
    this.edit(list === 'units' ? 'Move unit' : 'Move footprint', (p) => { const [x] = p[list].splice(from, 1); p[list].splice(to, 0, x); });
  }

  /** Another Unit showing the same Symbol, after this one; named with the next free letter. */
  duplicateUnit(i) {
    this.edit('Duplicate unit', (p) => {
      const names = new Set(p.units.map((u) => u.name));
      let k = p.units.length, name = unitName(k);
      while (names.has(name)) name = unitName(++k);
      p.units.splice(i + 1, 0, { ...p.units[i], name });
      for (const v of p.footprints) autoConnect(this.src, p, v, 'name', { replace: false });
    });
  }

  /** A copy of variant `i`'s Footprint (a new Library item), as a new variant after it with the same connections. */
  duplicateVariant(i) {
    const v = this.draft.footprints[i], fp = this.src.footprint(v.footprint);
    if (!fp) return;
    const names = new Set(Object.values(this.lib.footprints).map((f) => f.name));
    let name = `${fp.name} copy`;
    for (let k = 2; names.has(name); k++) name = `${fp.name} copy ${k}`;
    const fpId = addLibraryFootprint(this.lib, { ...structuredClone(fp), name });
    this.edit('Duplicate footprint', (p) => {
      const ids = new Set(p.footprints.map((x) => x.id));
      let id = `${v.id}-copy`;
      for (let k = 2; ids.has(id); k++) id = `${v.id}-copy${k}`;
      p.footprints.splice(i + 1, 0, { id, name: `${v.name} copy`, footprint: fpId, connect: structuredClone(v.connect) });
    });
  }

  // ---------------------------------------------------------------- Units

  /** Choose a Symbol in the symbol picker (#120): one of this Library's, or another's (copied in); `pick` gets its id here. */
  symbolMenu(_anchor, pick, { title = 'Choose a symbol', addLabel = 'Choose' } = {}) {
    openSymbolPicker(this.host, {
      lib: this.lib, title, addLabel,
      onPick: (l, id, sym) => pick(l === this.lib ? id : addLibrarySymbol(this.lib, sym)),
      onNew: () => { const id = this.host.newSymbol(this.draft.name); if (id) pick(id); },
    });
  }

  addUnitMenu(anchor) {
    this.symbolMenu(anchor, (id) => {
      this.edit('Add unit', (p) => {
        const names = new Set(p.units.map((u) => u.name));
        let k = p.units.length, name = unitName(k);
        while (names.has(name)) name = unitName(++k);
        p.units.push({ name, symbol: id });
        // every variant connects the new Unit's pins by name where it can
        for (const v of p.footprints) autoConnect(this.src, p, v, 'name', { replace: false });
      });
    }, { title: `Add a unit to ${this.draft.name}`, addLabel: 'Add' });
  }

  renameUnit(i, name) {
    const d = this.draft;
    if (!name || name === d.units[i].name) return;
    if (d.units.some((u, k) => k !== i && u.name === name)) { toast(`There is already a unit ${name}.`, 'warn'); this.render(); return; }
    const old = d.units[i].name;
    this.edit('Rename unit', (p) => {
      p.units[i].name = name;
      for (const v of p.footprints) for (const c of v.connect) if (c.unit === old) c.unit = name;
    });
  }

  removeUnit(i) {
    const name = this.draft.units[i].name;
    this.edit(`Remove unit ${name}`, (p) => {
      p.units.splice(i, 1);
      for (const v of p.footprints) v.connect = v.connect.filter((c) => c.unit !== name);
    });
  }

  // ---------------------------------------------------------------- Footprints

  /** Add footprint: the picker (#118), showing the footprints with as many pads as the Part has pins. */
  addFootprintMenu() {
    const n = partPins(this.src, this.draft).length;
    openFootprintPicker(this.host, {
      lib: this.lib, pins: n || null, title: `Add a footprint to ${this.draft.name}`,
      onPick: (l, id, fp) => this.addVariant(l === this.lib ? id : addLibraryFootprint(this.lib, fp)),
      onNew: () => { const id = this.host.newFootprint(); if (id) this.addVariant(id); },
    });
  }

  /** A new variant on Footprint `fpId` of the Library, connected like the first variant, else by name. */
  addVariant(fpId) {
    const fp = this.lib.footprints[fpId];
    this.edit(`Add ${fp.name}`, (p) => {
      const ids = new Set(p.footprints.map((v) => v.id));
      let id = variantName(fpId, fp);
      for (let k = 2; ids.has(id); k++) id = `${variantName(fpId, fp)}-${k}`;
      const v = { id, name: id, footprint: fpId, connect: [] };
      if (p.footprints[0]) autoConnect(this.src, p, v, 'like', { from: p.footprints[0] });
      autoConnect(this.src, p, v, 'name', { replace: false });
      p.footprints.push(v);
    });
  }

  /** The Connect menu: the Connect view, or connect automatically, or clear. */
  connectMenu(i, anchor) {
    popupMenu([
      { label: 'Connect pins to pads…', icon: 'wire', onClick: () => this.host.openConnect(this.partId, this.draft.footprints[i].id) },
      'sep',
      { label: 'Auto: pins to pads of the same name', onClick: () => this.edit('Auto connect', (p) => { autoConnect(this.src, p, p.footprints[i], 'name'); }) },
      { label: 'Auto: pins in order to pads in order', onClick: () => this.edit('Auto connect', (p) => { autoConnect(this.src, p, p.footprints[i], 'order'); }) },
      i ? { label: `Auto: as ${this.draft.footprints[0].name}`, onClick: () => this.edit('Auto connect', (p) => { autoConnect(this.src, p, p.footprints[i], 'like', { from: p.footprints[0] }); }) } : null,
      { label: 'Clear', icon: 'trash', onClick: () => this.edit('Clear connections', (p) => { p.footprints[i].connect = []; }) },
    ], anchor);
  }
}
