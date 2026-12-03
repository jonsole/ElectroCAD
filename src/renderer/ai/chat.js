// The provider-neutral chat loop (#129, ADR-0010), ported from DabbleCAD Plus (see NOTICE). For each
// user message: send the conversation with this turn's Project summary, stream the reply, run the
// tool calls through the Agent tool layer (or hold edits as cards in Ask mode), send the results
// back, and repeat until the model stops. DOM-free: the chat window listens with session.on(fn):
//   { type: 'user', msg } | { type: 'reply', reply } (a new assistant reply starts)
//   { type: 'text', reply, text } (streamed text so far) | { type: 'chip', reply, chip } (added or changed)
//   { type: 'card', reply, card } (an Ask-mode edit waiting, or decided) | { type: 'done', reply }
//   { type: 'error', reply, error } | { type: 'busy', busy }

import { AGENT_TOOLS, runTool, toolByName, projectSummary } from '../agent/index.js';
import { FETCH_PAGE, pageFetchAvailable } from './webtool.js';
import { makePdfTool } from './pdftool.js';
import { AiError, addUsage } from './providers.js';
import { BUILTIN_LIBRARIES } from '../library/starter.js';

export const SYSTEM_PROMPT = `You are the electronics design assistant inside ElectroCAD, a schematic capture and 2/4-layer PCB layout app. You help the user by answering questions about their design and by changing it with the tools you have, which use the same commands as the user.

How ElectroCAD works:
- A Project has a Schematic (one or more sheets) and a Board. The schematic is the source of truth for connections: nets come from wires, net labels, global labels and power symbols. The board follows the schematic when the user (or you) updates it.
- A Component is a placed Part, named by its Reference designator (R1, U3). A Part has Units (each shows a Symbol; an op-amp has several) and Footprint variants (0805, SOIC-8…), each with a Connect table saying which pad each pin goes to. Parts come from Libraries: the built-in ones (passives, semiconductors, connectors, ICs, 74 series logic) and the user's own.
- Lengths in tools are in mm, angles in degrees, with +Y down as on screen. The schematic grid is 1.27 mm.
- Pins are named (VCC, GND, 1, 2…); the number shown on a placed pin is its pad.

How to work:
- Read before you edit: the summary in each message lists the components and nets; use get_component, get_net, list_parts, list_footprints and the rest when you need more. ERC (run_erc) checks the schematic and DRC (run_drc) the board: use them to find and explain problems.
- Use the tools for every change. Each edit is one undo step the user can take back, so make reasonable choices instead of asking about details; ask only when the request is genuinely unclear.
- Prefer few, precise tool calls. Connect pins by net name (connect_pins) rather than drawing wires.
- Keep the schematic tidy and on the page: get_sheet gives the paper's draw area, where everything is, and the problems a picture would show (off the page, overlaps, wires through parts, shorts). Check it after placing and connecting, and fix what it reports: move parts with move_component (their wires follow), delete stray wires and labels with delete_schematic_items, or use a bigger paper (set_paper).
- If an edit of yours went wrong, take it back with undo_ai_edit rather than patching around it.
- The project's notes (in the summary, when it has some) are what the user and earlier chats decided: follow them. Write to them (write_project_notes) only when the user asks you to note or save something; keep each item short and dated.
- New parts: look for one first (list_parts, with all: true); if none fits, make it with create_part, its pins on the pads from the datasheet, and check the connect table it reports.
- The board follows the schematic only when updated: after changing the schematic, run update_board before placing footprints or running DRC.
- Copper: get_pads gives pad positions and nets; add_track runs from pad to pad through the points you give (45° or 90° corners), add_via changes layer, add_zone pours a plane (e.g. GND on the bottom), list_copper and delete_copper find and remove them. For many nets, autoroute routes them for you; hand-route the critical ones (decoupling, power) first. Run run_drc after routing and fix what it finds.
- A footprint no library has: make it from the datasheet's land pattern with create_footprint, then give it to a part.
- To fix a footprint (a pad in the wrong place, a body or courtyard that doesn't match the part), change it in place: get_footprint, then edit_pads and set_footprint_outline. Fix the footprint to match the datasheet rather than bending the 3D model to fit a wrong footprint. A built-in one is copied first (create_footprint kind copy).
- 3D models: a footprint you make gets a generated model; check it with get_footprint_model and, from the datasheet's package drawing, change its numbers or build it from shapes with set_footprint_model (body, leads onto their pads, pin-1 mark, lens…); change a few shapes by name with edit_model_shapes (move, resize, add, remove; snap a lead onto the body). Shapes can be holes (cut out of what they overlap: a connector's opening), extrusions can run along y or x (a USB-C shell: a stadium profile run back along y, with a smaller stadium hole), and boxes can have rounded edges. Look at what you built with render_footprint_model (xray shows leads inside a body) and fix what's wrong before you say it's done. Then update_from_library so placed components show it.
- Keep replies short and plain: say what you found or what you changed, with references and values. Don't repeat the summary back.
- If you have web tools (web_search and web_fetch, or fetch_page), use them for facts you need, such as a part's pinout, package or ratings from its datasheet. Say where the numbers came from.
- For a footprint's or a model's sizes, read the datasheet's drawing with read_pdf_pages (the PDF's address, or a PDF the user attached): list its pages first, then look at the package drawing and land pattern pages. Don't guess a size the drawing gives.
- You can't order parts, send files to a manufacturer or change the user's settings.`;

const MAX_STEPS = 30;

/**
 * The undo history the chat needs, over the app's History: where it is now (the top undo step, by
 * identity), whether a step is still there, undo, a copy of the Project, and putting a copy back
 * as one new undo step.
 */
export function historyFor(app) {
  const h = app.history;
  return {
    current: () => h.undoStack.at(-1) || null,
    has: (s) => s === null || h.undoStack.includes(s),
    canUndo: () => h.canUndo,
    undo: () => h.undo(),
    snapshot: () => structuredClone(app.project),
    restore: (snap) => h.transact('AI: put back as before the reply', (p) => {
      for (const k of Object.keys(p)) delete p[k];
      Object.assign(p, structuredClone(snap));
    }),
  };
}

/** What the AI works on: the app's open Project, its Libraries and History. */
export function scopeFor(app) {
  const ctx = {
    project: () => app.project,
    edit: (label, fn) => app.edit(label, fn),
    libraries: () => [...BUILTIN_LIBRARIES, ...(app.libraries || [])],
    fills: () => app.workspace?.('board')?.editor?.zoneFiller?.fills || new Map(),
    // the autorouter in a worker, so the window stays live while it works (#137)
    autoroute: async (project, fills, opts) => (await import('../board/autorouteRun.js')).runAutoroute(project, fills, opts).done,
    workspace: () => app.active?.id || null,
    // the open Footprint editor shows what the AI changed (and won't write its old copy back)
    // pictures of a footprint's 3D model (render_footprint_model), drawn offscreen
    renderModel: async (fp, opts) => (await import('../view/render3d.js')).renderFootprint(fp, opts),
    saveLibrary: async (lib) => { await app.saveLibrary(lib); app.libraryTab?.fpe?.syncFromLibrary?.(lib); app.libraryTab?.refresh?.(); },
    history: { top: () => app.history.undoStack.at(-1)?.label || null, undo: () => app.history.undo() },
    ui: app.aiUi || null,
  };
  return { ctx, tools: AGENT_TOOLS, summary: () => projectSummary(ctx), history: historyFor(app) };
}

/**
 * An assistant message without its thinking blocks. Anthropic signs each one for the conversation it
 * was made in (the system prompt, the tools, the messages before it), so one from a saved chat is
 * refused once anything there differs: a newer app with more tools, a picture left out of the saved
 * copy. Earlier turns don't need them. A message with nothing else left sends its content instead.
 */
function withoutThinking(m) {
  const raw = m.role === 'assistant' && m.raw?.anthropic;
  if (!Array.isArray(raw) || !raw.some((b) => b.type === 'thinking' || b.type === 'redacted_thinking')) return m;
  const rest = raw.filter((b) => b.type !== 'thinking' && b.type !== 'redacted_thinking');
  const { raw: _r, ...plain } = m; void _r;
  return rest.length ? { ...m, raw: { ...m.raw, anthropic: rest } } : plain;
}

export class ChatSession {
  /**
   * getScope(): { ctx, tools, summary(), history } (see scopeFor). getProvider(): resolves to a
   * provider (providers.js). opts.askBeforeEdits(): true to hold edits as cards.
   */
  constructor(getScope, getProvider, { askBeforeEdits = () => false } = {}) {
    this.getScope = getScope;
    this.getProvider = getProvider;
    this.askBeforeEdits = askBeforeEdits;
    this.tools = [...AGENT_TOOLS];
    this.messages = [];     // the conversation sent to the provider
    this.turns = [];        // what the window shows: { kind: 'user', text, image } and the replies (kind 'reply')
    this.listeners = new Set();
    this.busy = false;
    this.abort = null;
    this.files = new Map(); // PDFs attached in this chat: name -> { name, bytes } (not saved with it)
    const native = typeof window !== 'undefined' ? window.electroNative || null : null;
    this.pdfTool = makePdfTool({
      open: async (bytes) => (await import('./pdfdoc.js')).openPdf(bytes),
      fetchBytes: native?.aiWebFetchBytes ? (url) => native.aiWebFetchBytes(url) : null,
      files: () => this.files,
    });
  }

  /** Keep a PDF for read_pdf_pages: its name in this chat (made unique). */
  attachFile(name, bytes) {
    const same = [...this.files.values()].find((f) => f.bytes === bytes);
    if (same) return same.name; // sent again (Retry)
    let n = name, k = 1;
    while ([...this.files.keys()].some((x) => x.toLowerCase() === n.toLowerCase())) n = name.replace(/(\.pdf)?$/i, ` (${++k})$1`);
    this.files.set(n, { name: n, bytes });
    return n;
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(ev) { for (const fn of this.listeners) { try { fn(ev); } catch (e) { console.error(e); } } }

  reset() {
    this.stop();
    this.messages = [];
    this.turns = [];
    this.files = new Map();
  }

  /** Carry on a saved chat (history.js): its conversation, and its turns to show (they can't be undone). */
  load(chat) {
    this.reset();
    this.messages = structuredClone(chat.messages || []).map(withoutThinking);
    this.turns = structuredClone(chat.turns || []).map((t) => (t.kind === 'reply' ? { ...t, cards: [], done: true, edits: 0, restored: true } : t));
  }

  stop() {
    if (this.abort) this.abort.abort();
    // an Ask-mode card left waiting counts as skipped
    if (this._pending) for (const c of [...this._pending]) c.decide(false);
  }

  /** Send a user message (text, optional image { mediaType, data }). Resolves when the reply is finished. */
  async send(text, { image, pdf } = {}) {
    if (this.busy) throw new Error('Wait for the current reply (or press Stop).');
    const scope = this.getScope();
    this.scope = scope;
    const userMsg = { role: 'user', content: [{ type: 'text', text }] };
    if (image) userMsg.content.push({ type: 'image', mediaType: image.mediaType, data: image.data });
    // a PDF goes to read_pdf_pages, not into the message: the AI picks the pages it needs
    const file = pdf ? this.attachFile(pdf.name, pdf.bytes) : null;
    if (file) userMsg.content.push({ type: 'text', text: `[The user attached a PDF, "${file}" (${Math.max(1, Math.round(pdf.bytes.length / 1024))} KB). Read it with read_pdf_pages, file "${file}".]` });
    // the Project as it is now goes after the user's words (after the cache breakpoint)
    userMsg.content.push({ type: 'text', text: `<project_summary>\n${JSON.stringify(scope.summary())}\n</project_summary>` });
    this.turns.push({ kind: 'user', text, image: !!image, ...(file ? { file } : {}) });
    this.emit({ type: 'user', msg: { text, image, file } });

    const reply = {
      id: Math.random().toString(36).slice(2),
      kind: 'reply', text: '', chips: [], cards: [], sources: [], error: null, refusal: null, done: false,
      history: scope.history, before: scope.history.current(), beforeState: scope.history.snapshot(), after: null, edits: 0,
    };
    this.turns.push(reply);
    this.emit({ type: 'reply', reply });
    this.messages.push(userMsg);
    const sentFrom = this.messages.length - 1;
    this._setBusy(true);
    this.abort = new AbortController();
    try {
      const provider = await this.getProvider();
      // fetch_page for models without their own web tools (desktop only)
      this.extra = [...(pageFetchAvailable && !provider.web ? [FETCH_PAGE] : []), this.pdfTool];
      this.tools = [...scope.tools, ...this.extra];
      for (let step = 0; step < MAX_STEPS; step++) {
        if (this.abort.signal.aborted) throw new AiError('cancelled', 'Stopped.');
        const res = await provider.stream({
          system: SYSTEM_PROMPT,
          tools: this.tools,
          messages: this.messages,
          signal: this.abort.signal,
          onText: (t) => { reply.text += t; this.emit({ type: 'text', reply, text: reply.text }); },
          onToolStart: (name, id, info) => {
            // Anthropic's web tools show as chips straight away; their results come with the reply
            if (info && info.server && !reply.chips.some((c) => c.id === id)) {
              const chip = { id, name, input: {}, status: 'running', result: null, web: true };
              reply.chips.push(chip);
              this.emit({ type: 'chip', reply, chip });
            }
          },
        });
        if (res.usage) { reply.usage = addUsage(reply.usage, res.usage); reply.model = provider.model || reply.model; }
        if (res.stopReason === 'refusal') {
          reply.refusal = res.refusal || 'The model declined this request.';
          // the turn that was declined leaves the conversation, so the next message starts clean
          this.messages.length = sentFrom;
          break;
        }
        for (const w of res.server || []) {
          let chip = reply.chips.find((c) => c.id === w.id);
          if (!chip) { chip = { id: w.id, name: w.name, web: true }; reply.chips.push(chip); }
          Object.assign(chip, { input: w.input, status: w.error ? 'error' : 'ok', result: w.error ? `Failed: ${w.error}` : (w.results || []) });
          this.emit({ type: 'chip', reply, chip });
        }
        for (const src of res.sources || []) if (!reply.sources.some((x) => x.url === src.url)) reply.sources.push(src);
        if (res.content.length || (res.raw && res.raw.anthropic && res.raw.anthropic.length)) this.messages.push({ role: 'assistant', content: res.content, raw: res.raw });
        if (res.stopReason === 'pause') continue;   // a web search paused part-way: send it back to carry on
        const calls = res.content.filter((c) => c.type === 'tool_call');
        if (!calls.length) {
          if (res.stopReason === 'max_tokens') reply.text += '\n\n(The reply was cut off: it was too long.)';
          break;
        }
        // every result of this turn goes back in one message
        const results = [];
        for (const call of calls) results.push(await this._runCall(reply, call));
        this.messages.push({ role: 'tool', results });
        if (step === MAX_STEPS - 1) reply.text += '\n\n(Stopped after many steps. Ask me to carry on if it isn\'t finished.)';
      }
    } catch (e) {
      const stopped = this.abort && this.abort.signal.aborted;
      const err = stopped ? new AiError('cancelled', 'Stopped.') : e instanceof AiError ? e : new AiError((e && e.kind) || 'other', (e && e.message) || String(e));
      reply.error = err;
      // keep the conversation valid for the next message: drop an unanswered tail
      this._trimUnanswered(sentFrom);
      this.emit({ type: 'error', reply, error: err });
    } finally {
      reply.done = true;
      reply.after = scope.history.current();
      this.abort = null;
      this._setBusy(false);
      this.emit({ type: 'done', reply });
    }
    return reply;
  }

  /** Tool calls that never got results (a cancel mid-way) would make the next request invalid. */
  _trimUnanswered(sentFrom) {
    const last = this.messages[this.messages.length - 1];
    if (last && last.role === 'assistant' && last.content.some((c) => c.type === 'tool_call')) this.messages.pop();
    if (this.messages.length === sentFrom + 1 && this.messages[sentFrom].role === 'user') this.messages.length = sentFrom;
  }

  async _runCall(reply, call) {
    const scope = this.scope;
    const tool = toolByName(call.name, this.tools);
    const chip = { id: call.id, name: call.name, input: call.input, status: 'running', result: null };
    reply.chips.push(chip);
    this.emit({ type: 'chip', reply, chip });
    const finish = (ok, payload, extra = {}) => {
      // a result's pictures (render_footprint_model) travel beside its text, not inside the JSON
      let images = null;
      if (payload && typeof payload === 'object' && Array.isArray(payload.images)) ({ images, ...payload } = payload);
      chip.status = ok ? 'ok' : extra.skipped ? 'skipped' : 'error';
      chip.result = payload;
      if (images?.length) chip.images = images;
      this.emit({ type: 'chip', reply, chip });
      return { id: call.id, name: call.name, content: typeof payload === 'string' ? payload : JSON.stringify(payload), ...(images?.length ? { images } : {}), isError: !ok };
    };
    if (call.inputError) return finish(false, call.inputError);
    if (!tool) return finish(false, `There's no tool called "${call.name}".`);
    if (tool.kind === 'edit' && this.askBeforeEdits()) {
      const ok = await this._ask(reply, chip, tool, call);
      if (!ok) return finish(false, 'The user skipped this edit: it was not made.', { skipped: true });
    }
    const r = await runTool(scope.ctx, call.name, call.input, this.tools);
    if (r.ok && r.edited) reply.edits++;
    return r.ok ? finish(true, r.result) : finish(false, r.error);
  }

  /** Ask mode: hold the edit as a card until the user applies or skips it. */
  _ask(reply, chip, tool, call) {
    return new Promise((resolve) => {
      const card = {
        id: call.id, name: call.name, input: call.input,
        summary: tool.summary ? tool.summary(call.input) : call.name.replace(/_/g, ' '),
        state: 'waiting',
        decide: (apply) => {
          if (card.state !== 'waiting') return;
          card.state = apply ? 'applied' : 'skipped';
          this._pending.delete(card);
          this.emit({ type: 'card', reply, card });
          resolve(apply);
        },
      };
      this._pending = this._pending || new Set();
      this._pending.add(card);
      chip.status = 'waiting';
      reply.cards.push(card);
      this.emit({ type: 'card', reply, card });
      if (this._applyAll) card.decide(true);
    });
  }

  /** Apply every waiting card, and the ones still to come in this reply. */
  applyAll() {
    this._applyAll = true;
    for (const c of [...(this._pending || [])]) c.decide(true);
  }

  _setBusy(on) {
    this.busy = on;
    if (!on) this._applyAll = false;
    this.emit({ type: 'busy', busy: on });
  }

  /**
   * Take back everything a reply changed. Straight undo steps when nothing happened since;
   * otherwise (the user carried on editing) the Project goes back to how it was before the reply,
   * as a new undo step, if `force`.
   */
  undoReply(reply, { force = false } = {}) {
    const h = reply.history;
    if (!reply.edits) return { ok: false, reason: 'nothing' };
    if (this.canUndoCleanly(reply)) {
      while (h.current() !== reply.before && h.canUndo()) h.undo();
      return { ok: true };
    }
    if (!force) return { ok: false, reason: 'changed-since' };
    h.restore(reply.beforeState);
    return { ok: true };
  }

  /** Can this reply still be taken back with plain undo steps? */
  canUndoCleanly(reply) {
    const h = reply.history;
    return !!reply.edits && h.current() === reply.after && h.has(reply.before);
  }
}
