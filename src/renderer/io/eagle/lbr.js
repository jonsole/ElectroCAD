// Eagle libraries (.lbr) -> an ElectroCAD Library (#111, M2b), as Eagle has it: each symbol a
// Symbol (its pins keep Eagle's names, GND@1 / GND@2 included), each package a Footprint, each
// device set a Part whose gates are Units and whose devices are Footprint variants with Eagle's
// connects. Supply symbols (GND, VCC: no package) come over as Parts with no footprint; frames and
// logos with no pins are left out. Lossy where the Footprint and Symbol readers say so (Report).
import { parseXml } from '../xml.js';
import { eagleOverbar } from '../../core/overbar.js';
import { newLibrary, slugId } from '../../core/library.js';
import { bindLibrary } from '../../core/parts.js';
import { readLibrary, packageToFootprint, symbolUnit, isPinless, Report } from './library.js';

/** One <library> element (an .lbr's, or one a .sch / .brd carries) as a new Library. */
export function eagleLibraryToLibrary(libEl, { name = null, takenIds = [], report = new Report() } = {}) {
  const el = readLibrary(libEl);
  const lib = newLibrary(name || el.name || 'Eagle library', takenIds);
  // symbols: pins named as in Eagle; Unit names come from the gates
  const symId = new Map();
  for (const [sname, sym] of el.symbols) {
    const pins = sym.all('pin');
    if (!pins.length) continue;
    const raw = pins.map((p) => p.attr('name'));
    let k = 0;
    const u = symbolUnit(sym, '', () => [raw[k++]]); // one Pin per Eagle pin, "numbered" by its raw name
    const s = { name: sname, graphics: u.graphics, pins: u.pins.map((p) => { const { number, ...rest } = p; return { ...rest, name: eagleOverbar(number) }; }) };
    for (const key of ['hidePinNumbers', 'hidePinNames', 'pinNameSize', 'pinNameOffset']) if (u[key] != null) s[key] = u[key];
    const id = slugId(sname, Object.keys(lib.symbols));
    lib.symbols[id] = s;
    symId.set(sname, id);
  }
  const fpId = new Map();
  for (const [pname, pkg] of el.packages) {
    const id = slugId(pname, Object.keys(lib.footprints));
    lib.footprints[id] = packageToFootprint(pkg, { report });
    fpId.set(pname, id);
  }
  for (const [dname, ds] of el.devicesets) {
    if (isPinless(ds, el)) { report.add('Device sets with no pins (frames, logos) were left out'); continue; }
    const gates = ds.path('gates')?.all('gate') || [];
    // gate names as Unit names: A, B, C… when Eagle calls them G$1…
    const unitName = (g, i) => (/^G\$+\d+$/.test(g.attr('name')) ? (gates.length > 1 ? String.fromCharCode(65 + i) : 'A') : g.attr('name'));
    const unitOf = new Map(gates.map((g, i) => [g.attr('name'), unitName(g, i)]));
    const units = gates.filter((g) => symId.has(g.attr('symbol'))).map((g, i) => ({ name: unitName(g, i), symbol: symId.get(g.attr('symbol')), ...(Number(g.attr('swaplevel', 0)) > 0 ? { swap: Number(g.attr('swaplevel')) } : {}) }));
    if (units.length !== gates.length) report.add(`Device ${dname}: a gate's symbol is missing`);
    const footprints = [];
    for (const dev of ds.path('devices')?.all('device') || []) {
      if (!dev.attr('package')) continue;
      const fp = fpId.get(dev.attr('package'));
      if (!fp) { report.add(`Device ${dname}: package ${dev.attr('package')} is missing`); continue; }
      const id = dev.attr('name') || dev.attr('package');
      const connect = (dev.path('connects')?.all('connect') || []).map((c) => ({ unit: unitOf.get(c.attr('gate')), pin: eagleOverbar(c.attr('pin')), pads: String(c.attr('pad')).trim().split(/\s+/) })).filter((c) => c.unit);
      footprints.push({ id: id || 'default', name: id || dev.attr('package'), footprint: fp, connect });
    }
    const name = dname.replace(/[*?]+$/, '') || dname;
    const pid = slugId(name, Object.keys(lib.parts));
    const desc = ds.child('description')?.text?.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    lib.parts[pid] = {
      id: pid, name, prefix: cleanPrefix(ds.attr('prefix')), ...(ds.attr('uservalue') === 'yes' ? {} : { defaultValue: name }),
      category: 'Other', keywords: `${name} ${el.name || ''}`.toLowerCase(), ...(desc ? { description: desc.slice(0, 300) } : {}),
      origin: { library: lib.id, partId: pid, version: 1 }, units, footprints,
    };
  }
  return bindLibrary(lib);
}

/** An Eagle .lbr file's text as a new Library: { library, report: [text] }. */
export function importEagleLbr(text, { name = null, takenIds = [] } = {}) {
  const root = parseXml(text);
  const libEl = root.child('drawing')?.child('library');
  if (!libEl) throw new Error('This is not an Eagle library (.lbr): it has no <library>.');
  const report = new Report();
  const library = eagleLibraryToLibrary(libEl, { name, takenIds, report });
  return { library, report: report.list() };
}

/** A usable Reference prefix from Eagle's (supply symbols have '#' or none): letters and digits, else U. */
function cleanPrefix(p) {
  const x = String(p || '').replace(/[^A-Za-z0-9_]/g, '').replace(/^[^A-Za-z]+/, '');
  return x || 'U';
}
