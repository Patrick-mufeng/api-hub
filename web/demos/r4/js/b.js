// B · 电路主板
const { targets, funnel, totals, alive, dead, fav, trend, events } = window.R4;
const NS = 'http://www.w3.org/2000/svg';
const $ = s => document.querySelector(s);
document.getElementById('gen').textContent =
  new Date(window.R4.generated * 1000).toLocaleString('zh-CN', { hour12: false });

// ---------- 板面拓扑 ----------
// 布局：左侧 3 列节点 IC，右侧 4 个目标芯片，铜走线连接
const W = 1200, H = 560;
const COLS = [
  { x: 60, items: alive.slice(0, 10) },
  { x: 300, items: alive.slice(10, 20) },
  { x: 540, items: alive.slice(20, 28) },
];
const CHIP_X = 900, CHIP_W = 220, CHIP_H = 78;
const chipY = i => 90 + i * 118;
const nodeY = (ci, i) => 60 + i * 50;
const byId = Object.fromEntries(alive.map(n => [n.id, n]));

function el(tag, attrs, parent) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
}

const svg = $('#board');
el('rect', { x: 0, y: 0, width: W, height: H, fill: 'none' }, svg);

// 角落丝印
el('text', { x: 22, y: 34, fill: '#3E5A4A', 'font-size': 10, 'font-family': 'JetBrains Mono', 'letter-spacing': 3 }, svg)
  .textContent = 'SUBHUB-ROUTING-04 · 1200x560 · FR4';

// 铜走线：每个节点 IC → 它连通的目标芯片
const traces = [];
COLS.forEach((col, ci) => {
  col.items.forEach((n, i) => {
    const y = nodeY(ci, i);
    targets.forEach(t => {
      const ms = n.tg[t.id];
      if (ms < 0 && Math.random() > .25) return; // 断路只画一部分，避免满屏红
      const cls = ms < 0 ? 'trace t-fail' : ms < 400 ? 'trace t-ok' : ms < 800 ? 'trace t-mid' : 'trace t-slow t-mid';
      const p = el('path', {
        class: cls + (ms < 800 && ms >= 0 ? '' : ''),
        d: `M ${col.x + 120} ${y} C ${col.x + 200} ${y}, ${CHIP_X - 160} ${chipY(targets.indexOf(t)) + CHIP_H / 2}, ${CHIP_X} ${chipY(targets.indexOf(t)) + CHIP_H / 2}`,
        'data-n': n.id,
      }, svg);
      if (ms >= 800) p.classList.add('t-mid');
      traces.push(p);
    });
  });
});

// 节点 IC
COLS.forEach((col, ci) => {
  col.items.forEach((n, i) => {
    const y = nodeY(ci, i);
    const g = el('g', { class: 'node-ic', 'data-n': n.id, transform: `translate(${col.x},${y - 16})` }, svg);
    el('rect', { x: 0, y: 0, width: 120, height: 32, rx: 3 }, g);
    // 引脚
    for (let k = 0; k < 4; k++) el('rect', { x: 120, y: 4 + k * 7, width: 8, height: 3, fill: '#8A5A30' }, g);
    for (let k = 0; k < 4; k++) el('rect', { x: -8, y: 4 + k * 7, width: 8, height: 3, fill: '#8A5A30' }, g);
    const led = n.best < 400 ? 'led-ok' : n.best < 800 ? 'led-mid' : 'led-fail';
    el('circle', { class: led, cx: 108, cy: 8, r: 3.5 }, g);
    const tx = el('text', { class: 'nm', x: 10, y: 14 }, g);
    tx.textContent = n.name.length > 13 ? n.name.slice(0, 12) + '…' : n.name;
    const tcc = el('text', { class: 'cc', x: 10, y: 26 }, g);
    tcc.textContent = `${n.cc || '——'} · ${n.type.toUpperCase()} · ${n.best}ms`;
  });
});

// 目标芯片
targets.forEach((t, i) => {
  const y = chipY(i);
  const g = el('g', { class: 'chip-target', transform: `translate(${CHIP_X},${y})` }, svg);
  el('rect', { class: 'body', x: 0, y: 0, width: CHIP_W, height: CHIP_H, rx: 6 }, g);
  for (let k = 0; k < 6; k++) el('circle', { class: 'pin', cx: 18 + k * 36, cy: 0, r: 3 }, g);
  for (let k = 0; k < 6; k++) el('circle', { class: 'pin', cx: 18 + k * 36, cy: CHIP_H, r: 3 }, g);
  const nm = el('text', { x: 16, y: 30 }, g); nm.textContent = t.name.toUpperCase();
  const cn = el('text', { class: 'cn', x: 16, y: 46 }, g); cn.textContent = 'TARGET CHIP · ' + new URL(t.url).hostname;
  const ok = alive.filter(n => n.tg[t.id] >= 0).length;
  const pc = alive.length ? Math.round(ok / alive.length * 1000) / 10 : 0;
  const rt = el('text', { class: 'rate', x: 16, y: 66 }, g); rt.textContent = `${pc}% 负载`;
});

// 交互：悬停 IC → 点亮它的走线；点击 → 规格书
svg.addEventListener('mouseover', e => {
  const g = e.target.closest('.node-ic');
  if (!g) return;
  traces.forEach(p => p.classList.toggle('hot', p.dataset.n === g.dataset.n));
});
svg.addEventListener('mouseleave', () => traces.forEach(p => p.classList.remove('hot')));
svg.addEventListener('click', e => {
  const g = e.target.closest('.node-ic');
  if (!g) return;
  showSpec(byId[g.dataset.n]);
});

function showSpec(n) {
  const sp = $('#spec');
  sp.innerHTML = `<span class="x" onclick="this.parentElement.classList.remove('on')">✕</span>
    <h4>${n.cc || '——'} · ${n.name}</h4>
    <div class="kv">
      <span>元件编号</span><b>U${String(n.id).padStart(4, '0')}</b>
      <span>封装</span><b>${n.type.toUpperCase()}</b>
      <span>端口</span><b>${n.srv}:${n.port}</b>
      ${targets.map(t => `<span>${t.name}</span><b>${n.tg[t.id] >= 0 ? n.tg[t.id] + ' ms' : '断路'}</b>`).join('')}
      <span>连续可用</span><b>${n.streak} 轮${n.fav === 'locked' ? ' · 手动锁定' : n.fav === 'active' ? ' · 已入收藏' : ''}</b>
    </div>`;
  sp.classList.add('on');
}

// ---------- 自检 ----------
document.getElementById('diag').innerHTML = [
  ['POWER · 采集', funnel.raw.toLocaleString() + ' 条'],
  ['DEDUP · 去重', funnel.uniq.toLocaleString() + ' 个'],
  ['PRESCREEN · 预筛', funnel.prescreen.toLocaleString() + ' 通过'],
  ['ROUTE TEST · 实测', funnel.tested.toLocaleString() + ' 完成'],
  ['LIVE · 可用', funnel.usable + ' 个', funnel.usable > 0],
].map(([lb, vl, ok]) => `<div class="drow">
  <span class="st ${ok === false ? 'off' : 'on'}"></span>
  <span class="lb">${lb}</span><span class="vl">${vl}</span></div>`).join('');

// ---------- 通道负载 ----------
document.getElementById('load').innerHTML = targets.map(t => {
  const ok = alive.filter(n => n.tg[t.id] >= 0).length;
  const pc = alive.length ? Math.round(ok / alive.length * 1000) / 10 : 0;
  return `<div class="lrow"><span>${t.name}</span>
    <span class="tr"><i style="width:${pc}%"></i></span>
    <span class="pc">${pc}%</span></div>`;
}).join('');

// ---------- BOM ----------
document.querySelector('[data-v="bom"]').addEventListener('click', e => {
  if (e.target.tagName !== 'A') return;
  e.preventDefault();
});
$('#bom').innerHTML = `<tr><th>REF</th><th>地区</th><th>元件</th>${targets.map(t => `<th>${t.name}</th>`).join('')}<th>最佳</th></tr>` +
  alive.map((n, i) => `<tr data-n="${n.id}">
    <td class="ref">U${String(n.id).padStart(4, '0')}</td><td>${n.cc || '——'}</td>
    <td>${n.name.slice(0, 24)}</td>
    ${targets.map(t => {
      const ms = n.tg[t.id];
      const cls = ms < 0 ? 'bad' : ms < 400 ? 'ok' : ms < 800 ? 'mid' : 'bad';
      return `<td><span class="ms ${cls}">${ms >= 0 ? ms : '✕'}</span></td>`;
    }).join('')}
    <td class="ref">${n.best}ms</td></tr>`).join('');
$('#bom').addEventListener('click', e => {
  const tr = e.target.closest('tr[data-n]');
  if (tr) showSpec(byId[tr.dataset.n]);
});

// 视图切换
document.querySelectorAll('.silkscreen nav a').forEach(a => a.addEventListener('click', e => {
  e.preventDefault();
  document.querySelectorAll('.silkscreen nav a').forEach(x => x.classList.toggle('on', x === a));
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('on', v.dataset.v === a.dataset.v));
}));
