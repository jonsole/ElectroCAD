// Draws Symbols on the schematic canvas with the Schematic Colour theme (#51).
// Graphics are in the Symbol's local frame (nm); `place` applies the Symbol's rotation/mirror.
import { chamferPts, OCTAGON } from '../core/collision.js';
import { vectorLayout, vectorWidth, FONTS } from '../core/strokefont.js';
import { overbarRuns, hasOverbar, plainText } from '../core/overbar.js';
import { drawOriginMark } from '../view/handles.js';
import { place, arcCircle, shapePoints } from '../core/geom.js';
import { compUnit } from '../core/project.js';
import { partUnit, pinText as pinName } from '../core/parts.js';
import { courtyardBounds } from '../core/footprint.js';
import { mm } from '../core/units.js';
import { junctions, connectedPins, wireCrossings } from '../core/netlist.js';
import { placeFields, styleFor } from '../core/fields.js';
import { labelShape, labelFrame, labelBounds, isPower, labelLook, labelSize, labelText, showsRefs } from '../core/labels.js';
import { sheetRefs } from '../core/sheetRefs.js';
import { textLayout, drawingBounds, expandVariables, titleBlockLayout } from '../core/drawings.js';

const LINE = mm(0.2);      // symbol body line width
const PIN_LINE = mm(0.15);
const TEXT = mm(1.27);     // field text height

const DIRS = { L: [-1, 0], R: [1, 0], U: [0, -1], D: [0, 1] };

/**
 * Draw one Unit of a Part.
 * @param ctx      canvas 2D context (screen space)
 * @param toScreen world [x,y] -> screen [x,y]
 * @param scale    px per nm
 * @param unit     the Unit as shown (core/parts.js unitView: its Symbol, Pins with their numbers)
 * @param sym      {at, rot, mirror}
 * @param fields   { reference, value } strings to show (null to hide)
 * @param C        resolved Schematic Colour theme
 * @param opts     { alpha }
 */
export function drawUnit(ctx, toScreen, scale, unit, sym, fields, C, opts = {}) {
  if (!unit) return;
  const P = (p) => toScreen(place(p, sym.at, sym.rot, sym.mirror));
  ctx.save();
  if (opts.alpha != null) ctx.globalAlpha = opts.alpha;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const bodyW = Math.max(1, LINE * scale);
  for (const g of unit.graphics) {
    if (g.type === 'text') {
      // text stays upright whatever the Symbol's rotation
      const [tx, ty] = P(g.at);
      const px = g.size * scale;
      if (!textShown(ctx, px, 3) || opts.bare) continue;
      ctx.save(); ctx.fillStyle = C.symbolBody; ctx.font = `${px}px "Segoe UI", system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      fillText(ctx, g.text, tx, ty); ctx.restore();
      continue;
    }
    ctx.beginPath();
    if (g.type === 'arc') {
      const c = arcCircle(g.start, g.mid, g.end);
      const pts = [g.start, g.mid, g.end].map(P);
      if (!c) { pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); }
      else {
        const [cx, cy] = P(c.c);
        const ang = ([x, y]) => Math.atan2(y - cy, x - cx);
        const a0 = ang(pts[0]), a1 = ang(pts[1]), a2 = ang(pts[2]);
        // go the way that passes through the middle point
        const norm = (a) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        const ccw = norm(a1 - a0) > norm(a2 - a0);
        ctx.arc(cx, cy, Math.hypot(pts[0][0] - cx, pts[0][1] - cy), a0, a2, ccw);
      }
    } else if (g.type === 'rect') {
      const pts = [g.a, [g.b[0], g.a[1]], g.b, [g.a[0], g.b[1]]].map(P);
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
    } else if (g.type === 'circle') {
      const [cx, cy] = P(g.c);
      ctx.arc(cx, cy, g.r * scale, 0, Math.PI * 2);
    } else if (g.pts) {
      g.pts.map(P).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      if (g.type === 'poly' && g.fill && g.fill !== 'none') ctx.closePath();
    }
    if (g.fill === 'background') { ctx.fillStyle = C.symbolFill; ctx.fill(); }
    else if (g.fill === 'outline') { ctx.fillStyle = C.symbolBody; ctx.fill(); }
    ctx.strokeStyle = C.symbolBody;
    ctx.lineWidth = bodyW * (g.width || 1);
    ctx.stroke();
  }
  // Pins: a line from the tip into the body; numbers and names unless hidden.
  ctx.strokeStyle = C.pin;
  ctx.lineWidth = Math.max(1, PIN_LINE * scale);
  // pin text: the Unit's own sizes and name gap (#79: Eagle's are 1.778 mm and 1.905 mm), else the defaults
  // (on screen it shrinks with the drawing, to boxes when tiny; print keeps its 7 px floor)
  const screen = onScreen(ctx);
  const defaultPx = screen ? TEXT * scale * 0.8 : Math.max(7, TEXT * scale * 0.8);
  const pinText = (p) => (screen ? p >= MIN_TEXT_PX : scale * TEXT > 5);
  const namePx = unit.pinNameSize ? unit.pinNameSize * scale : defaultPx;
  const numberPx = unit.pinNumberSize ? unit.pinNumberSize * scale : defaultPx;
  const nameGap = unit.pinNameOffset ?? mm(0.6);
  for (const pin of unit.pins) {
    const d = DIRS[pin.dir] || [0, 0];
    const end = [pin.at[0] + d[0] * pin.length, pin.at[1] + d[1] * pin.length];
    const [ax, ay] = P(pin.at), [bx, by] = P(end);
    // a connected Pin takes the Wire colour so it reads as part of the Wire; a bare one keeps the
    // Pin colour and gets a small open circle at its tip (only when connection info is given)
    const conn = opts.connected ? opts.connected.has(pin.key) : null;
    ctx.strokeStyle = conn && opts.colorConnected ? C.wire : C.pin;
    // its mark (#63): an inversion bubble at the body (the line stops at it), a clock wedge inside
    const inverted = pin.shape === 'inverted' || pin.shape === 'inverted-clock';
    const clock = pin.shape === 'clock' || pin.shape === 'inverted-clock';
    const stop = inverted ? P([end[0] - d[0] * 2 * PIN_BUBBLE, end[1] - d[1] * 2 * PIN_BUBBLE]) : [bx, by];
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(stop[0], stop[1]); ctx.stroke();
    if (inverted) {
      const [qx, qy] = P([end[0] - d[0] * PIN_BUBBLE, end[1] - d[1] * PIN_BUBBLE]);
      ctx.beginPath(); ctx.arc(qx, qy, PIN_BUBBLE * scale, 0, Math.PI * 2); ctx.stroke();
    }
    if (clock) {
      const n = [-d[1], d[0]];
      const w1 = P([end[0] + n[0] * PIN_CLOCK, end[1] + n[1] * PIN_CLOCK]), w2 = P([end[0] - n[0] * PIN_CLOCK, end[1] - n[1] * PIN_CLOCK]);
      const tip = P([end[0] + d[0] * PIN_CLOCK * 1.6, end[1] + d[1] * PIN_CLOCK * 1.6]);
      ctx.save(); ctx.strokeStyle = C.symbolBody; ctx.lineWidth = bodyW;
      ctx.beginPath(); ctx.moveTo(...w1); ctx.lineTo(...tip); ctx.lineTo(...w2); ctx.stroke(); ctx.restore();
    }
    if (conn === false && opts.markUnconnected) {
      ctx.beginPath(); ctx.arc(ax, ay, Math.max(2, mm(0.3) * scale), 0, Math.PI * 2); ctx.stroke();
    }
    // names and numbers: the Unit's setting, and the Pin's own (showName / showNumber: false)
    // a Pin running up or down the screen has its text turned to run along it, reading from the
    // bottom up (as Eagle and KiCad draw it), so a row of them doesn't run together
    const vertical = Math.abs(by - ay) > Math.abs(bx - ax);
    if (!unit.hidePinNumbers && pin.showNumber !== false && !opts.bare && pinText(numberPx)) {
      ctx.font = `${numberPx}px "Segoe UI", system-ui, sans-serif`;
      ctx.fillStyle = C.pinNumber; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      if (vertical) {
        // beside the line, on its left as the text reads
        ctx.save(); ctx.translate((ax + bx) / 2, (ay + by) / 2); ctx.rotate(-Math.PI / 2);
        fillText(ctx, pin.number, 0, -2);
        ctx.restore();
      } else fillText(ctx, pin.number, (ax + bx) / 2, (ay + by) / 2 - 2);
    }
    const shownName = pinName(pin.name);
    if (!unit.hidePinNames && pin.showName !== false && !opts.bare && shownName && shownName !== '~' && pinText(namePx)) {
      ctx.font = `${namePx}px "Segoe UI", system-ui, sans-serif`;
      ctx.fillStyle = C.pinName; ctx.textBaseline = 'middle';
      const gap = nameGap + (clock ? PIN_CLOCK * 1.6 : 0); // past the clock wedge
      const inward = P([end[0] + d[0] * gap, end[1] + d[1] * gap]);
      if (vertical) {
        // into the body from its edge: downwards (a Pin on the top) or upwards (on the bottom)
        ctx.save(); ctx.translate(inward[0], inward[1]); ctx.rotate(-Math.PI / 2);
        ctx.textAlign = inward[1] > by + 0.5 ? 'right' : inward[1] < by - 0.5 ? 'left' : 'center';
        fillText(ctx, shownName, 0, 0);
        ctx.restore();
      } else {
        ctx.textAlign = inward[0] > bx + 0.5 ? 'left' : inward[0] < bx - 0.5 ? 'right' : 'center';
        fillText(ctx, shownName, inward[0], inward[1]);
      }
    }
  }
  // The placing ghost's fields ("R?", the default Value): above and below the body, upright.
  // Placed Symbols get their fields from the Field style placer instead (drawFields).
  if (fields && scale * TEXT > 4) {
    ctx.font = `${Math.max(8, TEXT * scale)}px "Segoe UI", system-ui, sans-serif`;
    ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
    const h = bodyHalfHeight(unit) + TEXT;
    const vertical = (sym.rot || 0) % 180 !== 0;
    for (const [key, color, dir] of [['reference', C.reference, -1], ['value', C.value, 1]]) {
      if (!fields[key]) continue;
      const [x, y] = vertical ? toScreen([sym.at[0] + h + TEXT * 1.5, sym.at[1] + dir * TEXT * 0.7]) : toScreen([sym.at[0], sym.at[1] + dir * h]);
      if (vertical) ctx.textAlign = 'left';
      ctx.fillStyle = color;
      fillText(ctx, fields[key], x, y);
    }
  }
  ctx.restore();
}

/** Half the body's height in the Symbol's local frame (how far it reaches above/below its axis). */
function bodyHalfHeight(unit) {
  let m = 0;
  for (const g of unit.graphics) {
    const pts = shapePoints(g);
    for (const p of pts) m = Math.max(m, Math.abs(p[1]));
  }
  return m;
}

/** Schematic display options (Settings → Schematic display); app settings, not per Project. */
export const DEFAULT_DISPLAY = { colorConnectedPins: false, markUnconnectedPins: true, wireHops: true };

/** A Pin's inversion bubble radius and clock wedge half-width (#63). */
const PIN_BUBBLE = mm(0.4);
const PIN_CLOCK = mm(0.6);
const WIRE = mm(0.15);
const BUS = mm(0.5);
const HOP = mm(0.5); // radius of the bridge where Wires cross without connecting
const JUNCTION = mm(0.5);

function strokeWire(ctx, view, a, b) {
  const [ax, ay] = view.toScreen(a), [bx, by] = view.toScreen(b);
  ctx.moveTo(ax, ay); ctx.lineTo(bx, by);
}

const FONT = '"Segoe UI", system-ui, sans-serif';

// Schematic text (#79): the system sans font, or ElectroCAD's vector font (the board's glyphs, sized
// and spaced as Eagle's), chosen per Project (schematic.textFont, Sheet setup). The app sets the
// style from the open Project; both the screen and print go through fillText below, and the layout
// code measures with measureText, so all three always agree.
let TEXT_STYLE = 'sans';
export const textStyle = () => TEXT_STYLE;
export function setTextStyle(style) { TEXT_STYLE = style === 'vector' ? 'vector' : 'sans'; }
/** The text style a Project's schematic uses: 'vector' or 'sans'. */
export const projectTextStyle = (project) => (project?.schematic?.textFont === 'vector' ? 'vector' : 'sans');

/**
 * Draw text with the context's font, alignment, baseline and fill colour, in the chosen text style.
 * Overbar markup (`~{RD}`, #63) is drawn as a line over its run, the text without the markup.
 */
export function fillText(ctx, text, x, y) {
  // too small to read on screen: a box where it would be, as dark as the text would look
  if (onScreen(ctx) && fontPx(ctx) < GREEK_PX) { greek(ctx, plainText(text), x, y); return; }
  if (!hasOverbar(text)) { fillPlain(ctx, text, x, y); return; }
  const runs = overbarRuns(text), plain = runs.map((r) => r.text).join('');
  fillPlain(ctx, plain, x, y);
  const m = /(\d+(?:\.\d+)?)px/.exec(ctx.font || '');
  const px = m ? Number(m[1]) : 10;
  const vector = TEXT_STYLE === 'vector';
  const width = (t) => (vector ? vectorWidth(t, px) : ctx.measureText(t).width);
  const W = width(plain), al = ctx.textAlign;
  let cx = al === 'center' ? x - W / 2 : al === 'right' || al === 'end' ? x - W : x;
  // the top of the capitals, from the baseline (as vectorLayout places it, or the sans font's)
  const cap = vector ? px * FONTS.vector.cap : px * 0.72;
  const bl = ctx.textBaseline;
  const base = vector
    ? (bl === 'middle' ? y + cap / 2 : bl === 'top' || bl === 'hanging' ? y + cap : bl === 'bottom' || bl === 'ideographic' ? y - cap * 0.3 : y)
    : (bl === 'middle' ? y + px * 0.36 : bl === 'top' || bl === 'hanging' ? y + px * 0.8 : bl === 'bottom' || bl === 'ideographic' ? y - px * 0.21 : y);
  const lw = Math.max(0.6, px * (vector ? FONTS.vector.pen : 0.07));
  const by = base - cap - Math.max(1, px * 0.12) - lw / 2;
  ctx.save();
  ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = lw; ctx.lineCap = 'butt'; ctx.setLineDash?.([]);
  ctx.beginPath();
  for (const r of runs) {
    const w = width(r.text);
    if (r.over) { ctx.moveTo(cx, by); ctx.lineTo(cx + w, by); }
    cx += w;
  }
  ctx.stroke();
  ctx.restore();
}

// ---------------------------------------------------------------- text too small to read
//
// Zoomed out, text doesn't vanish: down to GREEK_PX it's drawn smaller and smaller, then as a box
// over where its ink would be, in its colour, as opaque as the share of that box the glyphs would
// cover (so it shows as dark as the text would, averaged). Only on screen: print and export
// always draw the text.

const GREEK_PX = 3.6;    // text this small (font px) is drawn as boxes (two wheel steps past 5 px)
const MIN_TEXT_PX = 0.4; // and on screen nothing smaller is drawn at all
const REF_PX = 40;       // the size text is measured at for its box and coverage
const fontPx = (ctx) => { const m = /(\d+(?:\.\d+)?)px/.exec(ctx.font || ''); return m ? Number(m[1]) : 10; };
const onScreen = (ctx) => typeof CanvasRenderingContext2D !== 'undefined' && ctx instanceof CanvasRenderingContext2D;

/**
 * Is text of `px` (font px) drawn at all? On screen anything from MIN_TEXT_PX up (as boxes below
 * GREEK_PX); in print and export, from `printMin` up, as before.
 */
export const textShown = (ctx, px, printMin = 3) => px >= (onScreen(ctx) ? MIN_TEXT_PX : printMin);

const inkCache = new Map();
let inkCanvas = null;
/**
 * Where `text`'s ink lies (in font px, from the point it's drawn at, for the context's font style,
 * alignment and baseline) and the share of that box it covers: { x0, y0, x1, y1, cover } or null.
 * Measured once by drawing it large off screen.
 */
function inkOf(ctx, text) {
  const style = (ctx.font || '').replace(/(\d+(?:\.\d+)?)px/, '');
  const key = `${TEXT_STYLE}|${style}|${ctx.textAlign}|${ctx.textBaseline}|${text}`;
  if (inkCache.has(key)) return inkCache.get(key);
  if (inkCache.size > 4000) inkCache.clear();
  inkCanvas ||= document.createElement('canvas');
  const c = inkCanvas.getContext('2d', { willReadFrequently: true });
  c.font = (ctx.font || '').replace(/(\d+(?:\.\d+)?)px/, `${REF_PX}px`);
  const adv = TEXT_STYLE === 'vector' ? vectorWidth(text, REF_PX) : c.measureText(text).width;
  const W = Math.ceil(2 * adv + 4 * REF_PX), H = 4 * REF_PX;
  if (inkCanvas.width < W) inkCanvas.width = W;
  if (inkCanvas.height < H) inkCanvas.height = H;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, inkCanvas.width, inkCanvas.height);
  c.font = (ctx.font || '').replace(/(\d+(?:\.\d+)?)px/, `${REF_PX}px`);
  c.textAlign = ctx.textAlign; c.textBaseline = ctx.textBaseline; c.fillStyle = '#000';
  const ox = W / 2, oy = H / 2;
  fillPlain(c, text, ox, oy);
  const { data } = c.getImageData(0, 0, W, H);
  let x0 = W, y0 = H, x1 = -1, y1 = -1, sum = 0;
  for (let yy = 0; yy < H; yy++) for (let xx = 0; xx < W; xx++) {
    const a = data[(yy * W + xx) * 4 + 3];
    if (!a) continue;
    sum += a;
    if (xx < x0) x0 = xx; if (xx > x1) x1 = xx; if (yy < y0) y0 = yy; if (yy > y1) y1 = yy;
  }
  const out = x1 < 0 ? null : { x0: (x0 - ox) / REF_PX, y0: (y0 - oy) / REF_PX, x1: (x1 + 1 - ox) / REF_PX, y1: (y1 + 1 - oy) / REF_PX, cover: sum / 255 / ((x1 + 1 - x0) * (y1 + 1 - y0)) };
  inkCache.set(key, out);
  return out;
}

/** `text` drawn as the box its ink would fill, as opaque as its ink would be on average. */
function greek(ctx, text, x, y) {
  const px = fontPx(ctx);
  if (!text || px < MIN_TEXT_PX) return;
  const ink = inkOf(ctx, text);
  if (!ink) return;
  ctx.save();
  ctx.globalAlpha *= Math.min(1, ink.cover);
  ctx.fillRect(x + ink.x0 * px, y + ink.y0 * px, (ink.x1 - ink.x0) * px, (ink.y1 - ink.y0) * px);
  ctx.restore();
}

function fillPlain(ctx, text, x, y) {
  if (TEXT_STYLE === 'sans') { ctx.fillText(text, x, y); return; }
  const f = ctx.font || '';
  const m = /(\d+(?:\.\d+)?)px/.exec(f);
  const px = m ? Number(m[1]) : 10;
  const { lines, pen } = vectorLayout(text, { x, y, px, align: ctx.textAlign, baseline: ctx.textBaseline, italic: /\bitalic\b/.test(f), bold: /\b(bold|[6-9]00)\b/.test(f) });
  if (!lines.length) return;
  ctx.save();
  ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = pen; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.setLineDash?.([]);
  ctx.beginPath();
  for (const pl of lines) { pl.forEach(([px2, py2], i) => (i ? ctx.lineTo(px2, py2) : ctx.moveTo(px2, py2))); if (pl.length === 1) ctx.lineTo(pl[0][0] + 0.01, pl[0][1]); }
  ctx.stroke();
  ctx.restore();
}

let measureCtx = null;
/** Text width in nm for a text size in nm, in the current text style (used by the field placer and labels). */
export function measureText(text, sizeNm) {
  text = plainText(text);
  if (TEXT_STYLE === 'vector') return Math.round(vectorWidth(text, sizeNm));
  if (typeof document === 'undefined') return Math.round(String(text).length * sizeNm * 0.6); // no DOM (tests, print in a worker)
  measureCtx ||= document.createElement('canvas').getContext('2d');
  measureCtx.font = `100px ${FONT}`;
  return Math.round((measureCtx.measureText(String(text)).width / 100) * sizeNm);
}

/** A small push-pin glyph whose point is at `at` (screen px). */
function drawPin(ctx, [x, y], color, size) {
  ctx.save();
  ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = Math.max(1, size / 7); ctx.lineCap = 'round';
  const r = size * 0.32;
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + size * 0.45, y - size * 0.45); ctx.stroke();
  ctx.beginPath(); ctx.arc(x + size * 0.62, y - size * 0.62, r, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

/** Draw placed fields (from core/fields.js placeFields) upright, plus a marker on flagged ones. */
function drawFields(ctx, view, C, project, sheet, placement, selection = new Set()) {
  for (const sym of sheet.symbols) {
    const r = placement.get(sym.id);
    if (!r || !r.items.length) continue;
    const style = styleFor(project, project.components[sym.componentId]);
    const px = style.text.size * view.scale;
    if (!textShown(ctx, px, 4)) continue;
    ctx.font = `${style.text.italic ? 'italic ' : ''}${style.text.bold ? '600 ' : ''}${px}px ${FONT}`;
    ctx.textBaseline = 'middle';
    for (const it of r.items) {
      ctx.textAlign = it.align;
      ctx.fillStyle = it.keys.includes('reference') ? C.reference : C.value;
      const [x, y] = view.toScreen([it.x, it.y]);
      fillText(ctx, it.text, x, y);
      // a pinned field of a selected part shows a small pin at its top-right corner
      if (it.pinned && selection.has(sym.id)) {
        drawPin(ctx, view.toScreen([it.box.x1, it.box.y0]), C.selection, Math.max(7, px * 0.6));
        // a faint dashed tether to its part, so a field moved far away still shows whose it is
        const [sx, sy] = view.toScreen(sym.at);
        ctx.save(); ctx.strokeStyle = C.selection; ctx.globalAlpha = 0.45; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.moveTo(x, y + (it.box.y1 - it.box.y0) * view.scale * (sy > y ? 0.5 : -0.5)); ctx.lineTo(sx, sy); ctx.stroke();
        ctx.restore();
      }
    }
    if (r.flagged) {
      const b = r.items[0].box;
      const [x, y] = view.toScreen([b.x0, b.y0]);
      const t = Math.max(5, px * 0.55);
      ctx.fillStyle = C.ercWarning;
      ctx.beginPath(); ctx.moveTo(x - t * 1.4, y - t * 0.2); ctx.lineTo(x - t * 0.4, y - t * 0.2); ctx.lineTo(x - t * 0.9, y - t * 1.1); ctx.closePath(); ctx.fill();
    }
  }
}

/** Draw Net labels, Global labels and Power symbols (text always upright). */
export function drawLabels(ctx, view, C, labels, { selection = new Set(), alpha = null, refs = null } = {}) {
  ctx.save();
  if (alpha != null) ctx.globalAlpha = alpha;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const lw = Math.max(1.2, mm(0.15) * view.scale);
  for (const l of labels) {
    const r = refs?.get(l.id) || null;
    const shape = labelShape(l, measureText, r);
    const f = labelFrame(l);
    const W = (p) => view.toScreen([l.at[0] + f.apply(p)[0], l.at[1] + f.apply(p)[1]]);
    const color = isPower(l) ? C.power : l.scope === 'global' ? C.globalLabel : C.netLabel;
    ctx.strokeStyle = color; ctx.lineWidth = lw;
    ctx.beginPath();
    for (const pts of [...shape.lines, ...shape.polys]) pts.map(W).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
    const px = labelSize(l) * view.scale;
    if (!textShown(ctx, px, 4)) continue;
    ctx.fillStyle = color;
    ctx.font = `${isPower(l) || labelLook(l) === 'flag' ? '600 ' : ''}${px}px ${FONT}`;
    ctx.textBaseline = 'middle';
    const [tx, ty] = W(shape.text.at);
    ctx.save();
    ctx.translate(tx, ty);
    let align = shape.text.align;
    if (isPower(l)) {
      // centred over the bar when upright; beside it when the symbol is turned sideways
      const d = f.apply([0, -1]);
      if (Math.abs(d[0]) > Math.abs(d[1])) align = d[0] < 0 ? 'right' : 'left';
    } else {
      if (f.rot === 90) ctx.rotate(-Math.PI / 2);
      if (f.flip) align = align === 'left' ? 'right' : align === 'right' ? 'left' : align;
    }
    ctx.textAlign = align;
    fillText(ctx, labelText(l, r), 0, 0);
    ctx.restore();
  }
  ctx.restore();
}

const DASH = { solid: [], dashed: [8, 5], dotted: [1.5, 4] };

/** Draw markup (text notes, lines with arrows, rectangles, circles, arcs). Text variables are shown filled in. */
export function drawDrawings(ctx, view, C, project, sheet, drawings, { selection = new Set(), alpha = null } = {}) {
  const lw = Math.max(1.2, mm(0.15) * view.scale);
  for (const d of drawings) {
    ctx.save();
    if (alpha != null) ctx.globalAlpha = alpha;
    ctx.strokeStyle = C.note; ctx.fillStyle = C.note; ctx.lineWidth = lw; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.setLineDash((DASH[d.style] || []).map((x) => x * Math.max(1, lw / 1.5)));
    const S = (p) => view.toScreen(p);
    if (d.type === 'text') {
      const shown = { ...d, text: expandVariables(d.text, project, sheet) };
      const lay = textLayout(shown, measureText);
      const px = d.size * view.scale;
      if (textShown(ctx, px, 3)) {
        const [ax, ay] = S(d.at);
        ctx.translate(ax, ay);
        if (d.rot === 90) ctx.rotate(-Math.PI / 2);
        ctx.font = `${d.italic ? 'italic ' : ''}${d.bold ? '600 ' : ''}${px}px ${FONT}`;
        ctx.textAlign = d.align || 'left'; ctx.textBaseline = 'middle';
        lay.lines.forEach((line, i) => fillText(ctx, line, 0, i * lay.lh * view.scale));
      }
    } else {
      ctx.beginPath();
      if (d.type === 'line') d.pts.map(S).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      else if (d.type === 'rect') { const [x0, y0] = S(d.a), [x1, y1] = S(d.b); ctx.rect(x0, y0, x1 - x0, y1 - y0); }
      else if (d.type === 'circle') { const [cx, cy] = S(d.c); ctx.arc(cx, cy, d.r * view.scale, 0, Math.PI * 2); }
      else if (d.type === 'arc') {
        const c = arcCircle(d.start, d.mid, d.end);
        if (!c) { const [a, b] = [S(d.start), S(d.end)]; ctx.moveTo(...a); ctx.lineTo(...b); }
        else {
          const [cx, cy] = S(c.c), ang = (p) => { const [x, y] = S(p); return Math.atan2(y - cy, x - cx); };
          const norm = (a) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
          const a0 = ang(d.start), a1 = ang(d.mid), a2 = ang(d.end);
          ctx.arc(cx, cy, c.r * view.scale, a0, a2, norm(a1 - a0) > norm(a2 - a0));
        }
      }
      if ((d.type === 'rect' || d.type === 'circle') && d.fill === 'tint') { ctx.save(); ctx.globalAlpha *= 0.1; ctx.fill(); ctx.restore(); }
      ctx.stroke();
      // arrowheads on lines
      if (d.type === 'line') {
        ctx.setLineDash([]);
        const head = (tip, from) => {
          const [tx, ty] = S(tip), [fx, fy] = S(from);
          const a = Math.atan2(ty - fy, tx - fx), L = Math.max(7, mm(1.3) * view.scale), W = 0.45;
          ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(tx - L * Math.cos(a - W), ty - L * Math.sin(a - W)); ctx.lineTo(tx - L * Math.cos(a + W), ty - L * Math.sin(a + W)); ctx.closePath(); ctx.fill();
        };
        const n = d.pts.length;
        if (d.arrowEnd && n > 1) head(d.pts[n - 1], d.pts[n - 2]);
        if (d.arrowStart && n > 1) head(d.pts[0], d.pts[1]);
      }
    }
    ctx.restore();
  }
}
const S0 = (view, p) => view.toScreen(p);

/** The title block in the bottom-right corner: Project fields, the Sheet's name and number. */
export function drawTitleBlock(ctx, view, C, project, sheet) {
  const tb = titleBlockLayout(sheet);
  const S = (p) => view.toScreen(p);
  ctx.save();
  ctx.strokeStyle = C.sheetEdge; ctx.lineWidth = Math.max(1, mm(0.2) * view.scale);
  for (const c of tb.cells) {
    const [x0, y0] = S([c.box.x0, c.box.y0]), [x1, y1] = S([c.box.x1, c.box.y1]);
    ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
    const lpx = mm(1.1) * view.scale;
    if (textShown(ctx, lpx, 4)) {
      ctx.fillStyle = C.sheetEdge; ctx.globalAlpha = 0.75; ctx.font = `${lpx}px ${FONT}`; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      fillText(ctx, c.label, x0 + mm(0.8) * view.scale, y0 + mm(0.5) * view.scale);
      ctx.globalAlpha = 1;
    }
    const vpx = c.size * view.scale, value = c.value(project, sheet);
    if (value && textShown(ctx, vpx, 4)) {
      ctx.fillStyle = C.sheetEdge; ctx.font = `${c.bold ? '600 ' : ''}${vpx}px ${FONT}`; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      const small = c.box.y1 - c.box.y0 < mm(5);
      ctx.save(); ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.clip();
      fillText(ctx, value, small ? x0 + (mm(0.8) + (c.label.length + 1) * mm(0.6)) * view.scale : x0 + mm(1.5) * view.scale, small ? (y0 + y1) / 2 : y0 + (y1 - y0) * 0.6);
      ctx.restore();
    }
  }
  const [bx0, by0] = S([tb.box.x0, tb.box.y0]), [bx1, by1] = S([tb.box.x1, tb.box.y1]);
  ctx.lineWidth = Math.max(1.5, mm(0.35) * view.scale); ctx.strokeRect(bx0, by0, bx1 - bx0, by1 - by0);
  ctx.restore();
}

/**
 * Draw a Sheet: markup, Wires, Symbols, fields, Junctions, then the placement ghost and a Wire
 * being drawn. With `only` (a Set of ids) it draws just those items and nothing around them: the
 * highlight pass (view/highlight.js) uses that to draw the selection in its style.
 */
export function drawSheet(ctx, view, C, project, sheet0, { selection = new Set(), only = null, ghost = null, bounds, wiring = null, target = null, placement = null, display = DEFAULT_DISPLAY, ghostLabel = null, erc = null, ercFocus = null, ghostDrawing = null, refs = undefined } = {}) {
  const toScreen = (p) => view.toScreen(p);
  // sheet references on Global labels (#76): given by the editor, else worked out here when any label shows them
  if (refs === undefined) refs = (sheet0.labels || []).some((l) => showsRefs(project, l)) ? sheetRefs(project) : null;
  const wireW = Math.max(1.5, WIRE * view.scale);
  const sheet = only ? { ...sheet0, symbols: sheet0.symbols.filter((x) => only.has(x.id)), wires: sheet0.wires.filter((x) => only.has(x.id)), busses: (sheet0.busses || []).filter((x) => only.has(x.id)), labels: (sheet0.labels || []).filter((x) => only.has(x.id)), noConnects: (sheet0.noConnects || []).filter((x) => only.has(x.id)), drawings: (sheet0.drawings || []).filter((x) => only.has(x.id)) } : sheet0;
  if (only) { ghost = null; wiring = null; target = null; ghostLabel = null; erc = null; ghostDrawing = null; }
  // the title block and markup go underneath the circuit
  if (!only) drawTitleBlock(ctx, view, C, project, sheet);
  drawDrawings(ctx, view, C, project, sheet, sheet.drawings || []);
  if (ghostDrawing) drawDrawings(ctx, view, C, project, sheet, [ghostDrawing], { alpha: 0.6 });
  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = C.wire; ctx.lineWidth = wireW;
  // horizontal Wires hop over vertical ones they cross without connecting
  const hops = new Map();
  if (display.wireHops) for (const c of wireCrossings(sheet)) { if (!hops.has(c.over)) hops.set(c.over, []); hops.get(c.over).push(c.at[0]); }
  const r = Math.max(4, HOP * view.scale);
  ctx.beginPath();
  for (const w of sheet.wires) {
    const xs = hops.get(w.id);
    if (!xs) { strokeWire(ctx, view, w.a, w.b); continue; }
    const [ax, ay] = view.toScreen(w.a), [bx] = view.toScreen(w.b);
    const dir = bx >= ax ? 1 : -1;
    const pts = xs.map((x) => view.toScreen([x, w.a[1]])[0]).sort((p, q) => (p - q) * dir);
    ctx.moveTo(ax, ay);
    for (const x of pts) {
      ctx.lineTo(x - dir * r, ay);
      // a semicircle bridge, bulging up the screen
      ctx.arc(x, ay, r, dir > 0 ? Math.PI : 0, dir > 0 ? 0 : Math.PI, dir < 0);
    }
    ctx.lineTo(bx, ay);
  }
  ctx.stroke();
  // Busses (#64): thicker, in the Bus colour, square-jointed where runs meet
  if (sheet.busses?.length) {
    ctx.strokeStyle = C.bus || C.wire; ctx.lineWidth = Math.max(3, BUS * view.scale); ctx.lineCap = 'round';
    ctx.beginPath();
    for (const b of sheet.busses) strokeWire(ctx, view, b.a, b.b);
    ctx.stroke();
  }
  ctx.restore();
  const conn = connectedPins(project, sheet0);
  for (const sym of sheet.symbols) {
    const comp = project.components[sym.componentId];
    const unit = compUnit(project, comp, sym.unit || 0);
    if (!unit) continue;
    const connected = new Set(unit.pins.filter((pn) => conn.has(`${sym.id}:${pn.key}`)).map((pn) => pn.key));
    drawUnit(ctx, toScreen, view.scale, unit, sym, null, C, { connected, colorConnected: display.colorConnectedPins, markUnconnected: display.markUnconnectedPins }); // fields come from the placer
  }
  // each part's origin: + (unlocked) or × (locked)
  if (!only) for (const sym of sheet.symbols) { const [x, y] = view.toScreen(sym.at); drawOriginMark(ctx, x, y, !!sym.locked, C.symbolBody || '#888'); }
  drawLabels(ctx, view, C, sheet.labels || [], { refs });
  drawFields(ctx, view, C, project, sheet, placement || placeFields(project, sheet, { measure: measureText, refs }), selection);
  // Junction dots, derived from the Wires and Pins
  ctx.fillStyle = C.junction;
  const jr = Math.max(2.5, JUNCTION * view.scale);
  for (const j of only ? [] : junctions(project, sheet)) { const [x, y] = view.toScreen(j); ctx.beginPath(); ctx.arc(x, y, jr, 0, Math.PI * 2); ctx.fill(); }
  // no-connect markers: a cross on the Pin tip
  const nc = Math.max(3, mm(0.6) * view.scale);
  for (const n of sheet.noConnects || []) {
    const [x, y] = view.toScreen(n.at);
    ctx.save(); ctx.strokeStyle = C.noConnect; ctx.lineWidth = Math.max(1.5, mm(0.18) * view.scale); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x - nc, y - nc); ctx.lineTo(x + nc, y + nc); ctx.moveTo(x + nc, y - nc); ctx.lineTo(x - nc, y + nc); ctx.stroke();
    ctx.restore();
  }
  // ERC markers while the ERC card is open: a small badge at each problem, the focused one ringed
  if (erc) {
    for (const v of erc) {
      const [x, y] = view.toScreen(v.at);
      const r = 6;
      ctx.save();
      ctx.fillStyle = v.severity === 'error' ? C.ercError : C.ercWarning;
      ctx.globalAlpha = 0.9;
      ctx.beginPath(); ctx.moveTo(x + 4, y - 4 - r * 1.6); ctx.lineTo(x + 4 + r, y - 4); ctx.lineTo(x + 4 - r, y - 4); ctx.closePath(); ctx.fill();
      if (v.id === ercFocus) {
        ctx.globalAlpha = 1; ctx.strokeStyle = v.severity === 'error' ? C.ercError : C.ercWarning; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x, y, Math.max(10, mm(1.5) * view.scale), 0, Math.PI * 2); ctx.stroke();
      }
      ctx.restore();
    }
  }
  // a Wire being drawn, and the Pin/Wire it would end on
  if (wiring && wiring.length > 1) {
    ctx.save(); ctx.globalAlpha = 0.75; ctx.strokeStyle = wiring.bus ? (C.bus || C.wire) : C.wire; ctx.lineWidth = wiring.bus ? Math.max(3, BUS * view.scale) : wireW; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath(); wiring.map((p) => view.toScreen(p)).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
    ctx.restore();
  }
  if (target) {
    const [x, y] = view.toScreen(target);
    ctx.save(); ctx.strokeStyle = C.selection; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(x, y, Math.max(5, mm(0.8) * view.scale), 0, Math.PI * 2); ctx.stroke(); ctx.restore();
  }
  if (ghostLabel) drawLabels(ctx, view, C, [ghostLabel], { alpha: 0.6 });
  if (ghost) {
    drawUnit(ctx, toScreen, view.scale, ghost.view || partUnit(ghost.part, ghost.unit || 0), ghost, { reference: ghost.ref || ghost.part.prefix + '?', value: ghost.part.defaultValue }, C, { alpha: 0.6 });
  }
}

/** A tile thumbnail of a Part's first Unit, centred and fitted into size x size px. */
export function symbolThumbnail(part, C, size = 144) { return unitThumbnail(partUnit(part, 0), C, size); }

/** A tile thumbnail of a Unit as shown (core/parts.js unitView), fitted into size x size px. `labels`: draw pin text. */
export function unitThumbnail(unit, C, size = 144, { labels = false, height = size } = {}) {
  const c = document.createElement('canvas');
  c.width = size; c.height = height;
  const ctx = c.getContext('2d');
  if (!unit) return '';
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = ([x, y]) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  for (const g of unit.graphics) shapePoints(g).forEach(add);
  for (const p of unit.pins) add(p.at);
  const pad = Math.min(size, height) * (labels ? 0.08 : 0.14);
  const scale = Math.min((size - 2 * pad) / Math.max(1, x1 - x0), (height - 2 * pad) / Math.max(1, y1 - y0));
  const ox = size / 2 - ((x0 + x1) / 2) * scale, oy = height / 2 - ((y0 + y1) / 2) * scale;
  const toScreen = ([x, y]) => [x * scale + ox, y * scale + oy];
  if (labels) { ctx.fillStyle = C.paper || C.background; ctx.fillRect(0, 0, size, height); }
  // thick enough to read at tile size; pin text only when asked for (a bigger preview)
  drawUnit(ctx, toScreen, labels ? scale : Math.max(scale, 3 / LINE), unit, { at: [0, 0], rot: 0, mirror: false }, null, C, { bare: !labels });
  return c.toDataURL('image/png');
}

/**
 * A Footprint's pads on a small canvas, in the Board colour theme: copper pads (through-hole
 * ones in the through-hole colour with their drill), the courtyard dashed, pad numbers on top.
 */
export function drawFootprintPreview(canvas, fp, C) {
  const dpr = window.devicePixelRatio || 1;
  const W = canvas.width, H = canvas.height;
  canvas.width = W * dpr; canvas.height = H * dpr;
  canvas.style.width = `${W}px`; canvas.style.height = `${H}px`;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.fillStyle = C.background; ctx.fillRect(0, 0, W, H);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x, y) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  for (const p of fp.pads) { add(p.at[0] - p.size[0] / 2, p.at[1] - p.size[1] / 2); add(p.at[0] + p.size[0] / 2, p.at[1] + p.size[1] / 2); }
  const crtG = (fp.graphics || []).find((g) => g.layer === 'F.CrtYd' && (g.type === 'rect' || g.type === 'circle'));
  const crt = courtyardBounds(fp);
  if (crt) { add(crt.a[0], crt.a[1]); add(crt.b[0], crt.b[1]); }
  const pad = 16;
  const s = Math.min((W - 2 * pad) / Math.max(1, x1 - x0), (H - 2 * pad) / Math.max(1, y1 - y0));
  const T = ([x, y]) => [W / 2 + (x - (x0 + x1) / 2) * s, H / 2 + (y - (y0 + y1) / 2) * s];
  if (crt) {
    const [ax, ay] = T(crt.a), [bx, by] = T(crt.b);
    ctx.save(); ctx.setLineDash([4, 3]); ctx.strokeStyle = C['F.CrtYd'] || '#888'; ctx.lineWidth = 1;
    if (crtG.type === 'circle') { ctx.beginPath(); ctx.arc((ax + bx) / 2, (ay + by) / 2, (bx - ax) / 2, 0, Math.PI * 2); ctx.stroke(); }
    else ctx.strokeRect(ax, ay, bx - ax, by - ay);
    ctx.restore();
  }
  for (const p of fp.pads) {
    const [cx, cy] = T(p.at), w = p.size[0] * s, h = p.size[1] * s;
    ctx.fillStyle = p.drill ? (C.padThroughHole || C['F.Cu']) : C['F.Cu'];
    ctx.beginPath();
    if (p.shape === 'circle' || p.shape === 'oval') ctx.ellipse(cx, cy, w / 2, h / 2, 0, 0, Math.PI * 2);
    else if (p.shape === 'roundrect' && ctx.roundRect) ctx.roundRect(cx - w / 2, cy - h / 2, w, h, Math.min(w, h) * 0.25);
    else if (p.shape === 'chamfer') { chamferPts(w, h, p.chamfer ?? OCTAGON, p.corners).forEach(([x, y], i) => (i ? ctx.lineTo(cx + x, cy + y) : ctx.moveTo(cx + x, cy + y))); ctx.closePath(); }
    else ctx.rect(cx - w / 2, cy - h / 2, w, h);
    ctx.fill();
    if (p.drill) { ctx.fillStyle = C.drill || '#000'; ctx.beginPath(); ctx.arc(cx, cy, (p.drill * s) / 2, 0, Math.PI * 2); ctx.fill(); }
  }
  // pad numbers only where they fit inside their pad: a fine-pitch package shows its pads, not a smear of digits
  const fs = Math.min(12, Math.min(...fp.pads.map((p) => Math.min(p.size[0], p.size[1]) * s)) * 0.7);
  if (fs >= 7) {
    ctx.fillStyle = '#fff'; ctx.font = `600 ${fs}px "Segoe UI", system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,0,0,.7)'; ctx.shadowBlur = 2;
    const seen = new Set();
    for (const p of fp.pads) {
      if (seen.has(p.number) && fp.pads.length > 3) continue;
      seen.add(p.number);
      const across = Math.round((p.rot || 0) / 90) % 2 ? p.size[1] : p.size[0]; // the pad's width on screen (text runs across)
      if (ctx.measureText(p.number).width > across * s * 0.95) continue; // wouldn't fit its pad
      const [cx, cy] = T(p.at); fillText(ctx, p.number, cx, cy);
    }
  }
}
