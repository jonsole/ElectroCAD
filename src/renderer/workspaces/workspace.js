// A Workspace is one top-level tab (Schematic, Board, Gerber, Library). Every workspace uses
// the layout of DabbleCAD's Laser workspace (docs/UI.md, "Screen layout"):
//   toolbar / hint bar / [tool palette | ruled canvas | side panel] / bottom chips + status.
import { h, button, icon } from '../ui/dom.js';
import { Canvas2D } from '../view/canvas2d.js';
import { addResizer } from '../ui/resizer.js';
import { placeStrip, stripGrip } from '../ui/contextStrip.js';

/** A toolbar or palette button that is not built yet: shown, but disabled with a pointer to its ticket. */
export function later(opts, ticket) {
  const b = button({ ...opts, title: `${opts.title || opts.label} (coming in #${ticket})` });
  b.disabled = true;
  return b;
}

export const sep = () => h('span', { class: 'sep' });
export const spacer = () => h('span', { class: 'spacer' });

/**
 * A workspace's toolbar items cut into toolbars (#109): at each separator, those before the
 * spacer for the main toolbar's left part (`start`), those after it for its right (`end`).
 */
export function toolbarGroups(items) {
  const out = { start: [], end: [] };
  let part = 'start', cur = [];
  const flush = () => { if (cur.length) out[part].push(cur); cur = []; };
  for (const x of items) {
    if (x?.classList?.contains('spacer')) { flush(); part = 'end'; continue; }
    if (x?.classList?.contains('sep')) { flush(); continue; }
    if (x) cur.push(x);
  }
  flush();
  return out;
}

/** Collapsible uppercase side-panel section, like the Laser workspace's LAYERS / LASER. */
export function section(title, ...children) {
  return h('details', { class: 'panel-section', open: true }, h('summary', {}, title), ...children);
}

/** Segmented control (DabbleCAD .segmented); returns the element. Items: [id, label, icon, title, ticket?]. */
export function segmented(items, active, onPick) {
  const seg = h('div', { class: 'segmented' });
  for (const [id, label, ic, title, ticket] of items) {
    const b = ticket ? later({ label, icon: ic, title, size: 16 }, ticket) : button({ label, icon: ic, title, size: 16, onClick: () => onPick && onPick(id) });
    b.dataset.id = id;
    if (id === active) b.classList.add('active');
    seg.append(b);
  }
  return seg;
}

export class Workspace {
  /**
   * @param {object} cfg
   * @param {string} cfg.id
   * @param {string} cfg.label
   * @param {string} cfg.icon
   * @param {string} cfg.title         tab tooltip
   * @param {number} cfg.grid          snap grid in nm
   * @param {object} [cfg.frame]       sheet rectangle in nm
   * @param {object} [cfg.home]        rectangle fitted by Home
   * @param {Element[]} cfg.toolbar
   * @param {string} cfg.hint
   * @param {Element[]} cfg.tools      left tool palette buttons (null = separator)
   * @param {Element} cfg.side         side panel element
   * @param {() => Element[]} [cfg.chips]
   * @param {() => string} [cfg.status]
   * @param {() => object} cfg.colors    resolved Colour theme tokens for this canvas
   * @param {() => void} [cfg.onRefresh]
   * @param {(ctx, view, colors) => void} [cfg.draw]  draws the workspace content
   */
  constructor(cfg) {
    this.id = cfg.id;
    this.cfg = cfg;
    this.view = new Canvas2D({ grid: cfg.grid, frame: cfg.frame, home: cfg.home, colors: cfg.colors, draw: cfg.draw });
    this.hint = h('span', { class: 'hint-text' }, cfg.hint);
    this.chipStrip = h('div', { class: 'chip-strip' });
    // columns either side of the canvas that floating cards dock into (drag a card to an edge)
    this.dockL = h('div', { class: 'dock-col dock-left', role: 'complementary', 'aria-label': 'Docked panels, left' });
    this.dockR = h('div', { class: 'dock-col dock-right', role: 'complementary', 'aria-label': 'Docked panels, right' });
    this.statusText = h('div', { class: 'status-text' });
    // every toolbar can be moved (#109): the main toolbar is cut into toolbars at its separators,
    // and the tool palette is one too; each starts where it always was (the main toolbar's left or
    // right part, the tool column) and can be docked anywhere else or float
    const palette = h('div', { class: 'tool-strip tool-palette', role: 'toolbar', 'aria-label': `${cfg.label} tools` },
      ...cfg.tools.map((t) => t || h('span', { class: 'sep-h' })));
    const toolCol = h('div', { class: 'tool-col strip-dock dock-side', dataset: { edge: 'side' } });
    const { start, end } = toolbarGroups(cfg.toolbar);
    const group = (items, i, part) => h('div', { class: 'tool-strip bar-strip', role: 'toolbar', 'aria-label': `${cfg.label} toolbar ${part === 'bar' ? i + 1 : `right ${i + 1}`}` }, ...items);
    this.barStrips = [...start.map((g, i) => [group(g, i, 'bar'), `${cfg.id}.bar.${i}`, i, 'bar']), ...end.map((g, i) => [group(g, i, 'bar-end'), `${cfg.id}.bar-end.${i}`, i, 'bar-end']), [palette, `${cfg.id}.tools`, 0, 'side']];
    this.el = h('div', { class: 'ws-root', dataset: { ws: cfg.id }, role: 'tabpanel', 'aria-label': cfg.label },
      h('div', { class: 'toolbar', role: 'toolbar', 'aria-label': `${cfg.label} toolbar` },
        h('div', { class: 'strip-dock dock-bar', dataset: { edge: 'bar' }, role: 'group', 'aria-label': 'Toolbars' }), spacer(),
        h('div', { class: 'strip-dock dock-bar-end', dataset: { edge: 'bar-end' }, role: 'group', 'aria-label': 'Toolbars, right' })),
      h('div', { class: 'hint-bar' }, this.hint),
      h('div', { class: 'ws-main' }, toolCol, this.dockL, this.view.el, this.dockR, cfg.side || ''),
      h('div', { class: 'bottom-bar' }, this.chipStrip, this.statusText));
    for (const [el, place, rank, home] of this.barStrips) {
      el.prepend(stripGrip(el, place));
      placeStrip(el, place, rank, home, this.view.el);
    }
    const splitL = addResizer(this.dockL, { side: 'left', key: `${cfg.id}-dock-left`, min: 220, max: 560 });
    const splitR = addResizer(this.dockR, { side: 'right', key: `${cfg.id}-dock-right`, min: 220, max: 560 });
    // a column with no card showing takes no room, nor does its splitter (an empty card, such as
    // Properties with nothing to show, doesn't count)
    const tidy = () => {
      for (const [col, split] of [[this.dockL, splitL], [this.dockR, splitR]]) {
        const empty = ![...col.children].some((c) => c.style.display !== 'none' && !c.matches(':empty'));
        col.classList.toggle('empty', empty); split.classList.toggle('empty', empty);
      }
    };
    tidy();
    for (const col of [this.dockL, this.dockR]) new MutationObserver(tidy).observe(col, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });
    this.refresh();
  }

  refresh() {
    this.renderBar();
    if (this.cfg.onRefresh) this.cfg.onRefresh();
  }

  /** The bottom bar only: chips and status. */
  renderBar() {
    this.chipStrip.replaceChildren(...(this.cfg.chips ? this.cfg.chips() : []));
    this.statusText.textContent = this.cfg.status ? this.cfg.status() : '';
  }

  /** Redraw after a Colour theme or UI theme change. */
  recolor() {
    this.refresh();
    this.view.invalidate();
  }

  show(on) {
    this.el.classList.toggle('active', on);
    // floating toolbars are kept inside the canvas once it has a size
    if (on) requestAnimationFrame(() => { for (const [el, place] of this.barStrips) if (el.parentElement === this.view.el) placeStrip(el, place); });
    if (on) requestAnimationFrame(() => this.view.resize());
  }
}

/** Active-state tool palette button (only Select is live in the boot shell). */
export function toolButton(ic, title, { active = false, ticket = null } = {}) {
  const b = ticket ? later({ icon: ic, title }, ticket) : button({ icon: ic, title });
  if (active) b.classList.add('active');
  return b;
}

export { icon };
