/* ==========================================================================
   core utils — api / dom / format / icons
   ========================================================================== */

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

export const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(n.style, v);
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'html') n.innerHTML = v;
    else if (k === 'dataset') Object.assign(n.dataset, v);
    else n.setAttribute(k, v);
  }
  for (const k of kids.flat()) {
    if (k == null || k === false) continue;
    n.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
  return n;
};

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

export async function api(path, opt = {}) {
  const r = await fetch('/api' + path, {
    headers: { 'Content-Type': 'application/json' },
    ...opt,
    body: opt.body ? JSON.stringify(opt.body) : undefined,
  });
  if (!r.ok) {
    let msg = r.statusText;
    try { msg = (await r.json()).detail || msg; } catch { }
    throw new Error(msg);
  }
  return r.json();
}

/* ---------------- 格式化 ---------------- */
export const flag = cc => (cc && cc.length === 2)
  ? String.fromCodePoint(...[...cc.toUpperCase()].map(c => 0x1F1E6 + c.charCodeAt(0) - 65))
  : '🌐';

export const fmtNum = n => {
  if (n == null) return '—';
  if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (Math.abs(n) >= 1e4) return (n / 1e3).toFixed(1) + 'k';
  return String(Math.round(n));
};

export const fmtDelay = d => (!d || d <= 0) ? '—' : d >= 1000 ? (d / 1000).toFixed(2) + 's' : d + 'ms';
export const fmtSpeed = s => (!s || s <= 0) ? '—' : s >= 10 ? s.toFixed(1) : s.toFixed(2);

export const ago = t => {
  if (!t) return '—';
  const s = Date.now() / 1000 - t;
  if (s < 0) return '刚刚';
  if (s < 45) return '刚刚';
  if (s < 3600) return Math.floor(s / 60) + ' 分钟前';
  if (s < 86400) return Math.floor(s / 3600) + ' 小时前';
  if (s < 86400 * 30) return Math.floor(s / 86400) + ' 天前';
  return new Date(t * 1000).toLocaleDateString('zh-CN');
};

export const since = t => {
  if (!t) return '—';
  const s = Math.max(0, Date.now() / 1000 - t);
  if (s < 60) return Math.ceil(s) + ' 秒';
  if (s < 3600) return Math.ceil(s / 60) + ' 分';
  if (s < 86400) return (s / 3600).toFixed(1) + ' 小时';
  return (s / 86400).toFixed(1) + ' 天';
};

export const until = ts => {
  if (!ts) return '—';
  const s = ts - Date.now() / 1000;
  if (s <= 0) return '即将开始';
  if (s < 60) return Math.ceil(s) + ' 秒后';
  if (s < 3600) return Math.ceil(s / 60) + ' 分钟后';
  if (s < 86400) return (s / 3600).toFixed(1) + ' 小时后';
  return (s / 86400).toFixed(1) + ' 天后';
};

export const fmtClock = t => t ? new Date(t * 1000).toLocaleString('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
}) : '—';

export const fmtDuration = (a, b) => {
  if (!b) return '进行中';
  const s = Math.round(b - a);
  return s < 60 ? s + 's' : Math.floor(s / 60) + 'm ' + (s % 60) + 's';
};

/* 延迟分级 */
export const delayClass = d => {
  if (!d || d <= 0) return '';
  if (d < 300) return 'good';
  if (d < 800) return 'mid';
  if (d < 1600) return 'slow';
  return 'bad';
};

/* 分数等级 */
export const gradeOf = s => s >= 85 ? 'S' : s >= 70 ? 'A' : s >= 55 ? 'B' : s >= 40 ? 'C' : 'D';

/* 健康度状态 */
export const healthState = h => h >= 75
  ? { label: '健康', cls: 'ok', color: 'var(--acid)' }
  : h >= 50
    ? { label: '一般', cls: 'warn', color: 'var(--amber)' }
    : { label: '告急', cls: 'crit', color: 'var(--magenta)' };

/* ---------------- 安全 JSON ---------------- */
export const parseJson = (s, fallback = {}) => {
  if (!s) return fallback;
  if (typeof s === 'object') return s;
  try { return JSON.parse(s); } catch { return fallback; }
};

/* ---------------- 复制 ---------------- */
export async function copy(text, label = '已复制') {
  try {
    await navigator.clipboard.writeText(text);
    toast(label, 'ok');
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      toast(label, 'ok');
      return true;
    } catch {
      toast('复制失败，请手动选择', 'err');
      return false;
    }
  }
}

/* ---------------- toast ---------------- */
const ICONS = {
  ok: '<path d="M20 6L9 17l-5-5"/>',
  err: '<circle cx="12" cy="12" r="9"/><path d="M15 9l-6 6M9 9l6 6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-5M12 8h.01"/>',
};

export function toast(msg, kind = 'ok', ms = 2800) {
  const wrap = $('#toasts');
  if (!wrap) return;
  const node = el('div', { class: `toast ${kind}` });
  node.innerHTML = `<svg class="t-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">${ICONS[kind] || ICONS.ok}</svg><span>${esc(msg)}</span>`;
  wrap.appendChild(node);
  requestAnimationFrame(() => {
    if (window.gsap && !window.__reducedMotion) {
      gsap.fromTo(node, { y: 14, autoAlpha: 0, scale: .96 }, {
        y: 0, autoAlpha: 1, scale: 1, duration: .42, ease: 'back.out(1.6)'
      });
    }
  });
  setTimeout(() => {
    node.classList.add('out');
    setTimeout(() => node.remove(), 260);
  }, ms);
}

/* ---------------- icon set ---------------- */
export const icon = (name, cls = '') => {
  const P = {
    star: '<path d="M12 3.4l2.5 5.3 5.8.8-4.2 4.1 1 5.8-5.1-2.8-5.1 2.8 1-5.8L3.7 9.5l5.8-.8L12 3.4z"/>',
    block: '<circle cx="12" cy="12" r="8.5"/><path d="M6 18L18 6"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a1 1 0 0 1 1-1h10"/>',
    trash: '<path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13"/>',
    edit: '<path d="M4 20h4l10-10-4-4L4 16v4z"/><path d="M14 6l4 4"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    check: '<path d="M20 6L9 17l-5-5"/>',
    refresh: '<path d="M12 3a9 9 0 1 0 9 9"/><path d="M21 3v6h-6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    chevron: '<path d="M9 6l6 6-6 6"/>',
    down: '<path d="M6 9l6 6 6-6"/>',
    play: '<path d="M8 5l11 7-11 7V5z"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
    external: '<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18 15 15 0 0 1 0-18z"/>',
    zap: '<path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/>',
    shield: '<path d="M12 3l7 3v6c0 4-3 7.5-7 9-4-1.5-7-5-7-9V6l7-3z"/>',
    gauge: '<path d="M12 14l4-4"/><path d="M4 18a9 9 0 1 1 16 0"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>',
    alert: '<path d="M12 3.5l9 16H3l9-16z"/><path d="M12 9v5M12 17h.01"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-5M12 8h.01"/>',
    bot: '<rect x="4" y="8" width="16" height="11" rx="2.5"/><path d="M12 8V4M8.5 13h.01M15.5 13h.01"/>',
    film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 10h4M3 14h4M17 10h4M17 14h4"/>',
    tiktok: '<path d="M15 4c.4 2.2 1.8 3.6 4 3.9v2.7c-1.5.1-2.9-.4-4-1.2v5.9a5.3 5.3 0 1 1-5.3-5.3c.3 0 .6 0 .9.1v2.8a2.5 2.5 0 1 0 1.7 2.4V4H15z"/>',
    youtube: '<rect x="3" y="6" width="18" height="12" rx="3"/><path d="M11 9.5l4 2.5-4 2.5v-5z"/>',
    netflix: '<path d="M6 3h4l4 12V3h4v18h-4L10 9v12H6V3z"/>',
    disney: '<path d="M4 15c5-6 11-6 16 0"/><path d="M8 18c3-3 5-3 8 0"/>',
    speed: '<path d="M4 16a8 8 0 1 1 16 0"/><path d="M12 12l3-3"/>',
    lock: '<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
    wave: '<path d="M2 12h3l2-6 4 12 3-8 2 2h6"/>',
    filter: '<path d="M4 5h16l-6 7v6l-4 2v-8L4 5z"/>',
    sort: '<path d="M7 4v16M7 20l-3-3M7 20l3-3"/><path d="M17 20V4M17 4l-3 3M17 4l3 3"/>',
    download: '<path d="M12 4v12"/><path d="M8 12l4 4 4-4"/><path d="M4 20h16"/>',
    upload: '<path d="M12 16V4"/><path d="M8 8l4-4 4 4"/><path d="M4 20h16"/>',
    link: '<path d="M10 13a4 4 0 0 0 5.7 0l2.3-2.3a4 4 0 1 0-5.7-5.7L11 6.3"/><path d="M14 11a4 4 0 0 0-5.7 0L6 13.3a4 4 0 1 0 5.7 5.7l1.3-1.3"/>',
    layers: '<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/>',
    radar: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>',
    spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8"/>',
    bell: '<path d="M18 8a6 6 0 1 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10.5 21h3"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
  };
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;
};

/* 解锁服务元数据 */
export const UNLOCKS = [
  { key: 'chatgpt', label: 'ChatGPT', short: 'GPT', icon: 'bot' },
  { key: 'netflix', label: 'Netflix', short: 'NFLX', icon: 'netflix' },
  { key: 'youtube', label: 'YouTube', short: 'YT', icon: 'youtube' },
  { key: 'tiktok', label: 'TikTok', short: 'TT', icon: 'tiktok' },
  { key: 'disney', label: 'Disney+', short: 'D+', icon: 'disney' },
];

export const PROTO_COLOR = {
  vless: '#0E7B5C', vmess: '#0E7490', trojan: '#B26205',
  ss: '#7C5CD6', hysteria2: '#D6455D', tuic: '#2563EB',
};
