// The Agent's undo (#129): take back its own last edits ("AI: …" undo steps), so it can fix a
// mistake itself. Only while they are the newest steps: it never undoes the user's own edits. DOM-free.

import { ToolError } from './core.js';

export const UNDO_TOOLS = [
  {
    name: 'undo_ai_edit', kind: 'edit', summary: (i) => `Undo ${i.steps || 1} AI step${(i.steps || 1) === 1 ? '' : 's'}`,
    description: 'Take back your own last edits to the project (each tool call that changed it is one step), newest first. It stops at an edit the user made, and can\'t undo library changes (create_part, create_footprint…).',
    inputSchema: { type: 'object', additionalProperties: false, properties: { steps: { type: 'integer', minimum: 1, maximum: 20, description: 'How many (default 1)' } } },
    run(ctx, { steps = 1 }) {
      const h = ctx.history;
      if (!h) throw new ToolError('Undo isn\'t available here.');
      const undone = [];
      while (undone.length < steps) {
        const label = h.top();
        if (!label || !label.startsWith('AI: ')) break;
        h.undo();
        undone.push(label.slice(4));
      }
      if (!undone.length) throw new ToolError(h.top() ? `The last change is the user's own (${h.top()}): ask them before undoing it.` : 'There\'s nothing to undo.');
      return { undone, ...(undone.length < steps ? { note: 'Stopped at a change that isn\'t yours.' } : {}) };
    },
  },
];
