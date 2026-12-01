// The Library tab (#111): Libraries as Eagle has them. The Libraries card lists every Library, each
// with an "In this project" switch (the Project's use-list: the part picker shows those Libraries'
// Parts). Open a Library and the Contents card lists its Parts, Symbols and Footprints; open one and
// the main area shows its Part page, the Symbol editor or the Footprint editor, with a breadcrumb
// (Library ▸ Part ▸ Symbol) to go back. Edits go into the Library at once and it is saved a moment
// later; Built-in is read-only.
import { h, icon, button, popupMenu, toast, confirmDialog, promptDialog } from '../ui/dom.js';
import { CardSet } from '../ui/cards.js';
import { newLibrary, newSymbol, newLibraryPart, newFootprint, addLibraryFootprint, addLibrarySymbol, symbolUsers, footprintUsers, copyPartToLibrary, bumpPart, renameLibrary, parseLibrary, serializeLibrary, mergeLibrary, libraryFromProject, slugId, LibraryError } from '../core/library.js';
import { platform } from '../platform.js';
import { importEagleLbr } from '../io/eagle/lbr.js';
import { isInline, bindLibrary } from '../core/parts.js';
import { BUILTIN_LIBRARY } from '../library/starter.js';
import { allFootprints } from '../library/footprints.js';
import { PartPage } from './partpage.js';
import { SymbolEditor } from './symeditor.js';
import { FootprintEditor } from './fpeditor.js';
import { ConnectView } from './connect.js';
import { newPartWizard } from './wizard.js';
import { openUpdates, updateCount } from './updates.js';
import { SYMBOL_KINDS, generateSymbol } from '../core/symgen.js';

const KINDS = { part: 'Part', symbol: 'Symbol', footprint: 'Footprint' };

export class LibraryTab {
  constructor(app) {
    this.app = app;
    this.page = new PartPage(app, this);
    this.sym = new SymbolEditor(app);
    this.fpe = new FootprintEditor(app);
    this.fpe.host = this;
    this.connect = new ConnectView(app, this);
    this.sym.onChange = (lib, id, renames) => { if (renames?.length) this.pinsRenamed(lib, id, renames); this.changed(lib, { symbol: id }); };
    this.fpe.onChange = (lib, id) => this.changed(lib, { footprint: id });
    this.libId = null;       // the open Library
    this.from = null;        // the Part a Symbol or Footprint was opened from (the breadcrumb)
    this.bumped = new Set(); // Parts whose version went up since the Library was opened
    this.query = '';
  }

  get libraries() { return [BUILTIN_LIBRARY, ...this.app.libraries]; }
  get lib() { return this.libraries.find((l) => l.id === this.libId) || null; }
  get readOnly() { return this.libId === BUILTIN_LIBRARY.id; }
  /** The editor the main area shows. */
  get editor() { return { part: this.page, symbol: this.sym, footprint: this.fpe, connect: this.connect }[this.app.libMode] || this.page; }

  // ---------------------------------------------------------------- opening

  /** Open a Library: its Contents card lists it; nothing in it is open yet. */
  openLibrary(id) {
    if (id === this.libId) { this.renderTree(); return; }
    this.libId = id;
    this.bumped.clear();
    this.page.close(); this.sym.close(); this.fpe.close();
    this.from = null;
    this.app.libMode = 'part';
    this.cards?.card('contents')?.toggle(true);
    this.setMode();
  }

  /** Open a Part, Symbol or Footprint of the open Library. `from`: the Part it was opened from. */
  openItem(kind, id, { from = null } = {}) {
    const lib = this.lib;
    if (!lib) return;
    const table = { part: lib.parts, symbol: lib.symbols, footprint: lib.footprints }[kind];
    if (!table?.[id]) { toast(`That ${kind} isn't in ${lib.name}.`, 'warn'); return; }
    this.from = kind === 'part' ? null : from;
    this.app.libMode = kind;
    if (kind === 'part') this.page.open(lib, id, this.readOnly);
    else if (kind === 'symbol') this.sym.open(lib, id, this.readOnly);
    else this.fpe.open(lib, id, this.readOnly);
    this.setMode();
  }

  /** The Connect view for a Part's footprint variant (#111 M3). */
  openConnect(partId, variantId) {
    const lib = this.lib;
    if (!lib?.parts[partId]) return;
    if (this.page.partId !== partId) this.page.open(lib, partId, this.readOnly);
    this.from = null;
    this.connect.open(variantId);
    this.app.libMode = 'connect';
    this.setMode();
  }

  /** Show the editor for app.libMode (the workspace wires this up). */
  setMode() { this.onMode?.(); this.refresh(); }

  // ---------------------------------------------------------------- saving

  /** Something in `lib` changed: raise the version of the Parts it touches (once a session), save soon. */
  changed(lib, what) {
    if (lib === BUILTIN_LIBRARY) return;
    bindLibrary(lib); // its (new) Part objects know their Library at once, for placing
    const parts = what.part ? [lib.parts[what.part]] : what.symbol ? symbolUsers(lib, what.symbol) : what.footprint ? footprintUsers(lib, what.footprint) : [];
    for (const p of parts) if (p && !this.bumped.has(p.id)) { bumpPart(p); this.bumped.add(p.id); }
    clearTimeout(this._save);
    this._save = setTimeout(() => this.app.saveLibrary(lib), 300);
    this.renderTree();
  }

  /** Pins of Symbol `symId` renamed ([[from, to]]): every Part showing it connects them by the new names. */
  pinsRenamed(lib, symId, renames) {
    const map = new Map(renames);
    const fix = (part) => {
      const units = new Set(part.units.filter((u) => u.symbol === symId).map((u) => u.name));
      for (const v of part.footprints || []) for (const c of v.connect || []) if (units.has(c.unit) && map.has(c.pin)) c.pin = map.get(c.pin);
    };
    for (const part of symbolUsers(lib, symId)) fix(part);
    if (this.page.lib === lib && this.page.draft) fix(this.page.draft); // the open Part page's copy too
  }

  /** Save now (Ctrl+S; switching Library). */
  async flush() {
    if (!this._save) return;
    clearTimeout(this._save); this._save = null;
    if (this.lib && !this.readOnly) await this.app.saveLibrary(this.lib);
  }

  // ---------------------------------------------------------------- items

  _writable() {
    if (!this.lib) { toast('Open a Library first.', 'info'); return null; }
    if (this.readOnly) { toast('Built-in is read-only: open one of your Libraries, or make one (New library).', 'info', 3000); return null; }
    return this.lib;
  }

  async newPart() {
    // with Built-in (or nothing) open: the first Library of the user's, made if there is none
    if (!this.lib || this.readOnly) {
      let mine = this.app.libraries[0];
      if (!mine) { mine = newLibrary('My parts', this.libraries.map((l) => l.id)); await this.app.saveLibrary(mine); }
      this.openLibrary(mine.id);
    }
    const lib = this._writable();
    if (!lib) return;
    const name = await promptDialog('New part', 'Name', 'New part');
    if (!name?.trim()) return;
    const part = newLibraryPart(lib, name.trim());
    this.changed(lib, {});
    this.openItem('part', part.id);
  }

  /** New part… : the wizard (#111 M4), in the open Library (your first one when Built-in is open). */
  async newPartWizard() {
    if (!this.lib || this.readOnly) {
      let mine = this.app.libraries[0];
      if (!mine) { mine = newLibrary('My parts', this.libraries.map((l) => l.id)); await this.app.saveLibrary(mine); }
      this.openLibrary(mine.id);
    }
    const lib = this._writable();
    if (lib) return newPartWizard(this, lib);
    return null;
  }

  /** A new Symbol in the open Library; returns its id (the Part page adds it to a Unit). */
  newSymbol(name = 'New symbol') {
    const lib = this._writable();
    if (!lib) return null;
    const id = newSymbol(lib, name);
    this.changed(lib, {});
    return id;
  }

  /** A new, empty Footprint in the open Library; returns its id. */
  newFootprint(name = 'New footprint') {
    const lib = this._writable();
    if (!lib) return null;
    const id = addLibraryFootprint(lib, { ...newFootprint(name), name: uniqueName(name, Object.values(lib.footprints || {}).map((f) => f.name)) });
    this.changed(lib, {});
    return id;
  }

  /** The Footprint editor's Generator… made one: into the open Library, and open it. */
  addFootprint(fp) {
    const lib = this._writable();
    if (!lib) return;
    const id = addLibraryFootprint(lib, fp);
    this.changed(lib, {});
    this.openItem('footprint', id);
  }

  /** Pick a built-in Footprint from a search (for a Part page's Add footprint). */
  pickFootprint(anchor, pick) {
    document.querySelectorAll('.fp-search-pop').forEach((x) => x.remove());
    const all = this._allFp ||= allFootprints();
    const input = h('input', { class: 'input', type: 'search', placeholder: 'Search footprints, e.g. SOIC-8 or 2x05', 'aria-label': 'Search footprints', spellcheck: false });
    const list = h('div', { class: 'fp-search-list', role: 'listbox' });
    const pop = h('div', { class: 'fp-search-pop menu' }, input, list);
    const close = () => { pop.remove(); document.removeEventListener('pointerdown', outside, true); };
    const outside = (e) => { if (!pop.contains(e.target)) close(); };
    const render = () => {
      const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
      const found = all.filter((f) => words.every((w) => f.name.toLowerCase().includes(w))).slice(0, 80);
      list.replaceChildren(...found.map((f) => {
        const b = h('button', { class: 'menu-item', type: 'button', role: 'option' }, h('span', { class: 'menu-label' }, f.name));
        b.addEventListener('click', () => { close(); pick(structuredClone(f)); });
        return b;
      }), found.length ? '' : h('div', { class: 'side-empty' }, 'No footprints match.'));
    };
    input.addEventListener('input', render);
    input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') close(); if (e.key === 'Enter') list.querySelector('.menu-item')?.click(); });
    document.body.append(pop);
    const r = anchor.getBoundingClientRect();
    Object.assign(pop.style, { left: `${Math.max(8, Math.min(r.left, window.innerWidth - 340))}px`, top: `${Math.max(8, Math.min(r.bottom + 4, window.innerHeight - 340))}px` });
    render();
    input.focus();
    setTimeout(() => document.addEventListener('pointerdown', outside, true));
  }

  /** Copy a Part (with its Symbols and Footprints) into one of the user's Libraries, and open it there. */
  copyPartMenu(src, part, anchor) {
    const mine = this.app.libraries;
    const go = async (lib) => {
      const copy = copyPartToLibrary(lib, src, part);
      await this.app.saveLibrary(lib);
      toast(`Copied ${part.name} into ${lib.name}.`, 'info', 2500);
      this.openLibrary(lib.id);
      this.openItem('part', copy.id);
    };
    popupMenu([
      ...mine.map((l) => ({ label: l.name, icon: 'folder', onClick: () => go(l) })),
      ...(mine.length ? ['sep'] : []),
      { label: 'New library…', icon: 'plus', onClick: async () => { const l = await this.createLibrary(false); if (l) go(l); } },
    ], anchor);
  }

  async deleteItem(kind, id) {
    const lib = this._writable();
    if (!lib) return;
    const table = { part: lib.parts, symbol: lib.symbols, footprint: lib.footprints }[kind];
    const name = table[id]?.name || id;
    const users = kind === 'symbol' ? symbolUsers(lib, id) : kind === 'footprint' ? footprintUsers(lib, id) : [];
    if (users.length) { toast(`${name} is used by ${users.map((u) => u.name).join(', ')}: take it off ${users.length === 1 ? 'that part' : 'those parts'} first.`, 'warn', 4000); return; }
    if (!(await confirmDialog(`Delete ${name}?`, `It goes from ${lib.name}. Projects that already use it keep their own copies.`, 'Delete', true))) return;
    delete table[id];
    if ((kind === 'part' && this.page.partId === id) || (kind === 'symbol' && this.sym.symId === id) || (kind === 'footprint' && this.fpe.fpId === id)) {
      ({ part: this.page, symbol: this.sym, footprint: this.fpe })[kind].close();
      this.app.libMode = 'part';
    }
    this.changed(lib, {});
    this.setMode();
  }

  async renameItem(kind, id) {
    const lib = this._writable();
    if (!lib) return;
    const table = { part: lib.parts, symbol: lib.symbols, footprint: lib.footprints }[kind];
    const n = await promptDialog(`Rename ${kind}`, 'Name', table[id].name);
    if (!n?.trim()) return;
    table[id].name = n.trim();
    // an open editor shows the new name
    if (kind === 'part' && this.page.partId === id) { this.page.draft.name = n.trim(); }
    if (kind === 'symbol' && this.sym.symId === id) { this.sym.draft.name = n.trim(); }
    if (kind === 'footprint' && this.fpe.fpId === id) { this.fpe.draft.name = n.trim(); }
    this.changed(lib, kind === 'part' ? { part: id } : { [kind]: id });
    this.refresh();
  }

  // ---------------------------------------------------------------- Libraries

  async createLibrary(open = true) {
    const name = await promptDialog('New library', 'Name', 'My parts');
    if (!name?.trim()) return null;
    const lib = newLibrary(name, this.libraries.map((l) => l.id));
    await this.app.saveLibrary(lib);
    if (open) this.openLibrary(lib.id);
    this.renderTree();
    return lib;
  }

  async renameLibrary(lib) {
    const n = await promptDialog('Rename library', 'Name', lib.name);
    if (!n) return;
    try { renameLibrary(lib, n); } catch (e) { toast(e.message, 'warn'); return; }
    await this.app.saveLibrary(lib);
    this.refresh();
  }

  async deleteLibrary(lib) {
    const n = Object.keys(lib.parts).length;
    if (!(await confirmDialog(`Delete ${lib.name}?`, `${n ? `Its ${n} part${n === 1 ? '' : 's'} will be gone from the picker. ` : ''}Projects that already use them keep their own copies.`, 'Delete', true))) return;
    await this.app.deleteLibrary(lib.id);
    if (this.libId === lib.id) { this.libId = null; this.page.close(); this.sym.close(); this.fpe.close(); this.app.libMode = 'part'; }
    this.setMode();
  }

  // ---------------------------------------------------------------- files (M2b)

  /** Open .ecadlib files: each becomes one of your Libraries (a copy with its own id if that id is taken). */
  async openFiles() {
    let files;
    try { files = await platform.importFiles('library'); } catch (e) { toast(`Couldn't read those files: ${e.message || e}`, 'error'); return; }
    let last = null;
    for (const f of files || []) {
      try {
        const lib = parseLibrary(f.text);
        const ids = this.libraries.map((l) => l.id);
        if (ids.includes(lib.id)) {
          // a Library with that id is already here: keep both (Projects know Libraries by id)
          const id = slugId(lib.name, ids);
          for (const part of Object.values(lib.parts)) part.origin = { ...(part.origin || {}), library: id };
          lib.id = id; lib.name = `${lib.name} (opened)`;
        }
        await this.app.saveLibrary(lib);
        last = lib;
      } catch (e) { toast(`${f.name}: ${e instanceof LibraryError ? e.message : e.message || e}`, 'error', 6000); }
    }
    if (last) { this.openLibrary(last.id); toast(`Opened ${last.name}.`, 'info', 2500); }
  }

  /** Save a Library as an .ecadlib file, to share it. */
  async exportLibrary(lib) {
    await this.flush();
    const r = await platform.exportFile(`${lib.name}.ecadlib`, serializeLibrary(lib), 'library');
    if (r) toast(`Saved ${r.name}.`, 'info', 2500);
  }

  /** Import Eagle .lbr files: each one Library, named after the file (merged into one of that name). */
  async importLbr() {
    let files;
    try { files = await platform.importFiles('lbr'); } catch (e) { toast(`Couldn't read those files: ${e.message || e}`, 'error'); return; }
    let last = null;
    for (const f of files || []) {
      const name = f.name.replace(/\.lbr$/i, '');
      try {
        const { library, report } = importEagleLbr(f.text, { name, takenIds: this.libraries.map((l) => l.id) });
        let lib = this.app.libraries.find((l) => l.name.toLowerCase() === name.toLowerCase());
        let note;
        if (lib) { const m = mergeLibrary(lib, library); note = `${m.added.length} parts added to ${lib.name}${m.reused ? `, ${m.reused} already there` : ''}`; } else { lib = library; note = `${Object.keys(lib.parts).length} parts, ${Object.keys(lib.symbols).length} symbols, ${Object.keys(lib.footprints).length} footprints`; }
        await this.app.saveLibrary(lib);
        last = lib;
        toast(`${f.name}: ${note}.${report.length ? ` ${report.join('; ')}.` : ''}`, 'info', 6000);
      } catch (e) { toast(`${f.name}: ${e.message || e}`, 'error', 6000); }
    }
    if (last) this.openLibrary(last.id);
  }

  /** A new Library holding the open Project's Parts (with their Symbols and Footprints); the Project uses it. */
  async fromProject() {
    const p = this.app.project;
    if (!p || !Object.keys(p.parts).length) { toast('This project has no parts yet.', 'info'); return; }
    const name = await promptDialog('Library from this project', 'Name', `${p.name} parts`);
    if (!name?.trim()) return;
    const lib = libraryFromProject(p, name.trim(), this.libraries.map((l) => l.id));
    await this.app.saveLibrary(lib);
    this.openLibrary(lib.id);
    this.setUse(lib.id, true);
    toast(`${lib.name}: ${Object.keys(lib.parts).length} parts from ${p.name}.`, 'info', 3000);
  }

  /** Is Library `id` in the open Project's use-list? */
  uses(id) { return (this.app.project?.libraries || []).includes(id); }

  /** Add a Library to the open Project's use-list, or take it off (one undo step on the Project). */
  setUse(id, on) {
    if (!this.app.project) return;
    const lib = this.libraries.find((l) => l.id === id);
    this.app.edit(on ? `Use library ${lib?.name || id}` : `Stop using library ${lib?.name || id}`, (p) => {
      const list = (p.libraries || []).filter((x) => x !== id);
      if (on) list.push(id);
      p.libraries = list;
    });
    this.app.workspace('schematic')?.editor?.librariesChanged?.();
    this.renderTree();
  }

  // ---------------------------------------------------------------- cards

  buildSide() {
    this.libsEl = h('div', { class: 'lib-list', role: 'tree', 'aria-label': 'Libraries' });
    this.search = h('input', { class: 'input', type: 'search', placeholder: 'Search this library', 'aria-label': 'Search this library' });
    this.search.addEventListener('input', () => { this.query = this.search.value; this.renderTree(); });
    this.search.addEventListener('keydown', (e) => e.stopPropagation());
    this.contentsEl = h('div', { class: 'lib-list lib-contents', role: 'tree', 'aria-label': 'Library contents' });
    this.cards = new CardSet('library-tree');
    this.cards.add({ id: 'libraries', title: 'Libraries', icon: 'library', cls: 'lib-side', tip: 'Libraries: open one to edit it; tick the ones this Project uses', body: [this.libsEl,
      h('div', { class: 'lib-actions' }, button({ icon: 'plus', label: 'New library', cls: 'btn-outline', onClick: () => this.createLibrary() }),
        button({ icon: 'import', label: 'Add…', cls: 'btn-outline', title: 'Open a library file, import an Eagle library, or make one from this project', onClick: (e) => popupMenu([
          { label: 'Open library file (.ecadlib)…', icon: 'folder', onClick: () => this.openFiles() },
          { label: 'Import Eagle library (.lbr)…', icon: 'import', onClick: () => this.importLbr() },
          { label: 'Library from this project…', icon: 'parts', onClick: () => this.fromProject() },
        ], e.currentTarget) }))] });
    this.cards.add({ id: 'contents', title: 'Contents', icon: 'parts', cls: 'lib-side', tip: 'The open Library: its Parts, Symbols and Footprints', body: [h('div', { class: 'side-search lib-search' }, icon('search', 16), this.search), this.contentsEl] });
    return this.cards;
  }

  /** The breadcrumb's Library menu: every Library (the open one ticked), then New library and Add…. */
  libraryMenu(anchor) {
    popupMenu([
      ...this.libraries.map((l) => ({ label: `${l.name} (${Object.keys(l.parts || {}).length} parts)${l === BUILTIN_LIBRARY ? ', read-only' : ''}`, icon: l === BUILTIN_LIBRARY ? 'library' : 'folder', checked: l.id === this.libId, onClick: () => this.openLibrary(l.id) })),
      'sep',
      { label: 'New library…', icon: 'plus', onClick: () => this.createLibrary() },
      { label: 'Open library file (.ecadlib)…', icon: 'folder', onClick: () => this.openFiles() },
      { label: 'Import Eagle library (.lbr)…', icon: 'import', onClick: () => this.importLbr() },
    ], anchor);
  }

  /** The toolbar's breadcrumb: Library ▸ Part ▸ Symbol (each a button back). */
  crumbs() {
    this.crumbEl = h('div', { class: 'lib-crumbs', role: 'navigation', 'aria-label': 'Where you are' });
    return this.crumbEl;
  }

  renderCrumbs() {
    const el = this.crumbEl;
    if (!el) return;
    const lib = this.lib;
    if (!lib) { el.replaceChildren(h('span', { class: 'crumb-note' }, 'No library open')); return; }
    // the Library: a menu to switch to another one
    const parts = [h('button', { class: 'crumb crumb-lib', type: 'button', title: 'Switch library', 'aria-haspopup': 'menu', onClick: (e) => this.libraryMenu(e.currentTarget) }, icon(lib === BUILTIN_LIBRARY ? 'library' : 'folder', 15), lib.name, h('span', { class: 'crumb-caret' }, '▾'))];
    const sep = () => h('span', { class: 'crumb-sep' }, '▸');
    const mode = this.app.libMode;
    const partId = mode === 'part' || mode === 'connect' ? this.page.partId : this.from;
    if (partId && lib.parts[partId]) parts.push(sep(), h('button', { class: 'crumb' + (mode === 'part' ? ' on' : ''), type: 'button', title: 'Back to the Part page', onClick: () => this.openItem('part', partId) }, lib.parts[partId].name));
    if (mode === 'connect' && this.connect.variant) parts.push(sep(), h('span', { class: 'crumb on' }, `Connect ${this.connect.variant.name}`));
    if (mode === 'symbol' && this.sym.draft) parts.push(sep(), h('span', { class: 'crumb on' }, `Symbol ${this.sym.draft.name}`));
    if (mode === 'footprint' && this.fpe.draft) parts.push(sep(), h('span', { class: 'crumb on' }, `Footprint ${this.fpe.draft.name}`));
    el.replaceChildren(...parts);
  }

  renderTree() {
    this.renderLibraries();
    this.renderContents();
  }

  renderLibraries() {
    const el = this.libsEl;
    if (!el) return;
    const proj = this.app.project;
    const row = (lib, builtin) => {
      const use = h('input', { type: 'checkbox', checked: this.uses(lib.id), disabled: !proj, title: 'In this project: the Schematic\'s part picker shows its Parts', 'aria-label': `Use ${lib.name} in this project` });
      use.addEventListener('change', () => this.setUse(lib.id, use.checked));
      use.addEventListener('click', (e) => e.stopPropagation());
      const n = Object.keys(lib.parts || {}).length;
      const open = this.libId === lib.id;
      return h('div', { class: 'lib-row lib-head lib-lib' + (open ? ' on' : ''), role: 'treeitem', 'aria-selected': String(open), dataset: { library: lib.id }, title: open ? `${lib.name} is open: the Contents card lists it` : `Open ${lib.name}`, onClick: () => this.openLibrary(lib.id) },
        h('label', { class: 'lib-use', title: 'In this project' }, use),
        icon(builtin ? 'library' : 'folder', 15), h('span', { class: 'lib-name' }, lib.name), h('span', { class: 'lib-count' }, `${n}`),
        h('span', { class: 'lib-open' + (open ? ' is-open' : '') }, open ? 'open' : 'Open'),
        builtin ? h('span', { class: 'lib-ver', title: 'Read-only' }, 'built-in') : button({ icon: 'settings', title: `${lib.name}: rename, delete`, cls: 'btn-ghost btn-xs', onClick: (e) => { e.stopPropagation(); popupMenu([
          { label: 'Rename…', icon: 'pencil', onClick: () => this.renameLibrary(lib) },
          { label: 'Export (.ecadlib)…', icon: 'export', onClick: () => this.exportLibrary(lib) },
          { label: 'Delete…', icon: 'trash', onClick: () => this.deleteLibrary(lib) }], e.currentTarget); } }));
    };
    // Libraries the Project uses that aren't on this computer: its placed Parts still work (they're copies)
    const known = new Set(this.libraries.map((l) => l.id));
    const missing = (proj?.libraries || []).filter((id) => !known.has(id));
    el.replaceChildren(
      h('div', { class: 'lib-cols' }, h('span', { title: 'Tick: this Project uses it (its Parts are in the part picker)' }, 'Use'), h('span', {}, 'Library')),
      ...this.libraries.map((l) => row(l, l === BUILTIN_LIBRARY)),
      ...missing.map((id) => h('div', { class: 'lib-row lib-missing', title: 'This Project uses a Library that isn\'t on this computer; the Parts it placed still work' }, icon('library', 15), h('span', { class: 'lib-name' }, `${id} (missing)`),
        button({ icon: 'close', title: 'Take it off this Project\'s list', cls: 'btn-ghost btn-xs', onClick: () => this.setUse(id, false) }))),
      (() => { const n = proj ? updateCount(this.app) : 0; return n ? h('div', { class: 'lib-updates' }, `${n} part${n === 1 ? '' : 's'} in this project ${n === 1 ? 'has' : 'have'} a newer version`, button({ label: 'Update…', cls: 'btn-outline btn-xs', onClick: () => openUpdates(this.app) })) : ''; })(),
      h('p', { class: 'side-note' }, `Click a Library to open it (or use the ▾ menu by its name at the top left).${proj ? ' Tick the ones this Project uses: the part picker shows their Parts.' : ''}`));
  }

  renderContents() {
    const el = this.contentsEl;
    if (!el) return;
    const lib = this.lib;
    // the card's title says which Library it lists
    const title = this.cards?.card('contents')?.el.querySelector('.insp-title');
    if (title) title.firstChild.textContent = lib ? `Contents of ${lib.name}` : 'Contents';
    if (!lib) { el.replaceChildren(h('p', { class: 'side-note' }, 'Open a Library on the Libraries card.')); return; }
    const q = this.query.trim().toLowerCase();
    const ro = this.readOnly;
    const mode = this.app.libMode;
    const openId = { part: this.page.partId, symbol: this.sym.symId, footprint: this.fpe.fpId }[mode];
    const section = (kind, title, table, add, extra = '') => {
      const items = Object.entries(table || {}).filter(([, x]) => !isInline(x)).sort((a, b) => a[1].name.localeCompare(b[1].name));
      const shown = items.filter(([, x]) => !q || `${x.name} ${x.keywords || ''}`.toLowerCase().includes(q));
      return h('div', { class: 'lib-group', dataset: { kind } },
        h('div', { class: 'lib-row lib-head lib-kind' }, h('span', { class: 'lib-name' }, title), h('span', { class: 'lib-count' }, String(items.length)),
          ro ? null : button({ icon: 'plus', title: `New ${kind}`, cls: 'btn-ghost btn-xs', onClick: add })),
        ...shown.slice(0, q ? 200 : 400).map(([id, x]) => h('button', {
          class: 'lib-row lib-part-row' + (mode === kind && openId === id ? ' on' : ''), type: 'button', role: 'treeitem', dataset: { [kind]: id },
          title: `Open ${x.name}`, onClick: () => this.openItem(kind, id),
          onContextmenu: (e) => { e.preventDefault(); if (!ro) popupMenu([{ label: 'Rename…', icon: 'pencil', onClick: () => this.renameItem(kind, id) }, { label: 'Delete…', icon: 'trash', onClick: () => this.deleteItem(kind, id) }], { x: e.clientX, y: e.clientY }); },
        }, h('span', { class: 'lib-part-name' }, x.name), extra ? h('span', { class: 'lib-ver' }, extra(x)) : null)),
        !items.length ? h('div', { class: 'side-note lib-empty' }, ro ? 'None.' : `No ${kind}s yet.`) : '');
    };
    el.replaceChildren(
      section('part', 'Parts', lib.parts, () => this.newPartWizard(), (p) => (p.units.length > 1 ? `×${p.units.length}` : '')),
      section('symbol', 'Symbols', lib.symbols, (e) => popupMenu([
        { label: 'Empty symbol', icon: 'plus', onClick: () => { const id = this.newSymbol(); if (id) this.openItem('symbol', id); } }, 'sep',
        ...SYMBOL_KINDS.map(([k, t]) => ({ label: t, onClick: () => { const l = this._writable(); if (!l) return; const id = addLibrarySymbol(l, generateSymbol(k)); this.changed(l, {}); this.openItem('symbol', id); } })),
      ], e.currentTarget), (s) => `${s.pins.length}`),
      section('footprint', 'Footprints', lib.footprints, (e) => popupMenu([
        { label: 'Empty footprint', icon: 'plus', onClick: () => { const id = this.newFootprint(); if (id) this.openItem('footprint', id); } },
        { label: 'Generator…', icon: 'wand', onClick: () => this.fpe.generator() },
        { label: 'From the built-in footprints…', icon: 'search', onClick: () => this.pickFootprint(e.currentTarget, (fp) => { const l = this._writable(); if (l) { const id = addLibraryFootprint(l, fp); this.changed(l, {}); this.openItem('footprint', id); } }) },
      ], e.currentTarget), (f) => `${f.pads.length}`),
      ro ? h('p', { class: 'side-note' }, 'Built-in is read-only. Open a Part and Copy to my library to change it.') : '');
  }

  refresh() {
    this.renderTree();
    this.renderCrumbs();
  }

  /** Mode labels for the status bar and hints. */
  static kindName(k) { return KINDS[k] || k; }
}

/** `name`, or `name 2`, `name 3`… so it differs from `taken`. */
function uniqueName(name, taken) {
  const t = new Set(taken);
  let n = name;
  for (let i = 2; t.has(n); i++) n = `${name} ${i}`;
  return n;
}
