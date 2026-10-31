// ============ 基础工具：DOM / API / 格式化 ============
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null) continue;
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
    else if (k in node && (k === 'checked' || k === 'disabled' || k === 'value' || k === 'selected')) node[k] = v;
    else node.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    node.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return node;
}

// ---- API ----
export async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
    body: opts.body != null ? JSON.stringify(opts.body) : undefined,
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try { msg = (await res.json()).detail || msg; } catch {}
    throw new Error(msg);
  }
  return res.json();
}

// ---- 格式化 ----
export function fmtMs(ms) {
  if (ms == null) return '—';
  return ms >= 10000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}`;
}

export function latClass(ms) {
  if (ms == null) return 'na';
  if (ms < 400) return 'fast';
  if (ms < 800) return 'mid';
  if (ms < 1500) return 'slow';
  return 'fail';
}

export function latBadge(ms) {
  if (ms == null) return el('span', { class: 'lat na' }, '—');
  return el('span', { class: `lat ${latClass(ms)}` }, fmtMs(ms));
}

export function fmtTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function fmtTimeSec(ts) {
  if (!ts) return '—';
  const d = new Date(ts * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function fmtDur(sec) {
  sec = Math.max(0, Math.round(sec));
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m${sec % 60 ? ' ' + (sec % 60) + 's' : ''}`;
  return `${Math.floor(sec / 3600)}h ${Math.floor((sec % 3600) / 60)}m`;
}

export function fmtAgo(ts) {
  if (!ts) return '从未';
  return `${fmtDur(Date.now() / 1000 - ts)}前`;
}

export function flag(cc) {
  cc = (cc || '').toUpperCase();
  if (cc.length !== 2 || /[^A-Z]/.test(cc)) return '🏳️';
  return String.fromCodePoint(...[...cc].map(c => 0x1F1E6 + c.charCodeAt(0) - 65));
}

export function debounce(fn, ms = 250) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

export const FAV_LABEL = { active: '自动收藏', locked: '手动锁定', banned: '已屏蔽' };
