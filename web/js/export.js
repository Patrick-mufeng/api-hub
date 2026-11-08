// ============ 导出节点：范围 → 格式 → 下载 ============
// 节点池页、收藏库页共用。三个坑在这里一次说明白：
// 1) 先预览再下载。导出最容易翻车的是「点了没反应 / 导出一份空文件」，
//    所以范围一变就拉一次 preview，把「将导出 N 个、什么协议、哪些国家」摆出来，
//    数量为 0 时直接把下载按钮禁掉。
// 2) 格式按「对方用什么客户端」分组，不按技术名罗列——用户不关心 base64，
//    只关心「给朋友用 Clash 还是 v2rayN」。
// 3) 下载走 fetch + Blob + a[download]，不用 window.open：POST 带 body，
//    失败时还能读出后端 detail 弹 toast，而不是甩给用户一个空白标签页。
import { api, el, flag } from './core.js';
import { drawer, toast } from './ui.js';

// 与后端 export.format_list() 的 key 一一对应；分组只是展示层的事
const GROUPS = [
  { name: '传给别人再导入', hint: '对方也用 API-HUB 时首选：参数不丢，测试结果一起带走', keys: ['api-hub-json'] },
  { name: 'Clash 系', hint: 'Clash Verge / mihomo / FlClash 直接加载', keys: ['clash', 'clash-meta'] },
  { name: 'sing-box 系', hint: 'sing-box / Karing / Hiddify 的 JSON 配置', keys: ['singbox'] },
  { name: 'V2Ray 系', hint: 'V2RayN / V2RayNG / NekoBox：base64 订阅或明文链接', keys: ['v2ray', 'v2ray-raw', 'shadowrocket', 'trojan'] },
  { name: '规则型客户端', hint: 'Surge / Quantumult X / Loon 的 conf 片段', keys: ['surge', 'quantumult', 'loon'] },
  { name: '表格核对', hint: 'Excel 打开，含分享链接列，也能再导回来', keys: ['csv'] },
];

// 短标签：技术名对用户没意义，归到「谁在用」上
const FMT_LABEL = {
  'api-hub-json': 'API-HUB 节点包',
  clash: 'Clash YAML',
  'clash-meta': 'Clash Meta YAML',
  singbox: 'sing-box JSON',
  v2ray: 'V2Ray base64',
  'v2ray-raw': 'V2Ray 明文链接',
  shadowrocket: 'Shadowrocket',
  trojan: 'Trojan 链接',
  surge: 'Surge conf',
  quantumult: 'Quantumult X',
  loon: 'Loon conf',
  csv: 'CSV 表格',
};

let formatCache = null;   // 格式清单基本不变，取一次就够

/**
 * 打开导出抽屉。
 * @param {Object} opts
 *   scopes  [{key,label,desc}]       可选范围，第一项为默认
 *   view    {alive,fav,cc,type,target,q}  scope=view 时带的节点池筛选条件
 *   ids     number[]                 勾选的节点（会作为 scope=ids 追加到范围里）
 */
export async function openExport(opts = {}) {
  if (!formatCache) {
    formatCache = await api('/api/nodes/export/formats')
      .then(r => r.formats || []).catch(() => []);
  }

  const scopes = (opts.scopes || [
    { key: 'alive', label: '全部存活节点', desc: '本轮实测能连通的' },
    { key: 'vault', label: '收藏库', desc: '自动收藏 + 手动锁定' },
  ]).slice();
  if (opts.ids && opts.ids.length) {
    scopes.unshift({ key: 'ids', label: '仅选中（' + opts.ids.length + '）', desc: '刚才勾选的那批' });
  }

  const state = { scope: scopes[0].key, format: 'api-hub-json', busy: false };

  drawer('导出节点', (body, close) => {
    const previewBox = el('div', { class: 'exp-preview' });
    const descLine = el('div', { class: 'xsmall faint', style: { marginTop: '7px' } });
    const bar = el('button', { class: 'btn primary', disabled: true, onclick: () => doExport() }, '下载文件');

    const payload = () => {
      const p = { scope: state.scope, format: state.format };
      if (state.scope === 'ids') p.ids = opts.ids || [];
      if (state.scope === 'view') p.view = opts.view || {};
      return p;
    };

    function setScope(i) {
      state.scope = scopes[i].key;
      scopeSeg.querySelectorAll('button').forEach((b, k) => b.classList.toggle('on', k === i));
      descLine.textContent = scopes[i].desc || '';
      refreshPreview();
    }

    async function refreshPreview() {
      previewBox.innerHTML = '';
      previewBox.append(el('div', { class: 'xsmall faint' }, '统计中…'));
      let r;
      try {
        const p = payload();
        delete p.format;   // preview 只需要范围
        r = await api('/api/nodes/export/preview', { method: 'POST', body: p });
      } catch (e) {
        previewBox.innerHTML = '';
        previewBox.append(el('div', { class: 'xsmall', style: { color: 'var(--danger)' } },
          '无法统计：' + e.message));
        bar.disabled = true;
        return;
      }
      previewBox.innerHTML = '';
      bar.disabled = !r.count;
      if (!r.count) {
        previewBox.append(el('div', { class: 'xsmall', style: { color: 'var(--warn)' } },
          '这个范围下没有节点，换个范围再试'));
        return;
      }
      previewBox.append(
        el('div', { class: 'exp-num' }, el('b', {}, String(r.count)), el('span', {}, '个节点')),
        el('div', { class: 'exp-tags' },
          ...(r.types || []).map(([t, n]) => el('span', { class: 'badge b-blue' }, t + ' ' + n)),
          ...(r.countries || []).map(([cc, n]) =>
            el('span', { class: 'badge b-gray' }, (flag(cc) || '') + ' ' + cc + ' ' + n))),
        r.sample && r.sample.length
          ? el('div', {
            class: 'xsmall faint trunc', style: { marginTop: '6px' },
            title: r.sample.join(' / '),
          }, '例：' + r.sample.join(' / '))
          : null);
    }

    async function doExport() {
      if (state.busy) return;
      state.busy = true;
      const label = bar.textContent;
      bar.disabled = true;
      bar.textContent = '打包中…';
      try {
        const res = await fetch('/api/nodes/export', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload()),
        });
        if (!res.ok) {
          let msg = 'HTTP ' + res.status;
          try { msg = (await res.json()).detail || msg; } catch { /* 非 JSON 错误体 */ }
          throw new Error(msg);
        }
        const count = res.headers.get('X-Export-Count') || '';
        const blob = await res.blob();
        const m = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '');
        const fname = m ? m[1] : 'api-hub-nodes.txt';

        const url = URL.createObjectURL(blob);
        const a = el('a', { href: url, download: fname, style: { display: 'none' } });
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);

        toast('已导出 ' + count + ' 个节点 → ' + fname +
          '（' + Math.max(1, Math.round(blob.size / 1024)) + ' KB）', 'ok', 3600);
        close();
      } catch (e) {
        toast('导出失败：' + e.message, 'err');
      } finally {
        state.busy = false;
        bar.disabled = false;
        bar.textContent = label;
      }
    }

    // ---- 范围 ----
    const scopeSeg = el('div', { class: 'seg' });
    scopes.forEach(s => scopeSeg.append(el('button', { class: '' }, s.label)));
    scopeSeg.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      const i = [...scopeSeg.children].indexOf(btn);
      if (i >= 0) setScope(i);
    });
    descLine.textContent = scopes[0].desc || '';

    // ---- 格式：只渲染后端确实支持的 key，避免前后端清单漂移 ----
    const known = new Set(formatCache.map(f => f.key));
    const fmtEls = new Map();
    const groupsBox = el('div', { class: 'exp-groups' });
    for (const g of GROUPS) {
      const keys = g.keys.filter(k => known.has(k));
      if (!keys.length) continue;
      groupsBox.append(el('div', { class: 'exp-group' },
        el('div', { class: 'exp-gname' }, g.name, el('span', { class: 'xsmall faint' }, g.hint)),
        el('div', { class: 'exp-fmts' }, ...keys.map(k => {
          const meta = formatCache.find(f => f.key === k) || {};
          const b = el('button', {
            class: 'exp-fmt' + (k === state.format ? ' on' : ''),
            title: meta.clients || k,
            onclick: () => {
              state.format = k;
              fmtEls.forEach((v, key) => v.classList.toggle('on', key === k));
            },
          }, FMT_LABEL[k] || k);
          fmtEls.set(k, b);
          return b;
        }))));
    }

    body.append(
      el('div', { class: 'drawer-sec' },
        el('h4', {}, '导出范围'), scopeSeg, descLine, previewBox),
      el('div', { class: 'drawer-sec' },
        el('h4', {}, '导出格式'), groupsBox),
      el('div', { class: 'drawer-sec' },
        el('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } },
          bar,
          el('span', { class: 'xsmall faint' }, '文件名自带范围与时间戳，方便区分版本'))),
    );

    setScope(0);
  });
}
