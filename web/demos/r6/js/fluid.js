// 流体：漂移色块 + 逐字入场 + 卡片瀑布
const { targets, funnel, totals, alive, events } = window.R4;
const $ = id => document.getElementById(id);
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches || new URLSearchParams(location.search).has('static');
$('gen').textContent = new Date(window.R4.generated * 1000).toLocaleString('zh-CN', { hour12: false });
$('f-alive').textContent = funnel.usable;
$('f-vault').textContent = totals.vault;

// ---------- 环境动效：色团无限漂移 ----------
if (!reduce) {
  gsap.to('.mesh i:nth-child(1)', { x: '16vw', y: '10vh', scale: 1.15, duration: 17, yoyo: true, repeat: -1, ease: 'sine.inOut' });
  gsap.to('.mesh i:nth-child(2)', { x: '-12vw', y: '14vh', scale: .9, duration: 21, yoyo: true, repeat: -1, ease: 'sine.inOut', delay: 2 });
  gsap.to('.mesh i:nth-child(3)', { x: '10vw', y: '-12vh', scale: 1.2, duration: 24, yoyo: true, repeat: -1, ease: 'sine.inOut', delay: 1 });
  gsap.to('.mesh i:nth-child(4)', { x: '-14vw', y: '-8vh', scale: 1.1, duration: 19, yoyo: true, repeat: -1, ease: 'sine.inOut', delay: 3 });
}

// ---------- 逐字标题 ----------
const h1 = $('split');
h1.innerHTML = [...h1.textContent].map(c => `<span class="ch">${c}</span>`).join('');
const tl = gsap.timeline({ delay: .25 });
tl.from('.ch', { y: 70, autoAlpha: 0, rotationX: -60, duration: reduce ? 0 : .7, ease: 'back.out(1.6)', stagger: .045 })
  .from('.subline', { autoAlpha: 0, y: 14, duration: .5 }, '-=.3')
  .from('.gcard', { autoAlpha: 0, y: 34, duration: .6, stagger: .1 }, '-=.2');

// 数字
function countTo(el, to, dur = 1.5) {
  const o = { v: 0 };
  gsap.to(o, { v: to, duration: reduce ? 0 : dur, ease: 'power3.out', onUpdate: () => el.textContent = Math.round(o.v).toLocaleString() });
}
tl.add(() => { countTo($('f-alive'), funnel.usable); countTo($('f-vault'), totals.vault); }, .9);

// ---------- 矩阵 ----------
$('gtable').innerHTML = `<div class="ghead"><span>NODE</span><span>TYPE</span>
  <span class="c">GOOGLE</span><span class="c">YOUTUBE</span><span class="c">CHATGPT</span><span class="c">GITHUB</span><span class="r">BEST</span></div>` +
  alive.map(n => `<div class="grow" data-id="${n.id}">
    <span class="nm"><span class="cc">${n.cc || '——'}</span><span>${n.name}</span></span>
    <span class="tp">${n.type.toUpperCase()}</span>
    ${targets.map(t => {
      const ms = n.tg[t.id];
      return `<span class="ms ${ms < 0 ? 'r' : ms < 400 ? 'g' : ms < 800 ? 'a' : 'r'}">${ms >= 0 ? ms : '✕'}</span>`;
    }).join('')}
    <span class="best">${n.best}</span></div>`).join('');
gsap.from('.grow', { autoAlpha: 0, y: 12, duration: .35, stagger: .012, delay: 1.1, ease: 'power2.out' });

// ---------- 连通率 ----------
const COLORS = ['#7CF5D2', '#8FB4FF', '#F2A0E0', '#F2DE8C'];
$('grates').innerHTML = targets.map((t, i) => {
  const ok = alive.filter(n => n.tg[t.id] >= 0).length;
  const pc = alive.length ? Math.round(ok / alive.length * 1000) / 10 : 0;
  return `<div class="gr"><span>${t.name}</span>
    <span class="tube"><i style="background:${COLORS[i]};box-shadow:0 0 10px ${COLORS[i]}" data-w="${pc}"></i></span>
    <span class="pc">${pc}%</span></div>`;
}).join('');
gsap.to('.gr i', { width: (i, el) => el.dataset.w + '%', duration: reduce ? 0 : 1.5, ease: 'power3.inOut', stagger: .12, delay: 1.4 });

// ---------- 动态 ----------
$('gfeed').innerHTML = events.slice(0, 7).map(e => {
  const d = new Date(e.ts * 1000);
  const tm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `<div class="gf"><b>${tm}</b><span>${e.message}</span></div>`;
}).join('');

// ---------- 详情 ----------
$('gtable').addEventListener('click', e => {
  const row = e.target.closest('.grow');
  if (!row) return;
  const n = alive.find(x => x.id === +row.dataset.id);
  const pop = $('gpop');
  pop.innerHTML = `<span class="x" onclick="this.parentElement.classList.remove('on')">✕</span>
    <h4>${n.cc || '——'} · ${n.name.slice(0, 24)}</h4>
    <div class="kv">
      <span>类型</span><b>${n.type.toUpperCase()}</b>
      <span>最佳</span><b>${n.best} ms</b>
      ${targets.map(t => `<span>${t.name}</span><b>${n.tg[t.id] >= 0 ? n.tg[t.id] + ' ms' : '不通'}</b>`).join('')}
      <span>地址</span><b>${n.srv}:${n.port}</b>
      <span>连涨</span><b>${n.streak} 轮</b>
    </div>`;
  pop.classList.add('on');
});
