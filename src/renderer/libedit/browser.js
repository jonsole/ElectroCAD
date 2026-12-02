// The Library browser (#112): the Library tab's left pane, a fixed tree like a file manager's or
// Eagle's Control Panel. Libraries in two groups, "In this project" (their Parts are in the
// Schematic's part picker; − stops using one) and "Other libraries" (+ uses one). A Library opens
// to Parts, Symbols and Footprints; a Part opens to what it's made of: its Symbols (with the Units
// that show them) and its footprint variants (with their Connect status and a Connect link). Every
// row opens in the middle pane; what's open is highlighted, its Library and Part expanded.
import { h, icon, button, popupMenu } from '../ui/dom.js';
import { isInline, librarySource, connectStatus } from '../core/parts.js';
import { SYMBOL_KINDS, generateSymbol } from '../core/symgen.js';
import { addLibrarySymbol, addLibraryFootprint } from '../core/library.js';
import { isBuiltinLibrary } from '../library/starter.js';
import { FOOTPRINT_GROUPS, footprintGroup } from '../library/footprints.js';
import { openUpdates, updateCount } from './updates.js';
import { searchMatcher, SEARCH_TIP } from '../core/search.js';

export class LibraryBrowser {
  constructor(lt) {
    this.lt = lt;
    this.app = lt.app;
    this.open = new Set(); // expanded rows: 'lib:<id>', 'grp:<lib>:<kind>', 'part:<lib>:<id>'
    this.query = '';
    this.search = h('input', { class: 'input', type: 'search', placeholder: 'Search parts, symbols, footprints', 'aria-label': 'Search the libraries', title: SEARCH_TIP });
    this.search.addEventListener('input', () => { this.query = this.search.value; this.render(); });
    this.search.addEventListener('keydown', (e) => e.stopPropagation());
    this.tree = h('div', { class: 'lb-tree', role: 'tree', 'aria-label': 'Libraries' });
    this.el = h('aside', { class: 'lib-browser', 'aria-label': 'Library browser' },
      h('div', { class: 'lb-head' },
        h('div', { class: 'side-search lb-search' }, icon('search', 16), this.search),
        h('div', { class: 'lb-actions' },
          button({ label: 'New', icon: 'plus', cls: 'btn-outline btn-xs', title: 'A new Library, Part, Symbol or Footprint', onClick: (e) => this.newMenu(e.currentTarget) }),
          button({ label: 'Add', icon: 'import', cls: 'btn-outline btn-xs', title: 'Open a library file, import an Eagle library, or make one from this project', onClick: (e) => this.addMenu(e.currentTarget) }))),
      this.tree);
  }

  newMenu(anchor) {
    const lt = this.lt;
    const writable = () => lt._writable();
    popupMenu([
      { label: 'Library…', icon: 'folder', onClick: () => lt.createLibrary() },
      { label: 'Part…', icon: 'parts', onClick: () => lt.newPartWizard() },
      'sep',
      { label: 'Empty symbol', icon: 'schematic', onClick: () => { const id = lt.newSymbol(); if (id) lt.openItem('symbol', id); } },
      ...SYMBOL_KINDS.map(([k, t]) => ({ label: `Symbol: ${t}`, onClick: () => { const l = writable(); if (!l) return; const id = addLibrarySymbol(l, generateSymbol(k)); lt.changed(l, {}); lt.openItem('symbol', id); } })),
      'sep',
      { label: 'Empty footprint', icon: 'pad', onClick: () => { const id = lt.newFootprint(); if (id) lt.openItem('footprint', id); } },
      { label: 'Footprint from the Generator…', icon: 'wand', onClick: () => { if (writable()) lt.fpe.generator(); } },
      { label: 'Footprint from the built-in ones…', icon: 'search', onClick: () => lt.pickFootprint(anchor, (fp) => { const l = writable(); if (l) { const id = addLibraryFootprint(l, fp); lt.changed(l, {}); lt.openItem('footprint', id); } }) },
    ], anchor);
  }

  addMenu(anchor) {
    const lt = this.lt;
    popupMenu([
      { label: 'Open library file (.ecadlib)…', icon: 'folder', onClick: () => lt.openFiles() },
      { label: 'Import Eagle library (.lbr)…', icon: 'import', onClick: () => lt.importLbr() },
      { label: 'Library from this project…', icon: 'parts', onClick: () => lt.fromProject() },
    ], anchor);
  }

  /** Expand the rows down to what's open (its Library, its Part), so it shows. */
  reveal() {
    const lt = this.lt, lib = lt.lib;
    if (!lib) return;
    // the Library opened automatically before folds up when another one opens
    if (this.autoLib && this.autoLib !== lib.id) this.open.delete(`lib:${this.autoLib}`);
    this.autoLib = lib.id;
    this.open.add(`lib:${lib.id}`);
    const mode = this.app.libMode;
    const partId = mode === 'part' || mode === 'connect' ? lt.page.partId : lt.from;
    if (partId) { this.open.add(`grp:${lib.id}:part`); this.open.add(`part:${lib.id}:${partId}`); }
    else if (mode === 'symbol' && lt.sym.symId) this.open.add(`grp:${lib.id}:symbol`);
    else if (mode === 'footprint' && lt.fpe.fpId) {
      this.open.add(`grp:${lib.id}:footprint`);
      const f = lib.footprints?.[lt.fpe.fpId];
      if (f) this.open.add(`grp:${lib.id}:footprint:${footprintGroup(f.name)}`);
    }
    else this.open.add(`grp:${lib.id}:part`);
  }

  /** Fold or unfold `key`, keeping the row clicked where it was on screen (the rest of the list moves round it). */
  toggle(key) {
    const find = () => [...this.tree.querySelectorAll('[data-tkey]')].find((el) => el.dataset.tkey === key);
    const before = find()?.getBoundingClientRect().top;
    if (this.open.has(key)) this.open.delete(key); else this.open.add(key);
    this.render();
    const after = find()?.getBoundingClientRect().top;
    if (before != null && after != null) this.tree.scrollTop += after - before;
  }

  render() {
    const lt = this.lt, proj = this.app.project;
    const uses = new Set(proj?.libraries || []);
    const libs = lt.libraries;
    const inProj = libs.filter((l) => uses.has(l.id)), others = libs.filter((l) => !uses.has(l.id));
    const known = new Set(libs.map((l) => l.id));
    const missing = [...uses].filter((id) => !known.has(id));
    const q = this.query.trim().toLowerCase();
    const group = (title, note, items) => h('div', { class: 'lb-group' }, h('div', { class: 'lb-group-title' }, title), note ? h('div', { class: 'lb-note' }, note) : null, ...items);
    this.tree.replaceChildren(
      group('In this project', proj ? 'Their parts are in the Schematic\'s part picker.' : null, [
        (() => { const n = proj ? updateCount(this.app) : 0; return n ? h('div', { class: 'lib-updates' }, `${n} part${n === 1 ? '' : 's'} of this project ${n === 1 ? 'has' : 'have'} a newer version`, button({ label: 'Update…', cls: 'btn-outline btn-xs', onClick: () => openUpdates(this.app) })) : null; })(),...inProj.map((l) => this.libRow(l, true, q)), ...missing.map((id) => h('div', { class: 'lb-row lb-missing', title: 'This project uses a Library that isn\'t on this computer: the parts it placed still work' }, icon('library', 14), h('span', { class: 'lb-name' }, `${id} (missing)`), button({ icon: 'minus', title: 'Stop using it', cls: 'btn-ghost btn-xs lb-act', onClick: () => lt.setUse(id, false) }))), inProj.length || missing.length ? null : h('div', { class: 'lb-empty' }, 'None yet: + on a Library below.')]),
      group('Other libraries', null, others.length ? others.map((l) => this.libRow(l, false, q)) : [h('div', { class: 'lb-empty' }, 'None.')]));
    // bring the selected item into view when the selection changes (not on every redraw: a fold keeps its place)
    const sel = `${lt.libId}|${this.app.libMode}|${lt.page?.partId}|${lt.sym?.symId}|${lt.fpe?.fpId}`;
    if (sel !== this._shownSel) { this._shownSel = sel; this.tree.querySelector('.lb-row.on')?.scrollIntoView?.({ block: 'nearest' }); }
  }

  /** A Library and (expanded, or matching a search) its Parts, Symbols and Footprints. */
  libRow(lib, used, q) {
    const lt = this.lt, ro = isBuiltinLibrary(lib);
    const key = `lib:${lib.id}`;
    const isOpen = this.open.has(key) || !!q;
    const current = lt.libId === lib.id;
    const n = Object.values(lib.parts || {}).filter((p) => !isInline(p)).length;
    const head = h('div', { class: 'lb-row lb-lib' + (current && this.app.libMode === 'part' && !lt.page.partId ? ' on' : '') + (current ? ' current' : ''), role: 'treeitem', 'aria-expanded': String(isOpen), dataset: { library: lib.id },
      onClick: () => { this.open.add(key); lt.openLibrary(lib.id, { overview: true }); } },
      h('button', { class: 'lb-caret', type: 'button', 'aria-label': isOpen ? 'Collapse' : 'Expand', dataset: { tkey: key }, onClick: (e) => { e.stopPropagation(); this.toggle(key); } }, isOpen ? '▾' : '▸'),
      icon(ro ? 'library' : 'folder', 15), h('span', { class: 'lb-name' }, lib.name), h('span', { class: 'lb-count' }, String(n)),
      this.app.project ? button({ icon: used ? 'minus' : 'plus', title: used ? `Stop using ${lib.name} in this project (its parts leave the picker)` : `Use ${lib.name} in this project (its parts go into the picker)`, cls: 'btn-ghost btn-xs lb-act', onClick: (e) => { e.stopPropagation(); lt.setUse(lib.id, !used); } }) : null,
      ro ? h('span', { class: 'lb-tag', title: 'Read-only' }, 'built-in') : button({ label: '⋯', title: `${lib.name}: rename, export, delete`, cls: 'btn-ghost btn-xs lb-act', onClick: (e) => { e.stopPropagation(); popupMenu([
        { label: 'Rename…', icon: 'pencil', onClick: () => lt.renameLibrary(lib) },
        { label: 'Export (.ecadlib)…', icon: 'export', onClick: () => lt.exportLibrary(lib) },
        { label: 'Delete…', icon: 'trash', onClick: () => lt.deleteLibrary(lib) }], e.currentTarget); } }));
    if (!isOpen) return head;
    const kids = [this.kindGroup(lib, 'part', 'Parts', q), this.kindGroup(lib, 'symbol', 'Symbols', q), this.kindGroup(lib, 'footprint', 'Footprints', q)].filter(Boolean);
    return h('div', { class: 'lb-libwrap' }, head, h('div', { class: 'lb-kids' }, ...kids));
  }

  kindGroup(lib, kind, title, q) {
    const lt = this.lt, ro = isBuiltinLibrary(lib);
    const table = { part: lib.parts, symbol: lib.symbols, footprint: lib.footprints }[kind] || {};
    const items = Object.entries(table).filter(([, x]) => !isInline(x)).sort((a, b) => a[1].name.localeCompare(b[1].name, undefined, { numeric: true }));
    const matches = searchMatcher(q); // wildcards too (#128)
    const shown = q ? items.filter(([, x]) => matches(`${x.name} ${x.keywords || ''}`)) : items;
    if (q && !shown.length) return null;
    const key = `grp:${lib.id}:${kind}`;
    const isOpen = this.open.has(key) || !!q;
    const add = () => {
      lt.openLibrary(lib.id);
      if (kind === 'part') lt.newPartWizard();
      else if (kind === 'symbol') { const id = lt.newSymbol(); if (id) lt.openItem('symbol', id); }
      else { const id = lt.newFootprint(); if (id) lt.openItem('footprint', id); }
    };
    const head = h('div', { class: 'lb-row lb-kind', role: 'treeitem', 'aria-expanded': String(isOpen), dataset: { kind, tkey: key }, onClick: () => this.toggle(key) },
      h('span', { class: 'lb-caret' }, isOpen ? '▾' : '▸'), h('span', { class: 'lb-name' }, title), h('span', { class: 'lb-count' }, String(items.length)),
      ro ? null : button({ icon: 'plus', title: `New ${kind}`, cls: 'btn-ghost btn-xs lb-act', onClick: (e) => { e.stopPropagation(); add(); } }));
    if (!isOpen) return head;
    const max = q ? 300 : 500;
    if (kind === 'footprint' && !q && items.length > 60) {
      // a long list (the Built-in library's packages): grouped by kind of package
      const groups = new Map(FOOTPRINT_GROUPS.map(([g]) => [g, []]));
      for (const it of items) { const g = footprintGroup(it[1].name); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(it); }
      return h('div', {}, head, h('div', { class: 'lb-kids' }, ...[...groups].filter(([, list]) => list.length).map(([g, list]) => {
        const gk = `${key}:${g}`, gOpen = this.open.has(gk);
        const gh = h('div', { class: 'lb-row lb-kind lb-sub', role: 'treeitem', 'aria-expanded': String(gOpen), dataset: { group: g, tkey: gk }, onClick: () => this.toggle(gk) },
          h('span', { class: 'lb-caret' }, gOpen ? '▾' : '▸'), h('span', { class: 'lb-name' }, g), h('span', { class: 'lb-count' }, String(list.length)));
        return gOpen ? h('div', {}, gh, h('div', { class: 'lb-kids' }, ...list.map(([id, x]) => this.itemRow(lib, kind, id, x)))) : gh;
      })));
    }
    return h('div', {}, head, h('div', { class: 'lb-kids' },
      ...shown.slice(0, max).map(([id, x]) => (kind === 'part' ? this.partRow(lib, id, x) : this.itemRow(lib, kind, id, x))),
      shown.length > max ? h('div', { class: 'lb-empty' }, `${shown.length - max} more: search to find them.`) : null,
      !items.length ? h('div', { class: 'lb-empty' }, ro ? 'None.' : `No ${kind}s yet.`) : null));
  }

  /** Is this item what the middle pane shows? */
  isShown(lib, kind, id) {
    const lt = this.lt, mode = this.app.libMode;
    if (lt.libId !== lib.id) return false;
    if (kind === 'part') return mode === 'part' && lt.page.partId === id;
    if (kind === 'symbol') return mode === 'symbol' && lt.sym.symId === id;
    return mode === 'footprint' && lt.fpe.fpId === id;
  }

  itemRow(lib, kind, id, x, { from = null, label = null, extra = null, unitOrVariant = null } = {}) {
    const lt = this.lt, ro = isBuiltinLibrary(lib);
    return h('div', { class: 'lb-row lb-item' + (this.isShown(lib, kind, id) && (!from || lt.from === from) ? ' on' : ''), role: 'treeitem', dataset: { [kind]: id }, title: `Open ${x.name}`,
      onClick: () => { lt.openLibrary(lib.id); lt.openItem(kind, id, { from }); },
      onContextmenu: (e) => { e.preventDefault(); const at = { x: e.clientX, y: e.clientY }; if (from && unitOrVariant) this.cardMenu(lib, from, unitOrVariant, at); else this.itemMenu(lib, kind, id, at); } },
      h('span', { class: 'lb-caret' }), icon(kind === 'symbol' ? 'schematic' : kind === 'footprint' ? 'pad' : 'parts', 14), h('span', { class: 'lb-name' }, label || x.name),
      extra ? h('span', { class: 'lb-count' }, extra) : kind === 'symbol' ? h('span', { class: 'lb-count' }, `${x.pins.length}`) : kind === 'footprint' ? h('span', { class: 'lb-count' }, `${x.pads.length}`) : null);
  }

  /**
   * Right-click on a Part, Symbol or Footprint in the tree (#125): Open, Rename…, Duplicate, (a Part)
   * Copy to my library…, Delete…. A Built-in item: Open (and Copy to my library…) only.
   */
  itemMenu(lib, kind, id, at) {
    const lt = this.lt, ro = isBuiltinLibrary(lib);
    const go = (fn) => () => { lt.openLibrary(lib.id); fn(); };
    const item = { part: lib.parts, symbol: lib.symbols, footprint: lib.footprints }[kind]?.[id];
    if (!item) return;
    popupMenu([
      { label: 'Open', icon: 'external', onClick: go(() => lt.openItem(kind, id)) },
      ...(ro ? [] : [
        { label: 'Rename…', icon: 'ltext', onClick: go(() => lt.renameItem(kind, id)) },
        { label: 'Duplicate', icon: 'duplicate', onClick: go(() => lt.duplicateItem(kind, id)) },
      ]),
      kind === 'part' ? { label: 'Copy to my library…', icon: 'library', onClick: (e) => lt.copyPartMenu(lib, item, at || e?.currentTarget) } : null,
      ...(ro ? [] : ['sep', { label: 'Delete…', icon: 'trash', onClick: go(() => lt.deleteItem(kind, id)) }]),
    ].filter(Boolean), at);
  }

  /** Right-click on a Part's unit or footprint row: the Part opens with that card selected, and its card menu (#124). */
  cardMenu(lib, partId, { list, i }, at) {
    const lt = this.lt;
    lt.openLibrary(lib.id);
    lt.openItem('part', partId);
    const page = lt.page;
    if (!page.draft?.[list]?.[i]) return;
    page.select(list, i);
    page.cardMenu(at);
  }

  /** A Part, and (expanded) its Symbols and footprint variants, one click each. */
  partRow(lib, id, p) {
    const lt = this.lt;
    const key = `part:${lib.id}:${id}`;
    const isOpen = this.open.has(key);
    const head = h('div', { class: 'lb-row lb-item lb-part' + (this.isShown(lib, 'part', id) ? ' on' : ''), role: 'treeitem', 'aria-expanded': String(isOpen), dataset: { part: id }, title: `Open ${p.name}`,
      onClick: () => { this.open.add(key); lt.openLibrary(lib.id); lt.openItem('part', id); },
      onContextmenu: (e) => { e.preventDefault(); this.itemMenu(lib, 'part', id, { x: e.clientX, y: e.clientY }); } },
      h('button', { class: 'lb-caret', type: 'button', 'aria-label': isOpen ? 'Collapse' : 'Expand', dataset: { tkey: key }, onClick: (e) => { e.stopPropagation(); this.toggle(key); } }, isOpen ? '▾' : '▸'),
      icon('parts', 14), h('span', { class: 'lb-name' }, p.name), p.units.length > 1 ? h('span', { class: 'lb-count' }, `×${p.units.length}`) : null);
    if (!isOpen) return head;
    const src = librarySource(lib);
    const syms = new Map();
    for (const u of p.units) { if (!syms.has(u.symbol)) syms.set(u.symbol, []); syms.get(u.symbol).push(u.name); }
    const rows = [
      ...[...syms].map(([sid, units]) => { const s = lib.symbols[sid]; return s ? this.itemRow(lib, 'symbol', sid, s, { from: id, label: `${s.name}`, extra: p.units.length > 1 ? units.join(', ') : `${s.pins.length}`, unitOrVariant: { list: 'units', i: p.units.findIndex((u) => u.symbol === sid) } }) : null; }),
      ...(p.footprints || []).map((v) => {
        const f = lib.footprints[v.footprint];
        if (!f) return h('div', { class: 'lb-row lb-missing' }, `${v.name}: footprint missing`);
        const st = connectStatus(src, p, v);
        const ok = !st.pins.length && !st.missing.length;
        return h('div', { class: 'lb-varwrap' },
          this.itemRow(lib, 'footprint', v.footprint, f, { from: id, label: `${v.name}`, extra: null, unitOrVariant: { list: 'footprints', i: p.footprints.indexOf(v) } }),
          h('button', { class: 'lb-connect' + (ok ? ' ok' : ' bad') + (this.app.libMode === 'connect' && lt.page.partId === id && lt.connect.variantId === v.id ? ' on' : ''), type: 'button', title: `Connect: which pad each pin goes to on ${v.name}`, onClick: () => { lt.openLibrary(lib.id); lt.openConnect(id, v.id); } }, `${st.connected}/${st.total}`));
      }),
      !p.units.length && !p.footprints?.length ? h('div', { class: 'lb-empty' }, 'Nothing yet: add Units and footprints on its page.') : null,
    ];
    return h('div', {}, head, h('div', { class: 'lb-kids lb-partkids' }, ...rows));
  }
}
