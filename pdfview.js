// Dokita — renders PDF pages inside the app with PDF.js (downloaded once, then cached for offline use).
const BASE = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/';
const MAX_PAGES = 30;
let lib = null;
function pdfjs() {
  if (!lib) {
    lib = import(BASE + 'legacy/build/pdf.min.mjs').then(m => { m.GlobalWorkerOptions.workerSrc = BASE + 'legacy/build/pdf.worker.min.mjs'; return { m }; });
    lib.catch(() => { lib = null; });
  }
  return lib;
}
export async function openPdf(bytes) {
  const { m } = await pdfjs();
  const task = m.getDocument({ data: bytes.slice(), cMapUrl: BASE + 'cmaps/', cMapPacked: true, standardFontDataUrl: BASE + 'standard_fonts/', wasmUrl: BASE + 'wasm/', isEvalSupported: false });
  const pdf = await task.promise;
  pdf.__close = () => (task.destroy ? task.destroy() : pdf.destroy && pdf.destroy());
  return pdf;
}
async function renderPage(pdf, n, width) {
  const page = await pdf.getPage(n);
  const v1 = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: width / v1.width });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport }).promise;
  page.cleanup();
  return canvas;
}
const toBlob = (c, q = 0.85) => new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('encode')), 'image/jpeg', q));

// All pages as JPEG object URLs (for the viewer); calls onPage as each one is ready.
export async function pdfPages(bytes, width = 1200) {
  const pdf = await openPdf(bytes);
  const total = pdf.numPages, n = Math.min(total, MAX_PAGES), urls = [];
  let first = null;
  for (let i = 1; i <= n; i++) {
    const c = await renderPage(pdf, i, width);
    if (i === 1) first = c;
    urls.push(URL.createObjectURL(await toBlob(c)));
  }
  try { await pdf.__close(); } catch { }
  return { urls, total, first };
}
// A small thumbnail (data URL) of page 1.
export async function pdfThumb(bytes, size = 260) {
  const pdf = await openPdf(bytes);
  try {
    const c = await renderPage(pdf, 1, size * 2);
    const t = document.createElement('canvas');
    const s = size / Math.max(c.width, c.height);
    t.width = Math.round(c.width * s); t.height = Math.round(c.height * s);
    t.getContext('2d').drawImage(c, 0, 0, t.width, t.height);
    return t.toDataURL('image/jpeg', 0.7);
  } finally { try { await pdf.__close(); } catch { } }
}
export function thumbFromCanvas(c, size = 260) {
  const t = document.createElement('canvas');
  const s = size / Math.max(c.width, c.height);
  t.width = Math.round(c.width * s); t.height = Math.round(c.height * s);
  t.getContext('2d').drawImage(c, 0, 0, t.width, t.height);
  return t.toDataURL('image/jpeg', 0.7);
}
