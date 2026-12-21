// ============ 动效：一层薄薄的 GSAP 封装 ============
// 页面里只跟这里打交道，不直接摸 gsap。这样三件事只有一处要管：
//   1) 降级——没加载到 GSAP、?static、或用户开了「减少动态效果」时，元素直接落到终态；
//   2) 长度——动效四档（100 / 150 / 220 / 280ms）跟 tokens.css 里的 --t-* 对齐，
//      别让 JS 和 CSS 各用一套时间；
//   3) 清理——页面切走时把还没跑完的动画 kill 掉，否则回调会打在不存在的节点上。

const G = typeof window !== 'undefined' ? window.gsap : null;

/** 这次打开要不要动：用户在系统里关掉动效、或 URL 带 ?static（给截图和不喜欢动效的人）就不动 */
export function still() {
  if (typeof window === 'undefined') return true;
  if (document.documentElement.classList.contains('static')) return true;
  if (!G) return true;
  return matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** 毫秒 → 秒；开了「不动」就返回 0 */
const d = (ms) => (still() ? 0 : ms / 1000);

const ease = 'power2.out';

/* ---------------- 进场 ---------------- */

/**
 * 级联进场：把一组节点依次抬起来淡入。
 * 元素不传就从 root 里找带 [data-anim] 的，按 DOM 顺序排。
 * 只动 transform / opacity，不碰布局。
 */
export function enter(root, { selector = '[data-anim]', stagger = 40, y = 10, from = 0, ms = 380 } = {}) {
  if (still() || !root) return () => {};
  const nodes = [...root.querySelectorAll(selector)];
  if (!nodes.length) return () => {};
  const tw = G.from(nodes, {
    autoAlpha: 0,
    y,
    duration: d(ms),
    ease,
    stagger: d(stagger),
    delay: d(from),
    clearProps: 'transform,opacity,visibility',
  });
  return () => tw.kill();
}

/** 单个元素的柔和进场（抽屉内容、卡片局部刷新用） */
export function fadeIn(node, { y = 8 } = {}) {
  if (still() || !node) return () => {};
  const tw = G.from(node, { autoAlpha: 0, y, duration: d(220), ease, clearProps: 'transform,opacity,visibility' });
  return () => tw.kill();
}

/* ---------------- 持续状态 ---------------- */

/**
 * 进度条：宽度用 scaleX 走，只动 transform。
 * 传 0 就归零（不播过渡），传 0.3 就走过去。
 */
export function progress(el, ratio) {
  if (!el) return;
  const v = Math.max(0, Math.min(1, ratio || 0));
  el.style.transformOrigin = 'left center';
  if (still()) { el.style.transform = `scaleX(${v})`; return; }
  const tw = G.to(el, { scaleX: v, duration: d(400), ease: 'power2.out', overwrite: 'auto' });
  return () => tw.kill();
}

/**
 * 环形进度：svg 圆环的 stroke-dashoffset。
 * 启动时从 0 扫到当前值（只在这轮刚开始时好看），平时就是平滑跟随。
 */
export function ring(circle, ratio, circumference, { fromZero = false } = {}) {
  if (!circle) return;
  const v = Math.max(0, Math.min(1, ratio || 0));
  const target = circumference * (1 - v);
  if (still()) { circle.style.strokeDashoffset = String(target); return; }
  const tw = G.to(circle, {
    strokeDashoffset: target,
    duration: d(fromZero ? 900 : 500),
    ease: fromZero ? 'power2.inOut' : 'power2.out',
    overwrite: 'auto',
  });
  return () => tw.kill();
}

/**
 * 数字滚动：从上一值数到新值。用于「可用 N 个」这种会跳的指标。
 * 传整数进来，格式化交回给调用方（千分位、单位都可能是中文）。
 */
export function countTo(node, to, fmt = (n) => String(Math.round(n)), ms = 520) {
  if (!node) return () => {};
  const from = Number(node.dataset.v ?? NaN);
  node.dataset.v = String(to);
  if (still() || !Number.isFinite(from) || from === to) { node.textContent = fmt(to); return () => {}; }
  const box = { n: from };
  const tw = G.to(box, {
    n: to, duration: ms / 1000, ease: 'power2.out',
    onUpdate: () => { node.textContent = fmt(box.n); },
    onComplete: () => { node.textContent = fmt(to); },
  });
  return () => tw.kill();
}

/* ---------------- 状态切换 ---------------- */

/**
 * 阶段推进：当前这一步换人时，旧的那个收掉高亮，新的高亮并轻轻鼓一下。
 * 只给「现在跑到这一步」用，不是每帧都播。
 */
export function pulse(node, { scale = 1.015 } = {}) {
  if (still() || !node) return () => {};
  const tw = G.fromTo(node, { scale: 1 }, { scale, duration: d(150), ease: 'power2.out', yoyo: true, repeat: 1 });
  return () => tw.kill();
}

/**
 * 新内容插到列表顶部时的高亮：背景闪一下再退掉。
 * 比整行重播进场安静，适合事件流这种持续更新的列表。
 */
export function flash(node) {
  if (still() || !node) return;
  G.fromTo(node,
    { backgroundColor: 'var(--accent-soft)' },
    { backgroundColor: 'rgba(0,0,0,0)', duration: d(900), ease: 'power1.out', clearProps: 'backgroundColor' });
}

/* ---------------- 运行状态 ---------------- */

/**
 * 「正在跑」时的那条呼吸感：给外壳加个 class，CSS 负责动；
 * 这里只负责在空闲时把 class 摘掉。用 class 而不是每条 tween，
 * 是因为它要一直跑到本轮结束，交给 CSS 的 animation 更省。
 */
export function setRunning(root, running) {
  if (!root) return;
  root.classList.toggle('is-running', !!running);
}

/** 页面切走时统一收尾：把这一页起的动画全杀掉 */
export function killAll(tweens) {
  for (const t of tweens || []) { try { t && t(); } catch { /* 已经没了 */ } }
  tweens?.length && (tweens.length = 0);
}
