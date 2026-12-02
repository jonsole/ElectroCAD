// Bridge to the desktop shell (same contract style as DabbleCAD's platform.js).
// In Electron the preload script exposes window.electroNative; in a plain browser the same
// API is backed by localStorage (settings) and IndexedDB (the Project store, ADR-0011).

const native = window.electroNative || null;
export const isDesktop = !!native;

const SETTINGS_KEY = 'electrocad.settings';
const BROWSER_DEFAULTS = { theme: 'dark', units: 'mm' };

const LS = {
  get(key, fallback) {
    try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
  },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } },
};

const version = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0';

// ---------------------------------------------------------------- browser Project store (IndexedDB)
// Two object stores keyed by Project id: 'projects' holds the .ecad text, 'meta' the card metadata.
let dbPromise = null;
/** Hooks for the app: onBlocked (another tab holds an older store open), onReplaced (a newer tab upgraded it). */
export const storageEvents = { onBlocked: null, onReplaced: null };
function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open('electrocad', 3); // 2: user Libraries, 3: AI chats
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('projects')) d.createObjectStore('projects');
        if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta');
        if (!d.objectStoreNames.contains('libraries')) d.createObjectStore('libraries');
        if (!d.objectStoreNames.contains('chats')) d.createObjectStore('chats');
        if (!d.objectStoreNames.contains('chatMeta')) d.createObjectStore('chatMeta');
      };
      req.onsuccess = () => {
        const d = req.result;
        // a newer ElectroCAD in another tab wants to upgrade the store: let it, and ask for a reload
        d.onversionchange = () => { d.close(); dbPromise = null; storageEvents.onReplaced?.(); };
        resolve(d);
      };
      req.onerror = () => { dbPromise = null; reject(req.error || new Error('Browser storage is not available')); };
      // another tab still has an older version of the store open: this one waits until it closes
      req.onblocked = () => storageEvents.onBlocked?.();
    });
  }
  return dbPromise;
}
async function tx(stores, mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(stores, mode);
    let result;
    const req = fn(...stores.map((s) => t.objectStore(s)));
    if (req) req.onsuccess = () => { result = req.result; };
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Browser storage write was aborted (is it full?)'));
  });
}
const idbStore = {
  list: () => tx(['meta'], 'readonly', (m) => m.getAll()),
  load: async (id) => {
    const text = await tx(['projects'], 'readonly', (p) => p.get(id));
    if (typeof text !== 'string') throw new Error('That project is no longer in this browser');
    return text;
  },
  save: (id, text, meta) => tx(['projects', 'meta'], 'readwrite', (p, m) => { p.put(text, id); m.put({ ...meta, id }, id); }),
  delete: (id) => tx(['projects', 'meta'], 'readwrite', (p, m) => { p.delete(id); m.delete(id); }),
};

// ---------------------------------------------------------------- browser files (as in DabbleCAD)
function pickFile(accept) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = async () => {
      const f = input.files[0];
      resolve(f ? { name: f.name, text: await f.text() } : null);
    };
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/** Pick several files (the browser's file chooser): [{ name, text }] or null. */
function pickFiles(accept) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = true;
    input.onchange = async () => resolve(input.files.length ? await Promise.all([...input.files].map(async (f) => ({ name: f.name, text: await f.text() }))) : null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

function pickBytes(accept) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = true;
    input.onchange = async () => resolve(input.files.length ? await Promise.all([...input.files].map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }))) : null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

function download(name, text, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// ---------------------------------------------------------------- the contract

export const platform = {
  isDesktop,
  async getSettings() {
    if (native) return native.getSettings();
    return { ...BROWSER_DEFAULTS, ...LS.get(SETTINGS_KEY, {}), platform: 'browser', version };
  },
  async setSettings(patch) {
    if (native) return native.setSettings(patch);
    const next = { ...LS.get(SETTINGS_KEY, {}), ...patch };
    LS.set(SETTINGS_KEY, next);
    return next;
  },

  // Project store: Projects by id, plus card metadata { id, name, modified, components, layers, thumb }.
  store: {
    list: () => (native ? native.listProjects() : idbStore.list()),
    load: (id) => (native ? native.loadProject(id) : idbStore.load(id)),
    save: (id, text, meta) => (native ? native.storeProject(id, text, meta) : idbStore.save(id, text, meta)),
    delete: (id) => (native ? native.deleteProject(id) : idbStore.delete(id)),
    openFolder: () => (native ? native.openProjectsFolder() : null),
  },

  // user Libraries (#13): each a .ecadlib text keyed by Library id
  libraries: {
    list: () => (native ? native.listLibraries() : tx(['libraries'], 'readonly', (l) => l.getAll()).then((x) => x || [])),
    save: (id, text) => (native ? native.saveLibrary(id, text) : tx(['libraries'], 'readwrite', (l) => { l.put(text, id); })),
    delete: (id) => (native ? native.deleteLibrary(id) : tx(['libraries'], 'readwrite', (l) => { l.delete(id); })),
  },

  // saved AI chats (#129), on this computer only: list gives cards { id, projectId, projectName,
  // title, created, modified, count } newest first; load and save whole chats
  chats: {
    list: async () => ((native ? await native.listChats() : await tx(['chatMeta'], 'readonly', (m) => m.getAll())) || []).sort((a, b) => (b.modified || 0) - (a.modified || 0)),
    load: (id) => (native ? native.loadChat(id) : tx(['chats'], 'readonly', (c) => c.get(id))),
    save: (chat) => (native ? native.saveChat(chat) : tx(['chats', 'chatMeta'], 'readwrite', (c, m) => {
      c.put(chat, chat.id);
      m.put({ id: chat.id, projectId: chat.projectId, projectName: chat.projectName, title: chat.title, created: chat.created, modified: chat.modified, count: (chat.turns || []).filter((t) => t.kind === 'user').length }, chat.id);
    })),
    delete: (id) => (native ? native.deleteChat(id) : tx(['chats', 'chatMeta'], 'readwrite', (c, m) => { c.delete(id); m.delete(id); })),
  },

  /** Pick an .ecad file to bring into the store. Resolves to { name, text } or null if cancelled. */
  /** Pick several files to import (an Eagle .sch with its .brd): [{ name, text }] or null. */
  /** Fab files as bytes (a zip, or loose Gerber and drill files): [{ name, bytes }] or null. */
  importFabFiles: () => (native ? native.importBytes('fab') : pickBytes('.zip,.gbr,.ger,.gtl,.gbl,.gts,.gbs,.gto,.gbo,.gtp,.gbp,.gko,.gml,.g1,.g2,.g2l,.g3l,.drl,.xln,.txt,.exc,.cmp,.sol,.stc,.sts,.plc,.pls')),
  /** A 3D model file for a Footprint (a DabbleCAD design, 3MF, GLB or STL): { name, bytes } or null. */
  /** Put text on the clipboard (the desktop app's own clipboard; the Clipboard API in a browser). */
  copyText: async (text) => { if (native?.copyText) return native.copyText(text); await navigator.clipboard.writeText(text); return true; },
  importModel3d: async () => ((native ? await native.importBytes('model3d') : await pickBytes('.dabble,.3mf,.glb,.stl')) || [])[0] || null,
  importFiles: (kind = 'eagle') => (native ? native.importFiles(kind) : pickFiles({ eagle: '.sch,.brd', library: '.ecadlib,.json', lbr: '.lbr' }[kind] || '*')),
  importFile: (kind = 'project') => (native ? native.importFile(kind) : pickFile(kind === 'theme' ? '.json,application/json' : '.ecad,application/json')),
  /** Write an .ecad file: a Save dialog on desktop, a download in the browser. Resolves to { name } or null. */
  async exportFile(suggestedName, text, kind = 'project') {
    if (native) return native.exportFile(suggestedName, text, kind);
    download(suggestedName, text, { pdf: 'application/pdf', svg: 'image/svg+xml', zip: 'application/zip', dabble: 'application/json', log: 'text/plain', csv: 'text/csv', library: 'application/json' }[kind] || 'application/json');
    return { name: suggestedName };
  },

  /** Run fn before the desktop window closes (it may be async); the window waits for it. */
  onBeforeClose(fn) {
    if (!native) return;
    native.onBeforeClose(async () => { try { await fn(); } finally { native.closeReady(); } });
  },
};
