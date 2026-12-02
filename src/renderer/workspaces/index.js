// The four workspaces (Schematic · Board · Gerber · Library), laid out per docs/UI.md.
// Ticket #2 builds the shell: the canvases pan and zoom, everything else is shown in
// place but disabled, with a tooltip naming the ticket that brings it.
import { h, button, icon } from '../ui/dom.js';
import { Workspace, later, sep, spacer, section, segmented, toolButton } from './workspace.js';
import { SCH_GRID, mm } from '../core/units.js';
import { BoardEditor } from '../board/editor.js';
import { SchematicEditor } from '../schematic/editor.js';
import { LibraryTab } from '../libedit/library.js';
import { openPrintDialog } from '../print/dialog.js';
import { GerberPanel } from '../gerber/panel.js';
import { addResizer } from '../ui/resizer.js';
import { isBuiltinLibrary } from '../library/starter.js';


function schematic(app) {
  const editor = new SchematicEditor(app);
  const ws = new Workspace({
    colors: () => app.canvasColors('schematic'),
    draw: (ctx, view, C) => editor.draw(ctx, view, C),
    onRefresh: () => { editor.renderTiles(); editor.refresh(); },
    id: 'schematic', label: 'Schematic', icon: 'schematic', title: 'Schematic: place Parts, wire them and check the Netlist',
    grid: app.project.schematic.sheets[0].grid.main,
    frame: { x0: 0, y0: 0, x1: mm(297), y1: mm(210) }, // A4 landscape sheet
    toolbar: [...editor.toolbar(), spacer(),
      button({ label: 'Print', icon: 'print', title: 'Print or export the schematic to PDF or SVG (Ctrl+P)', onClick: () => openPrintDialog(app) })],
    hint: '',
    tools: editor.tools(toolButton),
    side: (editor.buildPicker(), ''), // the part picker is the Parts card over the canvas
    chips: () => editor.sheetChips(),
    status: () => editor.status(),
  });
  ws.editor = editor;
  editor.attach(ws);
  editor.refresh();
  return ws;
}

function board(app) {
  const editor = new BoardEditor(app);
  const ws = new Workspace({
    colors: () => app.canvasColors('board'),
    draw: (ctx, view, C) => editor.draw(ctx, view, C),
    onRefresh: () => editor.refresh(),
    id: 'board', label: 'Board', icon: 'board', title: 'Board: draw the Outline, place Footprints, route Tracks and pour Zones',
    grid: app.project.board.grid.main, home: { x0: -10e6, y0: -10e6, x1: 110e6, y1: 90e6 },
    toolbar: [...editor.toolbar(), sep(),
      // icons only (their names lead their tooltips), to keep the toolbars short
      button({ icon: 'annotate', title: 'Update from Schematic (F8): forward annotation, listing what the Schematic changes on the Board (new parts, removed parts, values, nets), then applying it', onClick: () => editor.annotate() }),
      button({ icon: 'settings', title: 'Board setup: Fab preset, Design rules, Fab output settings and Net classes', onClick: () => editor.setup() }),
      button({ icon: 'erc', title: 'DRC (design rule check): clearance, track width, annular ring, holes, edge clearance, courtyards, unrouted nets and Schematic changes (waits for zone fills); click a result to go there', onClick: () => editor.runDrc() }), spacer(),
      editor.modeGroup(later),
      sep(), (editor.viewSeg = segmented([['2d', '', 'twoD', '2D: draw, place and route'], ['3d', '', 'cube', '3D preview: the board as the fab files make it, with the parts\' 3D models (Home frames it)']], '2d', (id) => editor.set3d(id === '3d')))],
    hint: '',
    tools: editor.tools(later),
    side: '', // Layers and Properties are cards over the canvas
    chips: () => editor.chips(),
    status: () => editor.status(),
  });
  ws.editor = editor;
  editor.attach(ws);
  return ws;
}

function gerber(app) {
  const panel = (app.gerberPanel ||= new GerberPanel(app));
  const side = panel.side();
  const sel = toolButton('select', 'Pan and inspect', { active: true }), meas = toolButton('ruler', 'Measure (M): click two points');
  sel.dataset.tool = 'select'; meas.dataset.tool = 'measure';
  sel.addEventListener('click', () => panel.setTool('select'));
  meas.addEventListener('click', () => panel.setTool('measure'));
  panel.toolBtns = [sel, meas];
  panel.sideSeg = segmented([['top', 'Top', 'arrowUp', 'View from the top'], ['bottom', 'Bottom', 'flip', 'View from the bottom, mirrored (B)']], 'top', (id) => { panel.setSide(id); ws.renderBar(); });
  const ws = new Workspace({
    colors: () => app.canvasColors('board'),
    id: 'gerber', label: 'Gerber', icon: 'gerber', title: 'Gerber: generate the fab files, view them as the board house will, compare them and download the zip',
    grid: mm(0.5), home: { x0: -10e6, y0: -10e6, x1: 110e6, y1: 90e6 },
    toolbar: [...panel.toolbar(), spacer(), panel.sideSeg],
    hint: 'Generate makes the fab files and shows them read back; Open fab files… views any zip or Gerbers; Compare with… checks them against a reference set, layer by layer.',
    tools: [sel, meas],
    side,
    draw: (ctx, v, C) => panel.viewer.draw(ctx, v, C),
    onRefresh: () => panel.refresh(),
    status: () => panel.status(),
  });
  ws.panel = panel;
  panel.attach(ws);
  panel.refresh();
  return ws;
}

function library(app) {
  // the Library tab's controller lives on the app, so what's open survives switching Projects (#111)
  const lt = (app.libraryTab ||= new LibraryTab(app));
  const page = lt.page, sym = lt.sym, fpe = lt.fpe;
  if (!['part', 'symbol', 'footprint', 'connect'].includes(app.libMode)) app.libMode = 'part';
  const cur = () => lt.editor;
  const part = (cls, kids) => h('div', { class: `lib-mode ${cls}` }, ...kids.map((k) => k || h('span', { class: 'sep-h' })));
  // left: the Library browser; right: the open editor's cards, in a fixed pane (#112)
  const browser = lt.buildSide(), symCards = sym.buildSide(), fpCards = fpe.buildSide();
  const propsPane = h('aside', { class: 'lib-props-pane', 'aria-label': 'Properties' });
  symCards.mountIn(propsPane); fpCards.mountIn(propsPane);
  const bar = (ed, cards) => h('div', { class: 'lib-mode-bar' }, ...ed.toolbar(), ...(cards ? [sep(), ...cards.buttons()] : []));
  const conn = lt.connect;
  const pageBar = bar(page), symBar = bar(sym, symCards), fpBar = bar(fpe, fpCards), connBar = bar(conn);
  const symTools = part('tool-set', sym.tools()), fpTools = part('tool-set', fpe.tools());
  let ws;
  lt.onMode = () => {
    const m = app.libMode;
    pageBar.hidden = m !== 'part'; symBar.hidden = m !== 'symbol'; fpBar.hidden = m !== 'footprint'; connBar.hidden = m !== 'connect';
    symTools.hidden = m !== 'symbol'; fpTools.hidden = m !== 'footprint';
    symCards.setVisible(m === 'symbol'); fpCards.setVisible(m === 'footprint');
    page.el.hidden = m !== 'part'; conn.el.hidden = m !== 'connect';
    propsPane.hidden = m !== 'symbol' && m !== 'footprint';
    if (ws) {
      ws.editor = cur();
      ws.view.canvas.style.cursor = '';
      ws.refresh(); ws.recolor();
      sym._updateStrip?.(); fpe._updateStrip?.(); // only the shown editor's context strip shows
      fpe.model3d?.sync();
      page.refresh(); conn.refresh();
    }
  };
  ws = new Workspace({
    colors: () => app.canvasColors(app.libMode === 'footprint' ? 'board' : 'schematic'), // the Footprint editor uses the Board theme
    draw: (ctx, view, C) => cur().draw(ctx, view, C),
    onRefresh: () => { cur().refresh(); lt.refresh(); },
    id: 'library', label: 'Library', icon: 'library', title: 'Library: your Libraries, with their Parts, Symbols and Footprints',
    grid: SCH_GRID, home: { x0: -20e6, y0: -15e6, x1: 20e6, y1: 15e6 },
    toolbar: [pageBar, symBar, fpBar, connBar],
    hint: '',
    tools: [symTools, fpTools],
    side: '', // the cards float over the canvas
    chips: () => cur().chips(),
    status: () => cur().status(),
  });
  sym.attach(ws);
  fpe.attach(ws);
  ws.view.canvas.after(page.el, conn.el); // the Part page and the Connect view cover the canvas
  page.host = lt;
  page.strip.mount(ws.view.el); // the selected card's actions float over the Part page
  lt.ws = ws;
  ws.view.onContextMenu = (e) => cur().contextMenu?.(e); // right-click: the shown editor's menu
  ws.el.querySelector('.ws-main').prepend(browser);
  // the editor tabs over the middle pane (the page tab, then each open Symbol and Footprint)
  const center = h('div', { class: 'lib-center' });
  ws.view.el.replaceWith(center);
  center.append(lt.tabBar(), ws.view.el);
  center.after(propsPane);
  addResizer(browser, { side: 'left', key: 'library-browser', min: 220, max: 520 });
  // the Library to show: one this Project uses (its own, e.g. an import's, before Built-in), else
  // the one open before, else the first of the user's
  const used = (app.project?.libraries || []).filter((id) => !isBuiltinLibrary(id) && app.libraries.some((l) => l.id === id));
  if (used.length && !used.includes(lt.libId)) lt.libId = used.at(-1);
  if (!lt.libId || !lt.lib) lt.libId = app.libraries[0]?.id || 'builtin';
  lt.setMode();
  return ws;
}

export function buildWorkspaces(app) {
  return [schematic(app), board(app), gerber(app), library(app)];
}
