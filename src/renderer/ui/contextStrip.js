// The context strip: a small floating toolbar at the top of the canvas with the options for the
// tool in use (corner style while routing, corner radius for rectangles…) or the actions for what
// is selected (rotate, flip, delete…), so the main toolbar keeps only what always applies. Each
// editor says what to show from its refresh(); the strip rebuilds only when that changes, so a
// field being typed in keeps its focus.
import { h, button, icon } from './dom.js';

export class ContextStrip {
  /** `place`: the name its position is remembered under (one per editor; the routing strip shares it). */
  constructor(label = 'Options', place = null, rank = 0) {
    this.el = h('div', { class: 'tool-strip context-strip', role: 'toolbar', 'aria-label': label, hidden: true });
    this.body = h('div', { class: 'strip-body' });
    this.place = place;
    this.el._rank = rank;
    this.el.append(...(place ? [stripGrip(this.el, place)] : []), this.body);
    this.key = null;
    // clicks on the strip aren't clicks on the canvas
    for (const ev of ['pointerdown', 'mousedown', 'dblclick', 'wheel']) this.el.addEventListener(ev, (e) => e.stopPropagation(), { passive: ev === 'wheel' });
  }

  mount(host) { host.append(this.el); return this; }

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
    if (this.place) placeStrip(this.el, this.place);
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
export const EDGES = ['top', 'bottom', 'left', 'right'];
const SNAP = 36; // px from an edge where a dropped strip docks

/** The canvas a strip lives on (the element its docks are in). */
const hostOf = (el) => el._stripHost || (el._stripHost = el.closest('.strip-dock')?.parentElement || el.parentElement);

/** The dock for `edge` on `host`, made the first time. */
function dockOf(host, edge) {
  host._docks ||= {};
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
  el._order = order;
  el.classList.add('docked'); el.classList.toggle('vertical', edge === 'left' || edge === 'right');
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
export function placeStrip(el, place, rank = el._rank ?? 0) {
  el._rank = rank;
  el.dataset.place = place;
  const host = hostOf(el);
  if (!host) return;
  const pos = readPos(place);
  if (pos && 'left' in pos && !pos.dock) floatAt(el, host, pos.left, pos.top);
  else dockInto(el, host, pos?.dock && EDGES.includes(pos.dock) ? pos.dock : 'top', pos?.dock ? pos.order ?? rank : rank);
}

/** Remember the order of every strip in the dock at `edge`. */
function saveDock(host, edge) {
  [...dockOf(host, edge).children].forEach((c, i) => { c._order = i; if (c.dataset.place) writePos(c.dataset.place, { dock: edge, order: i }); });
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
    const r = el.getBoundingClientRect(), hr = host.getBoundingClientRect();
    const dx = e.clientX - r.left, dy = e.clientY - r.top;
    // lift it out of its dock, floating where it was, to drag it
    floatAt(el, host, r.left - hr.left, r.top - hr.top);
    el.classList.add('moving');
    const hint = h('div', { class: 'dock-hint' });
    host.append(hint);
    const edgeAt = (ev) => {
      const x = ev.clientX - hr.left, y = ev.clientY - hr.top, W = host.clientWidth, H = host.clientHeight;
      const near = [['top', y], ['bottom', H - y], ['left', x], ['right', W - x]].filter(([, d]) => d < SNAP).sort((p, q) => p[1] - q[1]);
      return near[0]?.[0] || null;
    };
    let edge = null;
    const move = (ev) => {
      floatAt(el, host, ev.clientX - hr.left - dx, ev.clientY - hr.top - dy);
      edge = edgeAt(ev);
      hint.className = edge ? `dock-hint on dock-${edge}` : 'dock-hint';
    };
    const up = (ev) => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
      el.classList.remove('moving');
      hint.remove();
      if (edge) {
        // among the strips already there, in order of where it was dropped along the edge
        const d = dockOf(host, edge), along = edge === 'top' || edge === 'bottom' ? ev.clientX : ev.clientY;
        const before = [...d.children].find((c) => { const cr = c.getBoundingClientRect(); return along < (edge === 'top' || edge === 'bottom' ? cr.left + cr.width / 2 : cr.top + cr.height / 2); });
        el.classList.add('docked'); el.classList.toggle('vertical', edge === 'left' || edge === 'right');
        el.style.left = el.style.top = '';
        d.insertBefore(el, before || null);
        saveDock(host, edge);
        layoutDocks(host);
      } else {
        writePos(place, { left: parseFloat(el.style.left) || 0, top: parseFloat(el.style.top) || 0 });
      }
      if (from && from !== edge) saveDock(host, from);
      el.dispatchEvent(new CustomEvent('strip-moved', { bubbles: true }));
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  });
  grip.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    writePos(place, null);
    placeStrip(el, place);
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
