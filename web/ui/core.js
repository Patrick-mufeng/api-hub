// ============ 基础工具：DOM / 接口 / 图标 / 格式化 ============
import BRAND_SVG from './brands.js';


/** 建元素。children 里的 null / false 会被跳过，所以条件内容可以直接写进去。 */
export function h(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (k in node && (k === 'checked' || k === 'disabled' || k === 'value' || k === 'selected')) node[k] = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    node.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return node;
}

/** 给已有节点换内容：同样滤掉 null / false（原生方法会把 null 写成文字）。 */
export function put(node, ...children) {
  node.replaceChildren(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return node;
}

export const frag = (...children) => {
  const f = document.createDocumentFragment();
  for (const c of children.flat(Infinity)) if (c != null && c !== false) f.append(c.nodeType ? c : String(c));
  return f;
};

/** 调接口。失败时抛出的 Error 带后端给的说明，页面 catch 后直接 toast(e.message)。 */
export async function api(path, { method = 'GET', body } = {}) {
  const opt = { method, headers: {} };
  if (body !== undefined) {
    opt.headers['Content-Type'] = 'application/json';
    opt.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, opt);
  } catch {
    throw new Error('连不上服务，请确认 API-HUB 还在运行');
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* 不是 JSON（比如订阅正文） */ }
  if (!res.ok) throw new Error((data && (data.detail || data.msg)) || `请求失败（${res.status}）`);
  return data;
}

export const debounce = (fn, ms = 250) => {
  let t = 0;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
};

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // 非安全上下文（http 局域网地址）没有 clipboard API：退回到选中文本复制
    try {
      const ta = h('textarea', { style: { position: 'fixed', opacity: '0' } });
      ta.value = text;
      document.body.append(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch { return false; }
  }
}

/* ---------------- 图标：单线，1.7 描边，跟随文字颜色。不用 emoji 当图标 ---------------- */
const PATHS = {
  sub: '<path d="M4 8.5 12 14l8-5.5"/><path d="M4 14l8 5.5 8-5.5"/>',
  nodes: '<rect x="3.5" y="4" width="17" height="6.5" rx="1.6"/><rect x="3.5" y="13.5" width="17" height="6.5" rx="1.6"/><path d="M7 7.2h.01M7 16.8h.01"/>',
  runs: '<path d="M3 12h4l3-7 4 14 3-7h4"/>',
  sources: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.6 2.6 3.6 5.4 3.6 8.5s-1 5.9-3.6 8.5c-2.6-2.6-3.6-5.4-3.6-8.5s1-5.9 3.6-8.5Z"/>',
  settings: '<path d="M4 7h9M17 7h3M4 17h4M12 17h8"/><circle cx="15" cy="7" r="2.2"/><circle cx="10" cy="17" r="2.2"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  play: '<path d="M7 4.8v14.4L19 12Z"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1.8"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 2 2h2.5"/>',
  qr: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h3M20 17v3"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
  fail: '<path d="M6 6l12 12M18 6 6 18"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.4-4.4"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  trash: '<path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13"/><path d="M10 11v5M14 11v5"/>',
  download: '<path d="M12 4v11M7.5 11 12 15.5 16.5 11M5 19.5h14"/>',
  upload: '<path d="M12 15V4M7.5 8 12 3.5 16.5 8M5 19.5h14"/>',
  alert: '<path d="M12 4 3 19.5h18Z"/><path d="M12 10v4M12 16.8v.01"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 7.6v.01"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  zap: '<path d="M13 3 4.5 14H11l-1 7 8.5-11H12Z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  broom: '<path d="M14.5 3.5 20 9"/><path d="M9 21c-3 0-6-2.6-6-6l4-1 3 3Z"/><path d="m10 14 4-4 3 3-4 4"/>',
  database: '<ellipse cx="12" cy="6" rx="7.5" ry="3"/><path d="M4.5 6v12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3V6"/><path d="M4.5 12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3"/>',
  link: '<path d="M10 13.5a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.3 1.3"/><path d="M14 10.5a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.3-1.3"/>',
  filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
  vault: '<path d="M4 8.2h16v10.6a1.2 1.2 0 0 1-1.2 1.2H5.2A1.2 1.2 0 0 1 4 18.8Z"/><path d="M4 8.2 6 4.4h12l2 3.8"/><path d="M12 11v3.6"/><circle cx="12" cy="12.4" r="2.3"/>',
  right: '<path d="m9 6 6 6-6 6"/>',
  dups: '<rect x="7.5" y="7.5" width="12" height="12" rx="2"/><path d="M15.5 7.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 2 2h1.5"/>',
  sun: '<circle cx="12" cy="12" r="3.6"/><path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6"/>',
  moon: '<path d="M19.5 14.2A7.6 7.6 0 0 1 9.8 4.5a7.6 7.6 0 1 0 9.7 9.7z"/>',
  arrow: '<path d="M7 17 17 7M8.5 7H17v8.5"/>',
};
/** 画一个图标。name 取 PATHS 的键，size 是像素。 */
export function svg(name, size = 16, sw = 1.7) {
  const d = PATHS[name] || PATHS.info;
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
}
export const ico = (name, size = 16) => h('span', { class: 'row', style: { display: 'inline-flex' }, html: svg(name, size) });

/* ---------------- 格式化 ---------------- */
const pad = (n) => String(n).padStart(2, '0');
export const fmtNum = (n) => (n == null ? '—' : Number(n).toLocaleString('zh-CN'));
export const fmtMs = (ms) => (ms == null ? '—' : ms >= 10000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}`);
export function fmtClock(ts) {
  if (!ts) return '—';
  const d = new Date(ts * 1000);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
/** 月-日 时:分；和今天同一天就只给时分 */
export function fmtTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts * 1000), now = new Date();
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return d.toDateString() === now.toDateString() ? hm : `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hm}`;
}
export function fmtDur(sec) {
  sec = Math.max(0, Math.round(sec || 0));
  if (sec < 60) return `${sec} 秒`;
  const m = Math.floor(sec / 60), s = sec % 60;
  if (m < 60) return s ? `${m} 分 ${s} 秒` : `${m} 分钟`;
  const hh = Math.floor(m / 60);
  return m % 60 ? `${hh} 小时 ${m % 60} 分` : `${hh} 小时`;
}
export function fmtAgo(ts) {
  if (!ts) return '从未';
  const s = Date.now() / 1000 - ts;
  if (s < 60) return '刚刚';
  return `${fmtDur(s)}前`;
}
/** 紧凑的「多久以前」：刚刚 / 5 分钟前 / 3 小时前 / 2 天前 / 12-10 08:00。表格里用。 */
export function fmtSince(ts) {
  if (!ts) return '从未';
  const s = Date.now() / 1000 - ts;
  if (s < 60) return '刚刚';
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} 天前`;
  return fmtTime(ts);
}
export const fmtSpeed = (kbps) => (kbps >= 1000 ? `${(kbps / 1000).toFixed(1)} MB/s` : `${kbps} KB/s`);

export function latClass(ms) {
  if (ms == null) return 'na';
  if (ms < 400) return 'fast';
  if (ms < 800) return 'mid';
  if (ms < 1500) return 'slow';
  return 'bad';
}
export const latBadge = (ms, label) => h('span', { class: `lat ${latClass(ms)}` }, label || fmtMs(ms));
export const failBadge = (title) => h('span', { class: 'lat fail bad', title: title || '不通' }, h('span', { html: svg('fail', 10) }));
export const skipBadge = (title) => h('span', { class: 'lat na', title }, '未测');

const FAIL_WHY = {
  timeout: '超时：节点太慢或拨不出去', reset: '连接被重置', eof: '握手后断开', ssl: '证书校验失败',
  refused: '连接被拒绝', io: '网络错误', proxy: '代理拒绝了这个目标', error: '测试出错', prescreen: '端口不通，没进矩阵测试',
};
export const SKIPPED_WHY = '这一轮提前判死，后面的目标没有再测';
export const failWhy = (err) => FAIL_WHY[err] || '不通';

/* ---------------- 国家与站点图标 ---------------- */
// 国旗：项目自带的 SVG（assets/vendor/flag-icons，MIT）。不用 emoji（Windows 没有国旗字形），
// 也不用外部图床（实测 flagcdn 要 3.7 秒才出来，不走代理直接超时）。
export function flagImg(cc, height = 13) {
  const low = (cc || '').toLowerCase();
  if (!/^[a-z]{2}$/.test(low)) return null;
  const img = h('img', {
    src: `/assets/vendor/flag-icons/${low}.svg`, alt: '', width: Math.round(height * 4 / 3), height,
    style: { height: height + 'px', width: 'auto', borderRadius: '2px', boxShadow: '0 0 0 1px rgba(16,24,40,.1)' },
  });
  img.onerror = () => img.replaceWith(h('span', { class: 'muted' }, cc.toUpperCase()));
  return img;
}
/** 国旗 + 国家码，例如 🇷🇺 RU */
export const flagCell = (cc, height) => (cc && flagImg(cc, height)
  ? h('span', { class: 'flag', title: cc.toUpperCase() }, flagImg(cc, height), cc.toUpperCase())
  : h('span', { class: 'muted' }, cc ? cc.toUpperCase() : '·'));

const LETTER_HUES = [174, 168, 182, 160, 190, 150];
function letterHue(domain) {
  let x = 2166136261;
  for (let i = 0; i < domain.length; i++) { x ^= domain.charCodeAt(i); x = Math.imul(x, 16777619); }
  return LETTER_HUES[Math.abs(x) % LETTER_HUES.length];
}
/** 目标站点的图标：内置品牌 SVG，没收录的显示主域首字母块。不依赖任何外部服务。 */
export function targetIcon(url, size = 18) {
  let domain = '';
  try { domain = new URL(url).hostname.replace(/^www\./, ''); } catch { /* 不是合法 URL */ }
  const bare = domain.replace(/^[^.]+(?=\.)/, '');
  const main = domain.split('.').slice(-2).join('.');
  const brand = BRAND_SVG[domain] || BRAND_SVG[bare] || BRAND_SVG[main] ||
    (domain === 'chat.openai.com' ? BRAND_SVG['openai.com'] : null);
  const wrap = h('span', { class: 'ticon', style: { width: size + 'px', height: size + 'px' }, title: domain || url, 'aria-hidden': 'true' });
  if (brand) {
    wrap.innerHTML = brand;
    const s = wrap.firstElementChild;
    if (s) { s.setAttribute('width', '100%'); s.setAttribute('height', '100%'); }
  } else {
    wrap.innerHTML = `<svg viewBox="0 0 48 48" width="100%" height="100%"><rect width="48" height="48" rx="12" fill="hsl(${letterHue(domain)} 28% 38%)"/><text x="24" y="32" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-size="24" font-weight="700" fill="#fff">${(domain[0] || '?').toUpperCase()}</text></svg>`;
  }
  return wrap;
}

export const FAV_LABEL = { active: '自动收藏', locked: '手动锁定', banned: '已屏蔽' };
export const favTag = (status) => (status ? h('span', { class: `tag ${status === 'locked' ? 'accent' : status === 'banned' ? 'danger' : 'ok'}` }, FAV_LABEL[status] || status) : h('span', { class: 'muted' }, '—'));
