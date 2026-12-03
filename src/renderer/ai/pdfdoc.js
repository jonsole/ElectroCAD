// A PDF opened with pdf.js for read_pdf_pages (#151): each page's text, and pictures of pages (or of
// part of one) for the AI to read a dimension drawing from. pdf.js is loaded only when a PDF is opened.

let lib = null;
async function pdfjs() {
  if (!lib) {
    const [L, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
    L.GlobalWorkerOptions.workerSrc = worker.default;
    lib = L;
  }
  return lib;
}

/**
 * Open a PDF from its bytes: { pages, text(n), render(n, { long, region }) }. render draws page n (from
 * 1), or `region` of it ([x0, y0, x1, y1] as fractions of the page, from its top left), with its long
 * side `long` pixels, as { mediaType, data (base64 JPEG), width, height }.
 */
export async function openPdf(bytes) {
  const L = await pdfjs();
  // pdf.js takes the buffer over: give it a copy, so the caller's bytes stay usable
  const doc = await L.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useSystemFonts: true }).promise;
  return {
    pages: doc.numPages,
    async text(n) {
      const page = await doc.getPage(n);
      const c = await page.getTextContent();
      return c.items.map((it) => (it.str || '') + (it.hasEOL ? '\n' : ' ')).join('').replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').trim();
    },
    async render(n, { long = 1500, region = null } = {}) {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const [x0, y0, x1, y1] = region || [0, 0, 1, 1];
      const w = (x1 - x0) * base.width, h = (y1 - y0) * base.height;
      const scale = Math.min(long / Math.max(w, h), 8);
      const vp = page.getViewport({ scale, offsetX: -x0 * base.width * scale, offsetY: -y0 * base.height * scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(w * scale)); canvas.height = Math.max(1, Math.round(h * scale));
      const g = canvas.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: g, viewport: vp }).promise;
      const url = canvas.toDataURL('image/jpeg', 0.85);
      return { mediaType: 'image/jpeg', data: url.slice(url.indexOf(',') + 1), width: canvas.width, height: canvas.height };
    },
  };
}
