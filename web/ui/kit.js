// ============ 界面组件：提示 / 抽屉 / 弹窗 / 分段 / 下拉 / 开关 / 空状态 / 卡片 / KPI ============
import { h, put, svg, fmtNum, copyText } from './core.js';

const layer = () => document.getElementById('layer');
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.classList.contains('static');

/**
 * 防止「连点两下」叠出两个一模一样的面板（文字重影）。
 * 只撤掉上一个「同类、同标题」还没有关掉的那层：
 *  - 连点同一行 → 前一个节点详情被顶掉，只剩一个
 *  - 从编辑弹窗里点删除 → 标题不同，两个都留着（叠着是正常的）
 */
const openPanels = new Map();     // key: `${kind}:${title}` → close()
function supersede(kind, title) {
  const key = `${kind}:${title}`;
  const prev = openPanels.get(key);
  if (prev) prev();
  return key;
}

/* ---------------- 提示 ---------------- */
function toastHost() {
  let n = document.getElementById('toasts');
  if (!n) { n = h('div', { id: 'toasts', role: 'status', 'aria-live': 'polite' }); document.body.append(n); }
  return n;
}
/** kind: ok / warn / err / info */
export function toast(msg, kind = 'ok', ms = 2800) {
  const n = h('div', { class: `toast ${kind}` }, h('span', { class: 'dot' }), h('span', {}, msg));
  toastHost().append(n);
  setTimeout(() => { n.classList.add('out'); setTimeout(() => n.remove(), reduceMotion() ? 30 : 150); }, ms);
  return n;
}

/* ---------------- 抽屉（右侧滑出的大面板） ---------------- */
/** build(body, close) 往里放内容。返回 { close, body }。 */
export function drawer(title, build, { onClose } = {}) {
  const root = layer();
  const prev = document.activeElement;
  const mask = h('div', { class: 'mask' });
  const body = h('div', { class: 'drawer-body' });
  const d = h('div', { class: 'drawer', role: 'dialog', 'aria-modal': 'true', 'aria-label': typeof title === 'string' ? title : '' },
    h('div', { class: 'drawer-head' }, h('h3', {}, title), h('button', { class: 'icon-btn', 'aria-label': '关闭', html: svg('close', 18) })),
    body);
  const closeBtn = d.querySelector('.drawer-head .icon-btn');
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    if (openPanels.get(key) === close) openPanels.delete(key);
    document.removeEventListener('keydown', onKey);
    const ms = reduceMotion() ? 0 : 120;
    mask.style.animation = `fade-out ${ms}ms both`;
    d.style.animation = `drawer-out ${ms}ms both`;
    setTimeout(() => { mask.remove(); d.remove(); onClose && onClose(); }, ms + 30);
    if (prev && prev.focus) prev.focus({ preventScroll: true });
  };
  // 连点同一行：把上一个同名的抽屉先关掉，别让两个面板叠在同一个位置
  const key = supersede('drawer', typeof title === 'string' ? title : '');
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  mask.addEventListener('click', close);
  closeBtn.addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  root.append(mask, d);
  openPanels.set(key, close);
  build(body, close);
  closeBtn.focus({ preventScroll: true });
  return { close, body, root: d };
}

/* ---------------- 弹窗（确认 / 小面板） ---------------- */
/**
 * 弹窗。build(body) 放内容。返回 Promise<boolean>：点确认 true，取消或关闭 false。
 * onOk(body, okBtn)：点了确认先过它。返回 false（或抛错）时弹窗不关，错误留在里面给用户改。
 */
export function modal(title, build, { ok = '确定', cancel = '取消', danger = false, wide = false, onOk } = {}) {
  return new Promise((resolve) => {
    const root = layer();
    const mask = h('div', { class: 'modal-mask' });
    const body = h('div', { class: 'modal-body' });
    const okBtn = h('button', { class: `btn ${danger ? 'danger fill' : 'primary'}` }, ok);
    const card = h('div', { class: `modal${wide ? ' wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'modal-head' }, h('h3', {}, title),
        h('button', { class: 'icon-btn', 'aria-label': '关闭', html: svg('close', 18) })),
      body,
      h('div', { class: 'modal-foot' },
        cancel === '' ? null : h('button', { class: 'btn ghost', onclick: () => done(false) }, cancel),
        ok === '' ? null : okBtn));
    const prev = document.activeElement;
    let closed = false;
    let key = '';
    const done = (val) => {
      if (closed) return;
      closed = true;
      if (key && openPanels.get(key) === done) openPanels.delete(key);
      document.removeEventListener('keydown', onKey);
      const ms = reduceMotion() ? 0 : 120;
      mask.style.animation = `fade-out ${ms}ms both`;
      card.style.animation = `fade-out ${ms}ms both`;
      setTimeout(() => mask.remove(), ms + 30);
      if (prev && prev.focus) prev.focus({ preventScroll: true });
      resolve(val);
    };
    // 连点两下同一个动作：把上一个同名弹窗关掉。标题不同（编辑弹窗里再弹删除确认）时两个都留着
    key = supersede('modal', typeof title === 'string' ? title : '');
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(false); } };
    mask.addEventListener('click', (e) => { if (e.target === mask) done(false); });
    card.querySelector('.icon-btn').addEventListener('click', () => done(false));
    okBtn.addEventListener('click', async () => {
      if (!onOk) { done(true); return; }
      okBtn.disabled = true;
      try { if (await onOk(body, okBtn) !== false) done(true); }
      catch { /* onOk 自己负责把错误显示出来 */ }
      finally { okBtn.disabled = false; }
    });
    document.addEventListener('keydown', onKey);
    mask.append(card);
    root.append(mask);
    openPanels.set(key, done);
    build(body, (val) => done(val), okBtn);
    okBtn.focus({ preventScroll: true });
  });
}
export const confirmDlg = (title, message, ok = '确定', danger = false) =>
  modal(title, (body) => { body.append(h('p', { class: 'hint', style: { paddingBottom: '4px' } }, message)); }, { ok, danger });

/* ---------------- 分段控件 ---------------- */
/** items: [[value, label, count?], …]。count 可以是函数，refresh() 时重新取。 */
export function seg(items, { value, onChange, solid = false, label } = {}) {
  let cur = value != null ? value : items[0][0];
  const ind = h('span', { class: 'seg-ind', 'aria-hidden': 'true' });
  const root = h('div', { class: `seg${solid ? ' solid' : ''}`, role: 'tablist', 'aria-label': label || '' }, ind);
  const btns = new Map();
  for (const [v, text, count] of items) {
    const b = h('button', { type: 'button', role: 'tab' }, text,
      count == null ? null : h('span', { class: 'cnt' }, typeof count === 'function' ? count() : count));
    b.addEventListener('click', () => { if (cur !== v) set(v, true); });
    btns.set(v, b);
    root.append(b);
  }
  const move = () => {
    const b = btns.get(cur);
    if (!b || solid) return;
    ind.style.width = `${b.offsetWidth}px`;
    ind.style.transform = `translateX(${b.offsetLeft - 3}px)`;
  };
  const set = (v, fire) => {
    cur = v;
    btns.forEach((b, k) => { b.classList.toggle('on', k === v); b.setAttribute('aria-selected', k === v); });
    move();
    if (fire && onChange) onChange(v);
  };
  root.setValue = (v) => set(v, false);
  root.getValue = () => cur;
  root.refresh = () => {
    for (const [v, text, count] of items) {
      if (count == null) continue;
      const c = btns.get(v).querySelector('.cnt');
      if (c) c.textContent = typeof count === 'function' ? count() : count;
    }
    move();
  };
  set(cur, false);
  requestAnimationFrame(move);          // 刚插入文档时宽度还是 0，等一帧再摆滑块
  return root;
}

/* ---------------- 下拉选择 ---------------- */
let openSel = null;
function closeOpenSel() {
  if (openSel) { openSel(); openSel = null; }
}
/**
 * options: [[value, label], …]。第一项可以是 ['', '全部国家'] 当占位。
 * search: 选项多时给一个过滤框。
 */
export function select(opts, { value = '', search = false, width, label, onChange } = {}) {
  let options = opts;
  const text = h('span', { class: 'sel-text' });
  const root = h('div', { class: 'sel', style: width ? { width: width + 'px' } : null },
    h('button', { type: 'button', class: 'sel-trigger', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-label': label || '', style: width ? { width: '100%' } : null },
      text, h('span', { class: 'sel-caret', html: svg('down', 12) })));
  const trigger = root.firstElementChild;
  let cur = value;
  const labelOf = (v) => { const hit = options.find((o) => o[0] === v); return hit ? hit[1] : v; };
  const paint = () => { text.textContent = labelOf(cur); root.dataset.value = cur; };

  function open() {
    closeOpenSel();
    const r = trigger.getBoundingClientRect();
    const menu = h('div', { class: 'sel-pop', role: 'listbox' });
    const input = search && options.length > 8
      ? h('input', { class: 'input', placeholder: '搜索…', 'aria-label': '搜索选项', autocomplete: 'off' }) : null;
    const list = h('div', { style: { display: 'flex', flexDirection: 'column' } });
    menu.append(input, list);
    const fill = (q = '') => {
      put(list, ...options
        .filter(([v, lab]) => !q || v.toLowerCase().includes(q) || lab.toLowerCase().includes(q))
        .map(([v, lab]) => h('button', {
          type: 'button', role: 'option', class: `sel-item${v === cur ? ' on' : ''}`, 'aria-selected': v === cur,
          onclick: () => { close(); if (v !== cur) { cur = v; paint(); onChange && onChange(v); } },
        }, lab)));
      if (!list.children.length) list.append(h('div', { class: 'sel-empty' }, '没有匹配的选项'));
    };
    const close = () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
      menu.remove();
      trigger.setAttribute('aria-expanded', 'false');
      trigger.focus({ preventScroll: true });
      if (openSel === close) openSel = null;
    };
    const onDown = (e) => { if (!menu.contains(e.target) && e.target !== trigger) close(); };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const items = [...list.querySelectorAll('.sel-item')];
        if (!items.length) return;
        const i = items.indexOf(document.activeElement);
        items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
      } else if (e.key === 'Enter' && document.activeElement !== input && document.activeElement !== trigger) {
        e.preventDefault(); document.activeElement.click();
      }
    };
    fill();
    if (input) input.addEventListener('input', () => fill(input.value.trim().toLowerCase()));
    document.body.append(menu);
    const mw = menu.offsetWidth;
    menu.style.left = `${Math.max(8, Math.min(r.left, innerWidth - mw - 8))}px`;
    menu.style.top = `${r.bottom + 6 + menu.offsetHeight > innerHeight ? Math.max(8, r.top - menu.offsetHeight - 6) : r.bottom + 6}px`;
    menu.style.minWidth = `${Math.max(r.width, 160)}px`;
    trigger.setAttribute('aria-expanded', 'true');
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    openSel = close;
    if (input) input.focus(); else list.querySelector('.on')?.focus();
  }
  trigger.addEventListener('click', () => (trigger.getAttribute('aria-expanded') === 'true' ? closeOpenSel() : open()));
  root.getValue = () => cur;
  root.setValue = (v) => { cur = v; paint(); };
  /** 换一批选项（比如数据到了之后）。当前选中的值不在新选项里就退回第一项。 */
  root.setOptions = (o) => { options = o; if (!options.some((x) => x[0] === cur)) cur = options[0]?.[0] ?? ''; paint(); };
  paint();
  return root;
}

/* ---------------- 开关 ---------------- */
export function switchEl(checked, onChange, label) {
  const s = h('button', {
    type: 'button', class: `switch${checked ? ' on' : ''}`, role: 'switch', 'aria-checked': checked ? 'true' : 'false',
    'aria-label': label || '开关',
    onclick: async () => {
      const next = !s.classList.contains('on');
      s.classList.toggle('on', next);
      s.setAttribute('aria-checked', next ? 'true' : 'false');
      try { await onChange(next); } catch { s.classList.toggle('on', !next); s.setAttribute('aria-checked', next ? 'false' : 'true'); }
    },
  }, h('i'));
  return s;
}

/* ---------------- 空状态 ---------------- */
export function empty({ icon = 'info', title, hint, action, small = false }) {
  return h('div', { class: `empty${small ? ' sm' : ''}` },
    h('div', { class: 'empty-ico', html: svg(icon, 22) }),
    title ? h('div', { class: 'empty-title' }, title) : null,
    hint ? h('div', { class: 'empty-hint' }, hint) : null,
    action);
}

/* ---------------- 卡片 ---------------- */
export function card({ title, sub, icon, actions, body, foot, flush = false, cls = '' }) {
  const c = h('section', { class: ['card', flush && 'flush', !(title || actions) && 'no-hd', cls].filter(Boolean).join(' ') });
  if (title || actions) {
    c.append(h('div', { class: 'card-hd' }, icon ? h('span', { class: 'row', style: { display: 'inline-flex', color: 'var(--accent-ink)' }, html: svg(icon, 18) }) : null,
      h('div', { class: 'grow' }, h('h2', { class: 'card-title' }, title), sub ? h('div', { class: 'card-sub block' }, sub) : null),
      actions));
  }
  const bd = h('div', { class: `card-bd${flush ? ' flush' : ''}` });
  if (body) put(bd, body);
  c.append(bd);
  if (foot) c.append(h('div', { class: 'card-foot' }, foot));
  c._body = bd;
  return c;
}

/* ---------------- KPI 卡与深色强调卡 ---------------- */
/**
 * KPI 卡：左上标签，右上图标圈，数字推到卡底（一排卡的数字落在同一条基线）。
 * tone 是图标圈的粉彩（accent / ok / warn / danger / sky / violet / peach）；cls 给数字上语义色（ok / warn / danger）。
 * set(value, sub) 更新数字和说明；sub 可以是节点、字符串或它们的数组。
 */
export function kpi({ label, icon, tone = 'accent', unit = '', sub = '', cls = '' }) {
  const b = h('b', {}, '—');
  const subEl = h('div', { class: 'kpi-sub' });
  const root = h('div', { class: ['kpi', cls].filter(Boolean).join(' ') },
    h('div', { class: 'kpi-top' },
      h('span', { class: 'kpi-label' }, label),
      h('span', { class: `kpi-ico tone-${tone}`, html: svg(icon, 17) })),
    h('div', { class: 'kpi-val' }, b, unit ? h('span', { class: 'unit' }, unit) : null),
    subEl);
  const setSub = (s) => put(subEl, ...(Array.isArray(s) ? s : [s]).filter((x) => x != null && x !== false));
  setSub(sub);
  return {
    root,
    set(v, s) { b.textContent = v == null ? '—' : fmtNum(v); if (s != null) setSub(s); },
  };
}

const RING_SVG = '<svg viewBox="0 0 80 80"><circle class="tr" cx="40" cy="40" r="30"/><circle class="ar" cx="40" cy="40" r="30"/></svg>';

/** 环形进度（半径 30，周长 188.5）：set(ratio, 大字, 小字) 更新；ratio 为 null 时不画弧。 */
export function ring() {
  const C = 188.5;
  // h() 会把字符串当文字节点，SVG 标记要走 html
  const root = h('div', { class: 'ring', 'aria-hidden': 'true', html: RING_SVG },
    h('div', { class: 'c' }, h('b', {}, '—'), h('small', {})));
  const ar = root.querySelector('.ar');
  const [big, small] = root.querySelectorAll('.c b, .c small');
  return {
    root,
    set(ratio, bigText, smallText) {
      ar.style.strokeDashoffset = String(C * (1 - Math.max(0, Math.min(1, ratio ?? 0))));
      big.textContent = bigText;
      small.textContent = smallText || '';
    },
  };
}

/**
 * 深色强调卡（主色底）：顶上一行（图标圈 + 说明 + 去详情的圆钮），中间是大数字和一行小字，右边可以挂一个环形进度。
 * go 是右上角的入口（传 <a>，键盘可达）；ringEl 传 ring().root，不需要就不传。
 */
export function hero({ label, icon = 'zap', go = null, ringEl = null }) {
  const lab = h('span', { class: 'hero-label' }, label);
  const val = h('div', { class: 'hero-val' });
  const foot = h('div', { class: 'hero-foot' });
  const root = h('section', { class: 'hero' },
    h('div', { class: 'hero-top' }, h('span', { class: 'hero-ico', html: svg(icon, 16) }), lab, go),
    h('div', { class: 'hero-body' }, val, ringEl),
    foot);
  return { root, val, foot, setLabel: (t) => { lab.textContent = t; } };
}

/* ---------------- 复制框 ---------------- */
export function codebox(text) {
  const code = h('code', {}, text);
  const box = h('div', { class: 'codebox' }, code,
    h('button', {
      class: 'btn sm', 'aria-label': '复制',
      onclick: async () => { const ok = await copyText(box._text); toast(ok ? '已复制' : '复制失败，请手动选择', ok ? 'ok' : 'err'); },
    }, h('span', { html: svg('copy', 14) }), '复制'));
  box._text = text;
  box.set = (t) => { box._text = t; code.textContent = t; code.title = t; };
  return box;
}

/* ---------------- 骨架屏 ---------------- */
export const skeleton = (...rows) => h('div', { class: 'stack', 'aria-busy': 'true', 'aria-label': '加载中' },
  ...rows.map((row) => h('div', { class: 'grid' }, ...row.map(([span, height]) => h('div', { class: `skel g-${span}`, style: { height: height + 'px' } })))));
