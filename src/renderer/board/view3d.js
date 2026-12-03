// The Board's 3D preview (#40): the Board toolbar's 2D | 3D switch covers the 2D canvas with a
// three.js view of the board as the fab files make it, with every Footprint's body (view/board3d.js).
// It follows the Board: an edit, an undo or a Zone refill rebuilds it (a moment after, so a burst of
// changes is one rebuild). Clicking a body selects that Footprint, as in 2D; going back to 2D
// leaves the 2D view as it was.
import { h, toast } from '../ui/dom.js';
import { platform } from '../platform.js';
import { boardDabble } from '../io/dabble.js';
import { fabBaseName } from '../core/fab.js';
import { createViewer3d } from '../view/viewer3d.js';
import { boardMesh, boardSignature } from '../view/board3d.js';
import { holeKernel, onHoleKernel } from '../library/holes.js';
import { stripLabel, stripSep, stripButton } from '../ui/contextStrip.js';
import { bfRef } from '../core/footprint.js';

const PRESETS = [['iso', 'Iso', 'Look from the front left, above'], ['top', 'Top', 'Look down on the board'], ['bottom', 'Bottom', 'Look up at the underside'], ['front', 'Front', 'Look from the front edge'], ['side', 'Side', 'Look from the right edge']];
const WAIT = 150; // ms after the last change before rebuilding

export class BoardView3d {
  constructor(editor) {
    this.ed = editor;
    this.on = false;
    this.viewer = null;
    this.host = null;
    this.sig = null;       // what the shown meshes were built from
    this.info = null;      // { outline, thickness, bodies } of the last build
    this._framed = false;
    this._timer = null;
  }

  /** The 3D view's element, over the 2D canvas (under the cards and toolbars). */
  attach(ws) {
    this.host = h('div', { class: 'viewer3d-host', hidden: true, 'aria-label': 'Board in 3D' });
    ws.view.canvas.after(this.host);
  }

  /** Show the 3D view, or go back to 2D. */
  async show(on) {
    this.on = !!on;
    this.host.hidden = !this.on;
    if (this.on && !this.viewer) {
      this._making ||= createViewer3d(this.host, { background: this._bg(), onPick: (key) => this.pick(key) });
      try { this.viewer = await this._making; } catch (e) {
        this._making = null;
        this.error = String(e?.message || e);
        this.host.replaceChildren(h('div', { class: 'viewer3d-error' }, h('strong', {}, 'The 3D preview can\'t start here'), h('p', {}, `It needs WebGL, which this window doesn't have (${this.error}).`)));
      }
    }
    if (this.on) this.update();
    this.ed.refresh();
  }

  _bg() { return this.ed.app.canvasColors('board').background || '#14161b'; }

  /** The Board (or the selection) changed: rebuild soon, if the view is showing. */
  changed() {
    if (!this.on || !this.viewer) return;
    this._highlight();
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.update(), WAIT);
  }

  /** Rebuild the meshes if what they're made from changed, then show the selection. */
  update() {
    clearTimeout(this._timer);
    const v = this.viewer;
    if (!v || !this.on) return;
    v.setBackground(this._bg());
    const fills = this.ed.zoneFiller.fills, sig = boardSignature(this.ed.project, fills);
    if (sig !== this.sig) {
      this.sig = sig;
      let m;
      try { m = boardMesh(this.ed.project, { fills }); } catch (e) { console.error('3D preview', e); m = { parts: [], outline: false, thickness: 0 }; }
      if (!holeKernel()) this._holes ||= onHoleKernel(() => this.changed()); // a model with holes: drawn again, cut
      v.setParts(m.parts);
      this.info = { outline: m.outline, thickness: m.thickness, bodies: new Set(m.parts.filter((p) => p.key?.startsWith('fp:')).map((p) => p.key)).size };
      if (!this._framed) { this._framed = true; v.view('iso'); }
      this.ed._hint?.();
    }
    this._highlight();
  }

  _highlight() {
    const id = this.ed.fpSel.size === 1 ? [...this.ed.fpSel][0] : null;
    this.viewer?.setHighlight(id ? `fp:${id}` : null);
  }

  /** A click on a body selects its Footprint; on the board or nothing, clears the selection. */
  pick(key) {
    const ed = this.ed;
    ed.selection.clear(); ed.trackSel.clear(); ed.zoneSel.clear(); ed.drawSel.clear(); ed.netSel.clear();
    ed.fpSel = new Set(key?.startsWith('fp:') ? [key.slice(3)] : []);
    ed.refresh();
  }

  /** Keys while the 3D view shows: Home frames the board, Esc drops the selection; the 2D tools wait. */
  onKey(e) {
    if (e.key === 'Home') { this.viewer?.fit(); return true; }
    if (e.key === 'Escape') { if (this.ed.fpSel.size) this.pick(null); return true; }
    return true;
  }

  hint() {
    if (!this.viewer) return this.error ? '3D: this window has no WebGL' : '3D: starting…';
    const i = this.info || {};
    const sel = this.ed.fpSel.size === 1 && this.ed.board.footprints.find((f) => this.ed.fpSel.has(f.id));
    return [
      `3D preview from the fab files (${i.thickness ?? ''} mm board${i.outline === false ? ', no closed outline: a slab round the parts' : ''})`,
      sel ? `${bfRef(this.ed.project, sel) || 'Footprint'} selected` : 'click a part to select it',
      'drag to turn · right or middle drag to pan · wheel to zoom · Home frames it · 2D to edit',
    ].join(' · ');
  }

  /** The context strip in 3D: the view presets. */
  strip(s) {
    s.show(`3d|${this.viewer?.preset}`, () => [stripLabel('3D', 'cube'), stripSep(),
      ...PRESETS.map(([id, t, title]) => stripButton({ label: t, title, active: this.viewer?.preset === id, onClick: () => { this.viewer?.view(id); this.ed._updateStrip(); } })),
      stripButton({ icon: 'fit', title: 'Frame the board (Home)', onClick: () => this.viewer?.fit() }), stripSep(),
      stripButton({ icon: 'export', label: 'DabbleCAD…', title: 'Export to DabbleCAD: the board with its holes and every part (a group per Reference) as a .dabble design, to design an enclosure round it', onClick: () => this.exportDabble() })]);
  }

  /** Export to DabbleCAD…: the populated Board as a .dabble design. */
  async exportDabble() {
    const r = await platform.exportFile(`${fabBaseName(this.ed.project)}.dabble`, boardDabble(this.ed.project), 'dabble');
    if (r) toast(`Saved ${r.name}: open it in DabbleCAD. The board's bottom is on the workplane; each part is a group named by its reference.`, 'success', 5000);
  }
}
