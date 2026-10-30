/* subhub frontend — 原生 DOM + fetch，无框架 */
const q = (s, r = document) => r.querySelector(s);
const qa = (s, r = document) => [...r.querySelectorAll(s)];
const api = async (p, opt = {}) => {
  const r = await fetch('/api' + p, {
    headers: { 'Content-Type': 'application/json' }, ...opt,
    body: opt.body ? JSON.stringify(opt.body) : undefined,
  });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || r.statusText);
  return r.json();
};
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const flag = cc => (cc && cc.length === 2)
  ? String.fromCodePoint(...[...cc.toUpperCase()].map(c => 0x1F1E6 + c.charCodeAt(0) - 65)) : '🌐';
const delayCls = d => d <= 0 ? '' : d < 300 ? 'g' : d < 900 ? 'y' : 'r';
const ago = t => {
  if (!t) return '—';
  const s = Date.now() / 1000 - t;
  if (s < 60) return '刚刚';
  if (s < 3600) return Math.floor(s / 60) + ' 分钟前';
  if (s < 86400) return Math.floor(s / 3600) + ' 小时前';
  return Math.floor(s / 86400) + ' 天前';
};
function toast(msg, kind = 'ok') {
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.textContent = msg;
  q('#toasts').appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 260); }, 2600);
}
const copy = async t => {
  try { await navigator.clipboard.writeText(t); toast('已复制到剪贴板'); }
  catch { toast('复制失败', 'err'); }
};

let STATE = { page: 'overview' };
let pollTimer = null;

/* ================= 概览 ================= */
async function pageOverview() {
  const d = await api('/overview');
  const aliveRate = d.total ? Math.round(d.alive / d.total * 100) : 0;
  const maxCC = Math.max(1, ...d.countries.map(c => c.n));
  const runs = d.runs.slice().reverse();
  const maxLive = Math.max(1, ...runs.map(r => r.live_count));
  q('#main').innerHTML = `
  <div class="page">
    <div class="page-head">
      <div><h1>概览</h1><p>节点池实时水位 · 最近一轮 ${d.last_run ? ago(d.last_run.finished || d.last_run.started) : '尚未运行'}</p></div>
      <div style="display:flex;gap:8px">
        <button class="btn ghost sm" onclick="exportAs('clash')">↓ Clash</button>
        <button class="btn ghost sm" onclick="exportAs('base64')">↓ Base64</button>
      </div>
    </div>

    <div class="grid g4 stagger" style="margin-bottom:14px">
      <div class="card kpi"><div class="label">可用节点</div><div class="val em">${d.alive}</div>
        <div class="sub">存活率 ${aliveRate}% · 共 ${d.total}</div></div>
      <div class="card kpi"><div class="label">收藏锁定</div><div class="val am">${d.favorite}</div>
        <div class="sub">不参与自动淘汰</div></div>
      <div class="card kpi"><div class="label">平均延迟</div><div class="val cy">${d.avg_delay || '—'}<span style="font-size:14px;color:var(--tx3)"> ms</span></div>
        <div class="sub">仅统计存活节点</div></div>
      <div class="card kpi"><div class="label">僵死 / 拉黑</div><div class="val ro">${d.dead}<span style="font-size:16px;color:var(--tx3)"> / ${d.blocked}</span></div>
        <div class="sub">连续失败的会自动清理</div></div>
    </div>

    <div class="grid g2" style="margin-bottom:14px">
      <div class="card">
        <div style="font-size:11.5px;color:var(--tx3);margin-bottom:12px">地区分布</div>
        ${d.countries.length ? '<div class="bars">' + d.countries.map(c =>
          '<div class="bar"><span class="mono">' + (c.cc || 'XX') + '</span>' +
          '<span class="t"><i style="--w:' + Math.round(c.n / maxCC * 100) + '%"></i></span>' +
          '<span class="mono" style="text-align:right">' + c.n + '</span></div>').join('') + '</div>'
        : '<div class="empty"><div class="big">◌</div><p>还没有节点，点左下角「立即刷新」</p></div>'}
      </div>
      <div class="card">
        <div style="font-size:11.5px;color:var(--tx3);margin-bottom:12px">协议构成</div>
        <div class="bars">
          ${d.types.map(t => '<div class="bar"><span class="pill ' + t.type + '">' + t.type + '</span>' +
            '<span class="t"><i style="--w:' + Math.round(t.n / Math.max(1, ...d.types.map(x => x.n)) * 100) + '%"></i></span>' +
            '<span class="mono" style="text-align:right">' + t.n + '</span></div>').join('')
            || '<div class="empty"><p>暂无数据</p></div>'}
        </div>
      </div>
    </div>

    <div class="card">
      <div style="font-size:11.5px;color:var(--tx3);margin-bottom:14px">近 ${runs.length} 轮存活趋势</div>
      <div style="display:flex;align-items:flex-end;gap:6px;height:96px">
        ${runs.map(r => '<div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:6px" title="#' + r.id + '">' +
          '<div style="width:100%;max-width:38px;height:' + Math.max(3, r.live_count / maxLive * 76) + 'px;border-radius:5px 5px 2px 2px;' +
          'background:' + (r.status === 'done' ? 'linear-gradient(180deg,#22D3EE,#8B5CF6)' : '#FB7185') + ';' +
          'box-shadow:0 0 14px -4px rgba(139,92,246,.7);animation:rise .5s var(--ease) backwards"></div>' +
          '<span class="mono" style="font-size:10px;color:var(--tx3)">' + r.live_count + '</span></div>').join('')
          || '<div class="empty" style="height:96px"><p>暂无运行记录</p></div>'}
      </div>
    </div>
  </div>`;
}

/* ================= 节点池 ================= */
let NF = { only: 'alive', sort: 'delay', q: '', cc: '', type: '' };
async function pageNodes() {
  const d = await api('/nodes?only=' + NF.only + '&sort=' + NF.sort +
    '&q=' + encodeURIComponent(NF.q) + '&cc=' + NF.cc + '&type=' + NF.type + '&limit=400');
  q('#main').innerHTML = `
  <div class="page">
    <div class="page-head">
      <div><h1>节点池</h1><p>共 ${d.total} 个匹配 · 勾选后可批量操作</p></div>
    </div>
    <div class="toolbar">
      <div class="seg" id="seg-only">
        ${[['alive','可用'],['fav','收藏'],['dead','僵死'],['all','全部'],['blocked','拉黑']].map(x =>
          '<button data-v="' + x[0] + '" class="' + (NF.only === x[0] ? 'on' : '') + '">' + x[1] + '</button>').join('')}
      </div>
      <input type="search" id="nfq" placeholder="搜索名称 / IP / 备注 / 标签" value="${esc(NF.q)}" style="width:230px">
      <select id="nfsort" style="width:auto">
        ${[['delay','按延迟'],['name','按名称'],['recent','最近存活']].map(x =>
          '<option value="' + x[0] + '"' + (NF.sort === x[0] ? ' selected' : '') + '>' + x[1] + '</option>').join('')}
      </select>
      <span class="sp"></span>
      <span id="selinfo" style="font-size:12px;color:var(--tx3)"></span>
      <button class="btn sm" id="bulk-fav" disabled>★ 收藏</button>
      <button class="btn sm danger" id="bulk-block" disabled>⊘ 拉黑</button>
    </div>
    ${d.items.length ? '<div class="tablewrap"><table><thead><tr>' +
        '<th style="width:34px"><input type="checkbox" id="chkall"></th><th></th><th>名称</th><th>协议</th>' +
        '<th>地址</th><th>地区</th><th>延迟</th><th>状态</th><th>备注</th><th></th></tr></thead><tbody>' +
        d.items.map((n, i) => rowNode(n, i)).join('') + '</tbody></table></div>'
      : '<div class="card empty"><div class="big">◌</div><p>没有符合条件的节点</p></div>'}
  </div>`;
  bindNodes();
}
function rowNode(n, i) {
  const dead = n.dead_streak > 0;
  return `<tr class="row-in" style="animation-delay:${Math.min(i * 12, 300)}ms" data-fp="${n.fp}">
    <td><input type="checkbox" class="rowchk"></td>
    <td><span class="star ${n.favorite ? 'on' : ''}" data-act="fav" title="收藏（不受刷新影响）">★</span></td>
    <td><div class="cellname"><b title="${esc(n.name)}">${esc(n.name)}</b>
      ${n.favorite ? '<span class="pill fav">锁定</span>' : ''}
      ${n.alive_streak >= 3 && !n.favorite ? '<span class="pill ok">稳' + n.alive_streak + '轮</span>' : ''}</div></td>
    <td><span class="pill ${n.type}">${n.type}</span></td>
    <td class="mono" style="font-size:11.5px;color:var(--tx2)">${esc(n.server)}:${n.port}</td>
    <td class="mono">${flag(n.cc)} ${esc(n.cc || 'XX')}</td>
    <td><span class="delay ${delayCls(n.delay)}">${n.delay > 0 ? n.delay + ' ms' : '—'}</span></td>
    <td>${dead ? '<span class="pill dead">僵死×' + n.dead_streak + '</span>' : '<span class="pill ok">存活</span>'}</td>
    <td style="max-width:170px"><input type="text" class="note-in" value="${esc(n.note)}" placeholder="添加备注…"
      style="background:transparent;border:1px solid transparent;padding:4px 7px;font-size:12px"></td>
    <td><button class="btn sm ghost" data-act="del" style="padding:3px 8px">删除</button></td>
  </tr>`;
}
function bindNodes() {
  const upd = () => {
    const n = qa('.rowchk:checked').length;
    q('#selinfo').textContent = n ? '已选 ' + n + ' 个' : '';
    q('#bulk-fav').disabled = !n;
    q('#bulk-block').disabled = !n;
  };
  q('#seg-only').onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    NF.only = b.dataset.v;
    pageNodes();
  };
  q('#nfsort').onchange = e => { NF.sort = e.target.value; pageNodes(); };
  let t;
  q('#nfq').oninput = e => { clearTimeout(t); t = setTimeout(() => { NF.q = e.target.value; pageNodes(); }, 350); };
  const ca = q('#chkall');
  if (ca) ca.onchange = e => { qa('.rowchk').forEach(c => c.checked = e.target.checked); upd(); };
  qa('.rowchk').forEach(c => c.onchange = upd);
  qa('#main tbody tr').forEach(tr => {
    const fp = tr.dataset.fp;
    tr.querySelector('[data-act=fav]').onclick = async e => {
      const on = !e.target.classList.contains('on');
      e.target.classList.toggle('on', on);
      await api('/nodes/' + fp, { method: 'PATCH', body: { favorite: on } });
      toast(on ? '已收藏，刷新时不会被清除' : '已取消收藏');
      refreshBadges();
    };
    tr.querySelector('[data-act=del]').onclick = async () => {
      tr.style.transition = 'opacity .2s,transform .2s';
      tr.style.opacity = 0;
      tr.style.transform = 'translateX(-12px)';
      setTimeout(() => tr.remove(), 200);
      await api('/nodes/' + fp, { method: 'DELETE' });
      refreshBadges();
    };
    const ni = tr.querySelector('.note-in');
    ni.onchange = async () => { await api('/nodes/' + fp, { method: 'PATCH', body: { note: ni.value } }); toast('备注已保存'); };
    ni.onfocus = () => ni.style.borderColor = 'var(--line2)';
    ni.onblur = () => ni.style.borderColor = 'transparent';
  });
  const bulk = async action => {
    const fps = qa('.rowchk:checked').map(c => c.closest('tr').dataset.fp);
    await api('/nodes/bulk', { method: 'POST', body: { action, fps } });
    toast('已处理 ' + fps.length + ' 个节点');
    pageNodes();
    refreshBadges();
  };
  q('#bulk-fav').onclick = () => bulk('favorite');
  q('#bulk-block').onclick = () => bulk('block');
}

/* ================= 收藏库 ================= */
async function pageVault() {
  const d = await api('/nodes?only=fav&sort=delay&limit=400');
  const dead = d.items.filter(n => n.dead_streak > 0);
  q('#main').innerHTML = `
  <div class="page">
    <div class="page-head">
      <div><h1>收藏库</h1><p>这里的节点永不被自动清理，即使失效也保留，方便你追踪它什么时候掉线</p></div>
    </div>
    <div class="grid g4 stagger" style="margin-bottom:16px">
      <div class="card kpi"><div class="label">锁定节点</div><div class="val am">${d.total}</div><div class="sub">永久豁免淘汰</div></div>
      <div class="card kpi"><div class="label">当前可用</div><div class="val em">${d.total - dead.length}</div><div class="sub">最近一轮通过</div></div>
      <div class="card kpi"><div class="label">已失效</div><div class="val ro">${dead.length}</div><div class="sub">建议手动清理</div></div>
      <div class="card kpi"><div class="label">覆盖地区</div><div class="val cy">${new Set(d.items.map(n => n.cc)).size}</div><div class="sub">去重国家数</div></div>
    </div>
    ${d.items.length ? '<div class="tablewrap"><table><thead><tr><th></th><th>名称</th><th>协议</th>' +
        '<th>地址</th><th>地区</th><th>延迟</th><th>连续存活</th><th>最后可用</th><th>备注</th></tr></thead><tbody>' +
        d.items.map((n, i) => `<tr class="row-in" style="animation-delay:${Math.min(i * 14, 350)}ms" data-fp="${n.fp}">
        <td><span class="star on" data-act="fav">★</span></td>
        <td><div class="cellname"><b>${esc(n.name)}</b>${n.dead_streak ? '<span class="pill dead">僵死</span>' : ''}</div></td>
        <td><span class="pill ${n.type}">${n.type}</span></td>
        <td class="mono" style="font-size:11.5px;color:var(--tx2)">${esc(n.server)}:${n.port}</td>
        <td class="mono">${flag(n.cc)} ${esc(n.cc || 'XX')}</td>
        <td><span class="delay ${delayCls(n.delay)}">${n.delay > 0 ? n.delay + ' ms' : '—'}</span></td>
        <td class="mono" style="color:var(--emerald)">${n.alive_streak} 轮</td>
        <td style="color:var(--tx3);font-size:12px">${ago(n.last_alive)}</td>
        <td><input type="text" class="note-in" value="${esc(n.note)}" placeholder="备注…"
          style="background:transparent;border:1px solid transparent;padding:4px 7px;font-size:12px"></td>
      </tr>`).join('') + '</tbody></table></div>'
      : '<div class="card empty"><div class="big">★</div><p>还没有收藏节点，在节点池点星标即可锁定</p></div>'}
  </div>`;
  qa('#main [data-act=fav]').forEach(s => s.onclick = async () => {
    const tr = s.closest('tr');
    await api('/nodes/' + tr.dataset.fp, { method: 'PATCH', body: { favorite: false } });
    tr.style.opacity = 0;
    setTimeout(() => pageVault(), 180);
    refreshBadges();
    toast('已解除收藏');
  });
  qa('#main .note-in').forEach(ni => {
    ni.onchange = async () => {
      await api('/nodes/' + ni.closest('tr').dataset.fp, { method: 'PATCH', body: { note: ni.value } });
      toast('备注已保存');
    };
    ni.onfocus = () => ni.style.borderColor = 'var(--line2)';
    ni.onblur = () => ni.style.borderColor = 'transparent';
  });
}

/* ================= 来源 ================= */
async function pageSources() {
  const list = await api('/sources');
  const tg = list.filter(s => s.kind === 'tg');
  const fd = list.filter(s => s.kind === 'feed');
  q('#main').innerHTML = `
  <div class="page">
    <div class="page-head"><div><h1>来源</h1><p>开启的源会参与每轮采集 · TG 走公开预览页，无需登录</p></div>
      <button class="btn primary sm" onclick="addSource()">+ 添加来源</button></div>
    <div class="grid g2 stagger">
      <div class="card">
        <div style="font-size:11.5px;color:var(--tx3);margin-bottom:12px">TELEGRAM 频道 · ${tg.length}</div>
        <div style="display:flex;flex-direction:column;gap:2px">
        ${tg.map(s => '<div class="srcrow"><div class="switch ' + (s.enabled ? 'on' : '') + '" data-id="' + s.id + '"></div>' +
          '<span class="mono" style="flex:1;font-size:12.5px">@' + esc(s.name) + '</span>' +
          '<span class="mono" style="font-size:11px;color:var(--tx3)">' + (s.last_count || 0) + '</span>' +
          '<button class="copy" data-del="' + s.id + '">移除</button></div>').join('')}
        </div>
      </div>
      <div class="card">
        <div style="font-size:11.5px;color:var(--tx3);margin-bottom:12px">订阅源 · ${fd.length}</div>
        <div style="display:flex;flex-direction:column;gap:2px">
        ${fd.map(s => '<div class="srcrow"><div class="switch ' + (s.enabled ? 'on' : '') + '" data-id="' + s.id + '"></div>' +
          '<span style="flex:1;font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + esc(s.url) + '">' + esc(s.name) + '</span>' +
          '<span class="mono" style="font-size:11px;color:var(--tx3)">' + (s.last_count || 0) + '</span>' +
          '<button class="copy" data-del="' + s.id + '">移除</button></div>').join('')}
        </div>
      </div>
    </div>
  </div>`;
  qa('.switch').forEach(sw => sw.onclick = async () => {
    const on = !sw.classList.contains('on');
    sw.classList.toggle('on', on);
    await api('/sources/' + encodeURIComponent(sw.dataset.id), { method: 'PATCH', body: { enabled: on } });
    toast(on ? '已启用' : '已停用');
  });
  qa('[data-del]').forEach(b => b.onclick = async () => {
    await api('/sources/' + encodeURIComponent(b.dataset.del), { method: 'DELETE' });
    pageSources();
  });
}
function addSource() {
  const el = document.createElement('div');
  el.className = 'mask';
  el.innerHTML = `<div class="modal"><h3>添加来源</h3>
    <div class="field"><label>类型</label><select data-f="kind">
      <option value="tg">Telegram 频道（填频道名，不带 @）</option>
      <option value="feed">订阅链接</option></select></div>
    <div class="field"><label>名称 / 频道名</label><input type="text" data-f="name" placeholder="bpjzx2"></div>
    <div class="field"><label>订阅地址（仅订阅源需要）</label><input type="text" data-f="url" placeholder="https://..."></div>
    <div style="display:flex;gap:9px;justify-content:flex-end;margin-top:18px">
      <button class="btn ghost sm" data-close>取消</button>
      <button class="btn primary sm" data-save>添加</button></div></div>`;
  document.body.appendChild(el);
  el.querySelector('[data-close]').onclick = () => el.remove();
  el.querySelector('[data-save]').onclick = async () => {
    const kind = el.querySelector('[data-f=kind]').value;
    const name = el.querySelector('[data-f=name]').value.trim();
    const url = el.querySelector('[data-f=url]').value.trim();
    if (!name) return toast('请填写名称', 'err');
    await api('/sources', { method: 'POST', body: { kind, name, url, enabled: true } });
    el.remove();
    pageSources();
    toast('已添加');
  };
}

/* ================= 订阅链接 ================= */
async function pageTokens() {
  const list = await api('/tokens');
  q('#main').innerHTML = `
  <div class="page">
    <div class="page-head"><div><h1>订阅链接</h1><p>每个链接是一套独立过滤规则，复制到小火箭 / Clash 即可用</p></div>
      <button class="btn primary sm" onclick="addToken()">+ 新建订阅</button></div>
    ${list.length ? '<div class="grid g2 stagger">' + list.map(t => `
      <div class="card tkcard">
        <div class="top"><h4>${esc(t.name)}</h4>
          <div style="display:flex;gap:7px;align-items:center">
            <span class="pill ${t.enabled ? 'ok' : 'dead'}">${t.enabled ? '启用' : '停用'}</span>
            <div class="switch ${t.enabled ? 'on' : ''}" data-tid="${t.id}"></div></div></div>
        <div><span class="sublink" title="${location.origin}/sub/${t.slug}">${location.origin}/sub/${t.slug}</span>
          <button class="copy" data-cp="${location.origin}/sub/${t.slug}">复制</button></div>
        <div class="tkmeta">
          <span>格式 <b style="color:var(--tx)">${t.fmt}</b></span>
          <span>节点 <b style="color:var(--emerald)">${t.count}</b></span>
          <span>访问 <b style="color:var(--tx)">${t.hits}</b> 次</span>
          <span>${t.last_hit ? '最近 ' + ago(t.last_hit) : '尚未访问'}</span>
        </div>
        <div style="display:flex;gap:7px;margin-top:2px">
          <button class="btn sm ghost" data-edit="${t.id}">编辑规则</button>
          <button class="btn sm ghost" data-rot="${t.id}">重建链接</button>
          <button class="btn sm danger" data-dt="${t.id}">删除</button>
        </div>
      </div>`).join('') + '</div>'
      : '<div class="card empty"><div class="big">⌁</div><p>还没有订阅链接，点右上角新建一个</p></div>'}
  </div>`;
  qa('[data-cp]').forEach(b => b.onclick = () => copy(b.dataset.cp));
  qa('[data-tid]').forEach(sw => sw.onclick = async () => {
    const on = !sw.classList.contains('on');
    await api('/tokens/' + sw.dataset.tid, { method: 'PATCH', body: { enabled: on } });
    pageTokens();
  });
  qa('[data-rot]').forEach(b => b.onclick = async () => {
    await api('/tokens/' + b.dataset.rot, { method: 'PATCH', body: { rotate: true } });
    pageTokens();
    toast('链接已重建，旧链接立即失效');
  });
  qa('[data-dt]').forEach(b => b.onclick = async () => {
    await api('/tokens/' + b.dataset.dt, { method: 'DELETE' });
    pageTokens();
    toast('已删除');
  });
  qa('[data-edit]').forEach(b => b.onclick = () => tokenModal(list.find(x => x.id === b.dataset.edit)));
}
const addToken = () => tokenModal(null);
const editToken = t => tokenModal(t);
function tokenModal(t) {
  const el = document.createElement('div');
  el.className = 'mask';
  el.innerHTML = `<div class="modal"><h3>${t ? '编辑订阅规则' : '新建订阅'}</h3>
    <div class="field"><label>名称</label><input type="text" data-f="name" value="${esc(t ? t.name : '')}" placeholder="例如：手机 · 只用亚洲"></div>
    <div class="row2">
      <div class="field"><label>输出格式</label><select data-f="fmt">
        ${[['clash','Clash / Mihomo'],['base64','Base64 通用'],['txt','纯链接文本']].map(x =>
          '<option value="' + x[0] + '"' + (t && t.fmt === x[0] ? ' selected' : '') + '>' + x[1] + '</option>').join('')}
      </select></div>
      <div class="field"><label>排序</label><select data-f="sort">
        ${[['delay','按延迟'],['name','按名称'],['random','随机打散']].map(x =>
          '<option value="' + x[0] + '"' + (t && t.sort === x[0] ? ' selected' : '') + '>' + x[1] + '</option>').join('')}
      </select></div>
    </div>
    <div class="row2">
      <div class="field"><label>只保留这些地区（留空=全部）</label>
        <input type="text" data-f="ccs" value="${esc(t ? t.ccs : '')}" placeholder="US,JP,HK"></div>
      <div class="field"><label>排除地区</label>
        <input type="text" data-f="exclude" value="${esc(t ? t.exclude : '')}" placeholder="IR,RU"></div>
    </div>
    <div class="row2">
      <div class="field"><label>只保留协议（留空=全部）</label>
        <input type="text" data-f="types" value="${esc(t ? t.types : '')}" placeholder="vless,trojan"></div>
      <div class="field"><label>最多节点数（0=不限）</label>
        <input type="number" data-f="limit_n" value="${t ? t.limit_n : 0}"></div>
    </div>
    <div class="field" style="display:flex;align-items:center;gap:9px">
      <div class="switch ${!t || t.include_fav ? 'on' : ''}" data-f="include_fav"></div>
      <label style="margin:0;color:var(--tx2)">包含收藏节点（即使当前已失效）</label>
    </div>
    <div style="display:flex;gap:9px;justify-content:flex-end;margin-top:18px">
      <button class="btn ghost sm" data-close>取消</button>
      <button class="btn primary sm" data-save>${t ? '保存' : '创建'}</button></div></div>`;
  document.body.appendChild(el);
  const favSw = el.querySelector('[data-f=include_fav]');
  favSw.onclick = () => favSw.classList.toggle('on');
  el.querySelector('[data-close]').onclick = () => el.remove();
  el.querySelector('[data-save]').onclick = async () => {
    const g = k => el.querySelector('[data-f=' + k + ']').value.trim();
    const body = {
      name: g('name') || '未命名',
      fmt: g('fmt'),
      sort: g('sort'),
      ccs: g('ccs'),
      exclude: g('exclude'),
      types: g('types'),
      limit_n: +g('limit_n') || 0,
      include_fav: favSw.classList.contains('on'),
    };
    if (t) await api('/tokens/' + t.id, { method: 'PATCH', body });
    else await api('/tokens', { method: 'POST', body });
    el.remove();
    pageTokens();
    toast(t ? '已保存' : '已创建');
  };
}

/* ================= 运行记录 ================= */
async function pageRuns() {
  const list = await api('/runs?limit=40');
  q('#main').innerHTML = `
  <div class="page">
    <div class="page-head"><div><h1>运行记录</h1><p>每一轮的采集漏斗，点「日志」看完整过程</p></div>
      <button class="btn primary sm" onclick="doRun()">⟳ 立即运行一轮</button></div>
    <div class="tablewrap"><table>
      <thead><tr><th>#</th><th>开始</th><th>耗时</th><th>状态</th><th>原始</th><th>去重</th><th>TCP</th><th>入库</th><th></th></tr></thead>
      <tbody>${list.map((r, i) => `<tr class="row-in" style="animation-delay:${Math.min(i * 10, 240)}ms">
        <td class="mono" style="color:var(--tx3)">${r.id}</td>
        <td style="font-size:12px">${new Date(r.started * 1000).toLocaleString('zh-CN', { hour12: false })}</td>
        <td class="mono" style="font-size:12px;color:var(--tx2)">${r.finished ? Math.round(r.finished - r.started) + 's' : '进行中'}</td>
        <td><span class="pill ${r.status === 'done' ? 'ok' : r.status === 'failed' ? 'dead' : ''}">${r.status}</span></td>
        <td class="mono">${r.raw_count}</td><td class="mono">${r.uniq_count}</td>
        <td class="mono">${r.tcp_count}</td><td class="mono" style="color:var(--emerald)">${r.live_count}</td>
        <td><button class="copy" data-log="${r.id}">日志</button></td>
      </tr>`).join('') || '<tr><td colspan="9" style="text-align:center;color:var(--tx3);padding:40px">暂无记录</td></tr>'}</tbody>
    </table></div>
  </div>`;
  qa('[data-log]').forEach(b => b.onclick = async () => {
    const r = await api('/runs/' + b.dataset.log);
    const el = document.createElement('div');
    el.className = 'mask';
    el.innerHTML = '<div class="modal"><h3>运行 #' + r.id + ' 日志</h3>' +
      '<div class="console" style="height:420px">' + esc(r.log || '(空)') + '</div>' +
      '<div style="display:flex;justify-content:flex-end;margin-top:14px">' +
      '<button class="btn ghost sm" data-close>关闭</button></div></div>';
    document.body.appendChild(el);
    el.querySelector('[data-close]').onclick = () => el.remove();
    el.onclick = e => { if (e.target === el) el.remove(); };
  });
}

/* ================= 设置 ================= */
async function pageSettings() {
  const s = await api('/settings');
  const F = [
    ['max_candidates', '每轮最多测活候选数', '从去重后的全量里随机抽这么多个，越大越慢也越全'],
    ['tcp_timeout', 'TCP 超时（秒）', '第一层筛选，建议 2~3'],
    ['tcp_concurrency', 'TCP 并发', '100 一般够用'],
    ['test_concurrency', '延迟测试并发', 'mihomo 探测并发数'],
    ['max_delay', '延迟上限（ms）', '超过就丢弃，0 表示不限'],
    ['auto_vault_streak', '自动收藏阈值（轮）', '连续存活 N 轮自动转入收藏库，0 关闭'],
    ['dead_purge_streak', '自动清理阈值（轮）', '连续失败 N 轮且未收藏则删除，0 关闭'],
    ['tg_pages', '每频道抓取页数', '1 页约 20 条消息'],
    ['test_url', '延迟测试地址', '建议用 generate_204'],
    ['mihomo_binary', 'mihomo 可执行文件路径', '留空会自动从 PATH 查找'],
  ];
  q('#main').innerHTML = `
  <div class="page">
    <div class="page-head"><div><h1>设置</h1><p>修改后下一轮运行生效</p></div>
      <button class="btn primary sm" id="sav">保存</button></div>
    <div class="grid g2 stagger" style="max-width:980px">
      ${F.map(f => '<div class="card"><div class="field" style="margin:0"><label>' + f[1] + '</label>' +
        '<input type="text" data-k="' + f[0] + '" value="' + esc(s[f[0]] ?? '') + '">' +
        '<div style="font-size:11px;color:var(--tx3);margin-top:5px">' + f[2] + '</div></div></div>').join('')}
    </div>
  </div>`;
  q('#sav').onclick = async () => {
    const data = {};
    qa('[data-k]').forEach(i => data[i.dataset.k] = i.value);
    await api('/settings', { method: 'POST', body: { data } });
    toast('已保存');
  };
}

/* ================= 运行控制 ================= */
function exportAs(fmt) { window.open('/api/export?fmt=' + fmt, '_blank'); }
async function doRun() {
  try {
    await api('/run', { method: 'POST' });
    toast('已开始采集，进度见左下角', 'info');
    q('#btn-run').innerHTML = '<span class="spin"></span> 运行中';
    q('#btn-run').disabled = true;
    poll();
  } catch (e) { toast(String(e.message), 'err'); }
}
const STAGE = { init: '初始化', collect: '采集来源', parse: '解析去重', tcp: 'TCP 筛选', probe: '延迟测试', geo: '地理定位', save: '写入', done: '完成' };
function poll() {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(async () => {
    try {
      const st = await api('/run/status');
      if (st.running) {
        q('#dot').className = 'dot live';
        q('#health-txt').textContent = (STAGE[st.stage] || st.stage) + ' ' + Math.round(st.progress * 100) + '%';
        if (STATE.page === 'overview') renderRunbar(st);
        poll();
      } else {
        q('#dot').className = 'dot';
        q('#btn-run').innerHTML = '⟳ 立即刷新';
        q('#btn-run').disabled = false;
        const rb = q('#runbar');
        if (rb) rb.remove();
        if (st.stage === 'done') {
          q('#health-txt').textContent = '完成 · 入库 ' + st.live;
          toast('采集完成，入库 ' + st.live + ' 个可用节点');
          if (['overview', 'nodes', 'vault', 'runs'].includes(STATE.page)) go(STATE.page);
        } else {
          q('#health-txt').textContent = '空闲';
        }
        refreshBadges();
      }
    } catch (e) { pollTimer = setTimeout(poll, 3000); }
  }, 1200);
}
function renderRunbar(st) {
  let bar = q('#runbar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'runbar';
    bar.className = 'card';
    bar.style.marginBottom = '14px';
    bar.innerHTML = '<div style="display:flex;justify-content:space-between;margin-bottom:9px">' +
      '<span style="font-size:12px;color:var(--tx2)" id="rb-t"></span>' +
      '<span class="mono" id="rb-p" style="font-size:12px;color:var(--cyan)"></span></div>' +
      '<div class="prog"><i id="rb-i" style="width:0"></i></div>' +
      '<div class="console" style="margin-top:12px" id="rb-log"></div>';
    const page = q('#main .page');
    if (page) page.insertBefore(bar, page.children[1] || null);
  }
  const i = q('#rb-i'), p = q('#rb-p'), t = q('#rb-t'), lg = q('#rb-log');
  if (!i) return;
  i.style.width = st.progress * 100 + '%';
  p.textContent = Math.round(st.progress * 100) + '%';
  t.textContent = STAGE[st.stage] || st.stage;
  const lines = (st.log || '').split('\n').slice(-7).join('\n');
  if (lg.textContent !== lines) { lg.textContent = lines; lg.scrollTop = lg.scrollHeight; }
}
async function refreshBadges() {
  try {
    const d = await api('/overview');
    q('#b-nodes').textContent = d.alive;
    q('#b-fav').textContent = d.favorite;
  } catch (e) { }
}

/* ================= 路由 ================= */
const PAGES = {
  overview: pageOverview, nodes: pageNodes, vault: pageVault,
  sources: pageSources, tokens: pageTokens, runs: pageRuns, settings: pageSettings,
};
async function go(p) {
  STATE.page = p;
  qa('#nav button').forEach(b => b.classList.toggle('on', b.dataset.p === p));
  try { await PAGES[p](); }
  catch (e) { q('#main').innerHTML = '<div class="card empty"><div class="big">⚠</div><p>' + esc(e.message) + '</p></div>'; }
}
q('#nav').onclick = e => { const b = e.target.closest('button'); if (b) go(b.dataset.p); };
q('#btn-run').onclick = doRun;
go('overview');
refreshBadges();
poll();
