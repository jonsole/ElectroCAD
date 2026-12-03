// Saved AI chats (#129): a chat as it is kept on this computer (platform.chats), and back. A chat
// keeps the conversation sent to the provider (so it can be continued) and its turns as the window
// shows them (your messages; each reply's text, tool chips, sources and error). Pictures of the view
// aren't kept: a note stands in for them. DOM-free.

const PICTURE_NOTE = '[A picture of the view was attached here; it is not kept with saved chats.]';
const TOOL_PICTURE_NOTE = '[The picture this tool made is not kept with saved chats: make it again to look.]';
const MAX_SHOWN = 6000; // a chip's result as kept for showing (the conversation keeps it whole)

/** A new chat id (safe as a file name). */
export const newChatId = () => `c${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** A chat's title from its first message: its first line, cut to 60 characters. */
export function chatTitle(turns) {
  const first = (turns || []).find((t) => t.kind === 'user');
  if (!first) return 'New chat';
  const line = String(first.text).trim().split('\n')[0];
  return line.length > 60 ? `${line.slice(0, 57).trimEnd()}…` : line || 'New chat';
}

const clip = (v) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v ?? null);
  return s.length > MAX_SHOWN ? `${s.slice(0, MAX_SHOWN)}… (${s.length - MAX_SHOWN} more characters)` : v;
};

/** A turn as it is kept: plain data, no undo history. */
function keepTurn(t) {
  if (t.kind === 'user') return { kind: 'user', text: t.text, ...(t.image ? { image: true } : {}), ...(t.file ? { file: t.file } : {}) };
  return {
    kind: 'reply', text: t.text || '',
    chips: (t.chips || []).map((c) => ({ id: c.id, name: c.name, input: c.input ?? {}, status: c.status === 'running' || c.status === 'waiting' ? 'skipped' : c.status, result: clip(c.result), ...(c.web ? { web: true } : {}) })),
    sources: t.sources || [],
    error: t.error ? { kind: t.error.kind || 'other', message: t.error.message || String(t.error) } : null,
    refusal: t.refusal || null,
    ...(t.usage ? { usage: t.usage, model: t.model } : {}),
  };
}

/** The conversation as it is kept: pictures out. */
function keepMessages(messages) {
  return (messages || []).map((m) => {
    if (m.role === 'user' && Array.isArray(m.content) && m.content.some((c) => c.type === 'image')) return { ...m, content: m.content.map((c) => (c.type === 'image' ? { type: 'text', text: PICTURE_NOTE } : c)) };
    // a tool's pictures (render_footprint_model) too
    if (m.role === 'tool' && m.results?.some((r) => r.images)) return { ...m, results: m.results.map(({ images, ...r }) => (images ? { ...r, content: `${r.content}\n${TOOL_PICTURE_NOTE}` } : r)) };
    return m;
  });
}

/**
 * The chat to save from a session: `meta` is { id, projectId, projectName, created, title? }.
 * Plain JSON (it goes to IndexedDB or a file).
 */
export function chatRecord(session, meta, now = Date.now()) {
  const turns = (session.turns || []).map(keepTurn);
  return JSON.parse(JSON.stringify({
    id: meta.id, projectId: meta.projectId, projectName: meta.projectName,
    title: meta.title || chatTitle(turns), created: meta.created || now, modified: now,
    turns, messages: keepMessages(session.messages),
  }));
}

/** Is there anything in this session worth saving? */
export const hasTurns = (session) => (session.turns || []).some((t) => t.kind === 'user');

/** The day and time a chat was last changed, for its card. */
export function when(ms, today = new Date()) {
  const d = new Date(ms);
  const sameDay = d.toDateString() === today.toDateString();
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return sameDay ? time : `${d.toLocaleDateString([], { day: 'numeric', month: 'short', ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) })} ${time}`;
}
