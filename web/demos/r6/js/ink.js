// 墨阵 · GSAP 编排：描笔 → 数字卷 → 墨点晕开 → 墨流注墨
const { targets, funnel, totals, alive, dead, fav, events, cc } = window.R4;
const $ = id => document.getElementById(id);
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches || new URLSearchParams(location.search).has('static');
gsap.registerPlugin(DrawSVGPlugin);
if (window.CustomEase) gsap.registerPlugin(CustomEase);
const inkEase = window.CustomEase ? CustomEase.create('ink', 'M0,0 C0.2,0 0.1,1 1,1') : 'power3.out';

// 数字滚动
function countTo(el, to, dur = 1.4) {
  const o = { v: 0 };
  gsap.to(o, { v: to, duration: reduce ? 0 : dur, ease: 'power2.out', onUpdate: () => el.textContent = Math.round(o.v).toLocaleString() });
}

// ---------- 开场时间线 ----------
const tl = gsap.timeline({ delay: .2 });
tl.from('.title-block', { autoAlpha: 0, y: 26, duration: .8, ease: 'power2.out' })
  .from('.brush path', { drawSVG: 0, duration: reduce ? 0 : 1.6, ease: 'power2.inOut', stagger: .25 }, 0)
  .from('.scroll-item', { autoAlpha: 0, y: 22, stagger: .1, duration: .6 }, .5)
  .add(() => {
    countTo($('n-usable'), funnel.usable);
    countTo($('n-total'), totals.nodes);
    countTo($('n-vault'), totals.vault);
    countTo($('n-fast'), alive[0] ? alive[0].best : 0);
  }, .8);

// ---------- 墨点阵 ----------
// 墨点大小 = 速度（最快最大），浓淡 = 延迟分档，空心 = 不通；收藏 = 朱砂
const maxMs = Math.max(...alive.map(n => n.best), 1);
const dotsEl = $('dots');
const frag = [];
alive.forEach(n => {
  const size = Math.round(34 - (n.best / maxMs) * 20);   // 14~34px
  const red = n.fav ? 'red' : '';
  frag.push(`<div class="inkdot ${red}" data-id="${n.id}" style="width:${size}px;height:${size}px" title="${n.cc || '——'} ${n.name} · ${n.best}ms"></div>`);
});
dead.slice(0, 40).forEach(n => frag.push(`<div class="inkdot void" data-id="${n.id}" title="${n.name} · 不通"></div>`));
dotsEl.innerHTML = frag.join('');
tl.fromTo('.inkdot', { scale: 0, autoAlpha: 0 }, {
  scale: 1, autoAlpha: 1, duration: reduce ? 0 : .7, ease: inkEase,
  stagger: { each: .008, from: 'random' },
}, 1.0);

// 点开详情
dotsEl.addEventListener('click', e => {
  const d = e.target.closest('.inkdot');
  if (!d) return;
  const all = [...alive, ...dead];
  const n = all.find(x => x.id === +d.dataset.id);
  const pop = $('pop');
  pop.innerHTML = `<span class="x" onclick="this.parentElement.classList.remove('on')">✕</span>
    <h4>${n.cc || '——'} · ${n.name.slice(0, 22)}</h4>
    <div class="kv">
      <span>类型</span><b>${n.type.toUpperCase()}</b>
      <span>最佳</span><b>${n.best ?? '—'} ms</b>
      ${targets.map(t => `<span>${t.name}</span><b>${n.tg[t.id] >= 0 ? n.tg[t.id] + ' ms' : '空墨'}</b>`).join('')}
      <span>地址</span><b>${n.srv}:${n.port}</b>
    </div>`;
  pop.classList.add('on');
});

// ---------- 墨流 ----------
const fmax = Math.max(funnel.raw, 1);
const steps = [['采集', funnel.raw], ['去重', funnel.uniq], ['预筛', funnel.prescreen], ['实测', funnel.tested], ['活墨', funnel.usable]];
$('flow').innerHTML = steps.map(([lb, n], i) => `<div class="frow ${i === 4 ? 'hot' : ''}">
  <span class="lb">${lb}</span>
  <span class="bar"><span class="wash" data-w="${Math.max(2, n / fmax * 100)}"></span></span>
  <span class="vl">${n.toLocaleString()}</span></div>`).join('');
tl.from('.frow', { autoAlpha: 0, x: -26, stagger: .08, duration: .5 }, 1.5)
  .to('.frow .wash', { width: (i, el) => el.dataset.w + '%', duration: reduce ? 0 : 1.1, ease: 'power3.inOut', stagger: .1 }, 1.7)
  .add(() => document.querySelectorAll('.frow .vl').forEach((el, i) => countTo(el, steps[i][1], 1.0)), 1.7);

// ---------- 四路（环形描画）----------
$('roads').innerHTML = targets.map((t, i) => {
  const ok = alive.filter(n => n.tg[t.id] >= 0).length;
  const pc = alive.length ? Math.round(ok / alive.length * 1000) / 10 : 0;
  const C = 2 * Math.PI * 56;
  return `<div class="road ${pc < 40 ? 'red' : ''}">
    <svg class="ring" viewBox="0 0 130 130">
      <circle class="bg" cx="65" cy="65" r="56"/>
      <circle class="fg" cx="65" cy="65" r="56" stroke-dasharray="${C}" stroke-dashoffset="${C}" data-off="${C * (1 - pc / 100)}"/>
    </svg>
    <div class="pc">${pc}%</div><div class="nm">${t.name}</div></div>`;
}).join('');
tl.from('.road', { autoAlpha: 0, y: 20, stagger: .08, duration: .5 }, 2.1)
  .to('.road .fg', { strokeDashoffset: (i, el) => el.dataset.off, duration: reduce ? 0 : 1.3, ease: 'power3.inOut', stagger: .12 }, 2.2)
  .from('.seal', { scale: 0, rotation: -30, duration: .5, ease: 'back.out(2)' }, 2.6);

// 环境动效：朱砂印微微呼吸
gsap.to('.seal', { rotation: '-=2.5', duration: 2.6, yoyo: true, repeat: -1, ease: 'sine.inOut' });
