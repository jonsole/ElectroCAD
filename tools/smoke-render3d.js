// The AI looks at a Footprint's 3D model (#147): render_footprint_model, run through the chat window's
// own context as a reply's tool call would be, makes one picture of the views asked for (offscreen,
// with no Footprint editor open). The picture travels beside the tool's text, and the chat shows it
// in the tool's chip.
const app = window.electrocad, native = window.electroNative;
const fails = [];
const check = (name, cond, info) => { if (!cond) fails.push(name + (info !== undefined ? ' -> ' + JSON.stringify(info) : '')); };
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const save = async (name, im) => { const bin = atob(im.data), b = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i); await native.smokeDialog(`/tmp/electrocad-render-${name}.jpg.ecad`); await native.exportFile(`${name}.jpg`, b, 'project'); }; // to look at (the save adds .ecad)

await app.toggleAi();
for (let i = 0; i < 50 && !app.ai; i++) await tick();
const scope = app.ai.session.getScope();
const tool = scope.tools.find((t) => t.name === 'render_footprint_model');
check('tool', !!tool);

// a built-in SOIC-8: four views in a 2×2 picture
const r = await tool.run(scope.ctx, { footprint: 'SOIC-8_3.9x4.9mm_P1.27mm' });
const im = r.images?.[0];
check('picture', im?.mediaType === 'image/jpeg' && im.data.length > 10000, im && [im.mediaType, im.data.length]);
check('views', r.views.length === 4 && /^Iso/.test(r.views[0]) && /^Top/.test(r.views[1]), r.views);
check('no problems', Array.isArray(r.problems) && r.problems.length === 0 && r.height > 1, r);
const img = new Image(); img.src = `data:image/jpeg;base64,${im.data}`; await img.decode();
check('2x2', img.width === 800 && img.height === 800, [img.width, img.height]);
await save('soic', im);

// one view alone, and xray
const top = await tool.run(scope.ctx, { footprint: 'SOIC-8_3.9x4.9mm_P1.27mm', views: ['front'], xray: true });
const img1 = new Image(); img1.src = `data:image/jpeg;base64,${top.images[0].data}`; await img1.decode();
check('one view', img1.width === 400 && top.views.length === 1 && /^Front/.test(top.views[0]) && top.xray, [img1.width, top.views]);
await save('soic-front-xray', top.images[0]);
// a close-up of pin 1's lead (#157): one big view, its rulers spanning under 2 mm
const cu = await tool.run(scope.ctx, { footprint: 'SOIC-8_3.9x4.9mm_P1.27mm', views: ['front'], frame: ['Lead 1'], size: 800 });
const cimg = new Image(); cimg.src = `data:image/jpeg;base64,${cu.images[0].data}`; await cimg.decode();
const cx = cu.closeUp?.x, cz = cu.closeUp?.z;
check('close-up', cimg.width === 800 && cx && cx[1] - cx[0] < 2 && cz[1] - cz[0] < 2, [cimg.width, cu.closeUp]);
await save('soic-lead1-closeup', cu.images[0]);
const iso = await tool.run(scope.ctx, { footprint: 'SOIC-8_3.9x4.9mm_P1.27mm', views: ['iso', 'top'], frame: ['pad:1', 'Pin 1 mark'], zoom: 1.5 });
check('close-up iso', iso.images[0].data.length > 5000 && iso.closeUp, iso.closeUp);
await save('soic-pin1-iso', iso.images[0]);
for (const f of ['TO-263-2', 'TO-252-2', 'SOT-89-3', 'QFN-16-1EP_3x3mm_P0.5mm_EP1.65x1.65mm', 'LED_D5.0mm']) {
  const x = await tool.run(scope.ctx, { footprint: f });
  await save(f, x.images[0]);
}

// a model problem the picture shows: a body drawn over its leads (here: a shell over a copied SOIC)
const lt = app.libraryTab;
app.setWorkspace('library'); await tick();
const made = lt.createLibrary(); await tick(); { const m = [...document.querySelectorAll('.modal')].at(-1); m.querySelector('input').value = 'Render test'; [...m.querySelectorAll('button')].find((b) => b.textContent === 'OK').click(); } await made;
const lib = app.libraries.find((l) => l.name === 'Render test');
const builtin = scope.ctx.libraries().flatMap((l) => Object.values(l.footprints || {})).find((f) => f.name === 'SOIC-8_3.9x4.9mm_P1.27mm');
lib.footprints.fp1 = { ...structuredClone(builtin), id: 'fp1', name: 'SOIC8_shell' };
await app.saveLibrary(lib);
const set = scope.tools.find((t) => t.name === 'set_footprint_model');
const shapes = [{ kind: 'box', name: 'Shell', material: 'tin', at: [0, 0, 0], size: [7, 5, 1.8] }, ...builtin.pads.map((p) => ({ kind: 'lead', pad: p.number, from: [Math.sign(p.at[0]) * 1.95, p.at[1] / 1e6, 0.9], style: 'gullwing' }))];
const sr = await set.run(scope.ctx, { footprint: 'SOIC8_shell', shapes });
check('hidden leads reported', sr.problems.filter((t) => /hidden inside Shell/.test(t)).length === 8, sr.problems);
const xr = await tool.run(scope.ctx, { footprint: 'SOIC8_shell', xray: true });
check('render reports them', xr.problems.length >= 8 && xr.model === 'shapes', xr.problems);
await save('shell-xray', xr.images[0]);

// through the chat: the picture goes beside the text, and the chip shows it
const session = app.ai.session;
session.scope = scope;
const reply = { chips: [], cards: [], edits: 0 };
const res = await session._runCall(reply, { id: 't1', name: 'render_footprint_model', input: { footprint: 'SOIC-8_3.9x4.9mm_P1.27mm', views: ['top'] } });
check('result splits', res.images?.length === 1 && !/"images"/.test(res.content) && /Top/.test(res.content), res.content?.slice(0, 200));
check('chip picture', reply.chips[0]?.images?.length === 1);
await app.toggleAi();
return { fails };
