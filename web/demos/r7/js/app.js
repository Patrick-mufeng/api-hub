// r7 · SaaS 后台复刻 —— 全部真实数据
const { targets, funnel, totals, alive, fav, trend, events, sources } = window.R4;
const $ = id => document.getElementById(id);
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches || new URLSearchParams(location.search).has('static');

function countTo(el, to, dur = 1.4, fmt = true) {
  const o = { v: 0 };
  gsap.to(o, { v: to, duration: reduce ? 0 : dur, ease: 'power3.out', onUpdate: () => el.textContent = fmt ? Math.round(o.v).toLocaleString() : Math.round(o.v) });
}

// ---------- 趋势面积图（复刻收入卡）----------
(function () {
  const ys = trend.map(r => r.usable);
  const w = 520, h = 210, pad = 8, mx = Math.max(1, ...ys);
  const X = i => pad + (w - pad * 2) * (ys.length === 1 ? .5 : i / (ys.length - 1));
  const Y = v => h - 26 - (h - 40) * (v / mx);
  const pts = ys.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`);
  // 平滑曲线
  let d = `M${pts[0]}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1].split(',').map(Number);
    const [x1, y1] = pts[i].split(',').map(Number);
    const cx = (x0 + x1) / 2;
    d += ` C${cx},${y0} ${cx},${y1} ${x1},${y1}`;
  }
  const peak = ys.indexOf(Math.max(...ys));
  $('areaChart').innerHTML = `
    <defs><linearGradient id="gArea" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="rgba(108,92,231,.30)"/><stop offset="1" stop-color="rgba(108,92,231,.02)"/>
    </linearGradient></defs>
    ${[0.2, 0.45, 0.7].map(p => `<line class="grid-l" x1="0" y1="${h * p}" x2="${w}" y2="${h * p}"/>`).join('')}
    <path class="area" d="${d} L${w - pad},${h - 26} L${pad},${h - 26}Z"/>
    <path class="line" d="${d}"/>
    <circle class="pt" cx="${X(peak)}" cy="${Y(ys[peak])}" r="4.5"/>
    <g class="tip" transform="translate(${Math.min(w - 44, X(peak) - 20)},${Y(ys[peak]) - 36})">
      <rect class="tip-bg" width="40" height="22" rx="6"/>
      <text class="tip-tx" x="20" y="15" text-anchor="middle">${ys[peak]}</text>
    </g>`;
  const d0 = new Date(trend[0].started), dn = new Date(trend[trend.length - 1].started);
  const f = d => `${d.getMonth() + 1}.${d.getDate()}`;
  $('trendX').innerHTML = `<span>${f(d0)}</span><span>56 轮</span><span>${f(dn)}</span>`;
})();

// ---------- 目标连通率环图（复刻客户卡）----------
const rates = targets.map(t => {
  const ok = alive.filter(n => n.tg[t.id] >= 0).length;
  return alive.length ? Math.round(ok / alive.length * 1000) / 10 : 0;
});
const avgRate = Math.round(rates.reduce((a, b) => a + b, 0) / rates.length * 10) / 10;
$('donutVal').textContent = avgRate + '%';
(function () {
  const COLORS = ['#FF8A7A', '#4D9DF7', '#8B7CF8', '#34C9A3'];
  const C = 2 * Math.PI * 56;
  const sum = rates.reduce((a, b) => a + b, 0) || 1;
  let acc = 0;
  const segs = rates.map((pc, i) => {
    const len = C * pc / sum;          // 按占比分割整圆
    const off = -acc; acc += len;
    return `<circle cx="70" cy="70" r="56" stroke="${COLORS[i]}" stroke-dasharray="${Math.max(0, len - 3)} ${C}" stroke-dashoffset="${off}"/>`;
  }).join('');
  $('donut').innerHTML = `<circle cx="70" cy="70" r="56" stroke="#F1F3F8"/>${segs}`;
  // 右侧迷你环：最快节点 / 收藏
  const fast = alive[0];
  const rings = [
    { col: '#FF8A7A', pc: rates[0], big: fast ? fast.best + 'ms' : '—', sm: `最快 · ${fast ? fast.cc || '——' : '—'}` },
    { col: '#8B7CF8', pc: Math.min(100, totals.vault * 2), big: '+' + totals.vault, sm: '收藏节点' },
  ];
  $('miniRings').innerHTML = rings.map(r => `<div class="mring">
    <svg viewBox="0 0 52 52"><circle cx="26" cy="26" r="21" stroke="#F1F3F8"/>
      <circle cx="26" cy="26" r="21" stroke="${r.col}" stroke-dasharray="${2 * Math.PI * 21 * r.pc / 100} 999"/></svg>
    <div class="mtxt"><b>${r.big}</b><span>${r.sm}</span></div></div>`).join('');
})();

// ---------- 本轮漏斗柱状（复刻交易预测卡）----------
$('bigUsable').textContent = funnel.usable;
{
  const d0 = new Date(trend[trend.length - 1].started);
  $('funTime').textContent = `${d0.getMonth() + 1}.${d0.getDate()} 轮次`;
}
  const d = window.R4.funnel;
  const steps = [['采集', d.raw, '#C9CFF6'], ['去重', d.uniq, '#8B7CF8'], ['预筛', d.prescreen, '#6C5CE7'], ['实测', d.tested, '#4D9DF7'], ['可用', d.usable, '#FF8A7A']];
  const mx = Math.max(d.raw, 1);
  $('vbars').innerHTML = steps.map(([lb, n, col], i) => `<div class="vb">
    ${i === 4 ? `<span class="tip">${n}</span>` : ''}
    <span class="bar" data-h="${Math.max(4, n / mx * 100)}" style="background:${col}"></span>
    <span class="bl">${lb}</span></div>`).join('');
// ---------- 来源产量横条（复刻销售线索卡）----------
const topSrc = sources.slice(0, 5);
const cols = ['#4D9DF7', '#8B7CF8', '#FF8A7A', '#34C9A3', '#FFC24D'];
const smax = Math.max(...topSrc.map(s => s.last_count), 1);
$('srcLegend').innerHTML = topSrc.map((s, i) => `<span><i style="background:${cols[i]}"></i>${s.name}</span>`).join('');
$('hbars').innerHTML = topSrc.map((s, i) => `<div class="hb">
  <span class="snm">${s.name}</span>
  <span class="track"><i style="background:${cols[i]}" data-w="${Math.max(3, s.last_count / smax * 100)}"></i></span></div>`).join('');

// ---------- 事件列表（复刻会议卡）----------
const AVC = ['#8B7CF8', '#FF8A7A', '#4D9DF7', '#34C9A3', '#FFC24D'];
$('evlist').innerHTML = events.slice(0, 5).map((e, i) => {
  const d = new Date(e.ts * 1000);
  const tm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `<div class="evrow">
    <i class="eav" style="background:${AVC[i % AVC.length]}">${e.type[0].toUpperCase()}</i>
    <span class="etm">${tm}</span>
    <span class="emsg">${e.message}</span>
    <span class="etag ${e.level}">${e.level === 'info' ? '信息' : e.level === 'warn' ? '注意' : '严重'}</span></div>`;
}).join('');
if (events.some(e => e.level !== 'info')) $('alertDot').hidden = false;

// ---------- 收藏卡（复刻邮件卡）----------
const locked = fav.filter(n => n.fav === 'locked').length;
$('stat3').innerHTML = `
  <div><b>${totals.vault}</b><span>收藏节点</span></div>
  <div><b>${totals.vault - locked}</b><span>自动收藏</span></div>
  <div><b>${locked}</b><span>手动锁定</span></div>`;
(function () {
  const ys = trend.map(r => Math.max(1, Math.round(r.usable * (totals.vault / Math.max(1, funnel.usable)) )));
  const w = 460, h = 110, pad = 6, mx = Math.max(1, ...ys);
  const X = i => pad + (w - pad * 2) * (ys.length === 1 ? .5 : i / (ys.length - 1));
  const Y = v => h - 8 - (h - 16) * (v / mx);
  let d = `M${X(0)},${Y(ys[0])}`;
  for (let i = 1; i < ys.length; i++) {
    const cx = (X(i - 1) + X(i)) / 2;
    d += ` C${cx},${Y(ys[i - 1])} ${cx},${Y(ys[i])} ${X(i)},${Y(ys[i])}`;
  }
  $('vaultArea').innerHTML = `<defs><linearGradient id="gVault" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="rgba(255,138,122,.35)"/><stop offset="1" stop-color="rgba(255,138,122,.02)"/>
  </linearGradient></defs><path class="area" d="${d} L${w - pad},${h - 4} L${pad},${h - 4}Z"/><path class="line" d="${d}"/>`;
})();

// ---------- 节点池 ----------
let filter = 'all';
function rows() {
  if (filter === 'fast') return alive.filter(n => n.best < 800);
  if (filter === 'vault') return alive.filter(n => n.fav);
  return alive;
}
function renderRows() {
  const latCls = ms => ms < 0 ? 'n' : ms < 400 ? 'g' : ms < 800 ? 'y' : 'o';
  $('tbody').innerHTML = rows().map(n => `<div class="nrow2" data-id="${n.id}">
    <span class="nd"><span class="cc">${n.cc || '——'}</span><span class="nm">${n.name}</span></span>
    <span class="ty">${n.type.toUpperCase()}</span>
    ${targets.map(t => {
      const ms = n.tg[t.id];
      return `<span class="col-t"><span class="pill ${ms < 0 ? 'n' : latCls(ms)}">${ms >= 0 ? ms : '✕'}</span></span>`;
    }).join('')}
    <span class="bs">${n.best}</span>
    <span class="fv">${n.fav ? `<span class="tagf ${n.fav === 'locked' ? 'lock' : 'on'}">${n.fav === 'locked' ? '锁定' : '自动'}</span>` : ''}</span>
  </div>`).join('');
}
renderRows();
$('chips').addEventListener('click', e => {
  const c = e.target.closest('.chip');
  if (!c) return;
  filter = c.dataset.f;
  document.querySelectorAll('.chip').forEach(x => x.classList.toggle('on', x === c));
  renderRows();
});
$('tbody').addEventListener('click', e => {
  const row = e.target.closest('.nrow2');
  if (!row) return;
  const n = alive.find(x => x.id === +row.dataset.id);
  const pop = $('pop');
  pop.innerHTML = `<span class="x" onclick="this.parentElement.classList.remove('on')">✕</span>
    <h4>${n.cc || '——'} · ${n.name.slice(0, 24)}</h4>
    <div class="kv">
      <span>类型</span><b>${n.type.toUpperCase()}</b>
      <span>最佳延迟</span><b>${n.best} ms</b>
      ${targets.map(t => `<span>${t.name}</span><b>${n.tg[t.id] >= 0 ? n.tg[t.id] + ' ms' : '不通'}</b>`).join('')}
      <span>地址</span><b>${n.srv}:${n.port}</b>
      <span>连续可用</span><b>${n.streak} 轮</b>
    </div>`;
  pop.classList.add('on');
});

// ---------- 导航 ----------
document.querySelectorAll('.nav-item').forEach(a => a.addEventListener('click', () => {
  document.querySelectorAll('.nav-item').forEach(x => x.classList.toggle('active', x === a));
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('on', v.dataset.v === a.dataset.v));
  if (a.dataset.v === 'nodes') gsap.from('#tbody .nrow2', { autoAlpha: 0, y: 10, duration: .3, stagger: .008, ease: 'power2.out' });
}));
document.querySelector('[data-goto]').addEventListener('click', () => {
  document.querySelector('[data-v="nodes"]').click();
});

// ---------- 入场编排 ----------
{
  const bars = document.querySelectorAll('.vbars .bar');
  const tl = gsap.timeline({ delay: .2, defaults: { ease: 'power3.out' } });
  tl.from('.side .nav-item', { x: -14, autoAlpha: 0, stagger: .05, duration: .35 })
    .from('.promo', { y: 16, autoAlpha: 0, duration: .4 }, .4)
    .from('.hd', { y: -10, autoAlpha: 0, duration: .4 }, .1)
    .from('.grid .card', { y: 22, autoAlpha: 0, duration: .5, stagger: .07 }, .3)
    .add(() => countTo($('bigUsable'), funnel.usable, 1.5), .7)
    .to(bars, { height: (i, el) => el.dataset.h + '%', duration: reduce ? 0 : 1.0, ease: 'power4.out', stagger: .08 }, .8)
    .to('.hb .track i', { width: (i, el) => el.dataset.w + '%', duration: reduce ? 0 : 1.0, ease: 'power3.inOut', stagger: .09 }, .95);
}
