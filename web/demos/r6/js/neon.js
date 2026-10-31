// 霓虹夜城：flicker 入场 + 流光 + 数字滚动
const { targets, funnel, totals, alive, dead, fav, events } = window.R4;
const $ = id => document.getElementById(id);
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches || new URLSearchParams(location.search).has('static');

$('gen').textContent = 'SNAPSHOT ' + new Date(window.R4.generated * 1000).toLocaleString('zh-CN', { hour12: false });

// 广告牌 flicker 入场（灯管点亮抖动）
const flicker = (el) => {
  if (reduce) return;
  const tl = gsap.timeline();
  tl.to(el, { autoAlpha: .2, duration: .06, delay: gsap.utils.random(.1, .5) })
    .to(el, { autoAlpha: 1, duration: .05 })
    .to(el, { autoAlpha: .35, duration: .07, delay: .08 })
    .to(el, { autoAlpha: 1, duration: .05 })
    .to(el, { autoAlpha: .6, duration: .05, delay: .05 })
    .to(el, { autoAlpha: 1, duration: .06 });
};
gsap.set('.board', { autoAlpha: 0, y: 24 });
gsap.to('.board', { autoAlpha: 1, y: 0, duration: .55, ease: 'power3.out', stagger: .12, delay: .25,
  onStart: () => {}, onComplete: () => { document.querySelectorAll('.board').forEach(b => { b.classList.add('swept'); flicker(b); }); } });

// 数字滚动
function countTo(el, to, dur = 1.6) {
  const o = { v: 0 };
  gsap.to(o, { v: to, duration: reduce ? 0 : dur, ease: 'power3.out', delay: .5, onUpdate: () => el.textContent = Math.round(o.v).toLocaleString() });
}
countTo($('n-alive'), funnel.usable);
countTo($('n-vault'), totals.vault);
countTo($('n-fast'), alive[0] ? alive[0].best : 0);
countTo($('n-total'), totals.nodes);

// 霓虹桌
const latCls = ms => ms < 0 ? 'p' : ms < 400 ? 'c' : ms < 800 ? 'y' : 'p';
$('table').innerHTML = `<div class="nhead"><span>NODE</span><span>TYPE</span>
  <span class="c">GOOGLE</span><span class="c">YOUTUBE</span><span class="c">CHATGPT</span><span class="c">GITHUB</span><span class="r">BEST</span></div>` +
  alive.map(n => `<div class="nrow" data-id="${n.id}">
    <span class="nm"><span class="cc">${n.cc || '——'}</span><span>${n.name}</span></span>
    <span class="tp">${n.type.toUpperCase()}</span>
    ${targets.map(t => {
      const ms = n.tg[t.id];
      return `<span class="ms ${ms < 0 ? 'p' : latCls(ms)}">${ms >= 0 ? ms : '✕'}</span>`;
    }).join('')}
    <span class="best">${n.best}</span></div>`).join('');
gsap.from('.nrow', { autoAlpha: 0, x: -14, duration: .4, stagger: .012, delay: .8, ease: 'power2.out' });

// 信号
$('signals').innerHTML = targets.map((t, i) => {
  const ok = alive.filter(n => n.tg[t.id] >= 0).length;
  const pc = alive.length ? Math.round(ok / alive.length * 1000) / 10 : 0;
  const col = ['var(--cyan)', '#58FF9B', 'var(--purple)', 'var(--pink)'][i % 4];
  return `<div class="sig"><span>${t.name}</span>
    <span class="tube"><i style="width:0%;background:${col};box-shadow:0 0 8px ${col}" data-w="${pc}"></i></span>
    <span class="pc">${pc}%</span></div>`;
}).join('');
gsap.to('.sig i', { width: (i, el) => el.dataset.w + '%', duration: reduce ? 0 : 1.4, ease: 'power3.inOut', stagger: .12, delay: 1.2 });

// 电报
$('tele').innerHTML = events.slice(0, 8).map(e => {
  const d = new Date(e.ts * 1000);
  const tm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `<div class="tw lv-${e.level}"><b>${tm}</b><span>${e.message}</span></div>`;
}).join('');
gsap.from('.tw', { autoAlpha: 0, y: 8, stagger: .06, duration: .4, delay: 1.5 });

// 主标题呼吸
if (!reduce) gsap.to('.sign.main', { textShadow: '0 0 26px rgba(0,240,255,1), 0 0 80px rgba(0,240,255,.5)', duration: 2.2, yoyo: true, repeat: -1, ease: 'sine.inOut' });

// 详情
$('table').addEventListener('click', e => {
  const row = e.target.closest('.nrow');
  if (!row) return;
  const n = alive.find(x => x.id === +row.dataset.id);
  const pop = $('pop');
  pop.innerHTML = `<span class="x" onclick="this.parentElement.classList.remove('on')">✕</span>
    <h4>${n.cc || '——'} · ${n.name.slice(0, 24)}</h4>
    <div class="kv">
      <span>类型</span><b>${n.type.toUpperCase()}</b>
      <span>最佳</span><b>${n.best} ms</b>
      ${targets.map(t => `<span>${t.name}</span><b>${n.tg[t.id] >= 0 ? n.tg[t.id] + ' ms' : '断'}</b>`).join('')}
      <span>地址</span><b>${n.srv}:${n.port}</b>
      <span>连涨</span><b>${n.streak} 轮</b>
    </div>`;
  pop.classList.add('on');
});
