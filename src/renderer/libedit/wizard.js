// The New part wizard (#111 M4): a Part in a few steps, as one dialog. Its name, prefix and Value;
// the Symbol its Units show (one of the Library's, or a generated one: an IC box from pin names,
// a resistor, an op-amp… with a live preview), how many Units, and a power Unit; a footprint (one
// of the Library's, a built-in one, or none yet). Create puts the Symbols, Footprint and Part in
// the Library, connects pins to pads (by name, then in order) and opens the Part page.
import { h, button, modal, toast } from '../ui/dom.js';
import { newLibraryPart, addLibrarySymbol, addLibraryFootprint } from '../core/library.js';
import { SYMBOL_KINDS, generateSymbol } from '../core/symgen.js';
import { librarySource, autoConnect, connectStatus, variantName } from '../core/parts.js';
import { allFootprints } from '../library/footprints.js';
import { unitThumbnail, drawFootprintPreview } from '../schematic/render.js';
import { searchMatcher, SEARCH_TIP } from '../core/search.js';

const PREFIX = { resistor: 'R', capacitor: 'C', inductor: 'L', diode: 'D', led: 'D', opamp: 'U', box: 'U' };

/** Open the wizard for Library `lib` (the Library tab `lt` opens the new Part). Resolves to the Part id or null. */
export function newPartWizard(lt, lib) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal({ title: `New part in ${lib.name}`, width: 760, cls: 'wizard-modal', onClose: () => { if (!done) resolve(null); } });
    const app = lt.app;
    const input = (label, value, attrs = {}) => {
      const i = h('input', { class: 'input', type: 'text', value, 'aria-label': label, spellcheck: false, ...attrs });
      i.addEventListener('keydown', (e) => e.stopPropagation());
      return i;
    };
    const field = (label, el, cls = '') => h('label', { class: `pp-field ${cls}` }, h('span', {}, label), el);
    const select = (label, options, value) => {
      const s = h('select', { class: 'select', 'aria-label': label }, ...options.map((o) => (o.group ? h('optgroup', { label: o.group }, ...o.items.map(([v, t]) => h('option', { value: v }, t))) : h('option', { value: o[0] }, o[1]))));
      s.value = value;
      return s;
    };
    // 1. the Part
    const name = input('Name', 'New part'), prefix = input('Prefix', 'U'), value = input('Value', '');
    let prefixTouched = false;
    prefix.addEventListener('input', () => { prefixTouched = true; });
    // 2. the Symbol
    const symOpts = [{ group: 'Make one', items: SYMBOL_KINDS.map(([k, t]) => [`gen:${k}`, t]) }];
    const mine = Object.entries(lib.symbols || {}).sort((a, b) => a[1].name.localeCompare(b[1].name));
    if (mine.length) symOpts.push({ group: `${lib.name}'s symbols`, items: mine.map(([id, s]) => [`lib:${id}`, `${s.name} (${s.pins.length} pins)`]) });
    const symSel = select('Symbol', symOpts, 'gen:box');
    const pins = input('Pins', '8', { placeholder: 'e.g. 8, or VCC, GND, A0-A7' });
    const left = h('input', { class: 'input', type: 'number', min: '0', step: '1', value: '', 'aria-label': 'Pins on the left', placeholder: 'half' });
    left.addEventListener('keydown', (e) => e.stopPropagation());
    const units = h('input', { class: 'input', type: 'number', min: '1', max: '16', step: '1', value: '1', 'aria-label': 'Units' });
    units.addEventListener('keydown', (e) => e.stopPropagation());
    const power = h('input', { type: 'checkbox', 'aria-label': 'Add a power unit' });
    const boxRow = h('div', { class: 'wz-row' }, field('Pins (names, or how many)', pins, 'wide'), field('On the left', left));
    const symPreview = h('img', { class: 'wz-preview', alt: 'Symbol preview' });
    // 3. the footprint
    const fps = Object.entries(lib.footprints || {}).sort((a, b) => a[1].name.localeCompare(b[1].name));
    const fpSel = select('Footprint', [['none', 'None yet'], ['builtin', 'A built-in footprint…'], ...(fps.length ? [{ group: `${lib.name}'s footprints`, items: fps.map(([id, f]) => [`lib:${id}`, `${f.name} (${f.pads.length} pads)`]) }] : [])], 'builtin');
    const fpSearch = input('Search footprints', '', { type: 'search', placeholder: 'Search, e.g. SOIC-8 or 0805', title: SEARCH_TIP });
    const fpList = h('select', { class: 'select wz-fplist', size: 6, 'aria-label': 'Built-in footprints' });
    const all = (lt._allFp ||= allFootprints());
    const fpBox = h('div', { class: 'wz-fpbox' });
    const status = h('p', { class: 'side-note wz-status' });

    const symbol = () => {
      const v = symSel.value;
      if (v.startsWith('lib:')) return { id: v.slice(4), sym: lib.symbols[v.slice(4)] };
      const kind = v.slice(4);
      return { kind, sym: generateSymbol(kind, { name: name.value.trim() || 'New part', pins: pins.value, left: left.value === '' ? undefined : +left.value }) };
    };
    const footprint = () => {
      if (fpSel.value.startsWith('lib:')) return { id: fpSel.value.slice(4), fp: lib.footprints[fpSel.value.slice(4)] };
      if (fpSel.value === 'builtin') { const f = all.find((x) => x.name === fpList.value); return f ? { fp: f } : null; }
      return null;
    };
    const fillFpList = () => {
      const keep = fpList.value;
      const match = searchMatcher(fpSearch.value);
      fpList.replaceChildren(...all.filter((f) => match(f.name)).slice(0, 200).map((f) => h('option', { value: f.name }, f.name)));
      if ([...fpList.options].some((o) => o.value === keep)) fpList.value = keep; else if (fpList.options[0]) fpList.value = fpList.options[0].value;
    };
    const update = () => {
      const kind = symSel.value.startsWith('gen:') ? symSel.value.slice(4) : null;
      boxRow.hidden = kind !== 'box';
      if (kind && !prefixTouched) prefix.value = PREFIX[kind] || 'U';
      const { sym } = symbol();
      const view = { ...sym, pins: sym.pins.map((p) => ({ ...p, key: p.name, number: '' })) };
      symPreview.src = unitThumbnail(view, app.canvasColors('schematic'), 240, { labels: true, height: 170 });
      symPreview.style.background = app.canvasColors('schematic').paper || '';
      fpSearch.hidden = fpList.hidden = fpSel.value !== 'builtin';
      const f = footprint();
      if (f) { const c = h('canvas', { width: 220, height: 150, class: 'wz-preview' }); drawFootprintPreview(c, f.fp, app.canvasColors('board')); fpBox.replaceChildren(c); } else fpBox.replaceChildren();
      const n = sym.pins.length * Math.max(1, +units.value || 1) + (power.checked ? 2 : 0);
      const pads = f ? new Set(f.fp.pads.map((p) => p.number).filter(Boolean)).size : 0;
      status.textContent = f ? `${n} pins, ${pads} pads: pins go to pads of the same name, the rest in order. Check them in the Connect view.` : `${n} pins. Add a footprint later on the Part page.`;
    };
    const upd = () => update();
    for (const el of [symSel, pins, left, units, power, fpSel, fpList]) { el.addEventListener('input', upd); el.addEventListener('change', upd); }
    name.addEventListener('change', upd);
    fpSearch.addEventListener('input', () => { fillFpList(); upd(); });

    const create = button({ label: 'Create', cls: 'btn-primary', onClick: () => {
      const n = name.value.trim();
      if (!n) { toast('The part needs a name.', 'warn'); return; }
      if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(prefix.value.trim())) { toast('The prefix must be letters (and digits), e.g. R, U or SW.', 'warn'); return; }
      const s = symbol();
      const symId = s.id || addLibrarySymbol(lib, { ...s.sym, name: n });
      const part = newLibraryPart(lib, n);
      part.prefix = prefix.value.trim();
      part.defaultValue = value.value.trim() || n;
      const k = Math.max(1, Math.min(16, +units.value || 1));
      for (let i = 0; i < k; i++) part.units.push({ name: String.fromCharCode(65 + i), symbol: symId });
      if (power.checked) part.units.push({ name: k > 1 ? 'P' : 'B', symbol: addLibrarySymbol(lib, generateSymbol('power', { name: `${n} power` })) });
      const f = footprint();
      if (f) {
        const fpId = f.id || addLibraryFootprint(lib, f.fp);
        const v = { id: variantName(fpId, lib.footprints[fpId]), name: variantName(fpId, lib.footprints[fpId]), footprint: fpId, connect: [] };
        const src = librarySource(lib);
        autoConnect(src, part, v, 'name');
        autoConnect(src, part, v, 'order', { replace: false });
        part.footprints.push(v);
      }
      lt.changed(lib, { part: part.id });
      done = true;
      m.close();
      lt.openItem('part', part.id);
      const v = part.footprints[0];
      if (v) { const st = connectStatus(librarySource(lib), part, v); if (st.pins.length) toast(`${st.pins.length} pin${st.pins.length === 1 ? '' : 's'} had no pad left: open Connect on the footprint card.`, 'info', 4000); }
      resolve(part.id);
    } });
    m.body.append(
      h('div', { class: 'wz-grid' },
        h('section', { class: 'wz-step' }, h('h4', {}, '1 · The part'), h('div', { class: 'wz-row' }, field('Name', name, 'wide'), field('Prefix', prefix), field('Value', value))),
        h('section', { class: 'wz-step' }, h('h4', {}, '2 · Its symbol'),
          h('div', { class: 'wz-split' },
            h('div', {}, field('Symbol', symSel, 'wide'), boxRow, h('div', { class: 'wz-row' }, field('Units', units), h('label', { class: 'pp-field wz-check' }, h('span', {}, 'Power unit'), h('span', {}, power, ' V+, V−')))),
            symPreview)),
        h('section', { class: 'wz-step' }, h('h4', {}, '3 · Its footprint'),
          h('div', { class: 'wz-split' },
            h('div', {}, field('Footprint', fpSel, 'wide'), fpSearch, fpList),
            fpBox)),
        status),
      h('div', { class: 'modal-actions' }, button({ label: 'Cancel', cls: 'btn-outline', onClick: () => m.close() }), create));
    fpSearch.value = 'SOIC-8';
    fillFpList();
    update();
    setTimeout(() => { name.focus(); name.select(); }, 30);
  });
}
