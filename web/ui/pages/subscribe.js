// ============ 订阅（首页）：选客户端 → 选一份 → 扫码或复制导入 ============
// 这是整个工具的出口：用户来这里是为了把节点装进自己的客户端。
// 所以页面按三步走，不按数据分区；右边直接回答「装进去之后我能拿到什么」。
import { h, put, api, fmtNum, fmtMs, fmtTime, fmtDur, flagImg, svg, debounce, targetIcon } from '../core.js';
import * as store from '../store.js';
import { toast, seg, select, switchEl, drawer, empty, kpi, hero, ring, skeleton, codebox, confirmDlg } from '../kit.js';
import { hbar } from '../charts.js';

export const title = '订阅';
export const sub = '选好客户端，扫码或复制链接，装进你的 app';

const KIND = {
  realtime: { name: '实时订阅', desc: '这一轮测出来能用的全部节点。数量多，每一轮测试后跟着变。' },
  vault: { name: '收藏订阅', desc: '连续几轮都稳定的节点。少而稳，适合长期挂着不用管。' },
};
const PLATFORMS = [['ios', 'iPhone / iPad'], ['android', 'Android'], ['desktop', '电脑'], ['any', '通用']];
// 客户端目录：每个客户端吃哪种输出格式，沿用后端 subs.FORMAT_CLIENTS 的既有对应关系。
// [标识, 显示名, 所在平台, 格式键]
const CLIENTS = [
  ['shadowrocket', 'Shadowrocket', 'ios', 'shadowrocket'],
  ['stash', 'Stash', 'ios', 'shadowrocket'],
  ['quantumult', 'Quantumult X', 'ios', 'quantumult'],
  ['surge', 'Surge', 'ios', 'surge'],
  ['loon', 'Loon', 'ios', 'loon'],
  ['singbox-ios', 'sing-box', 'ios', 'singbox'],
  ['hiddify-ios', 'Hiddify', 'ios', 'singbox'],
  ['karing-ios', 'Karing', 'ios', 'singbox'],
  ['v2rayng', 'v2rayNG', 'android', 'v2ray'],
  ['nekobox', 'NekoBox', 'android', 'v2ray'],
  ['flclash', 'FlClash', 'android', 'clash-meta'],
  ['cfa', 'Clash Meta for Android', 'android', 'clash-meta'],
  ['singbox-android', 'sing-box', 'android', 'singbox'],
  ['hiddify-android', 'Hiddify', 'android', 'singbox'],
  ['karing-android', 'Karing', 'android', 'singbox'],
  ['verge', 'Clash Verge / Verge Rev', 'desktop', 'clash-meta'],
  ['mihomo', 'Clash Meta 内核（mihomo）', 'desktop', 'clash-meta'],
  ['cfw', 'Clash for Windows / 老版 Clash', 'desktop', 'clash'],
  ['v2rayn', 'v2rayN', 'desktop', 'v2ray'],
  ['nekoray', 'NekoBox / NekoRay', 'desktop', 'v2ray'],
  ['v2raya', 'v2rayA', 'desktop', 'v2ray'],
  ['singbox-desktop', 'sing-box', 'desktop', 'singbox'],
  ['hiddify-desktop', 'Hiddify', 'desktop', 'singbox'],
  ['karing-desktop', 'Karing', 'desktop', 'singbox'],
  ['base64', '通用 base64 订阅链接', 'any', 'v2ray'],
  ['raw', '明文分享链接（方便逐条复制）', 'any', 'v2ray-raw'],
  ['trojan', 'Trojan-Go', 'any', 'trojan'],
];
const DEFAULT_CLIENT = { ios: 'shadowrocket', android: 'v2rayng', desktop: 'verge', any: 'base64' };
const FMT_LABEL = {
  clash: 'Clash YAML', 'clash-meta': 'Clash Meta YAML', v2ray: 'base64 订阅', 'v2ray-raw': '明文链接',
  singbox: 'sing-box JSON', surge: 'Surge 配置', quantumult: 'Quantumult X 配置', loon: 'Loon 配置',
  shadowrocket: 'base64 订阅', trojan: '分享链接',
};
// 导入方法只写对各客户端都成立的做法，不编造具体按钮位置
const HOWTO = {
  mobile: ['用 {c} 里的「扫一扫」对着二维码扫；扫不出来就复制上面的链接。',
    '在 {c} 里选「添加订阅」或「从 URL 导入」，粘贴链接并确定。',
    '选中这份订阅就能连了。每一轮测试后节点会自动更新，不用再手动换。'],
  desktop: ['复制上面的链接。',
    '打开 {c}，在「订阅」或「配置」页粘贴链接，点导入。',
    '选中这份订阅就能连了。每一轮测试后节点会自动更新，不用再手动换。'],
  any: ['复制上面的链接。', '在客户端里选「从 URL 订阅」，粘贴链接并确定。',
    '每一轮测试后节点会自动更新，不用再手动换。'],
};
const FILTER_LABEL = {
  max_latency: (v) => `延迟不超过 ${fmtNum(v)}ms`, limit: (v) => `最多 ${fmtNum(v)} 个`,
  only_fav: () => '只发收藏节点', countries: (v) => `只要 ${v.join(' / ')}`, types: (v) => `${v.join(' / ')}`,
  include: (v) => `名称包含「${v}」`, exclude: (v) => `名称排除「${v}」`,
};

const guessPlatform = () => (/Android/i.test(navigator.userAgent) ? 'android' : /iPhone|iPad|iPod/i.test(navigator.userAgent) ? 'ios' : 'desktop');
const isLoopback = (host) => host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1';
const linkOf = (root, s, fmt) => `${root}/sub/${s.token}${fmt && fmt !== s.format ? `?fmt=${fmt}` : ''}`;

export async function render(host, ctx) {
  host.append(skeleton([[12, 128]], [[7, 420], [5, 420]]));
  let subsD, ov, net;
  try {
    [subsD, ov, net] = await Promise.all([
      api('/api/subs'), api('/api/overview'), api('/api/net/addrs').catch(() => null)]);
  } catch (e) { host.replaceChildren(empty({ icon: 'alert', title: '订阅信息加载失败', hint: e.message })); return; }
  if (ctx.dead) return;
  const subs = subsD.subs || [];
  const known = new Set((subsD.formats || []).map((f) => f.key));

  const state = { platform: guessPlatform(), client: DEFAULT_CLIENT[guessPlatform()], kind: 'realtime', root: '' };
  const sub = () => subs.find((s) => s.kind === state.kind) || subs[0];

  /* ---------------- 地址：手机扫码要用局域网 IP，不能是 127.0.0.1 ---------------- */
  const bases = [];
  if (!isLoopback(location.hostname)) bases.push({ label: `${location.hostname}（当前访问地址）`, url: location.origin });
  for (const a of (net && net.addrs) || []) {
    if (!bases.some((b) => b.url === a.url)) bases.push({ label: `${a.ip}（局域网）`, url: a.url });
  }
  if (!bases.length) bases.push({ label: `${location.host}（仅本机）`, url: location.origin });
  state.root = bases[0].url;

  /* ---------------- 顶部：三个指标 + 一张强调卡，先看现在的状态 ---------------- */
  const kAlive = kpi({ label: '可用节点', icon: 'nodes', tone: 'accent', unit: '个' });
  const kFull = kpi({ label: '全部目标都通', icon: 'check', tone: 'ok', unit: '个', sub: '自动收藏看的口径' });
  const kVault = kpi({ label: '收藏库', icon: 'vault', tone: 'violet', unit: '个' });
  const heroRing = ring();
  const heroCard = hero({
    label: '现在没有在测试', icon: 'runs', ringEl: heroRing.root,
    go: h('a', { class: 'hero-go', href: '#/runs', 'aria-label': '查看运行', title: '查看运行', html: svg('arrow', 15) }),
  });
  // 距下一轮还有多久：数字和单位拆开，数字做大
  const countdown = (sec) => {
    if (!sec || sec <= 0) return [h('b', {}, '未排期'), h('span', { class: 'of' }, '不会自动测试')];
    if (sec < 60) return [h('b', {}, Math.round(sec)), h('span', { class: 'of' }, '秒后自动测试')];
    if (sec < 3600) return [h('b', {}, Math.round(sec / 60)), h('span', { class: 'of' }, '分钟后自动测试')];
    return [h('b', {}, Math.floor(sec / 3600)), h('span', { class: 'of' }, `小时 ${Math.round((sec % 3600) / 60)} 分后自动测试`)];
  };
  function paintTop(st = store.state.st) {
    const running = !!st.running;
    const last = ov.last_round || {};
    kAlive.set(st.alive ?? ov.kpi.alive, last.finished ? `上一轮 ${fmtTime(last.finished)} 测出` : '还没跑过测试');
    kFull.set(st.alive != null && st.alive !== ov.kpi.alive ? null : ov.full_ok);
    kVault.set(ov.kpi.vault, ov.kpi.locked
      ? ['手动锁定 ', h('b', {}, fmtNum(ov.kpi.locked)), ' 个']
      : '连续几轮都稳定的节点');
    if (running) {
      const pct = Math.round((st.progress || 0) * 100);
      heroCard.setLabel(`第 ${fmtNum(st.round_id)} 轮 · ${st.stage_label || '进行中'}`);
      put(heroCard.val, h('b', {}, pct), h('span', { class: 'of' }, '%'));
      put(heroCard.foot,
        st.eta ? h('span', {}, '预计还要 ', h('b', {}, fmtDur(st.eta))) : null,
        st.total ? h('span', {}, '已测 ', h('b', {}, `${fmtNum(st.done)} / ${fmtNum(st.total)}`)) : null);
      heroRing.root.hidden = false;
      heroRing.set(st.progress, `${pct}%`, '完成');
    } else {
      heroCard.setLabel('现在没有在测试');
      put(heroCard.val, ...countdown(st.next_run_in));
      put(heroCard.foot,
        last.finished ? h('span', {}, `上一轮 ${fmtTime(last.finished)} 完成`) : h('span', {}, '还没跑过测试'),
        last.finished ? h('span', {}, '用时 ', h('b', {}, fmtDur(last.duration))) : null);
      heroRing.root.hidden = true;
    }
  }
  paintTop();
  ctx.on('status', (st) => paintTop(st));

  /* ---------------- 可用节点能上哪些站：选订阅之前先知道够不够自己的用 ---------------- */
  const siteSub = h('div', { class: 'card-sub block' });
  const siteBody = h('div', { class: 'hbars' });
  const siteCard = h('section', { class: 'card sub-sites', 'aria-label': '可用节点能连上哪些站点' },
    h('div', { class: 'card-hd' },
      h('div', { class: 'grow' }, h('h2', { class: 'card-title' }, '可用节点能上哪些站'), siteSub),
      h('a', { class: 'btn ghost', href: '#/runs' }, '看每一轮')),
    h('div', { class: 'card-bd' }, siteBody));
  // 口径是「同一批可用节点里能连上它的有多少」，站点之间可以直接比
  function paintSites() {
    const alive = ov.kpi.alive || 0;
    siteSub.textContent = `${fmtNum(alive)} 个可用节点里，能连上各站点的比例`;
    put(siteBody, ...(ov.targets || []).map((t) => h('div', { class: 'hbar-row' },
      h('div', { class: 'hbar-name' }, h('b', { class: 'site-name' }, targetIcon(t.url, 16), t.name,
        t.enabled ? null : h('span', { class: 'tag' }, '已停用'))),
      hbar(t.alive_ok || 0, t.alive_n || alive || 1),
      h('span', { class: 'hbar-val' }, t.alive_rate == null ? '—' : `${Math.round(t.alive_rate)}%`))));
  }
  paintSites();

  /* ---------------- 第 1 步：选客户端 ---------------- */
  const chipsBox = h('div', { class: 'chips clients', role: 'radiogroup', 'aria-label': '客户端' });
  const search = h('input', { class: 'input', placeholder: '搜索客户端', 'aria-label': '搜索客户端', autocomplete: 'off' });
  const platformSeg = seg(PLATFORMS, { value: state.platform, label: '客户端平台',
    onChange: (v) => {
      state.platform = v;
      search.value = '';
      if (!CLIENTS.find((c) => c[0] === state.client)[2].includes(v)) pick(DEFAULT_CLIENT[v], false);
      paintChips();
    } });
  function paintChips() {
    const q = search.value.trim().toLowerCase();
    const list = CLIENTS.filter((c) => known.has(c[3]) && (q ? c[1].toLowerCase().includes(q) : c[2].includes(state.platform)));
    put(chipsBox, ...list.map(([id, name, , fmt]) => h('button', {
      type: 'button', role: 'radio', class: `chip${state.client === id ? ' on' : ''}`, 'aria-checked': state.client === id,
      title: `${FMT_LABEL[fmt]}`, onclick: () => pick(id, true),
    }, name)));
    if (!list.length) chipsBox.append(h('span', { class: 'small muted', style: { padding: '4px' } }, '没有匹配的客户端'));
  }
  search.addEventListener('input', debounce(paintChips, 120));
  function pick(id, focus) {
    state.client = id;
    paintChips();
    paintImport();
    if (focus) importCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  /* ---------------- 第 2 步：选哪一份 ---------------- */
  const picks = h('div', { class: 'picks', role: 'radiogroup', 'aria-label': '订阅类型' });
  function paintPicks() {
    put(picks, ...subs.map((s) => {
      const on = s.kind === state.kind;
      const emptyNow = !s.count;
      return h('label', { class: `pick${on ? ' on' : ''}${emptyNow ? ' zero' : ''}` },
        h('input', { type: 'radio', name: 'sub-kind', checked: on, onclick: () => { if (state.kind !== s.kind) { state.kind = s.kind; paintPicks(); paintImport(); loadInside(); } } }),
        h('b', {}, KIND[s.kind].name, h('em', {}, fmtNum(s.count)), '个'),
        h('span', {}, KIND[s.kind].desc, emptyNow && s.kind === 'vault' ? ' 现在还是空的，可以先导进去，有了节点会自动出现。' : ''));
    }));
  }
  paintPicks();

  /* ---------------- 第 3 步：扫码或复制 ---------------- */
  const qrBox = h('div', { class: 'qr-frame', style: { width: '168px', height: '168px' } }, h('span', { class: 'spin' }));
  const link = codebox('');
  const fmtTag = h('span', { class: 'tag accent' });
  const importTitle = h('h2', { class: 'card-title' });
  const baseSel = h('span', { class: 'row' });
  const how = h('ol', { class: 'how' });
  const notes = h('div', { class: 'stack', style: { marginTop: 'calc(var(--sp-4) * -1 + 8px)' } });
  const importCard = h('section', { class: 'card sub-import', 'aria-label': '导入' },
    h('div', { class: 'card-hd import-hd' }, h('span', { class: 'step-no' }, '3'), importTitle, fmtTag),
    h('div', { class: 'import-bd' },
      qrBox,
      h('div', { class: 'import-main' }, link, h('div', { class: 'row wrap' }, h('span', { class: 'xsmall muted' }, '地址'), baseSel), how, notes)),
    h('div', { class: 'import-foot' },
      h('details', {},
        h('summary', {}, '链接泄露了？', h('span', { html: svg('down', 12) })),
        h('div', { class: 'row wrap' },
          h('span', { class: 'hint' }, '重建后旧链接立即失效，所有设备都要换成新链接。'),
          h('button', { class: 'btn sm danger', onclick: async (e) => {
            e.currentTarget.closest('details').open = false;
            const s = sub();
            if (!(await confirmDlg(`重建${KIND[s.kind].name}的链接`, '旧链接立即失效，已经导入的客户端需要换成新链接。', '重建链接', true))) return;
            try {
              const r = await api(`/api/subs/${s.kind}/retoken`, { method: 'POST' });
              s.token = r.token;
              toast('已重建链接，记得在客户端里换上新的', 'warn', 4200);
              paintImport();
            } catch (err) { toast(err.message, 'err'); }
          } }, '重建链接')))));
  // 地址选项：多个可选时才给下拉
  put(baseSel, bases.length > 1
    ? select(bases.map((b) => [b.url, b.label]), { value: state.root, onChange: (v) => { state.root = v; paintImport(); } })
    : h('span', { class: 'small muted' }, bases[0].label));

  let qrSeq = 0;
  async function paintImport() {
    const s = sub();
    const c = CLIENTS.find((x) => x[0] === state.client) || CLIENTS[0];
    const url = linkOf(state.root, s, c[3]);
    importTitle.textContent = `导入到 ${c[1]}`;
    fmtTag.textContent = FMT_LABEL[c[3]] || c[3];
    link.set(url);
    const platform = c[2].includes('ios') || c[2].includes('android') ? 'mobile' : c[2].includes('desktop') ? 'desktop' : 'any';
    put(how, ...HOWTO[platform].map((t) => h('li', {}, t.replace('{c}', c[1]))));
    put(notes,
      net && net.lan_enabled === false && platform === 'mobile'
        ? h('div', { class: 'note danger' }, '服务现在只监听本机（127.0.0.1），手机连不上。把环境变量 APIHUB_HOST 设成 0.0.0.0 再重启服务。')
        : platform === 'mobile'
        ? h('div', { class: 'note' }, `手机要和这台电脑连同一个 Wi-Fi，用的是 ${state.root.replace(/^https?:\/\//, '')} 这个地址。`)
        : null,
      s.kind === 'vault' && !s.count
        ? h('div', { class: 'note warn' }, '这份订阅现在是空的。可以先导进去，等有节点进了收藏库会自动出现。')
        : null);
    // 二维码要服务端生成，换客户端或地址后重取；丢掉过期的响应
    const my = ++qrSeq;
    put(qrBox, h('span', { class: 'spin' }));
    try {
      const r = await api(`/api/subs/${s.kind}/qr?scale=6&base=${encodeURIComponent(state.root)}&fmt=${encodeURIComponent(c[3])}`);
      if (my !== qrSeq) return;
      put(qrBox, h('div', { html: r.svg, style: { width: '100%', height: '100%' }, title: r.url }));
    } catch (e) {
      if (my === qrSeq) put(qrBox, h('div', { class: 'empty sm' }, h('div', { class: 'empty-hint' }, `二维码生成失败：${e.message}`)));
    }
  }
  paintChips();
  paintImport();

  /* ---------------- 这份订阅里现在有什么 ---------------- */
  const insideTitle = h('h2', { class: 'card-title' }, '这条订阅里现在有什么');
  const insideBody = h('div', { class: 'inside-bd' });
  const insideCard = h('section', { class: 'card sub-inside', 'aria-label': '订阅内容' },
    h('div', { class: 'card-hd' }, h('div', { class: 'grow' }, insideTitle), h('button', {
      class: 'btn', onclick: () => openFilter(), html: `${svg('filter', 14)}<span>筛选</span>` })),
    insideBody);
  let preview = null;
  async function loadInside() {
    insideTitle.textContent = `${KIND[state.kind].name}里现在有什么`;
    insideBody.setAttribute('aria-busy', 'true');
    try {
      const p = await api(`/api/subs/${state.kind}/preview`);
      if (ctx.dead) return;
      preview = p;
      paintInside();
    } catch (e) { put(insideBody, h('p', { class: 'hint' }, `读取失败：${e.message}`)); }
    insideBody.removeAttribute('aria-busy');
  }
  function paintInside() {
    const p = preview, updated = (ov.last_round || {}).finished;
    const flt = p.filters || {};
    const active = Object.entries(flt).filter(([k, v]) => v !== '' && v != null && !(Array.isArray(v) && !v.length) && FILTER_LABEL[k]);
    put(insideBody,
      h('div', { class: 'big' }, h('b', {}, fmtNum(p.count)), h('span', {}, '个节点'), h('span', {}, updated ? `${fmtTime(updated)} 更新` : '')),
      p.count
        ? h('div', {},
          h('div', { class: 'inside-lab' }, '地区'),
          h('div', { class: 'chips' }, ...p.countries.map(([cc, n]) => h('span', { class: 'chip sm static' }, flagImg(cc, 11), cc, h('span', { class: 'muted num' }, fmtNum(n)))),
            p.countries.length < p.cc_all.length ? h('span', { class: 'chip sm static muted' }, `还有 ${p.cc_all.length - p.countries.length} 个地区`) : null),
          h('div', { class: 'inside-lab', style: { marginTop: '14px' } }, '协议'),
          h('div', { class: 'chips' }, ...p.types.map(([t, n]) => h('span', { class: 'chip sm static' }, h('span', { class: 'mono' }, t), h('span', { class: 'muted num' }, fmtNum(n))))),
          h('div', { class: 'inside-lab', style: { marginTop: '14px' } }, '延迟'),
          h('div', { class: 'row wrap small muted' },
            h('span', {}, '最快 ', h('b', { class: 'num', style: { color: 'var(--ink)' } }, fmtMs(Math.round(p.lat.min)), 'ms')),
            h('span', {}, '中位 ', h('b', { class: 'num', style: { color: 'var(--ink)' } }, fmtMs(Math.round(p.lat.mid)), 'ms')),
            h('span', {}, '最慢 ', h('b', { class: 'num', style: { color: 'var(--ink)' } }, fmtMs(Math.round(p.lat.max)), 'ms'))),
          h('div', { class: 'inside-lab', style: { marginTop: '14px' } }, '最快的几个'),
          h('div', { class: 'fastest' }, ...p.fastest.map((n) => h('a', { href: '#/nodes', title: '到节点页看全部' },
            h('span', { class: 'flag' }, flagImg(n.cc, 12)), h('span', { class: 'nm' }, n.name), latOf(n.lat)))))
        : empty({ small: true, icon: 'sub', title: '这份订阅现在是空的',
          hint: state.kind === 'vault' ? '节点要连续几轮都达标才会进收藏库。进来的会自动出现在这里。' : '这一轮没有测出可用节点。等下一轮，或者在顶上点「立即测试」。' }),
      active.length
        ? h('div', {}, h('div', { class: 'inside-lab' }, '生效的筛选'),
          h('div', { class: 'chips' }, ...active.map(([k, v]) => h('button', {
            class: 'chip sm', title: '点一下去掉这个条件', onclick: () => saveFilter({ ...flt, [k]: Array.isArray(flt[k]) ? [] : '' }),
          }, FILTER_LABEL[k](v), h('span', { class: 'x', html: svg('close', 11) })))))
        : null);
  }
  const latOf = (ms) => h('span', { class: `lat ${ms < 400 ? 'fast' : ms < 800 ? 'mid' : ms < 1500 ? 'slow' : 'bad'}` }, fmtMs(ms));

  /* ---------------- 筛选：边改边看会发出多少个 ---------------- */
  const clean = (d) => {
    const out = {};
    for (const [k, v] of Object.entries(d)) {
      if (v === '' || v == null || v === false) continue;
      if (Array.isArray(v)) { if (v.length) out[k] = v; continue; }
      out[k] = (k === 'max_latency' || k === 'limit') ? Number(v) : v;
    }
    return out;
  };
  async function saveFilter(flt) {
    const s = sub();
    try {
      await api(`/api/subs/${s.kind}`, { method: 'POST', body: { format: s.format, filters: flt } });
      store.refresh(100);
      loadInside();
    } catch (e) { toast(e.message, 'err'); }
  }
  function openFilter() {
    const s = sub();
    let live = preview, draft = JSON.parse(JSON.stringify(s.filters || {}));
    drawer(`筛选${KIND[s.kind].name}发出的节点`, (body, close) => {
      const count = h('div', { class: 'note' }, '正在计算…');
      const ccBox = h('div', { class: 'chips' });
      const typeBox = h('div', { class: 'chips' });
      const save = h('button', { class: 'btn primary', onclick: async () => { await saveFilter(clean(draft)); close(); toast('筛选已保存，客户端下次拉取就生效', 'ok'); } }, '保存');
      const favSwitch = switchEl(!!draft.only_fav, (v) => { draft.only_fav = v; recalc(); }, '只发收藏节点');
      const field = (lab, key, ph, type = 'text') => h('label', { class: 'field' }, h('span', { class: 'lab' }, lab),
        h('input', { class: `input${type === 'number' ? ' num' : ' mono'}`, type, placeholder: ph, value: draft[key] ?? '',
          oninput: (e) => { draft[key] = e.target.value; recalc(); } }));
      const toggle = (box, key, val) => {
        draft[key] = draft[key] || [];
        draft[key] = draft[key].includes(val) ? draft[key].filter((x) => x !== val) : [...draft[key], val];
        recalc(); paint();
      };
      const paint = () => {
        put(ccBox, ...(live ? live.cc_all : []).map(([cc, n]) => h('button', {
          class: `chip${(draft.countries || []).includes(cc) ? ' on' : ''}`, onclick: () => toggle(ccBox, 'countries', cc),
        }, flagImg(cc, 12), cc, h('span', { class: 'muted num' }, n))));
        put(typeBox, ...(live ? live.types_all : []).map(([t, n]) => h('button', {
          class: `chip${(draft.types || []).includes(t) ? ' on' : ''}`, onclick: () => toggle(typeBox, 'types', t),
        }, h('span', { class: 'mono' }, t), h('span', { class: 'muted num' }, n))));
      };
      const bad = (key) => { try { if (draft[key]) new RegExp(draft[key], 'i'); return false; } catch { return true; } };
      const recalc = debounce(async () => {
        if (bad('include') || bad('exclude')) { put(count, h('span', { class: 'danger-txt' }, '「名称包含 / 排除」里写的不是合法的正则表达式')); return; }
        try {
          const p = await api(`/api/subs/${s.kind}/preview?filters=${encodeURIComponent(JSON.stringify(clean(draft)))}`);
          live = p; paint();
          put(count, `按现在的条件会发出 `, h('b', { class: 'num' }, fmtNum(p.count)), ` 个（一共 ${fmtNum(p.pool)} 个可选）`);
        } catch (e) { put(count, e.message); }
      }, 250);
      body.append(
        h('div', { class: 'dsec' },
          count,
          h('div', { class: 'form-row', style: { marginTop: '14px' } }, field('延迟不超过（ms）', 'max_latency', '留空不限', 'number'), field('最多发多少个', 'limit', '留空不限', 'number')),
          h('label', { class: 'check', style: { marginTop: '14px' } }, favSwitch, h('span', { class: 'small' }, '只发收藏节点（稳定过的那批）'))),
        h('div', { class: 'dsec' }, h('h4', {}, '只要这些地区'), ccBox),
        h('div', { class: 'dsec' }, h('h4', {}, '只要这些协议'), typeBox),
        h('div', { class: 'dsec' }, h('div', { class: 'form-row' }, field('名称包含（正则）', 'include', '如 香港|HK'), field('名称排除（正则）', 'exclude', '如 过期|剩余'))),
        h('div', { class: 'dsec row' }, h('button', { class: 'btn ghost', onclick: () => reset() }, '清空条件'), h('span', { class: 'spacer' }), save));
      paint(); recalc();
      // 清空：草稿归零，把所有输入框和开关画回原样
      function reset() {
        draft = {};
        body.querySelectorAll('input[type="number"], input.mono').forEach((i) => { i.value = ''; });
        favSwitch.classList.remove('on'); favSwitch.setAttribute('aria-checked', 'false');
        recalc(); paint();
      }
    });
  }

  /* ---------------- 组装 ---------------- */
  const stepsCard = h('section', { class: 'card sub-steps', 'aria-label': '订阅步骤' },
    h('div', { class: 'card-hd' },
      h('div', { class: 'grow' }, h('h2', { class: 'card-title' }, '把节点装进客户端'),
        h('div', { class: 'card-sub block' }, '客户端会定时拉取这条链接，每一轮测试后节点自动更新，不用手动换节点。'))),
    h('div', { class: 'card-bd' },
      h('div', { class: 'step-block' },
        h('span', { class: 'step-no' }, '1'),
        h('div', { class: 'step-body' },
          h('h3', {}, '你用哪个客户端？'),
          h('div', { class: 'tools' }, platformSeg, search),
          chipsBox)),
      h('div', { class: 'step-block' },
        h('span', { class: 'step-no' }, '2'),
        h('div', { class: 'step-body' }, h('h3', {}, '要哪一份？'), picks))));
  // 宽屏：左栏「两步 + 能上哪些站」，右栏「导入 + 订阅内容」。
  // 窄屏折成一列时的顺序是 步骤 → 导入 → 内容 → 站点（见 app.css 里 .sub-grid 的窄屏规则）。
  host.replaceChildren(
    h('div', { class: 'kpis' }, kAlive.root, kFull.root, kVault.root, heroCard.root),
    h('div', { class: 'sub-grid' },
      h('div', { class: 'sub-col sub-main' }, stepsCard, siteCard),
      h('div', { class: 'sub-col sub-side' }, importCard, insideCard)));
  loadInside();
  // 跑完一轮后数字会变：订阅内容、两份订阅的数量、状态条、站点比例都跟着更新
  ctx.on('change', () => {
    loadInside();
    api('/api/overview').then((o) => { if (ctx.dead) return; ov = o; paintSites(); paintTop(store.state.st); }).catch(() => {});
    api('/api/subs').then((d) => {
      if (ctx.dead) return;
      for (const s of subs) { const n = (d.subs || []).find((x) => x.kind === s.kind); if (n) Object.assign(s, n); }
      paintPicks();
    }).catch(() => {});
  });
}
