// The footprint picker (#118): Add footprint's dialog. A search box, a "same pin count" filter, and
// a tree like the Library tab's browser (this Library, your other Libraries, Built-in; each one's
// footprints grouped by kind of package), with a preview of the selected footprint. A click
// selects; double-click, Enter or Add picks it.
import { h, icon, button, modal } from '../ui/dom.js';
import { BUILTIN_LIBRARY } from '../library/starter.js';
import { FOOTPRINT_GROUPS, footprintGroup } from '../library/footprints.js';
import { drawFootprintPreview } from '../schematic/render.js';
import { createViewer3d } from '../view/viewer3d.js';
import { modelMesh, placeholderMesh, footprintBoardMesh, isMetal } from '../library/models.js';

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
 * Open the picker over the Library tab `lt`. `lib` is the Library the footprint goes into (it is
 * listed first); `pins` (a number, or null) turns the pin filter on. `onPick(lib, id, fp)` gets the
 * chosen footprint and the Library it is in; `onNew()`, if given, is the dialog's New footprint.
 */
export function openFootprintPicker(lt, { lib, pins = null, onPick, onNew = null, title = 'Add a footprint' }) {
  const app = lt.app;
  const libs = [lib, ...app.libraries.filter((l) => l !== lib && l !== BUILTIN_LIBRARY), ...(lib === BUILTIN_LIBRARY ? [] : [BUILTIN_LIBRARY])].filter(Boolean);
  let viewer = null, making = null, mode = savedView();
  const m = modal({ title, width: 860, cls: 'fp-picker', onClose: () => { viewer?.dispose(); viewer = null; } });
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Search footprints, e.g. SOIC-8, 0805 or 2x05', 'aria-label': 'Search footprints', spellcheck: false });
  const filter = h('input', { type: 'checkbox', checked: pins != null, 'aria-label': 'Same pin count' });
  const filterLabel = pins != null ? h('label', { class: 'fpp-filter' }, filter, ` Same pin count (${pins})`) : null;
  const tree = h('div', { class: 'lb-tree fpp-tree', role: 'tree', 'aria-label': 'Footprints', tabindex: '0' });
  const canvas = h('canvas', { width: 300, height: 220, class: 'fpp-canvas' });
  const host3d = h('div', { class: 'fpp-3d', hidden: true, 'aria-label': 'Footprint in 3D' });
  const segBtn = (id, label) => h('button', { type: 'button', class: 'fpp-seg-btn', dataset: { view: id }, 'aria-pressed': String(mode === id), onClick: () => setMode(id) }, label);
  const seg = h('div', { class: 'fpp-seg', role: 'group', 'aria-label': 'Preview' }, segBtn('2d', '2D'), segBtn('3d', '3D'));
  /** Show the selected footprint in 3D: the board, pads, silk and its model (a grey box without one). */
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
    const fp = sel.fp, parts = fp.model ? modelMesh(fp, fp.model) : [placeholderMesh(fp)];
    viewer.setParts([...footprintBoardMesh(fp), ...parts.map((p) => ({ key: null, positions: p.positions, normals: p.normals, color: p.color, clear: p.clear, metal: isMetal(p.material) }))]);
    viewer.view('iso');
  };
  const setMode = (id) => {
    mode = id; saveView(id);
    for (const b of seg.children) b.setAttribute('aria-pressed', String(b.dataset.view === id));
    canvas.hidden = id === '3d'; host3d.hidden = id !== '3d';
    show3d();
  };
  const info = h('div', { class: 'fpp-info' });
  const add = button({ label: 'Add', cls: 'btn-primary', onClick: () => pick() });
  const open = new Set([`lib:${lib?.id}`]);
  let sel = null; // { lib, id, fp }
  let shown = []; // rows in order, for the arrow keys

  const choose = (s) => {
    sel = s;
    for (const r of tree.querySelectorAll('.lb-item')) r.classList.toggle('on', r._item === s);
    add.disabled = !s;
    if (!s) { info.replaceChildren(h('p', { class: 'side-note' }, 'Select a footprint to see it.')); canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height); return; }
    canvas.width = 300; canvas.height = 220; // the preview scales by the pixel ratio from these
    drawFootprintPreview(canvas, s.fp, app.canvasColors('board'));
    show3d();
    info.replaceChildren(h('strong', {}, s.fp.name), h('div', { class: 'side-note' }, `${padCount(s.fp)} pads · ${s.lib.name}${s.lib === lib ? ' (this library)' : ''}`));
    tree.querySelector('.lb-item.on')?.scrollIntoView?.({ block: 'nearest' });
  };
  const pick = () => {
    if (!sel) return;
    m.close();
    onPick(sel.lib, sel.id, sel.fp);
  };

  const toggle = (key) => {
    const el = [...tree.querySelectorAll('[data-tkey]')].find((x) => x.dataset.tkey === key), before = el?.getBoundingClientRect().top;
    if (open.has(key)) open.delete(key); else open.add(key);
    render();
    const after = [...tree.querySelectorAll('[data-tkey]')].find((x) => x.dataset.tkey === key)?.getBoundingClientRect().top;
    if (before != null && after != null) tree.scrollTop += after - before;
  };
  const head = (key, cls, isOpen, label, count, extra = null) => h('div', { class: `lb-row ${cls}`, role: 'treeitem', 'aria-expanded': String(isOpen), dataset: { tkey: key }, onClick: () => toggle(key) },
    h('span', { class: 'lb-caret' }, isOpen ? '▾' : '▸'), extra, h('span', { class: 'lb-name' }, label), h('span', { class: 'lb-count' }, String(count)));

  const render = () => {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    const narrowed = words.length || filter.checked;
    const match = (f) => words.every((w) => f.name.toLowerCase().includes(w)) && (!filter.checked || pins == null || fitsPins(f, pins));
    shown = [];
    let total = 0;
    const libRows = libs.map((l) => {
      const items = Object.entries(l.footprints || {}).filter(([, f]) => match(f)).sort((a, b) => a[1].name.localeCompare(b[1].name, undefined, { numeric: true }));
      total += items.length;
      if (narrowed && !items.length) return null;
      const lk = `lib:${l.id}`, lOpen = open.has(lk) || (narrowed && items.length > 0);
      const lh = head(lk, 'lb-lib', lOpen, l === lib ? `${l.name} (this library)` : l.name, items.length, icon('library', 14));
      if (!lOpen) return lh;
      const row = ([id, f]) => {
        const it = { lib: l, id, fp: f };
        const r = h('div', { class: 'lb-row lb-item' + (sel && sel.lib === l && sel.id === id ? ' on' : ''), role: 'treeitem', dataset: { footprint: id, library: l.id }, title: f.name,
          onClick: () => choose(it), onDblclick: () => { choose(it); pick(); } },
        h('span', { class: 'lb-caret' }), icon('pad', 14), h('span', { class: 'lb-name' }, f.name), h('span', { class: 'lb-count' }, String(padCount(f))));
        r._item = it;
        if (sel && sel.lib === l && sel.id === id) sel = it;
        shown.push(it);
        return r;
      };
      // short lists flat; longer ones by kind of package, as the browser groups them
      const groups = new Map(FOOTPRINT_GROUPS.map(([g]) => [g, []]));
      for (const it of items) { const g = footprintGroup(it[1].name); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(it); }
      const kinds = [...groups.values()].filter((list) => list.length).length;
      if (items.length <= 12 || kinds < 2) return h('div', {}, lh, h('div', { class: 'lb-kids' }, ...items.map(row), items.length ? '' : h('div', { class: 'lb-empty' }, 'None.')));
      return h('div', {}, lh, h('div', { class: 'lb-kids' }, ...[...groups].filter(([, list]) => list.length).map(([g, list]) => {
        const gk = `${lk}:${g}`, gOpen = open.has(gk) || (narrowed && list.length <= 60);
        const gh = head(gk, 'lb-kind lb-sub', gOpen, g, list.length);
        return gOpen ? h('div', {}, gh, h('div', { class: 'lb-kids' }, ...list.map(row))) : gh;
      })));
    }).filter(Boolean);
    const none = !total ? h('div', { class: 'fpp-none' },
      h('p', {}, filter.checked && pins != null ? `No footprint has ${pins} pads${words.length ? ' and matches the search' : ''}.` : 'No footprints match.'),
      filter.checked ? button({ label: 'Show all', cls: 'btn-outline btn-xs', onClick: () => { filter.checked = false; render(); } }) : null) : null;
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

  m.body.append(
    h('div', { class: 'fpp-top' }, search, filterLabel),
    h('div', { class: 'fpp-main' }, tree, h('div', { class: 'fpp-side' }, seg, h('div', { class: 'fpp-view' }, canvas, host3d), info)),
    h('div', { class: 'modal-actions' },
      onNew ? button({ label: 'New footprint', icon: 'plus', cls: 'btn-outline', onClick: () => { m.close(); onNew(); } }) : null,
      h('span', { class: 'fpp-gap' }),
      button({ label: 'Cancel', cls: 'btn-outline', onClick: () => m.close() }), add));
  render();
  setMode(mode);
  setTimeout(() => search.focus(), 30);
  return m;
}
