// Dokita — image helpers, document scanner (corner adjust, perspective fix, filters) and a tiny JPEG→PDF writer.

const MAX_SRC = 2400;      // longest side kept from the camera before processing
const MAX_OUT = 1800;      // longest side of a saved page
const TARGET = 650 * 1024; // aim for pages under ~650 KB

export function loadImage(blob) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); res(img); };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('image')); };
    img.src = url;
  });
}

export function drawToCanvas(img, max) {
  const w0 = img.naturalWidth || img.width, h0 = img.naturalHeight || img.height;
  const s = Math.min(1, max / Math.max(w0, h0));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w0 * s)); c.height = Math.max(1, Math.round(h0 * s));
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c;
}

export function canvasToJpeg(c, q) {
  return new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('encode')), 'image/jpeg', q));
}

// Encode a canvas as JPEG, stepping quality/size down until it fits the target.
export async function fitJpeg(c) {
  let cur = c, q = 0.82;
  for (let i = 0; i < 8; i++) {
    const b = await canvasToJpeg(cur, q);
    if (b.size <= TARGET || (q <= 0.5 && Math.max(cur.width, cur.height) <= 1000)) {
      return { blob: b, w: cur.width, h: cur.height };
    }
    if (q > 0.55) q -= 0.1;
    else {
      const n = document.createElement('canvas');
      n.width = Math.round(cur.width * 0.8); n.height = Math.round(cur.height * 0.8);
      n.getContext('2d').drawImage(cur, 0, 0, n.width, n.height);
      cur = n;
    }
  }
  const b = await canvasToJpeg(cur, 0.5);
  return { blob: b, w: cur.width, h: cur.height };
}

export async function thumbFrom(c, size = 260) {
  const s = Math.min(1, size / Math.max(c.width, c.height));
  const t = document.createElement('canvas');
  t.width = Math.round(c.width * s); t.height = Math.round(c.height * s);
  t.getContext('2d').drawImage(c, 0, 0, t.width, t.height);
  return t.toDataURL('image/jpeg', 0.7);
}

// A plain photo or gallery image → one compressed page.
export async function photoToPage(blob) {
  const img = await loadImage(blob);
  const c = drawToCanvas(img, MAX_OUT);
  const out = await fitJpeg(c);
  return { ...out, mime: 'image/jpeg', thumb: await thumbFrom(c) };
}

/* ---------- perspective warp ---------- */
function solve(A, b) { // Gaussian elimination, A is n×n
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
    for (let r = i + 1; r < n; r++) {
      const f = A[r][i] / A[i][i];
      for (let k = i; k < n; k++) A[r][k] -= f * A[i][k];
      b[r] -= f * b[i];
    }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i];
    for (let k = i + 1; k < n; k++) s -= A[i][k] * x[k];
    x[i] = s / A[i][i];
  }
  return x;
}
// Homography mapping dst points → src points.
function homography(dst, src) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = dst[i], [u, v] = src[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  const h = solve(A, b);
  return [...h, 1];
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function warp(srcCanvas, q /* [tl,tr,br,bl] in src px */) {
  let W = Math.max(dist(q[0], q[1]), dist(q[3], q[2]));
  let H = Math.max(dist(q[0], q[3]), dist(q[1], q[2]));
  const s = Math.min(1, MAX_OUT / Math.max(W, H));
  W = Math.max(10, Math.round(W * s)); H = Math.max(10, Math.round(H * s));
  const h = homography([[0, 0], [W, 0], [W, H], [0, H]], q);
  const sw = srcCanvas.width, sh = srcCanvas.height;
  const sd = srcCanvas.getContext('2d').getImageData(0, 0, sw, sh).data;
  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const octx = out.getContext('2d');
  const od = octx.createImageData(W, H), o = od.data;
  let p = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++, p += 4) {
      const d = h[6] * x + h[7] * y + 1;
      let u = (h[0] * x + h[1] * y + h[2]) / d, v = (h[3] * x + h[4] * y + h[5]) / d;
      if (u < 0) u = 0; if (v < 0) v = 0; if (u > sw - 1.001) u = sw - 1.001; if (v > sh - 1.001) v = sh - 1.001;
      const x0 = u | 0, y0 = v | 0, fx = u - x0, fy = v - y0;
      const i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4;
      for (let c = 0; c < 3; c++) {
        const a = sd[i00 + c] + (sd[i10 + c] - sd[i00 + c]) * fx;
        const bb = sd[i01 + c] + (sd[i11 + c] - sd[i01 + c]) * fx;
        o[p + c] = a + (bb - a) * fy;
      }
      o[p + 3] = 255;
    }
  }
  octx.putImageData(od, 0, 0);
  return out;
}

/* ---------- filters ---------- */
export function applyFilter(c, mode) {
  if (mode === 'original') return c;
  const out = document.createElement('canvas'); out.width = c.width; out.height = c.height;
  const ctx = out.getContext('2d'); ctx.drawImage(c, 0, 0);
  const img = ctx.getImageData(0, 0, c.width, c.height), d = img.data, n = c.width * c.height;
  const L = new Uint8ClampedArray(n);
  const hist = new Uint32Array(256);
  for (let i = 0, p = 0; i < n; i++, p += 4) { const l = (d[p] * 299 + d[p + 1] * 587 + d[p + 2] * 114) / 1000; L[i] = l; hist[L[i]]++; }
  let lo = 0, hi = 255, acc = 0;
  for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc > n * 0.02) { lo = i; break; } }
  acc = 0;
  for (let i = 255; i >= 0; i--) { acc += hist[i]; if (acc > n * 0.02) { hi = i; break; } }
  const span = Math.max(1, hi - lo);
  const st = v => Math.max(0, Math.min(255, (v - lo) * 255 / span));
  if (mode === 'color') {
    for (let p = 0; p < n * 4; p += 4) { d[p] = st(d[p]); d[p + 1] = st(d[p + 1]); d[p + 2] = st(d[p + 2]); }
  } else if (mode === 'gray') {
    for (let i = 0, p = 0; i < n; i++, p += 4) { const v = st(L[i]); d[p] = d[p + 1] = d[p + 2] = v; }
  } else if (mode === 'bw') {
    // adaptive threshold with an integral image
    const w = c.width, h = c.height, r = Math.max(8, Math.round(Math.max(w, h) / 40));
    const I = new Float64Array((w + 1) * (h + 1));
    for (let y = 1; y <= h; y++) {
      let row = 0;
      for (let x = 1; x <= w; x++) { row += L[(y - 1) * w + (x - 1)]; I[y * (w + 1) + x] = I[(y - 1) * (w + 1) + x] + row; }
    }
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
        const sum = I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0];
        const mean = sum / ((x1 - x0) * (y1 - y0));
        const i = y * w + x, v = L[i] < mean * 0.9 ? 0 : 255, p = i * 4;
        d[p] = d[p + 1] = d[p + 2] = v;
      }
    }
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

export function rotate90(c) {
  const o = document.createElement('canvas'); o.width = c.height; o.height = c.width;
  const x = o.getContext('2d'); x.translate(o.width, 0); x.rotate(Math.PI / 2); x.drawImage(c, 0, 0);
  return o;
}

/* ---------- edge detection: OpenCV in a Web Worker (downloaded once, then cached for offline) ---------- */
let worker = null, seq = 0;
const waiting = new Map();
function getWorker() {
  if (worker) return worker;
  worker = new Worker('cv-worker.js');
  worker.onmessage = e => { const w = waiting.get(e.data.id); if (w) { waiting.delete(e.data.id); e.data.error ? w.rej(new Error(e.data.error)) : w.res(e.data.corners); } };
  worker.onerror = () => { waiting.forEach(w => w.rej(new Error('worker'))); waiting.clear(); worker.terminate(); worker = null; };
  return worker;
}
export function detectCorners(c) {
  const s = Math.min(1, 500 / Math.max(c.width, c.height));
  const small = document.createElement('canvas');
  small.width = Math.round(c.width * s); small.height = Math.round(c.height * s);
  const sx = small.getContext('2d'); sx.drawImage(c, 0, 0, small.width, small.height);
  const img = sx.getImageData(0, 0, small.width, small.height);
  return new Promise((res, rej) => {
    const id = ++seq;
    const t = setTimeout(() => { waiting.delete(id); rej(new Error('timeout')); }, 90000);
    waiting.set(id, { res: v => { clearTimeout(t); res(v ? v.map(([x, y]) => [x / s, y / s]) : null); }, rej: e => { clearTimeout(t); rej(e); } });
    try { getWorker().postMessage({ id, w: small.width, h: small.height, buf: img.data.buffer }, [img.data.buffer]); }
    catch (e) { waiting.delete(id); clearTimeout(t); rej(e); }
  });
}

export function defaultCorners(c) {
  const mx = c.width * 0.06, my = c.height * 0.06;
  return [[mx, my], [c.width - mx, my], [c.width - mx, c.height - my], [mx, c.height - my]];
}

/* ---------- tiny PDF writer: JPEG pages → one PDF ---------- */
export function jpegsToPdf(pages /* [{bytes:Uint8Array, w, h}] */) {
  const te = new TextEncoder();
  const parts = []; let len = 0; const offs = [];
  const push = x => { const u = typeof x === 'string' ? te.encode(x) : x; parts.push(u); len += u.length; };
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const n = pages.length;
  const pageIds = pages.map((_, i) => 3 + i * 3);
  const obj = (id, body) => { offs[id] = len; push(`${id} 0 obj\n`); body(); push('\nendobj\n'); };
  obj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => push(`<< /Type /Pages /Kids [${pageIds.map(i => i + ' 0 R').join(' ')}] /Count ${n} >>`));
  pages.forEach((pg, i) => {
    const pid = 3 + i * 3, cid = pid + 1, iid = pid + 2;
    const pw = 595.28, ph = +(pw * pg.h / pg.w).toFixed(2);
    obj(pid, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im${i} ${iid} 0 R >> >> /Contents ${cid} 0 R >>`));
    const content = `q ${pw} 0 0 ${ph} 0 0 cm /Im${i} Do Q`;
    obj(cid, () => { push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`); });
    obj(iid, () => {
      push(`<< /Type /XObject /Subtype /Image /Width ${pg.w} /Height ${pg.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.bytes.length} >>\nstream\n`);
      push(pg.bytes); push('\nendstream');
    });
  });
  const total = 3 + n * 3;
  const xref = len;
  let x = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let i = 1; i < total; i++) x += String(offs[i]).padStart(10, '0') + ' 00000 n \n';
  push(x + `trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  const out = new Uint8Array(len); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/* ---------- scanner screen ---------- */
// Opens a full-screen editor for one captured photo. Resolves with a page object, or null if cancelled.
export function openScanner(blob, T, icons) {
  return new Promise(async (resolve) => {
    let img;
    try { img = await loadImage(blob); } catch { resolve(null); return; }
    let src = drawToCanvas(img, MAX_SRC);
    let q = defaultCorners(src);
    let filter = 'color';
    const root = document.createElement('div');
    root.className = 'scan';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', T('scanTitle'));
    root.innerHTML = `
      <div class="top">
        <button class="ibtn" data-a="cancel" aria-label="${T('close')}">${icons.x}</button>
        <div class="grow"><b>${T('scanTitle')}</b><div class="tiny" style="color:#A9B5B1">${T('scanHint')}</div></div>
        <button class="ibtn" data-a="rot" aria-label="${T('rotate')}">${icons.rotate}</button>
      </div>
      <div class="stage"><canvas></canvas><svg class="ov" aria-hidden="true"><polygon fill="rgba(95,211,184,.18)" stroke="#5FD3B8" stroke-width="2"/></svg></div>
      <div class="bot">
        <div class="chips" style="margin:0;padding:0">
          <button class="chip sm" data-f="original">${T('fOriginal')}</button>
          <button class="chip sm" data-f="color">${T('fColor')}</button>
          <button class="chip sm" data-f="gray">${T('fGray')}</button>
          <button class="chip sm" data-f="bw">${T('fBW')}</button>
        </div>
        <div class="row">
          <label class="btn sec" style="background:#1E2B27;color:#fff;border-color:#33423D">${T('retake')}<input type="file" accept="image/*" capture="environment" class="hidden" data-retake></label>
          <button class="btn sec" style="background:#1E2B27;color:#fff;border-color:#33423D" data-a="auto">${T('autoDetect')}</button>
          <button class="btn" style="background:#5FD3B8;color:#06201A" data-a="use">${T('usePage')}</button>
        </div>
      </div>`;
    document.body.appendChild(root);
    const stage = root.querySelector('.stage'), cv = root.querySelector('canvas'), svg = root.querySelector('svg.ov'), poly = svg.querySelector('polygon');
    const handles = [0, 1, 2, 3].map(() => { const h = document.createElement('div'); h.className = 'hnd'; stage.appendChild(h); return h; });
    let scale = 1, offX = 0, offY = 0;
    let touched = false;
    const busy = (txt, subtle) => {
      let b = stage.querySelector('.busy');
      if (!txt) { b && b.remove(); return; }
      if (!b) { b = document.createElement('div'); stage.appendChild(b); }
      b.className = 'busy' + (subtle ? ' s' : '');
      b.innerHTML = `<div class="row"><div class="spin"></div><span>${txt}</span></div>`;
    };
    const layout = () => {
      const sw = stage.clientWidth - 24, sh = stage.clientHeight - 24;
      scale = Math.min(sw / src.width, sh / src.height);
      cv.width = src.width; cv.height = src.height;
      cv.style.width = Math.round(src.width * scale) + 'px'; cv.style.height = Math.round(src.height * scale) + 'px';
      cv.getContext('2d').drawImage(src, 0, 0);
      const r = cv.getBoundingClientRect(), sr = stage.getBoundingClientRect();
      offX = r.left - sr.left; offY = r.top - sr.top;
      svg.setAttribute('width', stage.clientWidth); svg.setAttribute('height', stage.clientHeight);
      draw();
    };
    const draw = () => {
      poly.setAttribute('points', q.map(p => `${offX + p[0] * scale},${offY + p[1] * scale}`).join(' '));
      q.forEach((p, i) => { handles[i].style.left = (offX + p[0] * scale) + 'px'; handles[i].style.top = (offY + p[1] * scale) + 'px'; });
    };
    const setF = f => { filter = f; root.querySelectorAll('[data-f]').forEach(b => b.classList.toggle('on', b.dataset.f === f)); };
    setF(filter);
    handles.forEach((h, i) => {
      h.addEventListener('pointerdown', e => {
        e.preventDefault(); touched = true; h.setPointerCapture(e.pointerId);
        const move = ev => {
          const sr = stage.getBoundingClientRect();
          q[i] = [Math.max(0, Math.min(src.width, (ev.clientX - sr.left - offX) / scale)), Math.max(0, Math.min(src.height, (ev.clientY - sr.top - offY) / scale))];
          draw();
        };
        const up = () => { h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up); };
        h.addEventListener('pointermove', move); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
      });
    });
    const toast = msg => { const t = document.getElementById('toast'); if (!t) return; t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), 3200); };
    const auto = async (quiet) => {
      busy(T('detecting'), quiet);
      try {
        const c = await detectCorners(src);
        if (c && !(quiet && touched)) { q = c; draw(); } else if (!c && !quiet) toast(T('noEdge'));
      } catch { if (!quiet) toast(T('cvFail')); }
      busy(null);
    };
    const close = (v) => { window.removeEventListener('resize', layout); root.remove(); resolve(v); };
    root.addEventListener('click', async e => {
      const f = e.target.closest('[data-f]'); if (f) return setF(f.dataset.f);
      const a = e.target.closest('[data-a]'); if (!a) return;
      const act = a.dataset.a;
      if (act === 'cancel') close(null);
      else if (act === 'rot') { const w = src.width; src = rotate90(src); q = q.map(([x, y]) => [src.width - y, x]); q = [q[3], q[0], q[1], q[2]]; void w; layout(); }
      else if (act === 'auto') auto(false);
      else if (act === 'use') {
        busy(T('processing'));
        await new Promise(r => setTimeout(r, 30));
        try {
          let out = warp(src, q);
          out = applyFilter(out, filter);
          const j = await fitJpeg(out);
          const thumb = await thumbFrom(out);
          close({ ...j, mime: 'image/jpeg', thumb, scanned: true });
        } catch { busy(null); toast(T('procErr')); }
      }
    });
    root.querySelector('[data-retake]').addEventListener('change', async e => {
      const f = e.target.files[0]; e.target.value = ''; if (!f) return;
      try { const im = await loadImage(f); src = drawToCanvas(im, MAX_SRC); q = defaultCorners(src); touched = false; layout(); auto(true); } catch { toast(T('procErr')); }
    });
    window.addEventListener('resize', layout);
    requestAnimationFrame(() => { layout(); auto(true); });
  });
}
