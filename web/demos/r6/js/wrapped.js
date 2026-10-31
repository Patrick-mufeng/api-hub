// WRAPPED：滚动逐屏揭幕（ScrollTrigger）+ 数字狂奔
const { targets, funnel, totals, alive, fav } = window.R4;
const $ = id => document.getElementById(id);
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches || new URLSearchParams(location.search).has('static');
gsap.registerPlugin(ScrollTrigger);
gsap.defaults({ ease: 'power3.out' });

function countTo(el, to, dur = 1.6, suffix = '') {
  const o = { v: 0 };
  gsap.to(o, {
    v: to, duration: reduce ? 0 : dur, ease: 'power4.out',
    onUpdate: () => el.textContent = Math.round(o.v).toLocaleString() + suffix,
  });
}

$('w-raw').textContent = '0';
$('w-usable').textContent = '0';
$('w-name').textContent = alive[0] ? `${alive[0].cc || '——'} · ${alive[0].name.slice(0, 20)}` : '—';
$('w-ms').textContent = '0';
$('w-vault').textContent = totals.vault;

// TOP5
$('top5').innerHTML = alive.slice(0, 5).map((n, i) => `<div class="t5">
  <div class="r">NO.${i + 2}</div>
  <div class="n">${n.cc || '——'} ${n.name.slice(0, 12)}</div>
  <div class="m">${n.best}<small style="font-size:13px">ms</small></div></div>`).join('');

// 战线
$('wfronts').innerHTML = targets.map(t => {
  const ok = alive.filter(n => n.tg[t.id] >= 0).length;
  const pc = alive.length ? Math.round(ok / alive.length * 1000) / 10 : 0;
  return `<div class="wf"><div class="nm">${t.name}<i>${pc}%</i></div>
    <div class="bar"><i data-w="${pc}"></i></div></div>`;
}).join('');

// 收藏列表
$('vaultlist').innerHTML = fav.slice(0, 9).map(n => `<div class="vl">
  <span class="cc">${n.cc || '——'}</span><span class="nm">${n.name}</span>
  <span class="ms">${n.best ?? '—'}</span></div>`).join('');

// 入场时间线（第一屏）
const tl = gsap.timeline({ delay: .25 });
tl.from('.chip', { y: 24, autoAlpha: 0, duration: .5 })
  .from('.s1 .mega', { y: 60, autoAlpha: 0, duration: .8 }, .15)
  .add(() => countTo($('w-raw'), funnel.raw, 2.0), .5);

// 滚动揭幕：每屏进入视口时触发
gsap.utils.toArray('.slide').forEach((slide, i) => {
  if (i === 0) return;
  gsap.from(slide.children, {
    y: 46, autoAlpha: 0, duration: .7, stagger: .09,
    scrollTrigger: { trigger: slide, start: 'top 72%' },
  });
});

// 第二屏数字
ScrollTrigger.create({
  trigger: '.s2', start: 'top 65%', once: true,
  onEnter: () => {
    countTo($('w-usable'), funnel.usable, 1.8);
    countTo($('w-pct'), funnel.uniq ? +(funnel.usable / funnel.uniq * 100).toFixed(1) : 0, 1.8);
  },
});
// 第三屏数字
ScrollTrigger.create({
  trigger: '.s3', start: 'top 65%', once: true,
  onEnter: () => countTo($('w-ms'), alive[0] ? alive[0].best : 0, 1.4),
});
// 战线条
ScrollTrigger.create({
  trigger: '.s4', start: 'top 65%', once: true,
  onEnter: () => gsap.to('.wf .bar i', { width: (i, el) => el.dataset.w + '%', duration: 1.1, stagger: .12, ease: 'power4.out' }),
});
