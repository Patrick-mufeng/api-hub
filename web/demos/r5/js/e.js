// E · 极光夜航
const { targets, funnel, totals, alive, trend, events } = window.R4;
const $ = id => document.getElementById(id);
$('gen').textContent = 'SNAPSHOT ' + new Date(window.R4.generated * 1000).toLocaleString('zh-CN', { hour12: false });
$('n-alive').textContent = funnel.usable;
$('s-raw').textContent = funnel.raw.toLocaleString();
$('s-uniq').textContent = funnel.uniq.toLocaleString();
$('s-pre').textContent = funnel.prescreen.toLocaleString();
$('s-test').textContent = funnel.tested.toLocaleString();
$('s-vault').textContent = totals.vault;
$('cnt').textContent = alive.length + ' LIVE';

// 极光背景（canvas 缓动色带）
(function aurora() {
  const cv = document.getElementById('aurora');
  const ctx = cv.getContext('2d');
  let t = 0;
  function resize() { cv.width = innerWidth; cv.height = innerHeight; }
  resize(); addEventListener('resize', resize);
  function frame() {
    t += 0.0016;
    ctx.clearRect(0, 0, cv.width, cv.height);
    const bands = [
      { c1: [45, 226, 197], c2: [108, 123, 255], y: 0.10, a: .16, s: 1.0 },
      { c1: [108, 123, 255], c2: [224, 108, 224], y: 0.02, a: .13, s: 1.7 },
      { c1: [45, 226, 197], c2: [95, 130, 235], y: 0.26, a: .07, s: 0.6 },
    ];
    for (const b of bands) {
      const g = ctx.createLinearGradient(0, 0, cv.width, 0);
      const mix = (Math.sin(t * b.s) + 1) / 2;
      const c = b.c1.map((v, i) => Math.round(v + (b.c2[i] - v) * mix));
      g.addColorStop(0, `rgba(${c.join(',')},0)`);
      g.addColorStop(0.5, `rgba(${c.join(',')},${b.a})`);
      g.addColorStop(1, `rgba(${c.join(',')},0)`);
      ctx.fillStyle = g;
      const y = cv.height * b.y;
      ctx.beginPath();
      ctx.moveTo(0, y);
      for (let x = 0; x <= cv.width; x += 40) {
        ctx.lineTo(x, y + Math.sin(x * 0.004 + t * 3 * b.s) * 46);
      }
      ctx.lineTo(cv.width, y + 260);
      ctx.lineTo(0, y + 260);
      ctx.closePath();
      ctx.filter = 'blur(38px)';
      ctx.fill();
      ctx.filter = 'none';
    }
    requestAnimationFrame(frame);
  }
  frame();
})();

// 渐变走势
(function () {
  const ys = trend.map(r => r.usable);
  const w = 1500, h = 240, pad = 14, mx = Math.max(1, ...ys);
  const X = i => pad + (w - pad * 2) * (ys.length === 1 ? .5 : i / (ys.length - 1));
  const Y = v => h - pad - (h - pad * 2) * (v / mx);
  const pts = ys.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`);
  $('trend').innerHTML = `
    <defs>
      <linearGradient id="g1" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="#2DE2C5"/><stop offset=".55" stop-color="#6C7BFF"/><stop offset="1" stop-color="#E06CE0"/>
      </linearGradient>
      <linearGradient id="g2" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="rgba(108,123,255,.3)"/><stop offset="1" stop-color="rgba(108,123,255,0)"/>
      </linearGradient>
    </defs>
    <path d="M${pad},${h - pad} L${pts.join('L')} L${w - pad},${h - pad}Z" fill="url(#g2)"/>
    <path d="M${pts.join('L')}" fill="none" stroke="url(#g1)" stroke-width="3" stroke-linecap="round"
      style="filter: drop-shadow(0 0 6px rgba(108,123,255,.6))"/>
    <circle cx="${X(ys.length - 1)}" cy="${Y(ys[ys.length - 1])}" r="5" fill="#2DE2C5"
      style="filter: drop-shadow(0 0 8px rgba(45,226,197,.9))"/>`;
  $('tr-max').textContent = 'MAX ' + mx;
})();

// 战线
$('fronts').innerHTML = targets.map((t, i) => {
  const ok = alive.filter(n => n.tg[t.id] >= 0).length;
  const pc = alive.length ? Math.round(ok / alive.length * 1000) / 10 : 0;
  return `<div class="front">
    <div class="fh"><b>${t.name}</b><i class="c${i + 1}">${pc}%</i></div>
    <div class="bar"><i style="width:0%" data-w="${pc}"></i></div></div>`;
}).join('');
setTimeout(() => document.querySelectorAll('.front i[data-w]').forEach(i => i.style.width = i.dataset.w + '%'), 80);

// 列表
$('list').innerHTML = `<div class="lhead"><span>NODE</span><span>TYPE</span>
  <span class="c">GOOGLE</span><span class="c">YOUTUBE</span><span class="c">CHATGPT</span><span class="c">GITHUB</span><span class="r">BEST</span></div>` +
  alive.map(n => `<div class="lrow" data-id="${n.id}">
    <span class="nm"><span class="cc">${n.cc || '——'}</span><span class="dot"></span><span>${n.name}</span></span>
    <span class="tp">${n.type.toUpperCase()}</span>
    ${targets.map(t => {
      const ms = n.tg[t.id];
      return `<span class="ms ${ms < 0 ? 'r' : ms < 400 ? 'g' : ms < 800 ? 'a' : 'r'}">${ms >= 0 ? ms : '✕'}</span>`;
    }).join('')}
    <span class="best">${n.best}</span></div>`).join('');

// 详情
$('list').addEventListener('click', e => {
  const row = e.target.closest('.lrow');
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
      <span>连涨</span><b>${n.streak} 轮${n.fav === 'locked' ? ' · 锁定' : n.fav === 'active' ? ' · 收藏' : ''}</b>
    </div>`;
  pop.classList.add('on');
});
