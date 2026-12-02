// The Library tab (#111, #112): Libraries as Eagle has them, in three fixed panes. Left: the
// Library browser (libraries/browser.js), a tree of the Libraries this Project uses and the others,
// each with its Parts, Symbols and Footprints, a Part with what it's made of. Middle: what's open,
// the Library's overview, a Part page, the Symbol or Footprint editor, or the Connect view. Right:
// the open editor's properties. Edits go into the Library at once and it is saved a moment later;
// Built-in is read-only.
import { h, icon, button, popupMenu, toast, confirmDialog, promptDialog } from '../ui/dom.js';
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
import { LibraryBrowser } from './browser.js';
import { newPartWizard } from './wizard.js';
import { openUpdates } from './updates.js';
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
    this.browser = new LibraryBrowser(this);
    this.tabs = []; // the open Symbol / Footprint tabs: { key, kind, libId, id, from, saved }
    this.tab = null; // the shown tab's key; null: the page tab
    this.sym.onChange = (lib, id, renames) => { if (renames?.length) this.pinsRenamed(lib, id, renames); this.changed(lib, { symbol: id }); };
    this.fpe.onChange = (lib, id) => this.changed(lib, { footprint: id });
    this.libId = null;       // the open Library
    this.from = null;        // the Part a Symbol or Footprint was opened from (the tree shows it under it)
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
  openLibrary(id, { overview = false } = {}) {
    if (id === this.libId && !overview) { this.renderTree(); return; }
    this._stash(); this.tab = null; // the page tab shows it; Symbol and Footprint tabs stay open
    if (id !== this.libId) { this.libId = id; this.bumped.clear(); }
    this.page.close(); // the Library's overview (its parts as tiles)
    this.from = null;
    this.app.libMode = 'part';
    this.setMode();
  }

  /** Open a Part, Symbol or Footprint of the open Library. `from`: the Part it was opened from. */
  openItem(kind, id, { from = null } = {}) {
    const lib = this.lib;
    if (!lib) return;
    const table = { part: lib.parts, symbol: lib.symbols, footprint: lib.footprints }[kind];
    if (!table?.[id]) { toast(`That ${kind} isn't in ${lib.name}.`, 'warn'); return; }
    if (kind !== 'part') { this.openTab(kind, id, from); return; }
    this._stash(); this.tab = null;
    this.from = null;
    this.app.libMode = 'part';
    this.page.open(lib, id, this.readOnly);
    this.setMode();
  }

  // ---------------------------------------------------------------- editor tabs (#112)
  //
  // Symbols and Footprints open as tabs over the middle pane, beside the page tab (the Part page or
  // the Library's overview); several stay open. One Symbol editor and one Footprint editor serve
  // them all: switching tabs keeps each tab's undo history and view.

  /** Open (or go to) the tab of Symbol / Footprint `id` of the open Library. */
  openTab(kind, id, from = null) {
    const lib = this.lib;
    const key = `${kind}:${lib.id}:${id}`;
    let t = this.tabs.find((x) => x.key === key);
    if (!t) { t = { key, kind, libId: lib.id, id, from }; this.tabs.push(t); } else if (from) t.from = from;
    this.showTab(t);
  }

  /** Show tab `t` in the middle pane. */
  showTab(t) {
    if (this.tab === t.key && this.app.libMode === t.kind) { this.setMode(); return; }
    this._stash();
    const lib = this.libraries.find((l) => l.id === t.libId);
    const ed = t.kind === 'symbol' ? this.sym : this.fpe;
    if (!lib?.[t.kind === 'symbol' ? 'symbols' : 'footprints']?.[t.id]) { this.closeTab(t.key); return; }
    this.tab = t.key; this.libId = t.libId; this.from = t.from;
    ed.close();
    ed.open(lib, t.id, lib === BUILTIN_LIBRARY);
    if (t.saved) { ed.history.undoStack.splice(0, Infinity, ...t.saved.undo); ed.history.redoStack.splice(0, Infinity, ...t.saved.redo); }
    this.app.libMode = t.kind;
    this.setMode();
    if (t.saved?.view && this.ws) { Object.assign(this.ws.view.view, t.saved.view); this.ws.view.invalidate(); }
    ed.refresh();
  }

  /** Keep the shown tab's undo history and view, to come back to. */
  _stash() {
    const t = this.tabs.find((x) => x.key === this.tab);
    if (!t || this.app.libMode !== t.kind) return;
    const ed = t.kind === 'symbol' ? this.sym : this.fpe, v = this.ws?.view.view;
    t.saved = { undo: [...ed.history.undoStack], redo: [...ed.history.redoStack], view: v ? { scale: v.scale, ox: v.ox, oy: v.oy } : null };
  }

  /** Close a tab; when it was shown, the one before it (or the page tab) shows. */
  closeTab(key) {
    const i = this.tabs.findIndex((x) => x.key === key);
    if (i < 0) return;
    const shown = this.tab === key;
    this.tabs.splice(i, 1);
    if (!shown) { this.renderTabs(); return; }
    this.tab = null;
    const next = this.tabs[i - 1] || this.tabs[i];
    if (next) this.showTab(next); else this.showPage();
  }

  /** The page tab: the open Part's page, else the Library's overview. */
  showPage() {
    this._stash(); this.tab = null;
    this.app.libMode = 'part';
    this.setMode();
  }

  /** The tab bar over the middle pane. */
  tabBar() {
    this.tabsEl = h('div', { class: 'lib-tabs', role: 'tablist', 'aria-label': 'Open editors' });
    return this.tabsEl;
  }

  renderTabs() {
    const el = this.tabsEl;
    if (!el) return;
    const lib = this.lib;
    const pagePart = this.page.partId && this.page.lib?.parts?.[this.page.partId];
    const onPage = !this.tab;
    const pageTab = h('button', { class: 'lib-tab' + (onPage ? ' on' : ''), type: 'button', role: 'tab', 'aria-selected': String(onPage), title: pagePart ? `The page of ${pagePart.name}` : 'The Library\'s parts', onClick: () => this.showPage() },
      icon(pagePart ? 'parts' : 'library', 14), h('span', { class: 'lib-tab-name' }, this.app.libMode === 'connect' && pagePart ? `${pagePart.name}: Connect` : pagePart ? pagePart.name : (lib?.name || 'Library')));
    const tabs = this.tabs.map((t) => {
      const l = this.libraries.find((x) => x.id === t.libId);
      const item = l?.[t.kind === 'symbol' ? 'symbols' : 'footprints']?.[t.id];
      const on = this.tab === t.key;
      const b = h('div', { class: 'lib-tab' + (on ? ' on' : ''), role: 'tab', 'aria-selected': String(on), dataset: { tab: t.key }, title: `${t.kind === 'symbol' ? 'Symbol' : 'Footprint'} ${item?.name || t.id} (${l?.name || t.libId}) · middle-click closes`,
        onClick: () => this.showTab(t), onAuxclick: (e) => { if (e.button === 1) this.closeTab(t.key); } },
        icon(t.kind === 'symbol' ? 'schematic' : 'pad', 14), h('span', { class: 'lib-tab-name' }, item?.name || t.id),
        h('button', { class: 'lib-tab-x', type: 'button', title: 'Close', 'aria-label': 'Close tab', onClick: (e) => { e.stopPropagation(); this.closeTab(t.key); } }, '×'));
      return b;
    });
    el.replaceChildren(pageTab, ...tabs);
  }

  /** The Connect view for a Part's footprint variant (#111 M3). */
  openConnect(partId, variantId) {
    const lib = this.lib;
    if (!lib?.parts[partId]) return;
    if (this.page.partId !== partId) this.page.open(lib, partId, this.readOnly);
    this._stash(); this.tab = null;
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
    const gone = this.tabs.find((t) => t.kind === kind && t.libId === lib.id && t.id === id);
    if (gone) { if (this.tab === gone.key) this.tab = null; this.tabs.splice(this.tabs.indexOf(gone), 1); }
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

  /** The left pane: the Library browser (#112). */
  buildSide() { return this.browser.el; }

  renderTree() {
    if (!this.browser) return;
    this.browser.reveal();
    this.browser.render();
  }

  refresh() { this.renderTree(); this.renderTabs(); }

  static kindName(k) { return KINDS[k] || k; }
}

/** `name`, or `name 2`, `name 3`… so it differs from `taken`. */
function uniqueName(name, taken) {
  const t = new Set(taken);
  let n = name;
  for (let i = 2; t.has(n); i++) n = `${name} ${i}`;
  return n;
}
