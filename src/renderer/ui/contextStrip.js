// Toolbars (#109): one class for every toolbar (Toolbar), the context strip (ContextStrip, the
// options for the tool in use or the actions for what is selected), docking and moving them, and
// the pieces they're made of.
import { h, button, icon } from './dom.js';

/**
 * A toolbar (#109): every toolbar in the app is one of these, so they all look and behave alike.
 * Its element is `.tool-strip`: the grip (drawn the same everywhere: three bars at the leading
 * end, across the top when it stands vertically) and a body of items. It can be docked (the main
 * toolbar, the tool column, a canvas edge) or float, wherever the user drags it; where it is is
 * remembered under `place`. How it looks there (flat in a bar, a panel over the canvas, vertical
 * at the sides) is the dock's business, not the toolbar's.
 */
export class Toolbar {
  /**
   * `label`: what it's for (spoken); `place`: the name its place is remembered under; `rank`: its
   * order among the toolbars that start in the same `home` dock; `items`: its contents; `cls`:
   * extra classes for its contents' styling; `hidden`: starts hidden.
   */
  constructor({ label = 'Toolbar', place = null, rank = 0, home = 'top', items = [], cls = '', hidden = false } = {}) {
    this.el = h('div', { class: `tool-strip ${cls}`.trim(), role: 'toolbar', 'aria-label': label, hidden });
    this.body = h('div', { class: 'strip-body' }, ...items.filter(Boolean));
    this.place = place;
    this.el._rank = rank; this.el._home = home;
    this.el.append(...(place ? [stripGrip(this.el, place)] : []), this.body);
    // clicks on a toolbar aren't clicks on what it's over
    for (const ev of ['pointerdown', 'mousedown', 'dblclick', 'wheel']) this.el.addEventListener(ev, (e) => e.stopPropagation(), { passive: ev === 'wheel' });
  }

  /** Put it on canvas `host` (the canvas it floats over and whose docks it uses), where it was left. */
  mount(host) {
    if (!this.el.parentElement) host.append(this.el);
    if (this.place) placeStrip(this.el, this.place, this.el._rank, this.el._home, host);
    return this;
  }

  /** Put it back where it was left (after it's been shown, or its canvas has been sized). */
  place_() { if (this.place) placeStrip(this.el, this.place); }

  get hidden() { return this.el.hidden; }
  set hidden(v) { const was = this.el.hidden; this.el.hidden = v; if (was && !v) this.place_(); }
}

/**
 * The context strip: the toolbar with the options for the tool in use or the actions for what is
 * selected, so the main toolbar keeps only what always applies. Each editor says what to show
 * from its refresh(); it rebuilds only when that changes, so a field being typed in keeps its focus.
 */
export class ContextStrip extends Toolbar {
  constructor(label = 'Options', place = null, rank = 0) {
    super({ label, place, rank, cls: 'context-strip', hidden: true });
    this.key = null;
  }

  /**
   * Show the strip for `key` (any string naming the context and the values it shows), built by
   * `build()` -> [elements]. Null or an empty build hides it.
   */
  show(key, build) {
    if (!key) { this.hide(); return; }
    if (key === this.key && !this.el.hidden) return;
    const kids = (build() || []).filter(Boolean);
    this.key = key;
    if (!kids.length) { this.el.hidden = true; return; }
    this.body.replaceChildren(...kids);
    this.el.hidden = false;
    this.place_();
  }

  hide() { this.key = null; this.el.hidden = true; }
}

// ---------------------------------------------------------------- moving and docking a strip
//
// A strip floats over its canvas where it was dropped, or is docked to one of the canvas's edges
// (#109): the strips docked at an edge sit side by side in a row (top, bottom) or a column (left,
// right, where they run vertically). Each strip remembers its own place under its `place` name;
// a strip with none starts docked at the top, in its `rank` order.

const POS = (place) => `electrocad.strip.${place}`;
const readPos = (place) => { try { return JSON.parse(localStorage.getItem(POS(place)) || 'null'); } catch { return null; } };
const writePos = (place, v) => { try { if (v) localStorage.setItem(POS(place), JSON.stringify(v)); else localStorage.removeItem(POS(place)); } catch { /* private mode */ } };
export const EDGES = ['top', 'bottom', 'left', 'right', 'bar', 'bar-end', 'side']; // 'bar' / 'bar-end': the main toolbar's left and right parts; 'side': the tool column
const SNAP = 36; // px from an edge where a dropped strip docks
const SIDE_ZONE = 12; // px at the canvas's left edge where an empty tool column takes a dropped strip

/** The canvas a strip lives on (the element its docks are in). */
const hostOf = (el) => el._stripHost || (el._stripHost = el.closest('.strip-dock')?.parentElement || el.parentElement);
const isVertical = (edge) => edge === 'left' || edge === 'right' || edge === 'side';

/** The dock for `edge` on `host`, made the first time; 'bar' is the workspace's main toolbar. */
function dockOf(host, edge) {
  host._docks ||= {};
  const root = host.closest('.ws-root');
  if (edge === 'bar') return host._docks.bar ||= root?.querySelector(':scope > .toolbar .dock-bar') || dockOf(host, 'top');
  if (edge === 'bar-end') return host._docks['bar-end'] ||= root?.querySelector(':scope > .toolbar .dock-bar-end') || dockOf(host, 'bar');
  if (edge === 'side') return host._docks.side ||= root?.querySelector(':scope > .ws-main > .tool-col') || dockOf(host, 'left');
  if (!host._docks[edge]) {
    const d = h('div', { class: `strip-dock dock-${edge}`, dataset: { edge } });
    host.append(d);
    host._docks[edge] = d;
    // the side columns fit between the top and bottom rows, which change size as their toolbars do
    if (typeof ResizeObserver !== 'undefined') {
      host._dockObs ||= new ResizeObserver(() => layoutDocks(host));
      host._dockObs.observe(d);
    }
    layoutDocks(host);
  }
  return host._docks[edge];
}

/** Keep the left and right docks clear of the top and bottom rows. */
function layoutDocks(host) {
  const D = host._docks || {}, GAP = 6;
  const size = (d) => (d && [...d.children].some((c) => !c.hidden) ? d.offsetHeight : 0);
  const top = size(D.top), bottom = size(D.bottom);
  for (const side of [D.left, D.right]) {
    if (!side) continue;
    side.style.top = `${30 + (top ? top + GAP : 0)}px`;
    side.style.bottom = `${8 + (bottom ? bottom + GAP : 0)}px`;
  }
}

/** Put `el` into the dock at `edge`, ordered by each strip's remembered `order`. */
function dockInto(el, host, edge, order) {
  const d = dockOf(host, edge);
  edge = d.dataset.edge || edge;
  el._order = order;
  el.classList.add('docked'); el.classList.toggle('vertical', isVertical(edge));
  el.style.left = el.style.top = '';
  const after = [...d.children].find((c) => c !== el && (c._order ?? 0) > order);
  if (el.parentElement !== d || el.nextSibling !== (after || null)) d.insertBefore(el, after || null);
  layoutDocks(host);
}

/** Float `el` over `host` at (left, top), kept inside it. */
function floatAt(el, host, left, top) {
  if (el.parentElement !== host) host.append(el);
  el.classList.remove('docked', 'vertical');
  const W = host.clientWidth || 0, H = host.clientHeight || 0, w = el.offsetWidth || 200, hh = el.offsetHeight || 40;
  el.style.left = `${Math.max(0, Math.min(left, Math.max(0, W - w)))}px`;
  el.style.top = `${Math.max(0, Math.min(top, Math.max(0, H - hh)))}px`;
}

/**
 * Put a strip where it was last left: docked at an edge or floating (kept inside its canvas), or,
 * the first time, docked at the top in `rank` order.
 */
export function placeStrip(el, place, rank = el._rank ?? 0, home = el._home ?? 'top', host = null) {
  el._rank = rank; el._home = home;
  if (host) el._stripHost = host;
  el.dataset.place = place;
  host = hostOf(el);
  if (!host) return;
  const pos = readPos(place);
  if (pos && 'left' in pos && !pos.dock) floatAt(el, host, pos.left, pos.top);
  else dockInto(el, host, pos?.dock && EDGES.includes(pos.dock) ? pos.dock : home, pos?.dock ? pos.order ?? rank : rank);
}

/** Remember the order of every strip in the dock at `edge`. */
function saveDock(host, edge) {
  [...dockOf(host, edge).children].filter((c) => c.dataset.place).forEach((c, i) => { c._order = i; writePos(c.dataset.place, { dock: edge, order: i }); });
}

/**
 * The grip at a strip's left (or top) end: drag it to move the strip, dropping it near an edge of
 * the canvas to dock it there (the edge lights up) or anywhere else to leave it floating;
 * double-click it to send the strip back to its first place.
 */
export function stripGrip(el, place) {
  const grip = h('span', { class: 'strip-grip', role: 'separator', 'aria-label': 'Move the toolbar: drop it on an edge to dock it (double-click: back to its first place)', title: 'Drag to move this toolbar, or onto an edge of the canvas to dock it there · double-click to put it back' },
    h('i'), h('i'), h('i'));
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const host = hostOf(el);
    const from = el.closest('.strip-dock')?.dataset.edge || null;
    const bar = dockOf(host, 'bar'), barEl = bar.classList.contains('dock-bar') ? bar.closest('.toolbar') : null;
    void bar;
    const r = el.getBoundingClientRect();
    const dx = e.clientX - r.left, dy = e.clientY - r.top;
    // nothing moves while a toolbar is dragged: the tool column (even emptied by lifting this one
    // out) and the main toolbar keep their sizes until it's dropped
    const root = host.closest('.ws-root'), col = root?.querySelector(':scope > .ws-main > .tool-col'), gap = barEl?.querySelector(':scope > .spacer');
    // (their exact sizes: at a compact Density they're fractions of a pixel)
    const colShown = !!col?.offsetWidth;
    if (colShown) { col.style.minWidth = `${col.getBoundingClientRect().width}px`; col.classList.add('keep'); }
    if (barEl) barEl.style.minHeight = `${barEl.getBoundingClientRect().height}px`;
    // lifted out of wherever it is, it follows the pointer over the whole window (into the main
    // toolbar too) until it's dropped
    el.classList.remove('docked', 'vertical');
    el.classList.add('moving', 'lifted');
    document.body.append(el);
    el.style.left = `${r.left}px`; el.style.top = `${r.top}px`;
    if (from) saveDock(host, from);
    const hint = h('div', { class: 'dock-hint' });
    host.append(hint);
    const mark = h('div', { class: 'bar-mark' });
    const inside = (rect, ev) => ev.clientX >= rect.left && ev.clientX <= rect.right && ev.clientY >= rect.top && ev.clientY <= rect.bottom;
    const edgeAt = (ev) => {
      // the main toolbar: its left part, or its right part past the middle of the gap between them
      if (barEl && inside(barEl.getBoundingClientRect(), ev)) { const g = gap?.getBoundingClientRect(); return g && ev.clientX > g.left + g.width / 2 ? 'bar-end' : 'bar'; }
      if (colShown && inside(col.getBoundingClientRect(), ev)) return 'side';
      const hr = host.getBoundingClientRect();
      if (!inside(hr, ev)) return null;
      const x = ev.clientX - hr.left, y = ev.clientY - hr.top, W = host.clientWidth, H = host.clientHeight;
      // an empty tool column doesn't open up: its drop zone is the canvas's very left edge
      if (col && !colShown && x < SIDE_ZONE) return 'side';
      const near = [['top', y], ['bottom', H - y], ['left', x], ['right', W - x]].filter(([, d]) => d < SNAP).sort((p, q) => p[1] - q[1]);
      return near[0]?.[0] || null;
    };
    /** In the dock at `edge`, the strip the dropped one goes before (by where along it the pointer is). */
    const beforeIn = (d, edge, ev) => {
      const v = isVertical(edge), along = v ? ev.clientY : ev.clientX;
      return [...d.children].find((c) => { if (c === mark || c.hidden || !c.dataset.place) return false; const cr = c.getBoundingClientRect(); return along < (v ? cr.top + cr.height / 2 : cr.left + cr.width / 2); }) || null;
    };
    let edge = null;
    const move = (ev) => {
      el.style.left = `${ev.clientX - dx}px`; el.style.top = `${ev.clientY - dy}px`;
      edge = edgeAt(ev);
      const inBar = edge === 'bar' || edge === 'bar-end' || (edge === 'side' && colShown);
      hint.className = edge && !inBar ? `dock-hint on dock-${edge}` : 'dock-hint';
      // in the main toolbar or the tool column: a marker where it would go
      if (inBar) { const d = dockOf(host, edge); mark.classList.toggle('vertical', edge === 'side'); if (mark.parentElement !== d || mark.nextSibling !== beforeIn(d, edge, ev)) d.insertBefore(mark, beforeIn(d, edge, ev)); } else mark.remove();
    };
    const up = (ev) => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
      el.classList.remove('moving', 'lifted');
      hint.remove();
      if (col) { col.style.minWidth = ''; col.classList.remove('keep'); }
      if (barEl) barEl.style.minHeight = '';
      const marked = mark.parentElement ? mark.nextSibling : null;
      mark.remove();
      if (edge) {
        const d = dockOf(host, edge);
        el.classList.add('docked'); el.classList.toggle('vertical', isVertical(edge));
        el.style.left = el.style.top = '';
        d.insertBefore(el, edge === 'bar' || edge === 'bar-end' || edge === 'side' ? marked : beforeIn(d, edge, ev));
        saveDock(host, edge);
        layoutDocks(host);
      } else {
        // torn off: floating over the canvas where it was dropped
        const hr = host.getBoundingClientRect();
        const left = (parseFloat(el.style.left) || 0) - hr.left, top = (parseFloat(el.style.top) || 0) - hr.top;
        floatAt(el, host, left, top);
        writePos(place, { left: parseFloat(el.style.left) || 0, top: parseFloat(el.style.top) || 0 });
        layoutDocks(host);
      }
      el.dispatchEvent(new CustomEvent('strip-moved', { bubbles: true }));
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  });
  grip.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    writePos(place, null);
    // back in its first place, in its first order among the toolbars that start there too
    const host = hostOf(el), home = el._home ?? 'top', d = dockOf(host, home);
    for (const c of [...d.children]) if (c !== el && c.dataset.place && (c._home ?? 'top') === home) { writePos(c.dataset.place, null); c._order = c._rank ?? 0; }
    placeStrip(el, place);
    for (const c of [...d.children].filter((x) => x.dataset.place).sort((a, b) => (a._order ?? 0) - (b._order ?? 0))) d.append(c);
    el.dispatchEvent(new CustomEvent('strip-moved', { bubbles: true }));
  });
  return grip;
}

// ---------------------------------------------------------------- the pieces

const stop = (el) => { el.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter' && el.tagName === 'INPUT') el.blur(); if (e.key === 'Escape') el.blur(); }); return el; };

/** The strip's title: what the options are for. */
export const stripLabel = (text, ic = null) => h('span', { class: 'tool-strip-label' }, ic ? icon(ic, 15) : null, text);
export const stripSep = () => h('span', { class: 'sep' });

/** An icon (and optional label) button. */
export function stripButton({ icon: ic, label, title, onClick, active = false, danger = false, disabled = false }) {
  const b = button({ icon: ic, label, title, cls: 'btn-ghost strip-btn' + (danger ? ' strip-danger' : ''), onClick });
  if (active) b.classList.add('active');
  b.disabled = disabled;
  return b;
}

/** A number field with its unit; onSet(value) on change or Enter. */
export function stripNumber({ label, value, unit = '', step = '0.05', min = '0', max = null, onSet, width = 64, title = '', placeholder = '', disabled = false }) {
  const i = stop(h('input', { class: 'input', type: 'number', step, min, ...(max != null ? { max } : {}), value: value == null ? '' : String(value), placeholder, 'aria-label': label, style: { width: width + 'px' }, disabled }));
  i.addEventListener('change', () => { const v = parseFloat(i.value); if (Number.isFinite(v)) onSet(v); });
  return h('label', { class: 'strip-field', title: title || label }, h('span', {}, label), i, unit ? h('em', {}, unit) : null);
}

/** A select; options [[value, text]]; onSet(value). */
export function stripSelect({ label, value, options, onSet, title = '', showLabel = true, disabled = false }) {
  const s = stop(h('select', { class: 'select', 'aria-label': label, disabled }, ...options.map(([v, t]) => h('option', { value: String(v) }, t))));
  s.value = String(value);
  s.addEventListener('change', () => onSet(s.value));
  return h('label', { class: 'strip-field', title: title || label }, showLabel ? h('span', {}, label) : null, s);
}

/** A segmented choice: items [[id, text, title]]. */
export function stripSegmented({ label, items, value, onPick }) {
  return h('div', { class: 'segmented strip-seg', role: 'radiogroup', 'aria-label': label },
    ...items.map(([id, text, title]) => h('button', { class: 'btn' + (id === value ? ' active' : ''), type: 'button', role: 'radio', 'aria-checked': String(id === value), title: title || text, dataset: { value: id }, onClick: () => onPick(id) }, text)));
}

/**
 * The Properties button every selection strip ends with: opens (or closes) the selection's
 * Properties card. Always here, because double-click may do something else in places.
 */
export function stripProps({ open, onToggle }) {
  const b = stripButton({ icon: 'sliders', label: 'Properties', active: open, title: `${open ? 'Close' : 'Open'} the Properties of the selection (also right-click → Properties…)`, onClick: onToggle });
  b.classList.add('strip-props');
  b.setAttribute('aria-pressed', String(!!open));
  return b;
}
