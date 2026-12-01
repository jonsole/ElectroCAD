// Component edits for the inspector (#9): Reference designator, Value, MPN, custom fields and
// Footprint (a Preferred footprint, or any other, which uses the identity Pin map: ADR-0008).
import { partOf, footprintChoice, footprintOf, pruneOrphans, pinPads } from './project.js';
import { partPins, projectSource, pinKey } from './parts.js';

/** Why a Reference designator can't be used, or null when it's fine. */
export function validateRef(project, compId, ref) {
  const r = String(ref ?? '').trim();
  if (!r) return "The reference can't be empty.";
  if (/\s/.test(r)) return 'Use no spaces in a reference (e.g. R12).';
  for (const c of Object.values(project.components)) if (c.id !== compId && c.ref === r) return `${r} is already used by another part.`;
  return null;
}

/**
 * Apply edits to a Component. `patch` may hold ref, value, mpn ({ manufacturer, number }, empty
 * clears it), fields ({ name: value }) and footprint ({ fpId } or { library, footprint }).
 * Throws (changing nothing) when the reference is not valid.
 */
export function updateComponent(project, compId, patch) {
  const c = project.components[compId];
  if (!c) throw new Error('That part no longer exists.');
  if ('ref' in patch) {
    const err = validateRef(project, compId, patch.ref);
    if (err) throw new Error(err);
  }
  if ('ref' in patch) c.ref = String(patch.ref).trim();
  if ('value' in patch) c.value = String(patch.value);
  if ('mpn' in patch) {
    const m = patch.mpn || {};
    const manufacturer = String(m.manufacturer || '').trim(), number = String(m.number || '').trim();
    c.mpn = manufacturer || number ? { manufacturer, number } : null;
  }
  if ('fields' in patch) {
    const f = {};
    for (const [k, v] of Object.entries(patch.fields || {})) if (String(k).trim()) f[String(k).trim()] = String(v);
    c.fields = f;
  }
  if ('footprint' in patch) {
    // a swap is live on the Board (ADR-0008): the Board's record of Pad nets follows the Connect tables
    const pins = partPins(projectSource(project), partOf(project, c)).map((p) => pinKey(p.unit, p.pin));
    const before = new Map(pins.map((k) => [k, pinPads(project, c, k)]));
    c.footprint = footprintChoice(project, c.partId, patch.footprint);
    remapPadNets(project, c, pins, before);
    pruneOrphans(project); // drops a table Footprint nothing uses any more
  }
}

/**
 * Footprints a Component can use: its Part's variants first, then every other Footprint in
 * `footprints` ([{ library, footprint }]: the Libraries' and the generated ones), which becomes a
 * new variant when chosen. Each choice is { label, value, key }.
 */
export function footprintChoices(project, comp, footprints = []) {
  const part = partOf(project, comp);
  const variants = part?.footprints || [];
  const preferred = variants.map((v) => ({ label: v.name, value: { variant: v.id }, key: 'p:' + v.id }));
  const names = new Set(variants.map((v) => project.footprints?.[v.footprint]?.footprint?.name).filter(Boolean));
  const other = [];
  for (const { library, footprint: fp } of footprints) {
    if (!fp || names.has(fp.name)) continue;
    names.add(fp.name);
    other.push({ label: fp.name, value: { library: library || 'builtin', footprint: structuredClone(fp) }, key: 'o:' + fp.name });
  }
  other.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  return { preferred, other };
}

/** The key of a Component's current choice in footprintChoices. */
export const footprintKey = (project, comp) => (!comp.footprint ? '' : 'p:' + comp.footprint.variant);

/** After a Footprint swap, move the Board's Pad-net record from the old Pads to the new ones (by Pin). */
function remapPadNets(project, c, pins, before) {
  const nets = project.board?.annotation?.nets;
  if (!nets) return;
  const prefix = `${c.id}:`;
  for (const [net, pads] of Object.entries(nets)) {
    if (!pads.some((k) => k.startsWith(prefix))) continue;
    const out = new Set(pads.filter((k) => !k.startsWith(prefix)));
    for (const k of pads) {
      if (!k.startsWith(prefix)) continue;
      const pad = k.slice(prefix.length);
      for (const n of pins) if (before.get(n).includes(pad)) for (const q of pinPads(project, c, n)) out.add(prefix + q);
    }
    nets[net] = [...out].sort();
  }
}
