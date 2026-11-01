// ============ 动效系统：克制、可降级 ============
// ?static 参数全局关闭；GSAP 缺席时静默退化。
// v2 的教训：后台标签页节流会让 from 动画永远停在 opacity:0，
// 必须有看门狗在 1.6s 后强制恢复可见。

const hasGsap = () => !window.__STATIC__ && typeof window.gsap !== 'undefined';

function watchdog(node, ms = 1600) {
  setTimeout(() => {
    node.style.opacity = '';
    node.style.transform = '';
  }, ms);
}

/** 页面进场：轻微上移淡入（.anim-in 元素错峰） */
export function enter(scope) {
  const nodes = scope.querySelectorAll('.anim-in');
  if (!hasGsap() || !nodes.length) return;
  // 页面可能在动画进行中被替换，此时节点已脱离文档，动画会留下 opacity:0
  const alive = [...nodes].filter(n => n.isConnected);
  if (!alive.length) return;
  const g = window.gsap;
  g.from(alive, {
    y: 8, opacity: 0, duration: .34, ease: 'power2.out',
    stagger: .045, clearProps: 'all',
    onComplete: () => alive.forEach(n => { n.style.opacity = ''; n.style.transform = ''; }),
  });
  alive.forEach(n => watchdog(n));
}

/** KPI 数字滚动 */
export function countUp(node, to, { decimals = 0, duration = .7 } = {}) {
  const from = Number(node.textContent.replace(/[^\d.-]/g, '')) || 0;
  if (window.__STATIC__ || typeof window.gsap === 'undefined' || from === to) {
    node.textContent = to.toLocaleString('zh-CN', { maximumFractionDigits: decimals });
    return;
  }
  const obj = { v: from };
  window.gsap.to(obj, {
    v: to, duration, ease: 'power1.out',
    onUpdate: () => { node.textContent = Math.round(obj.v).toLocaleString('zh-CN'); },
    onComplete: () => { node.textContent = to.toLocaleString('zh-CN', { maximumFractionDigits: decimals }); },
  });
  setTimeout(() => { node.textContent = to.toLocaleString('zh-CN'); }, duration * 1000 + 300);
}

/** 抽屉/弹窗进场 */
export function slideIn(node) {
  if (!hasGsap()) return;
  window.gsap.from(node, { x: 40, opacity: 0, duration: .3, ease: 'power3.out', clearProps: 'all' });
  watchdog(node, 900);
}

export function fadeIn(node, ms = 220) {
  if (!hasGsap()) return;
  window.gsap.from(node, { opacity: 0, duration: ms / 1000, ease: 'power1.out', clearProps: 'all' });
  watchdog(node, ms + 600);
}
