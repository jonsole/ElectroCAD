// The Update from Library dialog (#39, #111 M5): the Project's Parts whose Library has a newer
// version (ticked) and those whose Library is missing, each with what changed; Apply updates the
// ticked ones in one undo step and says how many wire ends were left where a Pin was.
import { h, button, modal, toast } from '../ui/dom.js';
import { libraryUpdates, applyUpdate } from '../core/update.js';
import { BUILTIN_LIBRARIES } from '../library/starter.js';

/** How many of the open Project's Parts have a newer Library version. */
export function updateCount(app) {
  return libraryUpdates(app.project, [...BUILTIN_LIBRARIES, ...app.libraries]).filter((u) => u.state === 'newer').length;
}

export function openUpdates(app) {
  const libs = [...BUILTIN_LIBRARIES, ...app.libraries];
  const list = libraryUpdates(app.project, libs).filter((u) => u.state !== 'current');
  const m = modal({ title: 'Update from Library', width: 620, cls: 'updates-modal' });
  if (!list.length) {
    m.body.append(h('p', { class: 'modal-text' }, 'Every part in this project is the same as in its Library.'), h('div', { class: 'modal-actions' }, button({ label: 'OK', cls: 'btn-primary', onClick: () => m.close() })));
    return m;
  }
  const ticks = new Map();
  const rows = list.map((u) => {
    const tick = h('input', { type: 'checkbox', checked: u.state === 'newer', disabled: u.state !== 'newer', 'aria-label': `Update ${u.part.name}` });
    ticks.set(u.key, tick);
    const users = Object.values(app.project.components).filter((c) => c.partId === u.key).map((c) => c.ref).sort();
    return h('div', { class: 'upd-row' + (u.state === 'missing' ? ' upd-missing' : ''), dataset: { part: u.key } },
      h('label', { class: 'upd-head' }, tick, h('b', {}, u.part.name), h('span', { class: 'upd-ver' }, u.state === 'newer' ? `${u.lib.name}: v${u.from} → v${u.to}` : 'Library missing'), h('span', { class: 'upd-refs' }, users.join(', '))),
      h('ul', { class: 'upd-changes' }, ...u.changes.map((c) => h('li', {}, c))));
  });
  const apply = button({ label: 'Update the ticked parts', cls: 'btn-primary', onClick: () => {
    const keys = list.filter((u) => ticks.get(u.key).checked && u.state === 'newer');
    if (!keys.length) { m.close(); return; }
    let dangling = 0, removed = 0;
    try {
      app.edit(`Update ${keys.length === 1 ? keys[0].part.name : `${keys.length} parts`} from Library`, (p) => {
        for (const u of keys) { const r = applyUpdate(p, u.key, u.lib); dangling += r.dangling; removed += r.unitsRemoved; }
      });
    } catch (e) { toast(`Couldn't update: ${e.message || e}`, 'error', 6000); return; }
    m.close();
    app.workspace('schematic')?.editor?.librariesChanged?.();
    app.libraryTab?.renderTree();
    const notes = [dangling ? `${dangling} wire end${dangling === 1 ? ' is' : 's are'} left where a pin was: check ERC` : '', removed ? `${removed} placed unit${removed === 1 ? '' : 's'} the parts no longer have ${removed === 1 ? 'was' : 'were'} removed` : ''].filter(Boolean);
    toast(`Updated ${keys.length} part${keys.length === 1 ? '' : 's'}.${notes.length ? ` ${notes.join('; ')}.` : ''} Undo takes it back.`, notes.length ? 'warn' : 'info', 6000);
  } });
  m.body.append(
    h('p', { class: 'side-note' }, 'Parts in a project are copies, frozen as they were placed. These have a newer version in their Library: tick the ones to bring in. Each Component keeps its footprint where the new part has it.'),
    h('div', { class: 'upd-list' }, ...rows),
    h('div', { class: 'modal-actions' }, button({ label: 'Cancel', cls: 'btn-outline', onClick: () => m.close() }), apply));
  return m;
}
