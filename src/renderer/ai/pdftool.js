// read_pdf_pages (#151): the AI reads a datasheet's dimension drawing. It fetches a PDF (desktop) or
// takes one attached in the chat. With no pages it gets the page list, with each page's text, and
// the pages that look like drawings marked. Then it asks for the pages (or a region of one) it needs,
// which come back as pictures, beside their text. A few pages per call keeps the cost down.

import { ToolError } from '../agent/core.js';

export const MAX_PAGES = 4;      // pictures per call
export const LIST_PAGES = 120;   // pages listed when no pages are asked for
const PAGE_TEXT = 3000;          // characters of a pictured page's text
const LIST_TEXT = 160;           // characters of each page's start in the list
const DRAWING = /package (dimension|outline|drawing|information)|mechanical (data|drawing|dimension)|outline dimension|(recommended|suggested) (land|pad|footprint|solder)|land pattern|footprint|physical dimension|case outline|dimensions? in (mm|millimet)/i;

/** Pages to look at: 1-based, unique, in order; refused when out of range or too many. */
export function pickPages(pages, count) {
  const out = [...new Set(pages.map(Number))].sort((a, b) => a - b);
  const bad = out.filter((n) => !Number.isInteger(n) || n < 1 || n > count);
  if (bad.length) throw new ToolError(`The PDF has ${count} page${count === 1 ? '' : 's'}: there's no page ${bad.join(', ')}.`);
  if (out.length > MAX_PAGES) throw new ToolError(`Up to ${MAX_PAGES} pages at a time (each is a picture, which costs). Ask for the drawing's pages first.`);
  return out;
}

/** The page list: each page's start, and whether it looks like a package drawing or land pattern. */
export function pageList(texts) {
  return texts.slice(0, LIST_PAGES).map((t, i) => {
    const one = t.replace(/\s+/g, ' ').trim();
    return { page: i + 1, ...(DRAWING.test(t) ? { drawing: true } : {}), ...(one ? { text: one.length > LIST_TEXT ? `${one.slice(0, LIST_TEXT)}…` : one } : { text: '(no text: a picture or a scan)' }) };
  });
}

/**
 * The tool. `open(bytes)` opens a PDF (pdfdoc.js's openPdf); `fetchBytes(url)` gets a file from the
 * web ({ status, contentType, bytes, url, truncated } or { error }), or is null where it can't (the
 * browser); `files()` is the Map of PDFs attached in this chat (name -> { name, bytes }).
 */
export function makePdfTool({ open, fetchBytes, files }) {
  const docs = new Map(); // url or file name -> { doc, name, texts }
  async function load(i) {
    const key = i.url ? `url:${i.url}` : `file:${String(i.file).toLowerCase()}`;
    if (docs.has(key)) return docs.get(key);
    let bytes, name;
    if (i.file) {
      const all = [...files().values()];
      const f = all.find((x) => x.name.toLowerCase() === String(i.file).toLowerCase());
      if (!f) throw new ToolError(all.length ? `No PDF called ${i.file} is attached. Attached: ${all.map((x) => x.name).join(', ')}.` : 'No PDF is attached in this chat (it may have been a saved chat: attach it again).');
      ({ bytes, name } = f);
    } else {
      if (!/^https?:\/\//i.test(i.url)) throw new ToolError('Give a full http(s) address.');
      if (!fetchBytes) throw new ToolError('In the browser the AI can\'t download files: ask the user to download the PDF and attach it in the chat (the PDF button), or use the desktop app.');
      const r = await fetchBytes(i.url);
      if (r.error) throw new ToolError(`Couldn't get the PDF: ${r.error}`);
      if (r.status >= 400) throw new ToolError(`The site answered ${r.status}.`);
      if (r.truncated) throw new ToolError('That file is over 40 MB: too big to read.');
      bytes = r.bytes; name = decodeURIComponent((r.url || i.url).split(/[?#]/)[0].split('/').pop() || 'document.pdf');
    }
    const head = new TextDecoder().decode(bytes.subarray(0, 1024));
    if (!head.includes('%PDF-')) throw new ToolError(/<html|<!doctype/i.test(head) ? 'That address gives a web page, not a PDF: read it with your web tools and find the PDF\'s own link.' : 'That isn\'t a PDF.');
    let doc;
    try { doc = await open(bytes); } catch (e) { throw new ToolError(`The PDF couldn't be opened: ${e?.message || e}`); }
    const texts = [];
    for (let n = 1; n <= Math.min(doc.pages, LIST_PAGES); n++) texts.push(await doc.text(n).catch(() => ''));
    const entry = { doc, name, texts };
    docs.set(key, entry);
    return entry;
  }
  return {
    name: 'read_pdf_pages', kind: 'read',
    description: `Read a PDF, such as a datasheet, including its drawings: package dimensions and recommended land patterns. Give url (a PDF on the web, desktop app) or file (a PDF the user attached in the chat). Without pages you get the page list with each page's text, the pages that look like package drawings or land patterns marked: then ask for those pages (up to ${MAX_PAGES}), which come back as pictures with their text. For small print, look again at a region of one page. Read sizes off the drawing rather than guessing them.`,
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: {
        url: { type: 'string', minLength: 8, maxLength: 2000, description: 'The PDF\'s http(s) address' },
        file: { type: 'string', minLength: 1, description: 'A PDF attached in this chat, by its file name' },
        pages: { type: 'array', items: { type: 'integer', minimum: 1 }, minItems: 1, maxItems: MAX_PAGES, description: `Pages to look at, from 1 (up to ${MAX_PAGES})` },
        region: { type: 'array', items: { type: 'number', minimum: 0, maximum: 1 }, minItems: 4, maxItems: 4, description: 'With one page: just this part of it, [x0, y0, x1, y1] as fractions of the page from its top left, drawn bigger' },
        find: { type: 'string', minLength: 2, description: 'Without pages: only the pages whose text has this (e.g. "land pattern")' },
      },
    },
    async run(_ctx, i) {
      if (!!i.url === !!i.file) throw new ToolError('Give url or file (one of them).');
      if (i.region && i.pages?.length !== 1) throw new ToolError('region goes with one page.');
      if (i.region && !(i.region[2] > i.region[0] && i.region[3] > i.region[1])) throw new ToolError('region is [x0, y0, x1, y1] with x1 > x0 and y1 > y0.');
      const { doc, name, texts } = await load(i);
      if (!i.pages) {
        let list = pageList(texts);
        if (i.find) {
          const q = i.find.toLowerCase();
          list = list.filter((p) => texts[p.page - 1].toLowerCase().includes(q)).map((p) => { const t = texts[p.page - 1], k = t.toLowerCase().indexOf(q); return { ...p, text: `…${t.slice(Math.max(0, k - 60), k + q.length + 100).replace(/\s+/g, ' ')}…` }; });
        }
        return {
          file: name, pages: doc.pages, ...(doc.pages > LIST_PAGES ? { listed: `the first ${LIST_PAGES}` } : {}),
          list, next: `Ask for pages (up to ${MAX_PAGES}) to see them as pictures${list.some((p) => p.drawing) ? ': the drawing ones are marked' : ''}.`,
        };
      }
      const pages = pickPages(i.pages, doc.pages);
      const images = [], out = [];
      for (const n of pages) {
        let pic;
        try { pic = await doc.render(n, { long: i.region ? 1568 : 1500, region: i.region || null }); } catch (e) { throw new ToolError(`Page ${n} couldn't be drawn: ${e?.message || e}`); }
        images.push({ mediaType: pic.mediaType, data: pic.data });
        const t = texts[n - 1] ?? (await doc.text(n).catch(() => ''));
        out.push({ page: n, picture: `${pic.width}×${pic.height}`, text: t.length > PAGE_TEXT ? `${t.slice(0, PAGE_TEXT)}…` : t || '(no text on this page)' });
      }
      return { file: name, of: doc.pages, ...(i.region ? { region: i.region } : {}), pages: out, note: 'The pictures are attached, in this order.', images };
    },
  };
}
