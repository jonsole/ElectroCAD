// Pictures of a Footprint's 3D model for the AI (#147): the scene the Footprint editor's 3D view shows
// (a piece of board, the pads, silkscreen and the model), rendered offscreen from a few directions into
// one image. Top, front and side are square-on (orthographic) with rulers in the footprint's own
// coordinates (mm), so sizes can be read off them; iso is a perspective view to see the whole shape.

import { createViewer3d, loadThree } from './viewer3d.js';
import { modelMesh, modelShapes, placeholderMesh, footprintBoardMesh, isMetal, meshBounds } from '../library/models.js';
import { loadHoleKernel } from '../library/holes.js';

export const RENDER_VIEWS = {
  iso: 'Iso: from the front left, above',
  top: 'Top: as in the 2D editor (x right, y down)',
  front: 'Front: from the +y edge (x right, z up)',
  side: 'Right side: from the +x edge (−y to the right, z up)',
  bottom: 'Bottom: from under the board (x left, y down)',
};
const TILE = 400, BG = '#d3d7dd', INK = '#1d2026';
export const MAX_TILE = 800; // one view on its own may be this big; several, up to MAX_TILES each
export const MAX_TILES = 500;

let shared = null; // one offscreen viewer, kept
async function viewer(size) {
  if (shared?.renderer) {
    if (shared.host.clientWidth !== size) { Object.assign(shared.host.style, { width: `${size}px`, height: `${size}px` }); shared.resize(); }
    return shared;
  }
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  Object.assign(host.style, { position: 'fixed', left: '-10000px', top: '0', width: `${size}px`, height: `${size}px`, pointerEvents: 'none' });
  document.body.append(host);
  shared = await createViewer3d(host, { background: BG });
  shared.host = host;
  shared.renderer.setPixelRatio(1);
  shared.resize();
  return shared;
}

/** The smallest tick step from 1, 2, 5 × 10ⁿ mm that is at least `minPx` pixels apart. */
function niceStep(pxPerMm, minPx) {
  const raw = minPx / pxPerMm, p = 10 ** Math.floor(Math.log10(raw)), k = raw / p;
  return (k <= 1 ? 1 : k <= 2 ? 2 : k <= 5 ? 5 : 10) * p;
}
const fmt = (v) => String(Math.round(v * 1000) / 1000);

/**
 * Pictures of `fp` with `model` (default its own): { mediaType, data (base64), width, height, views:
 * [{ id, label }], region }. `views`: from RENDER_VIEWS (default iso, top, front, side). `xray`: every
 * shape but the leads is see-through, so leads inside a body or shell show. A close-up (#157): `frame`
 * is the box to look at ({ min, max }, mm in the mesh frame), `zoom` closes in on its centre, and the
 * rulers cover it; the rest of the model stays drawn round it. `size`: each view's size in pixels.
 */
export async function renderFootprint(fp, { model = fp.model, views = ['iso', 'top', 'front', 'side'], xray = false, frame = null, zoom = 1, size = TILE } = {}) {
  const THREE = await loadThree();
  const list0 = views.filter((id) => RENDER_VIEWS[id]);
  const T = Math.round(Math.max(100, Math.min(size, list0.length === 1 ? MAX_TILE : MAX_TILES)));
  const v = await viewer(T);
  if (model && model.source !== 'mesh' && modelShapes(fp, model).some((x) => x.hole)) await loadHoleKernel(); // cut its holes (#149)
  const parts = model ? modelMesh(fp, model) : [placeholderMesh(fp)];
  const board = footprintBoardMesh(fp);
  // xray: everything but the leads see-through (a metal shell hides leads as well as plastic does)
  const leads = new Set(model && model.source !== 'mesh' ? modelShapes(fp, model).filter((x) => x.kind === 'lead').map((x) => x.id) : []);
  v.setParts([...board, ...parts.map((p) => ({ positions: p.positions, normals: p.normals, color: p.color, clear: p.clear, metal: isMetal(p.material), opacity: xray && !leads.has(p.shapeId) ? 0.25 : undefined }))]);
  const all = v.bounds() || { min: [-5, -5, -1.6], max: [5, 5, 2] };
  // what's looked at: the whole model and pads (the rulers span those, not the whole piece of board),
  // or the frame; zoom closes in on its centre
  const whole = meshBounds([...parts, ...board.filter((p) => p.key !== 'board')]) || all;
  const k = Math.max(1, zoom || 1), f = frame || all, fc = f.min.map((x, i) => (x + f.max[i]) / 2);
  const b = { min: f.min.map((x, i) => fc[i] - (fc[i] - x) / k), max: f.max.map((x, i) => fc[i] + (x - fc[i]) / k) };
  const mb = frame || k > 1 ? b : whole;
  const list = list0;
  const cols = list.length === 1 ? 1 : list.length <= 4 ? 2 : 3, rows = Math.ceil(list.length / cols);
  const out = document.createElement('canvas');
  out.width = cols * T; out.height = rows * T;
  const g = out.getContext('2d');
  g.fillStyle = BG; g.fillRect(0, 0, out.width, out.height);
  const centre = b.min.map((x, i) => (x + b.max[i]) / 2);
  list.forEach((id, n) => {
    const ox = (n % cols) * T, oy = Math.floor(n / cols) * T;
    let ruler = null;
    if (id === 'iso') {
      v.view('iso', frame || k > 1 ? b : null);
      v.render();
    } else {
      // square-on: the axes across (u) and up (w) the picture, and where the camera looks from
      const spec = {
        top: { dir: [0, 0, 1], up: [0, 1, 0], u: 0, w: 1, uSign: 1, wSign: 1 },
        bottom: { dir: [0, 0, -1], up: [0, 1, 0], u: 0, w: 1, uSign: -1, wSign: 1 },
        front: { dir: [0, -1, 0], up: [0, 0, 1], u: 0, w: 2, uSign: 1, wSign: 1 },
        side: { dir: [1, 0, 0], up: [0, 0, 1], u: 1, w: 2, uSign: 1, wSign: 1 },
      }[id];
      const span = Math.max(b.max[spec.u] - b.min[spec.u], b.max[spec.w] - b.min[spec.w], frame || k > 1 ? 0.1 : 1) * 0.62;
      const cam = new THREE.OrthographicCamera(-span, span, span, -span, 0.01, 10000);
      cam.up.set(...spec.up);
      cam.position.set(centre[0] + spec.dir[0] * 500, centre[1] + spec.dir[1] * 500, centre[2] + spec.dir[2] * 500);
      cam.lookAt(...centre);
      cam.updateProjectionMatrix();
      v.renderer.render(v.scene, cam);
      ruler = { spec, span };
    }
    g.drawImage(v.renderer.domElement, 0, 0, T, T, ox, oy, T, T);
    // the view's name, a frame between tiles, and rulers on the square-on views
    g.font = 'bold 13px sans-serif'; g.fillStyle = INK; g.textBaseline = 'top';
    g.fillText(RENDER_VIEWS[id].split(':')[0], ox + 8, oy + 6);
    g.strokeStyle = '#8a8f98'; g.lineWidth = 1; g.strokeRect(ox + 0.5, oy + 0.5, T - 1, T - 1);
    if (ruler) drawRulers(g, ox, oy, ruler, centre, mb, id, T);
  });
  const url = out.toDataURL('image/jpeg', 0.88);
  return { mediaType: 'image/jpeg', data: url.slice(url.indexOf(',') + 1), width: out.width, height: out.height, views: list.map((id) => ({ id, label: RENDER_VIEWS[id] })), region: mb };
}

/**
 * Rulers along the bottom and left of a square-on tile, labelled in the footprint's coordinates (mm,
 * y down as in the 2D editor; z up from the board's top).
 */
function drawRulers(g, ox, oy, { spec, span }, centre, mb, id, TILE) {
  const px = TILE / (2 * span); // pixels per mm
  // a mesh coordinate on each axis -> pixels in the tile
  const toX = (val) => ox + TILE / 2 + (val - centre[spec.u]) * px * (id === 'bottom' ? -1 : 1);
  const toY = (val) => oy + TILE / 2 - (val - centre[spec.w]) * px;
  // what the footprint calls a mesh coordinate: y is the other way round
  const label = (axis, val) => fmt(axis === 1 ? -val : val);
  const axisName = ['x', 'y', 'z'];
  g.font = '11px sans-serif'; g.fillStyle = INK; g.strokeStyle = INK;
  const across = [mb.min[spec.u], mb.max[spec.u]], up = [mb.min[spec.w], mb.max[spec.w]];
  // a light band behind each ruler, so it reads over the board or a dark body
  g.fillStyle = 'rgba(211, 215, 221, 0.82)';
  const xs = [toX(across[0]), toX(across[1])].sort((a, b) => a - b), ys = [toY(up[1]), toY(up[0])];
  g.fillRect(Math.max(ox + 1, xs[0] - 22), oy + TILE - 30, Math.min(ox + TILE - 1, xs[1] + 22) - Math.max(ox + 1, xs[0] - 22), 28);
  g.fillRect(ox + 1, Math.max(oy + 1, ys[0] - 9), 40, Math.min(oy + TILE - 31, ys[1] + 9) - Math.max(oy + 1, ys[0] - 9));
  g.fillStyle = INK;
  const tick = (lo, hi, minPx, draw) => { const st = niceStep(px, minPx); for (let t = Math.ceil(lo / st - 1e-9) * st; t <= hi + 1e-9; t += st) draw(t); };
  // bottom: the axis across
  const yb = oy + TILE - 22;
  g.beginPath(); g.moveTo(toX(across[0]), yb); g.lineTo(toX(across[1]), yb); g.stroke();
  g.textBaseline = 'top'; g.textAlign = 'center';
  tick(across[0], across[1], 48, (t) => { const x = toX(t); g.beginPath(); g.moveTo(x, yb - 4); g.lineTo(x, yb + 4); g.stroke(); g.fillText(label(spec.u, t), x, yb + 5); });
  g.textAlign = 'right';
  g.fillStyle = 'rgba(211, 215, 221, 0.82)'; g.fillRect(ox + TILE - 44, oy + TILE - 50, 42, 16); g.fillStyle = INK;
  g.fillText(`${axisName[spec.u]} mm`, ox + TILE - 6, oy + TILE - 48);
  // left: the axis up the picture
  const xl = ox + 34;
  g.beginPath(); g.moveTo(xl, toY(up[0])); g.lineTo(xl, toY(up[1])); g.stroke();
  g.textBaseline = 'middle';
  tick(up[0], up[1], 22, (t) => { const y = toY(t); g.beginPath(); g.moveTo(xl - 4, y); g.lineTo(xl + 4, y); g.stroke(); g.fillText(label(spec.w, t), xl - 6, y); });
  g.textAlign = 'left'; g.textBaseline = 'top'; g.fillText(`${axisName[spec.w]} mm`, ox + 8, oy + 22);
  g.textAlign = 'start';
}
