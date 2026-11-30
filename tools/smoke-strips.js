// Context strips journey: the main toolbars no longer carry selection-only buttons; a strip over
// the canvas shows the tool's options or the selection's actions, in every editor. Properties
// open only from a double-click or right-click → Properties…, and close when the selection changes.
const app = window.electrocad;
const fails = [];
const check = (name, cond, info) => { if (!cond) fails.push(name + (info !== undefined ? ' -> ' + JSON.stringify(info) : '')); };
const L = window.electrocadLib, G = 1270000, MM = 1e6;
const strip = (ws) => document.querySelector(`[data-ws="${ws}"] .context-strip`);
const btn = (ws, title) => [...strip(ws).querySelectorAll('button')].find((b) => (b.title || '').startsWith(title) || b.textContent.trim() === title);
const raf = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
// ---- Schematic: a part selected
const sch = app.workspace('schematic').editor;
const part = (n) => sch.parts.find((x) => x.name === n);
app.edit('demo', (pr) => { const s = pr.schematic.sheets[0]; L.project.addComponent(pr, s, part('Resistor'), [G * 20, G * 20]); L.project.addComponent(pr, s, part('Resistor'), [G * 40, G * 20]); });
app.setWorkspace('schematic'); await raf();
check('sch-toolbar-slim', !document.querySelector('[data-ws="schematic"] .toolbar button[title="Delete (Del)"]') && !document.querySelector('[data-ws="schematic"] .toolbar button[title="Rotate (R)"]'));
check('sch-hidden', strip('schematic').hidden);
const y = app.project.schematic.sheets[0].symbols[0];
sch.selection = new Set([y.id]); sch.refresh();
check('sch-shown', !strip('schematic').hidden && /R1/.test(strip('schematic').textContent), strip('schematic').textContent);
// every selection strip ends with Properties, which opens the selection's Properties
const propsBtn = (ws) => strip(ws).querySelector('.strip-props');
check('sch-props-button', propsBtn('schematic') === strip('schematic').querySelector('.strip-body').lastElementChild);
propsBtn('schematic').click();
check('sch-props-open', sch.propsOpen && /R1/.test(document.querySelector('.inspector .insp-title')?.textContent));
propsBtn('schematic').click();
check('sch-props-toggle', !sch.propsOpen);
btn('schematic', 'Lock').click();
check('sch-locked-disabled', btn('schematic', 'Locked: unlock to rotate')?.disabled && btn('schematic', 'Locked: unlock to mirror')?.disabled && !btn('schematic', 'Unlock').disabled);
btn('schematic', 'Unlock').click();
btn('schematic', 'Rotate 90°').click();
check('sch-rotated', app.project.schematic.sheets[0].symbols[0].rot === 90, app.project.schematic.sheets[0].symbols[0].rot);
btn('schematic', 'Delete').click();
check('sch-deleted', app.project.schematic.sheets[0].symbols.length === 1 && strip('schematic').hidden);
// ---- Board: tools and selections
app.edit('outline', (pr) => { pr.board.outline = [{ type: 'rect', a: [0, 0], b: [30e6, 20e6], layer: 'Edge.Cuts' }]; });
app.setWorkspace('board'); await raf();
const ed = app.workspace('board').editor;
ed.annotate();
[...document.querySelectorAll('.annotate-modal button')].find((b) => b.textContent === 'Apply').click();
check('board-toolbar-slim', !document.querySelector('[data-ws="board"] .toolbar button[title^="Rotate"]') && !document.querySelector('[data-ws="board"] .toolbar button[title^="Flip"]'));
ed.setTool('outline');
// its corners come from Mitre in the Track style toolbar (#109)
check('rect-strip', /Rectangle/.test(strip('board').textContent) && /Square corners|Corners/.test(strip('board').textContent) && !strip('board').querySelector('input[aria-label="Corner radius"]'));
ed.setTool('zone');
check('zone-strip', /Zone/.test(strip('board').textContent) && !!strip('board').querySelector('select[aria-label="Net"]'));
ed.setTool('route');
const styleStrip = document.querySelector('[data-ws="board"] .style-strip');
check('route-own-strip', strip('board').hidden && !styleStrip.hidden && !!styleStrip.querySelector('.corner-seg'));
ed.setTool('select');
// nothing selected: no context strip; the Track style toolbar, with Optimise, stays (#109)
check('select-none', strip('board').hidden && !styleStrip.hidden && !!styleStrip.querySelector('.optimise-toggle'));
const fp = app.project.board.footprints[0];
ed.fpSel = new Set([fp.id]); ed.refresh();
check('fp-strip', !strip('board').hidden && !!btn('board', 'Rotate 90° anticlockwise'), strip('board').textContent);
check('fp-props-button', propsBtn('board') === strip('board').querySelector('.strip-body').lastElementChild);
const step = strip('board').querySelector('select[aria-label="Rotation step"]'); step.value = '45'; step.dispatchEvent(new Event('change'));
btn('board', 'Rotate 45° anticlockwise').click();
check('fp-rot', app.project.board.footprints[0].rot === 45 && localStorage.getItem('electrocad.boardRotStep') === '45', app.project.board.footprints[0].rot);
const ang = strip('board').querySelector('input[aria-label="Angle"]'); ang.value = '30'; ang.dispatchEvent(new Event('change'));
check('fp-angle', app.project.board.footprints[0].rot === 30);
btn('board', 'Flip').click();
check('fp-flip', app.project.board.footprints[0].side === 'B');
btn('board', 'Lock').click();
check('fp-lock', app.project.board.footprints[0].locked === true && btn('board', 'Unlock'));
// locked: what would move it is greyed out, on the strip and the right-click menu
check('fp-locked-disabled', btn('board', 'Locked: unlock to rotate').disabled && btn('board', 'Flip').disabled && strip('board').querySelector('input[aria-label="Angle"]').disabled && !btn('board', 'Unlock').disabled);
{
  const v = app.workspace('board').view, r = v.canvas.getBoundingClientRect(), [sx, sy] = v.view.toScreen(app.project.board.footprints[0].at);
  ed.contextMenu({ clientX: r.left + sx, clientY: r.top + sy });
  const it = (t) => [...document.querySelectorAll('.menu .menu-item')].find((m) => m.textContent.includes(t));
  check('fp-locked-menu', it('Flip')?.classList.contains('disabled') && it('anticlockwise')?.classList.contains('disabled') && !it('Unlock')?.classList.contains('disabled'));
  document.querySelectorAll('.menu').forEach((m) => m.remove());
}
// a track
app.edit('track', (pr) => pr.board.tracks.push({ id: 'tt', a: [MM, MM], b: [5 * MM, MM], width: 250000, layer: 'F.Cu', net: 'A' }));
ed.fpSel.clear(); ed.trackSel = new Set(['tt']); ed.refresh();
check('track-props-button', propsBtn('board') === strip('board').querySelector('.strip-body').lastElementChild);
propsBtn('board').click();
check('track-props-open', ed.cards.card('props').isOpen && /1 track/.test(ed.propsEl.textContent));
const w = strip('board').querySelector('input[aria-label="Width"]'); w.value = '0.4'; w.dispatchEvent(new Event('change'));
check('track-width', app.project.board.tracks[0].width === 400000);
btn('board', 'Delete').click();
check('track-deleted', app.project.board.tracks.length === 0 && strip('board').hidden && !styleStrip.hidden);
// right-click a footprint → Properties… opens its Properties; selecting something else closes it
check('props-closed', !ed.cards.card('props').isOpen);
{
  const v = app.workspace('board').view, r = v.canvas.getBoundingClientRect(), [sx, sy] = v.view.toScreen(app.project.board.footprints[0].at);
  ed.contextMenu({ clientX: r.left + sx, clientY: r.top + sy });
  const item = [...document.querySelectorAll('.menu .menu-item')].find((m) => m.textContent.includes('Properties…'));
  check('menu-props', !!item && ed.fpSel.has(app.project.board.footprints[0].id));
  item?.click();
  check('props-open', ed.cards.card('props').isOpen && /Reference/.test(ed.propsEl.textContent));
  ed.fpSel.clear(); ed.refresh(); // the selection changes
  check('props-follow-close', !ed.cards.card('props').isOpen);
}
// the strip moves by its grip (three bars at its left), remembered; double-click puts it back
{
  const st = strip('board'), grip = st.querySelector('.strip-grip');
  ed.fpSel = new Set([app.project.board.footprints[0].id]); ed.refresh();
  const r0 = st.getBoundingClientRect(), g = grip.getBoundingClientRect();
  const pe = (type, x, y) => (type === 'pointerdown' ? grip : window).dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, pointerId: 77 }));
  pe('pointerdown', g.left + 3, g.top + 5); pe('pointermove', g.left + 203, g.top + 125); pe('pointerup', g.left + 203, g.top + 125);
  const r1 = st.getBoundingClientRect();
  check('strip-moved', Math.abs(r1.left - r0.left - 200) < 2 && Math.abs(r1.top - r0.top - 120) < 2 && !!localStorage.getItem('electrocad.strip.board'), [r0.left, r0.top, r1.left, r1.top]);
  // one Toolbar class (#109): every toolbar is a grip then a body, the grip the same size and the
  // same distance from what follows it wherever the toolbar is
  {
    const shown = [...document.querySelectorAll('.ws-root[data-ws="board"] .tool-strip')].filter((t) => t.offsetParent && !t.classList.contains('vertical'));
    const shape = shown.map((t) => { const g = t.children[0], b = t.children[1]; const gr = g?.getBoundingClientRect(), br = b?.getBoundingClientRect(); return { ok: t.children.length === 2 && g.classList.contains('strip-grip') && b.classList.contains('strip-body'), w: Math.round(gr?.width), gap: Math.round(br?.left - gr?.right) }; });
    check('toolbars-one-kind', shown.length >= 6 && shape.every((x) => x.ok), shape);
    check('grips-alike', new Set(shape.map((x) => `${x.w}|${x.gap}`)).size === 1, shape);
  }
  // K3 (#109): a toolbar dropped by an edge docks there (the left and right edges stand it up),
  // remembered; a double-click sends it back to the top
  {
    const sg = styleStrip.querySelector('.strip-grip'), host = app.workspace('board').view.el.getBoundingClientRect();
    for (const [edge, x, y] of [['bottom', host.left + host.width / 2, host.bottom - 6], ['left', host.left + 6, host.top + host.height / 2], ['right', host.right - 6, host.top + host.height / 2]]) {
      const b = sg.getBoundingClientRect();
      const pg = (type, px, py) => (type === 'pointerdown' ? sg : window).dispatchEvent(new PointerEvent(type, { clientX: px, clientY: py, button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, pointerId: 78 }));
      pg('pointerdown', b.left + 3, b.top + 5); pg('pointermove', x, y); pg('pointerup', x, y);
      const pos = JSON.parse(localStorage.getItem('electrocad.strip.board.style') || 'null');
      check(`dock-${edge}`, styleStrip.parentElement.classList.contains(`dock-${edge}`) && pos?.dock === edge && styleStrip.classList.contains('vertical') === (edge !== 'bottom'), [styleStrip.parentElement.className, pos]);
    }
    // into the main toolbar, and torn off again onto the canvas, floating where it's dropped
    {
      const tb = document.querySelector('[data-ws="board"] .toolbar').getBoundingClientRect(), b = sg.getBoundingClientRect();
      const pg = (type, px, py) => (type === 'pointerdown' ? sg : window).dispatchEvent(new PointerEvent(type, { clientX: px, clientY: py, button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, pointerId: 79 }));
      pg('pointerdown', b.left + 3, b.top + 5); pg('pointermove', tb.left + tb.width / 2, tb.top + tb.height / 2); pg('pointerup', tb.left + tb.width / 2, tb.top + tb.height / 2);
      check('dock-bar', !!styleStrip.closest('.toolbar') && JSON.parse(localStorage.getItem('electrocad.strip.board.style') || 'null')?.dock === 'bar' && !styleStrip.classList.contains('vertical'));
      const b2 = sg.getBoundingClientRect(), x = host.left + host.width / 2, y = host.top + host.height / 2;
      pg('pointerdown', b2.left + 3, b2.top + 5); pg('pointermove', x, y); pg('pointerup', x, y);
      const pos = JSON.parse(localStorage.getItem('electrocad.strip.board.style') || 'null');
      check('torn-off', !styleStrip.closest('.toolbar') && styleStrip.parentElement === app.workspace('board').view.el && pos && 'left' in pos && !pos.dock, pos);
    }
    // every toolbar moves (#109): the tool palette onto the canvas's top edge (lying flat), the
    // undo group to the main toolbar's right part, and both home again
    {
      const root = document.querySelector('.ws-root[data-ws="board"]'), pal = root.querySelector('.tool-palette'), undo = root.querySelector('.toolbar .dock-bar > .tool-strip');
      check('palette-home', pal.parentElement.classList.contains('tool-col') && pal.classList.contains('vertical'));
      const move = (el, x, y) => { const g = el.querySelector(':scope > .strip-grip'), b = g.getBoundingClientRect(); const pe = (type, px, py) => (type === 'pointerdown' ? g : window).dispatchEvent(new PointerEvent(type, { clientX: px, clientY: py, button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, pointerId: 80 })); pe('pointerdown', b.left + 2, b.top + 2); pe('pointermove', x, y); pe('pointerup', x, y); };
      // nothing reflows while it's dragged: the canvas stays where it is until the drop
      {
        const before = JSON.stringify(app.workspace('board').view.el.getBoundingClientRect()), g = pal.querySelector(':scope > .strip-grip').getBoundingClientRect();
        const pe = (type, px, py) => (type === 'pointerdown' ? pal.querySelector(':scope > .strip-grip') : window).dispatchEvent(new PointerEvent(type, { clientX: px, clientY: py, button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, pointerId: 81 }));
        pe('pointerdown', g.left + 2, g.top + 2); pe('pointermove', host.left + 300, host.top + 300);
        check('still-while-dragging', JSON.stringify(app.workspace('board').view.el.getBoundingClientRect()) === before);
        pe('pointermove', host.left + host.width / 2, host.top + 6); pe('pointerup', host.left + host.width / 2, host.top + 6);
      }
      check('palette-moved', pal.parentElement.classList.contains('dock-top') && !pal.classList.contains('vertical') && !!pal.querySelector('[data-tool], button'));
      const tb = root.querySelector('.toolbar').getBoundingClientRect();
      move(undo, tb.right - 20, tb.top + tb.height / 2);
      check('group-moved', undo.parentElement.classList.contains('dock-bar-end'));
      for (const el of [pal, undo]) el.querySelector(':scope > .strip-grip').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      check('groups-home', pal.parentElement.classList.contains('tool-col') && undo.parentElement.classList.contains('dock-bar') && undo === root.querySelector('.toolbar .dock-bar > .tool-strip'));
    }
    styleStrip.querySelector('.strip-grip').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    check('dock-home', styleStrip.parentElement.classList.contains('dock-top') && !localStorage.getItem('electrocad.strip.board.style') && !styleStrip.classList.contains('vertical'));
  }
  grip.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  const r2 = st.getBoundingClientRect();
  check('strip-home', Math.abs(r2.left - r0.left) < 2 && Math.abs(r2.top - r0.top) < 2 && !localStorage.getItem('electrocad.strip.board'));
  ed.fpSel.clear(); ed.refresh();
}
// ---- Library: the Footprint editor's strip shows only in Footprint mode
app.setWorkspace('library'); await raf();
check('lib-toolbar-slim', !document.querySelector('[data-ws="library"] .toolbar button[title="Delete (Del)"]'));
// Density (#109): Settings' Comfortable / Compact / Very compact tighten the spacing and controls,
// not the text; Comfortable is exactly as before; toolbars still drag and go home when compact
{
  app.setWorkspace('board'); await raf();
  const root = document.querySelector('.ws-root[data-ws="board"]'), bar = () => root.querySelector('.toolbar').getBoundingClientRect().height;
  const font = () => getComputedStyle(document.querySelector('.ws-tab')).fontSize;
  const h0 = bar(), f0 = font();
  app.settingsDialog();
  const pick = async (d) => { document.querySelector(`.density-seg [data-density="${d}"]`).click(); await raf(); return bar(); };
  const h1 = await pick('compact'), h2 = await pick('dense');
  check('density-shrinks', h2 < h1 && h1 < h0 && font() === f0 && document.documentElement.dataset.density === 'dense', [h0, h1, h2, f0, font()]);
  document.querySelector('.modal [aria-label="Close"]')?.click();
  const sg = root.querySelector('.style-strip > .strip-grip'), host = app.workspace('board').view.el.getBoundingClientRect(), b = sg.getBoundingClientRect();
  const pe = (type, px, py) => (type === 'pointerdown' ? sg : window).dispatchEvent(new PointerEvent(type, { clientX: px, clientY: py, button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, pointerId: 82 }));
  pe('pointerdown', b.left + 3, b.top + 3); pe('pointermove', host.left + host.width / 2, host.bottom - 6); pe('pointerup', host.left + host.width / 2, host.bottom - 6);
  check('dense-drag', root.querySelector('.style-strip').parentElement.classList.contains('dock-bottom'));
  sg.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  check('dense-home', root.querySelector('.style-strip').parentElement.classList.contains('dock-top'));
  app.settingsDialog();
  const h3 = await pick('comfortable');
  document.querySelector('.modal [aria-label="Close"]')?.click();
  check('density-comfortable', h3 === h0 && !document.documentElement.dataset.density && app.settings.density === 'comfortable', [h0, h3]);
}
return { fails };
