// Dokita — encrypted document vault (PWA). Firebase Auth + Firestore (Spark plan), client-side AES-GCM.
import { DICT } from './i18n.js';
import { photoToPage, openScanner, jpegsToPdf, loadImage, drawToCanvas, thumbFrom } from './scan.js';
import { pdfPages, pdfThumb, thumbFromCanvas } from './pdfview.js';

const VERSION = '1.2.0';
const FB = 'https://www.gstatic.com/firebasejs/13.5.1/';
const CHUNK = 900 * 1024;           // Firestore docs max out at 1 MiB
const MAX_FILE = 15 * 1024 * 1024;
const PBKDF2_ITER = 310000;
const PIN_TRIES = 5;

/* ================= small helpers ================= */
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ls = {
  get(k, d = null) { try { const v = localStorage.getItem('dk.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('dk.' + k, JSON.stringify(v)); } catch { } },
  del(k) { try { localStorage.removeItem('dk.' + k); } catch { } }
};
const te = new TextEncoder(), td = new TextDecoder();
const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const b64url = s => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = s => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))));
const rand = n => crypto.getRandomValues(new Uint8Array(n));
const newId = () => { const a = 'abcdefghijklmnopqrstuvwxyz0123456789', r = rand(20); let s = ''; for (const x of r) s += a[x % 36]; return s; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fmtSize = b => !b ? '0 KB' : b < 1024 * 1024 ? Math.max(1, Math.round(b / 1024)) + ' KB' : (b / 1024 / 1024).toFixed(1) + ' MB';
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const daysUntil = ds => { if (!ds) return null; const [y, m, d] = ds.split('-').map(Number); const t = new Date(y, m - 1, d); const n = new Date(); n.setHours(0, 0, 0, 0); return Math.round((t - n) / 86400000); };
const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

/* ================= i18n ================= */
let LANG = ls.get('lang') || ((navigator.language || 'en').toLowerCase().startsWith('id') ? 'id' : 'en');
const T = (k, vars) => { let s = (DICT[LANG] && DICT[LANG][k]) ?? DICT.en[k] ?? k; if (vars) for (const [a, b] of Object.entries(vars)) s = s.replaceAll('{' + a + '}', b); return s; };
const fmtDate = ds => { if (!ds) return ''; const [y, m, d] = ds.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString(LANG === 'id' ? 'id-ID' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); };
const fmtTs = ts => ts ? new Date(ts).toLocaleDateString(LANG === 'id' ? 'id-ID' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const ago = ts => { const d = Math.floor((Date.now() - ts) / 86400000); return d <= 0 ? T('justNow') : d === 1 ? T('dayAgo') : T('daysAgo', { n: d }); };

/* ================= theme ================= */
function applyTheme() {
  const pref = ls.get('theme') || 'system';
  const dark = pref === 'dark' || (pref === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.lang = LANG;
}
window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyTheme);

/* ================= icons ================= */
const sv = (p, s = 20, extra = '') => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${p}</svg>`;
const I = {
  shield: (s) => sv('<path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6l8-3z"/><path d="M9 12l2 2 4-4"/>', s),
  lock: (s) => sv('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>', s),
  search: (s) => sv('<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>', s),
  chevR: (s = 18) => sv('<path d="M9 6l6 6-6 6"/>', s),
  chevL: (s) => sv('<path d="M15 6l-6 6 6 6"/>', s),
  plus: (s) => sv('<path d="M12 5v14M5 12h14"/>', s, 'stroke-width="2.4"'),
  star: (s) => sv('<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>', s),
  starF: (s = 18) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="#D98A1E" aria-hidden="true"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/></svg>`,
  home: (s) => sv('<path d="M3 11l9-7 9 7v9H3z"/>', s),
  folder: (s) => sv('<path d="M3 6h6l2 2h10v11H3z"/>', s),
  gear: (s) => sv('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2"/>', s),
  clock: (s) => sv('<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2"/><path d="M9 2h6"/>', s),
  download: (s) => sv('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>', s),
  share: (s) => sv('<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.2 10.8l7.6-4.4M8.2 13.2l7.6 4.4"/>', s),
  move: (s) => sv('<path d="M3 6h6l2 2h10v11H3z"/><path d="M10 14h6M14 12l2 2-2 2"/>', s),
  edit: (s) => sv('<path d="M4 20h4L19 9l-4-4L4 16z"/>', s),
  trash: (s) => sv('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>', s),
  eye: (s = 18) => sv('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>', s),
  eyeOff: (s = 18) => sv('<path d="M3 3l18 18M10.6 5.1A9.8 9.8 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.2M6.6 6.6C3.9 8.4 2 12 2 12s3.5 7 10 7c1.9 0 3.5-.6 4.9-1.4M9.9 9.9a3 3 0 0 0 4.2 4.2"/>', s),
  copy: (s = 17) => sv('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>', s),
  camera: (s = 22) => sv('<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>', s),
  scan: (s = 22) => sv('<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M8 9h8M8 12h8M8 15h5"/>', s),
  image: (s = 22) => sv('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>', s),
  file: (s = 22) => sv('<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>', s),
  x: (s = 20) => sv('<path d="M6 6l12 12M18 6L6 18"/>', s),
  check: (s = 18) => sv('<path d="M5 12l5 5 9-10"/>', s),
  more: (s = 18) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>`,
  fp: (s = 28) => sv('<path d="M7 10a5 5 0 0 1 10 0v2M12 10v5c0 2 1 4 2 5M9.5 11v3c0 3 1 5 2 7M14.5 13c0 2 .5 4 1.5 5.5M4.5 13c.3-5 3.4-8 7.5-8s7.2 3 7.5 8"/>', s, 'stroke-width="1.8"'),
  del: (s = 26) => sv('<path d="M21 5H8l-6 7 6 7h13z"/><path d="M12 9l6 6M18 9l-6 6"/>', s),
  warn: (s = 16) => sv('<path d="M12 3l10 18H2z"/><path d="M12 10v4M12 17v.5"/>', s),
  rotate: (s = 20) => sv('<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>', s),
  cal: (s = 18) => sv('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>', s),
  filter: (s = 18) => sv('<path d="M4 6h16M7 12h10M10 18h4"/>', s),
  // folder icons
  id: (s) => sv('<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2"/><path d="M6 16c.8-1.5 2-2 3-2s2.2.5 3 2M14 10h4M14 13h3"/>', s),
  family: (s) => sv('<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>', s),
  edu: (s) => sv('<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c3 2 9 2 12 0v-5"/>', s),
  health: (s) => sv('<path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.5A4 4 0 0 1 19 10c0 5.5-7 10-7 10z"/>', s),
  car: (s) => sv('<path d="M5 16l1.5-5h11L19 16"/><rect x="3" y="16" width="18" height="3" rx="1"/><circle cx="7" cy="19.5" r="1"/><circle cx="17" cy="19.5" r="1"/>', s),
  money: (s) => sv('<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h3"/>', s),
  work: (s) => sv('<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V4h6v3M3 12h18"/>', s),
  plane: (s) => sv('<path d="M10 14l-7-3 2-2 7 1 5-5c1-1 3-1 3 0s0 2-1 3l-5 5 1 7-2 2-3-7-4 4v3l-2-1-1-2h3z"/>', s),
  house: (s) => sv('<path d="M4 10l8-6 8 6v10H4z"/><path d="M10 20v-6h4v6"/>', s),
};
const FOLDER_ICONS = ['id', 'family', 'edu', 'health', 'car', 'money', 'work', 'plane', 'house', 'folder'];
const COLORS = ['teal', 'blue', 'purple', 'pink', 'orange', 'green'];

/* ================= state ================= */
const S = {
  cfg: ls.get('cfg'), fa: null, fs: null, auth: null, db: null,
  user: null, vid: null, vault: null, key: null, locked: true,
  items: new Map(), raw: new Map(), pending: false, online: navigator.onLine,
  screen: 'boot', unsub: [], urls: new Map(), filter: 'all', query: '', reveal: new Set(),
  draft: null, select: null, renderT: 0, pdfViews: new Map(),
};
const V = () => S.vid;
const uid = () => S.user && S.user.uid;
const folders = () => [...S.items.values()].filter(x => x.k === 'folder');
const people = () => [...S.items.values()].filter(x => x.k === 'person').sort((a, b) => (a.created || 0) - (b.created || 0));
const docs = () => [...S.items.values()].filter(x => x.k === 'doc');

/* ================= crypto ================= */
async function deriveKey(password, saltB64, iter = PBKDF2_ITER) {
  const base = await crypto.subtle.importKey('raw', te.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: unb64(saltB64), iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}
async function encBytes(key, u8, iv = rand(12)) { return { iv, ct: new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, u8)) }; }
async function decBytes(key, iv, ct) { return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct)); }
async function encJSON(key, obj) { const { iv, ct } = await encBytes(key, te.encode(JSON.stringify(obj))); return { iv: b64(iv), ct: b64(ct) }; }
async function decJSON(key, iv, ct) { return JSON.parse(td.decode(await decBytes(key, unb64(iv), unb64(ct)))); }
async function checkKey(key, check) { try { return (await decJSON(key, check.iv, check.ct)) === 'dokita'; } catch { return false; } }
const rawKey = async k => new Uint8Array(await crypto.subtle.exportKey('raw', k));
const importAes = (raw, extractable = true) => crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, extractable, ['encrypt', 'decrypt']);

// PIN: the vault key is stored on this phone wrapped with a key derived from the PIN.
async function savePin(pin) {
  const salt = b64(rand(16));
  const pk = await deriveKey(pin, salt, 150000);
  const { iv, ct } = await encBytes(pk, await rawKey(S.key));
  ls.set('pin.' + V(), { salt, iv: b64(iv), ct: b64(ct) });
  ls.set('pinFails.' + V(), 0);
}
async function openWithPin(pin) {
  const w = ls.get('pin.' + V()); if (!w) return null;
  try { const pk = await deriveKey(pin, w.salt, 150000); return await importAes(await decBytes(pk, unb64(w.iv), unb64(w.ct))); } catch { return null; }
}
const hasPin = () => !!ls.get('pin.' + V());

// Face ID / fingerprint via WebAuthn PRF (only where the phone + browser support it).
const bioCapable = () => !!(window.PublicKeyCredential && navigator.credentials && window.isSecureContext);
async function enableBio() {
  const prfSalt = rand(32);
  const cred = await navigator.credentials.create({ publicKey: {
    rp: { name: 'Dokita', id: location.hostname }, user: { id: rand(16), name: S.user.email || 'dokita', displayName: S.user.email || 'Dokita' },
    challenge: rand(32), pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
    extensions: { prf: { eval: { first: prfSalt } } }, timeout: 60000
  } });
  const ext = cred.getClientExtensionResults ? cred.getClientExtensionResults() : {};
  if (!ext.prf || ext.prf.enabled === false) throw new Error('noprf');
  let out = ext.prf.results && ext.prf.results.first;
  const credId = new Uint8Array(cred.rawId);
  if (!out) out = await bioGet(credId, prfSalt);
  const bk = await importAes(new Uint8Array(out).slice(0, 32), false);
  const { iv, ct } = await encBytes(bk, await rawKey(S.key));
  ls.set('bio.' + V(), { id: b64(credId), salt: b64(prfSalt), iv: b64(iv), ct: b64(ct) });
}
async function bioGet(credId, prfSalt) {
  const a = await navigator.credentials.get({ publicKey: { challenge: rand(32), allowCredentials: [{ type: 'public-key', id: credId }], userVerification: 'required', extensions: { prf: { eval: { first: prfSalt } } }, timeout: 60000 } });
  const r = a.getClientExtensionResults().prf; if (!r || !r.results || !r.results.first) throw new Error('noprf');
  return r.results.first;
}
async function openWithBio() {
  const b = ls.get('bio.' + V()); if (!b) return null;
  const out = await bioGet(unb64(b.id), unb64(b.salt));
  const bk = await importAes(new Uint8Array(out).slice(0, 32), false);
  return importAes(await decBytes(bk, unb64(b.iv), unb64(b.ct)));
}

/* ================= UI plumbing ================= */
function toast(msg, ms = 3000) { const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.add('hidden'), ms); }
function setApp(html) { $('#app').innerHTML = html; window.scrollTo(0, 0); }
function sheet(html, onClick) {
  return new Promise(resolve => {
    const layer = $('#layer');
    const back = document.createElement('div'); back.className = 'back';
    back.innerHTML = `<div class="sheet" role="dialog" aria-modal="true"><div class="grab"></div>${html}</div>`;
    layer.appendChild(back);
    const close = v => { back.remove(); resolve(v); };
    back.addEventListener('click', e => { if (e.target === back) return close(null); onClick && onClick(e, close, back); });
    const f = back.querySelector('input,select,textarea'); if (f) setTimeout(() => f.focus(), 60);
  });
}
function ask({ title, label, value = '', ok = T('save'), type = 'text', msg }) {
  return sheet(`<h2>${esc(title)}</h2>${msg ? `<p class="sub" style="margin:0">${esc(msg)}</p>` : ''}
    <form class="col" data-f style="display:flex;flex-direction:column;gap:14px">
      ${label !== false ? `<label class="f">${esc(label || title)}<input class="in" name="v" type="${type}" value="${esc(value)}" autocomplete="off"></label>` : ''}
      <div class="row"><button type="button" class="btn sec" data-x>${T('cancel')}</button><button class="btn">${esc(ok)}</button></div></form>`,
    (e, close, el) => { if (e.target.closest('[data-x]')) close(null); }
  ).then(v => v);
}
// ask() resolves on submit via a global submit listener below
document.addEventListener('submit', e => {
  const f = e.target.closest('.sheet form[data-f]'); if (!f) return;
  e.preventDefault();
  const back = f.closest('.back'); const inp = f.querySelector('[name=v]');
  back.dispatchEvent(new CustomEvent('done', { detail: inp ? inp.value : true }));
});
function askP(opts) {
  return new Promise(res => {
    ask(opts).then(v => res(v === null ? null : v));
    const back = $('#layer').lastElementChild;
    back.addEventListener('done', e => { back.remove(); res(e.detail); }, { once: true });
  });
}
function confirmP(msg, ok = T('ok'), danger = false) {
  return sheet(`<p style="margin:4px 0 0;font-size:16px;font-weight:600">${esc(msg)}</p>
    <div class="row"><button class="btn sec" data-v="0">${T('cancel')}</button><button class="btn" data-v="1" ${danger ? 'style="background:var(--danger);color:#fff"' : ''}>${esc(ok)}</button></div>`,
    (e, close) => { const b = e.target.closest('[data-v]'); if (b) close(b.dataset.v === '1'); });
}
function fire(p) { Promise.resolve(p).catch(e => { console.error(e); toast(T('error')); }); }
function scheduleRender() {
  clearTimeout(S.renderT);
  S.renderT = setTimeout(() => {
    const a = document.activeElement;
    if (a && a.closest && a.closest('#app') && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) { S.dirty = true; return; }
    render();
  }, 40);
}
document.addEventListener('focusout', () => setTimeout(() => { if (S.dirty && !S.draft) { S.dirty = false; const a = document.activeElement; if (!(a && a.closest && a.closest('#app') && /INPUT|TEXTAREA|SELECT/.test(a.tagName))) render(); } }, 60));

/* ================= Firebase ================= */
function parseConfig(txt) {
  const out = {};
  for (const k of ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId']) {
    const m = txt.match(new RegExp(`["']?${k}["']?\\s*:\\s*["']([^"']+)["']`));
    if (m) out[k] = m[1].trim();
  }
  return out.apiKey && out.authDomain && out.projectId ? out : null;
}
async function initFirebase() {
  const [app, auth, fs] = await Promise.all([import(FB + 'firebase-app.js'), import(FB + 'firebase-auth.js'), import(FB + 'firebase-firestore.js')]);
  const a = app.getApps().length ? app.getApp() : app.initializeApp(S.cfg);
  S.fa = auth; S.fs = fs;
  S.auth = auth.initializeAuth(a, { persistence: [auth.indexedDBLocalPersistence, auth.browserLocalPersistence] });
  try {
    S.db = fs.initializeFirestore(a, { localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager(), cacheSizeBytes: fs.CACHE_SIZE_UNLIMITED }) });
  } catch (e) { console.warn('persistence off', e); S.db = fs.getFirestore(a); }
}
const dref = (...p) => S.fs.doc(S.db, ...p);
const cref = (...p) => S.fs.collection(S.db, ...p);

/* ================= boot & flow ================= */
async function boot() {
  applyTheme();
  readJoinLink();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => { });
  window.addEventListener('online', () => { S.online = true; scheduleRender(); prefetchFiles(); });
  window.addEventListener('offline', () => { S.online = false; scheduleRender(); });
  window.addEventListener('hashchange', () => { if (!S.locked) render(); });
  document.addEventListener('visibilitychange', onVisibility);
  if (!S.cfg) return go('setup');
  try { await initFirebase(); } catch (e) { console.error(e); S.setupErr = T('setupFail'); return go('setup'); }
  S.fa.onAuthStateChanged(S.auth, async u => {
    S.user = u;
    if (!u) { stopSync(); S.key = null; S.vid = null; return go('auth'); }
    await afterLogin();
  });
}
function readJoinLink() {
  const m = location.hash.match(/#join=([A-Za-z0-9_-]+)/);
  if (!m) return;
  try {
    const j = JSON.parse(unb64url(m[1]));
    if (j.c && parseConfig(JSON.stringify(j.c))) { S.cfg = j.c; ls.set('cfg', j.c); }
    if (j.v) ls.set('joinCode', j.v);
  } catch { }
  history.replaceState(null, '', location.pathname + location.search);
}
function go(screen) { S.screen = screen; render(); }

async function afterLogin() {
  let vid = ls.get('vault.' + uid());
  if (!vid) {
    go('loading');
    try {
      const q = await S.fs.getDocs(S.fs.query(cref('vaults'), S.fs.where('members', 'array-contains', uid())));
      if (!q.empty) vid = q.docs[0].id;
    } catch (e) { console.warn(e); }
  }
  if (!vid) return go('vault');
  await openVault(vid);
}
async function openVault(vid) {
  S.vid = vid; ls.set('vault.' + uid(), vid);
  let meta = ls.get('vmeta.' + vid);
  try {
    const snap = await S.fs.getDoc(dref('vaults', vid));
    if (snap.exists()) { const d = snap.data(); meta = { salt: d.salt, check: d.check, members: d.members || [], lastBackup: d.lastBackup || 0 }; ls.set('vmeta.' + vid, meta); }
  } catch (e) { console.warn(e); }
  if (!meta) { S.vid = null; ls.del('vault.' + uid()); toast(T('vaultOffline')); return go('vault'); }
  S.vault = meta;
  if (hasPin()) return lock();
  go('unlockpw');
}
function lock() {
  S.key = null; S.locked = true; stopSync(); revokeUrls();
  S.pinBuf = ''; go('lock');
}
async function unlocked(key, fromLock) {
  S.key = key; S.locked = false; S.lastActive = Date.now();
  startSync();
  if (!fromLock && !S.changingPin) history.replaceState(null, '', location.pathname + '#/home');
  else if (!location.hash || location.hash.startsWith('#join')) location.hash = '#/home';
  go('app');
}
function onVisibility() {
  if (document.visibilityState === 'hidden') { S.hiddenAt = Date.now(); return; }
  if (!S.key || S.locked) return;
  const mins = ls.get('autolock', 1);
  if (S.hiddenAt && Date.now() - S.hiddenAt >= mins * 60000) lock();
}

/* ================= sync ================= */
function startSync() {
  stopSync();
  const { onSnapshot } = S.fs;
  S.unsub.push(onSnapshot(cref('vaults', V(), 'items'), { includeMetadataChanges: true }, async snap => {
    S.pending = snap.metadata.hasPendingWrites;
    const jobs = [];
    for (const ch of snap.docChanges()) {
      const id = ch.doc.id;
      if (ch.type === 'removed') { S.items.delete(id); S.raw.delete(id); continue; }
      const d = ch.doc.data();
      if (S.raw.get(id) === d.ct) continue;
      S.raw.set(id, d.ct);
      jobs.push(decJSON(S.key, d.iv, d.ct).then(o => S.items.set(id, { ...o, id, k: d.k, u: d.u })).catch(() => { }));
    }
    await Promise.all(jobs);
    if (S.joinedNew && !snap.metadata.fromCache) {
      S.joinedNew = false;
      if (!people().some(p => p.uid === uid())) {
        const nm = myName() || T('me');
        const same = people().find(p => !p.uid && p.name.trim().toLowerCase().split(' ')[0] === nm.toLowerCase().split(' ')[0]);
        if (same) saveItem(same.id, 'person', { ...same, uid: uid() });
        else saveItem(newId(), 'person', { name: nm, color: 'blue', created: Date.now(), uid: uid() });
      }
    }
    if (!S.draft) scheduleRender(); else updateSyncPill();
    prefetchFiles();
  }, e => console.warn('items', e)));
  S.unsub.push(onSnapshot(dref('vaults', V()), snap => {
    if (!snap.exists()) return;
    const d = snap.data();
    S.vault = { salt: d.salt, check: d.check, members: d.members || [], lastBackup: d.lastBackup || 0 };
    ls.set('vmeta.' + V(), S.vault);
  }, () => { }));
}
function stopSync() { S.unsub.forEach(f => { try { f(); } catch { } }); S.unsub = []; S.items.clear(); S.raw.clear(); }
function updateSyncPill() { const p = $('#syncpill'); if (p) p.outerHTML = syncPill(); }

async function saveItem(id, k, data) {
  const clean = { ...data }; delete clean.id; delete clean.k; delete clean.u;
  const { iv, ct } = await encJSON(S.key, clean);
  const u = Date.now();
  S.items.set(id, { ...clean, id, k, u }); S.raw.set(id, ct);
  fire(S.fs.setDoc(dref('vaults', V(), 'items', id), { k, iv, ct, u, by: uid() }));
}
function deleteItem(id) { S.items.delete(id); S.raw.delete(id); fire(S.fs.deleteDoc(dref('vaults', V(), 'items', id))); }

// Files are encrypted once, then split into ≤900 KB chunks, one Firestore doc each.
const have = () => new Set(ls.get('have.' + V(), []));
function markHave(ids) { const h = have(); ids.forEach(i => h.add(i)); ls.set('have.' + V(), [...h]); }
async function putFile(bytes, meta) {
  if (bytes.length > MAX_FILE) throw new Error('big');
  const id = newId();
  const { iv, ct } = await encBytes(S.key, bytes);
  const n = Math.max(1, Math.ceil(ct.length / CHUNK));
  const ids = [];
  for (let i = 0; i < n; i++) {
    const cid = id + '_' + i; ids.push(cid);
    fire(S.fs.setDoc(dref('vaults', V(), 'files', cid), { d: S.fs.Bytes.fromUint8Array(ct.subarray(i * CHUNK, (i + 1) * CHUNK)) }));
  }
  markHave(ids);
  return { ...meta, id, iv: b64(iv), n, size: bytes.length };
}
function delFile(f) { for (let i = 0; i < f.n; i++) fire(S.fs.deleteDoc(dref('vaults', V(), 'files', f.id + '_' + i))); }
async function getChunk(cid) {
  const ref = dref('vaults', V(), 'files', cid);
  try { const s = await S.fs.getDocFromCache(ref); if (s.exists()) return s.data().d.toUint8Array(); } catch { }
  const s = await S.fs.getDoc(ref);
  if (!s.exists()) throw new Error('missing');
  markHave([cid]);
  return s.data().d.toUint8Array();
}
async function fileBytes(f) {
  const parts = await Promise.all(Array.from({ length: f.n }, (_, i) => getChunk(f.id + '_' + i)));
  const total = parts.reduce((a, p) => a + p.length, 0), ct = new Uint8Array(total);
  let o = 0; for (const p of parts) { ct.set(p, o); o += p.length; }
  return decBytes(S.key, unb64(f.iv), ct);
}
async function fileUrl(f) {
  if (S.urls.has(f.id)) return S.urls.get(f.id);
  const u = URL.createObjectURL(new Blob([await fileBytes(f)], { type: f.mime }));
  S.urls.set(f.id, u); return u;
}
function revokeUrls() { S.urls.forEach(u => URL.revokeObjectURL(u)); S.urls.clear(); S.pdfViews.forEach(v => (v.urls || []).forEach(u => URL.revokeObjectURL(u))); S.pdfViews.clear(); }
let prefetching = false;
async function prefetchFiles() {
  if (prefetching || !S.online || !S.key) return;
  prefetching = true;
  try {
    const h = have();
    const want = [];
    for (const d of docs()) for (const f of d.files || []) for (let i = 0; i < f.n; i++) { const c = f.id + '_' + i; if (!h.has(c)) want.push(c); }
    for (const c of want) { if (!S.online || !S.key) break; try { await getChunk(c); } catch { } }
  } finally { prefetching = false; }
}

/* ================= vault creation / join ================= */
async function createVault(pw, name) {
  const vid = newId(), salt = b64(rand(16));
  const key = await deriveKey(pw, salt);
  const check = await encJSON(key, 'dokita');
  await S.fs.setDoc(dref('vaults', vid), { members: [uid()], salt, check, createdAt: Date.now(), v: 1 });
  S.vid = vid; S.key = key; ls.set('vault.' + uid(), vid);
  S.vault = { salt, check, members: [uid()], lastBackup: 0 }; ls.set('vmeta.' + vid, S.vault);
  const me = newId();
  await saveItem(me, 'person', { name: name || T('me'), color: 'teal', created: Date.now(), uid: uid() });
  const defs = [['dfIdentity', 'id', 'teal'], ['dfFamily', 'family', 'blue'], ['dfEducation', 'edu', 'purple'], ['dfHealth', 'health', 'pink'], ['dfVehicle', 'car', 'orange'], ['dfFinance', 'money', 'green']];
  let i = 0;
  for (const [k, icon, color] of defs) await saveItem(newId(), 'folder', { name: T(k), icon, color, parent: null, order: i++, created: Date.now() });
  return key;
}
async function joinVault(code, pw) {
  code = code.trim();
  await S.fs.updateDoc(dref('vaults', code), { members: S.fs.arrayUnion(uid()) });
  const snap = await S.fs.getDoc(dref('vaults', code));
  const d = snap.data();
  const key = await deriveKey(pw, d.salt);
  if (!(await checkKey(key, d.check))) return { bad: true };
  S.vid = code; ls.set('vault.' + uid(), code);
  S.vault = { salt: d.salt, check: d.check, members: d.members, lastBackup: d.lastBackup || 0 }; ls.set('vmeta.' + code, S.vault);
  ls.del('joinCode');
  return { key };
}

/* ================= routing ================= */
function route() {
  const h = (location.hash || '#/home').slice(2).split('?')[0].split('/');
  return { name: h[0] || 'home', id: h[1] || null };
}
const nav = h => { location.hash = h; };

function render() {
  applyTheme();
  const sc = S.screen;
  if (sc === 'boot' || sc === 'loading') return setApp(`<div class="center"><div class="spin"></div><span>${T('loading')}</span></div>`);
  if (sc === 'setup') return renderSetup();
  if (sc === 'auth') return renderAuth();
  if (sc === 'vault') return renderVault();
  if (sc === 'unlockpw') return renderUnlockPw();
  if (sc === 'setpin') return renderPinPad('set');
  if (sc === 'lock') return renderPinPad('lock');
  if (sc !== 'app' || !S.key) return;
  const r = route();
  if (S.draft && r.name !== 'new' && r.name !== 'edit') S.draft = null;
  S.selRoute = r.name + '/' + (r.id || '');
  if (S.select && S.selRoute !== S.selFor) S.select = null;
  ({ all: renderAll, home: renderHome, folders: renderFolders, f: renderFolder, d: renderDoc, new: renderEdit, edit: renderEdit, star: renderStarred, exp: renderExpiring, settings: renderSettings }[r.name] || renderHome)(r);
}

/* ================= pre-app screens ================= */
function renderSetup() {
  setApp(`<div class="scr noNav">
    <div class="hero"><div class="logo">${I.shield(32)}</div><h1>${T('setupTitle')}</h1><p class="sub" style="margin:0">${T('setupSub')}</p></div>
    <div class="card" style="padding:14px;display:flex;flex-direction:column;gap:8px"><p class="sub" style="margin:0">${T('setupSteps')}</p><p class="sub" style="margin:0"><b>${T('setupInvite')}</b></p></div>
    <form id="cfgf" style="display:flex;flex-direction:column;gap:14px">
      <label class="f">${T('setupPaste')}<textarea class="in" name="c" style="height:170px;font-family:ui-monospace,Menlo,monospace;font-size:13px" placeholder="${esc(T('setupPh'))}" autocapitalize="off" autocorrect="off" spellcheck="false"></textarea></label>
      <div class="err" id="cerr">${esc(S.setupErr || '')}</div>
      <button class="btn">${T('setupSave')}</button>
    </form>
    ${langThemeRow()}
  </div>`);
  $('#cfgf').onsubmit = e => {
    e.preventDefault();
    const txt = e.target.c.value.trim();
    const inv = txt.match(/#join=([A-Za-z0-9_-]+)/);
    if (inv) {
      try { const j = JSON.parse(unb64url(inv[1])); if (j.c && parseConfig(JSON.stringify(j.c))) { ls.set('cfg', j.c); if (j.v) ls.set('joinCode', j.v); S.setupErr = ''; location.reload(); return; } } catch { }
    }
    const c = parseConfig(txt);
    if (!c) { $('#cerr').textContent = T('setupBad'); return; }
    ls.set('cfg', c); S.setupErr = ''; location.reload();
  };
  bindLangTheme();
}
function langThemeRow() {
  const th = ls.get('theme') || 'system';
  return `<div class="seg" role="group" aria-label="${T('language')}">${['en', 'id'].map(l => `<button type="button" data-lang="${l}" class="${LANG === l ? 'on' : ''}">${l === 'en' ? 'English' : 'Bahasa Indonesia'}</button>`).join('')}</div>
  <div class="seg" role="group" aria-label="${T('theme')}">${['system', 'light', 'dark'].map(t => `<button type="button" data-th="${t}" class="${th === t ? 'on' : ''}">${T(t)}</button>`).join('')}</div>`;
}
function bindLangTheme(root = document) {
  root.querySelectorAll('[data-lang]').forEach(b => b.onclick = () => { LANG = b.dataset.lang; ls.set('lang', LANG); render(); });
  root.querySelectorAll("[data-th]").forEach(b => b.onclick = () => { ls.set("theme", b.dataset.th); render(); });
}
function authErr(e) {
  const c = (e && e.code) || '';
  if (c.includes('network')) return T('netErr');
  if (c.includes('email-already')) return T('emailUsed');
  if (c.includes('weak-password')) return T('weakPw');
  return T('authErr');
}
function renderAuth() {
  const up = S.authMode === 'up';
  setApp(`<div class="scr noNav">
    <div class="hero"><div class="logo">${I.shield(32)}</div><h1>${T('welcome')}</h1><p class="sub" style="margin:0">${T('welcomeSub')}</p></div>
    <form id="af" style="display:flex;flex-direction:column;gap:14px">
      ${up ? `<label class="f">${T('yourName')}<input class="in" name="n" autocomplete="name" required></label>` : ''}
      <label class="f">${T('email')}<input class="in" name="e" type="email" autocomplete="email" autocapitalize="off" required></label>
      <label class="f">${T('password')}<input class="in" name="p" type="password" autocomplete="${up ? 'new-password' : 'current-password'}" minlength="6" required></label>
      <div class="err" id="aerr"></div>
      <button class="btn" id="abtn">${up ? T('signUp') : T('signIn')}</button>
      ${up ? '' : `<button type="button" class="btn link" id="forgot">${T('forgot')}</button>`}
      <button type="button" class="btn link" id="swap">${up ? T('haveAcc') : T('noAcc')}</button>
    </form>
    ${langThemeRow()}
    <button class="btn link" id="chcfg" style="font-size:13px;color:var(--sub)">${T('changeCfg')}</button>
  </div>`);
  bindLangTheme();
  $('#swap').onclick = () => { S.authMode = up ? 'in' : 'up'; render(); };
  $('#chcfg').onclick = async () => { if (await confirmP(T('changeCfg') + '?')) { ls.del('cfg'); location.reload(); } };
  const f = $('#af');
  if (!up) $('#forgot').onclick = async () => {
    const em = f.e.value.trim(); if (!em) { $('#aerr').textContent = T('needEmail'); return; }
    try { await S.fa.sendPasswordResetEmail(S.auth, em); toast(T('resetSent'), 5000); } catch (e) { $('#aerr').textContent = authErr(e); }
  };
  f.onsubmit = async e => {
    e.preventDefault(); $('#abtn').disabled = true; $('#aerr').textContent = '';
    try {
      if (up) {
        const nm = f.n.value.trim();
        const c = await S.fa.createUserWithEmailAndPassword(S.auth, f.e.value.trim(), f.p.value);
        ls.set('name.' + c.user.uid, nm);
        await S.fa.updateProfile(c.user, { displayName: nm }).catch(() => { });
      } else await S.fa.signInWithEmailAndPassword(S.auth, f.e.value.trim(), f.p.value);
    } catch (err) { $('#aerr').textContent = authErr(err); $('#abtn').disabled = false; }
  };
}
const myName = () => (S.user && (S.user.displayName || ls.get('name.' + S.user.uid))) || '';
function renderVault() {
  const code = ls.get('joinCode') || '';
  const mode = S.vaultMode || (code ? 'join' : 'create');
  setApp(`<div class="scr noNav">
    <div class="hero"><div class="logo">${I.lock(30)}</div><h1>${T('vaultTitle')}</h1><p class="sub" style="margin:0">${T('vaultSub')}</p></div>
    <div class="seg"><button data-m="create" class="${mode === 'create' ? 'on' : ''}">${T('createVault')}</button><button data-m="join" class="${mode === 'join' ? 'on' : ''}">${T('joinVault')}</button></div>
    <form id="vf" style="display:flex;flex-direction:column;gap:14px">
      ${mode === 'join' ? `<label class="f">${T('inviteCode')}<input class="in" name="c" value="${esc(code)}" autocapitalize="off" autocorrect="off" required></label>` : ''}
      <label class="f">${T('vaultPw')}<input class="in" name="p" type="password" autocomplete="new-password" required></label>
      ${mode === 'create' ? `<label class="f">${T('vaultPw2')}<input class="in" name="p2" type="password" autocomplete="new-password" required></label>` : ''}
      <div class="card" style="padding:12px 14px;display:flex;gap:10px;align-items:flex-start"><span style="color:var(--orange-fg);margin-top:2px">${I.warn(18)}</span><span class="sub">${T('vaultPwHint')}</span></div>
      <div class="err" id="verr"></div>
      <button class="btn" id="vbtn">${mode === 'create' ? T('create') : T('join')}</button>
    </form>
    <button class="btn link" id="so" style="color:var(--sub)">${T('signOut')} (${esc(S.user.email)})</button>
  </div>`);
  document.querySelectorAll('[data-m]').forEach(b => b.onclick = () => { S.vaultMode = b.dataset.m; render(); });
  $('#so').onclick = () => S.fa.signOut(S.auth);
  const f = $('#vf');
  f.onsubmit = async e => {
    e.preventDefault(); const err = $('#verr'); err.textContent = '';
    const pw = f.p.value;
    if (mode === 'create') {
      if (pw.length < 8) { err.textContent = T('pwShort'); return; }
      if (pw !== f.p2.value) { err.textContent = T('pwMismatch'); return; }
    }
    $('#vbtn').disabled = true; $('#vbtn').innerHTML = '<div class="spin"></div>';
    try {
      if (mode === 'create') { await createVault(pw, myName()); S.afterPin = true; go('setpin'); }
      else {
        const r = await joinVault(f.c.value, pw);
        if (r.bad) { err.textContent = T('wrongPw'); $('#vbtn').disabled = false; $('#vbtn').textContent = T('join'); return; }
        S.key = r.key;
        S.joinedNew = true; go('setpin');
      }
    } catch (ex) { console.error(ex); err.textContent = mode === 'join' ? T('joinBad') : (S.online ? T('error') : T('netErr')); $('#vbtn').disabled = false; $('#vbtn').textContent = mode === 'create' ? T('create') : T('join'); }
  };
}
function renderUnlockPw() {
  setApp(`<div class="scr noNav">
    <div class="hero"><div class="logo">${I.lock(30)}</div><h1>${T('unlockTitle')}</h1><p class="sub" style="margin:0">${T('unlockSub')}</p></div>
    <form id="uf" style="display:flex;flex-direction:column;gap:14px">
      <label class="f">${T('vaultPw')}<input class="in" name="p" type="password" autocomplete="current-password" required></label>
      <div class="err" id="uerr"></div>
      <button class="btn" id="ubtn">${T('unlock')}</button>
    </form>
    <button class="btn link" id="so" style="color:var(--sub)">${T('signOut')} (${esc(S.user.email)})</button>
  </div>`);
  $('#so').onclick = () => S.fa.signOut(S.auth);
  $('#uf').onsubmit = async e => {
    e.preventDefault(); $('#ubtn').disabled = true; $('#ubtn').innerHTML = '<div class="spin"></div>';
    const key = await deriveKey(e.target.p.value, S.vault.salt);
    if (!(await checkKey(key, S.vault.check))) { $('#uerr').textContent = T('wrongPw'); $('#ubtn').disabled = false; $('#ubtn').textContent = T('unlock'); return; }
    S.key = key; go('setpin');
  };
}
// PIN pad for creating a PIN ('set') and unlocking ('lock').
function renderPinPad(mode) {
  S.pinBuf = S.pinBuf || '';
  const title = mode === 'lock' ? T('welcomeBack') : (S.pinFirst ? T('confirmPin') : T('setPin'));
  const subt = mode === 'lock' ? T('enterPin') : T('setPinSub');
  const bio = mode === 'lock' && ls.get('bio.' + V());
  const mins = ls.get('autolock', 1);
  setApp(`<div class="lock">
    <div class="logo">${I.shield(34)}</div>
    <h1 style="margin-top:20px">${title}</h1><p>${subt}</p>
    <div class="pins" id="pins" role="img" aria-label="${S.pinBuf.length} / 6">${[0, 1, 2, 3, 4, 5].map(i => `<span class="${i < S.pinBuf.length ? 'on' : ''}"></span>`).join('')}</div>
    <div class="err" id="perr" style="min-height:20px">${esc(S.pinErr || '')}</div>
    <p style="font-size:12px;display:flex;gap:6px;align-items:center;margin-top:2px">${I.lock(14)} ${T('encNote')}</p>
    <div class="keys">
      ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button data-k="${n}">${n}</button>`).join('')}
      ${bio ? `<button class="t" data-k="bio" aria-label="${T('useBio')}" style="color:#5FD3B8">${I.fp()}</button>` : '<span></span>'}
      <button data-k="0">0</button>
      <button class="t" data-k="del" aria-label="Delete">${I.del()}</button>
    </div>
    ${mode === 'lock' ? `<button class="btn link" id="fpin" style="margin-top:14px">${T('forgotPin')}</button>
      <p style="margin-top:auto;font-size:13px">${T('autoLockNote', { t: mins === 0 ? T('immediately').toLowerCase() : mins + ' min' })}</p>` : ''}
  </div>`);
  S.pinErr = '';
  const f = $('#fpin'); if (f) f.onclick = () => { S.pinBuf = ''; go('unlockpw'); };
  document.querySelectorAll('[data-k]').forEach(b => b.onclick = () => pinKey(b.dataset.k, mode));
}
async function pinKey(k, mode) {
  if (S.pinBusy) return;
  if (k === 'bio') {
    try { const key = await openWithBio(); if (key && await checkKey(key, S.vault.check)) { S.pinBuf = ''; ls.set('pinFails.' + V(), 0); return unlocked(key, true); } } catch (e) { console.warn(e); }
    toast(T('bioFail')); return;
  }
  if (k === 'del') S.pinBuf = S.pinBuf.slice(0, -1);
  else if (S.pinBuf.length < 6) S.pinBuf += k;
  document.querySelectorAll('#pins span').forEach((s, i) => s.classList.toggle('on', i < S.pinBuf.length));
  if (S.pinBuf.length < 6) return;
  const pin = S.pinBuf; S.pinBusy = true;
  await sleep(120);
  try {
    if (mode === 'set') {
      if (!S.pinFirst) { S.pinFirst = pin; S.pinBuf = ''; return render(); }
      if (S.pinFirst !== pin) { S.pinFirst = null; S.pinBuf = ''; S.pinErr = T('pinMismatch'); return render(); }
      S.pinFirst = null; S.pinBuf = '';
      await savePin(pin);
      const key = S.key;
      await unlocked(key);
      S.changingPin = false;
      if (bioCapable() && !ls.get('bio.' + V()) && !ls.get('bioAsked.' + V())) {
        ls.set('bioAsked.' + V(), true);
        if (await confirmP(T('bioAsk'), T('bioOn'))) { try { await enableBio(); toast('✓'); } catch (e) { console.warn(e); toast(T('bioNo')); } }
      }
      return;
    }
    const key = await openWithPin(pin);
    if (key && await checkKey(key, S.vault.check)) { S.pinBuf = ''; ls.set('pinFails.' + V(), 0); return unlocked(key, true); }
    const fails = ls.get('pinFails.' + V(), 0) + 1; ls.set('pinFails.' + V(), fails);
    S.pinBuf = '';
    if (fails >= PIN_TRIES) { ls.del('pin.' + V()); ls.del('bio.' + V()); toast(T('pinLocked'), 4000); return go('unlockpw'); }
    S.pinErr = T('wrongPin', { n: PIN_TRIES - fails });
    render(); $('#pins') && $('#pins').classList.add('shake');
  } finally { S.pinBusy = false; }
}

/* ================= app chrome ================= */
function syncPill() {
  const st = !S.online ? 'off' : S.pending ? 'sync' : 'ok';
  const txt = st === 'off' ? T('offline') : st === 'sync' ? T('syncing') : T('synced');
  return `<span class="pill ${st === 'off' ? 'off' : ''}" id="syncpill"><span class="dot"></span>${txt}</span>`;
}
function bottomNav(active) {
  const a = (h, n, ic, lab) => `<a href="${h}" class="${active === n ? 'on' : ''}" ${active === n ? 'aria-current="page"' : ''}>${ic}${lab}</a>`;
  return `<nav class="nav"><div class="navin">
    ${a('#/home', 'home', I.home(22), T('home'))}
    ${a('#/folders', 'folders', I.folder(22), T('folders'))}
    <a href="#/new" class="fab" aria-label="${T('upload')}">${I.plus(26)}</a>
    ${a('#/star', 'star', I.star(22), T('starred'))}
    ${a('#/settings', 'settings', I.gear(22), T('settings'))}
  </div></nav>`;
}
const colorCls = c => `background:var(--${c || 'teal'}-bg);color:var(--${c || 'teal'}-fg)`;
function docCountIn(fid, deep = true) {
  let n = docs().filter(d => d.folder === fid && passFilter(d)).length;
  if (deep) for (const f of folders().filter(f => f.parent === fid)) n += docCountIn(f.id, true);
  return n;
}
const passFilter = d => S.filter === 'all' || (d.owners || []).includes(S.filter);
const personName = id => (S.items.get(id) || {}).name || '';
function ownersTags(d) {
  const o = (d.owners || []).map(personName).filter(Boolean);
  return o.map(n => `<span class="tag" style="${colorCls('teal')}">${esc(n)}</span>`).join('');
}
function expTag(d) {
  if (!d.expiry) return '';
  const n = daysUntil(d.expiry), lim = d.remind || 30;
  if (n < 0) return `<span class="tag warn">${T('expiredAgo')}</span>`;
  if (n <= lim) return `<span class="tag warn">${n === 0 ? T('today') : n === 1 ? T('dayLeft') : T('daysLeft', { n })}</span>`;
  return `<span class="tag">${fmtDate(d.expiry)}</span>`;
}
function expiringDocs() {
  return docs().filter(d => d.expiry && d.remind !== -1 && daysUntil(d.expiry) <= (d.remind || 30)).sort((a, b) => a.expiry.localeCompare(b.expiry));
}
function thumbHtml(d, cls = 'thumbimg') {
  if (d.th) return `<img class="${cls}" src="${d.th}" alt="">`;
  const pdf = (d.files || []).some(f => f.mime === 'application/pdf');
  return `<div class="ico" style="${colorCls(pdf ? 'pink' : 'teal')}">${pdf ? 'PDF' : 'IMG'}</div>`;
}
function docRow(d, extra) {
  const f = S.items.get(d.folder);
  const sel = S.select, on = sel && sel.has(d.id);
  return `<a href="#/d/${d.id}" class="li" data-doc="${d.id}">${sel ? `<span class="ico" style="width:26px;height:26px;border-radius:99px;${on ? 'background:var(--accent);color:var(--accent-ink)' : 'border:2px solid var(--line2)'}">${on ? I.check(16) : ''}</span>` : ''}${thumbHtml(d)}<div class="grow"><b>${esc(d.title)}</b><div class="tiny">${esc([(d.owners || []).map(personName).filter(Boolean).join(', '), f && f.name].filter(Boolean).join(' · '))}</div>${extra ? `<div class="tags" style="padding:4px 0 0">${expTag(d)}</div>` : ''}</div>${d.star ? I.starF() : ''}</a>`;
}
function docCard(d) {
  const sel = S.select;
  const on = sel && sel.has(d.id);
  return `<a href="#/d/${d.id}" class="dcard" data-doc="${d.id}" ${on ? 'style="outline:3px solid var(--accent)"' : ''}>
    <div class="dthumb">${d.th ? `<img src="${d.th}" alt="">` : ((d.files || []).some(f => f.mime === 'application/pdf') ? I.file(34) : I.image(34))}${d.star ? `<span class="st">${I.starF(16)}</span>` : ''}${sel ? `<span class="st" style="left:6px;right:auto;color:#fff">${on ? I.check(20) : ''}</span>` : ''}</div>
    <b>${esc(d.title)}</b><div class="tags">${ownersTags(d)}${expTag(d)}</div></a>`;
}
function peopleChips() {
  const ps = people();
  return `<div class="chips" role="group" aria-label="${T('belongsTo')}">
    <button class="chip ${S.filter === 'all' ? 'on' : ''}" data-pf="all">${T('everyone')}</button>
    ${ps.map(p => `<button class="chip ${S.filter === p.id ? 'on' : ''}" data-pf="${p.id}">${esc(p.name)}</button>`).join('')}
    <button class="chip add" data-addp aria-label="${T('addPerson')}">+</button></div>`;
}
function bindCommon() {
  document.querySelectorAll('[data-pf]').forEach(b => b.onclick = () => { S.filter = b.dataset.pf; render(); });
  document.querySelectorAll('[data-addp]').forEach(b => b.onclick = addPerson);
  const lk = $('#lockbtn'); if (lk) lk.onclick = lock;
}
async function addPerson() {
  const n = await askP({ title: T('addPerson'), label: T('personName'), ok: T('add') });
  if (n && n.trim()) { await saveItem(newId(), 'person', { name: n.trim(), color: 'blue', created: Date.now() }); render(); }
}
function folderCard(f) {
  const n = docCountIn(f.id), subs = folders().filter(x => x.parent === f.id).length;
  return `<a href="#/f/${f.id}" class="fold"><div class="ico" style="${colorCls(f.color)}">${(I[f.icon] || I.folder)(20)}</div><div style="min-width:0"><b>${esc(f.name)}</b><div class="tiny">${n === 1 ? T('nFile') : T('nFiles', { n })}${subs ? ' · ' + T('subfolders', { n: subs }) : ''}</div></div></a>`;
}
const sortFolders = list => list.sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || a.name.localeCompare(b.name));

/* ================= home ================= */
function renderHome() {
  const name = myName().split(' ')[0];
  const roots = sortFolders(folders().filter(f => !f.parent));
  const exp = expiringDocs();
  const recentIds = ls.get('recent.' + V(), []).filter(id => S.items.has(id)).slice(0, 5);
  const q = S.query.trim();
  setApp(`<div class="scr">
    <div class="row between">
      <div class="row"><div class="logo">${I.shield(20)}</div><div class="brand">Dokita</div></div>
      <div class="row">${syncPill()}<button class="ibtn" id="lockbtn" aria-label="${T('lockApp')}">${I.lock(18)}</button></div>
    </div>
    <div><div class="sub" style="font-size:14px">${name ? T('hey', { name: esc(name) }) : T('heyNoName')}</div><h1 style="margin-top:2px">${T('tagline')}</h1></div>
    <label class="search">${I.search(18)}<input type="search" id="q" placeholder="${T('searchPh')}" aria-label="${T('searchPh')}" value="${esc(S.query)}" enterkeyhint="search"></label>
    ${peopleChips()}
    <div id="homebody">${q ? searchResults(q) : homeBody(roots, exp, recentIds)}</div>
    ${!standalone() ? `<div class="card" style="padding:12px 14px" ><span class="sub">${T('installHint')}</span></div>` : ''}
  </div>${bottomNav('home')}`);
  bindCommon();
  const qi = $('#q');
  qi.oninput = () => {
    S.query = qi.value; const v = S.query.trim();
    $('#homebody').innerHTML = v ? searchResults(v) : homeBody(roots, exp, recentIds); bindHomeBody();
  };
  bindHomeBody();
}
function homeBody(roots, exp, recentIds) {
  const totalDocs = docs().filter(passFilter).length;
  const e0 = exp[0];
  const expired = exp.filter(d => daysUntil(d.expiry) < 0).length;
  return `<div style="display:flex;flex-direction:column;gap:16px">
    ${e0 ? `<a href="#/exp" class="warncard"><div class="ico" style="background:var(--card);color:var(--orange-fg)">${I.clock(20)}</div>
      <div class="grow"><div style="font-weight:700">${exp.length === 1 ? T('expiring1') : T('expiringN', { n: exp.length })}${expired ? ' · ' + T('expiredN', { n: expired }) : ''}</div>
      <div style="font-size:13px;opacity:.85">${esc(e0.title)}${(e0.owners || []).length ? ' (' + esc((e0.owners || []).map(personName).join(', ')) + ')' : ''} · ${(() => { const n = daysUntil(e0.expiry); return n < 0 ? T('expiredAgo') : n === 0 ? T('today') : T('daysLeft', { n }); })()}</div></div>${I.chevR()}</a>` : ''}
    <a href="#/all" class="card row" style="padding:14px"><div class="ico" style="${colorCls('teal')}">${I.file(20)}</div><div class="grow"><div style="font-weight:700">${T('allDocs')}</div><div class="tiny">${totalDocs === 1 ? T('nFile') : T('nFiles', { n: totalDocs })}</div></div>${I.chevR()}</a>
    <div class="row between"><h2>${T('folders')}</h2><span class="sub">${T('foldersCount', { f: folders().length, d: totalDocs })}</span></div>
    <div class="grid2">${roots.map(folderCard).join('')}</div>
    <button class="dashed" data-newfolder>${T('newFolder')}</button>
    ${recentIds.length ? `<h2>${T('recent')}</h2><div class="list">${recentIds.map(id => docRow(S.items.get(id))).join('')}</div>` : ''}
    ${!docs().length ? `<div class="empty">${T('emptyHome')}</div>` : ''}
  </div>`;
}
function searchResults(q) {
  const s = q.toLowerCase();
  const fs = folders().filter(f => f.name.toLowerCase().includes(s));
  const ds = docs().filter(passFilter).filter(d => [d.title, d.note, d.number, (S.items.get(d.folder) || {}).name, (d.owners || []).map(personName).join(' ')].some(x => x && String(x).toLowerCase().includes(s)));
  if (!fs.length && !ds.length) return `<div class="empty">${T('noResults')}</div>`;
  return `<h2>${T('results')}</h2>${fs.length ? `<div class="grid2" style="margin:12px 0">${fs.map(folderCard).join('')}</div>` : ''}<div class="list">${ds.map(docRow).join('')}</div>`;
}
function bindHomeBody() {
  document.querySelectorAll('[data-newfolder]').forEach(b => b.onclick = () => newFolder(null));
}
async function newFolder(parent) {
  const n = await askP({ title: parent ? T('addSub') : T('newFolder').replace('+ ', ''), label: T('folderName'), ok: T('add') });
  if (!n || !n.trim()) return;
  const par = parent && S.items.get(parent);
  await saveItem(newId(), 'folder', { name: n.trim(), icon: par ? 'folder' : 'folder', color: par ? par.color : COLORS[folders().length % COLORS.length], parent: parent || null, order: 50, created: Date.now() });
  render();
}

/* ================= folders list / folder ================= */
function renderFolders() {
  const roots = sortFolders(folders().filter(f => !f.parent));
  setApp(`<div class="scr"><div class="row between"><h1>${T('folders')}</h1>${syncPill()}</div>${peopleChips()}
    <div class="grid2">${roots.map(folderCard).join('')}</div><button class="dashed" data-newfolder>${T('newFolder')}</button></div>${bottomNav('folders')}`);
  bindCommon(); bindHomeBody();
}
function crumbs(f) {
  const path = []; let p = f && S.items.get(f.parent);
  while (p) { path.unshift(p); p = S.items.get(p.parent); }
  return `<a href="#/folders">${T('folders')}</a>${path.map(x => ` / <a href="#/f/${x.id}">${esc(x.name)}</a>`).join('')} /`;
}
function renderFolder(r) {
  const f = S.items.get(r.id);
  if (!f || f.k !== 'folder') return nav('#/home');
  const subs = sortFolders(folders().filter(x => x.parent === f.id));
  const list = docs().filter(d => d.folder === f.id && passFilter(d)).sort((a, b) => (b.star ? 1 : 0) - (a.star ? 1 : 0) || a.title.localeCompare(b.title));
  const size = docs().filter(d => d.folder === f.id).reduce((a, d) => a + (d.files || []).reduce((x, y) => x + y.size, 0), 0);
  const sel = S.select;
  setApp(`<div class="scr">
    <div class="row">
      <button class="ibtn" data-back aria-label="${T('back')}">${I.chevL()}</button>
      <div class="grow tiny" style="overflow:hidden;white-space:nowrap;text-overflow:ellipsis">${crumbs(f)}</div>
      <button class="ibtn" id="selbtn" aria-label="${T('select')}" style="width:auto;padding:0 12px;font-size:13px;font-weight:700">${sel ? T('done') : T('select')}</button>
      <button class="ibtn" id="fopt" aria-label="${T('more')}">${I.more()}</button>
    </div>
    <div class="row"><div class="ico" style="width:52px;height:52px;border-radius:16px;${colorCls(f.color)}">${(I[f.icon] || I.folder)(26)}</div>
      <div class="grow"><h1>${esc(f.name)}</h1><div class="sub">${[list.length === 1 ? T('nFile') : T('nFiles', { n: list.length }), subs.length ? T('subfolders', { n: subs.length }) : '', size ? fmtSize(size) : ''].filter(Boolean).join(' · ')}</div></div></div>
    ${peopleChips()}
    ${subs.map(s => `<a href="#/f/${s.id}" class="card row" style="padding:10px 12px"><span style="color:var(--${s.color}-fg)">${I.folder(22)}</span><div class="grow"><div style="font-weight:600;font-size:14px">${esc(s.name)}</div><div class="tiny">${T('subfolder')} · ${T('nFiles', { n: docCountIn(s.id) })}</div></div>${I.chevR(16)}</a>`).join('')}
    ${list.length ? `<div class="grid2">${list.map(docCard).join('')}</div><div class="tiny" style="text-align:center">${T('longPress')}</div>` : `<div class="empty">${T('emptyFolder')}</div>`}
    ${selBar(sel)}
  </div>${sel ? '' : `<a href="#/new?folder=${f.id}" class="fabx">${I.plus(20)}${T('addFile')}</a>`}${bottomNav('folders')}`);
  bindCommon();
  $('[data-back]').onclick = () => nav(f.parent ? '#/f/' + f.parent : '#/folders');
  bindSelect(f.id);
  $('#fopt').onclick = () => folderMenu(f);
}
async function folderMenu(f) {
  const v = await sheet(`<h2>${esc(f.name)}</h2><div class="grp">
    <button class="it" data-v="sub">${I.plus(18)}<span class="grow">${T('addSub')}</span></button>
    <button class="it" data-v="ren">${I.edit(18)}<span class="grow">${T('rename')}</span></button>
    <button class="it" data-v="look">${I.image(18)}<span class="grow">${T('look')}</span></button>
    <button class="it" data-v="mv">${I.move(18)}<span class="grow">${T('move')}</span></button>
    <button class="it" data-v="del" style="color:var(--danger)">${I.trash(18)}<span class="grow">${T('delFolder')}</span></button></div>
    <button class="btn sec" data-v="">${T('close')}</button>`, (e, close) => { const b = e.target.closest('[data-v]'); if (b) close(b.dataset.v); });
  if (v === 'sub') return newFolder(f.id);
  if (v === 'ren') { const n = await askP({ title: T('rename'), label: T('folderName'), value: f.name }); if (n && n.trim()) { await saveItem(f.id, 'folder', { ...f, name: n.trim() }); render(); } }
  if (v === 'look') return folderLook(f);
  if (v === 'mv') { const to = await pickFolder(f.parent, f.id); if (to !== undefined) { await saveItem(f.id, 'folder', { ...f, parent: to }); render(); } }
  if (v === 'del') {
    if (folders().some(x => x.parent === f.id) || docs().some(d => d.folder === f.id)) return toast(T('folderNotEmpty'));
    if (await confirmP(T('delFolderQ', { n: f.name }), T('del'), true)) { deleteItem(f.id); nav(f.parent ? '#/f/' + f.parent : '#/folders'); }
  }
}
async function folderLook(f) {
  let icon = f.icon, color = f.color;
  const html = () => `<h2>${T('look')}</h2>
    <div class="swatches">${FOLDER_ICONS.map(i => `<button class="swatch ${i === icon ? 'on' : ''}" data-i="${i}" style="${colorCls(color)}" aria-label="${i}">${I[i](20)}</button>`).join('')}</div>
    <div class="swatches">${COLORS.map(c => `<button class="swatch ${c === color ? 'on' : ''}" data-c="${c}" style="background:var(--${c}-fg)" aria-label="${c}"></button>`).join('')}</div>
    <div class="row"><button class="btn sec" data-x>${T('cancel')}</button><button class="btn" data-ok>${T('save')}</button></div>`;
  const ok = await sheet(html(), (e, close, back) => {
    const i = e.target.closest('[data-i]'), c = e.target.closest('[data-c]');
    if (i) icon = i.dataset.i; if (c) color = c.dataset.c;
    if (i || c) { back.querySelector('.sheet').innerHTML = '<div class="grab"></div>' + html(); return; }
    if (e.target.closest('[data-x]')) close(false);
    if (e.target.closest('[data-ok]')) close(true);
  });
  if (ok) { await saveItem(f.id, 'folder', { ...f, icon, color }); render(); }
}
function folderOptions(selected, exclude) {
  const out = [];
  const walk = (parent, depth) => {
    for (const f of sortFolders(folders().filter(x => (x.parent || null) === parent))) {
      if (f.id === exclude) continue;
      out.push(`<option value="${f.id}" ${f.id === selected ? 'selected' : ''}>${'\u00A0\u00A0\u00A0'.repeat(depth)}${esc(f.name)}</option>`);
      walk(f.id, depth + 1);
    }
  };
  walk(null, 0);
  return out.join('');
}
// Resolves with a folder id, null (top level — only for folders), or undefined (cancelled).
async function pickFolder(current, movingFolder) {
  const v = await sheet(`<h2>${T('moveTo')}</h2><label class="f">${T('folder')}<select class="in" id="pf">${movingFolder ? `<option value="">${T('rootLevel')}</option>` : ''}${folderOptions(current, movingFolder)}</select></label>
    <div class="row"><button class="btn sec" data-x>${T('cancel')}</button><button class="btn" data-ok>${T('move')}</button></div>`,
    (e, close, back) => { if (e.target.closest('[data-x]')) close(null); if (e.target.closest('[data-ok]')) close({ v: back.querySelector('#pf').value || null }); });
  return v ? v.v : undefined;
}

/* ================= selection (folder + all documents) ================= */
function selBar(sel) {
  if (!sel) return '';
  return `<div class="card row" style="padding:10px;position:sticky;bottom:calc(84px + var(--sab));z-index:5"><b class="grow" style="padding-left:6px">${T('nSelected', { n: sel.size })}</b>
    <button class="ibtn" id="selmove" aria-label="${T('move')}">${I.move()}</button><button class="ibtn" id="seldl" aria-label="${T('download')}">${I.download()}</button><button class="ibtn" id="seldel" aria-label="${T('del')}" style="color:var(--danger)">${I.trash()}</button></div>`;
}
function bindSelect(current) {
  const sb = $('#selbtn');
  if (sb) sb.onclick = () => { S.select = S.select ? null : new Set(); S.selFor = S.selRoute; render(); };
  const sel = S.select;
  if (!sel) return;
  document.querySelectorAll('[data-doc]').forEach(a => a.onclick = e => { e.preventDefault(); const id = a.dataset.doc; sel.has(id) ? sel.delete(id) : sel.add(id); render(); });
  $('#selmove').onclick = async () => { if (!sel.size) return; const to = await pickFolder(current); if (to === undefined || !to) return; for (const id of sel) { const d = S.items.get(id); await saveItem(id, 'doc', { ...d, folder: to }); } S.select = null; render(); };
  $('#seldl').onclick = async () => { for (const id of sel) await downloadDoc(S.items.get(id)); };
  $('#seldel').onclick = async () => { if (!sel.size || !(await confirmP(T('delDocQ', { n: T('nDocs', { n: sel.size }) }), T('del'), true))) return; for (const id of sel) removeDoc(S.items.get(id)); S.select = null; render(); };
}

/* ================= all documents ================= */
function sortDocs(list, mode) {
  const by = {
    new: (a, b) => (b.created || 0) - (a.created || 0),
    name: (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }),
    exp: (a, b) => (a.expiry || '9999').localeCompare(b.expiry || '9999') || a.title.localeCompare(b.title),
  }[mode] || ((a, b) => (b.created || 0) - (a.created || 0));
  return list.sort(by);
}
function renderAll() {
  const mode = ls.get('sort', 'new'), view = ls.get('view', 'grid');
  const list = sortDocs(docs().filter(passFilter), mode);
  const sel = S.select;
  setApp(`<div class="scr">
    <div class="row">
      <button class="ibtn" data-back aria-label="${T('back')}">${I.chevL()}</button>
      <h1 class="grow">${T('allDocs')}</h1>
      <button class="ibtn" id="selbtn" style="width:auto;padding:0 12px;font-size:13px;font-weight:700">${sel ? T('done') : T('select')}</button>
    </div>
    ${peopleChips()}
    <div class="row">
      <label class="grow" style="display:flex;align-items:center;gap:8px;font-size:13px;color:var(--sub);font-weight:600">${I.filter(16)}
        <select id="sortsel" class="in" style="height:40px;font-size:14px;font-weight:600" aria-label="${T('sortBy')}">
          ${[['new', T('sortNew')], ['name', T('sortName')], ['exp', T('sortExp')]].map(([v, l]) => `<option value="${v}" ${mode === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select></label>
      <div class="seg" role="group" aria-label="${T('viewAs')}" style="flex:none">
        <button data-view="grid" class="${view === 'grid' ? 'on' : ''}" style="padding:0 12px">${T('viewGrid')}</button>
        <button data-view="list" class="${view === 'list' ? 'on' : ''}" style="padding:0 12px">${T('viewList')}</button>
      </div>
    </div>
    <div class="sub">${list.length === 1 ? T('nFile') : T('nFiles', { n: list.length })}</div>
    ${!list.length ? `<div class="empty">${docs().length ? T('noResults') : T('emptyHome')}</div>`
      : view === 'grid' ? `<div class="grid2">${list.map(docCard).join('')}</div>`
      : `<div class="card" style="padding:0 14px"><div class="list">${list.map(d => docRow(d, true)).join('')}</div></div>`}
    ${selBar(sel)}
  </div>${bottomNav('home')}`);
  bindCommon();
  $('[data-back]').onclick = () => nav('#/home');
  $('#sortsel').onchange = e => { ls.set('sort', e.target.value); render(); };
  document.querySelectorAll('[data-view]').forEach(b => b.onclick = () => { ls.set('view', b.dataset.view); render(); });
  bindSelect(null);
}

/* ================= lists ================= */
function simpleList(title, list, active, empty) {
  setApp(`<div class="scr"><div class="row"><button class="ibtn" data-back aria-label="${T('back')}">${I.chevL()}</button><h1 class="grow">${title}</h1></div>${peopleChips()}
    ${list.length ? `<div class="grid2">${list.map(docCard).join('')}</div>` : `<div class="empty">${empty}</div>`}</div>${bottomNav(active)}`);
  bindCommon(); $('[data-back]').onclick = () => history.length > 1 ? history.back() : nav('#/home');
}
const renderStarred = () => simpleList(T('starred'), docs().filter(d => d.star && passFilter(d)), 'star', T('starredEmpty'));
const renderExpiring = () => simpleList(T('expiringTitle'), expiringDocs().filter(passFilter), 'home', T('noResults'));

/* ================= document view ================= */
// Each image is one page; a PDF is expanded into its own pages.
function viewLabel(d, views, i) {
  const anyPdf = (d.files || []).some(f => f.mime === 'application/pdf');
  if (views.length === 2 && !anyPdf && !(d.files || []).some(x => x.scanned)) return i === 0 ? T('front') : T('back2');
  return T('page', { n: i + 1 });
}
async function docViews(d) {
  const views = [];
  for (const f of d.files || []) {
    if (f.mime === 'application/pdf') {
      let cached = S.pdfViews.get(f.id);
      if (!cached) {
        const bytes = await fileBytes(f);
        try {
          const r = await pdfPages(bytes);
          cached = { urls: r.urls, total: r.total, thumb: r.first ? thumbFromCanvas(r.first) : null };
        } catch (e) { console.warn('pdf', e); cached = { urls: [], total: 0, failed: true }; }
        S.pdfViews.set(f.id, cached);
      }
      if (cached.failed || !cached.urls.length) views.push({ file: f, pdfFail: true });
      else cached.urls.forEach(u => views.push({ url: u, file: f }));
      if (cached.thumb && d.files[0] === f && !d.th && S.key) { const cur = S.items.get(d.id); if (cur && !cur.th) saveItem(d.id, 'doc', { ...cur, th: cached.thumb }); }
    } else views.push({ url: await fileUrl(f), file: f });
  }
  return views;
}
async function buildViewer(d) {
  const pg = $('#pages'); if (!pg) return;
  let views;
  try { views = await docViews(d); }
  catch { if (pg.isConnected) pg.innerHTML = `<div class="page"><span class="tiny" style="color:#A9B5B1;padding:20px;text-align:center">${T('fileMissing')}</span></div>`; return; }
  if (!pg.isConnected) return;
  pg.innerHTML = views.map((v, i) => v.pdfFail
    ? `<button class="page" data-pg="${i}" aria-label="${T('openPdf')}"><div style="display:flex;flex-direction:column;align-items:center;gap:8px">${I.file(48)}<b style="color:#fff">${esc(v.file.name || T('pdfFile'))}</b><span class="tiny" style="color:#A9B5B1">${fmtSize(v.file.size)} · ${T('openPdf')}</span></div></button>`
    : `<button class="page" data-pg="${i}" aria-label="${esc(viewLabel(d, views, i))}"><img src="${v.url}" alt="${esc(viewLabel(d, views, i))}"></button>`).join('');
  const cnt = $('#pgcount'); if (cnt) cnt.textContent = `${views.length === 1 ? T('nPage') : T('nPages', { n: views.length })} · ${fmtSize((d.files || []).reduce((a, x) => a + x.size, 0))}`;
  const chips = $('#pgchips');
  const on = 'background:#fff;color:#14201C;border-color:#fff', off = 'background:transparent;color:#D5DCDA;border-color:#3C4945';
  if (chips) chips.innerHTML = views.length > 1 ? views.map((_, i) => `<button class="chip sm" data-go="${i}" style="${i === 0 ? on : off}">${esc(viewLabel(d, views, i))}</button>`).join('') : '';
  document.querySelectorAll('[data-go]').forEach(b => b.onclick = () => pg.scrollTo({ left: (pg.clientWidth + 10) * +b.dataset.go, behavior: 'smooth' }));
  pg.addEventListener('scroll', () => { const i = Math.round(pg.scrollLeft / (pg.clientWidth + 10)); document.querySelectorAll('[data-go]').forEach((b, j) => { b.style.cssText = j === i ? on : off; }); }, { passive: true });
  pg.querySelectorAll('[data-pg]').forEach(b => b.onclick = () => {
    const v = views[+b.dataset.pg];
    if (v.pdfFail) return openPdfExternally(d, v.file);
    openZoom(v.url, viewLabel(d, views, +b.dataset.pg));
  });
}
async function openPdfExternally(d, f) {
  try {
    if (isIOS && standalone()) return shareFiles([new File([await fileBytes(f)], safeName(f.name || d.title), { type: f.mime })], d.title);
    window.open(await fileUrl(f), '_blank');
  } catch { toast(T('fileMissing')); }
}
function openZoom(u, label) {
  const z = document.createElement('div'); z.className = 'zoom'; let lvl = 1;
  z.innerHTML = `<div class="row" style="padding:calc(10px + var(--sat)) 14px 10px;color:#fff"><button class="ibtn" data-x style="background:#1E2B27;border-color:#33423D;color:#fff" aria-label="${T('close')}">${I.x()}</button><b class="grow">${esc(label)}</b><button class="ibtn" data-z style="background:#1E2B27;border-color:#33423D;color:#fff;width:auto;padding:0 12px">1×</button></div><div class="wrap"><img src="${u}" alt=""></div>`;
  document.body.appendChild(z);
  z.querySelector('[data-x]').onclick = () => z.remove();
  z.querySelector('[data-z]').onclick = e => { lvl = lvl % 3 + 1; z.className = 'zoom' + (lvl > 1 ? ' z' + lvl : ''); e.currentTarget.textContent = lvl + '×'; };
}
function renderDoc(r) {
  const d = S.items.get(r.id);
  if (!d || d.k !== 'doc') return nav('#/home');
  const rec = ls.get('recent.' + V(), []).filter(x => x !== d.id); rec.unshift(d.id); ls.set('recent.' + V(), rec.slice(0, 12));
  const f = S.items.get(d.folder);
  const hide = ls.get('hideNums', true) && !S.reveal.has(d.id);
  const num = d.number ? (hide ? maskNum(d.number) : esc(d.number)) : '';
  const files = d.files || [];
  const pages = files.length;
  const totalSize = files.reduce((a, x) => a + x.size, 0);
  const n = d.expiry ? daysUntil(d.expiry) : null;
  setApp(`<div class="scr noNav" style="padding-bottom:calc(40px + var(--sab))">
    <div class="viewer">
      <div class="row">
        <button class="ibtn" data-back aria-label="${T('back')}" style="background:rgba(255,255,255,.1);border:0;color:#fff">${I.chevL()}</button>
        <div class="grow"><div style="font-weight:700;font-size:17px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(d.title)}</div><div class="tiny" style="color:#A9B5B1">${esc([f && f.name, (d.owners || []).map(personName).filter(Boolean).join(', ')].filter(Boolean).join(' · '))}</div></div>
        <button class="ibtn" id="starbtn" aria-label="${d.star ? T('unstar') : T('star')}" style="background:rgba(255,255,255,.1);border:0;color:#fff">${d.star ? I.starF(20) : I.star(20)}</button>
      </div>
      <div class="pages" id="pages">${files.length ? files.map(() => `<div class="page"><div class="spin"></div></div>`).join('') : ''}</div>
      <div class="row" id="pgchips" style="justify-content:center;gap:8px;flex-wrap:wrap"></div>
    </div>
    <div class="acts">
      <button class="act" id="dl">${I.download()}${T('download')}</button>
      <button class="act" id="sh">${I.share()}${T('share')}</button>
      <button class="act" id="mv">${I.move()}${T('move')}</button>
      <a class="act" href="#/edit/${d.id}">${I.edit()}${T('edit')}</a>
    </div>
    <div class="grp">
      ${d.number ? `<div class="kv"><span>${T('number')}</span><span style="font-variant-numeric:tabular-nums">${num}<button class="mini" id="rev" aria-label="${hide ? T('showNum') : T('hideNum')}">${hide ? I.eye() : I.eyeOff()}</button><button class="mini" id="cp" aria-label="${T('copyNum')}">${I.copy()}</button></span></div>` : ''}
      <div class="kv"><span>${T('belongsTo')}</span><span>${esc((d.owners || []).map(personName).filter(Boolean).join(', ') || T('unassigned'))}</span></div>
      <div class="kv"><span>${T('validUntil')}</span><span ${n !== null && n <= (d.remind || 30) ? 'style="color:var(--orange-fg)"' : ''}>${d.expiry ? fmtDate(d.expiry) + (n !== null && n <= 90 ? ' · ' + (n < 0 ? T('expiredAgo') : T('daysLeft', { n })) : '') : T('noExpiry')}</span></div>
      <div class="kv"><span>${T('files')}</span><span id="pgcount">${pages === 1 ? T('nPage') : T('nPages', { n: pages })} · ${fmtSize(totalSize)}</span></div>
      <div class="kv"><span>${T('added')}</span><span>${fmtTs(d.created)}</span></div>
    </div>
    ${d.expiry ? `<button class="btn sec" id="cal">${I.cal()}${T('addCal')}</button>` : ''}
    ${d.note ? `<div class="card" style="padding:12px 16px"><div class="tiny" style="font-weight:700;margin-bottom:4px">${T('note')}</div><div style="white-space:pre-wrap">${esc(d.note)}</div></div>` : ''}
    <button class="btn danger" id="deld">${T('delDoc')}</button>
  </div>`);
  $('[data-back]').onclick = () => nav(d.folder ? '#/f/' + d.folder : '#/home');
  $('#starbtn').onclick = async () => { await saveItem(d.id, 'doc', { ...d, star: !d.star }); render(); };
  const rv = $('#rev'); if (rv) rv.onclick = () => { S.reveal.has(d.id) ? S.reveal.delete(d.id) : S.reveal.add(d.id); render(); };
  const cp = $('#cp'); if (cp) cp.onclick = async () => { try { await navigator.clipboard.writeText(d.number); toast(T('copied')); } catch { toast(d.number); } };
  $('#dl').onclick = () => downloadDoc(d);
  $('#sh').onclick = () => shareDoc(d);
  $('#mv').onclick = async () => { const to = await pickFolder(d.folder); if (to !== undefined && to) { await saveItem(d.id, 'doc', { ...d, folder: to }); render(); } };
  const cal = $('#cal'); if (cal) cal.onclick = () => calendarFor(d);
  $('#deld').onclick = async () => { if (await confirmP(T('delDocQ', { n: d.title }), T('del'), true)) { removeDoc(d); toast(T('deleted')); nav(d.folder ? '#/f/' + d.folder : '#/home'); } };
  buildViewer(d);
}
const maskNum = s => { const t = String(s).replace(/\s/g, ''); if (t.length <= 6) return '••••'; return esc(t.slice(0, 4) + ' •••• •••• ' + t.slice(-4)); };
function removeDoc(d) { (d.files || []).forEach(delFile); deleteItem(d.id); }
const safeName = s => (String(s || 'Dokita').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').trim() || 'Dokita');
async function docAsFiles(d) {
  const files = d.files || [];
  const imgs = files.filter(f => f.mime.startsWith('image/'));
  const out = [];
  if (imgs.length > 1) {
    const pages = [];
    for (const f of imgs) pages.push({ bytes: await fileBytes(f), w: f.w, h: f.h });
    out.push(new File([jpegsToPdf(pages)], safeName(d.title) + '.pdf', { type: 'application/pdf' }));
  } else if (imgs.length === 1) out.push(new File([await fileBytes(imgs[0])], safeName(d.title) + '.jpg', { type: 'image/jpeg' }));
  for (const f of files.filter(f => f.mime === 'application/pdf')) out.push(new File([await fileBytes(f)], safeName(f.name || d.title).replace(/\.pdf$/i, '') + '.pdf', { type: 'application/pdf' }));
  return out;
}
async function shareFiles(files, title) {
  if (navigator.canShare && navigator.canShare({ files })) { try { await navigator.share({ files, title }); } catch (e) { if (e.name !== 'AbortError') throw e; } return true; }
  return false;
}
function saveBlob(file) {
  const u = URL.createObjectURL(file);
  const a = document.createElement('a'); a.href = u; a.download = file.name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 60000);
}
async function downloadDoc(d) {
  toast(T('loadingFile'), 1500);
  try {
    const files = await docAsFiles(d);
    if (isIOS && standalone()) { if (await shareFiles(files, d.title)) return; }
    files.forEach(saveBlob);
  } catch (e) { console.warn(e); toast(T('fileMissing')); }
}
async function shareDoc(d) {
  try { const files = await docAsFiles(d); if (!(await shareFiles(files, d.title))) files.forEach(saveBlob); }
  catch (e) { console.warn(e); toast(T('fileMissing')); }
}
function calendarFor(d) {
  const dt = d.expiry.replace(/-/g, '');
  const [y, m, dd] = d.expiry.split('-').map(Number);
  const next = new Date(y, m - 1, dd + 1);
  const dt2 = `${next.getFullYear()}${String(next.getMonth() + 1).padStart(2, '0')}${String(next.getDate()).padStart(2, '0')}`;
  const days = d.remind > 0 ? d.remind : 30;
  const title = (LANG === 'id' ? 'Masa berlaku habis: ' : 'Expires: ') + d.title;
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Dokita//EN', 'BEGIN:VEVENT', `UID:${d.id}@dokita`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').split('.')[0]}Z`, `DTSTART;VALUE=DATE:${dt}`, `DTEND;VALUE=DATE:${dt2}`, `SUMMARY:${title.replace(/[,;]/g, ' ')}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${title.replace(/[,;]/g, ' ')}`, `TRIGGER:-P${days}D`, 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const file = new File([ics], safeName(d.title) + '.ics', { type: 'text/calendar' });
  const u = URL.createObjectURL(file);
  if (isIOS) { URL.revokeObjectURL(u); window.open('data:text/calendar;charset=utf-8,' + encodeURIComponent(ics), '_blank'); return; }
  URL.revokeObjectURL(u); saveBlob(file);
}

/* ================= add / edit ================= */
function renderEdit(r) {
  const editing = r.name === 'edit' ? S.items.get(r.id) : null;
  if (r.name === 'edit' && !editing) return nav('#/home');
  if (!S.draft || S.draft.forId !== (editing ? editing.id : 'new')) {
    const qs = new URLSearchParams((location.hash.split('?')[1]) || '');
    const me = people().find(p => p.uid === uid());
    S.draft = editing ? { forId: editing.id, title: editing.title, folder: editing.folder, owners: [...(editing.owners || [])], number: editing.number || '', expiry: editing.expiry || '', remind: editing.remind ?? 30, note: editing.note || '', pages: (editing.files || []).map(f => ({ existing: f, thumb: null })) }
      : { forId: 'new', title: '', folder: qs.get('folder') || (sortFolders(folders().filter(f => !f.parent))[0] || {}).id || '', owners: S.filter !== 'all' ? [S.filter] : (me ? [me.id] : []), number: '', expiry: '', remind: 30, note: '', pages: [] };
  }
  const D = S.draft;
  const ps = people();
  setApp(`<div class="scr noNav">
    <div class="row between"><h1>${editing ? T('editDoc') : T('newDoc')}</h1><button class="ibtn ghost" id="cx" aria-label="${T('close')}">${I.x()}</button></div>
    <div class="opts">
      <button class="opt pri" data-src="scan">${I.scan()}${T('scan')}</button>
      <button class="opt" data-src="photo">${I.camera()}${T('photo')}</button>
      <button class="opt" data-src="gallery">${I.image()}${T('gallery')}</button>
    </div>
    <input type="file" id="in-cam" accept="image/*" capture="environment" class="hidden">
    <input type="file" id="in-gal" accept="image/*,application/pdf" multiple class="hidden">
    ${D.pages.length ? `<div class="pgs">${D.pages.map((p, i) => `<div class="pg"><div class="im">${(p.existing && p.existing.mime === 'application/pdf' || p.mime === 'application/pdf') && !p.thumb ? I.file(28) : `<img data-pthumb="${i}" src="${p.thumb || (i === 0 && editing && editing.th) || ''}" alt="">`}<button class="rm" data-rm="${i}" aria-label="${T('remove')}">${I.x(14)}</button></div><span class="tiny">${D.pages.length === 2 && !D.pages.some(x => x.scanned || (x.existing && x.existing.scanned)) ? (i ? T('back2') : T('front')) : T('page', { n: i + 1 })}</span></div>`).join('')}</div>` : ''}
    <form id="ef" style="display:flex;flex-direction:column;gap:14px">
      <label class="f">${T('name')}<input class="in" name="title" value="${esc(D.title)}" placeholder="${T('namePh')}" required></label>
      <div class="f" style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:700;color:var(--sub)">${T('belongsTo')}
        <div class="chips" style="margin:0;padding:0;flex-wrap:wrap">${ps.map(p => `<button type="button" class="chip sm ${D.owners.includes(p.id) ? 'on' : ''}" data-own="${p.id}" aria-pressed="${D.owners.includes(p.id)}">${esc(p.name)}</button>`).join('')}<button type="button" class="chip sm add" data-addp aria-label="${T('addPerson')}">+</button></div></div>
      <div class="grid2">
        <label class="f">${T('folder')}<select class="in" name="folder">${folderOptions(D.folder)}</select></label>
        <label class="f">${T('expires')}<input class="in" name="expiry" type="date" value="${esc(D.expiry)}"></label>
      </div>
      <label class="f">${T('remind')}<select class="in" name="remind">${[[-1, T('remindNone')], [7], [30], [60], [90]].map(([v, l]) => `<option value="${v}" ${+D.remind === v ? 'selected' : ''}>${l || T('remindDays', { n: v })}</option>`).join('')}</select></label>
      <label class="f">${T('numberOpt')}<input class="in" name="number" value="${esc(D.number)}" inputmode="text" autocomplete="off"></label>
      <label class="f">${T('noteOpt')}<textarea class="in" name="note">${esc(D.note)}</textarea></label>
      <div class="err" id="eerr"></div>
      <button class="btn" id="savebtn">${I.lock(18)}${T('saveEnc')}</button>
    </form>
  </div>`);
  const f = $('#ef');
  const sync = () => { D.title = f.title.value; D.folder = f.folder.value; D.expiry = f.expiry.value; D.remind = +f.remind.value; D.number = f.number.value; D.note = f.note.value; };
  f.addEventListener('input', sync); f.addEventListener('change', sync);
  $('#cx').onclick = async () => { if ((D.pages.some(p => !p.existing) || D.title) && !(await confirmP(T('discardQ'), T('del'), true))) return; S.draft = null; history.length > 1 ? history.back() : nav('#/home'); };
  document.querySelectorAll('[data-own]').forEach(b => b.onclick = () => { sync(); const id = b.dataset.own; D.owners = D.owners.includes(id) ? D.owners.filter(x => x !== id) : [...D.owners, id]; render(); });
  document.querySelectorAll('[data-addp]').forEach(b => b.onclick = async () => { sync(); await addPerson(); });
  document.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { sync(); D.pages.splice(+b.dataset.rm, 1); render(); });
  // fill thumbnails of existing pages
  D.pages.forEach(async (p, i) => {
    if (p.thumb || !p.existing || p.existing.mime === 'application/pdf') return;
    try { const u = await fileUrl(p.existing); const el = document.querySelector(`[data-pthumb="${i}"]`); if (el) el.src = u; } catch { }
  });
  const cam = $('#in-cam'), gal = $('#in-gal');
  document.querySelectorAll('[data-src]').forEach(b => b.onclick = () => { sync(); S.srcMode = b.dataset.src; (b.dataset.src === 'gallery' ? gal : cam).click(); });
  cam.onchange = async () => { const file = cam.files[0]; cam.value = ''; if (file) await addCaptured(file, S.srcMode === 'scan'); };
  gal.onchange = async () => { const list = [...gal.files]; gal.value = ''; for (const file of list) await addCaptured(file, false); };
  f.onsubmit = async e => { e.preventDefault(); sync(); await saveDraft(editing); };
}
async function addCaptured(file, scan) {
  const D = S.draft;
  try {
    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
      if (file.size > MAX_FILE) return toast(T('tooBig'));
      let thumb = null;
      try { toast(T('processing'), 1500); thumb = await pdfThumb(new Uint8Array(await file.arrayBuffer())); } catch (e) { console.warn('pdf thumb', e); }
      D.pages.push({ blob: file, mime: 'application/pdf', name: file.name, size: file.size, thumb });
      if (!D.title) D.title = file.name.replace(/\.pdf$/i, '');
      return render();
    }
    if (scan) {
      const pg = await openScanner(file, T, { x: I.x(), rotate: I.rotate() });
      if (!pg) return;
      D.pages.push(pg);
    } else {
      toast(T('processing'), 1500);
      D.pages.push(await photoToPage(file));
    }
    render();
  } catch (e) { console.warn(e); toast(T('procErr')); }
}
async function saveDraft(editing) {
  const D = S.draft, err = $('#eerr');
  if (!D.title.trim()) { err.textContent = T('needName'); return; }
  if (!D.pages.length) { err.textContent = T('needPage'); return; }
  const btn = $('#savebtn'); btn.disabled = true; btn.innerHTML = `<div class="spin"></div>${T('saving')}`;
  try {
    const files = [];
    let th = null;
    for (let i = 0; i < D.pages.length; i++) {
      const p = D.pages[i];
      if (p.existing) { files.push(p.existing); continue; }
      const bytes = new Uint8Array(await p.blob.arrayBuffer());
      files.push(await putFile(bytes, { mime: p.mime, w: p.w || 0, h: p.h || 0, name: p.name || '', scanned: !!p.scanned }));
    }
    const first = D.pages[0];
    if (first.existing) {
      if (editing && editing.files && editing.files[0] && editing.files[0].id === first.existing.id) th = editing.th || null;
      else if (first.existing.mime.startsWith('image/')) {
        try { const img = await loadImage(new Blob([await fileBytes(first.existing)])); th = await thumbFrom(drawToCanvas(img, 600)); } catch { }
      }
    } else th = first.thumb || null;
    if (editing) for (const old of editing.files || []) if (!files.some(f => f.id === old.id)) delFile(old);
    const id = editing ? editing.id : newId();
    const data = { title: D.title.trim(), folder: D.folder, owners: D.owners, number: D.number.trim(), expiry: D.expiry, remind: D.remind, note: D.note.trim(), star: editing ? !!editing.star : false, files, th, created: editing ? editing.created : Date.now() };
    await saveItem(id, 'doc', data);
    S.draft = null;
    toast(S.online ? T('saved') : T('offlineToast'), 3200);
    nav('#/d/' + id);
  } catch (e) {
    console.error(e); err.textContent = e.message === 'big' ? T('tooBig') : T('error');
    btn.disabled = false; btn.innerHTML = `${I.lock(18)}${T('saveEnc')}`;
  }
}

/* ================= settings ================= */
function renderSettings() {
  const allFiles = docs().flatMap(d => d.files || []);
  const size = allFiles.reduce((a, f) => a + f.size, 0);
  const lb = (S.vault && S.vault.lastBackup) || 0;
  const changed = docs().filter(d => (d.u || 0) > lb).length;
  const mins = ls.get('autolock', 1);
  const th = ls.get('theme') || 'system';
  const bioOn = !!ls.get('bio.' + V());
  const pct = Math.min(100, Math.max(2, Math.round(size / (1024 * 1024 * 1024) * 100)));
  setApp(`<div class="scr">
    <div class="row between"><h1>${T('settingsTitle')}</h1>${syncPill()}</div>
    <div class="darkpanel">
      <div class="row between tiny"><span>${T('stored')}</span><span>${T('storageLine', { n: allFiles.length, s: fmtSize(size) })}</span></div>
      <div class="bar" role="img" aria-label="${fmtSize(size)} / 1 GB"><i style="width:${pct}%"></i></div>
      <div class="row" style="font-size:13px;color:${lb && changed === 0 ? '#5FD3B8' : '#F7C59F'}">${lb && changed === 0 ? I.check(16) : I.warn()}<span>${lb ? T('lastBackup', { d: ago(lb) }) : T('neverBackup')}${lb && changed ? ', ' + T('newSince', { n: changed }) : ''}</span></div>
      <div class="grid2"><button class="btn" id="bk" style="background:#5FD3B8;color:#0B2E28;height:46px;font-size:14px">${T('exportBk')}</button><button class="btn sec" id="rs" style="background:transparent;color:inherit;border-color:#3C4945;height:46px;font-size:14px">${T('restoreBk')}</button></div>
      <div class="tiny">${T('bkNote')}</div>
      <input type="file" id="rsin" accept="application/json,.json" class="hidden">
    </div>

    <h2 class="h3">${T('vaultSec')}</h2>
    <div class="grp">
      <div class="it"><span class="grow">${T('members')}</span><span class="v">${(S.vault.members || []).length}</span></div>
      <button class="it" id="inv"><span class="grow">${T('invite')}</span>${I.share(18)}</button>
      <div class="it"><span class="grow">${T('codeLabel')}</span><span class="v" style="font-family:ui-monospace,Menlo,monospace;font-size:12px">${esc(V())}</span><button class="mini" id="cpcode" aria-label="${T('copyNum')}">${I.copy()}</button></div>
    </div>

    <h2 class="h3">${T('people')}</h2>
    <div class="grp">${people().map(p => `<div class="it"><span class="grow">${esc(p.name)}</span><button class="mini" data-pren="${p.id}" aria-label="${T('rename')}">${I.edit(17)}</button><button class="mini" data-pdel="${p.id}" aria-label="${T('remove')}">${I.trash(17)}</button></div>`).join('')}
      <button class="it" data-addp><span class="grow" style="color:var(--accent);font-weight:600">+ ${T('addPerson')}</span></button></div>

    <h2 class="h3">${T('security')}</h2>
    <div class="grp">
      <button class="it" id="chpin"><span class="grow">${T('changePin')}</span>${I.chevR(16)}</button>
      <div class="it"><span class="grow">${T('bioUnlock')}</span><button class="sw" role="switch" aria-checked="${bioOn}" id="bio" aria-label="${T('bioUnlock')}"></button></div>
      <label class="it"><span class="grow">${T('autoLock')}</span><select id="al" style="border:0;background:transparent;color:var(--sub);font-size:14px;text-align:right">${[0, 1, 5, 15].map(m => `<option value="${m}" ${mins === m ? 'selected' : ''}>${m === 0 ? T('immediately') : T('minN', { n: m })}</option>`).join('')}</select></label>
      <div class="it"><span class="grow">${T('hideNums')}</span><button class="sw" role="switch" aria-checked="${ls.get('hideNums', true)}" id="hn" aria-label="${T('hideNums')}"></button></div>
      <button class="it" id="forget" style="color:var(--danger)"><span class="grow">${T('forgetDevice')}</span></button>
    </div>

    <h2 class="h3">${T('appearance')}</h2>
    <div class="grp" style="padding:12px 16px;display:flex;flex-direction:column;gap:12px">
      <div class="tiny" style="font-weight:700">${T('theme')}</div>
      <div class="seg">${['system', 'light', 'dark'].map(t => `<button data-th="${t}" class="${th === t ? 'on' : ''}">${T(t)}</button>`).join('')}</div>
      <div class="tiny" style="font-weight:700">${T('language')}</div>
      <div class="seg">${['en', 'id'].map(l => `<button data-lang="${l}" class="${LANG === l ? 'on' : ''}">${l === 'en' ? 'English' : 'Bahasa Indonesia'}</button>`).join('')}</div>
    </div>

    <h2 class="h3">${T('account')}</h2>
    <div class="grp">
      <button class="it" id="myname"><span class="grow">${T('yourName')}</span><span class="v">${esc(myName() || '—')}</span>${I.edit(16)}</button>
      <div class="it"><span class="grow">${esc(S.user.email)}</span></div>
      <div class="it"><span class="grow">${T('storagePersist')}</span><span class="v" id="persist">…</span></div>
      <button class="it" id="so" style="color:var(--danger)"><span class="grow">${T('signOut')}</span></button>
    </div>
    <div class="tiny" style="text-align:center">Dokita ${VERSION}</div>
  </div>${bottomNav('settings')}`);
  bindCommon(); bindLangTheme();
  if (navigator.storage && navigator.storage.persisted) navigator.storage.persisted().then(p => { const el = $('#persist'); if (el) el.textContent = p ? T('persistOn') : T('persistOff'); });
  else $('#persist').textContent = T('persistOff');
  $('#bk').onclick = exportBackup;
  $('#rs').onclick = () => $('#rsin').click();
  $('#rsin').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) restoreBackup(f); };
  $('#inv').onclick = invite;
  $('#cpcode').onclick = async () => { try { await navigator.clipboard.writeText(V()); toast(T('copied')); } catch { } };
  document.querySelectorAll('[data-pren]').forEach(b => b.onclick = async () => { const p = S.items.get(b.dataset.pren); const n = await askP({ title: T('rename'), label: T('personName'), value: p.name }); if (n && n.trim()) { await saveItem(p.id, 'person', { ...p, name: n.trim() }); render(); } });
  document.querySelectorAll('[data-pdel]').forEach(b => b.onclick = async () => {
    const p = S.items.get(b.dataset.pdel);
    if (!(await confirmP(T('delPersonQ', { n: p.name }), T('remove'), true))) return;
    for (const d of docs().filter(d => (d.owners || []).includes(p.id))) await saveItem(d.id, 'doc', { ...d, owners: d.owners.filter(x => x !== p.id) });
    deleteItem(p.id); if (S.filter === p.id) S.filter = 'all'; render();
  });
  $('#chpin').onclick = () => { S.pinFirst = null; S.pinBuf = ''; S.changingPin = true; go('setpin'); };
  $('#bio').onclick = async () => {
    if (bioOn) { ls.del('bio.' + V()); return render(); }
    if (!bioCapable()) return toast(T('bioNo'));
    try { await enableBio(); toast('✓'); } catch (e) { console.warn(e); toast(T('bioNo')); }
    render();
  };
  $('#al').onchange = e => { ls.set('autolock', +e.target.value); };
  $('#hn').onclick = () => { ls.set('hideNums', !ls.get('hideNums', true)); S.reveal.clear(); render(); };
  $('#forget').onclick = async () => {
    if (!(await confirmP(T('forgetQ'), T('remove'), true))) return;
    ['pin.', 'bio.', 'pinFails.', 'have.', 'recent.', 'vmeta.', 'bioAsked.'].forEach(k => ls.del(k + V()));
    ls.del('vault.' + uid()); S.vid = null; stopSync(); S.key = null; S.locked = true;
    go('vault');
  };
  $('#myname').onclick = async () => {
    const n = await askP({ title: T('yourName'), label: T('yourName'), value: myName() });
    if (!n || !n.trim()) return;
    const nm = n.trim();
    ls.set('name.' + uid(), nm);
    fire(S.fa.updateProfile(S.user, { displayName: nm }));
    const me = people().find(p => p.uid === uid());
    if (me && (me.name === DICT.en.me || me.name === DICT.id.me || !me.name)) await saveItem(me.id, 'person', { ...me, name: nm });
    render();
  };
  $('#so').onclick = async () => { if (await confirmP(T('signOutQ'), T('signOut'), true)) { stopSync(); S.key = null; await S.fa.signOut(S.auth); } };
}
async function invite() {
  const link = location.origin + location.pathname + '#join=' + b64url(JSON.stringify({ c: S.cfg, v: V() }));
  const text = T('inviteText') + '\n' + link;
  try { if (navigator.share) { await navigator.share({ title: 'Dokita', text }); return; } } catch (e) { if (e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text); toast(T('inviteCopied')); } catch { toast(link, 8000); }
}

/* ================= backup ================= */
async function exportBackup() {
  if (!S.online) return toast(T('bkOffline'), 4000);
  toast(T('bkMaking'), 60000);
  try {
    const items = await S.fs.getDocs(cref('vaults', V(), 'items'));
    const files = await S.fs.getDocs(cref('vaults', V(), 'files'));
    const out = { app: 'dokita', v: 1, at: Date.now(), vault: { salt: S.vault.salt, check: S.vault.check },
      items: items.docs.map(d => ({ id: d.id, ...d.data() })), files: files.docs.map(d => ({ id: d.id, d: b64(d.data().d.toUint8Array()) })) };
    const file = new File([JSON.stringify(out)], `Dokita-backup-${todayStr()}.json`, { type: 'application/json' });
    fire(S.fs.updateDoc(dref('vaults', V()), { lastBackup: Date.now() }));
    S.vault.lastBackup = Date.now();
    toast(T('bkDone'));
    if (!(await shareFiles([file], 'Dokita backup'))) saveBlob(file);
    render();
  } catch (e) { console.error(e); toast(T('error')); }
}
async function restoreBackup(file) {
  let data;
  try { data = JSON.parse(await file.text()); if (data.app !== 'dokita') throw 0; } catch { return toast(T('bkBad')); }
  let key = S.key;
  if (!(await checkKey(key, data.vault.check))) {
    const pw = await askP({ title: T('restoreBk'), msg: T('restorePwQ'), label: T('vaultPw'), type: 'password', ok: T('restoreBk') });
    if (!pw) return;
    key = await deriveKey(pw, data.vault.salt);
    if (!(await checkKey(key, data.vault.check))) return toast(T('bkBad'));
  }
  toast(T('restoring'), 60000);
  try {
    const same = key === S.key;
    const chunks = new Map(data.files.map(f => [f.id, f.d]));
    let n = 0;
    for (const it of data.items) {
      const obj = await decJSON(key, it.iv, it.ct);
      if (it.k === 'doc') {
        const nf = [];
        for (const f of obj.files || []) {
          if (same) {
            for (let i = 0; i < f.n; i++) { const c = chunks.get(f.id + '_' + i); if (c) fire(S.fs.setDoc(dref('vaults', V(), 'files', f.id + '_' + i), { d: S.fs.Bytes.fromUint8Array(unb64(c)) })); }
            nf.push(f);
          } else {
            const parts = []; for (let i = 0; i < f.n; i++) parts.push(unb64(chunks.get(f.id + '_' + i) || ''));
            const ct = new Uint8Array(parts.reduce((a, p) => a + p.length, 0)); let o = 0; for (const p of parts) { ct.set(p, o); o += p.length; }
            const bytes = await decBytes(key, unb64(f.iv), ct);
            const { id, iv, n: nn, size, ...rest } = f; void id; void iv; void nn; void size;
            nf.push(await putFile(bytes, rest));
          }
        }
        obj.files = nf; n++;
      }
      await saveItem(it.id, it.k, obj);
    }
    toast(T('restored', { n }), 4000); render();
  } catch (e) { console.error(e); toast(T('bkBad')); }
}

/* ================= go ================= */
window.addEventListener('error', e => console.error(e.error || e.message));
boot();
