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
};

export function targetIcon(url, size = 18) {
  let domain = '';
  try { domain = new URL(url).hostname.replace(/^www\./, ''); } catch {}
  const svg = BRAND_SVG[domain] || BRAND_SVG[domain.replace(/^[^.]+\./, '')] ||
    (domain === 'chat.openai.com' ? BRAND_SVG['openai.com'] : null);
  const wrap = el('span', { class: 'ticon', style: { width: size + 'px', height: size + 'px' }, title: domain });
  if (svg) {
    // 关键：内层容器必须 line-height:0 —— 否则 span 内会产生行框，
    // 把高度撑到 ~38px，而 .ticon 只有 15px 且 overflow:hidden，图标只露出上半截
    wrap.appendChild(el('span', {
      html: svg,
      style: { width: '100%', height: '100%', display: 'block', lineHeight: '0' },
    }));
    wrap.classList.add('has-img');
    return wrap;
  }
  // 未知域名：尝试favicon，失败回退首字母
  if (domain) {
    const img = el('img', { src: `https://www.google.com/s2/favicons?domain=${domain}&sz=32`, alt: '' });
    img.onload = () => wrap.classList.add('has-img');
    img.onerror = () => img.remove();
    wrap.append(img, el('span', { class: 'ticon-fb' }, (domain[0] || '?').toUpperCase()));
  } else {
    wrap.append(el('span', { class: 'ticon-fb' }, '?'));
  }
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
