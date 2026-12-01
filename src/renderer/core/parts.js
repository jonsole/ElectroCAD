// Parts as Eagle has them (#111, ADR-0017): a Part is Units, each showing a shared Symbol, and
// Footprint variants, each with a Connect table joining the Units' Pins to its Pads. DOM-free.
//
//   Symbol   { name, graphics, pins: [{ name, at, dir, length, type, … }], hidePinNumbers?, … }
//            A Pin is known by its name, unique in its Symbol ("GND@2" for a second GND; the @2
//            isn't shown). Pins have no numbers: the number shown is the Pad they connect to.
//   Part     { id, name, prefix, …, units: [{ name, symbol }], footprints: [variant] }
//   variant  { id, name, footprint, connect: [{ unit, pin, pads: [pad number, …] }] }
//
// In a Library, `symbol` and `footprint` are ids in the Library's symbols and footprints; in a
// Project they are keys in the Project's symbols and footprints tables. A "source" reads either.
//
// The older "inline" shape (a Unit holding its own drawing and numbered Pins, Preferred footprints
// keyed by id with a pinMap) is still read: the built-in starter Parts are written that way, and
// fromInline() turns one into the new shape.

/** The key a Pin is known by in its Part: "<unit name>.<pin name>". */
export const pinKey = (unit, pin) => `${unit}.${pin}`;
/** A Pin's name as shown: without an "@n" that keeps repeated names apart (GND@2 → GND). */
export const pinText = (name) => String(name ?? '').replace(/@\d+$/, '');

/** Reads Symbols and Footprints from a Library (by id). */
export const librarySource = (lib) => ({ symbol: (id) => lib?.symbols?.[id] || null, footprint: (id) => lib?.footprints?.[id] || null });
/** Reads Symbols and Footprints from a Project (by key in its tables). */
export const projectSource = (p) => ({ symbol: (k) => p?.symbols?.[k]?.symbol || null, footprint: (k) => p?.footprints?.[k]?.footprint || null });

// ---------------------------------------------------------------- Libraries of Parts

// which Library a Part object belongs to (the picker hands out Part objects; placing one needs its
// Symbols and Footprints)
const owner = new WeakMap();
/** Remember that the Library's Parts are its own. Call again after the Library changes. */
export function bindLibrary(lib) {
  for (const p of Object.values(lib?.parts || {})) owner.set(p, lib);
  return lib;
}
/** The Library a Part object came from (bindLibrary), or null. */
export const libraryOf = (part) => owner.get(part) || null;

/** Is this a Part in the older inline shape (its Units hold their own Pins)? */
export const isInline = (part) => Array.isArray(part?.units) && part.units.some((u) => Array.isArray(u.pins));

// ---------------------------------------------------------------- variants and Connect

/** A Part's Footprint variant by id (or the first when `id` is null and `first`). */
export function variantOf(part, id, first = false) {
  const vs = Array.isArray(part?.footprints) ? part.footprints : [];
  return vs.find((v) => v.id === id) || (first ? vs[0] || null : null);
}

/** The Pads a Pin connects to in a variant: [pad number, …]. */
export function padsOf(variant, unit, pin) {
  return variant?.connect?.find((c) => c.unit === unit && c.pin === pin)?.pads || [];
}

/** Set the Pads a Pin connects to in a variant (an empty list disconnects it). */
export function setPads(variant, unit, pin, pads) {
  variant.connect ||= [];
  const i = variant.connect.findIndex((c) => c.unit === unit && c.pin === pin);
  const list = [...new Set(pads.map(String))];
  if (!list.length) { if (i >= 0) variant.connect.splice(i, 1); return; }
  // a Pad has one Pin: take these Pads from any other Pin
  for (const c of variant.connect) if (!(c.unit === unit && c.pin === pin)) c.pads = c.pads.filter((p) => !list.includes(p));
  variant.connect = variant.connect.filter((c) => c.pads.length || (c.unit === unit && c.pin === pin));
  if (i >= 0) variant.connect.find((c) => c.unit === unit && c.pin === pin).pads = list;
  else variant.connect.push({ unit, pin, pads: list });
}

/** Every Pin of a Part: [{ unit, unitIndex, pin, symbolPin }]. */
export function partPins(src, part) {
  const out = [];
  (part?.units || []).forEach((u, i) => {
    const s = src.symbol(u.symbol);
    for (const p of s?.pins || []) out.push({ unit: u.name, unitIndex: i, pin: p.name, symbolPin: p });
  });
  return out;
}

const natural = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });

/**
 * Connect a variant's Pins to its Footprint's Pads automatically:
 *  'name'  a Pin goes to the Pad numbered as its name (1 → 1, or A1 → A1), when there is one;
 *  'order' Pins in order (Unit by Unit) to Pads in number order;
 *  'like'  the same Pad numbers as another variant (`from`), where this Footprint has them.
 * Pins already connected are kept unless `replace`. Returns the variant.
 */
export function autoConnect(src, part, variant, mode = 'name', { from = null, replace = true } = {}) {
  const fp = src.footprint(variant.footprint);
  const padNums = [...new Set((fp?.pads || []).map((p) => p.number).filter((n) => n !== ''))].sort(natural);
  if (replace) variant.connect = [];
  variant.connect ||= [];
  const taken = new Set(variant.connect.flatMap((c) => c.pads));
  const pins = partPins(src, part).filter((p) => !padsOf(variant, p.unit, p.pin).length);
  const has = new Set(padNums);
  const give = (p, pads) => { const free = pads.filter((x) => has.has(x) && !taken.has(x)); if (free.length) { variant.connect.push({ unit: p.unit, pin: p.pin, pads: free }); free.forEach((x) => taken.add(x)); } };
  if (mode === 'order') {
    const free = padNums.filter((n) => !taken.has(n));
    pins.forEach((p, i) => { if (free[i] != null) give(p, [free[i]]); });
  } else if (mode === 'like' && from) {
    for (const p of pins) give(p, padsOf(from, p.unit, p.pin));
  } else {
    for (const p of pins) give(p, [pinText(p.pin)]);
  }
  return variant;
}

/**
 * What a variant leaves undone: { pins: [{unit, pin}] with no Pad, pads: [numbers] no Pin uses,
 * missing: [{unit, pin, pad}] connected to a Pad the Footprint hasn't got, footprint: false when
 * its Footprint is missing }.
 */
export function connectStatus(src, part, variant) {
  const fp = src.footprint(variant?.footprint);
  if (!fp) return { footprint: false, pins: [], pads: [], missing: [], connected: 0, total: partPins(src, part).length };
  const padNums = new Set(fp.pads.map((p) => p.number).filter((n) => n !== ''));
  const pins = partPins(src, part);
  const used = new Set();
  const out = { footprint: true, pins: [], pads: [], missing: [], connected: 0, total: pins.length };
  for (const p of pins) {
    const pads = padsOf(variant, p.unit, p.pin);
    if (!pads.length) { out.pins.push({ unit: p.unit, pin: p.pin }); continue; }
    out.connected++;
    for (const n of pads) { used.add(n); if (!padNums.has(n)) out.missing.push({ unit: p.unit, pin: p.pin, pad: n }); }
  }
  out.pads = [...padNums].filter((n) => !used.has(n)).sort(natural);
  return out;
}

/**
 * Everything wrong with a Part's make-up (for the Part page and saving): a Unit whose Symbol is
 * missing, a Pin name used twice in a Symbol, a variant whose Footprint is missing, Pins with no
 * Pad, Pads connected that the Footprint hasn't got. Pads left over are not a problem (a
 * mounting tab or an NC pad), but are listed by connectStatus.
 */
export function partMakeupProblems(src, part) {
  const out = [];
  (part?.units || []).forEach((u) => {
    const s = src.symbol(u.symbol);
    if (!s) { out.push(`Unit ${u.name}: its symbol is missing.`); return; }
    const seen = new Set();
    for (const p of s.pins) { if (seen.has(p.name)) out.push(`Symbol ${s.name}: pin name ${p.name} is used twice.`); seen.add(p.name); }
  });
  const names = (part?.units || []).map((u) => u.name);
  if (new Set(names).size !== names.length) out.push('Two units have the same name.');
  for (const v of variantsOf(part)) {
    const st = connectStatus(src, part, v);
    if (!st.footprint) { out.push(`${v.name}: its footprint is missing.`); continue; }
    if (st.pins.length) out.push(`${v.name}: ${st.pins.length} pin${st.pins.length === 1 ? '' : 's'} not connected (${st.pins.slice(0, 6).map((p) => (names.length > 1 ? `${p.unit}.` : '') + pinText(p.pin)).join(', ')}${st.pins.length > 6 ? '…' : ''}).`);
    for (const m of st.missing) out.push(`${v.name}: pin ${pinText(m.pin)} goes to pad ${m.pad}, which it hasn't got.`);
  }
  return out;
}

export const variantsOf = (part) => (Array.isArray(part?.footprints) ? part.footprints : []);

// ---------------------------------------------------------------- what a placed Unit shows

const viewCache = new WeakMap(); // unit object -> Map(variant id -> { sym, variant, view })

/**
 * A Unit ready to draw: its Symbol's drawing and settings, its name, and its Pins with
 * `key` ("A.GND"), `pads` (in the variant) and `number` (the Pads as text, "" with no variant).
 */
export function unitView(src, part, unitIndex, variant) {
  const u = part?.units?.[unitIndex || 0];
  if (!u) return null;
  if (isInline(part)) return inlineView(part, unitIndex || 0); // still the older shape (a draft)
  const sym = src.symbol(u.symbol);
  if (!sym) return null;
  let m = viewCache.get(u);
  if (!m) viewCache.set(u, (m = new Map()));
  const vk = variant?.id ?? '';
  const hit = m.get(vk);
  if (hit && hit.sym === sym && hit.variant === variant && hit.connect === variant?.connect) return hit.view;
  const view = {
    ...sym, symbolName: sym.name, name: u.name, symbol: u.symbol,
    pins: sym.pins.map((p) => { const pads = variant ? padsOf(variant, u.name, p.name) : []; return { ...p, key: pinKey(u.name, p.name), pads, number: pads.join(',') }; }),
  };
  m.set(vk, { sym, variant, connect: variant?.connect, view });
  return view;
}

function inlineView(part, i) {
  const u = part.units[i];
  return { ...u, pins: u.pins.map((p) => ({ ...p, key: pinKey(u.name, p.number), pads: [p.number], number: p.number })) };
}

/** One Unit of a Library Part (or an inline draft) as shown, with its first variant's Pad numbers. */
export function partUnit(part, i = 0, lib = libraryOf(part)) {
  return unitView(librarySource(lib), part, i, isInline(part) ? null : variantOf(part, null, true));
}

/** Every Unit of a Library Part as shown (its first variant's Pad numbers), for previews. */
export function libraryUnits(lib, part) {
  const src = librarySource(lib), v = variantOf(part, null, true);
  return (part?.units || []).map((_, i) => unitView(src, part, i, v));
}

// ---------------------------------------------------------------- the older inline shape

const stripAt = (name) => String(name).replace(/@\d+$/, '');
const UNIT_KEYS = ['hidePinNumbers', 'hidePinNames', 'pinNameSize', 'pinNumberSize', 'pinNameOffset'];

/**
 * An inline Part as the new shape: { part, symbols: { id: Symbol }, footprints: { id: Footprint },
 * pinKeys: Map("<unit>\t<old pin number>" -> pin key) }.
 * Each Unit's drawing becomes a Symbol (Units drawn alike share one); a Pin keeps its name, or
 * takes its number when it has none ("~"), hidden as before; a name used twice gets @2, @3….
 * Each Preferred footprint becomes a variant, connected by the pinMap (else Pin n → Pad n), as before.
 */
export function fromInline(part, { symbolId = null } = {}) {
  const symbols = {}, footprints = {};
  const baseId = symbolId || part.id || 'symbol';
  const pinNames = []; // per Unit: Map(pin number -> new pin name)
  const drawn = part.units.map((u) => {
    const map = new Map(), seen = new Map();
    const pins = u.pins.map((p) => {
      const { number, ...rest } = p;
      const base = stripAt(!p.name || p.name === '~' ? String(number) : p.name);
      const n = (seen.get(base) || 0) + 1;
      seen.set(base, n);
      const name = n > 1 ? `${base}@${n}` : base;
      map.set(String(number), name);
      const pin = { ...rest, name };
      if ((!p.name || p.name === '~') && !u.hidePinNames) pin.showName = false;
      return pin;
    });
    pinNames.push(map);
    const sym = { name: '', graphics: structuredClone(u.graphics || []), pins };
    for (const k of UNIT_KEYS) if (u[k] != null && u[k] !== false) sym[k] = u[k];
    return { sym, sig: JSON.stringify(sym) };
  });
  // Units drawn alike share one Symbol, named after the Part; others are "<Part> <Unit>"
  const share = new Map();
  for (const d of drawn) share.set(d.sig, (share.get(d.sig) || 0) + 1);
  const idOf = new Map();
  const units = part.units.map((u, i) => {
    const d = drawn[i];
    let id = idOf.get(d.sig);
    if (!id) {
      const own = part.units.length > 1 && share.get(d.sig) === 1;
      id = own ? `${baseId}-${String(u.name).toLowerCase()}` : baseId;
      while (symbols[id]) id += '-2';
      symbols[id] = { ...d.sym, name: own ? `${part.name} ${u.name}` : part.name };
      idOf.set(d.sig, id);
    }
    return { name: u.name, symbol: id };
  });
  const variants = [];
  const fps = part.footprints && !Array.isArray(part.footprints) ? part.footprints : {};
  for (const [fpId, fp] of Object.entries(fps)) {
    footprints[fpId] = structuredClone(fp);
    // as before: the pinMap, else Pin n -> Pad n (a Pad the Footprint hasn't got is a problem the checks report)
    const connect = [];
    part.units.forEach((u, i) => {
      for (const p of u.pins) connect.push({ unit: u.name, pin: pinNames[i].get(String(p.number)), pads: [String(part.pinMap?.[fpId]?.[p.number] ?? p.number)] });
    });
    variants.push({ id: fpId, name: variantName(fpId, fp), footprint: fpId, connect });
  }
  const { units: _u, footprints: _f, pinMap: _m, ...rest } = part;
  void _u; void _f; void _m;
  // pinKeys: each Unit's Pin numbers as they were -> the Pins' keys now ("A.GND")
  const pinKeys = new Map(part.units.flatMap((u, i) => [...pinNames[i]].map(([n, name]) => [`${u.name}\t${n}`, pinKey(u.name, name)])));
  return { part: { ...structuredClone(rest), units, footprints: variants }, symbols, footprints, pinKeys };
}

/** A variant's name from its Footprint: "0805" for R_0805, "SOIC-8" for SOIC-8_3.9x4.9mm_P1.27mm, "2x05 header". */
export function variantName(id, fp) {
  const m = /_(0402|0603|0805|1206|THT)$/.exec(id || '');
  if (m) return m[1];
  const name = fp?.name || id || '';
  const hdr = /^PinHeader_(\d)x(\d+)/.exec(name);
  if (hdr) return `${hdr[1]}x${hdr[2]} header`;
  // a package name without its sizes: SOIC-8_3.9x4.9mm_P1.27mm -> SOIC-8
  return name.split('_')[0] || name;
}

/**
 * A Part in the new shape as an inline Part (Units with their own drawings and numbered Pins), for
 * the Symbol editor while it still edits that shape. A Pin's number is its Pad in the first
 * variant (else its name); the other variants become pinMap entries.
 */
export function toInline(src, part) {
  if (isInline(part)) return structuredClone(part);
  const first = variantOf(part, null, true);
  const used = new Set();
  const numberOf = new Map();
  for (const u of part.units) for (const p of src.symbol(u.symbol)?.pins || []) {
    const pads = first ? padsOf(first, u.name, p.name) : [];
    let n = pads[0] ?? stripAt(p.name);
    if (used.has(n)) { let i = 1; while (used.has(`${n}_${i}`)) i++; n = `${n}_${i}`; }
    used.add(n);
    numberOf.set(pinKey(u.name, p.name), n);
  }
  const units = part.units.map((u) => {
    const s = src.symbol(u.symbol) || { graphics: [], pins: [] };
    const out = { name: u.name, graphics: structuredClone(s.graphics || []), pins: [] };
    for (const k of UNIT_KEYS) if (s[k] != null) out[k] = s[k];
    out.hidePinNumbers ??= false; out.hidePinNames ??= false;
    out.pins = s.pins.map((p) => {
      const { showName, ...rest } = p;
      const number = numberOf.get(pinKey(u.name, p.name));
      const named = !(showName === false && stripAt(p.name) === number);
      return { number, ...rest, name: named ? p.name : '~', ...(showName === false && named ? { showName } : {}) };
    });
    return out;
  });
  const footprints = {}, pinMap = {};
  for (const v of variantsOf(part)) {
    const fp = src.footprint(v.footprint);
    if (!fp) continue;
    footprints[v.id] = structuredClone(fp);
    const map = {};
    for (const c of v.connect || []) { const n = numberOf.get(pinKey(c.unit, c.pin)); if (n != null && c.pads[0] != null && c.pads[0] !== n) map[n] = c.pads[0]; }
    if (Object.keys(map).length) pinMap[v.id] = map;
  }
  const { units: _u, footprints: _f, ...rest } = part;
  void _u; void _f;
  return { ...structuredClone(rest), units, footprints, pinMap };
}

// ---------------------------------------------------------------- Parts into a Project

/**
 * Store a Symbol in the Project's symbols table (once: an identical one already there is reused)
 * and return its key, "library/name" (with ~2, ~3… when a different Symbol has that name).
 */
export function addSymbol(project, library, symbol) {
  project.symbols ||= {};
  const base = `${library}/${symbol.name}`;
  const same = JSON.stringify(symbol);
  for (let i = 1; ; i++) {
    const key = i === 1 ? base : `${base}~${i}`;
    const there = project.symbols[key];
    if (!there) { project.symbols[key] = { library, symbol: structuredClone(symbol) }; return key; }
    if (there.library === library && JSON.stringify(there.symbol) === same) return key;
  }
}
