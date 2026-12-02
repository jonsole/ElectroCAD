# ElectroCAD design

A schematic-capture and PCB-layout editor for 2- and 4-layer hobbyist boards. It runs in the browser and as a desktop app. Terms in **bold** are defined in [CONTEXT.md](../CONTEXT.md), and the decisions behind this design are in [adr/](adr/).

## 1. Goals for v1

| Area | In v1 | Later |
|---|---|---|
| Schematic | Flat multi-Sheet schematic, Wires, Junctions, Net labels (per Sheet), Global labels, Power symbols, multi-Unit Parts, ERC | Hierarchical sheets, buses, Unit (gate) swap |
| Library | Built-in generated starter Library and 74 Series logic Library (SOIC, TSSOP and DIP; single gates in SOT-23 and SC-70), Part/Symbol/Footprint editors, KiCad and Eagle library import, frozen project copies with "Update from Library" | Online part search |
| Board | Schematic-first only. 2 or 4 copper layers, Outline, Footprint placement, Track routing at 45°/90° with three Routing modes (Shove, Walkaround, Free), through Vias, live-refilled Zones, Net classes, Fab presets, DRC | Differential pairs, length tuning, arcs, blind/buried vias |
| Sync | Forward annotation with a change list (Components added or removed, Nets), live Footprint changes from either editor (ADR-0008), Back annotation of Reference designators, Cross-probing | — |
| Output | Gerber RS-274X (X2 attributes), Excellon drill, BOM CSV, pick-and-place CSV, PDF/SVG schematic print | ODB++, IPC-2581, STEP |
| Interchange | Native `.ecad`. KiCad: read 6+, write 9 (`.kicad_sch`, `.kicad_pcb`, `.kicad_sym`, `.kicad_mod`). Eagle XML 6+ / Fusion Electronics: read and write (`.sch`, `.brd`, `.lbr`) | KiCad 5 legacy, Eagle binary, Altium, EasyEDA |
| 3D | Board preview with three.js (reusing DabbleCAD's viewer): board, copper, silk, box bodies | STEP models |
| Agents (MCP) | One MCP tool layer for Parts, Schematics, Boards and Fab output; headless `electrocad-mcp` (stdio, `.ecad` files) and a live server in the desktop app (ADR-0009) | Browser bridge, autorouting tool |
| AI chat | Floating chat window in every Workspace; bring-your-own key for Anthropic, or a local/OpenAI-compatible endpoint (which covers OpenAI too); uses the same Agent tools (ADR-0010, #129) | Voice, image generation |
| Platforms | Browser and Electron desktop, both from M1 | Google Drive (reuse DabbleCAD's `drive.js`) |

Non-goals: simulation, autorouting, multi-user real-time editing, and board-only design with no Schematic ([ADR-0002](adr/0002-schematic-is-the-source-of-truth-for-nets.md)).

## 2. Architecture

```
src/renderer/
  main.js              boot, wires App to the platform
  app.js               shell: workspace tabs (Schematic | Board | Gerber | Library), menus, panels, shortcuts, file I/O
  platform.js          desktop / browser bridge (same contract as DabbleCAD), see §10
  core/                pure model code — no DOM, unit-tested with node --test
    units.js           nm ↔ mm/mil, grids, formatting
    geom.js            points, transforms (rot/mirror), segment maths
    project.js         Project model, factory functions, (de)serialise, version migrations
    history.js         undo/redo transactions
    netlist.js         Schematic → Netlist (union-find over connection points)
    annotate.js        forward/back annotation diff + apply            (M3)
    erc.js             electrical rule check                           (M2)
    drc.js             design rule check                               (M4)
    collide.js         copper collision engine shared by router and DRC (M4)
    router/            walkaround (M4, core/walkaround.js), shove + drag (M6)
    zonefill.js        Zone fill with clipper-lib, runs in a worker     (M4)
    presets.js         Fab presets                                      (M4)
  library/             built-in Part generators (resistor, SOIC-n, header-n…)
  view/
    canvas.js          pan/zoom/grid Canvas2D viewport shared by both editors
    hit.js             hit testing + spatial index                    (M2)
  schematic/           schematic editor: renderer + tools (select, place, wire, label)
  board/               board editor: renderer + tools (place, route, via, zone, outline)
  workers/             zonefill.worker.js (M4)
  io/                  importers/exporters — kicad/, eagle/, gerber/, excellon/, bom/  (M5, M7)
  ui/                  DOM helpers, panels, dialogs (ported from DabbleCAD's ui/ where it fits)
  view/viewer3d.js     three.js viewer (Footprint editor and Board 3D preview)
  view/board3d.js      the Board's 3D meshes, from the fab files (#40)
electron/              main.js + preload.js exposing window.electroNative
tools/                 run.js (launch Electron), smoke tests
```

The **core** layer is plain data and pure functions. Editors read the Project, and every change goes through `history.transact(label, fn)`, which snapshots the Project, applies `fn` and records an undo step. Snapshot undo is simple and plenty fast at hobby-board sizes (a few thousand objects). If profiling ever says otherwise, it can be swapped for patch-based undo behind the same interface. Zone fills are derived data: they are cached alongside the Project but are not part of undo snapshots.

## 3. Data model (Native format)

The full, current reference for the file is [formats/ecad.md](formats/ecad.md) (with a JSON Schema and an example). This section is the original design sketch; the Board part is still the plan.

Every object has a stable string `id`. Coordinates are integer nm with +Y down ([ADR-0003](adr/0003-integer-nanometre-coordinates.md)). Rotation is in degrees, counter-clockwise on screen. The Schematic restricts it to multiples of 90°, and the Board allows any angle for Footprints.

```js
Project {
  format: 'electrocad', version: 3, id, name,
  parts:      { [partId]: Part },        // frozen embedded copies of every Part used (ADR-0004)
  components: { [componentId]: Component },
  schematic:  { sheets: [ Sheet ] },
  board:      Board,
}

Part      { id, name, prefix: 'R', defaultValue,
            origin: { library, partId, version },              // Library origin, for "Update from Library"
            units: [ Symbol ],                                  // ADR-0005: always an array, usually length 1
            footprints: { [fpId]: Footprint },                  // Preferred footprints
            pinMap: { [fpId]: { [pinNumber]: padNumber } } }    // missing entry → identity map
Symbol    { name: 'A', graphics: [ Shape ], pins: [ { number, name, at:[x,y], dir:'L'|'R'|'U'|'D', length, type } ] }
Footprint { name, pads: [ { number, at, shape:'rect'|'circle'|'oval'|'roundrect', size:[w,h], drill?, layers } ],
            graphics: [ Shape on F.SilkS / F.CrtYd / F.Fab ] }

Component { id, partId, ref, value, mpn: { manufacturer, number } | null,
            footprint: { fpId } | { library, footprint: Footprint },  // preferred, or any other Footprint (identity Pin map)
            fields: {} }

Sheet     { id, name,
            symbols: [ { id, componentId, unit: 0, at, rot, mirror } ],   // one entry per placed Unit
            wires:   [ { id, a, b } ],
            labels:  [ { id, at, rot, net, scope:'local'|'global', style:'label'|'gnd'|'power' } ],
            noConnects: [ { id, at } ] }

Board     { stack: { copper: 2|4, thickness }, preset: 'generic' | presetId, outline: [ Shape ],
            footprints: [ { id, componentId, at, rot, side:'F'|'B', locked } ],
            tracks: [ { id, a, b, width, layer, net } ],
            vias:   [ { id, at, drill, diameter, from:'F.Cu', to:'B.Cu', net } ],  // v1: always F.Cu → B.Cu
            zones:  [ { id, layer, net, outline:[pts], priority, clearance, thermal } ],
            rules:  { clearance, trackWidth, viaDrill, viaDiameter, minHole, edgeClearance, annularRing },
            netClasses: { [name]: { trackWidth, clearance, viaDrill, viaDiameter, nets:[...] } } }
```

A Power symbol is a label with `scope: 'global'` and a `gnd` or `power` style. `Board` objects refer to Nets **by name**. Names are stable because every unlabelled Net gets a generated name from its lowest Reference designator and Pad (`Net-(R1-Pad2)`). Forward annotation renames board copper when a Net's name changes.

## 4. Connectivity (Netlist)

`core/netlist.js` turns a Schematic into a Netlist:

1. Gather connection points: every Pin tip of every placed Unit (Symbol transform applied) and every Wire endpoint.
2. Union-find, per Sheet:
   - join the two ends of each Wire;
   - join any point that lies on a Wire (including mid-segment T-joins);
   - join coincident points;
   - join each label to the point it sits on;
   - join Net labels of the same name *on the same Sheet*.
3. Across Sheets: join Global labels and Power symbols of the same name.
4. Every set that touches at least one Pin is a Net. It is named after its labels, with this precedence: Power symbol, then Global label, then Net label. Two different names on one Net is an ERC error. A Net with no label is named `Net-(REF-PadN)`.
5. Pins map to Pads through the Component's Footprint. A Preferred footprint uses its Pin map, and any other Footprint uses the identity map. A Pin with no matching Pad is an ERC error.

Junction dots are *drawn* where three or more Wire ends meet or a Wire end lands mid-wire. They are derived, not stored.

## 5. Editors

The look, layout and components follow the DabbleCAD fork; see [UI.md](UI.md) and [ADR-0007](adr/0007-look-and-feel-follows-the-dabblecad-fork.md).

Both editors share `view/canvas.js`: a Canvas2D viewport with wheel zoom about the cursor, middle- or right-drag pan, a grid, and a screen↔world transform. Rendering redraws the whole scene each frame and only runs when something changes. A spatial index (an R-tree or uniform grid) arrives at M2 for hit testing, routing and DRC. If large boards get slow, WebGL is a renderer swap behind the same draw-list interface.

**Schematic tools:** Select/move (V), Place part (A, then choose the Unit for multi-Unit Parts), Wire (W, orthogonal, auto-ends on a Pin or Wire), Net label (L), Global label (Ctrl+L), GND/Power (G/P), No-connect (Q), Rotate (R), Mirror (X), Delete, plus Undo/Redo (Ctrl+Z / Ctrl+Shift+Z). Grid: 50 mil (1.27 mm), the KiCad convention, so KiCad symbols land on-grid.

**Board tools:** Select/move (also drags tracks), Route (X; switch layer with V, which drops a Via), Via, Zone, Outline, Measure.

**Routing** ([ADR-0006](adr/0006-push-and-shove-routing-in-v1.md)). Tracks are 45°/90° only. All three Routing modes sit on one collision engine (`core/collide.js`, which also backs DRC):
- **Walkaround** (M4): the Track hugs the clearance contour of foreign copper and never moves anything.
- **Free** (M4): no constraint; collisions are highlighted.
- **Shove** (M6, then the default): a new Track or Via pushes existing Tracks and Vias aside, with spring-back when the cursor retreats. Dragging an existing Track segment or corner shoves its neighbours. Locked copper and Pads never move.

The Ratsnest is recomputed incrementally, as a minimum spanning tree per Net over the Pads and copper islands not yet joined.

**Zones refill live.** After each committed edit, only the Zones whose area the edit touched are refilled, in a Web Worker (`workers/zonefill.worker.js`, clipper-lib). While a drag or route is in progress, affected Zones draw as outlines. The new fill appears when the worker finishes. A stale result from a superseded edit is dropped. DRC and Fab output wait for any refill in progress.

**Cross-probing** (M3): selecting a Component or Net in one editor highlights it in the other. If the other editor is visible in a split view, it scrolls to show the selection.

**Fields and Field styles** ([ADR-0012](adr/0012-fields-are-placed-automatically-by-field-styles.md)):
- **Data model:** `Project.fieldStyles = { default: styleId, styles: { [id]: FieldStyle } }`, plus an optional `Component.fieldStyle` override. A pinned field is stored on its Symbol as `sym.fields[key] = { at: [dx, dy], pinned: true }`; fields without an entry are placed automatically.
- **FieldStyle:**
  - `placement`: separate ordered candidate lists for horizontal and vertical Symbols. Each candidate is `above | below | right | left | inside` plus an arrangement (`reference-over-value` or `one-line`).
  - `show`: which fields to draw (reference, value, footprint, mpn), with `hideValueIfPartName`.
  - `text`: `{ size, bold, italic, gap }`.
  - `valueFormat`: `as-typed`, `rkm` (4k7, 2R2, 100n) or `si` (4.7k, 100nF).
- **Placement:** `core/fields.js` is DOM-free and unit-tested.
  - For each unpinned field it measures text with a pluggable text-width function and tries the candidates in order. It scores each by its overlap with occupied boxes: other fields (already placed or pinned), Symbol bodies, Pins, and Wire segments inflated by half a grid.
  - Placement is greedy and in a stable order (by Reference designator), so it is deterministic.
  - It runs incrementally for Symbols near an edit, and fully on load.
  - When no candidate is free, the field takes the least-overlapping one and is flagged, which shows an amber marker and a "Field overlaps" warning in the ERC panel.
- **Value parsing:** `core/values.js` parses engineering values (`4k7`, `4.7k`, `4700`, `100n`, `0.1u`, `2R2`). It is used for display formatting and BOM grouping; the stored Value is never rewritten.
- **Built-in styles:**
  - **Classic:** KiCad-like. Horizontal: reference above, value below. Vertical: both stacked to the right. Values as typed.
  - **Compact:** smaller text, "R1 10k" on one line beside the body, and the value hidden when it equals the Part name.
  - **Stacked right:** reference over value to the right, at any rotation.
  - **RKM values:** Classic placement with RKM values.

**Colour themes:** the Schematic and Board renderers never hard-code colours. They read named colour tokens from the active **Colour theme** for their kind (`core/themes.js`: built-ins, validation, and import/export as JSON; custom themes live in settings). See `docs/UI.md`, "Canvas colours and colour themes".

## 6. Layer stack (2 or 4 layers)

| Layer | 2-layer | 4-layer |
|---|---|---|
| F.SilkS, F.Mask, F.Paste | ✓ | ✓ |
| F.Cu | ✓ | ✓ |
| In1.Cu | | ✓ (usually GND Zone) |
| In2.Cu | | ✓ (usually power Zone) |
| B.Cu | ✓ | ✓ |
| B.Paste, B.Mask, B.SilkS | ✓ | ✓ |
| Edge.Cuts (Outline), F/B.CrtYd, F/B.Fab | ✓ | ✓ |

Layer names follow KiCad so import and export are one-to-one. Eagle layers 1/2/15/16 map onto these at the converter boundary. v1 Vias always go from F.Cu to B.Cu.

## 7. Rules

- **ERC:**
  - an unconnected Pin (unless it is marked no-connect);
  - a Net with only one Pin;
  - two output Pins on one Net;
  - a power-input Pin with no driver;
  - two different label names on one Net;
  - a Pin with no matching Pad on the assigned Footprint.
- **DRC:**
  - copper-to-copper clearance (via the collision engine, per Net class);
  - track width, annular ring, hole size, edge clearance;
  - Courtyard overlap;
  - unrouted Nets (the Ratsnest is not empty);
  - Schematic/Board mismatch (Forward annotation is pending).
- **Fab presets** (`core/presets.js`): Generic plus 2–3 popular hobby fabs, each for 2- and 4-layer. Applying a preset copies its values into `board.rules` and the Fab output settings, which you can then edit. `board.preset` records the preset's name for display only.

## 8. Fab output

Gerber X2 for each copper, mask, paste and silk layer plus Edge.Cuts; Excellon for PTH and NPTH; a BOM grouped by Part, Value and MPN; and a pick-and-place CSV in mm with Y flipped (top-left origin to fab bottom-left). All of these are pure functions of the Project, which means they can be tested with golden files. All of this happens in the **Gerber** workspace tab. It generates the files and renders them back from the files themselves, so the user checks exactly what the board house will receive. It also opens external Gerber/Excellon files.

## 9. Interchange

Converters live in `io/kicad/*` and `io/eagle/*`, and each one returns `{ project, report }`, where `report` lists everything that was lost or approximated ([ADR-0004](adr/0004-native-format-is-json-foreign-formats-are-lossy-converters.md)).

- **KiCad:** an S-expression reader for 6, 7, 8 and 9 and a writer for 9 only. Units on disk are mm decimals, which convert exactly to nm. KiCad symbol units map one-to-one onto Part `units`.
- **Eagle (XML, 6+ and Fusion Electronics):** read now (#36), write later. A small XML reader of our own (`io/xml.js`) rather than DOMParser, so the converters run the same in Node tests. Units are mm and Y is up, so flip Y. Device/Gate/Connect map to Part/Unit/Pin map; a connect with several pads becomes stacked pins; supply devicesets become power and ground labels; frames are dropped. The board's Footprints come from Forward annotation of the imported Schematic, then each Eagle element sets position, rotation, side (`M` → B) and lock. Copper takes the net of its pads, and every Eagle signal is checked against the Schematic's nets: the import says which ones disagree, and checks the Schematic's Netlist against Eagle's nets pin for pin. A board without a schematic gets a stub Schematic (one symbol per part, net labels on its pins).
- **Board with no schematic** (either format): generate a stub Schematic, with one Component per Footprint and Global labels at each Pin carrying the board's net names, so ADR-0002 still holds. The report says so.

## 10. Storage

[ADR-0011](adr/0011-projects-live-in-an-app-managed-store.md). `platform.js` exposes one **Project store** contract with two backends:

- **The contract:** `listProjects() → [meta]`, `loadProject(id)`, `saveProject(id, text, meta)`, `deleteProject(id)`, `duplicateProject(id)`, plus `importFile()` / `exportFile(name, text)` for `.ecad` files on disk. `meta` is `{ id, name, modified, components, layers, thumb }`, where the thumbnail is a small PNG data URL.
- **Desktop (Electron):** a `projects` folder in the app's data directory holds `<id>.ecad` files and an `index.json` of the metadata. "Projects folder" opens it. User Libraries live in a sibling `libraries` folder.
- **Browser:** IndexedDB holds the Projects, their metadata, the user Libraries and the settings that outgrow localStorage.
- **Autosave:** about 1.5 s after the last change, and at once on Ctrl+S, on switching Project, and before the window closes. The save state reads "Saving…" / "All changes saved".
- **Thumbnail:** the Board if it has an Outline or Footprints, otherwise the first Sheet, rendered offscreen with the current Colour theme.
- **Start-up:** the last open Project is reopened. On the very first run, a new Project is created.

## 11. Agents (MCP server)

[ADR-0009](adr/0009-mcp-server-over-core-commands.md). `src/mcp/` holds the tool layer. It depends only on `core/` and `library/`, so it runs in Node.

- **Transports:**
  - `electrocad-mcp` (stdio): tools take a project path, and `open_project`/`save_project` manage the file.
  - The desktop app (Streamable HTTP on 127.0.0.1, off by default, per-install token) works on the open Project and routes every call through `history.transact('MCP: …')`, so the user sees the changes live and can undo them.
- **Read:**
  - the Project resource (JSON, read-only);
  - `list_parts`, `get_component`, `get_netlist`, `get_board_summary`;
  - `run_erc`, `run_drc`.
- **Library:** `create_part` (Units, Pins, graphics), `generate_footprint` (SOIC-n, headers, chips…), `create_footprint`, `set_preferred_footprints`, `save_to_library`.
- **Schematic:**
  - `add_sheet`;
  - `place_component(part, unit?, footprint?, value?, at?)`, which auto-places on a free spot when `at` is missing;
  - `connect_pins(['R1.2','U1.3'], net?)`, which joins Pins with Wire stubs and Net labels;
  - `add_wire`, `add_net_label`, `add_global_label`, `add_power`, `add_no_connect`;
  - `set_component` (Reference designator, Value, MPN, fields), `set_footprint`, `delete`.
- **Board:**
  - `set_stack`, `set_outline`, `apply_fab_preset`, `set_rules`, `set_net_class`;
  - `forward_annotate`, `place_footprint(ref, at, rot, side)`;
  - `route_track(net, layer, waypoints, width?)`, which runs through the Walkaround router and fails with the blocking object and its clearance;
  - `add_via`, `add_zone`, `delete`.
- **Fab output:** `generate_fab_output(options)`, which returns file names and writes a zip (headless) or offers it in the Gerber tab (desktop); `export_bom`, `export_pick_and_place`.
- **Errors:** every tool validates through the same commands as the UI. A failed call changes nothing and returns a precise, glossary-worded reason.
- **Tests:** the tool layer is pure (Project in, Project plus result out), so it is tested on the core seam. One smoke test drives the headless server end to end, from creating a Part to generating Gerbers.

## 12. AI chat

[ADR-0010](adr/0010-in-app-ai-chat-bring-your-own-key.md), built in #129 (ported from DabbleCAD Plus). `src/renderer/agent/` is the Agent tool layer (DOM-free: the tools, input checks, the Project summary), `src/renderer/ai/` the chat: the provider-neutral loop (`chat.js`), the adapters (`providers.js`), settings and keys (`config.js`, `settings.js`), `fetch_page` and the window. `electron/ai.js` is the desktop side. The user guide is [ai-chat.md](ai-chat.md). The tools built so far are listed there; the MCP server (§11), UI tools (select, zoom), routing (`route_track`) and fab output come later on the same layer.

- **Chat loop:** provider-neutral. It sends the system prompt, the Agent tool definitions (JSON Schema, converted per provider), the conversation, and a compact **Project summary** for the current turn. The summary covers the Workspace, the selection, a count and list of Components, the Nets, and the ERC/DRC counts. The loop runs tool calls through the tool layer and streams text and tool-call chips into the window until the model stops. Read-only tools let the model fetch more detail. **Attach view** adds a PNG of the current canvas.
- **Providers:** each adapter uses that provider's official SDK.
  - **Anthropic:** `@anthropic-ai/sdk`, default model `claude-opus-5-5` (model picker; the list comes from the Models API). Streaming with eager tool-input streaming (every input is checked against its schema before it runs), adaptive thinking with effort `medium` (a setting), `tool_choice: auto`, prompt caching on the system prompt and tools (the Project summary goes after the breakpoint), refusal handling (check `stop_reason`, with server-side fallbacks, `fallbacks: "default"`). **Web access** (on by default) adds Anthropic's `web_search` / `web_fetch` (`_20260209`) for datasheets; searches show as chips and cited pages as Sources.
  - **Local / OpenAI-compatible:** the `openai` SDK pointed at a user-supplied base URL (Ollama, LM Studio, or OpenAI itself, `https://api.openai.com/v1`). No key is needed for local endpoints. In the desktop app these models get `fetch_page`, which reads a public page and refuses anything on this computer or the local network.
- **Where calls run:**
  - **Desktop:** in the Electron main process (the renderer sends the request over IPC), so keys stay in the main process. Keys are encrypted with `safeStorage`.
  - **Browser:** directly from the page, using each SDK's explicit browser-access option. The CSP `connect-src` lists api.anthropic.com, api.openai.com and local servers (`localhost`, `127.0.0.1`, `[::1]`). Remote OpenAI-compatible URLs other than OpenAI's are desktop-only. Keys are kept in memory for the tab unless "Remember on this device" is ticked, in which case they are stored in the browser's storage, with a warning.
- **Edits:** each edit tool call runs as `history.transact('AI: …')`, which is one undo step (a change that fails part-way leaves nothing behind), and every reply has "Undo this reply": plain undo steps when nothing changed since, else the Project put back as it was before the reply, as one new step, after asking. Library changes (`create_part` and the like) are saved with the Library and aren't part of the Project's undo; those tools say so. With **Ask before edits** on, edit calls are held as Edit cards (Apply / Skip / Apply all); read tools still run straight away.
- **Errors:** tool errors go back to the model as tool results so it can correct itself. Provider errors (invalid key, rate limit, network) show inline with a retry, and nothing is applied.
- **Privacy:** the window footer names the provider and model and states that the Project summary, the tool results and any attached views are sent to them. Nothing is sent until the user sends a message.
- **Tests:** the tools are unit-tested on the core seam (`test/agent*.test.js`); the chat loop against a scripted provider (`test/ai-chat.test.js`); each adapter's request/response mapping with recorded-style streams (`test/ai-providers.test.js`). `tools/smoke-ai.js` runs the chat in the desktop app against `tools/fakeai.js`, a fake OpenAI-compatible server: keys stay in the main process, a turn reads the Project, and an edit waits as a card, is applied, and is undone with Undo this reply.

## 13. Milestones

| # | Milestone | Done when |
|---|---|---|
| **M1** | Scaffold | The app boots in a browser and in Electron; you can place parts, draw wires and see the live Netlist; save/open `.ecad`; undo/redo; netlist unit tests pass |
| M2 | Schematic complete | Multi-Sheet, local/global labels, power, no-connects, multi-Unit placement, ERC, hit-index, copy/paste, Symbol editor, print to PDF/SVG, generated starter Library |
| M3 | Board basics | Layer stack (2/4), Outline, Forward annotation, Footprint placement, Ratsnest, Footprint editor, Cross-probing |
| M4 | Routing and rules | Collision engine, Walkaround + Free routing, Vias, live Zones in a worker, Net classes, Fab presets, DRC |
| M5 | Fab output | Gerber/Excellon/BOM/PnP plus the Gerber viewer; golden-file tests — **first orderable board** |
| M6 | Push-and-shove | Shove mode (default) for Tracks and Vias, drag existing Tracks, spring-back |
| M7 | Interchange | KiCad (read 6+, write 9) and Eagle XML import/export of libraries, then schematics and boards, with loss reports |
| M8 | Polish | 3D preview (three.js, a 2D \| 3D switch on the Board toolbar), Back annotation, "Update from Library" diff, Electron packaging like DabbleCAD |

## 14. Open questions

None at present. All earlier questions were settled in the design review of 2026-11-24 (see ADR-0005 and ADR-0006).
