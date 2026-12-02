// The Autoroute dialog (#137): which nets, the style and a time limit; the router runs in a worker
// with its progress shown, Stop ends it, and what it routed is added as one undo step (Undo takes
// it all back), with a report of what it couldn't route and why.
import { h, button, icon, modal, toast } from '../ui/dom.js';
import { ratsnest } from '../core/ratsnest.js';
import { applyAutoroute, ROUTE_STYLES, DEFAULT_STYLE, DEFAULT_BUS_SPACING, routingLayers } from '../core/autoroute.js';
import { runAutoroute } from './autorouteRun.js';

const PREF = 'electrocad.autoroute';
const remembered = () => { try { return JSON.parse(localStorage.getItem(PREF) || '{}'); } catch { return {}; } };
const remember = (v) => { try { localStorage.setItem(PREF, JSON.stringify(v)); } catch { /* not remembered */ } };

export function openAutorouteDialog(editor) {
  const app = editor.app, project = app.project, board = project.board;
  const fills = editor.zoneFiller.fills;
  const rats = ratsnest(project, board, fills);
  const nets = Object.keys(rats.unrouted);
  const conns = rats.wires.length;
  const chosen = [...(editor.netSel || [])].filter((n) => nets.some((m) => m.toLowerCase() === String(n).toLowerCase()));
  const pref = remembered();
  const m = modal({ title: 'Autoroute', width: 460, cls: 'autoroute-modal' });

  const scope = h('select', { class: 'select', 'aria-label': 'Nets to route' },
    h('option', { value: 'all' }, `Every unrouted net (${nets.length})`),
    ...(chosen.length ? [h('option', { value: 'sel' }, `The selected net${chosen.length === 1 ? '' : 's'} (${chosen.length})`)] : []));
  if (chosen.length) scope.value = 'sel';
  const style = h('select', { class: 'select', 'aria-label': 'Style' }, ...Object.entries(ROUTE_STYLES).map(([k, s]) => h('option', { value: k }, s.label)));
  style.value = ROUTE_STYLES[pref.style] ? pref.style : DEFAULT_STYLE;
  const time = h('input', { class: 'input', type: 'number', min: 5, max: 1800, step: 5, value: pref.time || 60, 'aria-label': 'Time limit, seconds' });
  const busMm = Number.isFinite(pref.busSpacing) ? pref.busSpacing : DEFAULT_BUS_SPACING / 1e6;
  const bus = h('input', { class: 'input', type: 'number', min: 0, max: 5, step: 0.01, value: busMm, 'aria-label': 'Bus spacing, mm' });
  const plan = h('input', { type: 'checkbox', checked: !!pref.corridors, 'aria-label': 'Plan bus corridors first' });
  const row = (label, el, tip) => h('label', { class: 'field', title: tip || '' }, h('span', {}, label), el);
  const status = h('div', { class: 'autoroute-status', role: 'status', 'aria-live': 'polite' });
  const report = h('div', { class: 'autoroute-report' });
  const layers = routingLayers(board);

  const run = button({ label: 'Route', icon: 'route', cls: 'btn-primary', onClick: () => start() });
  const cancel = button({ label: 'Close', cls: 'btn-outline', onClick: () => { job?.stop(); m.close(); } });
  run.disabled = !conns;
  let job = null;

  m.body.append(
    h('p', { class: 'modal-text' }, conns
      ? `${conns} unrouted connection${conns === 1 ? '' : 's'} on ${nets.length} net${nets.length === 1 ? '' : 's'}. Routes on ${layers.join(' and ')}; copper that's there stays where it is.`
      : 'Everything is routed: there are no airwires.'),
    h('div', { class: 'autoroute-form' },
      row('Nets', scope),
      row('Style', style, '45° runs: diagonal where that is shorter, with few bends and vias, as most boards are routed by hand. Across and down: the top layer runs across and the bottom down, in straight runs. Compact: the shortest way. Nets that join the same parts (a bus) are routed side by side, in the order of their pins.'),
      row('Bus spacing (mm)', bus, 'Tracks running side by side, centre to centre: the nets of a bus, and others that run alongside. Never closer than the design rules allow (track width plus clearance).'),
      row('Time limit (s)', time, 'The router keeps improving until everything fits or this time is up.'),
      h('label', { class: 'autoroute-check', title: 'Before routing, plan where each bus runs as a whole (a corridor wide enough for all its tracks, round other buses\' corridors); the bus then follows it. Experimental: it helps some boards and not others.' }, plan, h('span', {}, 'Plan bus corridors first (experimental)'))),
    status, report,
    h('div', { class: 'modal-actions' }, cancel, run));

  async function start() {
    const busV = Math.min(5, Math.max(0, Number(bus.value)));
    const opts = { style: style.value, timeLimit: Math.max(5, Number(time.value) || 60) * 1000, busSpacing: Math.round((Number.isFinite(busV) ? busV : DEFAULT_BUS_SPACING / 1e6) * 1e6), corridors: plan.checked, ...(scope.value === 'sel' ? { nets: chosen } : {}) };
    remember({ style: style.value, time: Number(time.value) || 60, busSpacing: Number.isFinite(busV) ? busV : undefined, corridors: plan.checked });
    run.disabled = true; scope.disabled = style.disabled = time.disabled = bus.disabled = plan.disabled = true;
    cancel.textContent = 'Stop';
    report.replaceChildren();
    status.replaceChildren(h('span', { class: 'spinner' }), h('span', {}, 'Routing…'));
    const t0 = Date.now();
    job = runAutoroute(project, fills, opts, (msg) => { status.lastChild.textContent = `${msg.replace(/, \d+ ms$/, '')} (${Math.round((Date.now() - t0) / 1000)} s)`; });
    let res;
    try { res = await job.done; } catch (err) {
      job = null;
      status.replaceChildren(icon(err.stopped ? 'info' : 'warning', 16), h('span', {}, err.stopped ? 'Stopped: nothing was changed.' : `The autorouter failed: ${err.message}`));
      run.disabled = false; scope.disabled = style.disabled = time.disabled = bus.disabled = plan.disabled = false; cancel.textContent = 'Close';
      return;
    }
    job = null;
    cancel.textContent = 'Close';
    if (res.tracks.length || res.vias.length) app.edit('Autoroute', (p) => applyAutoroute(p.board, res));
    const left = ratsnest(app.project, app.project.board, editor.zoneFiller.fills).wires.length;
    status.replaceChildren(icon(res.failed.length ? 'info' : 'check', 16),
      h('span', {}, `Routed ${res.routed.length} of ${res.stats.nets} nets: ${res.tracks.length} tracks, ${res.vias.length} vias, ${Math.round(res.stats.ms / 1000)} s.${res.tracks.length ? ' Undo takes it all back.' : ''}`));
    if (res.failed.length) {
      report.append(h('div', { class: 'autoroute-failed-head' }, `Not routed (${res.failed.length}${left ? `; ${left} airwire${left === 1 ? '' : 's'} left` : ''}):`),
        h('ul', { class: 'autoroute-failed' }, ...res.failed.map((f) => h('li', {}, h('b', {}, f.net), `: ${f.reason}${f.partial ? ' (part routed)' : ''}`))));
    }
    editor.refresh?.();
    toast(`Autoroute: ${res.routed.length} of ${res.stats.nets} nets routed.`, 'info', 2500);
  }
  return m;
}
