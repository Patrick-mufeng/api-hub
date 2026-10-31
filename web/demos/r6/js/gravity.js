// 引力场：节点星体绕四颗目标恒星轨道运行，延迟=轨道半径+速度
const { targets, funnel, totals, alive, dead } = window.R4;
const $ = id => document.getElementById(id);
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches || new URLSearchParams(location.search).has('static');
$('gen').textContent = 'MISSION CLOCK ' + new Date(window.R4.generated * 1000).toLocaleString('zh-CN', { hour12: false });

const STAR_COLORS = ['#8FD8FF', '#9FE8A8', '#D8A9FF', '#FFC48F'];
const STAR_R = [15, 13, 17, 12];

function countTo(el, to, dur = 1.6) {
  const o = { v: 0 };
  gsap.to(o, { v: to, duration: reduce ? 0 : dur, ease: 'power3.out', onUpdate: () => el.textContent = Math.round(o.v).toLocaleString() });
}
countTo($('t-alive'), funnel.usable);
countTo($('t-nodes'), totals.nodes);
countTo($('t-vault'), totals.vault);
countTo($('t-fast'), alive[0] ? alive[0].best : 0);

// ---------- canvas 引力宇宙 ----------
const cv = document.getElementById('space');
const ctx = cv.getContext('2d');
let W, H, mx = 0, my = 0, smx = 0, smy = 0;
function resize() { W = cv.width = innerWidth; H = cv.height = innerHeight; }
resize(); addEventListener('resize', resize);
addEventListener('mousemove', e => { mx = (e.clientX / W - .5); my = (e.clientY / H - .5); });

// 目标恒星位置（右上区域，避开 HUD）
const starPos = targets.map((t, i) => ({
  x: () => W * 0.78 + Math.cos(i * 1.9) * 120,
  y: () => H * 0.34 + Math.sin(i * 2.4) * 90,
  r: STAR_R[i], color: STAR_COLORS[i], phase: i * 1.7,
}));

// 节点星体：环绕最近的目标恒星
const bodies = alive.slice(0, 120).map((n, i) => {
  const si = i % 4;
  const lat = n.best / 1500;                 // 0~1
  return {
    n, si,
    orbit: 60 + lat * 190 + (i % 7) * 12,     // 延迟越大轨道越远
    speed: (0.0016 + (1 - lat) * 0.0032) * (i % 2 ? 1 : -1),
    a: (i * 2.399) % (Math.PI * 2),
    size: 1.4 + (1 - lat) * 2.4,
    color: n.best < 400 ? '#9FE8FF' : n.best < 800 ? '#DDE3FF' : '#FFE29E',
    glow: n.fav ? 'rgba(159,232,168,.9)' : 'rgba(159,232,255,.55)',
  };
});

function frame(t) {
  ctx.clearRect(0, 0, W, H);
  smx += (mx - smx) * .04; smy += (my - smy) * .04;
  const px = smx * 34, py = smy * 24;

  // 背景 backdrop 微星
  ctx.fillStyle = 'rgba(185,200,255,.35)';
  for (let i = 0; i < 90; i++) {
    const sx = (i * 137.5) % W, sy = (i * 89.7) % H;
    ctx.fillRect(sx - px * .2, sy - py * .2, 1, 1);
  }

  // 恒星 + 光晕
  starPos.forEach((s, i) => {
    const x = s.x() + px, y = s.y() + py + Math.sin(t * 0.001 + s.phase) * 8;
    const g = ctx.createRadialGradient(x, y, 0, x, y, s.r * 5);
    g.addColorStop(0, s.color); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = .5; ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, s.r * 5, 0, 7); ctx.fill();
    ctx.globalAlpha = 1; ctx.fillStyle = s.color;
    ctx.beginPath(); ctx.arc(x, y, s.r, 0, 7); ctx.fill();
    s._x = x; s._y = y;
  });

  // 星体
  bodies.forEach(b => {
    if (!reduce) b.a += b.speed;
    const s = starPos[b.si];
    const x = s._x + Math.cos(b.a) * b.orbit * 1.15;
    const y = s._y + Math.sin(b.a) * b.orbit * .62;   // 椭圆轨道
    ctx.globalAlpha = .85;
    ctx.fillStyle = b.color;
    ctx.beginPath(); ctx.arc(x, y, b.size, 0, 7); ctx.fill();
    if (b.n.fav) {  // 旗舰：光晕
      ctx.globalAlpha = .35;
      ctx.beginPath(); ctx.arc(x, y, b.size * 3, 0, 7); ctx.fill();
    }
    ctx.globalAlpha = 1;
  });

  requestAnimationFrame(frame);
}
if (!reduce) requestAnimationFrame(frame); else { W = cv.width = innerWidth; H = cv.height = innerHeight; }

// 恒星图例
$('stars').innerHTML = targets.map((t, i) => {
  const ok = alive.filter(n => n.tg[t.id] >= 0).length;
  const pc = alive.length ? Math.round(ok / alive.length * 1000) / 10 : 0;
  return `<div class="star-chip" data-si="${i}" style="--sc:${STAR_COLORS[i]}">
    <span class="orb" style="background:${STAR_COLORS[i]};box-shadow:0 0 10px ${STAR_COLORS[i]}"></span>
    <span class="snm">${t.name}</span><span class="spc">${pc}% 通过</span></div>`;
}).join('');
gsap.from('.star-chip', { autoAlpha: 0, y: 14, stagger: .08, duration: .5, delay: .4 });
gsap.from('.telemetry .t', { autoAlpha: 0, y: 14, stagger: .08, duration: .5, delay: .2 });
gsap.from('.registry', { autoAlpha: 0, y: 16, duration: .5, delay: .7 });

// 登记册
$('cnt').textContent = alive.length + ' SHIPS';
$('ships').innerHTML = `<div class="shead"><span>SHIP</span><span>CLASS</span>
  <span class="c">GOOGLE</span><span class="c">YOUTUBE</span><span class="c">CHATGPT</span><span class="c">GITHUB</span><span class="r">BEST</span></div>` +
  alive.map(n => `<div class="ship" data-id="${n.id}">
    <span class="snm"><span class="cc">${n.cc || '——'}</span><span>${n.name}</span></span>
    <span class="tp">${n.type.toUpperCase()}</span>
    ${targets.map(t => {
      const ms = n.tg[t.id];
      return `<span class="ms ${ms < 0 ? 'r' : ms < 400 ? 'g' : ms < 800 ? 'a' : 'r'}">${ms >= 0 ? ms : '✕'}</span>`;
    }).join('')}
    <span class="best">${n.best}</span></div>`).join('');

$('ships').addEventListener('click', e => {
  const row = e.target.closest('.ship');
  if (!row) return;
  const n = alive.find(x => x.id === +row.dataset.id);
  const pop = $('pop');
  pop.innerHTML = `<span class="x" onclick="this.parentElement.classList.remove('on')">✕</span>
    <h4>${n.cc || '——'} · ${n.name.slice(0, 24)}</h4>
    <div class="kv">
      <span>级别</span><b>${n.type.toUpperCase()}</b>
      <span>最快</span><b>${n.best} ms</b>
      ${targets.map(t => `<span>${t.name}</span><b>${n.tg[t.id] >= 0 ? n.tg[t.id] + ' ms' : '失联'}</b>`).join('')}
      <span>坐标</span><b>${n.srv}:${n.port}</b>
      <span>在轨</span><b>${n.streak} 轮${n.fav === 'locked' ? ' · 旗舰' : n.fav === 'active' ? ' · 收藏' : ''}</b>
    </div>`;
  pop.classList.add('on');
});
