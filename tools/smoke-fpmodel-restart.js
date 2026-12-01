// Footprint 3D model journey, part 2: after a restart the saved footprint has its shapes model.
const app = window.electrocad;
const fails = [];
const check = (name, cond, info) => { if (!cond) fails.push(name + (info !== undefined ? ' -> ' + JSON.stringify(info) : '')); };
const lib = app.libraries.find((l) => l.id === localStorage.getItem('smoke.fpm'));
const fp = Object.values(lib?.footprints || {}).find((f) => f.name === 'Smoke_SOIC8_3D');
check('saved-model', fp?.model?.source === 'shapes' && fp.model.shapes.some((s) => s.kind === 'cylinder' && s.material === 'gold'), fp?.model?.source);
return { fails };
