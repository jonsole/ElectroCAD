// How selected (highlighted) things look, the same in every editor: Schematic parts, wires,
// labels and markup; Board footprints and outline; Symbol editor pins and graphics. The style is
// a Setting (Settings → Highlight); the colour is the Colour theme's Selection colour.
//
// Each editor draws its scene as usual, then calls highlight() with a function that draws just
// the selected items (in the colours it is given) and their boxes on screen.

export const HIGHLIGHT_STYLES = [
  ['glow', 'Glow', 'A soft halo in the selection colour around the selected things\' own lines'],
  ['colour', 'Colour', 'The selected things are drawn in the selection colour'],
  ['box', 'Box', 'A dashed box around each selected thing'],
  ['fade', 'Fade the rest', 'Everything else fades back, so the selection stands out'],
  ['brighten', 'Brighten', 'The selected things are drawn brighter in their own colours (deeper on light themes)'],
];
export const DEFAULT_HIGHLIGHT = 'glow';

const KEEP = new Set(['background', 'paper', 'symbolFill', 'zoneOpacity', 'inactiveDim']); // fills keep their colour

/** The theme with every colour turned into the selection colour (backgrounds kept). */
export function selectionColours(C) {
  const out = {};
  for (const [k, v] of Object.entries(C)) out[k] = KEEP.has(k) || typeof v !== 'string' ? v : C.selection;
  return out;
}

let scratch = null;
function layer(ctx) {
  const c = ctx.canvas;
  if (!scratch) scratch = document.createElement('canvas');
  if (scratch.width !== c.width || scratch.height !== c.height) { scratch.width = c.width; scratch.height = c.height; }
  const x = scratch.getContext('2d');
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.clearRect(0, 0, scratch.width, scratch.height);
  x.setTransform(ctx.getTransform());
  return [scratch, x];
}

/**
 * Highlight the selection.
 * @param {string} style       'glow' | 'colour' | 'box' | 'fade'
 * @param {(ctx, C) => void} drawOnly   draws just the selected things, in the colours given
 * @param {{x0,y0,x1,y1}[]} boxes        the selected things' screen boxes (for 'box')
 */
export function highlight(ctx, C, style, drawOnly, boxes = []) {
  if (!boxes.length) return;
  if (style === 'box') {
    ctx.save(); ctx.setLineDash([5, 4]); ctx.strokeStyle = C.selection; ctx.lineWidth = 1;
    for (const b of boxes) ctx.strokeRect(Math.round(b.x0) - 3.5, Math.round(b.y0) - 3.5, b.x1 - b.x0 + 7, b.y1 - b.y0 + 7);
    ctx.restore();
    return;
  }
  if (style === 'fade') {
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 0.62; ctx.fillStyle = C.background || '#000';
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.restore();
    drawOnly(ctx, C);
    return;
  }
  if (style === 'brighten') {
    // the selection redrawn in its own colours, more saturated and lighter (as Eagle does)
    const B = vividColours(C);
    const [img, x] = layer(ctx);
    drawOnly(x, { ...B, symbolFill: 'rgba(0,0,0,0)' }); // lines and text only: bodies keep their fill
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(img, 0, 0);
    // a hair thicker, so thin lines show it too
    const d = 0.7 * (ctx.getTransform().a || 1);
    ctx.drawImage(img, d, 0); ctx.drawImage(img, 0, d);
    ctx.restore();
    return;
  }
  const S = selectionColours(C);
  if (style === 'colour') { drawOnly(ctx, S); return; }
  // glow: the selection's shapes, blurred into a halo, under a crisp redraw in their own colours
  const [img, x] = layer(ctx);
  drawOnly(x, S);
  const T = ctx.getTransform(), dpr = T.a || 1;
  // only round the selection (its boxes, plus the halo's reach): blurring the whole canvas every
  // frame made editing a big board crawl while anything was selected (#108)
  const pad = 30 * dpr, W = ctx.canvas.width, H = ctx.canvas.height;
  let r = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const b of boxes) { r.x0 = Math.min(r.x0, b.x0); r.y0 = Math.min(r.y0, b.y0); r.x1 = Math.max(r.x1, b.x1); r.y1 = Math.max(r.y1, b.y1); }
  const sx = Math.max(0, Math.floor(T.a * r.x0 + T.e - pad)), sy = Math.max(0, Math.floor(T.d * r.y0 + T.f - pad));
  const ex = Math.min(W, Math.ceil(T.a * r.x1 + T.e + pad)), ey = Math.min(H, Math.ceil(T.d * r.y1 + T.f + pad));
  if (ex <= sx || ey <= sy) { drawOnly(ctx, C); return; }
  const w = ex - sx, hgt = ey - sy;
  // thin lines (wires, outlines) are drawn a few px apart first, so their halo is as strong as a
  // body's: stacked into one image, which is then blurred (twice, for the strength five blurs gave)
  const d = 1.5 * dpr;
  const [stack, sc] = scratchOf(1, w, hgt);
  for (const [ox, oy] of [[0, 0], [d, 0], [-d, 0], [0, d], [0, -d]]) sc.drawImage(img, sx, sy, w, hgt, ox, oy, w, hgt);
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.shadowColor = C.selection; ctx.shadowBlur = 8 * dpr; ctx.globalAlpha = 0.9;
  ctx.drawImage(stack, 0, 0, w, hgt, sx, sy, w, hgt);
  ctx.drawImage(stack, 0, 0, w, hgt, sx, sy, w, hgt);
  ctx.restore();
  drawOnly(ctx, C);
}

const scratches = [];
/** A cleared scratch canvas (number `i`) at least w × h: [canvas, its context]. */
function scratchOf(i, w, h) {
  let c = scratches[i];
  if (!c) c = scratches[i] = document.createElement('canvas');
  if (c.width < w || c.height < h) { c.width = Math.max(c.width, w); c.height = Math.max(c.height, h); }
  const x = c.getContext('2d');
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.clearRect(0, 0, w, h);
  return [c, x];
}

/** Screen box of world box b. */
export const screenBox = (view, b) => {
  const [x0, y0] = view.toScreen([b.x0, b.y0]), [x1, y1] = view.toScreen([b.x1, b.y1]);
  return { x0: Math.min(x0, x1), y0: Math.min(y0, y1), x1: Math.max(x0, x1), y1: Math.max(y0, y1) };
};

/**
 * Bring world box `b` into view on a Canvas2D: pan so it is centred when any of it is off
 * screen, zooming out only if it doesn't fit (cross-probing).
 */
export function revealBox(cv, b, margin = 40) {
  if (!cv.w) return;
  const v = cv.view, R = 22; // the rulers
  const [x0, y0] = v.toScreen([b.x0, b.y0]), [x1, y1] = v.toScreen([b.x1, b.y1]);
  const inside = x0 >= R + margin && y0 >= R + margin && x1 <= cv.w - margin && y1 <= cv.h - margin;
  if (inside) return;
  if (x1 - x0 > cv.w - R - 2 * margin || y1 - y0 > cv.h - R - 2 * margin) {
    const pad = Math.max(b.x1 - b.x0, b.y1 - b.y0) * 0.15 + 1e6;
    v.fit({ x0: b.x0 - pad, y0: b.y0 - pad, x1: b.x1 + pad, y1: b.y1 + pad }, cv.w - R, cv.h - R, 30);
    v.pan(R, R);
  } else {
    v.pan((R + cv.w) / 2 - (x0 + x1) / 2, (R + cv.h) / 2 - (y0 + y1) / 2);
  }
  cv.invalidate();
}


// ---------------------------------------------------------------- colour maths for Brighten

function parse(c) {
  let m = /^#([0-9a-f]{3})$/i.exec(c);
  if (m) return m[1].split('').map((v) => parseInt(v + v, 16));
  m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(c);
  if (m) return m.slice(1).map((v) => parseInt(v, 16));
  m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(c);
  return m ? m.slice(1).map(Number) : null;
}
function toHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
const hsl = (h, s, l) => `hsl(${Math.round(h)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`;

/**
 * Every colour of the theme made brighter for Brighten, the same on dark and light canvases (as
 * Eagle does): more saturated and lighter. Greys can't be saturated, so they only get lighter.
 * Backgrounds and fills are kept.
 */
export function vividColours(C) {
  const out = {};
  for (const [k, v] of Object.entries(C)) {
    const rgb = typeof v === 'string' && !KEEP.has(k) ? parse(v) : null;
    if (!rgb) { out[k] = v; continue; }
    let [h, s, l] = toHsl(rgb);
    const grey = (Math.max(...rgb) - Math.min(...rgb)) / 255 < 0.16;
    if (!grey) s = Math.min(1, s * 1.35 + 0.2);
    l = l + (1 - l) * (grey ? 0.55 : 0.4);
    out[k] = hsl(h, s, l);
  }
  return out;
}
