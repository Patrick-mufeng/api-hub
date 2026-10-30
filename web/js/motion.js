/* ==========================================================================
   motion — GSAP 全站动效语言
   - 统一 ease / duration token
   - 页面切换：共享元素 + 交错入场
   - 数字滚动、环形描边、图表生长、磁吸、指针光斑、扫描带
   - prefers-reduced-motion 全部降级
   ========================================================================== */

const g = window.gsap;
export const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  || new URLSearchParams(location.search).has('static');
/** 页面隐藏时 rAF/timer 会被浏览器强节流，动画不可靠 —— 隐藏期间一律直通 */
export const pageHidden = () => document.hidden;

if (g) {
  g.registerPlugin(window.Flip, window.DrawSVGPlugin, window.ScrollTrigger);
  g.defaults({ ease: 'power3.out', duration: .6 });

  // 自定义缓动：入场的「快出慢收」
  try {
    window.CustomEase.create('hub', 'M0,0 C0.14,0 0.24,1 1,1');
    window.CustomEase.create('hubIn', 'M0,0 C0.7,0 0.84,0 1,1');
  } catch { }
}

export const EASE = {
  out: 'power3.out',
  inOut: 'power2.inOut',
  expo: 'expo.out',
  back: 'back.out(1.5)',
  spring: 'elastic.out(1, 0.6)',
  hub: 'hub',
};

/* ---------------- 数字滚动 ---------------- */
export function countTo(node, to, opts = {}) {
  if (!node) return;
  const { from = 0, duration = 1.1, decimals = 0, suffix = '' } = opts;
  if (REDUCED || !g) {
    node.textContent = fmt(to, decimals) + suffix;
    return;
  }
  const obj = { v: from };
  g.killTweensOf(obj);
  g.to(obj, {
    v: to,
    duration,
    ease: 'power2.out',
    onUpdate: () => { node.textContent = fmt(obj.v, decimals) + suffix; },
  });
}
const fmt = (v, d) => {
  if (d > 0) return v.toFixed(d);
  return Math.round(v).toLocaleString('en-US');
};

/* ---------------- 批量数字/条形水合 ---------------- */
/** 把页面里所有 [data-count] 数字和 [data-w] 条形填上。
 *  动画可用时由 GSAP 接管；否则直接落到终值——保证任何环境都不出现「一片 0」。 */
export function fillNumbers(root = document, { stagger = 45, duration = 1.1 } = {}) {
  if (!root) return;
  const nums = [...root.querySelectorAll('[data-count]')];
  nums.forEach((n, i) => {
    const v = parseFloat(n.dataset.count) || 0;
    const dec = +(n.dataset.dec || 0);
    if (REDUCED || !g) {
      n.textContent = fmt(v, dec);
      return;
    }
    setTimeout(() => countTo(n, v, { duration, decimals: dec }), i * stagger);
  });

  const bars = [...root.querySelectorAll('[data-w]')];
  bars.forEach((b, i) => {
    const w = Math.max(0, Math.min(100, parseFloat(b.dataset.w) || 0));
    if (REDUCED || !g) {
      b.style.width = w + '%';
      return;
    }
    g.fromTo(b, { width: '0%' }, { width: w + '%', duration: .95, delay: i * .07, ease: 'power3.out' });
  });
}

/* ---------------- 页面入场（交错） ---------------- */
export function enterPage(root) {
  if (!root) return;
  if (REDUCED || !g || pageHidden()) return;
  // 安全网：动画若因后台标签/节流未完成，1.6s 后强制可见
  const watchdog = setTimeout(() => {
    root.querySelectorAll('[data-reveal], .card, .page-head > *').forEach(n => {
      if (getComputedStyle(n).opacity === '0') {
        n.style.opacity = '1';
        n.style.visibility = 'visible';
      }
    });
  }, 1600);
  const ctx = g.context(() => {
    const tl = g.timeline({
      defaults: { ease: EASE.out },
      onComplete: () => clearTimeout(watchdog),
    });
    const head = root.querySelector('.page-head');
    if (head) {
      tl.from(head.children, { y: 12, autoAlpha: 0, duration: .5, stagger: .06 }, 0);
    }
    const blocks = [...root.querySelectorAll('[data-reveal]')];
    if (blocks.length) {
      tl.from(blocks, {
        y: 18, autoAlpha: 0, duration: .62,
        stagger: { each: .055, from: 'start' },
        clearProps: 'transform',
      }, head ? .08 : 0);
    }
    // 已经处于 [data-reveal] 容器内的卡片由容器（或页面自己的 staggerIn）负责，避免同一批元素双重入场闪动
    const cards = [...root.querySelectorAll('.card:not([data-reveal])')].filter(n => !n.closest('[data-reveal]'));
    if (cards.length) {
      tl.from(cards, { y: 14, autoAlpha: 0, duration: .55, stagger: .045 }, head ? .06 : 0);
    }
  }, root);
  return ctx;
}

/* ---------------- 环形进度描边 ---------------- */
export function drawRing(circle, pct, opts = {}) {
  if (!circle) return;
  const { duration = 1.4, delay = .1 } = opts;
  // 未渲染（挂载前/已丢弃页面）的 SVG 元素不可量取，getTotalLength 会抛 InvalidStateError
  let len = 2 * Math.PI * 66;
  try { if (circle.getTotalLength) len = circle.getTotalLength(); } catch { }
  circle.style.strokeDasharray = len;
  if (REDUCED || !g) {
    circle.style.strokeDashoffset = len * (1 - pct / 100);
    return;
  }
  g.fromTo(circle,
    { strokeDashoffset: len },
    { strokeDashoffset: len * (1 - pct / 100), duration, delay, ease: 'power2.out' }
  );
}

/* ---------------- 线条生长（SVG path） ---------------- */
export function drawPath(path, opts = {}) {
  if (!path || !g || REDUCED) return;
  const { duration = 1.5, delay = 0 } = opts;
  try {
    if (window.DrawSVGPlugin) {
      g.from(path, { drawSVG: '0%', duration, delay, ease: 'power2.out' });
    } else {
      const len = path.getTotalLength();
      path.style.strokeDasharray = len;
      g.fromTo(path, { strokeDashoffset: len }, { strokeDashoffset: 0, duration, delay, ease: 'power2.out' });
    }
  } catch { /* 元素未渲染（页面已被丢弃）时静默跳过 */ }
}

/* ---------------- 柱状生长 ---------------- */
export function growBars(nodes, opts = {}) {
  if (!nodes || !nodes.length) return;
  const { stagger = .035, duration = .8, axis = 'y' } = opts;
  if (REDUCED || !g) return;
  g.from(nodes, {
    scaleY: 0, transformOrigin: 'bottom center',
    duration, stagger, ease: 'power3.out',
  });
}

/* ---------------- 横向条生长 ---------------- */
export function growWidth(nodes, opts = {}) {
  if (!nodes || !nodes.length) return;
  if (REDUCED || !g) return;
  const { stagger = .04, duration = .9 } = opts;
  g.from(nodes, {
    scaleX: 0, transformOrigin: 'left center',
    duration, stagger, ease: 'power3.out',
  });
}

/* ---------------- 交错显示卡片 ---------------- */
export function staggerIn(nodes, opts = {}) {
  if (!nodes || !nodes.length) return;
  const list = [...nodes];
  if (REDUCED || !g) return;
  const { y = 16, stagger = .05, duration = .55 } = opts;
  // 看门狗：动画若被中断（标签页节流 / 快速切换页面），1.2s 后强制可见
  const wd = setTimeout(() => forceVisible(list), 1200);
  g.from(list, {
    y, autoAlpha: 0, duration, stagger, ease: EASE.out,
    clearProps: 'transform',
    onComplete: () => { clearTimeout(wd); forceVisible(list); },
  });
}

/** 强制一组元素可见（清除 GSAP 留下的内联透明态） */
export function forceVisible(list) {
  (list || []).forEach(n => {
    if (!n || !n.style) return;
    if (n.style.opacity === '0' || n.style.visibility === 'hidden') {
      n.style.opacity = '';
      n.style.visibility = '';
      n.style.transform = '';
    }
  });
}

/** 全局恢复：页面重新可见 / 出错时，把当前视图里所有被动画卡住的元素清出来 */
export function sweepView() {
  const view = document.getElementById('view');
  if (!view) return;
  view.querySelectorAll('*').forEach(n => {
    const st = getComputedStyle(n);
    if (st.opacity === '0' || st.visibility === 'hidden') {
      n.style.opacity = '';
      n.style.visibility = '';
    }
  });
}

/* ---------------- 页面切换（整页淡入） ---------------- */
export function transitionView(outEl, inEl, done) {
  if (REDUCED || !g) {
    if (outEl) outEl.style.display = 'none';
    if (inEl) inEl.style.display = '';
    done && done();
    return;
  }
  const tl = g.timeline({
    onComplete: () => {
      if (outEl) { outEl.style.display = 'none'; g.set(outEl, { clearProps: 'all' }); }
      done && done();
    }
  });
  tl.to(outEl, {
    autoAlpha: 0, y: -6, duration: .18, ease: 'power1.in',
  }).fromTo(inEl,
    { autoAlpha: 0, y: 10 },
    { autoAlpha: 1, y: 0, duration: .4, ease: EASE.out },
    '-=.04'
  );
}

/* ---------------- 磁吸按钮 ---------------- */
export function magnetize(node, strength = 6) {
  if (!node || REDUCED || !g) return;
  let raf = null;
  const onMove = e => {
    const r = node.getBoundingClientRect();
    const dx = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
    const dy = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
    g.to(node, { x: dx * strength, y: dy * strength, duration: .4, ease: 'power2.out' });
  };
  const onLeave = () => {
    g.to(node, { x: 0, y: 0, duration: .6, ease: 'elastic.out(1, 0.45)' });
  };
  node.addEventListener('mousemove', onMove);
  node.addEventListener('mouseleave', onLeave);
}

/* ---------------- 指针跟随光斑 ---------------- */
export function cursorGlow(node) {
  if (!node || REDUCED || window.matchMedia('(pointer: coarse)').matches) return;
  let tx = 0, ty = 0, cx = 0, cy = 0;
  const onMove = e => {
    if (node.style.opacity !== '1') node.style.opacity = '1';
    tx = e.clientX; ty = e.clientY;
  };
  const loop = () => {
    cx += (tx - cx) * .12;
    cy += (ty - cy) * .12;
    node.style.transform = `translate(${cx}px, ${cy}px) translate(-50%,-50%)`;
    requestAnimationFrame(loop);
  };
  window.addEventListener('mousemove', onMove, { passive: true });
  requestAnimationFrame(loop);
}

// 标签页重新可见时，清掉可能被节流卡住的透明元素
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) sweepView();
  });
  window.addEventListener('focus', sweepView);
}

/* ---------------- 扫描带（跑批时） ---------------- */
let tapeTL = null;
export function startTape(scanNode) {
  if (!scanNode || !g || REDUCED) return;
  stopTape();
  tapeTL = g.timeline({ repeat: -1 });
  tapeTL.fromTo(scanNode,
    { x: '-120px', opacity: .2 },
    { x: '110%', opacity: 1, duration: 1.8, ease: 'none' }
  );
}
export function stopTape() {
  if (tapeTL) { tapeTL.kill(); tapeTL = null; }
}

/* ---------------- 抽屉/弹窗动效 ---------------- */
export function openDrawer(scrim, panel, onClose) {
  if (!g || REDUCED || pageHidden()) {
    scrim.style.opacity = '1';
    panel.style.transform = 'translateX(0)';
    return;
  }
  const tl = g.timeline();
  tl.to(scrim, { opacity: 1, duration: .25, ease: 'power1.out' })
    .fromTo(panel, { xPercent: 100 }, { xPercent: 0, duration: .5, ease: 'expo.out' }, 0);
  return tl;
}

export function closeDrawer(scrim, panel, onDone) {
  if (!g || REDUCED || pageHidden()) {
    if (scrim) scrim.style.opacity = '0';
    onDone && onDone();
    return;
  }
  const tl = g.timeline({ onComplete: onDone });
  tl.to(panel, { xPercent: 100, duration: .32, ease: 'power2.in' }, 0)
    .to(scrim, { opacity: 0, duration: .26 }, 0);
  return tl;
}

export function openModal(scrim, panel) {
  if (!g || REDUCED || pageHidden()) {
    scrim.style.opacity = '1';
    return;
  }
  g.to(scrim, { opacity: 1, duration: .22 });
  g.fromTo(panel,
    { autoAlpha: 0, y: 16, scale: .975 },
    { autoAlpha: 1, y: 0, scale: 1, duration: .42, ease: EASE.back }
  );
}

/* ---------------- 脉冲高亮（数据变化时） ---------------- */
export function pulse(node, color = '14,123,92') {
  if (!node || !g || REDUCED) return;
  g.fromTo(node,
    { boxShadow: `0 0 0 0 rgba(${color},.45)` },
    { boxShadow: `0 0 0 12px rgba(${color},0)`, duration: .9, ease: 'power2.out' }
  );
}

/* ---------------- 条形数字高亮 ---------------- */
export function flashValue(node) {
  if (!node || !g || REDUCED) return;
  g.fromTo(node, { color: '#0E7B5C' }, { color: '', duration: 1.1, ease: 'power2.out', clearProps: 'color' });
}

/* ---------------- Filter 切换（Flip） ---------------- */
export function flipReveal(container, mutate) {
  if (!g || REDUCED || !window.Flip) { mutate(); return; }
  const state = window.Flip.getState(container.querySelectorAll('[data-flip]'));
  mutate();
  window.Flip.from(state, {
    duration: .45, ease: 'power2.out', stagger: .015,
    absolute: true, onComplete: () => { },
  });
}

/* ---------------- 数字 odometer 效果（KPI） ---------------- */
export function odometer(node, value, decimals = 0) {
  countTo(node, value, { decimals, duration: 1.3 });
}
