// The Agent's project notes (#129): plain text kept in the Project (its `notes`), shown in the AI
// chat's Notes and sent with every message, so a new chat knows what was decided. The AI reads
// them, and writes them only when the user asks. DOM-free.

import { ToolError, aiEdit } from './core.js';

export const NOTES_IN_SUMMARY = 4000; // characters of notes each message carries

/** The notes as each message's summary carries them: whole, or the start and how to read the rest. */
export function notesForSummary(p) {
  const n = p.notes || '';
  if (!n) return null;
  return n.length <= NOTES_IN_SUMMARY ? n : `${n.slice(0, NOTES_IN_SUMMARY)}\n… (${n.length - NOTES_IN_SUMMARY} more characters: read them with get_project_notes)`;
}

export const NOTES_TOOLS = [
  {
    name: 'get_project_notes', kind: 'read',
    description: 'The project\'s notes in full (the summary carries only their start when they are long).',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    run: (ctx) => ({ notes: ctx.project().notes || '' }),
  },
  {
    name: 'write_project_notes', kind: 'edit', summary: (i) => (i.mode === 'replace' ? 'Rewrite the project notes' : 'Add to the project notes'),
    description: 'Write the project\'s notes, kept in the project file and sent with every message (so later chats know them). Only when the user asks, e.g. "note that…", "save what we decided", "tidy the notes". append (default) adds a paragraph at the end; replace rewrites them all (read them first). Plain text; short, dated items read best.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['text'], properties: { text: { type: 'string', description: 'The text to add, or the whole notes for replace' }, mode: { type: 'string', enum: ['append', 'replace'] } } },
    run(ctx, { text, mode = 'append' }) {
      const t = String(text).replace(/\s+$/, '');
      if (!t && mode === 'append') throw new ToolError('There is nothing to add.');
      return aiEdit(ctx, mode === 'replace' ? 'rewrite the project notes' : 'add to the project notes', (p) => {
        const next = mode === 'replace' ? t : [p.notes || '', t].filter(Boolean).join('\n\n');
        if (next) p.notes = next; else delete p.notes;
        return { notes: next.length > 600 ? `…${next.slice(-600)}` : next, length: next.length };
      });
    },
  },
];
