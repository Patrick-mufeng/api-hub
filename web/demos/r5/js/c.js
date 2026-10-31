// C · 便当格
const { targets, funnel, totals, alive, trend, events, cc } = window.R4;
const $ = id => document.getElementById(id);
$('gen').textContent = new Date(window.R4.generated * 1000).toLocaleString('zh-CN', { hour12: false });
$('k-alive').textContent = funnel.usable;
$('k-funnel').textContent = `${funnel.raw.toLocaleString()}→${funnel.usable}`;
$('k-nodes').textContent = totals.nodes.toLocaleString();
$('k-vault').textContent = totals.vault;
$('k-fast').textContent = alive[0] ? alive[0].best + 'ms' : '—';
$('k-fastcc').textContent = alive[0] ? (alive[0].cc || '——') + ' ' + alive[0].name.slice(0, 12) : '—';

// 迷你走势
(function () {
  const ys = trend.map(r => r.usable);
  const w = 300, h = 52, mx = Math.max(1, ...ys);
  const X = i => 4 + (w - 8) * i / (ys.length - 1);
  const Y = v => h - 6 - (h - 12) * (v / mx);
  $('spark').innerHTML = `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
    <path d="M${ys.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join('L')}"/></svg>`;
})();

// 连通率
$('rates').innerHTML = targets.map(t => {
  const ok = alive.filter(n => n.tg[t.id] >= 0).length;
  const pc = alive.length ? Math.round(ok / alive.length * 1000) / 10 : 0;
  return `<div class="rate"><div class="nm">${t.name}</div>
    <b>${pc}<small>%</small></b>
    <div class="bar"><i style="width:0%" data-w="${pc}"></i></div></div>`;
}).join('');
requestAnimationFrame(() => document.querySelectorAll('.rate i').forEach(i => i.style.width = i.dataset.w + '%'));

// 矩阵
$('cnt').textContent = alive.length + ' alive';
$('mt').innerHTML = `<div class="mhead"><span>NODE</span><span>TYPE</span>
  <span class="c">GO</span><span class="c">YT</span><span class="c">GPT</span><span class="c">HUB</span><span class="r">BEST</span></div>` +
  alive.map(n => `<div class="mrow" data-id="${n.id}">
    <span class="nm"><span class="cc">${n.cc || '——'}</span><span>${n.name}</span></span>
    <span class="tp">${n.type.toUpperCase()}</span>
    ${targets.map(t => {
      const ms = n.tg[t.id];
      return `<span class="ms ${ms < 0 ? 'r' : ms < 400 ? 'g' : ms < 800 ? 'a' : 'r'}">${ms >= 0 ? ms : '✕'}</span>`;
    }).join('')}
    <span class="best">${n.best}</span></div>`).join('');

// 地区
$('geo').innerHTML = cc.map(([k, v]) => `<span>${k}<b>${v}</b></span>`).join('');

// 动态
$('feed').innerHTML = events.slice(0, 5).map(e => {
  const d = new Date(e.ts * 1000);
  const tm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `<div class="fi"><span class="tm">${tm}</span><span>${e.message}</span></div>`;
}).join('');

// 详情
$('mt').addEventListener('click', e => {
  const row = e.target.closest('.mrow');
  if (!row) return;
  const n = alive.find(x => x.id === +row.dataset.id);
  const pop = $('pop');
  pop.innerHTML = `<span class="x" onclick="this.parentElement.classList.remove('on')">✕</span>
    <h4>${n.cc || '——'} · ${n.name}</h4>
    <div class="kv">
      <span>类型</span><b>${n.type.toUpperCase()}</b>
      <span>最佳</span><b>${n.best} ms</b>
      ${targets.map(t => `<span>${t.name}</span><b>${n.tg[t.id] >= 0 ? n.tg[t.id] + ' ms' : '不通'}</b>`).join('')}
      <span>地址</span><b>${n.srv}:${n.port}</b>
      <span>连涨</span><b>${n.streak} 轮</b>
    </div>`;
  pop.classList.add('on');
});
