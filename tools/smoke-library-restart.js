// Library journey, part 2: after a restart the Library, its Parts and Symbols are back, the Project
// still uses it, and the picker has its Parts.
const app = window.electrocad;
const fails = [];
const check = (name, cond, info) => { if (!cond) fails.push(name + (info !== undefined ? ' -> ' + JSON.stringify(info) : '')); };
const lib = app.libraries[0];
check('library-kept', app.libraries.length === 1 && JSON.stringify(Object.keys(lib.parts).sort()) === localStorage.getItem('smoke.lib'), app.libraries.map((l) => Object.keys(l.parts)));
check('symbol-kept', lib.parts['dual-buffer']?.units.length === 2 && lib.symbols[lib.parts['dual-buffer'].units[0].symbol]?.pins.map((p) => p.name).join() === '1,2,OUT');
check('picker', app.workspace('schematic').editor.parts.some((p) => p.name === 'Dual buffer'));
return { fails };
