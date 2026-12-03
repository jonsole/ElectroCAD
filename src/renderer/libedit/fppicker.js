// The pickers for Add footprint (#118, #119) and Add unit (#120): a dialog laid out like the Library
// tab's browser. A search box (and, for footprints, a "same pin count" filter), a tree of this
// Library, your other Libraries and Built-in, each one's items in expandable sections when there are
// many, and a preview of the selected item (a footprint in 2D or 3D, a symbol's drawing). A click
// selects; double-click, Enter or Add picks it.
import { h, icon, button, modal } from '../ui/dom.js';
import { addResizer } from '../ui/resizer.js';
import { BUILTIN_LIBRARIES, isBuiltinLibrary, CATEGORIES } from '../library/starter.js';
import { FOOTPRINT_GROUPS, footprintGroup } from '../library/footprints.js';
import { symbolUsers } from '../core/library.js';
import { drawFootprintPreview, unitThumbnail } from '../schematic/render.js';
import { createViewer3d } from '../view/viewer3d.js';
import { modelMesh, placeholderMesh, footprintBoardMesh, isMetal } from '../library/models.js';
import { holeKernel, onHoleKernel } from '../library/holes.js';
import { searchMatcher, SEARCH_TIP } from '../core/search.js';

const VIEW_KEY = 'electrocad.fpPicker.view';
const savedView = () => { try { return localStorage.getItem(VIEW_KEY) === '3d' ? '3d' : '2d'; } catch { return '2d'; } };
const saveView = (v) => { try { localStorage.setItem(VIEW_KEY, v); } catch { /* private window: not remembered */ } };

/** A footprint's pad count: its distinct numbered pads. */
export const padCount = (fp) => new Set((fp?.pads || []).map((p) => p.number).filter((n) => n !== '' && n != null)).size;

/** Does a footprint fit `pins` pins? Its pads are that many, or that many and an exposed pad (a QFN's). */
export function fitsPins(fp, pins) {
  const n = padCount(fp);
  if (n === pins) return true;
  return n === pins + 1 && /-\d*EP|_EP\d|ExposedPad|EP\d/i.test(fp?.name || '');
}

/**
 * The picker dialog. `cfg`: { kind, lib (listed first; what's picked goes into it), table(lib) ->
 * {id: item}, groups (section names in order), groupOf(lib, id, item), count(item) (the number on a
 * row), describe(item), rowIcon, filter: { label, test(item) } | null, preview(side) -> { show(sel),
 * close? }, none(words, filtered), title, placeholder, onPick(lib, id, item), onNew?, newLabel }.
 */
function openPicker(lt, cfg) {
  const app = lt.app, lib = cfg.lib;
  const libs = [lib, ...app.libraries.filter((l) => l !== lib && !isBuiltinLibrary(l)), ...BUILTIN_LIBRARIES.filter((l) => l !== lib)].filter(Boolean);
  let preview = null;
  const m = modal({ title: cfg.title, width: 860, cls: `fp-picker picker-${cfg.kind}`, sizeKey: `picker-${cfg.kind}`, onClose: () => { preview?.close?.(); ro?.disconnect(); } });
  let ro = null;
  const search = h('input', { class: 'input', type: 'search', placeholder: cfg.placeholder, 'aria-label': cfg.searchLabel || 'Search', title: SEARCH_TIP, spellcheck: false });
  const filter = h('input', { type: 'checkbox', checked: !!cfg.filter, 'aria-label': cfg.filter?.label || '' });
  const filterLabel = cfg.filter ? h('label', { class: 'fpp-filter' }, filter, ` ${cfg.filter.label}`) : null;
  const tree = h('div', { class: 'lb-tree fpp-tree', role: 'tree', 'aria-label': cfg.treeLabel || 'Items', tabindex: '0' });
  const side = h('div', { class: 'fpp-side' });
  const info = h('div', { class: 'fpp-info' });
  const add = button({ label: cfg.addLabel || 'Add', cls: 'btn-primary', onClick: () => pick() });
  const open = new Set([`lib:${lib?.id}`]);
  let sel = null; // { lib, id, item }
  let shown = []; // rows in order, for the arrow keys

  const choose = (s) => {
    sel = s;
    for (const r of tree.querySelectorAll('.lb-item')) r.classList.toggle('on', r._item === s);
    add.disabled = !s;
    preview?.show(s);
    if (!s) { info.replaceChildren(h('p', { class: 'side-note' }, 'Select one to see it.')); return; }
    info.replaceChildren(h('strong', {}, s.item.name), h('div', { class: 'side-note' }, `${cfg.describe(s.item)} · ${s.lib.name}${s.lib === lib ? ' (this library)' : ''}`));
    tree.querySelector('.lb-item.on')?.scrollIntoView?.({ block: 'nearest' });
  };
  const pick = () => {
    if (!sel) return;
    m.close();
    cfg.onPick(sel.lib, sel.id, sel.item);
  };

  const toggle = (key) => {
    const find = () => [...tree.querySelectorAll('[data-tkey]')].find((x) => x.dataset.tkey === key);
    const before = find()?.getBoundingClientRect().top;
    if (open.has(key)) open.delete(key); else open.add(key);
    render();
    const after = find()?.getBoundingClientRect().top;
    if (before != null && after != null) tree.scrollTop += after - before;
  };
  const head = (key, cls, isOpen, label, count, extra = null) => h('div', { class: `lb-row ${cls}`, role: 'treeitem', 'aria-expanded': String(isOpen), dataset: { tkey: key }, onClick: () => toggle(key) },
    h('span', { class: 'lb-caret' }, isOpen ? '▾' : '▸'), extra, h('span', { class: 'lb-name' }, label), h('span', { class: 'lb-count' }, String(count)));

  const render = () => {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    const narrowed = words.length || filter.checked;
    const q = searchMatcher(search.value);
    const match = (x) => q(`${x.name} ${x.keywords || ''}`) && (!filter.checked || !cfg.filter || cfg.filter.test(x));
    shown = [];
    let total = 0;
    const libRows = libs.map((l) => {
      const items = Object.entries(cfg.table(l) || {}).filter(([, x]) => match(x)).sort((a, b) => a[1].name.localeCompare(b[1].name, undefined, { numeric: true }));
      total += items.length;
      if (narrowed && !items.length) return null;
      const lk = `lib:${l.id}`, lOpen = open.has(lk) || (narrowed && items.length > 0);
      const lh = head(lk, 'lb-lib', lOpen, l === lib ? `${l.name} (this library)` : l.name, items.length, icon('library', 14));
      if (!lOpen) return lh;
      const row = ([id, x]) => {
        const it = { lib: l, id, item: x };
        const on = sel && sel.lib === l && sel.id === id;
        const r = h('div', { class: 'lb-row lb-item' + (on ? ' on' : ''), role: 'treeitem', dataset: { [cfg.kind]: id, library: l.id }, title: x.name,
          onClick: () => choose(it), onDblclick: () => { choose(it); pick(); } },
        h('span', { class: 'lb-caret' }), icon(cfg.rowIcon, 14), h('span', { class: 'lb-name' }, x.name), h('span', { class: 'lb-count' }, String(cfg.count(x))));
        r._item = it;
        if (on) sel = it;
        shown.push(it);
        return r;
      };
      // short lists flat; longer ones in sections (by kind of package, or by category)
      const groups = new Map(cfg.groups.map((g) => [g, []]));
      for (const it of items) { const g = cfg.groupOf(l, it[0], it[1]); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(it); }
      const kinds = [...groups.values()].filter((list) => list.length).length;
      if (items.length <= 12 || kinds < 2) return h('div', {}, lh, h('div', { class: 'lb-kids' }, ...items.map(row), items.length ? '' : h('div', { class: 'lb-empty' }, 'None.')));
      return h('div', {}, lh, h('div', { class: 'lb-kids' }, ...[...groups].filter(([, list]) => list.length).map(([g, list]) => {
        const gk = `${lk}:${g}`, gOpen = open.has(gk) || (narrowed && list.length <= 60);
        const gh = head(gk, 'lb-kind lb-sub', gOpen, g, list.length);
        return gOpen ? h('div', {}, gh, h('div', { class: 'lb-kids' }, ...list.map(row))) : gh;
      })));
    }).filter(Boolean);
    const none = !total ? h('div', { class: 'fpp-none' },
      h('p', {}, cfg.none(words, filter.checked && !!cfg.filter)),
      filter.checked && cfg.filter ? button({ label: 'Show all', cls: 'btn-outline btn-xs', onClick: () => { filter.checked = false; render(); } }) : null) : null;
    tree.replaceChildren(...libRows, none || '');
    if (sel && !shown.includes(sel)) choose(null);
    else choose(sel);
  };

  const keys = (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); if (!sel && shown[0]) choose(shown[0]); pick(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const i = shown.indexOf(sel), j = Math.max(0, Math.min(shown.length - 1, i < 0 ? 0 : i + (e.key === 'ArrowDown' ? 1 : -1)));
      if (shown[j]) choose(shown[j]);
    }
  };
  search.addEventListener('input', render);
  search.addEventListener('keydown', (e) => { if (e.key === 'Escape') return; keys(e); });
  tree.addEventListener('keydown', (e) => { if (e.key === 'Escape') return; keys(e); });
  filter.addEventListener('change', render);

  preview = cfg.preview(side);
  side.append(info);
  // the preview redraws at its size when the split or the dialog changes it
  ro = new ResizeObserver(() => preview?.resize?.(sel));
  ro.observe(side);
  m.body.append(
    h('div', { class: 'fpp-top' }, search, filterLabel),
    h('div', { class: 'fpp-main' }, tree, side),
    h('div', { class: 'modal-actions' },
      cfg.onNew ? button({ label: cfg.newLabel, icon: 'plus', cls: 'btn-outline', onClick: () => { m.close(); cfg.onNew(); } }) : null,
      h('span', { class: 'fpp-gap' }),
      button({ label: 'Cancel', cls: 'btn-outline', onClick: () => m.close() }), add));
  // the split between the tree and the preview drags (#121), remembered per picker
  addResizer(side, { side: 'right', key: `picker-${cfg.kind}`, min: 220, max: 720 });
  render();
  setTimeout(() => search.focus(), 30);
  return m;
}

/** A footprint's preview: its drawing, or (the 2D | 3D switch, #119) the board, pads, silk and model in 3D. */
function footprintPreview(app) {
  return (side) => {
    let viewer = null, making = null, mode = savedView(), sel = null;
    const canvas = h('canvas', { width: 300, height: 220, class: 'fpp-canvas' });
    const host3d = h('div', { class: 'fpp-3d', hidden: true, 'aria-label': 'Footprint in 3D' });
    const box = h('div', { class: 'fpp-view' }, canvas, host3d);
    const draw = () => {
      // the drawing at the box's size (it scales by the pixel ratio from these)
      const w = Math.max(120, Math.round(box.clientWidth || 300)), hh = Math.max(90, Math.round(box.clientHeight || 220));
      canvas.width = w; canvas.height = hh;
      if (sel) drawFootprintPreview(canvas, sel.item, app.canvasColors('board'));
    };
    const segBtn = (id, label) => h('button', { type: 'button', class: 'fpp-seg-btn', dataset: { view: id }, 'aria-pressed': String(mode === id), onClick: () => setMode(id) }, label);
    const seg = h('div', { class: 'fpp-seg', role: 'group', 'aria-label': 'Preview' }, segBtn('2d', '2D'), segBtn('3d', '3D'));
    const show3d = async () => {
      if (mode !== '3d') return;
      if (!viewer) {
        making ||= createViewer3d(host3d, { background: app.canvasColors('board').background || '#14161b' });
        try { viewer = await making; } catch (e) {
          making = null;
          host3d.replaceChildren(h('div', { class: 'fpp-none' }, `The 3D view needs WebGL, which this window doesn't have (${e?.message || e}).`));
          return;
        }
      }
      if (!sel) { viewer.setParts([]); return; }
      const fp = sel.item, parts = fp.model ? modelMesh(fp, fp.model) : [placeholderMesh(fp)];
      if (!holeKernel()) onHoleKernel(show3d); // its holes are cut once the kernel is in
      viewer.setParts([...footprintBoardMesh(fp), ...parts.map((p) => ({ key: null, positions: p.positions, normals: p.normals, color: p.color, clear: p.clear, metal: isMetal(p.material) }))]);
      viewer.view('iso');
    };
    const setMode = (id) => {
      mode = id; saveView(id);
      for (const b of seg.children) b.setAttribute('aria-pressed', String(b.dataset.view === id));
      canvas.hidden = id === '3d'; host3d.hidden = id !== '3d';
      show3d();
    };
    side.append(seg, box);
    setMode(mode);
    let lastSize = '';
    return {
      show(s) { sel = s; draw(); show3d(); },
      resize() { const k = `${box.clientWidth}x${box.clientHeight}`; if (k !== lastSize) { lastSize = k; draw(); } },
      close() { viewer?.dispose(); viewer = null; },
    };
  };
}

/**
 * Add footprint's picker (#118). `lib` is the Library the footprint goes into (listed first);
 * `pins` (a number, or null) turns the "same pin count" filter on. `onPick(lib, id, fp)` gets the
 * chosen footprint and the Library it is in; `onNew()`, if given, is the dialog's New footprint.
 */
export function openFootprintPicker(lt, { lib, pins = null, onPick, onNew = null, title = 'Add a footprint' }) {
  return openPicker(lt, {
    kind: 'footprint', lib, title, onPick, onNew, newLabel: 'New footprint', rowIcon: 'pad',
    placeholder: 'Search footprints, e.g. SOIC-8, 0805 or LQFP-??_*', searchLabel: 'Search footprints', treeLabel: 'Footprints',
    table: (l) => l.footprints, groups: FOOTPRINT_GROUPS.map(([g]) => g), groupOf: (_l, _id, f) => footprintGroup(f.name),
    count: padCount, describe: (f) => `${padCount(f)} pads`,
    filter: pins != null ? { label: `Same pin count (${pins})`, test: (f) => fitsPins(f, pins) } : null,
    none: (words, filtered) => (filtered ? `No footprint has ${pins} pads${words.length ? ' and matches the search' : ''}.` : 'No footprints match.'),
    preview: footprintPreview(lt.app),
  });
}

/** A symbol's preview: its drawing, with its pin names. */
function symbolPreview(app) {
  return (side) => {
    // an empty box until a symbol is selected (an <img> with no picture would show as a broken link)
    const img = h('img', { class: 'fpp-canvas fpp-sym', alt: '', hidden: true });
    const empty = h('div', { class: 'fpp-canvas fpp-empty' });
    const box = h('div', { class: 'fpp-view' }, img, empty);
    side.append(box);
    let cur = null, lastSize = '';
    return {
      resize() { const k = `${box.clientWidth}x${box.clientHeight}`; if (k !== lastSize) { lastSize = k; this.show(cur); } },
      show(s) {
        cur = s;
        const C = app.canvasColors('schematic');
        img.style.background = empty.style.background = C.paper || C.background || '';
        img.hidden = !s; empty.hidden = !!s;
        if (!s) { img.removeAttribute('src'); return; }
        img.alt = `${s.item.name}, drawn`;
        const sym = s.item, view = { ...sym, pins: sym.pins.map((p) => ({ ...p, key: p.name, number: '' })) };
        img.src = unitThumbnail(view, C, Math.max(120, box.clientWidth || 300), { labels: true, height: Math.max(90, box.clientHeight || 220) });
      },
    };
  };
}

/**
 * Add unit's picker (#120): a Symbol from this Library, your other Libraries or Built-in (in
 * sections by the category of the Parts that use it). `onPick(lib, id, sym)`; `onNew()` is New symbol.
 */
export function openSymbolPicker(lt, { lib, onPick, onNew = null, title = 'Add a unit', addLabel = 'Add' }) {
  const catOf = (l, id) => symbolUsers(l, id).map((p) => p.category).find(Boolean) || 'Other';
  return openPicker(lt, {
    kind: 'symbol', lib, title, onPick, onNew, addLabel, newLabel: 'New symbol', rowIcon: 'schematic',
    placeholder: 'Search symbols, e.g. op-amp, resistor or 555', searchLabel: 'Search symbols', treeLabel: 'Symbols',
    table: (l) => l.symbols, groups: [...CATEGORIES, 'Other'], groupOf: (l, id) => catOf(l, id),
    count: (s) => s.pins.length, describe: (s) => `${s.pins.length} pin${s.pins.length === 1 ? '' : 's'}`,
    filter: null, none: () => 'No symbols match.',
    preview: symbolPreview(lt.app),
  });
}
