# AI chat

The **AI** button (sparkle) in the top bar, or **Ctrl+I**, opens a floating chat window in every
workspace. Ask about your project ("what's on net VCC?", "why does ERC complain about U1?"), or say
what to change ("add a 10k pull-up from U1's reset pin to 3V3", "make a part for an LM7805 in TO-220",
"update the board and put the connectors on the left edge"). The AI changes the project with the same
commands you use (#129, [ADR-0010](adr/0010-in-app-ai-chat-bring-your-own-key.md)).

- Every change it makes to the project is one undo step named "AI: …", and **Undo this reply** takes
  back a whole reply. If you changed the project since, it asks first, then puts the project back as
  it was before the reply (one more undo step).
- Tick **Ask before edits** to approve each change (Apply / Skip / Apply all).
- Each tool call shows as a chip in the reply: open it to see what the AI read or changed.
- **Chats are saved on this computer** as you go (desktop: the app's data folder; browser: this
  browser's storage). They don't go with the project file. **Chats** (the list button) shows the
  open project's chats: open one to read it or carry on, rename or delete it. **New chat** starts
  afresh and keeps the old one. A chat carried on sends its conversation again with the project as
  it is now; its earlier replies can't be undone from the window. Pictures of the view aren't kept.
  Opening another project starts a new chat for it.
- **Project notes** (the note button) are kept in the project file and sent with every message, so
  a new chat knows what was decided. Edit them there, or ask the AI ("note that we use an LDO for
  3V3", "tidy the notes"): it writes them only when asked, as one undo step.
- **Attach view** sends a picture of the canvas with your next message. **Stop** ends a reply.

## Setting up

Settings → AI:

- **Anthropic (Claude)**: paste an API key from console.anthropic.com, then **Test connection**.
  The default model is `claude-opus-5-5`; **Effort** trades speed and cost against care. **Web
  access** (on by default) lets the AI search the web and read pages, such as a part's datasheet;
  Anthropic runs the searches ($10 per 1,000, plus the text read), and cited pages are listed as
  Sources. An admin may need to turn web search on in the Claude Console.
- **Local / OpenAI-compatible**: a server such as Ollama (`http://localhost:11434/v1`) or LM Studio
  (`http://localhost:1234/v1`), or OpenAI itself (`https://api.openai.com/v1` with your key). Pick a
  model from the list. In the browser a local server must be on this computer; the desktop app can
  use one elsewhere. In the desktop app these models can read a public web page (`fetch_page`); it
  refuses anything on this computer or the local network.

## What it can do

- **Datasheets (#151):** the AI can read a datasheet's drawings, such as package dimensions and the
  recommended land pattern, instead of guessing sizes. Attach a PDF with the **PDF** button beside the
  camera (it goes with your next message), or, in the desktop app, the AI downloads one from the web
  (public addresses only, up to 40 MB). It first gets the page list with each page's text, with the
  drawing pages marked, then asks for the pages it needs: up to 4 at a time, each sent as a picture
  (about 1,500 pixels; a region of one page can be drawn bigger for small print) beside its text.
  Only the pages it asks for are sent, which keeps the cost down. pdf.js is loaded only when a PDF is
  opened. A saved chat keeps a note that a PDF was attached, not the PDF: attach it again to read it.

- **Read:** a summary of the project, components, nets, the parts and footprints in your libraries
  (search with wildcards, `74HC*`), ERC and DRC, and the board.
- **Schematic:** place parts (in free space on the page, clear of the title block, when no position
  is given; every unit of a multi-unit part), set values, footprints and fields (MPN…), move
  components (their wires follow; the stubs and labels `connect_pins` drew move with the part) and
  delete them, and **connect pins by net name**: each pin gets a short wire and a label (a power
  symbol for rails like VCC or +3V3, a ground symbol for GND). Pins are named `REF.PIN`, by pin name
  or pad number (`R1.1`, `U1.VCC`), and `U1A.OUT` or `U1.A.OUT` for one unit of several. No-connect
  marks and labels too.
- **Sheet:** `get_sheet` gives the paper size and the area to draw in, each part's box, every wire,
  label and no-connect by id, and the problems a picture would show: things off the page or on the
  title block, overlapping parts and labels, wires through a part's body, and **shorts** (two net
  names joined, with the labels and wires that carry them). The AI can delete wires, labels and
  no-connects by id to fix one, and change the paper size.
- **Library:** make a part in one of your libraries (a new "My parts" if you have none): its units
  with generated symbols (an IC box with pins left and right, or a resistor, capacitor, diode, LED,
  op-amp, power unit), a footprint from any library, and its pins on the datasheet's pads. It reports
  the connect table so it can check itself. It can **make footprints** too: a standard package from
  a few numbers (chip, SOIC, DIP, header, QFN, QFP) or any pads it lists from the datasheet's land
  pattern, with body, silk, pin-1 mark and courtyard. It can also add footprints to a part, fix which
  pad a pin goes to, and choose which libraries the project uses. **Library changes are saved with
  the library and aren't undone by Undo this reply**: change or delete the part or footprint in the
  Library tab.
- **Changing footprints (#148):** the AI can read a footprint whole (get_footprint), change its pads
  one at a time (move, resize, reshape, turn, change the drill, renumber, add, delete), and set its
  body outline and courtyard from the datasheet. The silkscreen, pin-1 mark and courtyard are drawn
  again round them, a generated 3D model follows the body, and parts using the footprint follow a
  renumbered pad (and say which pin lost its pad). Built-in footprints are copied into your library
  first. If the footprint is open in the Footprint editor, the change shows there at once and Undo
  there takes it back. Like other library changes, Undo this reply doesn't.
- **3D models:** a footprint the AI makes gets a generated 3D model. It can read a footprint's model
  (pads, body outline, the model's size and height, problems such as leads off their pads, and the
  model families that fit) and, from the datasheet's package drawing, change the generator's numbers
  and colours or build the model from shapes: boxes, cylinders, extruded outlines and leads (a body,
  leads onto their pads, a pin-1 mark, a lens…). Like other library changes these are saved with the
  library and aren't undone by Undo this reply. Placed components keep their copy until the AI (or
  you) updates them from the library, which is one undo step.
- **Looking at a model (#147):** the AI can look at a footprint's 3D model as you would: one picture
  of it on a piece of board with its pads, from the front left (iso) and square-on from the top,
  front and side, with rulers in the footprint's mm. **X-ray** makes everything but the leads
  see-through, to show leads under a body or shell. The picture shows in the tool's box in the chat
  (click it to see it bigger); saved chats don't keep it. For small details it takes a **close-up**
  (#157): the views frame just the shapes it names and pads (pad:3), with the rest of the model drawn
  round them and the rulers covering only that region; it can zoom in further and make one view up
  to 800 pixels. The model's problems now include a lead
  hidden inside a body or shell, and a pad a body sits on with no lead or terminal on it; and (#155) a
  shape that floats with nothing joining it to the board, a lead that doesn't start on a body, and a
  model more than 0.2 mm off the footprint's body outline on a side.
- **Changing a model's shapes (#156):** the AI can change a few shapes of a model and leave the rest
  as they are, by the shapes' names: move one by an offset, change any of its numbers, rename it, add
  shapes (a tab, a mark) and take shapes away. A generated model is turned into its shapes first. A
  name used twice is picked by its place in the list (#2). A lead asked to **snap** starts on the
  nearest body: on its side over the pad, a third of the way up, or from where it was given (out to
  the side facing its pad when that's inside the body). Boxes and cylinders snap to their box, and
  extrusions to their outline's box. The result lists the shapes and the model's problems.
- **Holes, axes and rounded shapes (#149):** any shape the AI builds can be a **hole**, cut out of the
  shapes it overlaps (a USB-C shell's opening, a recess). An extrusion can run along x or y as well as
  up (its outline is then [x, z] seen from the front, or [y, z] from the side), so a connector's shell
  is its front outline run back along y. A box can have its upright edges rounded (`radius`) or all
  its edges (`edgeRadius`). An outline can have arcs (a point [a, b, through a, through b] curves to
  [a, b]), or be a ready-made **profile**: a stadium (a USB-C opening), a rounded rectangle or a
  rectangle, by its size and centre. get_footprint_model gives the same fields back.
  **fit_body** fits a box to the body outline on the fab layer, its size and centre seen from above
  (#155): the fix for a model that reaches past, or stops short of, the outline. If the
  footprint is open in the Footprint editor, the change shows there and Undo there takes it back.
- **Board:** update the board from the schematic, set a rectangular outline (rounded corners if you
  like), place a footprint (position, rotation, side, lock), and arrange footprints inside the
  outline or along one of its edges.
- **Copper:** read a footprint's pads (position, size, layers, net), add tracks from pad to pad
  through given points, vias, and zones (a GND pour over the board, a rectangle or a polygon), list
  them by id and delete them, or rip up a net. A track between pads of different nets, or a via on
  another net's copper, is refused. The autorouter can route the rest (#137).
- **Notes:** read the project notes, and add to or rewrite them when you ask.
- **Undo:** the AI can take back its own last edits (`undo_ai_edit`). It stops at an edit you made,
  and can't undo library changes.
- Not yet: fab output, selecting and zooming to what it did, a rendered picture
  of the sheet for the AI (you can still **Attach view**), and the MCP server for outside AI apps
  (ADR-0009), all on the same tools.

## Privacy and safety

- Each message sends a summary of the project (its notes, components, nets, libraries, the board, ERC counts)
  and the results of the AI's tool calls to the provider. **Attach view** adds a picture. The
  window's footer says where it goes.
- Desktop: keys are encrypted with the system keychain and stay in the main process, which makes the
  provider requests; the window never sees them. An Anthropic key can only go to api.anthropic.com,
  and a local server's key only to the server it was saved for.
- Browser: the key is kept for the open tab only, unless you tick **Remember on this device**.

## Code

- `src/renderer/agent/`: the tool layer. `core.js` (what a tool is, running one, mm), `read.js`
  (read tools and the summary), `sheet.js` (layout and problems), `schematic.js`, `library.js`,
  `models.js` (3D models), `board.js`, `copper.js` (pads, tracks, vias, zones), `notes.js`, `undo.js`, `schema.js` (input checks).
- `src/renderer/ai/`: `chat.js` (the loop and the system prompt), `history.js` (saved chats), `providers.js` (Anthropic and
  OpenAI-compatible adapters), `config.js` (settings, keys, the desktop request bridge), `window.js`,
  `settings.js`, `webtool.js` (`fetch_page`), `pdftool.js` (`read_pdf_pages`) and `pdfdoc.js` (pdf.js).
- `electron/ai.js`: keys and requests on the desktop; `electron/main.js` keeps saved chats in
  `<userData>/chats/`.
- Tests: `test/agent*.test.js`, `test/ai-chat.test.js`, `test/ai-providers.test.js`, and
  `tools/smoke-ai.js` against `tools/fakeai.js`.

Ported from DabbleCAD Plus's AI chat (see NOTICE).
