// The floating AI chat window (#129), ported from DabbleCAD Plus (see NOTICE): drag it by its
// header, resize it from the corner; where it is, its size and whether it's open are remembered.
// Available in every workspace. Chats are saved on this computer as they go (history.js); History
// lists the open project's chats to carry on, rename or delete, and Notes shows the project's notes.

import { h, button, icon, clear, toast, confirmDialog, promptDialog, popupMenu, modal } from '../ui/dom.js';
import { ChatSession, scopeFor } from './chat.js';
import { currentProvider, aiSettings, hasKey } from './config.js';
import { providerInfo, usageCost } from './providers.js';
import { platform } from '../platform.js';
import { chatRecord, hasTurns, newChatId, when } from './history.js';

const LONG_SIDE = 1024;

/** A small, safe Markdown subset (paragraphs, lists, code, bold, italics) built as DOM nodes. */
export function renderMarkdown(text) {
  const root = h('div', { class: 'ai-md' });
  const inline = (s) => {
    const out = [];
    const re = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\s][^*]*\*)/g;
    let last = 0, m;
    while ((m = re.exec(s))) {
      if (m.index > last) out.push(s.slice(last, m.index));
      const t = m[0];
      if (t.startsWith('`')) out.push(h('code', {}, t.slice(1, -1)));
      else if (t.startsWith('**')) out.push(h('strong', {}, t.slice(2, -2)));
      else out.push(h('em', {}, t.slice(1, -1)));
      last = m.index + t.length;
    }
    if (last < s.length) out.push(s.slice(last));
    return out;
  };
  const lines = text.replace(/\r/g, '').split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line)) {
      const code = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) code.push(lines[i++]);
      i++;
      root.append(h('pre', {}, h('code', {}, code.join('\n'))));
    } else if (/^\s*([-*•]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\s*\d/.test(line);
      const list = h(ordered ? 'ol' : 'ul');
      while (i < lines.length && /^\s*([-*•]|\d+[.)])\s+/.test(lines[i])) list.append(h('li', {}, inline(lines[i++].replace(/^\s*([-*•]|\d+[.)])\s+/, ''))));
      root.append(list);
    } else if (/^#{1,6}\s/.test(line)) {
      root.append(h('p', {}, h('strong', {}, inline(line.replace(/^#+\s*/, '')))));
      i++;
    } else if (!line.trim()) {
      i++;
    } else {
      const para = [];
      while (i < lines.length && lines[i].trim() && !/^```|^\s*([-*•]|\d+[.)])\s+|^#{1,6}\s/.test(lines[i])) para.push(lines[i++]);
      const p = h('p');
      para.forEach((l, k) => { if (k) p.append(h('br')); p.append(...inline(l)); });
      root.append(p);
    }
  }
  return root;
}

/** A link to a web page; it opens in the user's browser. */
function link({ url, title }) {
  let host = '';
  try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { return h('span', {}, title || url); }
  if (!/^https?:/i.test(url)) return h('span', {}, title || url);
  return h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', title: url }, title || host, h('span', { class: 'ai-host' }, ` ${host}`));
}

const pretty = (v) => { try { return typeof v === 'string' ? (() => { try { return JSON.stringify(JSON.parse(v), null, 2); } catch { return v; } })() : JSON.stringify(v, null, 2); } catch { return String(v); } };

/** What a reply used: "about $0.12 . 3 requests . 85k tokens in (92% from the cache) . 2.1k out". */
export function usageText(r) {
  const u = r.usage, k = (n) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n));
  const read = u.input + u.cacheRead + u.cacheWrite + u.cacheWrite1h, cost = usageCost(r.model, u);
  return [cost != null ? `\u2248 $${cost < 0.01 ? cost.toFixed(3) : cost.toFixed(2)}` : null, `${u.requests} request${u.requests === 1 ? '' : 's'}`,
    `${k(read)} tokens in${read ? ` (${Math.round((100 * u.cacheRead) / read)}% from the cache)` : ''}`, `${k(u.output)} out`].filter(Boolean).join(' \u00b7 ');
}
function usageLine(r) {
  const u = r.usage, cost = usageCost(r.model, u);
  return h('div', { class: 'ai-usage', title: `Input ${u.input}, cache read ${u.cacheRead}, cache written ${u.cacheWrite + u.cacheWrite1h}, output ${u.output} tokens${cost != null ? ', at list prices' : ''}. Output includes the model's thinking.` }, usageText(r));
}

export class AiWindow {
  constructor(app) {
    this.app = app;
    this.session = new ChatSession(() => scopeFor(app), () => currentProvider(app), { askBeforeEdits: () => !!this.st().ask });
    this.replyEls = new Map();
    this.attach = false;
    this.chat = null; // the open chat's card: { id, projectId, created, title? } (made by its first message)
    this.panel = null; // 'history' | 'notes' | null
    this._build();
    this.session.on((ev) => this._event(ev));
  }

  st() { return this.app.settings.aiWindow || {}; }
  save(patch) { const aiWindow = { ...this.st(), ...patch }; this.app.settings.aiWindow = aiWindow; platform.setSettings({ aiWindow }); }

  _build() {
    const s = this.st();
    this.modelLabel = h('span', { class: 'ai-model' });
    this.askBox = h('input', { type: 'checkbox', checked: !!s.ask });
    this.askBox.addEventListener('change', () => this.save({ ask: this.askBox.checked }));
    const ask = h('label', { class: 'ai-ask', title: 'Ask before edits: the AI\'s changes wait for you to apply or skip them' }, this.askBox, 'Ask before edits');
    this.head = h('div', { class: 'ai-head' }, icon('sparkle', 16), h('span', { class: 'ai-title' }, 'AI'), this.modelLabel, h('span', { class: 'spacer' }), ask,
      this.historyBtn = button({ icon: 'list', title: 'Chats: carry on an earlier one', size: 16, onClick: () => this.showPanel(this.panel === 'history' ? null : 'history') }),
      this.notesBtn = button({ icon: 'note', title: 'Project notes: kept in the project, sent with every message', size: 16, onClick: () => this.showPanel(this.panel === 'notes' ? null : 'notes') }),
      button({ icon: 'newchat', title: 'New chat (this one stays in Chats)', size: 16, onClick: () => this.newChat() }),
      button({ icon: 'close', title: 'Close', size: 16, onClick: () => this.toggle(false) }));
    this.list = h('div', { class: 'ai-list', role: 'log', 'aria-live': 'polite' });
    this.list.addEventListener('contextmenu', (e) => this.copyMenu(e));
    this.panelEl = h('div', { class: 'ai-panel' });
    this.panelEl.style.display = 'none';
    this.input = h('textarea', { class: 'ai-input', rows: 2, placeholder: 'Ask about your design, or say what to change…', 'aria-label': 'Message to the AI' });
    this.input.addEventListener('keydown', (e) => {
      e.stopPropagation();   // typing here must not trigger editor shortcuts
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); this.sendFromInput(); }
    });
    this.input.addEventListener('keyup', (e) => e.stopPropagation());
    this.attachBtn = button({ icon: 'attach', title: 'Attach a picture of the view to the next message', size: 16, cls: 'ai-attach', onClick: () => this.setAttach(!this.attach) });
    // a PDF (a datasheet) for the AI to read with read_pdf_pages (#151)
    this.pdfIn = h('input', { type: 'file', accept: 'application/pdf,.pdf', style: { display: 'none' } });
    this.pdfIn.addEventListener('change', async () => { const f = this.pdfIn.files?.[0]; this.pdfIn.value = ''; if (f) await this.attachPdf(f.name, new Uint8Array(await f.arrayBuffer())); });
    this.pdfBtn = button({ icon: 'pdf', title: 'Attach a PDF (a datasheet) to the next message', size: 16, cls: 'ai-attach ai-pdf', onClick: () => this.pdfIn.click() });
    this.pdfEl = h('div', { class: 'ai-pending', style: { display: 'none' } });
    this.sendBtn = button({ icon: 'send', title: 'Send (Enter)', size: 16, cls: 'btn-primary ai-send', onClick: () => this.sendFromInput() });
    this.stopBtn = button({ icon: 'stop', label: 'Stop', size: 14, cls: 'btn-outline ai-stop', onClick: () => this.session.stop() });
    this.stopBtn.style.display = 'none';
    this.footer = h('div', { class: 'ai-foot' });
    const grip = h('div', { class: 'ai-grip', title: 'Resize' });
    this.el = h('div', { class: 'ai-win', role: 'dialog', 'aria-label': 'AI chat' },
      this.head, this.list, this.panelEl,
      this.pdfEl,
      h('div', { class: 'ai-compose' }, this.input, h('div', { class: 'ai-compose-btns' }, this.pdfBtn, this.attachBtn, this.stopBtn, this.sendBtn), this.pdfIn),
      this.footer, grip);
    this.el.style.display = 'none';
    document.body.append(this.el);
    this._place();
    this._dragging(this.head, (dx, dy, start) => this._setRect({ x: start.x + dx, y: start.y + dy }));
    this._dragging(grip, (dx, dy, start) => this._setRect({ w: Math.max(300, start.w + dx), h: Math.max(320, start.h + dy) }));
    window.addEventListener('resize', () => this._place());
  }

  _rect() {
    const r = this.el.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  }

  _place() {
    const s = this.st();
    const W = window.innerWidth, H = window.innerHeight;
    const w = Math.min(s.w || 380, W - 16), hh = Math.min(s.h || 560, H - 16);
    const x = Math.min(Math.max(8, s.x ?? W - w - 24), W - w - 8);
    const y = Math.min(Math.max(8, s.y ?? 110), H - hh - 8);
    Object.assign(this.el.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${hh}px` });
  }

  /** Right-click in the chat: copy the text chosen, or the whole message under the pointer. */
  copyMenu(e) {
    const msg = e.target.closest('.ai-msg'), text = msg?.querySelector('.ai-text, .ai-body');
    const sel = String(window.getSelection?.() || '').trim();
    if (!msg && !sel) return;
    e.preventDefault();
    const copy = (t, what) => platform.copyText(t).then(() => toast(`${what} copied`, 'info', 1500), () => toast('Couldn\'t reach the clipboard.', 'error', 3000));
    popupMenu([
      { label: 'Copy', icon: 'copy', shortcut: 'Ctrl+C', disabled: !sel, onClick: () => copy(sel, 'Text') },
      text ? { label: 'Copy message', icon: 'copy', onClick: () => copy(text.innerText.trim(), 'Message') } : null,
    ], { x: e.clientX, y: e.clientY });
  }

  _setRect(p) { this.save(p); this._place(); }

  _dragging(handle, move) {
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button, input, label')) return;
      e.preventDefault();
      const start = this._rect(), x0 = e.clientX, y0 = e.clientY;
      try { handle.setPointerCapture(e.pointerId); } catch { /* moves still come to the handle */ }
      const mv = (ev) => move(ev.clientX - x0, ev.clientY - y0, start);
      const up = () => { handle.removeEventListener('pointermove', mv); handle.removeEventListener('pointerup', up); handle.removeEventListener('lostpointercapture', up); };
      handle.addEventListener('pointermove', mv);
      handle.addEventListener('pointerup', up);
      handle.addEventListener('lostpointercapture', up);
    });
  }

  get open() { return this.el.style.display !== 'none'; }

  /** Show or hide; remembered. */
  toggle(on = !this.open) {
    this.save({ open: on });
    this.sync();
    if (on) setTimeout(() => this.input.focus(), 0);
  }

  /** Match the window to the workspace and settings. */
  async sync() {
    const show = !!this.st().open;
    this.el.style.display = show ? '' : 'none';
    if (this.app.aiBtn) this.app.aiBtn.classList.toggle('active', show);
    if (!show) return;
    this._place();
    const cfg = aiSettings(this.app);
    const info = providerInfo(cfg.provider);
    this.modelLabel.textContent = cfg.provider === 'local' ? (cfg.model || 'local model') : (cfg.model || info.defaultModel);
    this.footer.textContent = `Sends a summary of the project and tool results to ${cfg.provider === 'local' ? 'your local model' : info.name.replace(/ \(.*/, '')}.`;
    const ready = !info.needsKey || (await hasKey(cfg.provider));
    this._setupNote(!ready);
  }

  _setupNote(show) {
    if (this.setupEl) { this.setupEl.remove(); this.setupEl = null; }
    if (!show) return;
    this.setupEl = h('div', { class: 'ai-setup' },
      h('p', {}, 'To chat, add an API key for the AI provider in Settings → AI. (Or use a model running on this computer.)'),
      button({ label: 'Set up AI', icon: 'settings', cls: 'btn-primary', onClick: () => this.app.openAiSettings() }));
    this.list.prepend(this.setupEl);
  }

  setAttach(on) {
    this.attach = on;
    this.attachBtn.classList.toggle('active', on);
    this.attachBtn.title = on ? 'A picture of the view will go with the next message (click to cancel)' : 'Attach a picture of the view to the next message';
  }

  /** A PNG of the current view (the active workspace's canvas), about 1024 px on its long side. */
  snapshot() {
    const src = this.app.active?.view?.canvas;
    if (!src) throw new Error('there is no view to capture here');
    const k = Math.min(1, LONG_SIDE / Math.max(src.width, src.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(src.width * k)); c.height = Math.max(1, Math.round(src.height * k));
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return { mediaType: 'image/png', data: c.toDataURL('image/png').split(',')[1], url: c.toDataURL('image/png') };
  }

  newChat() {
    if (this.session.busy) { toast('Wait for the reply to finish (or press Stop)'); return; }
    this._saveNow();
    this.session.reset();
    this.chat = null;
    this._clearList();
    this.setAttach(false);
    this.showPanel(null);
    this.sync();
    this.input.focus();
  }

  _clearList() {
    clear(this.list);
    this.replyEls.clear();
    this.setupEl = null;
  }

  /** The open project changed: its chats are its own, so start a new one. */
  projectChanged() {
    if (this.chat && this.chat.projectId === this.app.project.id) return;
    if (this.session.busy) this.session.stop();
    this._saveNow();
    this.session.reset();
    this.chat = null;
    this._clearList();
    if (this.panel) this.showPanel(this.panel);
    this.sync();
  }

  // ------------------------------------------------------------------ saved chats
  /** The open chat's card, made with its first message (so it belongs to the project open then). */
  _ensureChat() {
    this.chat ||= { id: newChatId(), projectId: this.app.project.id, projectName: this.app.project.name, created: Date.now() };
    return this.chat;
  }

  _saveSoon() {
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this._saveNow(), 300);
  }

  _saveNow() {
    clearTimeout(this._saveTimer);
    if (!hasTurns(this.session)) return null;
    this._ensureChat();
    if (this.chat.projectId === this.app.project.id) this.chat.projectName = this.app.project.name;
    const rec = chatRecord(this.session, this.chat);
    this.chat.created = rec.created;
    const p = Promise.resolve(platform.chats.save(rec)).catch((e) => { console.error('Saving the chat failed', e); toast(`Couldn't save the chat: ${e.message || e}`, 'error'); });
    return p;
  }

  /** Open a saved chat to read or carry on. */
  async openChat(id) {
    if (this.session.busy) { toast('Wait for the reply to finish (or press Stop)'); return; }
    let rec;
    try { rec = await platform.chats.load(id); } catch (e) { toast(`Couldn't open the chat: ${e.message || e}`, 'error'); return; }
    if (!rec) { toast('That chat is gone', 'error'); return; }
    await this._saveNow();
    this.session.load(rec);
    this.chat = { id: rec.id, projectId: rec.projectId, projectName: rec.projectName, created: rec.created, title: rec.title };
    this._clearList();
    this.showPanel(null);
    this.session.turns.forEach((t, i) => {
      if (t.kind === 'user') {
        this.list.append(h('div', { class: 'ai-msg ai-user' }, t.image ? h('div', { class: 'ai-dim' }, '(A picture of the view was attached)') : null, t.file ? h('div', { class: 'ai-dim' }, `(PDF attached: ${t.file}; attach it again to read it in this chat)`) : null, h('div', { class: 'ai-text' }, t.text)));
        return;
      }
      t.id ||= `saved-${i}`;
      this._event({ type: 'text', reply: t, text: t.text });
      for (const c of t.chips || []) this._event({ type: 'chip', reply: t, chip: c });
      this._event({ type: 'done', reply: t });
    });
    this.list.append(h('div', { class: 'ai-dim ai-resumed' }, `Saved ${when(rec.modified)}. Carry on below: the AI sees the project as it is now. Replies from before can't be undone from here.`));
    this._scroll();
    this.input.focus();
  }

  // ------------------------------------------------------------------ panels: Chats and Notes
  showPanel(which) {
    this.panel = which;
    this.historyBtn.classList.toggle('active', which === 'history');
    this.notesBtn.classList.toggle('active', which === 'notes');
    this.list.style.display = which ? 'none' : '';
    this.panelEl.style.display = which ? '' : 'none';
    clear(this.panelEl);
    if (which === 'history') this._historyPanel();
    if (which === 'notes') this._notesPanel();
  }

  async _historyPanel() {
    const p = this.app.project, body = h('div', { class: 'ai-chats' }, h('p', { class: 'ai-dim' }, 'Loading…'));
    this.panelEl.append(h('div', { class: 'ai-panel-head' }, h('strong', {}, `Chats: ${p.name}`), h('span', { class: 'spacer' }),
      button({ icon: 'newchat', label: 'New chat', size: 14, cls: 'btn-ghost', onClick: () => this.newChat() })), body);
    await this._saveNow();
    let all = [];
    try { all = await platform.chats.list(); } catch (e) { clear(body).append(h('p', { class: 'ai-error' }, `Couldn't read the saved chats: ${e.message || e}`)); return; }
    if (this.panel !== 'history') return;
    const mine = all.filter((c) => c.projectId === p.id), others = all.length - mine.length;
    clear(body);
    if (!mine.length) body.append(h('p', { class: 'ai-dim' }, 'No saved chats for this project yet. Chats are saved on this computer as you go.'));
    for (const c of mine) {
      const open = this.chat?.id === c.id;
      body.append(h('div', { class: `ai-chat-row${open ? ' open' : ''}` },
        h('button', { class: 'ai-chat-open', title: 'Open this chat', onclick: () => (open ? this.showPanel(null) : this.openChat(c.id)) },
          h('span', { class: 'ai-chat-title' }, c.title || 'Chat'), h('span', { class: 'ai-dim' }, `${when(c.modified)} · ${c.count} message${c.count === 1 ? '' : 's'}${open ? ' · open' : ''}`)),
        button({ icon: 'pencil', title: 'Rename', size: 14, cls: 'btn-ghost', onClick: () => this.renameChat(c) }),
        button({ icon: 'trash', title: 'Delete', size: 14, cls: 'btn-ghost', onClick: () => this.deleteChat(c) })));
    }
    if (others) body.append(h('p', { class: 'ai-dim' }, `${others} chat${others === 1 ? '' : 's'} with other projects: open a project to see its chats.`));
    body.append(h('p', { class: 'ai-dim' }, 'Saved on this computer only; they don\'t go with the project file. Pictures of the view aren\'t kept.'));
  }

  async renameChat(c) {
    const name = await promptDialog('Rename chat', 'Name', c.title || '');
    if (name == null || !name.trim()) return;
    const rec = await platform.chats.load(c.id);
    if (!rec) return;
    rec.title = name.trim();
    await platform.chats.save(rec);
    if (this.chat?.id === c.id) this.chat.title = rec.title;
    this.showPanel('history');
  }

  async deleteChat(c) {
    const ok = await confirmDialog('Delete chat', `Delete "${c.title}"? It can't be brought back.`, 'Delete', true);
    if (!ok) return;
    await platform.chats.delete(c.id);
    if (this.chat?.id === c.id) { this.session.reset(); this.chat = null; this._clearList(); }
    this.showPanel('history');
  }

  _notesPanel() {
    const p = this.app.project;
    const area = h('textarea', { class: 'ai-notes', 'aria-label': 'Project notes', placeholder: 'Design decisions, open questions, what to do next… The AI reads these with every message, and writes here when you ask it to ("note that…").' });
    area.value = p.notes || '';
    area.addEventListener('keydown', (e) => e.stopPropagation());
    area.addEventListener('keyup', (e) => e.stopPropagation());
    const save = () => {
      const v = area.value.replace(/\s+$/, '');
      if (v === (this.app.project.notes || '')) { this.showPanel(null); return; }
      this.app.edit('Project notes', (q) => { if (v) q.notes = v; else delete q.notes; });
      toast('Notes saved in the project');
      this.showPanel(null);
    };
    this.panelEl.append(h('div', { class: 'ai-panel-head' }, h('strong', {}, `Project notes: ${p.name}`)),
      area,
      h('div', { class: 'ai-panel-foot' }, h('span', { class: 'ai-dim' }, 'Saved in the project file (undo works).'), h('span', { class: 'spacer' }),
        button({ label: 'Cancel', cls: 'btn-outline', onClick: () => this.showPanel(null) }), button({ label: 'Save', cls: 'btn-primary', onClick: save })));
    setTimeout(() => area.focus(), 0);
  }

  async sendFromInput() {
    const text = this.input.value.trim();
    if (!text || this.session.busy) return;
    this.input.value = '';
    let image = null;
    if (this.attach) { try { image = this.snapshot(); } catch (e) { toast(`Couldn't capture the view: ${e.message}`, 'error'); } }
    this.setAttach(false);
    const pdf = this.pendingPdf;
    this.attachPdf(null);
    await this.send(text, image, pdf);
  }

  /** Hold a PDF to go with the next message (null: none), shown above the input. */
  async attachPdf(name, bytes) {
    if (name && !new TextDecoder().decode(bytes.subarray(0, 1024)).includes('%PDF-')) { toast(`${name} isn't a PDF.`, 'error'); return; }
    this.pendingPdf = name ? { name, bytes } : null;
    clear(this.pdfEl);
    this.pdfEl.style.display = name ? '' : 'none';
    this.pdfBtn.classList.toggle('active', !!name);
    if (name) this.pdfEl.append(h('span', {}, `PDF: ${name} (${Math.max(1, Math.round(bytes.length / 1024))} KB) goes with your next message`), button({ icon: 'close', title: 'Don\'t attach it', size: 12, cls: 'btn-ghost', onClick: () => this.attachPdf(null) }));
  }

  async send(text, image, pdf) {
    if (this.panel) this.showPanel(null);
    if (this.chat && this.chat.projectId !== this.app.project.id) this.projectChanged();
    this.lastSent = { text, image, pdf };
    await this.session.send(text, { ...(image ? { image } : {}), ...(pdf ? { pdf } : {}) });
  }

  // ------------------------------------------------------------------ session events
  _event(ev) {
    if (ev.type === 'busy') {
      this.stopBtn.style.display = ev.busy ? '' : 'none';
      this.sendBtn.classList.toggle('disabled', ev.busy);
      return;
    }
    if (ev.type === 'user') {
      this._ensureChat();
      this._saveSoon();
      if (this.setupEl) { this.setupEl.remove(); this.setupEl = null; }
      const m = h('div', { class: 'ai-msg ai-user' }, ev.msg.image ? h('img', { class: 'ai-shot', src: ev.msg.image.url, alt: 'Picture of the view' }) : null, ev.msg.file ? h('div', { class: 'ai-dim' }, `PDF: ${ev.msg.file}`) : null, h('div', { class: 'ai-text' }, ev.msg.text));
      this.list.append(m);
      this._scroll();
      return;
    }
    const r = ev.reply;
    let v = this.replyEls.get(r.id);
    if (!v) {
      v = { el: h('div', { class: 'ai-msg ai-bot' }), body: h('div', { class: 'ai-body' }), chips: h('div', { class: 'ai-chips' }), cards: h('div', { class: 'ai-cards' }), tail: h('div', { class: 'ai-tail' }), chipEls: new Map(), cardEls: new Map() };
      v.el.append(v.chips, v.cards, v.body, v.tail);
      v.body.append(h('span', { class: 'ai-typing' }, h('i'), h('i'), h('i')));
      this.replyEls.set(r.id, v);
      this.list.append(v.el);
    }
    if (ev.type === 'text') { clear(v.body).append(renderMarkdown(ev.text)); }
    if (ev.type === 'chip') this._chip(v, ev.chip);
    if (ev.type === 'card') this._card(v, ev.card);
    if (ev.type === 'error' || ev.type === 'done') this._finish(v, r);
    if (ev.type === 'done' && !r.restored) this._saveSoon();
    if (ev.type === 'chip' && ev.chip.name === 'write_project_notes' && ev.chip.status === 'ok' && this.panel === 'notes') this.showPanel('notes');
    this._scroll();
  }

  _chip(v, c) {
    let el = v.chipEls.get(c.id);
    const mark = { running: '…', ok: '✓', error: '!', skipped: '–', waiting: '?' }[c.status] || '';
    const what = c.web && c.input && (c.input.query || c.input.url) ? `: ${String(c.input.query || c.input.url).slice(0, 48)}` : '';
    const label = `${mark} ${c.name.replace(/_/g, ' ')}${what}`;
    if (!el) {
      el = h('details', { class: 'ai-chip' }, h('summary', {}), h('div', { class: 'ai-chip-io' }));
      v.chipEls.set(c.id, el);
      v.chips.append(el);
    }
    el.className = `ai-chip ${c.status}${c.web ? " web" : ""}`;
    el.querySelector('summary').textContent = label;
    const io = clear(el.querySelector('.ai-chip-io'));
    io.append(h('div', { class: 'ai-io-h' }, 'Input'), h('pre', {}, pretty(c.input || {})));
    if (c.web && Array.isArray(c.result)) {
      io.append(h('div', { class: 'ai-io-h' }, `Found (${c.result.length})`), h('ul', { class: 'ai-links' }, c.result.slice(0, 10).map((r) => h('li', {}, link(r)))));
    } else if (c.result != null) io.append(h('div', { class: 'ai-io-h' }, c.status === 'error' ? 'Error' : 'Result'), h('pre', {}, pretty(c.result)));
    // what the AI was shown (render_footprint_model): shown here too, open, and bigger on a click
    if (c.images?.length) {
      const pics = c.images.map((im) => { const src = `data:${im.mediaType};base64,${im.data}`; return h('img', { class: 'ai-tool-pic', src, alt: 'The picture the AI was shown', title: 'Click to see it bigger', onclick: () => this.showPicture(src) }); });
      io.prepend(h('div', { class: 'ai-io-h' }, 'Picture'), ...pics);
      if (!el.dataset.shown) { el.dataset.shown = '1'; el.open = true; }
    }
  }

  /** A picture from a tool, at full size. */
  showPicture(src) {
    const m = modal({ title: 'What the AI was shown', width: 860, cls: 'ai-pic-modal' });
    m.body.append(h('img', { class: 'ai-pic-full', src, alt: 'The picture the AI was shown' }));
  }

  _card(v, card) {
    let el = v.cardEls.get(card.id);
    if (!el) {
      el = h('div', { class: 'ai-card' });
      v.cardEls.set(card.id, el);
      v.cards.append(el);
    }
    clear(el).append(h('span', { class: 'ai-card-what' }, card.summary));
    el.className = `ai-card ${card.state}`;
    if (card.state === 'waiting') {
      el.append(h('span', { class: 'ai-card-btns' },
        button({ label: 'Apply', cls: 'btn-primary', onClick: () => card.decide(true) }),
        button({ label: 'Skip', cls: 'btn-outline', onClick: () => card.decide(false) }),
        button({ label: 'Apply all', cls: 'btn-ghost', onClick: () => this.session.applyAll() })));
    } else el.append(h('span', { class: 'ai-card-state' }, card.state === 'applied' ? 'Applied' : 'Skipped'));
  }

  _finish(v, r) {
    const typing = v.body.querySelector('.ai-typing');
    if (typing) typing.remove();
    clear(v.tail);
    if (!r.text && !r.error && !r.refusal && !r.chips.length) v.body.append(h('p', { class: 'ai-dim' }, '(No reply.)'));
    if (r.sources && r.sources.length) {
      v.tail.append(h('div', { class: 'ai-sources' }, h('span', { class: 'ai-io-h' }, 'Sources'), h('ul', { class: 'ai-links' }, r.sources.slice(0, 12).map((x) => h('li', {}, link(x))))));
    }
    if (r.refusal) v.tail.append(h('div', { class: 'ai-refusal' }, r.refusal));
    if (r.done && r.usage) v.tail.append(usageLine(r));
    if (r.error) {
      const cancelled = r.error.kind === 'cancelled';
      const webOff = /web (search|fetch)[^.]*not enabled|not enabled[^.]*web (search|fetch)/i.test(r.error.message || '');
      const msg = webOff ? 'Web search isn\'t turned on for your Anthropic account. An admin can turn it on in the Claude Console (Settings → Capabilities), or switch off Web access in Settings → AI.' : r.error.message;
      v.tail.append(h('div', { class: cancelled ? 'ai-dim' : 'ai-error' }, cancelled ? 'Stopped.' : msg,
        cancelled ? null : button({ label: 'Retry', cls: 'btn-outline', onClick: () => this.retry(r) }),
        r.error.kind === 'auth' ? button({ label: 'Settings', cls: 'btn-ghost', onClick: () => this.app.openAiSettings() }) : null));
    }
    if (r.done && r.edits) {
      v.undoBtn = button({ label: 'Undo this reply', icon: 'undo', size: 14, cls: 'btn-ghost ai-undo', onClick: () => this.undoReply(r) });
      v.tail.append(v.undoBtn);
    }
  }


  async undoReply(r) {
    let res = this.session.undoReply(r);
    if (!res.ok && res.reason === 'changed-since') {
      const ok = await confirmDialog('Undo this reply', 'The project has changed since this reply. Put it back to how it was before the reply? Changes made after it are lost too (you can undo this).', 'Put it back', true);
      if (!ok) return;
      res = this.session.undoReply(r, { force: true });
    }
    if (res.ok) {
      toast('Reply undone');
      const v = [...this.replyEls.values()].find((x) => x.undoBtn && this.session && x.el.isConnected && x === this.replyEls.get(r.id));
      if (v) { v.undoBtn.remove(); v.undoBtn = null; v.tail.append(h('span', { class: 'ai-dim' }, 'Undone.')); }
    }
    else if (res.reason === 'too-old' || res.reason === 'nothing') toast('There is nothing left to undo for this reply');
  }

  retry(r) {
    const v = this.replyEls.get(r.id);
    if (v) v.el.remove();
    this.replyEls.delete(r.id);
    const at = this.session.turns.indexOf(r);
    if (at >= 0) this.session.turns.splice(at, 1);
    const tail = this.session.messages[this.session.messages.length - 1];
    if (tail && tail.role === 'tool') return this.send('Please carry on (the last attempt failed part-way).', null);
    if (this.lastSent) {
      // the failed user message is shown again by send()
      const prev = this.list.querySelectorAll('.ai-user');
      if (prev.length) prev[prev.length - 1].remove();
      const lastUser = this.session.turns.map((t) => t.kind).lastIndexOf('user');
      if (lastUser >= 0) this.session.turns.splice(lastUser, 1);
      return this.send(this.lastSent.text, this.lastSent.image, this.lastSent.pdf);
    }
  }

  _scroll() { this.list.scrollTop = this.list.scrollHeight; }
}
