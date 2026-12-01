// The Connect view (#111 M3): which Pad each Pin of a Part goes to, for one Footprint variant, as
// Eagle's Connect dialog does it but drawn. The Part's Units on the left and the Footprint on the
// right, on one canvas, with a line for each connection. Click a Pin, then a Pad, to connect them
// (several Pads per Pin are fine; a Pad has one Pin); click a connected Pad of the selected Pin to
// disconnect it. After a connection the next Pin with no Pad is selected. Hovering a Pin lights its
// Pads, and the other way round. The table beside lists every Pin with its Pads, editable as text,
// and the Pads no Pin uses. Edits are the Part page's (one undo history).
import { h, button, toast } from '../ui/dom.js';
import { librarySource, unitView, partPins, padsOf, setPads, autoConnect, connectStatus, pinText } from '../core/parts.js';
import { drawUnit } from '../schematic/render.js';
import { drawPad } from '../board/render.js';
import { shapePoints } from '../core/geom.js';
import { mm } from '../core/units.js';

const GAP = mm(5); // between Units on the left

export class ConnectView {
  constructor(app, host) {
    this.app = app;
    this.host = host; // the Library tab
    this.variantId = null;
    this.sel = null;   // { kind: 'pin', key } | { kind: 'pad', pad }
    this.hover = null;
    this.canvas = h('canvas', { class: 'cv-canvas', 'aria-label': 'Pins and pads' });
    this.tableEl = h('div', { class: 'cv-table' });
    this.headEl = h('div', { class: 'cv-head' });
    this.el = h('div', { class: 'connect-view', hidden: true, role: 'region', 'aria-label': 'Connect' }, this.headEl,
      h('div', { class: 'cv-body' }, h('div', { class: 'cv-stage' }, this.canvas), this.tableEl));
    this.canvas.addEventListener('pointermove', (e) => { const hit = this.hit(e); if (JSON.stringify(hit) !== JSON.stringify(this.hover)) { this.hover = hit; this.draw(); } });
    this.canvas.addEventListener('pointerleave', () => { this.hover = null; this.draw(); });
    this.canvas.addEventListener('click', (e) => this.click(this.hit(e)));
    new ResizeObserver(() => this.draw()).observe(this.canvas);
  }

  get page() { return this.host.page; }
  get part() { return this.page.draft; }
  get lib() { return this.page.lib; }
  get src() { return librarySource(this.lib); }
  get vi() { return this.part ? this.part.footprints.findIndex((v) => v.id === this.variantId) : -1; }
  get variant() { return this.part?.footprints[this.vi] || null; }
  get fp() { return this.variant ? this.src.footprint(this.variant.footprint) : null; }
  get active() { return this.app.libMode === 'connect'; }

  open(variantId) { this.variantId = variantId; this.sel = null; this.hover = null; this.firstPin(); }

  /** Select the first Pin with no Pad. */
  firstPin() {
    const st = this.variant && connectStatus(this.src, this.part, this.variant);
    const p = st?.pins[0];
    this.sel = p ? { kind: 'pin', key: `${p.unit}.${p.pin}` } : null;
  }

  edit(label, fn) {
    const i = this.vi;
    if (i < 0) return;
    this.page.edit(label, (p) => fn(p.footprints[i], p));
    this.refresh();
  }

  // ---------------------------------------------------------------- layout

  /** Where everything is drawn: { units: [{ view, ox }], pins: [{ key, unit, pin, at (screen) }], pads: [{ pad, at }], sym, fpv }. */
  layout() {
    const r = this.canvas.getBoundingClientRect();
    const W = r.width, H = r.height, half = W / 2;
    const part = this.part, v = this.variant;
    const units = part.units.map((u, i) => unitView(this.src, part, i, v)).filter(Boolean);
    // Units side by side, each in its own frame
    let x = 0, y0 = Infinity, y1 = -Infinity;
    const placed = units.map((view) => {
      const pts = [...view.graphics.flatMap(shapePoints), ...view.pins.flatMap((p) => { const d = { L: [-1, 0], R: [1, 0], U: [0, -1], D: [0, 1] }[p.dir] || [0, 0]; return [p.at, [p.at[0] + d[0] * p.length, p.at[1] + d[1] * p.length]]; })];
      const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
      const bx0 = Math.min(...xs, 0), bx1 = Math.max(...xs, 0);
      const ox = x - bx0;
      x += bx1 - bx0 + GAP;
      y0 = Math.min(y0, ...ys); y1 = Math.max(y1, ...ys);
      return { view, ox };
    });
    const sw = Math.max(1, x - GAP), sh = Math.max(1, y1 - y0), pad = 40;
    const ss = Math.min((half - 2 * pad) / sw, (H - 2 * pad) / sh, 12 / mm(1));
    const sox = (half - sw * ss) / 2, soy = (H - sh * ss) / 2 - y0 * ss;
    const sym = { scale: ss, toScreen: ([px, py]) => [sox + px * ss, soy + py * ss] };
    const pins = [];
    for (const { view, ox } of placed) for (const p of view.pins) pins.push({ key: p.key, unit: view.name, pin: p.name, view, ox, at: sym.toScreen([p.at[0] + ox, p.at[1]]) });
    // the Footprint on the right
    const fp = this.fp, pads = [];
    let fpv = null;
    if (fp?.pads.length) {
      const xs = fp.pads.flatMap((q) => [q.at[0] - q.size[0] / 2, q.at[0] + q.size[0] / 2]), ys = fp.pads.flatMap((q) => [q.at[1] - q.size[1] / 2, q.at[1] + q.size[1] / 2]);
      const fx0 = Math.min(...xs), fx1 = Math.max(...xs), fy0 = Math.min(...ys), fy1 = Math.max(...ys);
      const fs = Math.min((half - 2 * pad) / Math.max(1, fx1 - fx0), (H - 2 * pad) / Math.max(1, fy1 - fy0), 40 / mm(1));
      const fox = half + (half - (fx1 - fx0) * fs) / 2 - fx0 * fs, foy = (H - (fy1 - fy0) * fs) / 2 - fy0 * fs;
      fpv = { scale: fs, toScreen: ([px, py]) => [fox + px * fs, foy + py * fs] };
      for (const q of fp.pads) if (q.number !== '') pads.push({ pad: q, at: fpv.toScreen(q.at), r: Math.max(6, (Math.min(...q.size) * fs) / 2) });
    }
    return { W, H, half, placed, pins, pads, sym, fpv };
  }

  hit(e) {
    if (!this.part || !this.variant) return null;
    const r = this.canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    const L = this.layout();
    let best = null, bd = 14;
    for (const p of L.pins) { const d = Math.hypot(p.at[0] - x, p.at[1] - y); if (d < bd) { bd = d; best = { kind: 'pin', key: p.key }; } }
    for (const p of L.pads) {
      const q = p.pad, [cx, cy] = p.at, hw = (q.size[0] * L.fpv.scale) / 2 + 3, hh = (q.size[1] * L.fpv.scale) / 2 + 3;
      if (Math.abs(x - cx) <= hw && Math.abs(y - cy) <= hh) return { kind: 'pad', pad: q.number };
    }
    return best;
  }

  /** Which Pin a Pad has in this variant (its key), or null. */
  pinOfPad(pad) {
    const c = this.variant?.connect.find((x) => x.pads.includes(pad));
    return c ? `${c.unit}.${c.pin}` : null;
  }

  click(hit) {
    if (!hit) { this.sel = null; this.draw(); this.renderTable(); return; }
    if (this.page.readOnly) { toast('Built-in parts are read-only: Copy to my library first.', 'info', 2500); return; }
    const split = (key) => { const i = key.indexOf('.'); return [key.slice(0, i), key.slice(i + 1)]; };
    if (hit.kind === 'pin') {
      if (this.sel?.kind === 'pad') { this.connect(hit.key, this.sel.pad); return; }
      this.sel = hit; // (the next unconnected Pin is often selected already: clicking it keeps it)
    } else if (this.sel?.kind === 'pin') {
      const [u, p] = split(this.sel.key);
      const has = padsOf(this.variant, u, p);
      if (has.includes(hit.pad)) { this.edit(`Disconnect pad ${hit.pad}`, (v) => setPads(v, u, p, has.filter((x) => x !== hit.pad))); }
      else this.connect(this.sel.key, hit.pad);
      return;
    } else this.sel = hit;
    this.draw(); this.renderTable();
  }

  /** Connect Pin `key` to `pad` (added to its Pads); then the next Pin with no Pad is selected. */
  connect(key, pad) {
    const i = key.indexOf('.'), u = key.slice(0, i), p = key.slice(i + 1);
    this.edit(`Connect ${pinText(p)} to pad ${pad}`, (v) => setPads(v, u, p, [...padsOf(v, u, p), pad]));
    this.firstPin();
    if (!this.sel) this.sel = { kind: 'pin', key };
    this.refresh();
  }

  // ---------------------------------------------------------------- drawing

  draw() {
    const c = this.canvas;
    if (!this.active || !this.part || !this.variant) return;
    const r = c.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(r.width * dpr) || c.height !== Math.round(r.height * dpr)) { c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr); }
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const CS = this.app.canvasColors('schematic'), CB = this.app.canvasColors('board');
    const L = this.layout();
    ctx.fillStyle = CS.paper || CS.background; ctx.fillRect(0, 0, L.half, L.H);
    ctx.fillStyle = CB.background; ctx.fillRect(L.half, 0, L.W - L.half, L.H);
    for (const { view, ox } of L.placed) {
      drawUnit(ctx, L.sym.toScreen, L.sym.scale, view, { at: [ox, 0], rot: 0, mirror: false }, null, CS, {});
      const [lx, ly] = L.sym.toScreen([ox, Math.min(...view.graphics.flatMap(shapePoints).map((q) => q[1]), 0)]);
      ctx.fillStyle = CS.note || '#888'; ctx.font = '12px system-ui, sans-serif'; ctx.textAlign = 'left';
      if (this.part.units.length > 1) ctx.fillText(`Unit ${view.name}`, lx, ly - 18);
    }
    const sel = this.sel, hov = this.hover;
    const lit = new Set(), litPads = new Set();
    for (const s of [sel, hov]) {
      if (s?.kind === 'pin') { lit.add(s.key); const [u, p] = [s.key.slice(0, s.key.indexOf('.')), s.key.slice(s.key.indexOf('.') + 1)]; for (const q of padsOf(this.variant, u, p)) litPads.add(q); }
      if (s?.kind === 'pad') { litPads.add(s.pad); const k = this.pinOfPad(s.pad); if (k) lit.add(k); }
    }
    // the connections: faint, the lit ones strong
    const padAt = new Map(L.pads.map((p) => [p.pad.number, p.at]));
    const pinAt = new Map(L.pins.map((p) => [p.key, p.at]));
    for (const cn of this.variant.connect) {
      const a = pinAt.get(`${cn.unit}.${cn.pin}`);
      if (!a) continue;
      for (const pd of cn.pads) {
        const b = padAt.get(pd);
        if (!b) continue;
        const on = lit.has(`${cn.unit}.${cn.pin}`);
        ctx.strokeStyle = on ? CS.selection || '#4f8cff' : 'rgba(127,140,160,0.35)'; ctx.lineWidth = on ? 2 : 1;
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.bezierCurveTo(a[0] + 80, a[1], b[0] - 80, b[1], b[0], b[1]); ctx.stroke();
      }
    }
    // pads, with the unconnected ones outlined in red
    const used = new Set(this.variant.connect.flatMap((x) => x.pads));
    if (L.fpv) for (const { pad, at } of L.pads) {
      drawPad(ctx, L.fpv, CB, { ...pad, number: pad.number }, 'F.Cu');
      const hw = (pad.size[0] * L.fpv.scale) / 2 + 3, hh = (pad.size[1] * L.fpv.scale) / 2 + 3;
      if (litPads.has(pad.number) || !used.has(pad.number)) {
        ctx.strokeStyle = litPads.has(pad.number) ? CS.selection || '#4f8cff' : '#e5484d'; ctx.lineWidth = 2; ctx.setLineDash(litPads.has(pad.number) ? [] : [4, 3]);
        ctx.strokeRect(at[0] - hw, at[1] - hh, hw * 2, hh * 2); ctx.setLineDash([]);
      }
    }
    // pin tips: a filled dot when connected, a hollow red ring when not, a ring when lit
    for (const p of L.pins) {
      const connected = padsOf(this.variant, p.unit, p.pin).length > 0;
      ctx.beginPath(); ctx.arc(p.at[0], p.at[1], lit.has(p.key) ? 7 : 4.5, 0, Math.PI * 2);
      if (lit.has(p.key)) { ctx.strokeStyle = CS.selection || '#4f8cff'; ctx.lineWidth = 2.5; ctx.stroke(); }
      else if (connected) { ctx.fillStyle = CS.wire || '#3fb950'; ctx.fill(); }
      else { ctx.strokeStyle = '#e5484d'; ctx.lineWidth = 2; ctx.stroke(); }
    }
    ctx.fillStyle = CS.note || '#888'; ctx.font = '12px system-ui, sans-serif'; ctx.textAlign = 'left';
    ctx.fillText(this.sel?.kind === 'pin' ? `Pin ${pinText(this.sel.key.slice(this.sel.key.indexOf('.') + 1))}: click its pad` : this.sel?.kind === 'pad' ? `Pad ${this.sel.pad}: click its pin` : 'Click a pin, then its pad', 12, L.H - 12);
  }

  // ---------------------------------------------------------------- the head and the table

  renderHead() {
    const v = this.variant, part = this.part;
    if (!v) { this.headEl.replaceChildren(); return; }
    const st = connectStatus(this.src, part, v);
    const ro = this.page.readOnly;
    const auto = (label, mode, title) => button({ label, cls: 'btn-outline btn-xs', title, disabled: ro, onClick: () => { this.edit(label, (vv, p) => autoConnect(this.src, p, vv, mode, { from: p.footprints[0] })); this.firstPin(); this.refresh(); } });
    this.headEl.replaceChildren(
      h('div', { class: 'cv-title' }, h('b', {}, `${part.name}: ${v.name}`), h('span', { class: 'cv-status ' + (st.pins.length || st.missing.length ? 'pp-bad' : 'pp-good') }, `${st.connected} / ${st.total} pins connected${st.pads.length ? ` · ${st.pads.length} pad${st.pads.length === 1 ? '' : 's'} unused` : ''}`)),
      h('div', { class: 'cv-actions' },
        part.footprints.length > 1 ? h('select', { class: 'select', 'aria-label': 'Footprint', onChange: (e) => { this.open(e.target.value); this.refresh(); } }, ...part.footprints.map((x) => h('option', { value: x.id, selected: x.id === v.id }, x.name))) : null,
        auto('Auto: by name', 'name', 'Each pin to the pad named like it (1 → 1, A1 → A1)'),
        auto('Auto: in order', 'order', 'Pins in order, Unit by Unit, to pads in number order'),
        this.vi > 0 ? auto(`Auto: as ${part.footprints[0].name}`, 'like', 'The same pad numbers as the first footprint') : null,
        button({ label: 'Clear', icon: 'trash', cls: 'btn-outline btn-xs', disabled: ro, onClick: () => { this.edit('Clear connections', (vv) => { vv.connect = []; }); this.firstPin(); this.refresh(); } }),
        button({ label: 'Done', cls: 'btn-primary btn-xs', title: 'Back to the Part page', onClick: () => this.host.openItem('part', this.page.partId) })));
  }

  renderTable() {
    const v = this.variant;
    if (!v) { this.tableEl.replaceChildren(); return; }
    const part = this.part, ro = this.page.readOnly;
    const st = connectStatus(this.src, part, v);
    const padSet = new Set((this.fp?.pads || []).map((p) => p.number));
    const rows = partPins(this.src, part).map(({ unit, pin }) => {
      const key = `${unit}.${pin}`, pads = padsOf(v, unit, pin);
      const input = h('input', { class: 'input cv-pads', type: 'text', value: pads.join(', '), 'aria-label': `Pads for ${unit}.${pinText(pin)}`, disabled: ro, placeholder: '—' });
      input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') input.blur(); });
      input.addEventListener('change', () => {
        const list = input.value.split(/[\s,]+/).filter(Boolean);
        const bad = list.filter((x) => !padSet.has(x));
        if (bad.length) { toast(`${this.fp?.name || 'The footprint'} has no pad ${bad.join(', ')}.`, 'warn'); input.value = pads.join(', '); return; }
        this.edit(`Pads of ${pinText(pin)}`, (vv) => setPads(vv, unit, pin, list));
        this.refresh();
      });
      return h('div', { class: 'cv-row' + (this.sel?.kind === 'pin' && this.sel.key === key ? ' on' : '') + (pads.length ? '' : ' cv-none'), dataset: { pin: key },
        onClick: (e) => { if (e.target !== input) { this.sel = { kind: 'pin', key }; this.refresh(); } } },
        h('span', { class: 'cv-pin', title: key }, part.units.length > 1 ? `${unit}.${pinText(pin)}` : pinText(pin)), input);
    });
    this.tableEl.replaceChildren(
      h('div', { class: 'cv-row cv-headrow' }, h('span', {}, 'Pin'), h('span', {}, 'Pads')),
      ...rows,
      st.pads.length ? h('p', { class: 'side-note' }, `Pads no pin uses: ${st.pads.join(', ')}`) : '',
      st.missing.length ? h('p', { class: 'lib-problems' }, st.missing.map((m) => `${pinText(m.pin)} → pad ${m.pad}, which ${this.fp?.name} hasn't got`).join('; ')) : '');
  }

  // the Library tab's editor interface
  toolbar() {
    this.btn = {
      undo: button({ icon: 'undo', title: 'Undo (Ctrl+Z)', onClick: () => { this.page.undo(); this.refresh(); } }),
      redo: button({ icon: 'redo', title: 'Redo (Ctrl+Shift+Z)', onClick: () => { this.page.redo(); this.refresh(); } }),
    };
    return [this.btn.undo, this.btn.redo];
  }
  get history() { return this.page.history; }
  get ownHistory() { return true; }
  undo() { this.page.undo(); this.refresh(); }
  redo() { this.page.redo(); this.refresh(); }
  tools() { return []; }
  chips() { return []; }
  status() { return this.variant ? `Connect ${this.part.name} · ${this.variant.name} (${this.fp?.name || 'no footprint'})` : 'No footprint'; }
  onKey(e) { if (e.key === 'Escape') { this.sel = null; this.refresh(); return true; } return false; }

  refresh() {
    this.el.hidden = !this.active;
    if (this.btn) { this.btn.undo.disabled = !this.page.history.canUndo; this.btn.redo.disabled = !this.page.history.canRedo; }
    if (!this.active) return;
    if (!this.variant) { this.host.openItem('part', this.page.partId); return; }
    this.renderHead(); this.renderTable(); this.draw();
  }
}
