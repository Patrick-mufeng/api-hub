/* ==========================================================================
   ui — 可复用 UI 构件（无框架，纯 DOM）
   ========================================================================== */

import { $, $$, el, esc, icon, toast, copy, flag, fmtDelay, fmtSpeed, gradeOf,
  parseJson, delayClass, UNLOCKS, PROTO_COLOR, api } from './core.js';
import * as M from './motion.js';

/* ---------------- 分段控件 ---------------- */
export function seg(items, value, onChange, cls = '') {
  const wrap = el('div', { class: `seg ${cls}`, role: 'tablist' });
  const thumb = el('div', { class: 'seg-thumb' });
  const btns = items.map(([v, label]) => {
    const b = el('button', {
      class: v === value ? 'on' : '', role: 'tab',
      'aria-selected': v === value ? 'true' : 'false',
    }, label);
    b.dataset.v = v;
    b.onclick = () => {
      if (b.classList.contains('on')) return;
      $$('button', wrap).forEach(x => {
        x.classList.toggle('on', x === b);
        x.setAttribute('aria-selected', x === b ? 'true' : 'false');
      });
      moveThumb(b);
      onChange(v);
    };
    wrap.appendChild(b);
    return b;
  });
  wrap.appendChild(thumb);
  const moveThumb = (btn) => {
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    const wr = wrap.getBoundingClientRect();
    const left = r.left - wr.left;
    if (window.gsap && !M.REDUCED) {
      gsap.to(thumb, { x: left - 2, width: r.width, duration: .34, ease: 'power3.out' });
    } else {
      thumb.style.transform = `translateX(${left - 2}px)`;
      thumb.style.width = r.width + 'px';
    }
  };
  requestAnimationFrame(() => {
    const cur = btns.find(b => b.classList.contains('on'));
    if (cur) {
      const r = cur.getBoundingClientRect();
      thumb.style.width = r.width + 'px';
      moveThumb(cur);
    }
  });
  return wrap;
}

/* ---------------- Modal ---------------- */
let modalStack = [];
export function openModal({ title, body, footer, wide = false, onClose, closeOnScrim = true }) {
  const root = $('#modalRoot');
  root.classList.add('active');
  const scrim = el('div', { class: 'modal-scrim' });
  const panel = el('div', { class: `modal ${wide ? 'wide' : ''}`, role: 'dialog', 'aria-modal': 'true' });
  const hd = el('div', { class: 'modal-hd' });
  hd.innerHTML = `<h3>${esc(title || '')}</h3>`;
  const closeBtn = el('button', { class: 'icon-btn', 'aria-label': '关闭', html: icon('close') });
  hd.appendChild(closeBtn);

  const bd = el('div', { class: 'modal-bd' });
  if (typeof body === 'string') bd.innerHTML = body; else if (body) bd.appendChild(body);

  panel.append(hd, bd);
  if (footer) {
    const ft = el('div', { class: 'modal-ft' });
    if (typeof footer === 'string') ft.innerHTML = footer; else ft.appendChild(footer);
    panel.appendChild(ft);
  }
  const holder = el('div');
  holder.append(scrim, panel);
  root.appendChild(holder);

  let closedM = false;
  const finishM = () => {
    if (closedM) return;
    closedM = true;
    holder.remove();
    modalStack = modalStack.filter(x => x !== close);
    if (!modalStack.length) root.classList.remove('active');
    onClose && onClose();
  };
  const close = () => {
    if (closedM) return;
    if (window.gsap && !M.REDUCED && !M.pageHidden() && !document.hidden) {
      gsap.to(panel, { autoAlpha: 0, y: 10, scale: .98, duration: .18, ease: 'power2.in' });
      gsap.to(scrim, { opacity: 0, duration: .18 });
      setTimeout(finishM, 500); // 兜底：动画 onComplete 在节流环境下不可靠
    } else {
      finishM();
    }
  };
  modalStack.push(close);
  closeBtn.onclick = close;
  if (closeOnScrim) scrim.onclick = close;
  M.openModal(scrim, panel);

  setTimeout(() => {
    const f = panel.querySelector('input, select, textarea, button.primary');
    if (f) f.focus({ preventScroll: true });
  }, 120);

  return { close, panel, body: bd };
}

export function closeAllModals() {
  [...modalStack].reverse().forEach(fn => fn());
}

/* ---------------- Drawer ---------------- */
let currentDrawer = null;
export function openDrawer({ title, subtitle, headExtra, body, footer, onClose, width }) {
  closeDrawer();
  const root = $('#drawerRoot');
  root.classList.add('active');
  const scrim = el('div', { class: 'drawer-scrim' });
  const panel = el('div', { class: 'drawer', role: 'dialog', 'aria-modal': 'true' });
  if (width) panel.style.width = width;

  const hd = el('div', { class: 'drawer-hd' });
  const left = el('div', { style: { minWidth: '0', flex: '1' } });
  left.innerHTML = `${title || ''}${subtitle ? `<div class="nd-sub">${subtitle}</div>` : ''}`;
  hd.appendChild(left);
  if (headExtra) hd.appendChild(headExtra);
  const closeBtn = el('button', { class: 'icon-btn', 'aria-label': '关闭', html: icon('close') });
  hd.appendChild(closeBtn);

  const bd = el('div', { class: 'drawer-bd' });
  if (typeof body === 'string') bd.innerHTML = body; else if (body) bd.appendChild(body);
  panel.append(hd, bd);

  if (footer) {
    const ft = el('div', { class: 'drawer-ft' });
    if (typeof footer === 'string') ft.innerHTML = footer; else ft.appendChild(footer);
    panel.appendChild(ft);
  }

  const holder = el('div');
  holder.append(scrim, panel);
  root.appendChild(holder);

  let closed = false;
  const finish = () => {
    if (closed) return;
    closed = true;
    holder.remove();
    root.classList.remove('active');
    if (currentDrawer === close) currentDrawer = null;
    document.removeEventListener('keydown', onKey);
    onClose && onClose();
  };
  const close = () => {
    if (closed) return;
    document.removeEventListener('keydown', onKey);
    // GSAP 离场动画 + 限时兜底：后台/节流环境下 rAF 冻结会让 onComplete 不可靠，
    // 兜底保证抽屉在任何环境下都必然关闭。
    if (window.gsap && !M.REDUCED && !M.pageHidden() && !document.hidden) {
      M.closeDrawer(scrim, panel, finish);
      setTimeout(finish, 700);
    } else {
      finish();
    }
  };
  const onKey = e => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  closeBtn.onclick = close;
  scrim.onclick = close;
  M.openDrawer(scrim, panel);
  currentDrawer = close;

  return { close, panel, body: bd, footerEl: panel.querySelector('.drawer-ft') };
}

export function closeDrawer() {
  if (currentDrawer) currentDrawer();
}

/* ---------------- 空态 ---------------- */
export function empty({ iconName = 'radar', title = '暂无数据', desc = '', action = null } = {}) {
  const n = el('div', { class: 'empty' });
  n.innerHTML = `
    <div class="e-ico">${icon(iconName)}</div>
    <h4>${esc(title)}</h4>
    ${desc ? `<p>${esc(desc)}</p>` : ''}`;
  if (action) {
    const b = el('button', { class: 'btn sm mt-2' }, action.label);
    b.onclick = action.onClick;
    n.appendChild(b);
  }
  return n;
}

/* ---------------- 骨架 ---------------- */
export function skeletonPage() {
  const n = el('div', { class: 'page skel-page' });
  n.innerHTML = `
    <div class="skel" style="width:180px;height:26px"></div>
    <div class="skel-row">
      ${[1, 2, 3, 4].map(() => '<div class="skel skel-card" style="flex:1;height:98px"></div>').join('')}
    </div>
    <div class="skel-row">
      <div class="skel skel-card" style="flex:2;height:280px"></div>
      <div class="skel skel-card" style="flex:1;height:280px"></div>
    </div>`;
  return n;
}

/* ---------------- 页面头 ---------------- */
export function pageHead({ eyebrow, title, sub, desc, actions }) {
  const h = el('div', { class: 'page-head' });
  const l = el('div', { class: 'ph-l' });
  if (eyebrow) l.appendChild(el('div', { class: 'page-eyebrow' }, eyebrow));
  const t = el('h1', { class: 'page-title' });
  t.innerHTML = `${esc(title)}${sub ? `<span class="pt-sub">${esc(sub)}</span>` : ''}`;
  l.appendChild(t);
  if (desc) l.appendChild(el('div', { class: 'page-desc' }, desc));
  h.appendChild(l);
  if (actions && actions.length) {
    const a = el('div', { class: 'page-actions' });
    actions.forEach(x => a.appendChild(x));
    h.appendChild(a);
  }
  return h;
}

/* ---------------- 按钮 ---------------- */
export function btn(label, { kind = '', iconName = '', onClick, small = false, title = '', disabled = false } = {}) {
  const b = el('button', {
    class: `btn ${kind} ${small ? 'sm' : ''}`,
    title: title || label, disabled: disabled || null,
  });
  b.innerHTML = `${iconName ? icon(iconName) : ''}<span>${esc(label)}</span><i class="btn-ripple"></i>`;
  if (onClick) b.onclick = onClick;
  if (!M.REDUCED && window.gsap) {
    b.addEventListener('mousemove', e => {
      const r = b.getBoundingClientRect();
      const rip = b.querySelector('.btn-ripple');
      if (rip) { rip.style.left = (e.clientX - r.left) + 'px'; rip.style.top = (e.clientY - r.top) + 'px'; }
    });
    b.addEventListener('mouseenter', () => M.magnetize(b, 3));
  }
  return b;
}

/* ---------------- 图标按钮 ---------------- */
export function iconBtn(name, { title = '', onClick, cls = '', color = '' } = {}) {
  const b = el('button', { class: `act-btn ${cls}`, title, 'aria-label': title, html: icon(name) });
  if (color) b.style.color = color;
  if (onClick) b.onclick = (e) => { e.stopPropagation(); onClick(e); };
  return b;
}

/* ---------------- 等级 ---------------- */
export function gradeBadge(score, size = '') {
  const g = gradeOf(score || 0);
  return el('span', { class: `grade ${g} ${size}`, title: `综合分 ${score}` }, g);
}

/* ---------------- 延迟 ---------------- */
export function latencyCell(delay) {
  const c = delayClass(delay);
  const n = el('span', { class: `lat ${c}` });
  const pct = delay > 0 ? Math.max(6, Math.min(100, 100 - Math.min(delay, 3000) / 3000 * 100)) : 0;
  n.innerHTML = `<span class="lat-bar"><i style="width:${pct}%"></i></span><span>${fmtDelay(delay)}</span>`;
  return n;
}

/* ---------------- 解锁徽标 ---------------- */
export function unlockBadges(unlockJson, compact = true) {
  const u = parseJson(unlockJson, {});
  const wrap = el('span', { class: 'unlock-badges' });
  UNLOCKS.forEach(x => {
    const on = !!u[x.key];
    const b = el('span', {
      class: `ub ${on ? 'on' : 'off'}`,
      title: `${x.label} ${on ? '已解锁' : '未解锁'}`,
    }, compact ? x.short.replace('NFLX', 'N').replace('D+', 'D') : x.short);
    wrap.appendChild(b);
  });
  return wrap;
}

/* ---------------- 分布条 ---------------- */
export function distRows(items, { key = 'cc', val = 'n', max = null, fmt = null, colorFn = null } = {}) {
  const wrap = el('div');
  const mx = max || Math.max(1, ...items.map(i => i[val]));
  items.forEach(it => {
    const row = el('div', { class: 'dist-row' });
    const k = el('span', { class: 'dr-k', title: it[key] || 'XX' });
    k.innerHTML = key === 'cc'
      ? `${flag(it[key])}` + ' ' + esc(it[key] || 'XX')
      : esc(it[key]);
    const t = el('span', { class: 'dr-t' });
    const bar = el('i');
    bar.style.width = Math.max(2, Math.round(it[val] / mx * 100)) + '%';
    if (colorFn) bar.style.background = colorFn(it[key]);
    t.appendChild(bar);
    const v = el('span', { class: 'dr-v' }, fmt ? fmt(it[val]) : it[val]);
    row.append(k, t, v);
    wrap.appendChild(row);
  });
  return wrap;
}

/* ---------------- 折线图（SVG） ---------------- */
export function lineChart(points, opts = {}) {
  const {
    w = 700, h = 148, pad = { t: 10, r: 8, b: 18, l: 30 },
    value = 'alive', label = 'alive', second = null, secondValue = 'delay',
    timeKey = 't',
  } = opts;

  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('class', 'trend-svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('preserveAspectRatio', 'none');

  const innerW = w - pad.l - pad.r;
  const innerH = h - pad.t - pad.b;
  const vals = points.map(p => p[value] || 0);
  const maxV = Math.max(1, ...vals);
  const n = points.length;

  const x = i => n <= 1 ? pad.l + innerW / 2 : pad.l + (i / (n - 1)) * innerW;
  const y = v => pad.t + innerH - (v / maxV) * innerH;

  // defs
  svg.innerHTML = `<defs>
    <linearGradient id="trendGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#0D9488" stop-opacity=".22"/>
      <stop offset="100%" stop-color="#2563EB" stop-opacity=".02"/>
    </linearGradient>
    <linearGradient id="trendStroke" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#0D9488"/>
      <stop offset="100%" stop-color="#2563EB"/>
    </linearGradient>
    <linearGradient id="sparkGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#2563EB" stop-opacity=".18"/>
      <stop offset="100%" stop-color="#2563EB" stop-opacity="0"/>
    </linearGradient>
  </defs>`;

  // grid
  const grid = document.createElementNS(svgNS, 'g');
  grid.setAttribute('class', 'trend-grid');
  for (let i = 0; i <= 3; i++) {
    const yy = pad.t + (innerH / 3) * i;
    const ln = document.createElementNS(svgNS, 'line');
    ln.setAttribute('x1', pad.l); ln.setAttribute('x2', w - pad.r);
    ln.setAttribute('y1', yy); ln.setAttribute('y2', yy);
    grid.appendChild(ln);
    const tx = document.createElementNS(svgNS, 'text');
    tx.setAttribute('x', pad.l - 5); tx.setAttribute('y', yy + 3);
    tx.setAttribute('text-anchor', 'end');
    tx.setAttribute('class', 'trend-axis');
    tx.textContent = Math.round(maxV - (maxV / 3) * i);
    grid.appendChild(tx);
  }
  svg.appendChild(grid);

  if (!n) return svg;

  const linePts = points.map((p, i) => `${x(i)},${y(p[value] || 0)}`).join(' ');
  const areaPts = `${pad.l},${pad.t + innerH} ${linePts} ${x(n - 1)},${pad.t + innerH}`;

  const area = document.createElementNS(svgNS, 'polygon');
  area.setAttribute('points', areaPts);
  area.setAttribute('class', 'trend-area');
  svg.appendChild(area);

  const line = document.createElementNS(svgNS, 'polyline');
  line.setAttribute('points', linePts);
  line.setAttribute('class', 'trend-line');
  svg.appendChild(line);

  // 第二轴（延迟）：量级和存活数完全不同，必须用独立的比例尺 + 右侧刻度
  if (second && points.length && points.some(p => (p[secondValue] || 0) > 0)) {
    // 先剔除为 0 的点（没测到），避免把缺测画成"延迟为 0"的假谷底
    const valid = points.map((p, i) => ({ i, v: p[secondValue] || 0 })).filter(o => o.v > 0);
    if (valid.length >= 2) {
      const max2 = Math.max(...valid.map(o => o.v));
      const min2 = Math.min(...valid.map(o => o.v));
      const span = Math.max(1, max2 - min2);
      const y2 = v => pad.t + innerH - ((v - min2) / span) * innerH * 0.92 - innerH * 0.04;

      const p2 = valid.map(o => `${x(o.i)},${y2(o.v)}`).join(' ');
      const l2 = document.createElementNS(svgNS, 'polyline');
      l2.setAttribute('points', p2);
      l2.setAttribute('class', 'trend-line2');
      svg.appendChild(l2);

      // 右侧刻度（只标两个端点，避免拥挤）
      [max2, min2].forEach((val, k) => {
        const t = document.createElementNS(svgNS, 'text');
        t.setAttribute('x', w - pad.r);
        t.setAttribute('y', y2(val) + 3);
        t.setAttribute('text-anchor', 'end');
        t.setAttribute('class', 'trend-axis');
        t.setAttribute('fill', 'rgba(77,232,224,.65)');
        t.textContent = Math.round(val) + 'ms';
        svg.appendChild(t);
      });
    }
  }

  // 末端点
  const last = document.createElementNS(svgNS, 'circle');
  last.setAttribute('cx', x(n - 1)); last.setAttribute('cy', y(vals[n - 1] || 0));
  last.setAttribute('r', 3); last.setAttribute('class', 'trend-dot');
  last.setAttribute('fill', '#2563EB');
  svg.appendChild(last);

  // hover 交互
  const hoverLine = document.createElementNS(svgNS, 'line');
  hoverLine.setAttribute('class', 'trend-hover-line');
  hoverLine.setAttribute('y1', pad.t); hoverLine.setAttribute('y2', pad.t + innerH);
  svg.appendChild(hoverLine);

  // 提示框（由外部容器提供定位）
  svg._points = points;
  svg._x = x; svg._y = y; svg._pad = pad; svg._w = w; svg._h = h; svg._maxV = maxV;

  requestAnimationFrame(() => {
    // 页面可能已被更快/更新的导航丢弃（svg 从未挂载），此时量取/动画会抛错
    if (!svg.isConnected) return;
    if (window.gsap && !M.REDUCED) {
      M.drawPath(line, { duration: 1.2 });
      gsap.from(area, { autoAlpha: 0, duration: .9, delay: .25 });
      gsap.from(last, { scale: 0, transformOrigin: 'center', duration: .5, delay: .9, ease: 'back.out(2)' });
    }
  });
  return svg;
}

/* ---------------- 迷你 sparkline ---------------- */
export function sparkline(checks, { w = 200, h = 22 } = {}) {
  const ok = checks.filter(c => c.ok && c.delay > 0);
  if (ok.length < 2) return el('div', { class: 'vc-spark' });
  const maxD = Math.max(...ok.map(c => c.delay), 1);
  const pts = ok.map((c, i) => {
    const xx = (i / (ok.length - 1)) * w;
    const yy = h - 2 - (c.delay / maxD) * (h - 4);
    return `${xx.toFixed(1)},${yy.toFixed(1)}`;
  }).join(' ');
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('class', 'vc-spark');
  svg.innerHTML = '<defs><linearGradient id="sparkLine" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#0D9488"/><stop offset="1" stop-color="#2563EB"/></linearGradient></defs>';
  const pl = document.createElementNS(ns, 'polyline');
  pl.setAttribute('points', pts);
  pl.setAttribute('fill', 'none');
  pl.setAttribute('stroke', 'rgba(14,123,92,.6)');
  pl.setAttribute('stroke-width', '1.2');
  svg.appendChild(pl);
  return svg;
}

/* ---------------- 迷你条形（延迟分布） ---------------- */
export function barChart(items, { w = 700, h = 180, value = 'n', label = 'cc' } = {}) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'chart-tall');
  svg.innerHTML = '<defs><linearGradient id="barGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0D9488"/><stop offset="1" stop-color="#2563EB"/></linearGradient></defs>';
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  const pad = { t: 12, r: 6, b: 24, l: 6 };
  const innerW = w - pad.l - pad.r;
  const innerH = h - pad.t - pad.b;
  const maxV = Math.max(1, ...items.map(i => i[value]));
  const bw = innerW / Math.max(1, items.length);
  const gap = Math.min(8, bw * .28);
  items.forEach((it, i) => {
    const bh = Math.max(2, (it[value] / maxV) * innerH);
    const r = document.createElementNS(ns, 'rect');
    r.setAttribute('x', pad.l + i * bw + gap / 2);
    r.setAttribute('y', pad.t + innerH - bh);
    r.setAttribute('width', Math.max(2, bw - gap));
    r.setAttribute('height', bh);
    r.setAttribute('rx', 2);
    r.setAttribute('class', 'chart-bar');
    const ttl = document.createElementNS(ns, 'title');
    ttl.textContent = `${it[label]}: ${it[value]}`;
    r.appendChild(ttl);
    svg.appendChild(r);
  });
  requestAnimationFrame(() => { if (svg.isConnected) M.growBars([...svg.querySelectorAll('rect')], { stagger: .02 }); });
  return svg;
}

/* ---------------- 雷达图 ---------------- */
export function radarChart(dims, { size = 240 } = {}) {
  const ns = 'http://www.w3.org/2000/svg';
  const cx = size / 2, cy = size / 2;
  const R = size * .32;
  const n = dims.length;
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'radar-svg');
  svg.innerHTML = '<defs><linearGradient id="radarGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0D9488"/><stop offset="1" stop-color="#2563EB"/></linearGradient></defs>';
  svg.setAttribute('viewBox', `0 0 ${size} ${size - 20}`);

  const pt = (i, r) => {
    const ang = (Math.PI * 2 * i) / n - Math.PI / 2;
    return [cx + Math.cos(ang) * r, cy + Math.sin(ang) * r];
  };

  // 网格
  [0.25, 0.5, 0.75, 1].forEach(frac => {
    const poly = document.createElementNS(ns, 'polygon');
    poly.setAttribute('points', dims.map((_, i) => pt(i, R * frac).join(',')).join(' '));
    poly.setAttribute('class', 'radar-grid');
    svg.appendChild(poly);
  });
  // 轴线
  dims.forEach((_, i) => {
    const [x2, y2] = pt(i, R);
    const ln = document.createElementNS(ns, 'line');
    ln.setAttribute('x1', cx); ln.setAttribute('y1', cy);
    ln.setAttribute('x2', x2); ln.setAttribute('y2', y2);
    ln.setAttribute('class', 'radar-axis');
    svg.appendChild(ln);
  });

  // 形状
  const shapePts = dims.map((d, i) => pt(i, Math.max(0.06, d.value) * R).join(',')).join(' ');
  const shape = document.createElementNS(ns, 'polygon');
  shape.setAttribute('points', shapePts);
  shape.setAttribute('class', 'radar-shape');
  svg.appendChild(shape);

  // 标签
  dims.forEach((d, i) => {
    const [lx, ly] = pt(i, R + 20);
    const t = document.createElementNS(ns, 'text');
    t.setAttribute('x', lx); t.setAttribute('y', ly);
    t.setAttribute('text-anchor', Math.abs(lx - cx) < 6 ? 'middle' : (lx > cx ? 'start' : 'end'));
    t.setAttribute('class', 'radar-label');
    t.textContent = d.label;
    svg.appendChild(t);
    if (d.value != null) {
      const v = document.createElementNS(ns, 'text');
      v.setAttribute('x', lx); v.setAttribute('y', ly + 10);
      v.setAttribute('text-anchor', Math.abs(lx - cx) < 6 ? 'middle' : (lx > cx ? 'start' : 'end'));
      v.setAttribute('class', 'radar-val');
      v.textContent = d.value > 0 ? Math.round(d.value * 100) + '%' : '未测';
      if (!(d.value > 0)) v.setAttribute('fill', 'var(--tx-4)');
      svg.appendChild(v);
    }
  });

  if (window.gsap && !M.REDUCED) {
    gsap.from(shape, { scale: .2, transformOrigin: `${cx}px ${cy}px`, duration: .9, ease: 'back.out(1.5)' });
    gsap.from(shape, { autoAlpha: 0, duration: .5 });
  }
  return svg;
}

/* ---------------- 单节点卡片（TOP 榜/收藏库用） ---------------- */
export function nodeChip(n, opts = {}) {
  const { onClick } = opts;
  const row = el('div', { class: 'top-item' });
  row.innerHTML = `
    <div class="top-rank">${n._rank ?? ''}</div>
    <span class="node-flag">${flag(n.cc)}</span>
    <div class="top-main">
      <div class="top-nm">${esc(n.name)}</div>
      <div class="top-sub">${esc(n.type)} · ${fmtDelay(n.delay)}${n.speed > 0 ? ' · ' + fmtSpeed(n.speed) + ' Mbps' : ''}</div>
    </div>
    <span class="top-score">${Math.round(n.score || 0)}</span>
    ${gradeBadge(n.score, '')}
  `;
  if (onClick) row.onclick = () => onClick(n);
  return row;
}

/* ---------------- 复制按钮 ---------------- */
export function copyBtn(text, label = '已复制') {
  const b = el('button', { class: 'copy-btn', title: '复制', html: icon('copy') });
  b.onclick = async (e) => {
    e.stopPropagation();
    const ok = await copy(text, label);
    if (ok) {
      b.classList.add('done');
      b.innerHTML = icon('check');
      setTimeout(() => { b.classList.remove('done'); b.innerHTML = icon('copy'); }, 1400);
    }
  };
  return b;
}

/* ---------------- 确认弹窗 ---------------- */
export function confirmDialog({ title, message, danger = false, okText = '确认', onOk }) {
  const body = el('div', { style: { fontSize: '12.5px', color: 'var(--tx-2)', lineHeight: '1.7' } }, message);
  const ft = el('div', { class: 'hstack' });
  let ref;
  const cancel = btn('取消', { kind: 'ghost', onClick: () => ref.close() });
  const ok = btn(okText, { kind: danger ? 'danger' : 'primary', onClick: async () => {
    try { await onOk(); ref.close(); } catch (e) { toast(e.message, 'err'); }
  } });
  ft.append(cancel, ok);
  ref = openModal({ title, body, footer: ft });
  return ref;
}
