// read_pdf_pages (#151): the page list marks the drawing pages, find narrows it, pages come back as
// pictures with their text (a few at a time), a region of one page, and mistakes are explained. The
// PDF is opened by a stand-in for pdf.js (the smoke test uses the real one).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makePdfTool, pickPages, pageList, MAX_PAGES } from '../src/renderer/ai/pdftool.js';

const PDF = new Uint8Array(fs.readFileSync(new URL('./fixtures/datasheet.pdf', import.meta.url)));
const TEXTS = ['TST1234 Example Regulator Features: 1 A output', 'Package Dimensions: SOT-23-5 2.90 1.60 All dimensions in mm.', 'Recommended Land Pattern 0.95 1.10 x 0.60'];
function setup({ fetchBytes = null } = {}) {
  const opened = [], drawn = [];
  const open = async (bytes) => { opened.push(bytes.length); return { pages: 3, text: async (n) => TEXTS[n - 1], render: async (n, o) => { drawn.push([n, o]); return { mediaType: 'image/jpeg', data: `P${n}`, width: 1060, height: 1500 }; } }; };
  const files = new Map();
  const tool = makePdfTool({ open, fetchBytes, files: () => files });
  return { tool, files, opened, drawn, run: (i) => tool.run({}, i) };
}

test('pickPages and pageList', () => {
  assert.deepEqual(pickPages([3, 1, 3], 5), [1, 3]);
  assert.throws(() => pickPages([6], 5), /has 5 pages: there's no page 6/);
  assert.throws(() => pickPages([1, 2, 3, 4, 5], 9), new RegExp(`Up to ${MAX_PAGES} pages`));
  const l = pageList(TEXTS);
  assert.deepEqual(l.map((p) => !!p.drawing), [false, true, true], 'the package drawing and the land pattern are marked');
  assert.equal(pageList(['']).at(0).text, '(no text: a picture or a scan)');
});

test('an attached PDF: the page list, then pages as pictures, then a region', async () => {
  const f = setup();
  f.files.set('tst1234.pdf', { name: 'tst1234.pdf', bytes: PDF });
  const list = await f.run({ file: 'TST1234.pdf' });
  assert.equal(list.pages, 3);
  assert.deepEqual(list.list.filter((p) => p.drawing).map((p) => p.page), [2, 3]);
  assert.match(list.next, /drawing ones are marked/);
  const found = await f.run({ file: 'tst1234.pdf', find: 'land pattern' });
  assert.deepEqual(found.list.map((p) => p.page), [3]);
  const pics = await f.run({ file: 'tst1234.pdf', pages: [3, 2] });
  assert.deepEqual(pics.images.map((x) => x.data), ['P2', 'P3'], 'in page order');
  assert.match(pics.pages[0].text, /2\.90 1\.60/);
  assert.equal(f.opened.length, 1, 'opened once, then kept');
  await f.run({ file: 'tst1234.pdf', pages: [2], region: [0.3, 0.1, 0.8, 0.5] });
  assert.deepEqual(f.drawn.at(-1), [2, { long: 1568, region: [0.3, 0.1, 0.8, 0.5] }]);
});

test('mistakes are explained', async () => {
  const f = setup();
  const err = async (i) => { try { await f.run(i); } catch (e) { return e.message; } return 'no error'; };
  assert.match(await err({ file: 'x.pdf' }), /No PDF is attached in this chat/);
  f.files.set('a.pdf', { name: 'a.pdf', bytes: PDF });
  assert.match(await err({ file: 'b.pdf' }), /No PDF called b\.pdf is attached\. Attached: a\.pdf/);
  assert.match(await err({ url: 'https://example.com/d.pdf' }), /In the browser .* attach it in the chat/);
  assert.match(await err({}), /Give url or file/);
  assert.match(await err({ file: 'a.pdf', pages: [1, 2], region: [0, 0, 1, 1] }), /region goes with one page/);
  assert.match(await err({ file: 'a.pdf', pages: [9] }), /has 3 pages: there's no page 9/);
  f.files.set('page.pdf', { name: 'page.pdf', bytes: new TextEncoder().encode('<!doctype html><html>…') });
  assert.match(await err({ file: 'page.pdf' }), /a web page, not a PDF/);
});

test('a PDF from the web (desktop): fetched once, named from its address', async () => {
  const asked = [];
  const f = setup({ fetchBytes: async (url) => { asked.push(url); return { status: 200, contentType: 'application/pdf', bytes: PDF, url }; } });
  const r = await f.run({ url: 'https://example.com/files/TST1234%20rev%20B.pdf?dl=1' });
  assert.equal(r.file, 'TST1234 rev B.pdf');
  await f.run({ url: 'https://example.com/files/TST1234%20rev%20B.pdf?dl=1', pages: [2] });
  assert.equal(asked.length, 1);
  const g = setup({ fetchBytes: async () => ({ status: 404 }) });
  await assert.rejects(g.run({ url: 'https://example.com/x.pdf' }), /answered 404/);
});
