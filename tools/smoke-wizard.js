// New part wizard (#111 M4): from an empty app, New part makes "My parts"; the wizard's box symbol
// from pin names, a built-in SOIC-8, Create: the Part page opens with every pin on a pad, in order;
// a generated op-amp symbol from the Contents card's + menu.
const app = window.electrocad;
const fails = [];
const check = (name, cond, info) => { if (!cond) fails.push(name + (info !== undefined ? ' -> ' + JSON.stringify(info) : '')); };
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));
app.setWorkspace('library');
await tick(100);
const lt = app.libraryTab;
const done = lt.newPartWizard();
for (let i = 0; i < 50 && !document.querySelector('.wizard-modal'); i++) await tick(50);
const m = document.querySelector('.wizard-modal');
check('wizard', !!m && app.libraries[0]?.name === 'My parts');
const set = (label, v) => { const el = m.querySelector(`[aria-label="${label}"]`); el.value = v; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); };
set('Name', 'ATtiny85'); set('Pins', 'PB5, PB3, PB4, GND, PB0, PB1, PB2, VCC'); set('Pins on the left', '4');
check('preview', !!m.querySelector('img.wz-preview')?.src.startsWith('data:image'));
check('status', /8 pins, 8 pads/.test(m.querySelector('.wz-status').textContent), m.querySelector('.wz-status').textContent);
[...m.querySelectorAll('button')].find((b) => b.textContent === 'Create').click();
const id = await done;
await tick(100);
const lib = app.libraries.find((l) => l.parts[id]) || app.libraries[0], part = lib?.parts[id];
if (!part) return { fails: ['no part made: ' + JSON.stringify({ id, libs: app.libraries.map((l) => l.id) })] };
check('part', part?.name === 'ATtiny85' && app.libMode === 'part' && lt.page.partId === id);
const sym = part && lib.symbols[part.units[0].symbol];
check('symbol', sym?.pins.map((p) => p.name).join() === 'PB5,PB3,PB4,GND,PB0,PB1,PB2,VCC', sym?.pins.map((p) => p.name));
check('types', sym?.pins.find((p) => p.name === 'VCC').type === 'power_in');
const v = part?.footprints[0];
check('connected', v?.name === 'SOIC-8' && v.connect.length === 8 && v.connect.find((c) => c.pin === 'VCC').pads[0] === '8', v?.connect);
// a generated op-amp from the Symbols + menu
const plus = document.querySelector('[data-ws="library"] .lib-contents .lib-group[data-kind="symbol"] .lib-kind button');
plus.click(); await tick();
[...document.querySelectorAll('.menu .menu-item')].find((b) => b.textContent.includes('Op-amp')).click(); await tick();
check('opamp', app.libMode === 'symbol' && lt.sym.draft?.pins.map((p) => p.name).join() === '-,+,OUT');
await lt.flush();
return { fails };
