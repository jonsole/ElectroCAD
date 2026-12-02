// Autorouter trial (#137): rip up a region of a real board and route it again, then report what's
// routed, what failed, the DRC and timing, and draw before/after pictures (SVG). Not a CI gate.
//   node tools/try-autoroute.js [board.brd board.sch] [--box x0,y0,x1,y1 (mm)] [--style diagonal|clean|compact]
//     [--bus-spacing mm] [--weights json] [--passes n] [--time ms] [--compare] [--no-even] [--zoom x0,y0,x1,y1] [--out dir]
// With no board it uses toyotune_3s beside this checkout (../jonsole/toyotune).
const path = require('node:path');
const fs = require('node:fs');
let copperIndexOf;
(async () => {
  const { importEagle } = await import('../src/renderer/io/eagle/index.js');
  const { zoneInput, fillZones } = await import('../src/renderer/core/zones.js');
  const { ratsnest } = await import('../src/renderer/core/ratsnest.js');
  const { runDrc } = await import('../src/renderer/core/drc.js');
  const { autoroute, applyAutoroute } = await import('../src/renderer/core/autoroute.js');
  const { copperIndex } = await import('../src/renderer/core/collision.js');
  copperIndexOf = copperIndex;
  const args = process.argv.slice(2);
  const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
  const files = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
  const D = path.join(__dirname, '..', '..', 'jonsole', 'toyotune', 'hw', 'toyotune_lv_2p1', 'pcb');
  const [brd, sch] = files.length ? files : [path.join(D, 'toyotune_3s.brd'), path.join(D, 'toyotune_3s.sch')];
  const { project } = importEagle({ brd: fs.readFileSync(brd, 'utf8'), ...(sch ? { sch: fs.readFileSync(sch, 'utf8') } : {}), name: 'trial' });
  const board = project.board;
  const outDir = opt('--out', '.');
  const MM = 1e6;
  const fillsOf = () => fillZones(zoneInput(project));
  const errors = (fills) => runDrc(project, fills).filter((v) => v.severity === 'error');
  let fills = fillsOf();
  const before = { wires: ratsnest(project, board, fills).wires.length, drc: errors(fills).length };
  const zoom = opt('--zoom', null)?.split(',').map(Number);
  const draw = (name, highlight = new Set()) => fs.writeFileSync(path.join(outDir, name), svg(project, highlight, ratsnest(project, board, fills).wires, box, zoom));
  // the region to rip up as the editor does (#96): the whole run (pad to pad, via or junction) of
  // every Track with an end in it, so no dead-end stubs are left
  const box = (opt('--box', '30,-45,62,-15')).split(',').map((v) => Number(v) * MM);
  const inBox = (p) => p[0] >= box[0] && p[0] <= box[2] && p[1] >= box[1] && p[1] <= box[3];
  const { ripupRun } = await import('../src/renderer/core/copper.js');
  const runIds = new Set();
  for (const t of board.tracks) if ((inBox(t.a) || inBox(t.b)) && !runIds.has(t.id)) for (const id of ripupRun(project, board, t.id)) runIds.add(id);
  const orig = { tracks: board.tracks.filter((t) => runIds.has(t.id)), vias: board.vias.filter((v) => runIds.has(v.id)) };
  draw('before.svg');
  const gone = new Set([...orig.tracks, ...orig.vias].map((x) => x.id));
  board.tracks = board.tracks.filter((t) => !gone.has(t.id));
  board.vias = board.vias.filter((v) => !gone.has(v.id));
  fills = fillsOf();
  const ripped = { wires: ratsnest(project, board, fills).wires.length, tracks: orig.tracks.length, vias: orig.vias.length };
  draw('ripped.svg');
  const len = (ts) => ts.reduce((s, t) => s + Math.hypot(t.b[0] - t.a[0], t.b[1] - t.a[1]), 0) / MM;
  const res = autoroute(project, board, { log: (m) => console.log('  ' + m), passes: Number(opt('--passes', 12)), fills, even: !args.includes('--no-even'), ...(opt('--opts') ? JSON.parse(opt('--opts')) : {}), ...(opt('--bus-spacing') ? { busSpacing: Number(opt('--bus-spacing')) * MM } : {}), style: opt('--style', undefined), weights: JSON.parse(opt('--weights', '{}')), timeLimit: Number(opt('--time', 60000)) });
  applyAutoroute(board, res);
  fills = fillsOf();
  const after = { wires: ratsnest(project, board, fills).wires.length, drc: errors(fills) };
  draw('after.svg', new Set([...res.tracks, ...res.vias].map((x) => x.id)));
  // the planned bus corridors, over the routed board
  if (res.stats.corridors?.length) {
    const cols = ['#00e5ff', '#ff4dff', '#ffd400', '#7CFC00', '#ff8c00', '#a0a0ff', '#ff6b6b'];
    const lines = res.stats.corridors.map((c, i) => { const byL = {}; for (const p of c.path) (byL[p[2]] ||= []).push(p); return Object.values(byL).flatMap((ps) => ps.map((p) => `<circle cx="${(p[0] / MM).toFixed(3)}" cy="${(p[1] / MM).toFixed(3)}" r="${(c.width / 2 / MM).toFixed(3)}" fill="${cols[i % cols.length]}" fill-opacity="0.05"/>`)).join('') + c.path.map((p) => `<circle cx="${(p[0] / MM).toFixed(3)}" cy="${(p[1] / MM).toFixed(3)}" r="0.12" fill="${cols[i % cols.length]}"/>`).join(''); });
    const after = fs.readFileSync(path.join(outDir, 'after.svg'), 'utf8');
    fs.writeFileSync(path.join(outDir, 'corridors.svg'), after.replace('</svg>', lines.join('\n') + '</svg>'));
    console.log(`corridors: ${res.stats.corridors.map((c) => `${c.nets.length} nets ${(c.width / MM).toFixed(1)} mm wide`).join(', ')}`);
  }
  console.log(`board ${path.basename(brd)}: ${board.footprints.length} footprints`);
  console.log(`before: ${before.wires} airwires, ${before.drc} DRC errors`);
  console.log(`ripped up ${ripped.tracks} tracks (${len(orig.tracks).toFixed(0)} mm), ${ripped.vias} vias -> ${ripped.wires} airwires`);
  console.log(`autoroute: ${res.stats.nets} nets, ${res.stats.connections} connections, ${res.stats.passes} passes, ${res.stats.ms} ms, pitch ${res.stats.pitch / MM} mm`);
  console.log(`  routed ${res.routed.length} nets, failed ${res.failed.length}; ${res.tracks.length} tracks (${len(res.tracks).toFixed(0)} mm), ${res.vias.length} vias`);
  for (const f of res.failed) console.log(`  failed ${f.net}: ${f.reason}${f.partial ? ' (part routed)' : ''}`);
  console.log(`after: ${after.wires} airwires, ${after.drc.length} DRC errors`);
  if (args.includes('--compare')) compare(project, orig, res, path.join(outDir, 'compare.svg'), box);
  const newIds = new Set([...res.tracks, ...res.vias].map((x) => x.id));
  for (const v of after.drc.filter((v) => v.items.some((i) => newIds.has(i))).slice(0, 10)) console.log('  drc:', v.rule, v.message);
})();

function svg(project, hi, wires, box, zoom) {
  const b = project.board, MM = 1e6;
  const xs = b.outline.flatMap((s) => [s.start?.[0], s.end?.[0], ...(s.pts || []).map((p) => p[0])]).filter((v) => v != null);
  const ys = b.outline.flatMap((s) => [s.start?.[1], s.end?.[1], ...(s.pts || []).map((p) => p[1])]).filter((v) => v != null);
  let x0 = Math.min(...xs) / MM - 1, y0 = Math.min(...ys) / MM - 1, w = Math.max(...xs) / MM - x0 + 1, h = Math.max(...ys) / MM - y0 + 1;
  if (zoom) [x0, y0, w, h] = [zoom[0], zoom[1], zoom[2] - zoom[0], zoom[3] - zoom[1]];
  const f = (v) => (v / MM).toFixed(3);
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0} ${y0} ${w} ${h}" width="${Math.round(w * (zoom ? 1780 / w : 20))}" height="${Math.round(h * (zoom ? 1780 / w : 20))}" style="background:#111">`];
  for (const s of b.outline) if (s.pts) out.push(`<polyline points="${s.pts.map((p) => f(p[0]) + ',' + f(p[1])).join(' ')}" fill="none" stroke="#ddd" stroke-width="0.1"/>`); else if (s.start) out.push(`<line x1="${f(s.start[0])}" y1="${f(s.start[1])}" x2="${f(s.end[0])}" y2="${f(s.end[1])}" stroke="#ddd" stroke-width="0.1"/>`);
  const col = { 'F.Cu': ['#c83434', '#ff6a5a'], 'B.Cu': ['#3a64c8', '#6aa0ff'] };
  for (const layer of ['B.Cu', 'F.Cu']) for (const t of b.tracks.filter((t) => t.layer === layer)) {
    const on = hi.has(t.id);
    out.push(`<line x1="${f(t.a[0])}" y1="${f(t.a[1])}" x2="${f(t.b[0])}" y2="${f(t.b[1])}" stroke="${col[layer][on ? 1 : 0]}" stroke-opacity="${on ? 1 : 0.75}" stroke-width="${f(t.width)}" stroke-linecap="round"/>`);
  }
  for (const it of copperIndexOf(project).items) {
    if (it.kind !== 'pad') continue;
    const fill = it.layers.has('F.Cu') && it.layers.has('B.Cu') ? '#b8a040' : it.layers.has('F.Cu') ? '#a03030' : '#30509a';
    const s = it.shape;
    if (s.type === 'poly') out.push(`<polygon points="${s.pts.map((p) => f(p[0]) + ',' + f(p[1])).join(' ')}" fill="${fill}" fill-opacity="0.8"/>`);
    else if (s.type === 'capsule') out.push(`<line x1="${f(s.a[0])}" y1="${f(s.a[1])}" x2="${f(s.b[0])}" y2="${f(s.b[1])}" stroke="${fill}" stroke-opacity="0.8" stroke-width="${f(2 * s.r)}" stroke-linecap="round"/>`);
  }
  for (const v of b.vias) out.push(`<circle cx="${f(v.at[0])}" cy="${f(v.at[1])}" r="${f(v.diameter / 2)}" fill="${hi.has(v.id) ? '#ffe36a' : '#b8a040'}"/><circle cx="${f(v.at[0])}" cy="${f(v.at[1])}" r="${f(v.drill / 2)}" fill="#111"/>`);
  for (const wv of wires) out.push(`<line x1="${f(wv.a[0])}" y1="${f(wv.a[1])}" x2="${f(wv.b[0])}" y2="${f(wv.b[1])}" stroke="#ffffff" stroke-width="${zoom ? 0.03 : 0.06}"/>`);
  out.push(`<rect x="${box[0] / MM}" y="${box[1] / MM}" width="${(box[2] - box[0]) / MM}" height="${(box[3] - box[1]) / MM}" fill="none" stroke="#5f5" stroke-width="0.08" stroke-dasharray="0.4 0.3"/>`);
  out.push('</svg>');
  return out.join('\n');
}

/**
 * Hand routing against the autorouter's, net by net: length, vias, bends, layers, and how much of
 * the autorouted copper runs where the hand-routed copper of the same net did (within 1 mm); where
 * they part most (5 mm tiles, named by the nearest parts); and an overlay picture.
 */
function compare(project, hand, auto, file, box) {
  const MM = 1e6, low = (s) => String(s || '').toLowerCase();
  const len = (t) => Math.hypot(t.b[0] - t.a[0], t.b[1] - t.a[1]);
  const byNet = (list) => { const m = new Map(); for (const x of list) { const k = low(x.net); if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; };
  const hT = byNet(hand.tracks), aT = byNet(auto.tracks), hV = byNet(hand.vias), aV = byNet(auto.vias);
  const seg2 = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy; const t = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) : 0; return (p[0] - a[0] - t * dx) ** 2 + (p[1] - a[1] - t * dy) ** 2; };
  const near = (p, ts, r) => ts.some((t) => seg2(p, t.a, t.b) <= r * r);
  const kind = (t) => { const dx = Math.abs(t.b[0] - t.a[0]), dy = Math.abs(t.b[1] - t.a[1]); return dy < 1000 ? 'across' : dx < 1000 ? 'down' : Math.abs(dx - dy) < 2000 ? '45°' : 'other'; };
  // corners: track ends shared by two tracks of one net and layer that change direction
  const bends = (ts) => { let n = 0; const ends = new Map(); for (const t of ts) for (const e of [t.a, t.b]) { const k = t.layer + e.join(); if (!ends.has(k)) ends.set(k, []); ends.get(k).push(t); } for (const l of ends.values()) if (l.length === 2) { const [u, v] = l; const c = (u.b[0] - u.a[0]) * (v.b[1] - v.a[1]) - (u.b[1] - u.a[1]) * (v.b[0] - v.a[0]); if (Math.abs(c) > 1e3) n++; } return n; };
  const R = 1 * MM, tiles = new Map(), STEP = 0.25 * MM, TILE = 5 * MM;
  const rows = [];
  const green = [], orange = [];
  for (const [k, ts] of new Map([...hT, ...aT])) {
    const h = hT.get(k) || [], a = aT.get(k) || [];
    let same = 0, all = 0;
    for (const t of a) {
      const L = len(t), n = Math.max(1, Math.ceil(L / STEP));
      let inLen = 0;
      for (let i = 0; i < n; i++) {
        const u = (i + 0.5) / n, q = [t.a[0] + u * (t.b[0] - t.a[0]), t.a[1] + u * (t.b[1] - t.a[1])];
        const ok = near(q, h, R);
        if (ok) inLen += L / n;
        else { const key = `${Math.floor(q[0] / TILE)},${Math.floor(q[1] / TILE)}`; tiles.set(key, (tiles.get(key) || 0) + L / n); }
      }
      same += inLen; all += L;
      (inLen > L / 2 ? green : orange).push(t);
    }
    const name = (h[0] || a[0]).net;
    rows.push({ net: name, hLen: h.reduce((s, t) => s + len(t), 0) / MM, aLen: all / MM, hV: (hV.get(k) || []).length, aV: (aV.get(k) || []).length, hB: bends(h), aB: bends(a), agree: all ? same / all : 0, routed: !auto.failed.some((f) => low(f.net) === k) });
  }
  rows.sort((x, y) => x.agree - y.agree);
  const pct = (v) => `${Math.round(v * 100)}%`.padStart(4);
  console.log('\n== hand routing against the autorouter, by net (least alike first)');
  console.log('net'.padEnd(14), 'hand mm'.padStart(8), 'auto mm'.padStart(8), 'vias h/a'.padStart(9), 'bends h/a'.padStart(10), 'agree'.padStart(6));
  for (const r of rows) console.log(r.net.padEnd(14), r.hLen.toFixed(1).padStart(8), r.aLen.toFixed(1).padStart(8), `${r.hV}/${r.aV}`.padStart(9), `${r.hB}/${r.aB}`.padStart(10), pct(r.agree).padStart(6), r.routed ? '' : ' (not fully routed)');
  const sum = (f) => rows.reduce((s, r) => s + f(r), 0);
  const both = rows.filter((r) => r.routed && r.hLen);
  console.log(`\ntotals: hand ${sum((r) => r.hLen).toFixed(0)} mm, ${sum((r) => r.hV)} vias, ${sum((r) => r.hB)} bends; auto ${sum((r) => r.aLen).toFixed(0)} mm, ${sum((r) => r.aV)} vias, ${sum((r) => r.aB)} bends`);
  console.log(`nets routed by both (${both.length}): auto/hand length ${(both.reduce((s, r) => s + r.aLen, 0) / both.reduce((s, r) => s + r.hLen, 0)).toFixed(2)}, agreement ${pct(both.reduce((s, r) => s + r.agree * r.aLen, 0) / both.reduce((s, r) => s + r.aLen, 0))} of the auto length within 1 mm of the hand route`);
  const mix = (ts, layer) => { const m = {}; let tot = 0; for (const t of ts.filter((t) => t.layer === layer)) { m[kind(t)] = (m[kind(t)] || 0) + len(t); tot += len(t); } return Object.entries(m).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k} ${pct(v / tot).trim()}`).join(', ') + ` (${(tot / MM).toFixed(0)} mm)`; };
  for (const l of ['F.Cu', 'B.Cu']) console.log(`${l}: hand ${mix(hand.tracks, l)}; auto ${mix(auto.tracks, l)}`);
  // bus spacing: where neighbouring nets of a bus run side by side (parallel, overlapping by 1 mm,
  // within two pitches), how evenly: the share of that length at one spacing (the most common, ±10 µm)
  const spacing = (tracks, all = false) => {
    const by = byNet(tracks), gaps = [];
    const pairs = all ? tracks.flatMap((a, i) => tracks.slice(i + 1).filter((b) => low(b.net) !== low(a.net)).map((b) => [a, b])) : (auto.stats.buses || []).flatMap((bus) => bus.slice(1).flatMap((nm, i) => (by.get(low(bus[i])) || []).flatMap((a) => (by.get(low(nm)) || []).map((b) => [a, b]))));
    {
      for (const [a, b] of pairs) {
        if (a.layer !== b.layer) continue;
        const ux = a.b[0] - a.a[0], uy = a.b[1] - a.a[1], L = Math.hypot(ux, uy), vx = b.b[0] - b.a[0], vy = b.b[1] - b.a[1], M = Math.hypot(vx, vy);
        if (L < 1e5 || M < 1e5 || Math.abs(ux * vy - uy * vx) / L / M > 0.001) continue;
        const p0 = ((b.a[0] - a.a[0]) * ux + (b.a[1] - a.a[1]) * uy) / L, p1 = ((b.b[0] - a.a[0]) * ux + (b.b[1] - a.a[1]) * uy) / L;
        const over = Math.min(L, Math.max(p0, p1)) - Math.max(0, Math.min(p0, p1));
        const gap = Math.abs(((b.a[0] - a.a[0]) * uy - (b.a[1] - a.a[1]) * ux) / L);
        if (over >= 1e6 && gap < 2 * (a.width + project.board.rules.clearance)) gaps.push([Math.round(gap / 1e4), over]);
      }
    }
    const hist = new Map();
    for (const [g, o] of gaps) hist.set(g, (hist.get(g) || 0) + o);
    const total = [...hist.values()].reduce((x, y) => x + y, 0), top = [...hist].sort((x, y) => y[1] - x[1]);
    return total ? `${(total / MM).toFixed(0)} mm side by side, ${pct(top[0][1] / total).trim()} at ${(top[0][0] / 100).toFixed(2)} mm (then ${top.slice(1, 3).map(([g, o]) => `${pct(o / total).trim()} at ${(g / 100).toFixed(2)}`).join(', ')})` : 'none';
  };
  console.log(`bus spacing: hand ${spacing(hand.tracks)}; auto ${spacing(auto.tracks)}`);
  console.log(`any two nets side by side: hand ${spacing(hand.tracks, true)}; auto ${spacing(auto.tracks, true)}`);
  if (process.argv.includes('--gaps')) {
    // the side-by-side pairs off the most common spacing, for a look
    const ts = auto.tracks;
    for (let i = 0; i < ts.length; i++) for (let j = i + 1; j < ts.length; j++) {
      const a = ts[i], b = ts[j];
      if (low(a.net) === low(b.net) || a.layer !== b.layer) continue;
      const ux = a.b[0] - a.a[0], uy = a.b[1] - a.a[1], L = Math.hypot(ux, uy), vx = b.b[0] - b.a[0], vy = b.b[1] - b.a[1], M = Math.hypot(vx, vy);
      if (L < 1e5 || M < 1e5 || Math.abs(ux * vy - uy * vx) / L / M > 0.001) continue;
      const p0 = ((b.a[0] - a.a[0]) * ux + (b.a[1] - a.a[1]) * uy) / L, p1 = ((b.b[0] - a.a[0]) * ux + (b.b[1] - a.a[1]) * uy) / L;
      const over = Math.min(L, Math.max(p0, p1)) - Math.max(0, Math.min(p0, p1));
      const gap = Math.abs(((b.a[0] - a.a[0]) * uy - (b.a[1] - a.a[1]) * ux) / L);
      if (!(over >= 3e6 && gap > 0.4e6 && gap < 0.6e6)) continue;
      console.log(`  gap ${(gap / MM).toFixed(3)} over ${(over / MM).toFixed(1)} mm: ${a.net} ${a.layer} ${a.a.map((v) => (v / MM).toFixed(2))}→${a.b.map((v) => (v / MM).toFixed(2))} | ${b.net} ${b.a.map((v) => (v / MM).toFixed(2))}→${b.b.map((v) => (v / MM).toFixed(2))}`);
      // what's near the two: vias and pads within 0.6 mm of either, and copper ends on them
      const seg2 = (q, s0, s1) => { const dx = s1[0] - s0[0], dy = s1[1] - s0[1], LL = dx * dx + dy * dy; const t = LL ? Math.max(0, Math.min(1, ((q[0] - s0[0]) * dx + (q[1] - s0[1]) * dy) / LL)) : 0; return Math.hypot(q[0] - s0[0] - t * dx, q[1] - s0[1] - t * dy); };
      const vs = project.board.vias.filter((v) => [a, b].some((t) => seg2(v.at, t.a, t.b) < 0.6e6)).map((v) => `via ${v.net} ${v.at.map((x) => (x / MM).toFixed(2))} (${[a, b].map((t) => (seg2(v.at, t.a, t.b) / MM).toFixed(2)).join('/')})`);
      const ends = auto.tracks.filter((t) => t !== a && t !== b && t.layer === a.layer && [t.a, t.b].some((q) => [a, b].some((u) => seg2(q, u.a, u.b) < 0.45e6))).map((t) => `${t.net} end`);
      console.log('     near: ' + [...new Set([...vs, ...ends])].slice(0, 6).join('; '));
    }
  }
  // where they part: the tiles with the most autorouted copper away from the hand route, by nearest parts
  const fps = project.board.footprints.map((f) => ({ ref: project.components[f.componentId]?.ref || '?', at: f.at }));
  const nearest = (q) => fps.map((f) => [f.ref, Math.hypot(f.at[0] - q[0], f.at[1] - q[1])]).sort((x, y) => x[1] - y[1]).slice(0, 2).map((x) => x[0]).join(', ');
  console.log('\nwhere they part most (5 mm squares, mm of autorouted copper away from the hand route):');
  for (const [k, v] of [...tiles].sort((x, y) => y[1] - x[1]).slice(0, 8)) {
    const [i, j] = k.split(',').map(Number), c = [(i + 0.5) * TILE, (j + 0.5) * TILE];
    console.log(`  around ${(c[0] / MM).toFixed(0)}, ${(c[1] / MM).toFixed(0)} mm (near ${nearest(c)}): ${(v / MM).toFixed(0)} mm`);
  }
  // the overlay: the rest of the board dim, the hand routing white, the autorouting green where it follows it and orange where not
  const b = project.board;
  const xs = b.outline.flatMap((s) => [s.start?.[0], s.end?.[0], ...(s.pts || []).map((p) => p[0])]).filter((v) => v != null);
  const ys = b.outline.flatMap((s) => [s.start?.[1], s.end?.[1], ...(s.pts || []).map((p) => p[1])]).filter((v) => v != null);
  const x0 = Math.min(...xs) / MM - 1, y0 = Math.min(...ys) / MM - 1, w = Math.max(...xs) / MM - x0 + 1, h = Math.max(...ys) / MM - y0 + 1;
  const f = (v) => (v / MM).toFixed(3);
  const line = (t, col, op, wd) => `<line x1="${f(t.a[0])}" y1="${f(t.a[1])}" x2="${f(t.b[0])}" y2="${f(t.b[1])}" stroke="${col}" stroke-opacity="${op}" stroke-width="${wd}" stroke-linecap="round"/>`;
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0} ${y0} ${w} ${h}" width="${Math.round(w * 20)}" height="${Math.round(h * 20)}" style="background:#111">`];
  for (const s of b.outline) if (s.pts) out.push(`<polyline points="${s.pts.map((p) => f(p[0]) + ',' + f(p[1])).join(' ')}" fill="none" stroke="#888" stroke-width="0.1"/>`); else if (s.start) out.push(`<line x1="${f(s.start[0])}" y1="${f(s.start[1])}" x2="${f(s.end[0])}" y2="${f(s.end[1])}" stroke="#888" stroke-width="0.1"/>`);
  const autoIds = new Set(auto.tracks.map((t) => t.id));
  for (const t of b.tracks) if (!autoIds.has(t.id)) out.push(line(t, '#555', 0.6, f(t.width)));
  for (const t of hand.tracks) out.push(line(t, '#ffffff', 0.55, 0.5));
  for (const t of green) out.push(line(t, '#3ddc84', 1, f(t.width)));
  for (const t of orange) out.push(line(t, '#ff8c1a', 1, f(t.width)));
  for (const v of hand.vias) out.push(`<circle cx="${f(v.at[0])}" cy="${f(v.at[1])}" r="0.35" fill="none" stroke="#fff" stroke-width="0.08"/>`);
  for (const v of auto.vias) out.push(`<circle cx="${f(v.at[0])}" cy="${f(v.at[1])}" r="0.25" fill="#ffd34d"/>`);
  out.push('</svg>');
  fs.writeFileSync(file, out.join('\n'));
}
