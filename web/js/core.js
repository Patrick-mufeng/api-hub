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

// ---- 目标站点图标：内置常见站点的 SVG，离线可用；未知域名回退首字母块 ----
const BRAND_SVG = {
  'google.com': `<svg viewBox="0 0 48 48"><g fill="none" stroke-width="8" stroke-linecap="butt">
    <path d="M44 24c0-1.6-.15-3.2-.44-4.7H24v9.1h11.2a9.6 9.6 0 0 1-4.2 6.3v5.2h6.8C41.7 36.2 44 30.6 44 24z" fill="#4285F4" stroke="none"/>
    <path d="M24 44c5.9 0 10.9-2 14.5-5.3l-6.8-5.2c-1.9 1.3-4.4 2-7.7 2-5.9 0-10.9-4-12.7-9.3H4.3v5.4A21 21 0 0 0 24 44z" fill="#34A853" stroke="none"/>
    <path d="M11.3 26.2a12.6 12.6 0 0 1 0-8.4v-5.4H4.3a21 21 0 0 0 0 19.2z" fill="#FBBC05" stroke="none"/>
    <path d="M24 10.5c3.3 0 6.3 1.1 8.6 3.4l6.1-6.1C34.9 4.2 29.9 2 24 2A21 21 0 0 0 4.3 12.4l7 5.4c1.8-5.3 6.8-7.3 12.7-7.3z" fill="#EA4335" stroke="none"/></g></svg>`,
  'youtube.com': `<svg viewBox="0 0 48 48"><rect x="2" y="10" width="44" height="28" rx="7" fill="#FF0000"/><path d="M20 17.5v13l11-6.5z" fill="#fff"/></svg>`,
  'github.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#171515"/><path d="M24 10a14 14 0 0 0-4.4 27.3c.7.1 1-.3 1-.7v-2.5c-3.9.9-4.7-1.9-4.7-1.9-.6-1.6-1.6-2-1.6-2-1.3-.9.1-.9.1-.9 1.4.1 2.2 1.5 2.2 1.5 1.3 2.2 3.4 1.6 4.2 1.2.1-.9.5-1.6.9-1.9-3.1-.4-6.4-1.6-6.4-7a5.5 5.5 0 0 1 1.5-3.8 5 5 0 0 1 .1-3.7s1.2-.4 4 1.5a13.7 13.7 0 0 1 7.2 0c2.7-1.9 4-1.5 4-1.5.8 2 .3 3.5.1 3.7a5.5 5.5 0 0 1 1.5 3.8c0 5.4-3.3 6.6-6.4 7 .5.4 1 1.3 1 2.6v3.9c0 .4.2.8 1 .7A14 14 0 0 0 24 10z" fill="#fff"/></svg>`,
  'openai.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#10A37F"/><path d="M24 12l10 6v12l-10 6-10-6V18z" fill="none" stroke="#fff" stroke-width="3" stroke-linejoin="round"/><path d="M24 12v24M14 18l20 12M34 18L14 30" stroke="#fff" stroke-width="2.4"/></svg>`,
  'chatgpt.com': null,

  // ---- 第二轮扩充：常用国外站点与测速服务 ----
  'cloudflare.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#F38020"/><path d="M15 30h18a4.4 4.4 0 0 0 0-8.8 6.6 6.6 0 0 0-12.3-1.4A5.2 5.2 0 0 0 15 30z" fill="#fff"/><circle cx="33" cy="32" r="3" fill="#fff" opacity=".8"/></svg>`,
  '1.1.1.1': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#F38020"/><text x="24" y="31" text-anchor="middle" font-family="system-ui,sans-serif" font-size="17" font-weight="700" fill="#fff">1.1</text></svg>`,
  'speed.cloudflare.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#F38020"/><path d="M14 31a10 10 0 1 1 20 0" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round"/><path d="M24 24l6.5-5.5" stroke="#fff" stroke-width="3.4" stroke-linecap="round"/></svg>`,
  'twitter.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#000"/><path d="M29.5 14h-3.2l-5.6 7.3-4.6-7.3h-5l7.1 10.8L10.5 34h3.2l6-7.8 4.9 7.8h5l-7.5-11.4z" fill="#fff"/></svg>`,
  'x.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#000"/><path d="M29.5 14h-3.2l-5.6 7.3-4.6-7.3h-5l7.1 10.8L10.5 34h3.2l6-7.8 4.9 7.8h5l-7.5-11.4z" fill="#fff"/></svg>`,
  'facebook.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#1877F2"/><path d="M27 34v-8h3l.6-4H27v-2.4c0-1.2.3-2 2-2h2.2V14a27 27 0 0 0-3.3-.2c-3.3 0-5.5 2-5.5 5.7V22h-3.2v4h3.2v8z" fill="#fff"/></svg>`,
  'instagram.com': `<svg viewBox="0 0 48 48"><defs><linearGradient id="ig48" x1="0" y1="1" x2="1" y2="0"><stop offset="0%" stop-color="#FEDA75"/><stop offset="50%" stop-color="#D62976"/><stop offset="100%" stop-color="#4F5BD5"/></linearGradient></defs><rect width="48" height="48" rx="10" fill="url(#ig48)"/><rect x="14" y="14" width="20" height="20" rx="6" fill="none" stroke="#fff" stroke-width="2.6"/><circle cx="24" cy="24" r="5" fill="none" stroke="#fff" stroke-width="2.6"/><circle cx="30.5" cy="17.5" r="1.7" fill="#fff"/></svg>`,
  'telegram.org': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#29A9EB"/><path d="M34 15L12 24l6 2.5 2 7 3.5-4 6.5 4.5z" fill="#fff"/><path d="M18 26.5l11.5-7-8 8.5z" fill="#D2E9F7"/></svg>`,
  'wikipedia.org': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#EEEEEE"/><path d="M12 17l4.6 14h2.6l3-8.4 3 8.4h2.6L32.4 17h-2.8l-3.2 10-3-8.4h-2.2L18 27l-3.2-10z" fill="#333"/></svg>`,
  'netflix.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#000"/><path d="M18 14h4l8 20V14h4v20h-4l-8-20v20h-4z" fill="#E50914"/></svg>`,
  'reddit.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#FF4500"/><circle cx="24" cy="26" r="8" fill="#fff"/><circle cx="20.5" cy="25" r="1.6" fill="#FF4500"/><circle cx="27.5" cy="25" r="1.6" fill="#FF4500"/><path d="M20.8 29.5c1.8 1.4 4.6 1.4 6.4 0" stroke="#FF4500" stroke-width="1.8" stroke-linecap="round" fill="none"/><circle cx="33" cy="18" r="2.6" fill="#fff"/></svg>`,
  'discord.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#5865F2"/><path d="M31.5 18.5A17 17 0 0 0 27.5 17l-.6 1.2a15 15 0 0 0-5.8 0L20.5 17a17 17 0 0 0-4 1.5C14 23 13.2 27.3 13.6 31.5A17 17 0 0 0 19 34l1-1.7a11 11 0 0 1-1.8-.9l.5-.4a12 12 0 0 0 10.6 0l.5.4c-.6.3-1.2.6-1.8.9l1 1.7a17 17 0 0 0 5.4-2.5c.5-4.8-.7-9-2.9-13z" fill="#fff"/><circle cx="20.5" cy="27" r="1.9" fill="#5865F2"/><circle cx="27.5" cy="27" r="1.9" fill="#5865F2"/></svg>`,
  'spotify.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#1DB954"/><circle cx="24" cy="24" r="11" fill="#1DB954"/><path d="M17 20.5c4.5-1.5 10-1 13.5 1M18.5 25c3.6-1.2 8-.8 11 1M20 29c2.8-1 6-.7 8.5.7" stroke="#fff" stroke-width="2.2" stroke-linecap="round" fill="none"/></svg>`,
  'amazon.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#232F3E"/><path d="M15 29c3.5 2.5 10 3.5 15.5 1" stroke="#FF9900" stroke-width="2.6" stroke-linecap="round" fill="none"/><path d="M31 29.5l1.5 1.5-.4-2.2z" fill="#FF9900"/><path d="M17 17h3.5l2 8 2.2-8h2.6l2.2 8 2-8H35l-3.4 12h-2.8l-2.2-7.8-2.2 7.8h-2.8z" fill="#fff"/></svg>`,
  'apple.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#111"/><path d="M27.5 15.5c1.2-1.4 2-3.2 1.8-5-1.6.1-3.5 1.1-4.6 2.5-1 1.2-1.9 3.1-1.7 4.9 1.8.1 3.5-.9 4.5-2.4zM30.5 23.5c0-2.6 2.1-3.9 2.2-4-1.2-1.8-3.1-2-3.8-2-1.6-.2-3.1 1-3.9 1-.8 0-2-1-3.3-.9-1.7 0-3.3 1-4.2 2.5-1.8 3.1-.5 7.7 1.3 10.2.9 1.2 1.9 2.6 3.3 2.6 1.3-.1 1.8-.8 3.4-.8s2 .8 3.4.8 2.3-1.3 3.1-2.5a11 11 0 0 0 1.4-2.9c-.1 0-2.9-1.1-2.9-4z" fill="#fff"/></svg>`,
  'microsoft.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#fff"/><rect x="13" y="13" width="10" height="10" fill="#F25022"/><rect x="25" y="13" width="10" height="10" fill="#7FBA00"/><rect x="13" y="25" width="10" height="10" fill="#00A4EF"/><rect x="25" y="25" width="10" height="10" fill="#FFB900"/></svg>`,
  'bing.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#008373"/><path d="M18 12v22l9 5 7-4v-6l-7 3V20z" fill="#fff"/></svg>`,
  'steampowered.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#171A21"/><circle cx="24" cy="20" r="6.5" fill="none" stroke="#fff" stroke-width="2.6"/><circle cx="31" cy="27" r="4" fill="#fff"/><path d="M12 31l8-3.5" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/></svg>`,
  'reddit.com/r': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#FF4500"/><circle cx="24" cy="24" r="9" fill="#fff"/></svg>`,
  'twitch.tv': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#9146FF"/><path d="M16 13h18v13l-5 5h-5l-3.5 3.5V31H16z" fill="none" stroke="#fff" stroke-width="2.4" stroke-linejoin="round"/><path d="M23 19v6M29 19v6" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/></svg>`,
  'pinterest.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#E60023"/><path d="M24 13c-6 0-9 4-9 7.5 0 1.8.9 4 2.4 4.7.3.1.4 0 .5-.3l.5-1.8c0-.2 0-.3-.1-.4a3.6 3.6 0 0 1-.7-2.2c0-2.9 2.2-5.5 5.7-5.5 3.1 0 4.8 1.9 4.8 4.4 0 3.3-1.5 6.1-3.7 6.1-1.2 0-2.1-1-1.8-2.2l.9-3.7c.2-1-.2-1.8-1.3-1.8-1.5 0-2.7 1.6-2.7 3.7 0 1.3.4 2.2.4 2.2l-1.8 7.6c-.3 1.3 0 3 0 3.1h.1c.1 0 1.2-1.5 1.6-2.9l.6-2.3c.4.7 1.6 1.3 2.8 1.3 3.7 0 6.3-3.4 6.3-7.9 0-3.4-2.9-6.6-7.3-6.6z" fill="#fff"/></svg>`,
  'anthropic.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#D4A574"/><path d="M15 32l8-16 8 16M18.5 26h9" stroke="#1a1a1a" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>`,
  'claude.ai': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#D4A574"/><path d="M15 32l8-16 8 16M18.5 26h9" stroke="#1a1a1a" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>`,
  'gemini.google.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#1A73E8"/><path d="M24 13c0 6-6 11-11 11 6 0 11 6 11 11 0-6 6-11 11-11-6 0-11-6-11-11z" fill="#fff"/></svg>`,
  'copilot.microsoft.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#0078D4"/><circle cx="20" cy="23" r="7" fill="#fff"/><circle cx="29" cy="26" r="5" fill="#fff" opacity=".75"/></svg>`,
  'perplexity.ai': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#20808D"/><path d="M24 13v22M14 20l10-7 10 7M14 28l10 7 10-7" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>`,
  'gitlab.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#FC6D26"/><path d="M24 35L13 20l3-8 4 8h8l4-8 3 8z" fill="#fff"/></svg>`,
  'stackoverflow.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#F48024"/><path d="M17 29h14M17 24h14M18 19l12 3M20 14l11 6" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/><path d="M17 32h14v3H17z" fill="#fff"/></svg>`,
  'npmjs.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#CB3837"/><path d="M13 17h22v14h-5.5v-9H24v9h-11z" fill="#fff"/></svg>`,
  'docker.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#2496ED"/><g fill="#fff"><rect x="14" y="25" width="4" height="4"/><rect x="19" y="25" width="4" height="4"/><rect x="24" y="25" width="4" height="4"/><rect x="19" y="20" width="4" height="4"/><rect x="24" y="20" width="4" height="4"/><rect x="29" y="25" width="4" height="4"/><path d="M12 31h22a6 6 0 0 0 6-6c-2 0-3 .5-4 1.5-.5-2-2-3-2-3-1 1.5-1.5 3-1 4.5H12z"/></g></svg>`,
  'baidu.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#2932E1"/><path d="M18 16c-2.2 0-4 2.4-4 5.4s1.8 5.4 4 5.4 4-2.4 4-5.4-1.8-5.4-4-5.4zM30 16c-2.2 0-4 2.4-4 5.4s1.8 5.4 4 5.4 4-2.4 4-5.4-1.8-5.4-4-5.4z" fill="#fff"/><path d="M24 28c-3.8 0-7 2.6-7 5.6 0 2 1.8 3.4 4.4 3.4 1.6 0 2.2-.3 2.6-.3s1 .3 2.6.3c2.6 0 4.4-1.4 4.4-3.4 0-3-3.2-5.6-7-5.6z" fill="#fff" opacity=".85"/></svg>`,
  'bilibili.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#00A1D6"/><rect x="14" y="20" width="20" height="14" rx="3" fill="none" stroke="#fff" stroke-width="2.4"/><path d="M19 15l4 4M29 15l-4 4" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/><circle cx="20" cy="27" r="1.5" fill="#fff"/><circle cx="28" cy="27" r="1.5" fill="#fff"/></svg>`,
  'taobao.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#FF5000"/><path d="M16 18h16M24 14v6M15 25c4 5 10 7 16 7M31 22c-2 6-6 9-11 11" stroke="#fff" stroke-width="2.4" stroke-linecap="round" fill="none"/></svg>`,
  'jd.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#E1251B"/><path d="M17 15v13c0 3 2 5 5 5h1M17 21h8M28 15v18M28 15h4c3 0 5 2 5 4.5S35 24 32 24h-4" stroke="#fff" stroke-width="2.4" stroke-linecap="round" fill="none"/></svg>`,
  'qq.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#12B7F5"/><path d="M24 12c-4.5 0-7 3.4-7 7.5 0 2-.5 4-1.5 5.5-.8 1.2-1.5 2.4-1.5 3.5 0 1 .8 1.8 2 1.8 1 0 1.8-.5 2.4-1.2.8 1.6 2 3 3.4 3.9h4.4c1.4-.9 2.6-2.3 3.4-3.9.6.7 1.4 1.2 2.4 1.2 1.2 0 2-.8 2-1.8 0-1.1-.7-2.3-1.5-3.5-1-1.5-1.5-3.5-1.5-5.5 0-4.1-2.5-7.5-7-7.5z" fill="#fff"/></svg>`,
  'weibo.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#E6162D"/><ellipse cx="22" cy="27" rx="10" ry="7" fill="#fff"/><ellipse cx="22" cy="27" rx="4" ry="3" fill="#E6162D"/><path d="M31 15c2.5 0 4.5 2 4.5 4.5" stroke="#fff" stroke-width="2" stroke-linecap="round" fill="none"/></svg>`,
  'zhihu.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#0084FF"/><path d="M15 16h11v5H15zM15 24h11v8h-5.5l-2.5 3v-3H15zM30 16h5v18h-5z" fill="#fff"/></svg>`,
  'douyin.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#000"/><path d="M28 13v12a5 5 0 1 1-4-4.9" stroke="#fff" stroke-width="2.6" fill="none" stroke-linecap="round"/><path d="M28 13c1 3.5 3.5 5.5 7 5.5" stroke="#25F4EE" stroke-width="2.6" fill="none" stroke-linecap="round"/></svg>`,
  'xiaohongshu.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#FF2442"/><path d="M15 17h18v14H15z" fill="none" stroke="#fff" stroke-width="2.4"/><path d="M19 22h10M19 26h6" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/></svg>`,
  'aliyun.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#FF6A00"/><path d="M14 26c0-5 3.5-9 8-9s8 4 8 9" stroke="#fff" stroke-width="2.6" fill="none" stroke-linecap="round"/><path d="M32 24h3M13 24h3" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/><path d="M16 33c3 3 11 3 16 0" stroke="#fff" stroke-width="2.6" fill="none" stroke-linecap="round"/></svg>`,
  'tencent.com': `<svg viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#0052D9"/><path d="M14 24a10 10 0 0 1 10-10c4 0 7.5 2.5 9 6M34 24a10 10 0 0 1-10 10c-4 0-7.5-2.5-9-6" stroke="#fff" stroke-width="2.6" fill="none" stroke-linecap="round"/></svg>`,
};

// 域名 → 稳定配色：同一域名永远同一颜色，不会每次都变
// 用简单的 FNV-1a，色相均匀分布，饱和度和明度固定保证与设计系统协调
const LETTER_HUES = [258, 210, 174, 148, 32, 8, 340, 292];
function _domainHue(domain) {
  let h = 2166136261;
  for (let i = 0; i < domain.length; i++) {
    h ^= domain.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return LETTER_HUES[Math.abs(h) % LETTER_HUES.length];
}

export function targetIcon(url, size = 18) {
  let domain = '';
  try { domain = new URL(url).hostname.replace(/^www\./, ''); } catch {}

  // 1) 内置品牌图标：多级匹配（完整域名 → 去子域 → 主域）
  const bare = domain.replace(/^[^.]+(?=\.)/, '');
  const main = domain.split('.').slice(-2).join('.');
  const svg = BRAND_SVG[domain] || BRAND_SVG[bare] || BRAND_SVG[main] ||
    (domain === 'chat.openai.com' ? BRAND_SVG['openai.com'] : null);

  const wrap = el('span', {
    class: 'ticon',
    style: { width: size + 'px', height: size + 'px' },
    title: domain || url,
  });

  if (svg) {
    wrap.appendChild(el('span', {
      html: svg,
      style: { width: '100%', height: '100%', display: 'block', lineHeight: '0' },
    }));
    wrap.classList.add('has-img');
    return wrap;
  }

  // 2) 未收录：配色字母 —— 不依赖任何外部服务，墙内也能秒开
  if (domain) {
    // 取主域的第一段做字母：api.example.com → E，example.com → E
    const seg = (main || domain).split('.')[0];
    const ch = (seg[0] || '?').toUpperCase();
    const hue = _domainHue(domain);
    const node = el('span', {
      class: 'ticon-letter',
      style: {
        width: '100%', height: '100%',
        display: 'grid', placeItems: 'center',
        background: `hsl(${hue} 68% 93%)`,
        color: `hsl(${hue} 52% 42%)`,
        fontSize: Math.max(7, Math.round(size * 0.52)) + 'px',
        fontWeight: '750',
        lineHeight: '1',
        borderRadius: Math.max(2, Math.round(size * 0.18)) + 'px',
      },
    }, ch);
    wrap.appendChild(node);
    wrap.classList.add('has-letter');
    return wrap;
  }

  // 3) 连域名都解析不出来（非 URL 或写错）
  wrap.appendChild(el('span', {
    class: 'ticon-letter',
    style: { width: '100%', height: '100%', display: 'grid', placeItems: 'center',
             background: 'var(--surface-3)', color: 'var(--ink-4)',
             fontSize: Math.max(7, Math.round(size * 0.52)) + 'px', fontWeight: '750' },
  }, '?'));
  return wrap;
}

// 国旗用 flagcdn 位图：Windows/Chrome 没有国旗 emoji 字形，emoji 会退化成字母对
export function flagImg(cc, h = 13) {
  const low = (cc || '').toLowerCase();
  if (!/^[a-z]{2}$/.test(low)) return null;
  const img = el('img', {
    src: `https://flagcdn.com/w40/${low}.png`,
    alt: cc.toUpperCase(),
    style: { height: h + 'px', width: 'auto', borderRadius: '2px', boxShadow: '0 0 0 1px rgba(16,16,20,.08)' },
    loading: 'lazy',
  });
  img.onerror = () => img.replaceWith(el('span', { class: 'flag' }, flag(cc)));
  return img;
}

export function ccCell(cc) {
  if (!cc) return el('span', { class: 'faint' }, '—');
  const cell = el('span', { class: 'cc-cell' });
  const fi = flagImg(cc);
  cell.append(fi || el('span', { class: 'flag' }, flag(cc)),
    el('span', { class: 'cc' }, cc.toUpperCase()));
  return cell;
}
