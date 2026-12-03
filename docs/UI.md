# UI guide

ElectroCAD's look and feel follows jonsole's DabbleCAD fork ([ADR-0007](adr/0007-look-and-feel-follows-the-dabblecad-fork.md)). The Schematic and Board editors are laid out like the fork's **Laser** workspace:

![DabbleCAD fork, Laser workspace (reference)](images/dabblecad-laser-reference.png)

## Ported from the fork

Copy these rather than restyle them, and keep the attribution in `NOTICE`:

- **Design tokens and theming:** the `:root` and `:root[data-theme='light']` custom properties (`--bg`, `--panel`, `--panel-2`, `--panel-3`, `--border`, `--text`, `--muted`, `--accent`, `--accent-soft`, `--danger`, `--select`, `--shadow`), with `data-theme` on `<html>`. Dark is the default.
- **Type:** 13px/1.4 system UI stack (Segoe UI, system-ui…), with `ui-monospace` for coordinates and numbers.
- **Components:**
  - `.btn` variants (`-primary`, `-outline`, `-danger`, `-ghost`, `.active`), `.segmented`, `.mode-group` and `.sep`;
  - `.input` and `.select`, `.menu`, `.modal` (every dialog moves by dragging its title bar, which stays in the window, #120, and resizes by the grip in its bottom-right corner, #121; the pickers remember their size), `.field`/`.row`, `.toast`, `.kbd` and `.mode-banner`;
  - the scrollbars.
- **DOM helper and icons:** the `h()` element builder, `button()`, `popupMenu()`, the dialogs, `toast()`, and the inline 24×24 stroke-icon table. ElectroCAD-specific icons are added to the same table in the same stroke style.
- **Shell pieces:** the top bar, workspace tabs (`.workspace-bar`, `.ws-tab`), the toolbar, and the boot splash.

## Screen layout

Projects live in the **Project store** and autosave (ADR-0011). The save state next to the project name reads "Saving…" or "All changes saved".
- **Logo:** opens **Your projects**.
- **File menu:** New project (Ctrl+N), Your projects…, Open file… (Ctrl+O, imports an `.ecad` into the store), Save as file… (Ctrl+Shift+S; a download in the browser). Ctrl+S saves to the store at once.
- **Import and Export** are only for KiCad and Eagle files.

### Your projects (home screen)

This is a full-window page over the app, ported from the fork's "Your designs" dashboard (`.dashboard`, `.dash-head`, `.dash-grid`, `.dash-card`).
- **Header:** the logo, then **Open file…**, **Projects folder** (desktop only) and **Back to project**.
- **Body:** a "Your projects" title and a card grid:
  - first, a dashed **Create new project** card;
  - then one card per Project, newest first, each with a 4:3 thumbnail, the name, the edited time ("5 min ago") and "12 components · 2-layer";
  - the open Project's card is outlined in accent.
- **Card actions:** clicking a card opens it. Its ⋯ menu has Open, Duplicate, Rename, Save as file… and Delete (with confirmation).
- **Keyboard:** cards are focusable and Enter opens them.

```
┌ Top bar (48) ─ logo · name · commit │ project name · save state ──── File · Import · Export │ theme · help · about · settings ┐
├ Workspace tabs (36) ─ Schematic · Board · Gerber · Library ───────────────────────────────────────────────────────────┤
├ Toolbar (44) ─ file/edit actions │ undo/redo │ copy/paste/delete │ workspace actions … ───── Routing mode [Shove|Walk|Free] ┤
├ Hint bar (40) ─ "Nothing selected. Pick a tool on the left…" / active tool options (width, via, layer) ──────────────────┤
│ Tools │ rulers                                                         │ Side panel (344): collapsible ▾ SECTIONS     │
│ (46)  │ canvas                                                         │                                               │
│       │                                              [X 12.70 Y 5.08 mm] │                                               │
├ Bottom bar ─ chips (Sheets in Schematic, Copper layers in Board) ───────────────────── status: "12 components · 2-layer · grid 50 mil" ┤
```

| Area | Schematic | Board |
|---|---|---|
| **Tool palette** (left, icon buttons, active = accent) | Select, Wire, Net label, Global label, Power, No-connect, Text, Measure | Select, Route, Rip up, Via, Zone, Outline, Text, Measure |
| **Toolbar** | Undo/redo, paste, the cards (Parts, Grid, Sheets, Netlist, ERC), Print; selection actions (rotate, mirror, Fields, duplicate, copy, delete) are on the **context strip** | Undo/redo, the cards, Grid, Update from Schematic, Board setup, DRC, plus the **Routing mode** `.mode-group` (Shove / Walkaround / Free, as icons) and 2D / 3D (icons); tool options and selection actions are on the **context strip** |
| **Right side panel** | **Part picker**, modelled on the fork's 3D Design shape panel (see below) | Collapsible uppercase sections like the Laser workspace's LAYERS / LASER: LAYERS (rows with a coloured chip, name, visibility, active), PROPERTIES, NET CLASSES, DRC |
| **Inspector** | Floating card at the top-right of the canvas, like the 3D Design inspector ("Box" card). It shows the selected Component's Reference designator, Value, MPN, Footprint and fields, and hides when nothing is selected | PROPERTIES section: the same Component fields, including **Footprint**, plus position, rotation, side and lock. A Footprint change from either inspector swaps the Footprint in place on the Board at once (ADR-0008) |
| **Bottom chips** (like the Laser workspace's colour palette) | One chip per Sheet; click to switch | One chip per Copper layer (and silk/mask); click to set the active layer |
| **Coordinate pill** | Bottom-left of the canvas, monospace, as in the Laser workspace | Same |
| **Mode banner** | Shows tool hints with `kbd` keys, e.g. "Wire: click to bend · Esc to finish" | e.g. "Routing: V via · / posture · Backspace undo segment" |

## Parts card, floating and docked panels

The schematic has no fixed side panel (ported from DabbleCAD's dockable panels, `feature/parts-panel`):

- **Parts** (a labelled button on the toolbar) opens the part picker as a floating **Parts** card. It sits at the top right, and the other cards start to its left.
  - Its close button or the Parts button closes it.
  - Whether it is open is remembered.
  - Dropping a tile back on the card cancels the placement.
- **No fixed side panels.** The Board's are now the **Layers** card (copper stack, layer rows, active layer) and the **Properties** card (selected footprint or outline shape, and the Outline's state). The Net classes and DRC cards come with #24 and #25.
  - The Library's are the **Libraries**, **Part** and **Properties** cards in Symbol mode, and the **Footprints**, **Footprint** and **Properties** cards in Footprint mode. The Symbol | Footprint switch shows that mode's cards and their toolbar buttons.
  - Each card has an icon button on its editor's toolbar, lit while open; whether it is open is remembered.
- **One title bar** on every card, as DabbleCAD's panels:
  - a 16 px accent icon, the title in semibold (with a muted detail such as "· Sheet 1" or "· 3 nets"), any action buttons, then the close **×** on the right;
  - the inspector's close × deselects.
- **Every card** (Parts, inspector, Grid, Sheets, Netlist, ERC, Layers, Properties, Libraries…) floats over the canvas.
  - Drag a card by its header to move it.
  - Drag it to the left or right edge of the canvas, or onto a docked column, and drop it on the highlighted strip to **dock** it. The column sits beside the canvas, which makes room.
  - Docked cards stack top to bottom, in the order dropped. Drag one out by its header (after 6 px of movement).
  - Columns resize from their inner edge; double-click the edge for the default width.
  - Double-click a card's header to send it back to its usual place.
  - Where each card is, and each column's width, is remembered per browser.
- **Hint bar** (context help): the line of help under the toolbar is off by default. Settings → "Show the hint bar (context help) under the toolbar" turns it on.
- **Narrow windows:** below 1500 px wide, labelled toolbar buttons show only their icons, except Parts. Toolbars never squash their buttons.

## Text when zoomed out (Schematic)

Zoomed out, Schematic text doesn't vanish early: it is drawn smaller and smaller, then below 3.6 px as a box over where its ink would be (`schematic/render.js`, `fillText`), in the text's colour. Each box is as opaque as the share of it the glyphs would cover, measured once per string and font style, so a page of pin names reads as grey bars as dark as the text would look. Below 0.4 px nothing is drawn. This is only on screen: print and PDF or SVG export always draw the text, with their minimum sizes as before.

## Schematic Part picker

The Schematic's right-hand panel works like the fork's **3D Design shape panel**, with Parts in place of shapes:

![DabbleCAD fork, 3D Design shape panel (reference)](images/dabblecad-3d-reference.png)

- **Sheets, Netlist and ERC** are not in the picker: they are a group of icon-only buttons on the toolbar, after Fields. Each opens a floating card over the canvas; a lit button means its card is open.
- **View button** next to the category select, like Explorer's View menu: **Icons** (the tile grid), **Small icons** (a small thumbnail with the name beside it, two columns), **List** (one row each) and **Details** (a table of Name, Category, Value, Units and Fp, sorted by clicking a heading). Every view drags, clicks and drops the same way.
- **Tree** (the same menu): **Group by category** (the default), **Group by manufacturer** or **No groups**. Each group has a header with a chevron and a count; clicking it folds or unfolds the group. While searching, every group with a match is open. Manufacturers come from the Library (Generic for parts everyone makes); like the category, they stay in the Library and aren't copied into Projects. The view, grouping and folded groups are remembered in this browser.
- **Category select** (`.side-filter`): All, Passives, Semiconductors, Connectors, ICs, Power, then one entry per user Library ("My parts").
- **Search** (`.side-search`): matches Part name, keywords and Value. It searches all categories when "All" is chosen.
- **Wildcards in every search** (#128): the part picker, the Library tab, the footprint and symbol pickers, the wizard's footprints, the Other… and board footprint searches, Board setup's net filter and the ERC filter all read a query the same way (`core/search.js`). Words are separated by spaces and every word must match, ignoring case. A plain word matches anywhere (`0805`). A word with `*` (any characters) or `?` (one character) matches a whole word of the name: `74HC*` finds 74HC595 but not SN74HC00, `R?` finds R1 but not R10, `LQFP-??_*` finds the 48- and 64-pin LQFPs. Each box's tooltip says so. (In the ERC filter a plain word still means "starts with".)
- **Tile grid** (`.shape-grid` / `.shape-tile`, 3 columns): each tile is a thumbnail of the Part's Symbol (Unit A) drawn from its graphics, with the Part name underneath. Thumbnails show just the Symbol's shape (pin names and numbers are unreadable at tile size). Hovering highlights it in accent; a multi-Unit Part shows a `×5` Unit count badge at the top right.
- **Placing:**
  - **Drag a tile onto the Sheet:** a ghost of the Symbol follows the cursor, snapped to the 50 mil grid. R rotates and X mirrors while dragging, releasing places it, and Esc or dropping outside the canvas cancels.
  - **Click a tile, then click on the Sheet:** places it. You stay in place mode for more copies until Esc.
  - **Enter or Space on a focused tile:** drops it in the middle of the view.
  - **Every drop:** creates a Component with the next free Reference designator and the Part's default Value, as one undo step.
  - **Multi-Unit Parts** (#10, ADR-0005), e.g. an LM324: each click places one Unit. The next click offers the next unplaced Unit of an existing Component of that Part (gaps first, on any Sheet), then Unit A of a new Component once all are down. A strip at the top of the canvas shows the Component's Units: placed ones are struck through, the next one is lit, and "New U2" starts a new Component. Click a letter to place a different Unit. The ghost and the hint show what the next click places (`U1B`).
  - **Unit tags** after a Reference are the Unit's own name when it's a short label, unique in the Part: A, B… for built-in Parts, and Eagle's gate names (P, J, -1…) for imported ones. Otherwise they're A, B… by position. Power-only Units (every Pin a power input) don't count: a Part with one ordinary Unit and a power Unit shows a bare Reference on the ordinary one (`IC9`, not `IC9A`), and the power Unit keeps its tag (`IC9P`) (#62).
  - **Units in the inspector:** a Unit select swaps a placed Symbol to any Unit not placed elsewhere (gate swap), and a note lists the Units not placed yet. Deleting one Unit keeps the Component; deleting its last Unit removes it. All Units share the Component's one Footprint.
  - **Multi-Unit Parts:** dropping one again offers the next unplaced Unit of the last Component (U1B…) before starting a new Component.
- **Footprint row** (under the tiles, above the footer): hovering a tile, or the last tile clicked or dragged, shows the Part's Footprint variants as chips, such as `0402 · 0603 · 0805 · 1206 · THT`, with a small pad preview on hover. The chosen chip applies to the next drop and is remembered per Part. The default is the one chosen last for that Part in this session, otherwise the Part's first variant (0805 for chip parts). Chips are in size order; package parts show their package (`SOIC-14`, `DIP-14`, `SOT-223`). "Other…" opens a footprint search that can choose any Footprint. It becomes a new variant of the Project's copy of the Part, with its Pins going to the same Pad numbers as the first variant's (else to Pads named like them).
- **Footer** (`.side-foot`): **Import** (KiCad/Eagle libraries) and **New part** (opens the Library tab with an empty Part).

### Starter Library

Generated by `library/footprints.js` and `library/starter.js` (#12); no third-party library is bundled. Footprints use IPC-7351 nominal land patterns and KiCad's names, so exports and imports line up.

| Category | Parts | Footprints |
| --- | --- | --- |
| Passives | Resistor, Capacitor, Capacitor (polarised), Inductor | 0402, 0603, 0805, 1206 and a THT one (axial, disc, radial) |
| Semiconductors | LED, Diode, NPN (BC847), PNP (BC857), N-MOSFET (2N7002) | chip sizes + THT (LED 5 mm, DO-41); SOT-23 |
| Connectors | Conn_01x01–01x10, Conn_02x02–02x10 | 2.54 mm pin headers |
| ICs | LM324 (4+1 Units), LM358 (2+1), NE555, 74HC00 (4+1) | SOIC and DIP |
| Power | AMS1117-3.3 | SOT-223 (tab = pin 2) |

"Other…" also offers every built-in footprint (#113), which the Built-in library lists by kind of package:
- **Chips:** R, C and L from 0201 to 2512 (C up to 1812); LED and diode chips 0402–1206.
- **Tantalum and electrolytic:** tantalum EIA A–D (3216-18 to 7343-31); SMD electrolytics 4×5.4 to 8×10.2.
- **SMD diodes:** SOD-523, SOD-323, SOD-123, SMA, SMB, SMC, MiniMELF, MELF.
- **Transistors and regulators:** SOT-23, SOT-23-5/6, SOT-323, SOT-353, SOT-363, SOT-89, SOT-223, TO-252 (DPAK), TO-263 (D²PAK).
- **SMD ICs:** SOIC-8/14/16, SOIC-16W to 28W, MSOP-8/10, TSSOP-8 to 28, SSOP-20/28, QFN-16 to 64, DFN-8, TQFP-32/44, LQFP-48/64/100/144.
- **ICs (through-hole):** DIP-4 to 28 (7.62 mm rows), DIP-24 to 48 (15.24 mm), DIP-64 (22.86 mm); shrink DIP at 1.778 mm pitch, SDIP-24 (7.62 mm), 28/30/32 (10.16 mm), 42/52/56 (15.24 mm), 64 (19.05 mm).
- **Through-hole:** axial DIN0204/0207/0309/0411, DO-35, DO-41, radial electrolytics D4–D12.5, ceramic discs, 3 and 5 mm LEDs, TO-92, TO-220.
- **Connectors:** pin headers 1×1–1×40 and 2×2–2×40, JST PH and XH (2–8 pins), screw terminals at 5.08 and 3.5 mm (2–4 pins).
- **Crystals and switches:** HC-49/U, SMD 3225, 6 mm tactile switches (through-hole and SMD).
- **Board-only:** mounting holes M2–M4, fiducials.

Each has a generated 3D model, a body outline on the fab layer and silkscreen (#117): the body's outline broken 0.2 mm clear of the pads (lines between a chip's pads, a QFP's corners, a circle round a radial part; a DIP's box between its rows with the notch at pin 1), and a pin 1 dot on ICs, transistors and polarised parts (diodes, LEDs, electrolytic and tantalum capacitors). The 0201 and 0402 chips have none, as there's no room.

## Drawing Wires

The Wire tool (W) draws orthogonal runs with one corner between clicks.
- **The corner follows the direction you're already going:**
  - after a vertical run, the next run starts vertical, and after a horizontal run it starts horizontal;
  - the first run continues an existing Wire it starts from, or leaves straight out of the Pin it starts on.
- **If that would run through another Pin,** the corner goes the other way.
- **`/`** flips the corner for the rest of the Wire.

**Showing connections** (Settings → Schematic display; app settings, not per Project):
- **Connected Pins** (option, **off** by default): a Pin with a Wire on its tip, or touching another Pin, draws in the Wire colour.
- **Bare Pins** (option, on by default): a Pin with nothing on it gets a small open circle at its tip.
- **Junctions:** a dot where Wires really connect (a T-join, or three or more ends).
- **Crossings** (option, on by default): where a horizontal and a vertical Wire cross without connecting, the horizontal one draws a small semicircle **hop** over the other.

**Text** (Sheet setup → Text, kept with the Project; #79): schematic text (pin names and numbers, References and Values, labels, sheet text, the title block) is drawn in the operating system's sans font, or in ElectroCAD's **vector font**: the same single-stroke glyphs as the board's silk and the silk Gerber (`core/strokefont.js`), sized and spaced as Eagle's. New projects use the system font; Eagle imports use the vector font (and Eagle's metrics on the board, below).
- In the vector font a text **size** is the full height of a capital, pen included, as in Eagle. Capitals are 0.915 of it between stroke centres and the pen 0.1. Like Eagle's, the font is proportional: most characters advance 0.922 of the size, the narrow ones less (i, l, t and comma about two thirds, r five sixths, the full stop half), and its capital I is a plain stroke (#83). These are Eagle's own metrics, measured from a board house's Gerbers and from boxes a designer drew round parts of pin names, so imported layouts line up.
- Field placement, labels and selection measure text in the chosen style, so they always fit what's drawn.
- **Overbars** (#63): `~{…}` in a pin name, label, field or text draws a bar over the text inside: `~{RESET}`, `IS/~{RD}`. Screen and print draw the bar; the markup itself isn't shown. On the board, pad labels show the name without the bar.
- **Pin marks and what a pin shows** (#63): a pin's Properties in the Symbol editor have **Mark** (None, Inverted: a bubble at the body; Clock: a wedge inside it; Inverted clock) and **Shows** (Name and number, Name only, Number only, Neither). With several pins selected, both set all of them. A Unit's own pin name / number switches still hide them all.
- **Pin text per Unit:** the Symbol editor's **Pin text** row sets a Unit's pin name size, pin number size and the gap between a pin's inner end and its name (empty means the default: about 1 mm text, 0.6 mm gap). Eagle imports use Eagle's 1.524 mm (60 mil) names, 1.905 mm in from the pin.

## Busses

- **Bus (Shift+W)** in the tool palette draws a Bus like a Wire (click corners, double-click or click an existing Bus to finish), thicker and in the theme's **Bus** colour (#64). A run joined to an existing Bus takes its name. A new Bus with no name is selected and its Properties open on **Name**.
- **The name lists its members**, as in Eagle: names and ranges separated by commas, `D[0..7]` for D0 to D7 (either way round), `A,B,~{WR}`, or both. Eagle's alias is read too: in `ATBUS:A[0..31],RESET`, ATBUS names the bus and the members are A0 to A31 and RESET. So is KiCad's `{SDA SCL}`. Properties list the members it gives. Renaming changes every segment of the Bus and its labels.
- **Bus entries are Wires** ending on the Bus (often a short 45° stub). A Bus connects nothing itself: nets cross it by name, as in Eagle and KiCad. A Wire end on a Bus doesn't join a Wire that happens to cross the Bus at that point.
- **Bus labels:** the Net label or Global label tool clicked on a named Bus puts down a label showing the Bus's name. It names no net, moves with the Bus and goes when the Bus is deleted.
- **Editing:** Busses select, box-select, move (taking their entries' ends and labels along), copy, paste and delete like Wires, and print.
- **ERC** warns about a Bus with no name, and about a net entering a Bus whose name doesn't list it (e.g. `CLK enters bus D[0..7], which doesn't list it`).

## Labels, Power symbols and Sheets

- **Net label (L)**, **Global label (Ctrl+L)**, **Power symbol (P)** and **Ground (G)** are tools in the left palette. A ghost follows the cursor; R turns it. Clicking a Pin, a Wire (end or middle) or a grid point opens a name box there; Enter places, Esc cancels. Ground goes down at once as GND, and a Power symbol goes down at once with the last power net used (+5V the first time). Double-click a power symbol's name to pick another net: a drop-down under the name box lists every power net (+3V3, +5V, VCC… and any the Project uses, so a voltage typed once is offered on every power symbol), narrowing as you type; arrow keys and Enter or a click choose. The next Power symbol then uses that net. The inspector has the same list as a Power net select, plus a box for a new net. (Not a `<datalist>`: browsers hide datalist choices that don't match the text already in the box.) A name with spaces is refused in the box, like a bad Reference.
- The name box offers the net names already in the Project. After a Net label the next one offers the name with its number bumped (D0 → D1).
- Text stays readable: Net and Global labels turned 180° or 270° read left-to-right or bottom-to-top, sitting on the other side of their point. Power symbols turn freely with upright text.
- **Look** (#81) is separate from what a label joins. **Text** writes the name on the wire, above it (beside it when vertical), with a short tick; **Flag** puts it in a pointed box. A Net label is text and a Global label a flag unless you choose otherwise: the label tools' strip has **Look: Text | Flag** for the next labels. A global text label still joins on every sheet, and a local flag only on its own. The colour still says which: global labels in the Global label colour.
- **Sheet references** (#76): a Global label can show the other sheets its net is on after its name, e.g. `D_A8 [2,5]`. They come from the Netlist, so they change as the net spreads to more sheets or leaves one. **Click a number** to go to that sheet: the net's labels there are selected and zoomed to. Sheet setup → Text has the default for every Global label (**Show sheet references on global labels**, on for new projects); the inspector's **Sheet references** can show or hide them on one label. They print too.
- Labels select, move, copy, rotate and delete with everything else. A label sitting on a Wire that moves goes with it. Double-click a label to rename it. The inspector edits the name, whether it joins on this sheet only or every sheet, its look, its text size (1.27 mm by default) and its rotation.
- Names match regardless of case (ADR-0013): `+3v3` and `+3V3` are one Net. Typing a name that differs from an existing Net only by case stores the existing spelling and says so in a toast. Mixed spellings from an import are kept on the labels; the Net shows the most used one, and ERC (#11) warns about them.
- Net names: Power symbol beats Global label beats Net label beats the generated `Net-(R1-Pad2)`. Local labels named alike on two Sheets are two Nets, shown as `Sheet 1/EN` and `Sheet 2/EN`. Two different names on one Net are kept for ERC (#11).
- **Sheets** are flat. The bottom bar has a chip per Sheet (click to switch, double-click to rename) and a + to add one after the current Sheet. The Sheets icon on the toolbar opens a card listing them with rename, move up/down and delete (the last Sheet stays). Each is one undo step; deleting a Sheet takes its parts with it and says so in a toast.

## Markup, title block and sheet sizes

- **Markup tools** in the palette, after No-connect. Markup never connects to Wires or Pins. Points snap to half a grid (25 mil).
  - **Text (T):** click and type; Enter finishes, Shift+Enter starts a new line. Double-click a note to edit its raw text.
  - **Line (I):** click points; double-click or Enter finishes.
  - **Rectangle (B):** click two corners. It starts dashed, for boxing a section.
  - **Circle (C):** click the centre, then the edge.
  - **Arc (A):** click the start, a point on the arc, then the end.
- **Editing:** markup selects, moves, copies, rotates (R; text turns between 0° and 90°), deletes and box-selects with everything else.
- **Resize handles:** select one shape (not text) to show its handles. Each handle snaps to half a grid.
  - Rectangle: square handles on the corners and sides; dragging past the opposite side flips the rectangle.
  - Circle: four handles that set the radius.
  - Arc: its two ends, plus a round handle in the middle. Moving an end keeps the arc's shape; the middle handle bends it.
  - Line: one handle per point. A two-point line also has a round handle in the middle that moves it square to itself.
  - The pointer changes over a handle. One drag is one undo step.
- **Inspector:**
  - text: content, size, alignment, rotation, bold, italic;
  - lines and shapes: solid, dashed or dotted, arrows at either end of a line, and a light fill for rectangles and circles.
- **Colour:** markup uses the theme's **Notes and markup** colour.
- **Text variables:** `${TITLE}`, `${COMPANY}`, `${AUTHOR}`, `${REV}`, `${DATE}`, `${COMMENT}`, `${SHEET_NAME}`, `${SHEET_NUMBER}`, `${SHEET_COUNT}` and `${PROJECT}` are drawn filled in. The raw text is what you edit, and an unknown variable is left as typed.
- **Title block:** the bottom-right corner of every Sheet shows the title (the Project name when empty), the Sheet name, "Sheet n of N", company, revision, date, author and comment, in the theme's sheet-edge colour.
- **Sheet setup** opens with the gear on a sheet's row in the Sheets card, by double-clicking the title block, or from **Sheet setup…** in the right-click menu on empty canvas. It sets:
  - that Sheet's paper size (A4, A3, A2, Letter, Tabloid) and orientation; the canvas frame and Home follow it, and Print uses it;
  - that Sheet's grid, Alt grid and origin (X and Y in mm from the paper's top-left corner, with Reset);
  - the Project's text font (every sheet): system or vector (see Text, above), and whether Global labels show sheet references;
  - the Project's title block fields.

## Print and export

**Print** (toolbar, or Ctrl+P) opens a dialog with a live preview of the first page:

- **Sheets:** all of them, or one.
- **Colours:** ElectroCAD Light (the default), Classic paper, or black and white. They don't follow the editor's theme.
- **Text:** the **vector font** (letters are strokes), or **searchable text** in Helvetica that a PDF reader can find and copy. Starts at the Project's own text font.
- **Export PDF:** the chosen Sheets in one file, each page at its Sheet's paper size, with a border and the title block. With searchable text, characters Helvetica can't show become `?`, except Ω, which is written "Ohm". Open the PDF in any viewer to print it.
- **Export SVG:** one Sheet per file, at its paper size in millimetres.

Output is drawn by the editor's own drawing code through vector back ends (`print/vector.js`), so it matches the screen. Editor-only marks (unconnected pin rings, ERC markers, selection) are left out.

## No-connects and ERC

- **No-connect (Q)** in the tool palette: click a Pin tip to mark it as left open on purpose (a cross in the theme's No-connect colour); click a marker to remove it. Markers move, copy and delete with their part, and can be selected and deleted on their own.
- **ERC** (the check icon in the toolbar's card group) opens a floating card that is **live**: it reruns after every change while open. The header counts errors and warnings ("2 errors · 1 warning", or "No problems").
- **Filter bar** under the header: **Errors**, **Warnings** and **Info** chips, each with its count, show or hide that kind (all on by default); a search box (`Part or net, e.g. U1 or VCC`) keeps the rows that involve a part or net whose name starts with what is typed, regardless of case (`r1` finds R1 and R10, `u1a` finds U1A, `vc` finds VCC). Esc in the box clears it. The canvas markers follow the filter.
- **Rows** come errors first (a red dot), then warnings (an amber diamond), then Info (a blue ring: pins marked no-connect, for review), with the Sheet's name when there are several Sheets. Clicking a row switches to its Sheet, zooms to it and rings it on the canvas. While the card is open every problem on the Sheet has a small marker.
- **Fixes:** a row with a fix has a button, e.g. **Rename to GND** for mixed spellings. It applies the fix as one undo step.
- **Rules** (`core/erc.js`, a pure function of the Project):

| Rule | Severity |
| --- | --- |
| A Pin isn't connected and isn't marked no-connect | error |
| Two outputs drive one Net | error |
| A power input has nothing supplying its Net (a Power symbol counts as the supply) | error |
| One Net has two different names | error |
| A Pin has no matching Pad on the Component's Footprint | error |
| A multi-Unit part's power Unit isn't placed | error (other Units: warning) |
| One name in mixed case (`GND`/`gnd`, ADR-0013) | warning, with a Rename fix |
| A Net reaches a single Pin | warning |
| A no-connect marker on a connected Pin, or on no Pin | warning |
| A Component has no Footprint | warning |
| Fields that couldn't find a free spot | warning |
| A Pin marked no-connect | info |

## Selecting and moving

- **Selecting:** click to select, Shift-click to add or remove an item, and drag on an empty canvas to box-select. Dragging **left to right** takes only items fully inside the box (solid outline); **right to left** takes anything the box touches (dashed outline). Ctrl+A selects all.
- **Overlapping items** (#78): a line, shape or wire drawn over a part's body is picked before the part when you click on its stroke; elsewhere in the body, the part is picked; at one of the part's pins, the part comes first. **Click again on the same spot** to step to the next item under the cursor (on release, so pressing and dragging still moves what's selected). Right-click and double-click (Properties) use the same order.
- **Moving:** drag a selected item to move the whole selection, with a live preview. Arrow keys nudge by one grid step, or ten with Shift. Every move is one undo step.
- **Wires follow what moves and stay square:**
  - a Wire whose both ends move goes with them;
  - a Wire with one moving end stretches. If its far end is a plain corner, the corner slides along so an L stays an L; otherwise the original run stays on its line, so T-joins onto it stay connected, and a new corner reaches the moved end;
  - a Wire T-joined onto a Wire that moves goes along with it.
  - a dragged Wire whose end sits on a Pin of a part that isn't moving stays on the Pin: a short run (with a corner if needed) joins them.
- **Connectivity never changes when you move things.**
- **Tidying on release:** when you release a drag (and after nudging, moving from the inspector or drawing a Wire), the Wires are tidied in the same undo step:
  - straight runs that meet end to end are joined, unless a Pin, a third Wire or a Wire passing through connects there;
  - runs lying on top of each other on the same line become one, so no segment is left hidden under another;
  - zero-length runs and duplicates are removed.
  This never changes connectivity.
- **Copy, paste, duplicate:** Ctrl+C, Ctrl+V (pastes under the cursor) and Ctrl+D (a copy four grid steps away). Pasted Components get the next free Reference designators and keep their Value, Footprint and Field style. Wires between copied parts come along.

## Editing fields on the canvas

- **Double-click to edit:** double-click a Reference designator or Value on the canvas and an edit box opens over the text, with the text selected.
  - **Enter**, or clicking away, saves as one undo step. **Esc** cancels.
  - A Reference that is taken, empty or has spaces is refused: Enter shows a red tip and keeps the box open; clicking away drops the edit with a short message.
  - The Value is edited as typed, even when the Field style shows it differently (for example RKM `4k7`).
  - With one-line styles ("R1 10k"), the half you double-click decides which field you edit.
- **Single click** on a field selects its part.

## Schematic inspector

The inspector is a floating card at the top right of the canvas, like the fork's 3D Design inspector. It stacks above the Netlist panel when both are open, and hides when nothing is selected.

Selecting something never leaves the inspector over it or over the mouse. If the card would cover them, it slides to the first free corner of the canvas (top left, bottom right, bottom left) until the selection changes; the view doesn't move. Picking the card up by its header puts it back. It also never hides what you just added. When a part you place, or something you paste or duplicate, would land under the inspector or another open card, the view pans the least distance that clears it, keeping it on screen.

- **One part selected:**
  - the title shows the Reference designator and the Part name;
  - **Reference** must be unique, with no spaces; a clash is refused with an inline message;
  - **Value**;
  - **Footprint:** *The part's footprints* (its variants) first, then *Other footprints (pins go to the same pad numbers)*;
  - **Field style:** "Project default" or any style;
  - **X / Y** in mm, snapped to the grid, with Wires following;
  - **Rotation** and **Mirror**;
  - collapsible **Ordering** (manufacturer and MPN) and **Custom fields** (add, edit, remove).
- **Several items selected:** the count, the selected references, a shared **Field style**, and Rotate, Mirror and Delete.
- **Editing:** every change is one undo step, and the card follows undo and redo.

### Moving and sizing the cards

The inspector, Sheets and Netlist cards start docked in a column at the top right, like DabbleCAD's inspector. Each card moves on its own: drag its header to float it anywhere over the canvas, and drag its bottom-right corner to resize it (width 250–520 px). A floating card comes to the front when touched, stays fully inside the canvas, and its place and size are remembered in this browser. Double-click an empty part of a card's header to dock it again. As in DabbleCAD, the inspector's header has icon buttons for the selection: Rotate, Mirror (parts only), Duplicate and Delete.

The Part picker draws each part on the Schematic colour theme's paper colour, so a tile looks like the part on the sheet.

## Field styles

- **Where styles are chosen:**
  - **Picker footer:** a **Field style** select sets the Project default. New Components use it, and so do existing Components that have no style of their own.
  - **Inspector:** selecting Components and picking a style there applies it to just those Components. "Project default" clears the override.
- **Managing styles:** Settings → Field styles has the same duplicate, edit, import and export flow as Colour themes.
  - The editor has a placement list you can reorder for horizontal and for vertical Symbols, checkboxes for which fields show, text size, bold, italic and gap, and the Value format.
  - A live preview shows a few parts in a crowded group.
- **Placing fields:** they move automatically as you work. Dragging a field (press on its text, not the part) moves just that field and pins it, snapped to a quarter grid, one undo step per drag. In a one-line style the half you grab comes out on its own.
  - A pinned field keeps its place relative to its part when the part moves, rotates or mirrors; the text stays upright. Other fields keep clear of it.
  - While its part is selected, a pinned field shows a small pin glyph and a faint dashed line to the part. The inspector says how many fields were moved by hand.
  - **Re-apply style** (in the Fields menu, the inspector and the right-click menu) unpins the selected parts' fields so the style places them again.
- **Right-click menu** (as in DabbleCAD): a right-click that doesn't pan opens Copy, Paste, Duplicate, Delete, Rotate, Mirror and Re-apply style for what's under the cursor, or Paste, Select all and Fit on empty canvas. Right-drag still pans.
- **Crowded spots:** a field that can't find a free spot gets a small amber triangle, a note in the hint bar, and an ERC warning ("R7 fields overlap C3").

## Highlighting the selection

Selected things look the same in every editor: Schematic parts, wires, labels, no-connects and markup; Board footprints and outline shapes; Symbol editor pins and graphics. **Settings → Highlight selected things with** picks the style:

- **Glow** (default): a soft halo in the selection colour around the things' own lines, bodies and text.
- **Colour:** the selected things are drawn in the selection colour. Symbol bodies keep their fill.
- **Box:** a dashed box around each selected thing.
- **Fade the rest:** everything else fades towards the background, so the selection stands out.
- **Brighten** (as in Eagle): the selected things are redrawn in their own colours, more saturated and lighter, the same on dark and light canvases. Greys can't be saturated, so they only get lighter. Symbol bodies keep their fill.

The colour is the **Selection** colour of each Colour theme (Settings → Colours), so the Schematic and the Board can differ. Resize handles, the snap mark and a pinned field's tether are drawn on top whatever the style. The future cross-probing (#18) and net highlighting will use the same styles.

## Grids, origin and snapping

The Schematic, Board and Library editors work the same way here.

- **Two grids.** Each editor has a main grid and an **Alt grid**.
  - Hold **Alt** while drawing, moving or resizing to snap to the Alt grid. The canvas shows the Alt grid while Alt is held, and the status bar says "(Alt)".
  - **The Grid button** (a grid icon, lit while open) on each editor's toolbar opens the **Grid card**, a floating card like Sheets, Netlist and ERC. It holds:
    - Grid and Alt grid: type any size with its unit (`0.1mm`, `7mil`, `0.05in`, `25um`; a bare number is in the unit of the step it replaces), Enter to apply, Esc to put it back, or pick one from the list behind the arrow; 0.001 to 100 mm. A swap button (two arrows) on their right exchanges them in one undo step;
    - the origin's X and Y in mm, with a button to pick it on the canvas (the Origin tool) and a Reset button;
    - on the Schematic, the settings of the **current sheet**, whose name is shown in the card's header. Each sheet has its own grid and origin, which are also in its Sheet setup dialog (the gear on its row in the Sheets card);
    - in the Library, only the grids and the pick button: there the origin is the Symbol's anchor.
  - Defaults:
    - Schematic: 50 mil, Alt 25 mil, for each new sheet. Markup snaps to half the grid.
    - Board: 0.5 mm, Alt 0.1 mm.
    - Library: 50 mil, Alt 25 mil. Pins snap to the grid and graphics to half of it.
  - The Schematic and Board grids are saved in the Project. The Library's are a per-browser preference.
  - Arrow keys nudge by one main-grid step.
- **Origin tool (O)** in each palette.
  - Schematic (per sheet) and Board: click to move the grid origin. The grid lines, rulers and the coordinate pill then measure from it. **Reset** in the Grid card puts it back; the card and the Sheet setup dialog also take X and Y in mm.
  - Library: the origin is the Symbol's anchor (where it is placed from). Clicking a point shifts the whole Part, every Unit, so that point becomes the anchor. The drawing stays where it is on screen and the origin mark moves.
  - The origin snaps onto handles like everything else.
  - The origin is marked by a cross with a small ring in every workspace, drawn over the content in the theme's **Origin mark** colour.
- **Snapping to objects.** While drawing, moving or resizing, a point that comes near another object's snap point jumps onto it, and a diamond marks the spot. Snap points are:
  - handles (corners, ends and arc mid-points);
  - on the Schematic: Pin ends, Wire ends, labels and no-connects;
  - in the Library: Pin tips;
  - on the Board: Pads, once Footprints arrive (#16 and #17);
  - the origin.

  A moved selection snaps by its handle nearest the pointer. Otherwise points go to the grid.
- **Settings → Snap to objects within:** how close the pointer must be, in screen pixels: Off, or 5–30 px (default 10).

## Board: layer stack and Outline

The Board tab (#15) edits the board's layer stack and its Outline. Footprints, Tracks and Zones come with their tickets.

- **LAYERS section.**
  - At the top: a **2 layers | 4 layers** segmented control and a board-thickness select (0.8–2.0 mm).
  - Going back to 2 layers is refused, with a toast, while Tracks, Zones or drawings are on In1.Cu or In2.Cu.
  - One row per layer, using KiCad names: copper (F.Cu, In1.Cu, In2.Cu, B.Cu), then silk, mask, paste, courtyard and fab for each side, then Edge.Cuts.
  - Each row has a coloured chip, the layer's name, and an eye button that shows or hides the layer.
  - Click a row to make that layer the **active layer**. The active layer is always shown.
  - **Show all** and **Only active** set every layer's visibility at once.
  - Layer colours come from the Board colour theme (Settings → Colours).
  - Visibility is remembered per browser.
- **Bottom chips:** the copper layers and Edge; click one to make it the active layer.
- **Outline tools** (on the palette, below the routing tools). Picking one makes Edge.Cuts the active layer. Everything snaps to the 0.5 mm grid.
  - **B, Outline rectangle:** click two corners. **Mitre** in the Track style toolbar cuts the corners of new rectangles (#109): Straight cuts them across (stored as eight lines), Round rounds them (stored as four lines and four arcs), 0 leaves them square. The drawing-layer Rectangle follows Mitre too; a cut or rounded one is stored as a polygon.
  - **P, Outline polygon:** click each corner. **A** makes the next side an arc: click a point it passes through, then where it ends. **Backspace** removes the last corner. Clicking the first corner closes the polygon; a ring marks it under the cursor.
  - **C, Circle:** click the centre, then the edge. Use it for a round board or a mounting hole.
  - The shape follows the cursor as a dashed preview. **Esc** cancels it, and a second Esc returns to Select.
- **Board text and graphics** (#66; on the palette under the Outline tools). They draw on the **drawing layer** chosen in their strip: any silk, fab, courtyard, mask or paste layer, or copper. Top silk to start; the choice is remembered.
  - **T, Text:** type the text and its size in the strip, then click to place it (centred on the click). Keep clicking to place more. Text uses the board's text font (Board setup → Text) and is mirrored on the bottom layers, as it reads from the back.
  - **I, Line:** click points; double-click or **Enter** finishes, **Backspace** takes back a point.
  - **Rectangle** and **Circle:** two clicks. **Width** in the strip sets the pen (the layer's default to start: 0.15 mm on silk); **Filled** fills them.
  - **Selecting:** click a drawing (on a shown layer) to select it; drawings are picked before the footprints under them. Drag to move it, or use the arrow keys. A line, rectangle or circle shows the usual resize handles.
    - **R** / **Shift+R** turn the selection about its middle; **F** flips it to the other side (F.SilkS ↔ B.SilkS, mirrored); **Del** deletes.
    - The strip and PROPERTIES change the layer, the text, its size and angle, the pen width and the fill.
  - **On copper** a drawing has no net: Zones pour round it, routing keeps clear of it, and DRC checks other copper's clearance to it (named "board text "REV A"" and so on). It goes in the copper Gerber with the NonConductor function.
  - Every drawing goes into its layer's Gerber (silk, mask, paste and copper), drawn from the same geometry as the board view.
- **M, Measure:** click two points. A label shows the distance and dx/dy in mm.
- **Select (V):**
  - Click an outline shape to select it; Shift-click adds to the selection. A new rectangle or polygon starts with all its pieces selected; click one to pick it out.
  - **Resize handles** appear on a single selected shape, the same handles as schematic markup, snapping to 0.5 mm. The Outline stays closed:
    - moving an end also moves the neighbouring end that meets it;
    - a straight side's round middle handle moves the side square to itself. A rounded corner next to it moves with it unchanged, and the side beyond the corner stretches. Dragging a rounded rectangle's side therefore resizes it and keeps the corners round.
  - Drag to move the selection, or nudge it 0.5 mm with the arrow keys.
  - **Del** deletes it.
  - PROPERTIES shows the selected shape: width and height for a rectangle, diameter for a circle, end points for a line or arc.
- **Outline state** is always shown at the bottom of PROPERTIES:
  - when closed: "Outline closed · 50 × 40 mm · 1 cut-out";
  - when not: a red note saying where it is open. Each loose end gets a red ring on the canvas.
  - A loop inside another loop is a **cut-out**, and the board is shaded inside its loops, leaving cut-outs clear.
- **Home** fits the board once there is an Outline.
- Each tab keeps its own pan and zoom.

## Forward annotation (Update Board from Schematic)

**Update from Schematic** on the Board toolbar, or **F8** from any tab, opens a dialog (#16). It lists what the Schematic changes on the Board:
- **Footprints:** parts to add, with their Value and Footprint, and parts no longer on the Schematic, which are removed.
- **References and values:** renamed References and changed Values.
- **Nets:**
  - new nets, with their pads;
  - nets that are gone;
  - **renamed** nets, matched by the pads they share; tracks, vias, zones and net classes follow the new name;
  - pads that joined or left a net.
- **Warnings:** placed parts without a Footprint, which stay off the Board until one is chosen.

**Apply** updates the Board in one undo step; **Cancel** leaves it as it is. Running it again straight away says "The Board is up to date with the Schematic."

- **Where new Footprints go:** in rows to the right of the Outline (at the origin when there is none), sorted by Reference, 2 mm apart, on the grid.
- **What the Board shows:**
  - Footprints show their pads in copper colours (through-hole pads with the drill), the courtyard dashed, the Reference on silk above and the Value on fab below.
  - Zoomed in, each pad shows its number and net. An unnamed net shows as its pad, e.g. `R1-2`.
  - Copper is drawn as it's stacked, a layer at a time from the bottom up (B.Cu, In2.Cu, In1.Cu, F.Cu): each layer's zones, then its pads, then its tracks and copper drawings. So a back track never covers a front pad. Through-hole pads and vias, on every layer, go over all of it.
  - This text (Reference, Value, pad numbers and nets) is drawn over the copper: tracks, vias and the track being routed never hide it.
  - The Board draws References, Values and pad nets from what it was last told. A Schematic edit reaches the Board when you apply the update.
  - Footprint swaps are not in the list: they apply straight away (ADR-0008).
- **Snapping:** pad centres are snap targets.

## Placing Footprints and the Ratsnest

#17 covers moving Footprints on the Board, the inspector in PROPERTIES, live Footprint swaps and the Ratsnest.

- **Board-only footprints** (#74): mounting holes, fiducials, logos, test coupons… with no part on the Schematic.
  - **Place footprint** (tool palette, under Zone) opens a search of the footprint libraries (the built-in one has `MountingHole_2.2mm_M2` to `M4`, plain or `_Pad` with a copper ring, and `Fiducial_1mm`, `Fiducial_1.5mm`); click where it goes. Its Reference is suggested from the footprint (H, FID, LOGO, TP, then the next free number) and is unique across the Schematic's parts and the Board.
  - **Properties:** Reference, Value, a **net for each pad** (e.g. a plated mounting hole on GND: zones connect to it with thermals, the ratsnest and DRC treat it like any pad), and **In BOM** (off by default: mounting holes, fiducials and logos aren't bought). Position, rotation, side, lock and its text as for any footprint.
  - **Update from Schematic** leaves them alone. Delete removes them (the Schematic's footprints still come and go with the Schematic). DRC checks them (clearance, courtyard, rings, edge) and they're in the fab output.

- **Select and move.**
  - Click a Footprint to select it; Shift-click adds to the selection. Front-side Footprints are picked first, or back-side ones while a B.* layer is active.
  - Drag to move: the Footprint's origin lands on the grid (hold Alt for the Alt grid). Arrow keys nudge.
  - A selected Footprint's courtyard is outlined in the selection colour, dashed when it is locked.
- **Reference and Value text** (#65). Drag a Footprint's Reference or Value on the board to move just that text (the Footprint is selected and stays put); it snaps to the grid. The moved text belongs to this placement and is kept in the Footprint's frame, so it moves, turns and flips with it. PROPERTIES → **Reference and Value text** has, for each: **Show**, size (mm), layer (silk or fab, on the Footprint's side), angle, and **Reset** (back to where the Footprint draws it). The silk Gerbers use the same placement. A locked Footprint's text doesn't move.
- **Keys** (also on the toolbar):
  - **R** turns the selection 90° (Shift+R the other way). Several Footprints turn about the middle of their origins.
  - **F** flips to the other side. The Footprint mirrors left-right, its pads move to B.Cu / B.Paste / B.Mask, and its silk text reads mirrored.
  - **L** locks or unlocks. A locked Footprint can't be moved, turned or flipped; a toast says so.
  - **Del** doesn't delete Footprints: they come from the Schematic.
- **PROPERTIES** for one Footprint:
  - **Reference**, **Value** and **MPN** edit the Component, so the Schematic changes too, and the Board's record with it.
  - **Footprint**: the Part's variants first, then any other. A swap applies at once and keeps position, rotation and side (ADR-0008). The same happens from the Schematic inspector's Footprint select. Pad nets follow the variant's Connect table, and the pin numbers on the Schematic change to the new Pads (ADR-0017).
  - **X**, **Y** (from the grid origin), **Rotation** (any angle, to 0.01°), **Side** and **Locked**.
  - Each change is one undo step.
- **Ratsnest.**
  - A thin line in the theme's Ratsnest colour for each unrouted connection: a minimum spanning tree per net over its pads and the copper already joining them.
  - It follows a drag live, and changes straight away after a swap or a flip.
  - Zone fills are copper too: a pad reached by a fill (solidly or through its thermal spokes), a via inside one, or a track ending in one joins it. A ground or power plane connects everything dropped onto it, and DRC's Unrouted check agrees. It updates when a refill lands.
  - The status bar counts the unrouted connections.

## Cross-probing and split view

Selecting something in one editor highlights the same thing in the other (#18). The other editor uses the same style as selections (Settings → Highlight) in its theme's **Highlight** colour.

- **What links to what:**
  - A part (Symbol) highlights its Footprint, and a Footprint highlights its Symbol, switching to the Sheet it is on.
  - A Wire or label highlights its Net's pads (and its tracks, vias and zones once they exist).
  - A pad's Net highlights its Wires and labels.
- **Selecting a whole Net:**
  - On the Schematic, double-clicking a Wire (or a ground symbol) selects its whole Net on that Sheet. Double-clicking other labels still renames them.
  - On the Board, double-clicking a pad selects its Net and highlights all its pads.
  - A toast names the Net and counts its pins or pads.
- **Split view** (the **Split** button at the right of the workspace tabs) shows the Schematic and the Board side by side.
  - Clicking in a pane makes it the active one (accent frame), and keys and undo go there.
  - The other pane scrolls to bring the cross-probed item into view, zooming out only if it doesn't fit.
  - With one view, switching tabs shows the highlight, scrolled into view.
  - The choice is remembered.
- Clearing the selection clears the highlight.

## Component origins and locking

Every placed part on the Schematic, and every footprint on the Board, marks its origin with a small **+** when it can move, or a small **×** when it is locked. The mark is a fixed size on screen, and on the Board it's in the footprint side's silk colour, over the copper.
- **What greys out:** when everything selected is locked, the actions that would move it are greyed out. That covers rotate, the step and angle, flip and mirror on the context strip; the same right-click menu items; and the position, rotation, side and mirror fields in Properties. Lock/Unlock, Delete and Properties stay available. With a mix of locked and unlocked parts, the actions stay on and apply to the unlocked ones.
- **Board:** **L** locks a footprint, or use Lock on its context strip or right-click menu. A locked footprint doesn't move, rotate or flip.
- **Schematic:** Lock is on the selection's context strip and right-click menu. There's no key, because L is the Net label tool. A locked part doesn't move, rotate or mirror; its wires stay put, and a toast says when some of a selection stayed put. Saved as `locked` on the symbol.

## Properties

Everywhere (the Schematic, the Board and both Library editors), an item's **Properties** card opens only when you ask for it:
- **In the symbol and footprint editors** (#123) the card follows the selection: selecting a pin, pad or graphic shows it, selecting nothing hides it, and closing it by hand keeps it closed until you select something else.
- **Opening it:** every selection's context strip ends with a **Properties** button, which is always there because double-click does something else in places. You can also double-click the item (a part, footprint, track, via, zone, outline shape, pin, pad or graphic), or right-click it and choose **Properties…**. The button shows lit while the card is open, and clicking it again closes it.
- **A wire's Properties** (or a whole net's, after double-clicking a wire) show:
  - the net it carries and where the name comes from: its labels, or an automatic name from its first pin;
  - the net class the Board routes it with, which you can change here (Board setup → Net classes defines them);
  - every pin on the net, and the sheets it reaches;
  - **Select the whole net**;
  - the selected wire's ends and length, or the total length of several wires.
- **Closing it:** it belongs to the selection it was opened for, so selecting something else, or clearing the selection, closes it. Its × closes it as well.
- **Double-click exceptions:** on the Schematic, double-clicking a Reference or Value still edits it in place, a net label is renamed in place, a text note is edited in place, and a wire selects its net.
- **Select net:** on the Board, a pad's net is selected from its right-click menu (**Select net …**).
- **Right-click menus:** the Board and the Library editors now have one, like the Schematic. On an item it offers Properties… and the item's actions (rotate, flip, lock, select the connection or net, delete); on empty board it offers Fit, Update from Schematic, Board setup and Run DRC.
- **Show on Board / Show on Schematic:** right-click a part on the Schematic for **Show on Board**, or a footprint on the Board for **Show on Schematic**. It switches to the other view (or focuses its pane in Split view), selects the same component there (on its sheet) and zooms to it. On a wire, track, via, zone or pad, the menu offers the same for the net (**Show the net on Board / on Schematic**). When the other side doesn't have it yet, a message says so (e.g. Update from Schematic first).
- **Not in Properties:** board information isn't a property. Whether the Outline is closed, with its size, shows at the bottom of the Layers card and in the status bar. The Footprint editor's **New pads** settings are on the Pad tool's context strip.

## Density

**Settings → Density** (#109): Comfortable (the default), Compact or Very compact, remembered.
- **What shrinks:** padding, margins and gaps (`--d`: 1, 0.7, 0.45) and control heights and widths (`--dh`: 1, 0.88, 0.78, less, so they stay easy to hit).
- **What stays its size:** text, icons, borders and fixed-size graphics (grips, dots, swatches, thumbnails, drag markers).
- **Comfortable** is exactly the layout as it was.

The canvases re-fit to the room they get.

## Context strips

A small toolbar over the canvas (`ui/contextStrip.js`) shows the options for the tool in use or the actions for what is selected. The main toolbar keeps only what always applies: undo and redo, paste, the cards, the grid, and the workspace's own commands. Delete, rotate, flip, lock, mirror and Fields are off it now.
- **Board:**
  - **Track style** (#109, always shown, whatever the tool; icons and fields only, no titles, to keep it short): the eight **bend** styles, the **width** for new tracks (a track-width icon and the box), **Mitre** (Straight or Round as icons of the corner they make, then the length) and the **Optimise** toggle. Every icon's tooltip names it. The bend style governs routing and track edits in Shove and Walkaround; Mitre also cuts new rectangles' corners.
  - **Route** (X): the via layer pair, on 4-layer boards (the Route strip's only option of its own).
  - **Rectangle** (B): how the corners will come out (from Mitre).
  - **Polygon** (P): straight or arc for the next side, and undo corner.
  - **Zone** (Z): the layer, and the new zone's net (from the first corner, none, or a chosen net). **Close** appears once there are three corners.
  - **Footprints selected:**
    - Rotate anticlockwise and clockwise by the **step** (90°, 45°, 30°, 15°, 10°, 5° or 1°, remembered; R and Shift+R use it too).
    - The exact **angle** (one footprint).
    - **Flip**, **Lock** or Unlock, and Properties.
  - **Tracks or vias selected:** width, layer, via drill and diameter, **Connection** (U) and delete.
  - **Zone selected:** net, layer, priority, Thermal or Solid pads, and delete.
  - **Outline shapes selected:** delete.
- **Schematic:**
  - **Placing a part:** rotate, mirror, and stop.
  - **Label, power and ground tools:** rotate.
  - **A selection:** rotate, mirror and **Fields** (parts), duplicate, copy, delete.
- **Library** (Symbol and Footprint editors): the selection's turn (pins or pads), delete and Properties; the Pad tool's **New pads** (shape, size, SMD or through-hole, drill). Pad shapes include **Chamfered (octagon)** (#70): a rectangle with its corners cut by **Chamfer** (a fraction of the shorter side; 0.293 makes a square a regular octagon, Eagle's octagon pads). A through-hole pad's Properties also have **Inner size** (#82): its diameter on the inner copper layers, where it is round (0: as on top and bottom).

The strip rebuilds only when its context changes, so a field being typed in keeps its focus. Clicks on it don't reach the canvas.

**One kind of toolbar** (#109): every toolbar is a `Toolbar` (`ui/contextStrip.js`; the context strip is one too, `ContextStrip`). It is a grip and then a body of items. The grip is drawn the same everywhere: three small dots pressed into the toolbar at its leading end, 6 px wide with 4 px before the contents, side by side across the top when the toolbar stands vertically. How a toolbar is framed depends on where it is docked (flat in a bar, a panel over the canvas), never on the toolbar itself.

**Moving and docking a toolbar** (#109, K3): every toolbar can be moved:
- the workspace's main toolbar, cut into toolbars at its separators (undo and redo, the cards, the workspace's commands, and on its right the routing mode, 2D / 3D, Print and so on);
- the tool palette;
- the context strip, Track style and Route.

Each starts where it always was. Drag the grip at its left (or top) end (three bars) to move it.
- **Docked:** drop it near an edge of the canvas (the edge lights up) and it docks there. The toolbars docked at one edge sit side by side, in the order they were dropped; on the left and right edges they stand up vertically.
- **In the main toolbar or the tool column:** drop it on the workspace's main toolbar (its left part, or its right part past the gap between them) or on the tool column at the left. A marker shows where it goes; it joins them, drawn flat (vertical in the tool column). The tool column goes when nothing is in it; then the canvas's very left edge (12 px) is where it takes a dropped toolbar. Nothing reflows while a toolbar is dragged: the tool column and the main toolbar keep their sizes until it's dropped. Drag it along the row to reorder, or drag it off onto the canvas to tear it off. When the row gets too long it wraps onto another row, the right-hand group (such as the routing mode) staying on the right.
- **Floating:** drop it anywhere else and it floats there, kept inside the canvas.
- **Remembered:** each toolbar's place (dock and order, or position) is remembered per editor. Double-clicking the grip sends it back to its first place, the toolbars that start there with it back in their first order. On the canvas that is docked at the top: the context strip first, then Track style, then Route. The app's title bar (File, Import, Export and the settings) stays where it is.

## Routing and editing tracks

How copper is created and edited on the Board, as agreed in **#96** (modelled on Eagle, borrowing from KiCad where Eagle is weak). Rule numbers (R, E, X) refer to that spec, and the smoke tests check them.

### The mode rule

The **routing mode** (the Shove / Walkaround / Free group at the right of the Board toolbar; remembered) governs editing as well as routing:
- **Free:** geometry stretches and moves at any angle, as in Eagle. Other nets' copper is ignored; collisions show red.
- **Shove / Walkaround:** geometry that has to change shape is redrawn with the **current bend style** (Bend in the Track style toolbar). Shove pushes other nets' tracks and vias aside; Walkaround stops an edit at the last position that keeps clearance.
- Pads, copper drawings and **locked** copper (Locked, in a track's or via's Properties) never move.

### Route tool (X)

- **R1 Start:** click a pad on the active copper layer (a through-hole pad is on every layer; pick the layer in Layers or with the bottom chips). Or start on copper that already carries a net (#87, #89): a via (on every layer), a track end on the active layer, or a point along a track (a T-junction; the track is split there on commit). Or click an **airwire** (#90): the route starts at its nearer end, switching the active layer to that end's if it's only on another layer (a toast says so), and the far end is ringed as the target. The route takes the copper's net. A route started from a track end sets off the way that track was going.
- **R2 Corners:** a click fixes the leg to the pointer. Points snap to the grid (the Alt grid while Alt is held), or within the snap distance onto pad centres, via centres and the route's net's track ends. Freehand isn't snapped.
- **R3 Bend styles:** see Routing options. **Right-click** (always, with the Route tool) goes to the next style, **Shift+right-click** to the previous. **/** swaps to the mirrored style and holds it for the leg in progress. After a click, the next leg sets off the way the track was going (along its last segment, or an arc's tangent) where the style allows, as schematic wires do; otherwise the style's own order applies.
- **R4 Width:** the Track style toolbar's Width box. A route starts at its net class's width; changing it mid-route applies to the leg in progress and later legs (fixed legs keep theirs, so a route can mix widths). With no route in progress it sets the next route's width (empty: the net class's). DRC's width rule still checks it.
- **R5 Square at pads:** with 45° styles a track never leaves or enters a pad at 45°: its first run out of the start pad, and its last run into a pad of its net under the pointer, go straight along the pad's axes, bending a track width beyond the pad's edge (**/** chooses which axis it leaves along). Walkaround keeps the rule.
- **R6 Layers:** **V** fixes the leg to the pointer, drops a **through via** there (ADR-0015) and carries on from it on the other layer of the **layer pair**; the active layer follows. On a 4-layer board the Route strip adds **V switches: A ↔ B** to choose the pair. Vias take their size from the net class. The middle button pans.
- **R7 Finish:** a click on copper of the net (a pad, a via, a track end or a point along a track; what a click would finish on is ringed) commits the route, and the tool waits for the next start. **Double-click** or **Enter** ends the route at its last fixed corner, also staying in the tool.
- **R8 Esc:** while routing, ends the route (its fixed corners kept, the leg to the pointer dropped) and stays in Route. With no route in progress, Esc goes to Select.
- **R9 Undo:** while routing, **Ctrl+Z**, **Backspace** and the toolbar's Undo take back the last leg (a freehand stretch whole), or the last via and back to the layer before, down to the route's start, and routing carries on; redo waits until the route is done. A committed route, with anything it shoved, is one undo step.
- **R10 Live feedback:** the airwires update as you route, counting the proposed track, its vias and anything it pushes; a faint band shows the clearance the track must keep; in Free mode segments too close to another net turn red and the copper they hit is outlined red. Clearance is the larger of the two nets' classes (`core/collision.js`, shared with DRC).

### Routing options

A strip at the top of the canvas while the Route tool is active (remembered per browser):
- **Bend** (#91): Eagle's wire-bend styles as icons:
  - **0** horizontal then vertical, **1** horizontal then 45°, **2** straight at any angle, **3** 45° then horizontal, **4** vertical then horizontal ("horizontal" for 1 and 3 is the way's longer axis); / swaps 0 ↔ 4 and 1 ↔ 3.
  - **5** arc then horizontal, **6** horizontal then arc (#94): a quarter circle of radius min(|dx|, |dy|) tangent to a straight run, committed as an arc track; / swaps 5 ↔ 6.
  - **7** freehand (#92): the track follows the pointer's path, off the grid and at any angle, simplified as you go (points within a quarter of the track width of the line are dropped); moving back along it takes it back; a click fixes the stroke so far. In Walkaround it stops at the first obstacle.
- **Width** (mm): R4.
- **Mitre** (mm) and **Straight | Round** (#95): Straight (Eagle's negative mitre) cuts every bend of 90° or sharper back by that length and joins it at 45°; Round (Eagle's positive mitre) makes every bend an arc of that radius tangent to both segments. It shrinks where a segment is too short (at most half of one); 0 for none. Freehand strokes are only chamfered; arc ends are left as they are.
- **V switches** (4-layer boards): R6.
- **Optimise** (#104, T1–T8, Eagle's optimizing): an icon toggle (lit while on) in the Track style toolbar (#109), saved with the board (on by default; a board without the setting counts as on; changing it is an undo step). While it's on, every copper edit (a route, a drag, a footprint or group move, rotate or flip, rip-up, delete, a width or layer change) tidies the tracks it touched, in the same undo step: at a **free join** (two track ends meeting on a layer with no other track, no via and no pad there), two segments of one net, layer and width merge when they run on in a straight line (T3), fold back on themselves (T5: the spike goes) or are arcs of one circle turning the same way (T6); zero-length segments go (T4). Locked tracks are never touched (T7). **Optimise tracks** (the right-click menu: on empty canvas for every track, on selected tracks for those) does it now to the selected tracks, or every track with none selected, as one undo step whatever the toggle says (T8).

### Routing modes in detail

- **Shove** (the default, #29, #108, `core/shove.js`, as KiCad's interactive router): the track goes where you draw it and pushes other nets' tracks aside to keep their clearance. Tracks are pushed as whole **lines**, one net's copper on one layer between two joints (a pad, a via, a junction of three or more ends, a change of width, or a free end), and a line's joints never move. Where a line runs too close to the pusher, that stretch goes round the pusher's **hull** (its outline grown by the clearance, with 45° corners) on the side the push travels, in 45° and 90° pieces, then is straightened where a cleaner 45° path is clear. A pushed line pushes the lines it now crowds in turn, the same way and never back into what pushed it, so a push ripples through a whole bundle: alongside it, driven into it head first, or by dragging a track, a corner, an end or a via into it with Select. A line never goes round a tied end of what pushes it (a pushing line's joints, or where a route or drag is tied on), only round a route's tip. A long drag pushes in short steps from where it started, so a track is never jumped over. It's worked out afresh from the board for every pointer position, so pushed tracks spring back as you pull away; nothing moves until the edit is done. Pads, copper drawings, locked copper and arc tracks never move: where a push would need them to, or would crowd the board edge, the route walks round instead and a drag stops at its last good position. A via pushed from more than one side moves to the nearest spot clear of everything that has pushed it. The shove cases (S1–S9) are drawn by `node tools/shove-gallery.mjs <dir> [--png]` and checked by `test/shove-cases.test.js`; `--brd <board.brd>` adds S10 cases from a real Eagle board.
  - **Vias** (#30): a via in the way moves clear in the nearest of the eight 45° directions, as little as it takes, its own net's track ends going with it. A via dropped mid-route (V), or placed with the Via tool in Shove mode, pushes other nets' copper aside on every layer.
- **Walkaround** (#22, `core/walkaround.js`): the tentative track goes round other nets' copper and keeps the outline's edge clearance, following their clearance contour at 45° or 90° and taking the shorter way round. With no way round, or with the pointer on another net's copper, it stops at the first obstacle: a red ✕ marks where, and a click fixes the track up to it. A finish on a pad needs a clear way to it. With a mitre set it gives obstacles a wider berth. The search is A* over a 45°/90° lattice anchored on the last corner.
- **Free:** tracks go where you draw them; collisions show red.

### Editing with Select (V)

- **E1 Picking:** a click picks copper first (vias, then the front-most track), then drawings, footprint text, footprints, the outline and zones. **Click again on the same spot** (nothing moved in between) to step to the next item under the pointer, wrapping round (#102). **Shift+click** adds or removes. **U** extends a track selection to the whole connection (stopping at pads). A selected track's net highlights on the Schematic (cross-probing).
- **E2 Drag a segment:** in **Free** it moves whole with the pointer and every segment of its net ending at either end stretches to follow (a straight piece joins it to a pad or via). In **Shove / Walkaround** it slides sideways, staying parallel; its neighbours keep their angles, lengthening or shortening to meet it, with a short jog where they can't (the end is on a pad, a via or a junction, or the neighbour runs the same way).
- **E3 Drag a corner** (two or more ends of one net meeting, a bend or a junction, with no pad or via there): it moves to the pointer and every segment meeting there follows: in **Free** each stays one straight segment; in **Shove / Walkaround** each is redrawn from its far end with the bend style.
- **E4 Drag a free end** (no other track, pad or via there): **Free** stretches it; **Shove / Walkaround** redraws it from its far end with the bend style. A click only selects; it never starts routing (to carry a track on, click its end with the Route tool).
- **Moving a via** (#106, V1–V5): press on a via and drag it (a click only selects it). The tracks on every layer that end on it follow by the mode rule (Free stretches them; Shove / Walkaround redraw each from its far end with the bend style); Shove pushes other nets' copper aside, Walkaround stops at the last spot that keeps clearance, Free shows clashes red. It snaps to the grid (Alt grid with Alt), or onto pad centres and track ends of its net. A locked via doesn't move. One undo step; Optimise tidies what it touched. A single selected via has **Via X** and **Via Y** in Properties (from the origin); the arrows nudge it.
- **E5 Arcs** (#93): dragging an arc by its middle changes its bulge (pulled flat, it becomes straight); arcs keep their shape when their ends move. An arc is drawn, hit-tested and cleared (router, DRC, zone fills) along its true curve and written to the Gerber as a G02/G03 arc; Properties says "an arc, radius …". Eagle's curved wires import as arcs.
- **E6 Tracks follow what they're joined to** (#100): moving, rotating or flipping a footprint (dragging, arrows, R, F) brings along the end of every track on its pads: in **Free** the track stretches, in **Shove / Walkaround** it's redrawn from its far end with the bend style, and Shove then pushes other nets' copper clear. A **locked** track stays put and its connection breaks (an airwire and a toast say so). In Walkaround a footprint move goes ahead even where a dragged-along track can't keep clearance: it shows red and DRC reports it.
- **E7 Box select:** drag on empty space. **Left to right** takes what lies wholly inside the box (solid outline); **right to left** takes anything it touches (dashed outline; a track only where its copper is touched). It takes footprints, tracks and vias, zones, drawings and outline shapes on shown layers; Shift adds.
- **E8 Moving a group:** press on anything selected and drag (or use the arrows) to move the whole selection, its tracks and vias with it; unselected track ends on moved copper or pads follow by E6. A plain click on one item of the group selects just that.
- **E9 Undo:** every edit, with whatever it pushes or drags along, is one undo step. Drags that would hit something that can't move stay at the last place they fitted.

### Rip up and delete

The **Rip up** tool (below Route) takes copper back to airwires; hovering lights what a click would take:
- **X1** click a **track**: that segment, and an airwire appears across the gap;
- **X2** click an **airwire**: the rest of that connection, the runs at both its ends, back to the pads;
- **X3** **Shift+click** a track: every track and via of its net;
- **X4** **drag a box**: every track and via in it (left to right: wholly inside; right to left: touching);
- **X5** click a **via**: the via with its runs on each side.
- **X6** Locked copper stays (a toast says so); each rip-up is one undo step.
- **X7** **Del** on a selection removes exactly the selection, the same result.

A **run** is copper joined end to end, stopping at pads and at junctions of three or more tracks.

### Vias and copper properties

- **Via tool** (palette): click to place a standalone through via; it takes the net of the track, via or pad it lands on, or none. In Shove mode it pushes other nets' copper aside.
- **Properties for selected copper:** the count, the net and its class, the length (along arcs too, with the radius for an arc); **Width** and **Layer** for tracks; **Via drill** and **Via diameter** for vias; **Locked**; a "Whole connection (U)" button and Delete.

### Keys and mouse

**Route tool**

| Input | Not routing | Routing |
|---|---|---|
| Click | Start a route (R1) | Fix a corner; on net copper, finish (R2, R7) |
| Double-click / Enter | — | End at the last corner (R7) |
| Right-click / Shift+right-click | Next / previous bend style | Next / previous bend style |
| / | — | Mirror the bend for this leg |
| V | — | Via and change layer (R6) |
| Backspace, Ctrl+Z | Board undo | Back one leg or via (R9) |
| Ctrl+Shift+Z | Board redo | Waits until the route is done |
| Esc | To Select | End the route, keep the fixed corners, stay in Route (R8) |
| Alt (held) | Alt grid | Alt grid |
| Middle-drag / wheel | Pan / zoom | Pan / zoom |

**Select tool**

| Input | Action |
|---|---|
| Click / click again | Select / step through overlapping items (E1) |
| Shift+click | Add or remove |
| Drag on an item | Move it by the mode rule (E2–E6, E8) |
| Drag on empty space | Box select (E7); Shift adds |
| Double-click | Properties |
| Right-click | Context menu for what's under the pointer |
| Del / Backspace | Delete the selection (X7) |
| Arrows | Nudge by the grid (E8) |
| U | Whole connection |
| R / Shift+R, F | Rotate, flip (footprints, drawings) |
| L | Lock or unlock footprints |
| Esc | Clear the selection |

**Rip up tool**

| Input | Action |
|---|---|
| Click a track | One segment (X1) |
| Click an airwire | The rest of that connection (X2) |
| Shift+click a track | The whole net (X3) |
| Click a via | The via and its runs (X5) |
| Drag | Box rip-up (X4) |
| Esc / right-click | To Select |

## Gerber tab: fab output

The **Gerber** tab makes the files a board house needs (#26).
- **Generate** waits for any zone refill in progress, then makes:
  - **Gerber RS-274X with X2 attributes**, one file per layer of the 2- or 4-layer stack: each copper layer, F/B mask, F/B paste, F/B silk and Edge.Cuts (`core/fab.js`, a pure function of the Project and its zone fills).
  - **Excellon** drill files for plated holes (vias and plated pads) and non-plated ones (pads with no copper).
- **File names and units** follow the Fab output settings in Board setup: Protel extensions (`.GTL`, `.GBL`, `.G1`/`.G2` inner, `.GTS`/`.GBS` mask, `.GTP`/`.GBP` paste, `.GTO`/`.GBO` silk, `.GKO` outline) or descriptive `-F_Cu.gbr` names; drills in mm or inches.
- **What goes into each layer:**
  - **Copper:** zone fills first, as hole-free regions. Each fill is cut into bands at its holes, so nothing needs clear polarity, which would also erase other copper. Then tracks (round apertures), vias on every copper layer, and pads. Circles, axis-aligned rectangles and ovals are flashed apertures; turned rectangles and rounded rectangles are regions, and turned ovals are strokes. X2 aperture functions are Conductor, ViaPad, SMDPad and ComponentPad.
  - **Mask:** an opening at each pad with mask, and at each non-plated hole, grown by 0.05 mm. Vias are tented unless a via's **Tented** box (in its Properties) is unticked, for a test point. The file's polarity is Negative.
  - **Paste:** SMD pads only.
  - **Silk:** footprint silk lines, shapes and text. Text uses ElectroCAD's own stroke font (`core/strokefont.js`), mirrored on B.SilkS, in the board's text font metrics (Board setup → Text, #79); the board view draws the same glyphs. Footprints without their own Reference text get it above the courtyard, as on screen.
  - **Edge.Cuts:** the outline (`Profile`).
- **Coordinates:** the Project's nanometres with +Y down become Gerber millimetres in 4.6 format, which is 1 nm per unit, with Y up. The flip happens only here (ADR-0003).
- **The panel** lists the files with their layers and sizes. **Download zip** saves them as `<project>-fab.zip`, a stored zip made by `core/zip.js`. **Checks** shows the DRC result at generation time and an open outline, and the list says when the board has changed since generation.
- **Zone clearance from holes:** zone fills also keep the clearance from non-plated holes.
- **BOM and pick-and-place** (#27, `core/assembly.js`), ticked in **Output** (off by default; for assembly):
  - **BOM** (`<project>-bom.csv`): one row per group of identical parts (same Part, Value, Footprint, MPN, manufacturer and custom fields): Quantity, References (sorted, R2 before R10), Value, Footprint, MPN, Manufacturer, Part, then a column per custom field (e.g. an Eagle import's supplier codes, #71). It lists every part on the Schematic, and the board-only footprints marked **In BOM** (#74).
  - **Pick-and-place** (`<project>-pnp.csv`): Designator, Value, Footprint, Mid X and Mid Y in mm, Rotation (degrees counter-clockwise, as seen from the top) and Side (Top or Bottom), for each footprint on the Board (board-only ones when In BOM), at its origin. X and Y are in the Gerbers' own coordinates (Y up, the same origin), so the placement lines up with the copper; an Eagle import's come out as Eagle's own positions.
  - Both go into the fab zip, and each can be saved on its own from the file list.

### Viewing and comparing fab files (#28)

The canvas shows fab files **read back by ElectroCAD's own Gerber and Excellon readers** (`core/gerber/`), not the Board, so what you see is what the board house receives.
- **Generate** shows the generated files. **Open fab files…** shows any fab zip or loose Gerber and drill files from another tool or a board house; **Showing** switches between the two.
- **Layers** lists each file with its layer, found from its X2 attributes or its name (Protel, Eagle and descriptive names): tick to show or hide, **Show all**, **Hide all**. A note icon means the reader skipped something (an image transform, incremental coordinates…); hover to see it.
- **Top / Bottom** (B) views from either side. Bottom mirrors the board and draws the bottom layers on top.
- **Measure** (M): click two points; the distance and dx, dy are in mm.
- **Checks**, for opened files: which layers a board house needs are missing (copper, mask, outline, drills), files whose layer isn't known, and what the reader noted. For generated files: DRC at generation, an open outline, and layers not generated.
- What the readers cover: apertures (circle, rectangle, obround, polygon, with holes), macros including Eagle's OC8 (variables, arithmetic, primitives 1, 4, 5, 6, 7, 20, 21), regions, arcs (multi and single quadrant), clear polarity, step and repeat, offsets, legacy G54/G70/G71, X2 attributes; Excellon in mm or inches, leading or trailing zeros, implied or explicit decimals, G85 and routed slots. Zips may be stored or deflated (`unzip`, with the platform's `DecompressionStream`).

**Compare with…** checks the generated files against a reference set, a zip or loose files: what a board house built from before, or another tool's output for the same board.
- The sets are lined up first: by the commonest shift between drill holes of the same size, so a few changed holes don't matter, or by the outline when there are no drills.
- Each layer pair is drawn at 25 µm and compared (`compareLayers`). Differences closer than 0.05 mm to the other set's copper aren't counted (arcs drawn as chords, octagons for circles). Outlines are compared as lines of one width.
- **Compare** lists each layer with its match, green at 99.9% or more, and says when one set lacks a layer (paste, often). Click a layer to see where they differ: red only ours, blue only theirs, grey both.
- Some layers always differ a little, and the panel says why: silk (each tool's own font, and References), zone fills (each tool's own thermal and clearance rules), and outlines (some tools also draw holes there).
- **Copy report** copies the comparison as text, with the alignment and each layer's areas, to paste into an issue.
- It runs in a worker (`gerber/compareWorker.js`); a 4-layer board takes a few seconds.

Checked against a real board: a 4-layer design imported from Eagle and compared with the files a board house built it from matches 100% on both outer copper layers, both masks and the drills, and 99.4–99.7% on the inner planes (pour details).

## Board setup: Fab presets, Design rules and Net classes

**Board setup** (Board toolbar; or **Board setup…** on the Gerber tab) has two tabs (#24). Every change is its own undo step and shows at once.
- **Design rules:**
  - **Fab preset:** pick a board house (Generic, JLCPCB, PCBWay, OSH Park; the board's layer count picks its 2- or 4-layer preset) and **Apply preset**. It copies the house's values into the Design rules and the Fab output settings (`core/presets.js`).
    - The values are the houses' standard-price capabilities, a little inside their minimums; a note under the picker gives the house's minimums.
    - The board keeps its own copy, so every rule stays editable. The preset name is shown for reference only, with "edited" and the changed rules once they differ (an edited rule has an accent border and a dot; its tooltip gives the preset's value).
    - A preset for the other layer count is flagged, with a button for the right one.
  - **Rules** (mm): clearance, track width, via drill, via diameter, minimum hole, annular ring, edge clearance. These are the **Default** net class.
  - **Clearance by object** (#68): the clearance between copper of different nets for each pair of objects: Track–Track, Track–Pad, Track–Via, Pad–Pad, Pad–Via, Via–Via (Eagle's Wire–Wire, Wire–Pad… distances). Zone fills and copper drawings count as tracks, SMD pads as pads. Empty (the default) uses the Clearance above. A pair that is set replaces the Default class's clearance for those objects; a Net class with a larger clearance still wins. DRC, the router and Zone fills all use them. Applying a fab preset clears them (its clearance is for every pair).
  - **Fab output:** Gerber file names (Protel extensions or descriptive) and drill file units, used by the Fab output (#26).
  - **Text** (#79): the metrics of footprint text on the board and in the silk Gerbers, kept with the Project. **ElectroCAD stroke** (the default): the size is the capital height, characters advance by the size, the pen is 0.15 of it. **Eagle vector** (Eagle imports use it): the size is the full height including the pen, capitals 0.915 of it, pen 0.1, proportional spacing (0.922 for most characters, less for i, l, t, r and punctuation), as Eagle's Gerbers have it.
- **Net classes:**
  - A table of classes: **Default** (the Design rules, read-only here), then each class's name, track width, clearance, via drill and via diameter (all editable), its net count and Delete. **Add net class** starts from the Design rules.
  - **Nets:** every net on the board with a class picker (filterable). A net is in one class at a time; deleting a class puts its nets back in Default.
  - New tracks take their net's class width and via size; the clearance between two nets is the larger of their classes'. Zones (and DRC, #25) use the same rules. The routing hint and a selected track's Properties name the class.
- The Gerber tab's **Fab preset** section shows the preset the rules came from.

## DRC

**DRC** (Board toolbar) checks the board against its Design rules and Net classes (#25). It first waits for any zone refill in progress, then lists the problems in the **DRC** card, errors first:
- **Clearance** (error): copper of different nets closer than the larger of their classes' clearance, or than the Clearance by object rule for that pair of objects (#68), when one is set. This covers pads, tracks, vias and zone fills, on each copper layer, using the collision engine. The message says which rule asked for it, e.g. `0.152 mm needed (track–via rule)` or `(Default)`.
- **Edge clearance** (error): copper nearer the board edge than the edge clearance, or off the board.
- **Track width** (error): a track narrower than its net class's width.
- **Annular ring** (error): a via or plated pad whose copper ring round the drill is under the annular ring (on a 4-layer board, a pad's inner-layer size counts too).
- **Hole size** (error): a drill under the minimum hole.
- **Courtyard overlap** (error): two footprints on the same side whose courtyards overlap. A courtyard an importer made up because the library had none (marked `generated`, #67; older Eagle imports made them, today's don't) is only a guess, so an overlap involving one is a **warning**, saying so, to check the parts themselves.
- **Board outline** (error): the Outline isn't closed.
- **Unrouted** (warning): each ratsnest connection still to route.
- **Schematic/Board mismatch** (warning): the Schematic has changes the Board hasn't had. Clicking it opens Update from Schematic.

Using the card:
- **Markers:** while the card is open, each problem has a marker on the board (red for errors, amber for warnings), and the copper it's about is outlined lightly in the same colour. The **Errors** and **Warnings** chips filter both the list and the markers.
- **Going to a problem:** click a row to zoom to it and select what it's about (tracks, vias, footprints, zones, or the net for an unrouted one). A hidden copper layer it's on is shown. **Hovering** a row previews the same highlight without moving the view.
- **What the highlight shows** (#80), over the board as it is (the rest isn't dimmed):
  - **Clearance:** both items' copper filled in the error colour (the track segment, the pad's shape, the via, the zone fill's edge); a translucent halo round one of them as wide as the clearance needed, so you see where it crosses the other; and the closest points joined by a short line labelled with the distance and what's needed (e.g. "0.143 mm · 0.152 mm needed").
  - **Edge clearance:** the item and the outline segment it's too near, with the gap and the edge clearance needed.
  - **Track width, annular ring, hole size:** the track, copper ring or drill, labelled with its size and what's needed.
  - **Courtyard overlap:** both courtyards dashed and the overlap filled.
  - **Unrouted:** the connection's airwire, thicker.
- **Approving a problem** (#69): the tick on a row approves it, as fine as it is, with an optional note (e.g. "built and tested"). Approved problems are hidden and don't count, neither in the card's header nor in the Gerber tab's "DRC at generation". An **N approved** chip shows them again, dimmed, with their note and **Unapprove**. Approvals are kept with the Board (saved, undone, shared). An approval belongs to the problem's items as they are: editing anything else keeps it, but moving, resizing or re-netting one of them (a track, via, zone, drawing or footprint) brings the problem back; deleting them drops it. Eagle's own approved errors can't be matched (Eagle keeps a hash of its own), so the import summary counts them and they show until approved here.
- **Staying current** (#85): once DRC has run, every edit re-checks the copper round what it changed straight away (the old and new place of each track, via, footprint, zone or copper drawing, as far round as the largest clearance), and the board-wide checks (courtyards, unrouted, outline) with it. Fix a problem and it leaves the list and the board at once; make one and it appears. Undo and redo re-check the same way.
  - Where a zone is refilling, the card says it is re-checking near the zones, and looks again when the fill arrives.
  - A change that reaches the whole board (rules, net classes, the outline, the layer stack, Update from Schematic) is re-checked by a full run.
  - After a pause in editing a full DRC runs in the background (a Web Worker) as a safety net and replaces the list. **Run again** (or the DRC button) still runs one at once.
- **Code:** DRC is a pure function, `runDrc(project, fills)` in `core/drc.js`.

## Zones

**Zone (Z)** draws a copper pour (#23):
- **Drawing:** click its corners on the active copper layer. Click the first corner, double-click or press Enter to close it. **Backspace** takes back a corner, **Esc** cancels.
- **Its Net:** the pad's or track's Net under the first corner, else GND if the board has one, else none. Change it in Properties.
- **Selecting:** click its edge, or inside it where nothing else is. Drag it to move it, drag a corner to reshape it, **Del** deletes it, the arrows nudge it. Drop a corner on another of its corners (they snap together) and they merge: an easy way to remove one. The same goes for polygons and polylines drawn on any layer, the Outline's polygons, and shapes in the Symbol and Footprint editors and schematic markup; a polygon keeps at least three corners.
- **Properties:**
  - Net and layer.
  - **Priority:** higher fills first and wins overlaps with other Nets' Zones; the lower one keeps its clearance from the higher one's fill.
  - **Clearance:** the gap kept from other Nets' copper. The Net classes' clearance applies when it is larger; 0 means the classes' alone.
  - **Pads: Thermal | Solid:** how the Zone's own Net's pads join it. Thermal leaves a gap round each pad, crossed by up to four spokes along the pad's axes (thermal gap and spoke width are settings). A spoke that would break clearance, or would end in nothing, is left out.
  - **Min width** (#82): copper narrower than this is left out of the fill, as if a pen that wide filled it, so slivers between clearances go. 0 (the default) keeps everything. Eagle imports use the polygon's width.
  - How the fill went: pieces, islands removed, thermal reliefs (and any pad with fewer than two spokes).
- **The fill** (`core/zones.js`, clipper-lib) is computed, not saved:
  - the outline, inside the board's Outline less the edge clearance;
  - less other Nets' tracks, vias and pads (and higher-priority Zones) by the clearance;
  - with same-Net pads joined;
  - with islands that touch none of the Zone's own Net's copper removed. A Zone with no Net keeps every piece.
- **Live refill:**
  - After every change, only the Zones whose area it touched refill, in Web Workers (`board/zoneWorker.js`, scheduled by `board/zoneFiller.js`), so the editor never waits. Each copper layer fills in a worker of its own, so the layers fill in parallel (#73); `node tools/bench-zones.js` times fills on real boards.
  - A result that a newer change has superseded is thrown away.
  - While a drag or a route is in progress, the Zones it touches keep showing their last fill (kept inside the zone's outline as it is now; a zone moved whole carries its fill with it); the new fill fades in after the drop (#105).
  - After an edit, a Zone being refilled keeps showing its old fill until the new one is ready, then crossfades to the new one quickly (about 150 ms): their coverage is blended (old × (1 − t) + new × t) before it's drawn, so where both fills are the zone stays at full strength and only what changed fades; edits don't flicker (#105).
  - `BoardEditor.whenZonesFilled()` resolves once every fill is up to date, for DRC and export.
- Zones draw under pads and tracks, back layers first, in the layer's colour at the theme's Zone fill opacity.

## Importing Eagle designs

**Import → Eagle schematic and board (.sch, .brd)…** takes Eagle 6+ / Fusion Electronics XML files. Choose the `.sch`, the `.brd`, or both at once (one Open dialog, several files). It makes a **new Project** named after the files; the open one is saved first and stays in the Projects list. The exception is one file chosen on its own while the open Project has the other half: a `.brd` with a Schematic open, or a `.sch` with a Board open (the other file imported earlier, in either order). Then a dialog asks whether to **add it to this project** or make a **new project**. Added:
- **a board** replaces the open Project's board, its footprints matched to the Schematic's parts by reference; the Schematic stays as it is;
- **a schematic** replaces the stub Schematic a board on its own gets. Each footprint stays where it is, moved onto the new part with its reference and keeping the board's package; one with no part on the Schematic becomes board-only. Forward annotation then brings the nets from the Schematic. The report says if the Schematic connects any pads differently from the board (net names aside).

Either is one undo step, and the result is the same as importing both files together.

- **Both files:** the Schematic comes over sheet by sheet, the Board is placed from it as Forward annotation would, then each Eagle element sets its position, rotation, side and lock. Tracks, vias, polygons (as Zones), the outline (arcs and circles included), Net classes and the Design rules come over too: each of Eagle's different-signal distances (`mdWireWire`, `mdWirePad`, `mdWireVia`, `mdPadPad`, `mdPadVia`, `mdViaVia`) sets its Clearance by object pair (#68), raised by the default class's clearance when that is larger, as Eagle keeps the larger. A Net class's own clearance only raises them (0 adds nothing, as in Eagle). Eagle's same-signal SMD distances aren't checked (the summary says so when they're set). The Fab preset reads "Eagle design rules" (Board setup can switch it to a fab's preset).
- **Board only:** a stub Schematic is made, one symbol per part with net labels on its pins, so the Netlist still matches the copper.
- **Schematic only:** the Board is left empty; Update from Schematic (F8) as usual.

The import then shows a summary: what came in, whether the **Netlist matches Eagle's nets pin for pin**, whether **every board signal matches the Schematic**, and a list of what wasn't carried over or was changed (curved tracks become short straight segments, inner layers past two, blind vias become through vias, and so on). Nothing is dropped without being listed there.

Some of Eagle's implicit connections are made visible, because ElectroCAD joins only what is drawn:

- **Hidden power pins.** A power gate Eagle never placed (a 74xx gate P, `addlevel=request`) is placed under the part's drawing. Each power pin no wire reaches gets a power label naming its net (VCC, GND…), as Eagle joins it by name.
- **Busses** (#64). Eagle's busses come over as Busses with Eagle's name (`!` overbars as `~{…}`), and its bus labels as Bus labels. Bus entries stay where Eagle drew them: their ends on the Bus join only the Bus, even where another net's wire crosses it there, as in Eagle. Elsewhere, a wire end that lands on another net's wire (Eagle joins by name, not by touching) is pulled back 1.27 mm, or a dead-end stub removed, so the nets don't merge; both are counted in the summary.
- **Labels** (#81). Eagle's plain labels come over as text on the wire and its cross-reference labels (`xref`) as flags, each at Eagle's size, whatever nets they join. Cross-reference labels on nets that span sheets show their sheet references (#76): the other sheet numbers, not Eagle's frame column and row, which ElectroCAD has no frame grid for. The Project default is off, so Eagle's plain labels don't show them. Labels the import adds for nets Eagle names without one are text.
- **Inner layers of through-hole pads** (#82): on the inner copper layers a pad is round and sized by Eagle's inner restring (`rvPadInner`, `rlMinPadInner`, `rlMaxPadInner`); its shape (square, long, first) is kept on top and bottom only. Polygons keep their width as the zone's minimum width.
- **Courtyards** (#67): Eagle has no courtyard layer; its equivalent is the keepout outline (tKeepout/bKeepout, layers 39/40), which its DRC checks for overlaps. A package that draws one gets it as its courtyard (round its pads; a keepout that is just a circle stays round). A package without one gets no courtyard, as in Eagle, so DRC doesn't check it for overlaps.
- **Moved ("smashed") NAME and VALUE** (#65). On the board they become each footprint's own Reference and Value text (position, size, angle, layer; `display="off"` and a smashed element's deleted NAME or VALUE are hidden). Values on Eagle's tValues/bValues layers go to F.Fab/B.Fab, so, as in Eagle's Gerbers, they aren't on the silk. On the schematic they become the symbol's pinned field positions.
- **Mirrored parts.** Eagle turns a part and then mirrors it; ElectroCAD mirrors and then turns, so `MR90` becomes the back side at 270°.
- **Overbars, pin functions and pin visibility** (#63): Eagle's `!` becomes `~{…}`: a `!` turns the bar on and the next turns it off, and a comma ends it (`!RESET` → `~{RESET}`, `IS/!RD` → `IS/~{RD}`, `!X,!Y` → `~{X},~{Y}`), in pin names, net names (so labels and the board's nets) and schematic text. Pin `function` `dot`, `clk` and `dotclk` become the Inverted, Clock and Inverted clock marks. Each pin's `visible` (both, `pin`: name only, `pad`: number only, `off`) is kept per pin.
- **Board-only elements** (#74). An element with no part on the Schematic (a drill legend, a mounting hole) comes over as a board-only footprint with its package, position, Reference, value and moved texts; its pads on Eagle signals take those nets. The summary lists them.
- **Part attributes** (#71). Each part's attributes (its device technology's, with the part's own values over those that aren't `constant`, plus the part's own extra ones) become component fields, names as written and empty values kept, shown under Custom fields in Properties. An MPN attribute (`MPN`, `MF_PN`, `PARTNO`…) and a manufacturer one (`MF`, `MANUFACTURER`…) fill the MPN instead. The summary lists the field names, and any attributes Eagle shows on the sheet (ElectroCAD shows custom fields in Properties only).
- **Text inside packages** (#84): kept with Eagle's anchor, alignment and angle. On the board it is placed with the real string (the Reference for `>NAME`) and the board's font, turns with the footprint and is kept readable as Eagle keeps it (unless it's spun), so the pin numbers along a header line up with Eagle's Gerbers. Symbol text is centred where Eagle's anchored text has it.
- **Board text and graphics** (`<plain>`, #66): text, wires, arcs, circles, rectangles and polygons on the silk, names, values, docu, stop, cream, keepout and copper layers become Board drawings. Text keeps Eagle's anchor (bottom-left unless aligned), and text turned past 90° is drawn the other way up from the opposite corner, as Eagle keeps it readable (spun `S` text excepted). Multi-line text becomes one drawing per line. Rectangles and width-0 circles are filled, as in Eagle. Drill legends and other user layers are listed as left out.

**The design's Library** (#111). An import puts the design's Parts, with their Symbols and Footprints, into a Library named after it (`regulator.sch` and `.brd` give the Library `regulator`), with the board-only packages as Footprints. A board imported on its own gives only Footprints: its stub parts are placeholders. If you already have a Library of that name the import merges into it: new items are added, identical ones reused, and a Part that differs under the same name gets an id of its own. The new Project uses the Library, and its Parts are linked to it (their Library origin), so Update from Library works. The summary and the log say how many Parts were added.

**The import log.** Every import writes a plain-text log: the files and the Eagle version that saved them, what came in, both net checks with every difference listed, everything not carried over, and the DRC results once the Zones have filled (positions in Eagle's coordinates, mm with Y up, so you can find them in Eagle). **Copy log** and **Save log…** are on the summary, and **Import → Show the last import log** brings it back later, after a restart too. To report a problem with an import, paste the log into an issue.

The Schematic opens zoomed to what's drawn, clear of the cards on the right; the Board opens fitted to its outline. Older binary Eagle files (before 6) need opening and saving in Eagle 6 or later first. KiCad import comes with #33.

## Workspaces

There are four workspace tabs: **Schematic · Board · Gerber · Library**. Each keeps its own pan/zoom and selection when you switch away and back.

- **Board** has a segmented **2D | 3D** control at the right of its toolbar (like the fork's segmented control in the top bar). 3D swaps the canvas for the three.js board preview (#40): the board as the fab files make it (board body less its holes, copper under the mask or exposed at mask openings, silk, plated holes) and every Footprint's 3D model on its side of the board, or a grey courtyard box. It rebuilds a moment after each edit or Zone refill. Drag turns, right or middle drag pans, the wheel zooms; the context strip has the Iso, Top, Bottom, Front and Side views, Frame (Home), and **DabbleCAD…**, which saves the populated board as a `.dabble` design (the board's bottom on the workplane, a group per part named by its Reference) to design an enclosure round it. A click on a body selects its Footprint. The track style toolbar hides; choosing a drawing tool, or 2D, goes back to the 2D view as it was. The side panel and tabs stay.
- **Gerber** is the Fab output workspace. It generates and views the files in one place:
  - **Toolbar:** Generate, Download zip, Open Gerber files…, Top/Bottom view.
  - **Tool palette:** Pan, Measure.
  - **Canvas:** the generated (or opened) Gerber and Excellon layers, rendered from the files themselves.
  - **Side panel sections:** FAB PRESET, LAYERS (one chip per Gerber/drill file with visibility), OUTPUT (which files to include: Gerber, drill, BOM, pick-and-place), and CHECKS (DRC summary and missing-layer warnings).
  - **Bottom chips:** one per output layer.
- **Library** (#111, ADR-0017) works as Eagle's library editor: each Library holds **Symbols**, **Footprints** and **Parts**, and a Part is Units showing Symbols plus Footprint variants that connect pins to pads.
  - **Three fixed panes** (#112): the **Library browser** on the left (resizable), what's open in the middle, and its properties on the right (the Symbol or Footprint editor's cards, fixed). Nothing floats over the page; the toolbar has only the open editor's tools.
  - **Editor tabs** over the middle pane: the first tab is the page (the open Part's page, or the Library's overview); each Symbol or Footprint you open (from the tree, or Edit on a Part's card) gets a tab of its own beside it, so several stay open: a part's symbol and footprint, say. Click a tab to go to it (each keeps its own undo history and view), **×** or a middle-click closes it. Deleting an item closes its tab.
  - **The browser:**
    - **Top:** a search box that filters every Library's parts, symbols and footprints; **New ▾** (Library, Part (the wizard), Symbol: empty or any generated kind, Footprint: empty, from the Generator, from the built-in ones); **Add ▾** (Open library file (.ecadlib)…, Import Eagle library (.lbr)…, Library from this project…).
    - **In this project** lists the Libraries the Project uses ("their parts are in the Schematic's part picker"); **−** on a row stops using one. **Other libraries** lists the rest; **+** uses one. A Library the Project uses that isn't on this computer is listed as missing (its placed parts still work: the Project has copies). When parts of the Project have newer versions, a note with **Update…** sits at the top (Update from Library, below).
    - **A Library row:** a caret, its name and part count, **+ / −**, and **⋯** (Rename, Export (.ecadlib)…, Delete; Built-in and 74 Series are read-only). Clicking it opens its overview in the middle (its parts as tiles, and New part…). It expands to **Parts**, **Symbols** and **Footprints**, each with its count and **+**. A long Footprints list (Built-in's packages) is grouped by kind of package: chips, tantalum and electrolytic, diodes, transistors, ICs (SMD), ICs (through-hole), other through-hole parts, pin headers, connectors, crystals and switches, board-only.
    - **A Part row** opens its Part page and expands to what it's made of: its **Symbols** (with the Units that show them) and its **footprint variants**, each with a Connect pill ("8/8", green when every pin has a pad) that opens the Connect view. So a Part's symbol or footprint is one click away, and the Part one click back.
    - **What's open is highlighted**; its Library and Part expand to show it, and the Library opened before folds up. Right-click an item to rename or delete it.
  - **Which Library opens:** an Eagle import opens the design's Library; opening a Project shows a Library it uses.
  - **Saving:** every edit goes into the Library at once and is saved a moment later; there is no Save button. A Part's version goes up once per editing session when it, or a Symbol or Footprint it uses, changes, so Update from Library sees it. Each editor (Part page, Symbol, Footprint) has its own undo; Ctrl+Z in the Library tab never undoes the Project.
  - **Update from Library** (#39): parts in a project are frozen copies. When a Library has a newer version of one (it, or a Symbol or Footprint it uses, was edited), the browser says "N parts of this project have a newer version" with **Update…**; the picker's **Libraries…** menu has **Update parts from their libraries…** too. The dialog lists each part with its References, versions (v1 → v2) and what changed: fields, Units added or removed, pins renamed (removed and added at the same place), added, removed, moved or retyped, a symbol's drawing, footprints added or removed, a footprint's pads, and pins going to different pads. Parts whose Library isn't here are listed but can't be updated. **Update the ticked parts** brings in the new copies with their Symbols and Footprints in one undo step: each Component keeps its footprint where the new part has it, a placed Unit the part no longer has is removed, and the toast says how many wire ends were left where a pin was (ERC finds them).
  - **74 Series** is a second built-in Library (its parts in the picker's Logic category once the Project uses it): the common 74xx logic (gates, flip-flops, latches, buffers, shift registers, counters, decoders, multiplexers, analog switches), each in SOIC (the default), TSSOP and DIP. The single gates (74LVC1G00, 1G04, 1G14, 1G125, 1G79, 1G66, 1G3157…) are SMD only: SOT-23 (the default) and SC-70. Gates are drawn as gates, one Unit each plus a power Unit; the rest are boxes with VCC and GND. Parts are named 74HC…; the pinouts are those every family shares, so change the Value for HCT, LS, AC….
  - **Built-in** is read-only: its Part page has **Copy to my library…**, which copies the Part with its Symbols and Footprints into one of your Libraries (or a new one) and opens it there. **New part** with Built-in open uses your first Library ("My parts" is made if you have none), as does the picker's New part.
  - **Part page** (the main area, over the canvas):
    - **Fields:** name, prefix, Value, category, manufacturer, description, keywords.
    - **Units:** a card per Unit with its Symbol drawn (pad numbers from the first footprint), its name (A, B…, editable) and the Symbol's name (a link to it). **Drag a card to reorder** the Units. **Add unit** (and a unit card's **Symbol…**) opens the symbol picker (#120), built like the footprint picker: a search box; this Library, your other Libraries and Built-in, their symbols in expandable sections by the category of the parts that use them; a preview of the symbol's drawing. A double-click, Enter or **Add** adds a Unit showing it (copied into this Library if it comes from another), its pins connected by name in every variant; **New symbol** makes an empty one.
    - **Right-click in the tree** (#125): a part offers Open, Rename…, Duplicate, Copy to my library… and Delete…; a symbol or footprint, Open, Rename…, Duplicate (a "… copy", opened) and Delete…; a part's unit or footprint row opens the part with that card selected and its card menu (below). Built-in items offer Open (and Copy to my library…) only.
    - **Right-click a card** (#124) for **Edit**, **Rename** (the cursor in its name), **Replace…** (a unit's symbol from the symbol picker, its pins connected by name; a variant's footprint from the footprint picker, keeping the connections whose pads the new one has, the rest by name), **Duplicate**, **Connect…** (footprints) and **Delete**. A Built-in part offers Edit only. The selection toolbar has **Replace…** too.
    - **Footprints:** a card per variant with its pads drawn, its name (shown in the picker: 0805, SOIC-8), the Footprint's name (a link to it), and its Connect status ("6 / 6 pins connected", pads unused, pads it hasn't got). **Drag a card to reorder**: the first is the default for a new Component. **Add footprint** opens the footprint picker (#118), a dialog laid out like the browser:
      - a search box, and **Same pin count (N)**, on at first: only footprints with as many pads as the Part has pins (an exposed pad may make one more);
      - the tree: this Library, your other Libraries, then Built-in, each with its footprints, grouped by kind of package in expandable sections when there are many;
      - the split between the tree and the preview drags (double-click resets it), remembered per picker; the preview redraws at its size (#121);
      - a preview of the selected footprint, with its pad count and Library, in **2D** or **3D** (#119): 3D shows it on a piece of board with its pads, silkscreen and model, to orbit. The choice is remembered; the 3D viewer loads only when it's chosen.
      - A click selects; a double-click, Enter or **Add** adds it (copied into this Library if it comes from another), connected like the first variant, else by name. **New footprint** makes an empty one. If nothing fits, **Show all** turns the filter off.
      - The browser's **Add → Footprint from the built-in ones…** opens the same dialog, with no filter.
    - **A selected card's toolbar:** click a Unit or footprint card to select it; the context toolbar over the page shows what can be done with it: **Edit** (its Symbol or Footprint; also Enter, or double-click the card), **Duplicate** (Ctrl+D: a Unit showing the same Symbol, after it; or a copy of the Footprint ("… copy", a new Footprint of the Library) as another variant with the same connections, to change it without changing the original), **Symbol…** (show another Symbol) or **Connect…** (the Connect view, or connect automatically by name, in order or as the first footprint, or clear), and **Delete** (Del). Esc drops the selection.
    - **To finish this part:** a Unit missing, a footprint missing, pins not connected, pads it hasn't got, pin names used twice; or **Ready to place**.
  - **Connect view** (#111 M3; from a footprint's Connect pill in the browser, or its card's Connect menu): which pad each pin goes to, for one footprint variant.
    - **One canvas:** the Part's Units side by side on the left (in the Schematic's colours), the footprint's pads on the right (in the Board's), and a curve for each connection.
    - **Connecting:** click a pin, then a pad, to connect them; or a pad, then a pin. A pin can have several pads (GND on a tab and a pin); a pad has one pin, so connecting it elsewhere takes it from its old pin. Clicking a pad the selected pin already has disconnects it. After each connection the next pin with no pad is selected, so connecting a whole part is pad, pad, pad…
    - **What shows:** connected pins have a filled dot, unconnected ones a red ring; unused pads a dashed red box; hovering or selecting a pin lights its pads and the other way round.
    - **The table** lists every pin (Unit.pin) with its pads as text: type `4, 8` to set them. Below it, the pads no pin uses.
    - **The head:** the Part and variant, "6 / 6 pins connected", a footprint switch, **Auto: by name**, **Auto: in order**, **Auto: as the first footprint**, **Clear**, and **Done** (back to the Part page). Esc drops the selection. Edits are on the Part page's undo (Ctrl+Z).
  - **Symbol editor:** one Symbol of the Library (its **Symbol** card: name, pin text sizes, the Parts that use it: a change changes them all).
    - **Renaming a pin** renames it in every Part's Connect tables too (and undo renames it back), so its pads stay.
    - **Pins have names, not numbers** (each unique; GND@2 shows as GND); the numbers drawn on the Schematic are the pads a Part's footprint connects them to. **PROPERTIES** edits the selected Pin (name, direction, length in grid steps, type, mark, what shows) or graphic (fill, line width; text and size).
    - **Tools:** Select (V), Pin (P: click a grid point; it is named 1, 2… and points into the body), Line (L), Rectangle (B), Circle (C), Arc (A: start, a point on the arc, end), Text (T), Origin. Pins snap to 50 mil, graphics to 25 mil. R turns the selected Pins, Del deletes, arrow keys nudge.
    - **Resize handles:** a single selected graphic (not text) shows the same handles as schematic markup, snapping to 25 mil; polygons get one per corner. One drag is one undo step.
  - **Footprint editor (#19):** one Footprint of the Library. The canvas draws in the Board's colours.
    - **FOOTPRINT** has the name, the Parts that use it, and the problems:
      - errors stop a save: no name, no pads, a pad without a number, a size not above zero, a through-hole pad without a drill or with a drill as big as the pad;
      - warnings don't: a pad number used twice (those pads are joined, as for a tab), no courtyard.
    - **PROPERTIES**:
      - the selected pad: number, shape (rectangle, rounded rectangle, circle, oval), width and height, SMD (F.Cu, F.Paste, F.Mask) or through-hole (every copper layer, mask) with a drill, X and Y;
      - the selected graphic: its layer, and the text and size for text;
      - nothing selected: what the Pad tool makes next.
    - **Tools:**
      - Select (V);
      - Pad (P): the next number;
      - Line (L), Rectangle (B), Circle (C), Arc (A) and Text (T), on the active layer. Text can hold `${REF}` and `${VALUE}`, which the Board fills in with the part's Reference and Value, where the footprint puts them.
    - **Editing:** drag to move, drag a graphic's handles to resize, R turns pads 90° (their width and height swap), arrow keys nudge, Del deletes.
    - **Grid:** 0.05 mm, Alt 0.01 mm by default, in the Grid card. Snapping goes onto pad centres and handles.
    - **Bottom chips:** Pads, Silk, Courtyard and Fab. Click one to make it the active layer for new graphics.
    - **Generator…** makes a standard package from parameters, with a live preview and its name. It is a complete footprint: pads, fab body, silk outline clear of the pads, a pin-1 mark, courtyard, and `${REF}` / `${VALUE}` text. **Create** adds it to the open Library and opens it. The packages:
      - chip R / C / L / LED / D (size, pad size, pad centres);
      - SOIC / SOP (pins, pitch, row spacing, pad size, body width);
      - pin header (1 or 2 rows, pins, pitch, pad, drill);
      - DIP (pins, pitch, row spacing, pad, drill).
    - **3D and the Model card (#110, ADR-0016):** the toolbar's **2D | 3D** switch. 3D shows the footprint on a piece of 1.6 mm board: its pads in their true shapes (top, and bottom for through-hole), drills, silkscreen (white, top and bottom), courtyard outline, and its 3D model. A footprint with no model shows a grey box the size of its courtyard, as the Board's 3D view will.
      - **Mouse:** drag turns, right or middle drag pans, the wheel zooms towards the pointer, a click selects the shape under it.
      - **Context strip:** the views **Iso, Top, Bottom, Front, Side**, Frame it (Home), and the selected shape's Duplicate (Ctrl+D) and Delete (Del).
      - **MODEL** card (opens with 3D; also a toolbar card button). **Source:**
        - **None:** the grey box.
        - **Generated:** a package **Family** with its numbers, measured from the pads and the name (an SOIC-8's body is 3.9 × 4.9 mm). The families that fit the pads (and the name) come first: chip (with tantalum), SOIC / SOP / TSSOP, SOD, SMA / SMB / SMC, MELF, SMD electrolytic, SOT-23, SOT-23-5, SOT-223 (also SOT-89, DPAK, D²PAK), QFP / TQFP / LQFP (gull-wing leads on four sides), QFN / DFN, DIP (with a notch and a dot at pin 1, each can be turned off), pin header, JST header, screw terminal, axial, radial (can or disc), round LED (3 or 5 mm), TO-92, TO-220, crystal (HC-49 can or SMD) and tactile switch. **Reset to the pads** measures them again. **Convert to shapes** keeps the model as its shapes. A footprint whose fab outline is drawn round the leads (as many imported ones are) gets its body from inside the pads instead, so the body never covers them.
        - **Shapes:** a list of boxes, cylinders, extrusions (an outline raised to a height) and leads. **Add** puts a box or cylinder on top of what's there. A selected shape's fields: name, material (black, grey or beige plastic, tin, gold, copper, ceramic, clear or coloured LED), position, size, turn; a box's **Corner radius** (its upright edges) and **Edge radius** (all its edges) (#149); a cylinder's radius, height and axis; an extrusion's **Axis** (up, along X or along Y: a connector's shell is an outline seen from the front, run back along Y), where it starts on that axis and its height or length, and its outline: **Courtyard**, or **Rounded** (a rounded rectangle) and **Stadium** (straight sides, round ends, as a USB-C opening) the size of the outline there is; a lead's pad, style (gull-wing, J-lead, straight down, flat), section (round, a wire; or flat, a strip), start, width (a wire's diameter) and thickness. A lead runs from its start to its pad and follows the pad when it moves; its bends are curved, and a through-hole lead is a round wire unless it says otherwise.
          - **Makes** (any shape but a lead): **A solid**, or **A hole** (#149): the shape is cut out of the shapes it overlaps, such as a connector's opening or a recess. A hole shows see-through, so it can be seen and picked, and the list marks it. The cutting (manifold-3d, WebAssembly) loads only when a model first has a hole; until it's in, a moment later, the shapes show uncut.
        - **Placement** moves, turns and scales the whole model.
        - **Problems:** a lead with no pad, a lead that misses its pad, a shape reaching outside the courtyard, a lead hidden inside a body or shell, a pad a body sits on with no lead or terminal on it (#147), a shape floating with nothing joining it to the board, a lead whose start isn't on a body, and a model more than 0.2 mm past or short of the fab body outline on a side (a metal terminal on a pad may reach past it) (#155). Click one to select its shape.
        - **Imported (ADR-0016):** **Import model…** takes a DabbleCAD design (`.dabble`), 3MF, GLB or STL. The card says how many parts, triangles and bytes it has, with **Centre on the footprint** and **Sit on the board** to move it, and Placement as for the others. A model that looks 8 times too big or too small for the footprint (the wrong units) gets a warning, as does one over 5 MB. Rounded boxes come in rounded, and holes cut the shapes in their group, as DabbleCAD cuts them (#149); a hole on its own, in no group, is left out. A design that needs DabbleCAD to build it otherwise (cones, text, intersections…) says to export it as 3MF from DabbleCAD instead.
        - **Export to DabbleCAD…** (any model) saves a `.dabble` design of it, with the board and pads in a locked reference group, to change in DabbleCAD and import back. A box rounded on all its edges goes as a DabbleCAD rounded box (DabbleCAD rounds a long box's edges a little more along its length); one rounded only on its upright edges goes as a mesh. Each shape a hole cuts goes in a group with a copy of the hole, so DabbleCAD cuts it the same (#149).
      - Model edits are on the editor's undo, and the model is saved with the footprint (Native format version 8 and later). The drawing tools are 2D's; picking one goes back to 2D.
      - Without WebGL the 3D view says so; the Model card still works.
  - **Footprints in Projects:** a Component chooses one of its Part's variants; any other Footprint (the Schematic and Board inspectors, the picker's Other…) becomes a new variant of the Project's copy of the Part, connected like its first.

## Agents (MCP)

- **Settings → Agents:** an "Allow AI agents (MCP)" toggle (off by default), the localhost URL, the token (copy, regenerate), and copy-paste config snippets for Claude Desktop and Claude Code.
- **Top bar pill:** when an Agent is connected, an accent pill ("Agent connected") sits next to the save state. Clicking it opens the Agent activity panel.
- **Agent activity panel:** a floating panel, styled like the fork's dialogs, listing each tool call (time, tool, summary such as "place R1 (Resistor 0805)", result) with an Undo button. Edits also show the fork's toast briefly.

## AI chat

The user guide, with what the AI can do, is [ai-chat.md](ai-chat.md) (#129).

- **Opening it:** an **AI** button (sparkle icon) in the top bar toggles a **floating chat window**, styled like the fork's floating panels (`--panel`, `--border`, `--shadow`, radius 10). The window can be moved by its header and resized from its corners. Its position, size and open state are remembered, and it is available in every Workspace.
- **Header:** the model, an **Ask before edits** toggle, New chat, and Close. **Ctrl+I** opens and closes the window.
- **Pictures from tools:** a tool that makes a picture for the AI (render_footprint_model, #147) shows it in its box in the reply, opened; click it to see it bigger.
- **Copying:** the messages' text can be selected (the rest of the app can't, like a toolbar). **Ctrl+C** copies the text chosen in the chat; a click outside the chat lets go of it, so Ctrl+C copies the editor's selection again. Right-click a message for **Copy** and **Copy message** (the whole message). The desktop app copies through its own clipboard, so it works whatever has focus.
- **Message list:** user messages and streamed replies (a little Markdown: paragraphs, lists, code, bold). Each tool call shows as a compact chip ("✓ place component"), which opens to show its input and result; web searches show what they found, and a reply lists the pages it cited as Sources. Edits made by a reply are grouped under it with an **Undo this reply** button. With Ask before edits on, proposed edits appear as **Edit cards** with Apply / Skip and an Apply all row.
- **Input:** a multi-line box (Enter sends, Shift+Enter adds a new line), an **Attach view** button (adds a canvas screenshot thumbnail), and a Stop button while streaming.
- **Footer:** a muted line, "Sends a Project summary and tool results to <provider>".
- **Settings → AI:**
  - a provider select (Anthropic (Claude), Local / OpenAI-compatible: Ollama, LM Studio, or OpenAI itself);
  - an API key field with show/hide, Save, Remove and "Test connection";
  - the model select, filled from the provider;
  - **Web access** (Anthropic: web search and fetch, on by default);
  - effort (Anthropic) or temperature (others);
  - the server address for Local;
  - "Remember on this device" (browser only, with its warning).
  When no key is set, the chat window shows a one-click "Set up AI" prompt instead of the input.

## Canvas colours and colour themes

Canvas colours come from a **Colour theme**, chosen separately for the **Schematic** and the **Board** in Settings → Colours. The UI's dark/light theme only styles the chrome.

- **Who uses which theme:**
  - the Library tab's Symbol editor uses the Schematic theme;
  - its Footprint editor uses the Board theme;
  - the Gerber tab uses the Board theme's layer colours.
- **Built-in themes:**
  - **Match app** (the default for both): the ElectroCAD Dark colours when the UI is dark and ElectroCAD Light when it is light, shown in the tables below.
  - **Classic paper** (Schematic only): a white sheet with a light grey grid, dark-red Symbol bodies on a pale yellow fill, green Wires, blue Net labels and black text. This is the traditional printed-schematic look, and it stays light even in a dark UI.
- **Custom themes:**
  - **Duplicate** any theme, then change any colour with a colour picker. A live preview canvas shows the change.
  - **Rename**, **Delete**, and **Reset** a colour to the theme you duplicated from.
  - **Export** a theme to a `.json` file and **Import** one to share it.
  - Custom themes are stored with the app settings (desktop `settings.json`, browser storage), never in the Project file.
  - Built-in themes are read-only; editing one starts by duplicating it.
- **Rulers** are app chrome, so they follow the app's dark/light theme rather than the canvas theme.
- **Settings → Colours layout:** two theme selects (Schematic, Board) with Duplicate / Edit / Import / Export buttons. The editor is a fork-style modal: a list of the theme's colours grouped as below, each with a swatch, and the preview on the right.

**Schematic theme colours:** background, paper, grid minor, grid major, sheet edge and title block, origin mark, Wire, Junction, Bus, Symbol body line, Symbol body fill, Pin, Pin number, Pin name, Reference designator, Value, Net label, Global label, Power symbol, No-connect, selection, highlight (Cross-probing), ERC error, ERC warning.

**Board theme colours:**
- background, grid minor, grid major, origin mark, Ratsnest, selection, highlight, DRC error;
- one colour per layer: F.Cu, In1.Cu, In2.Cu, B.Cu, F/B.SilkS, F/B.Mask, F/B.Paste, F/B.CrtYd, F/B.Fab, Edge.Cuts;
- Via, through-hole Pad, drill hole;
- Zone fill opacity and inactive-layer dimming.

ElectroCAD Dark values (the "Match app" default in a dark UI):

| Layer | Dark theme | Note |
|---|---|---|
| F.Cu | `#e5484d` | red |
| In1.Cu | `#e5b84d` | amber |
| In2.Cu | `#46a758` | green |
| B.Cu | `#4f8cff` | blue (`--accent` family) |
| Silk | `#e7eaf0` | `--text` |
| Edge.Cuts | `#f2c94c` | |
| Ratsnest | `--muted` | thin |

In the schematic, Wires use the accent green `#46a758`, Symbol bodies use `--text` with a `--panel-2` fill, Pins use `--muted`, and labels use the accent colour. ElectroCAD Light uses darker shades of the same hues.

## Logo

The logo follows the fork's mark: a rounded square in the brand colour with a white letter and an orange "splash" dot. For ElectroCAD that's an "E" whose dot sits on a short trace stub, like a via. The name sits next to the mark, with the short commit hash in monospace after it.
