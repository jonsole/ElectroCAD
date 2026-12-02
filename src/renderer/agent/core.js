// The Agent tool layer's core (#129, ADR-0009, ADR-0010): what a tool is, how one runs, and the
// helpers every tool shares. DOM-free: the in-app AI chat uses it now, an MCP server later.
//
// A tool is { name, description, inputSchema, kind: 'read' | 'edit' | 'ui', undoable? (false: an edit
// outside the Project, such as a Library's), summary?(input), run(ctx, input) }.
// `ctx` is what the tools work on:
//   project()          the open Project
//   edit(label, fn)    one undo step: History.transact (a failure part-way leaves nothing behind)
//   libraries()        every Library the user has: the built-in ones and their own
//   fills()            the board's Zone fills (id -> { polys }), for DRC; optional
//   workspace()        'schematic' | 'board' | 'library'; optional
//   saveLibrary(lib)   keep a changed (or new) Library of the user's; optional
//   history            { top() (the newest undo step's label, or null), undo() } for undo_ai_edit; optional
//   ui                 { select(refs), zoomTo(refs), switchWorkspace(id) } for 'ui' tools; optional
// Tool inputs and results use mm and degrees, +Y down as on screen; the Project's nm stay inside.

import { checkSchema } from './schema.js';

/** A mistake the model can act on: its message goes back as the tool's result. */
export class ToolError extends Error {}

/** nm -> mm (to 0.001 mm). */
export const toMm = (nm) => Math.round(nm / 1000) / 1000;
/** mm -> nm. */
export const toNm = (mm) => Math.round(mm * 1e6);
/** A point in nm as [x, y] in mm. */
export const ptMm = (p) => (p ? [toMm(p[0]), toMm(p[1])] : null);

/** Run an edit as one undo step labelled "AI: …". */
export function aiEdit(ctx, label, fn) {
  return ctx.edit(`AI: ${label}`, fn);
}

/** The tool called `name` among `tools`, or null. */
export const toolByName = (name, tools) => tools.find((t) => t.name === name) || null;

/**
 * Run tool `name` with `input`: check the input against its schema, run it, and catch its mistakes.
 * Resolves to { ok: true, result, edited } or { ok: false, error } (a sentence for the model).
 */
export async function runTool(ctx, name, input, tools) {
  const tool = toolByName(name, tools);
  if (!tool) return { ok: false, error: `There's no tool called "${name}".` };
  const problems = checkSchema(tool.inputSchema, input ?? {});
  if (problems.length) return { ok: false, error: `The input isn't right: ${problems.join('; ')}.` };
  try {
    const result = await tool.run(ctx, input ?? {});
    // `edited`: an undo step in the Project (a Library change isn't one: undoable false)
    return { ok: true, result: result ?? 'Done.', edited: tool.kind === 'edit' && tool.undoable !== false };
  } catch (e) {
    if (e instanceof ToolError) return { ok: false, error: e.message };
    console.error(`Agent tool ${name} failed`, e);
    return { ok: false, error: `${name} failed: ${e?.message || e}` };
  }
}

/** Keep a list short for the model: the first `n`, and how many more there are. */
export function capped(list, n, noun) {
  return list.length > n ? { items: list.slice(0, n), more: `${list.length - n} more ${noun}: narrow it with a query.` } : { items: list };
}
