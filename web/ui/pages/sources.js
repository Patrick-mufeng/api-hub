// ============ 来源：节点从哪里来 ============
// 每一轮都从这些 TG 频道和订阅源抓链接。这一页只做三件事：看哪个还活着、加新的、把死的停掉。
import { h, put, api, svg, fmtNum, fmtSince, debounce } from '../core.js';
import * as store from '../store.js';
import { toast, seg, modal, confirmDlg, empty, kpi, skeleton } from '../kit.js';
import { Table } from '../table.js';

export const title = '来源';
export const sub = '节点从哪里来：TG 频道和订阅源';

const KIND = { tg: 'TG 频道', feed: '订阅源' };
const FAIL_WAIT = 10;        // 「一键停用」的门槛：连续失败这么多轮的才提

export async function render(host, ctx) {
  let src, cfg;
  host.append(skeleton([[12, 124]], [[12, 420]]));
  try { [src, cfg] = await Promise.all([api('/api/sources'), api('/api/settings')]); }
  catch (e) {
    host.replaceChildren(empty({ icon: 'alert', title: '来源加载失败', hint: e.message,
      action: h('button', { class: 'btn', onclick: () => location.reload() }, '重试') }));
    return;
  }
  if (ctx.dead) return;
  let list = src.sources || [];
  const failAt = Math.max(1, Number(cfg.alert_source_fails) || 2);
  const bad = (s) => s.fail_streak >= failAt;
  const isOn = (s) => !!s.enabled;
  let view = 'all', q = '';
  let table = null, sort = { key: 'fail', dir: 'desc' };

  /* ---------------- 上半部分：一览 + 范围 ---------------- */
  const sAll = kpi({ label: '来源', icon: 'sources', tone: 'accent', unit: '个', sub: 'TG 频道 + 订阅源' });
  const sOn = kpi({ label: '在用', icon: 'check', tone: 'ok', unit: '个', sub: '每一轮都会去抓' });
  const sBad = kpi({ label: '在报错', icon: 'alert', tone: 'warn', unit: '个', sub: `连续失败 ${failAt} 轮以上` });
  const sYield = kpi({ label: '上一轮抓到', icon: 'download', tone: 'sky', unit: '条', sub: '去重前的链接数' });
  const count = (v) => ({ all: list.length, tg: list.filter((s) => s.kind === 'tg').length,
    feed: list.filter((s) => s.kind === 'feed').length, off: list.filter((s) => !isOn(s)).length,
    bad: list.filter(bad).length })[v];
  const segEl = seg([['all', '全部', () => count('all')], ['tg', 'TG 频道', () => count('tg')], ['feed', '订阅源', () => count('feed')],
    ['bad', '在报错', () => count('bad')], ['off', '已停用', () => count('off')]],
  { value: view, label: '来源范围', onChange: (v) => { view = v; paint(); } });
  const search = h('input', { class: 'input', placeholder: '搜索名称或链接', 'aria-label': '搜索来源', autocomplete: 'off' });
  search.addEventListener('input', debounce(() => { q = search.value.trim().toLowerCase(); paint(); }, 150));
  const bulk = h('button', { class: 'btn danger', style: { display: 'none' }, onclick: async () => {
    const targets = list.filter((s) => isOn(s) && s.fail_streak >= FAIL_WAIT);
    if (!(await confirmDlg(`停用 ${targets.length} 个长期失败的来源`,
      `这些来源已经连续失败至少 ${FAIL_WAIT} 轮。停用后不再去抓，能省下每一轮的时间；以后可以随时再打开。`, '停用这些来源', true))) return;
    try {
      for (const s of targets) await api(`/api/sources/${s.id}`, { method: 'PATCH', body: { enabled: 0 } });
      toast(`已停用 ${targets.length} 个来源`, 'ok');
      await reload();
    } catch (e) { toast(e.message, 'err'); }
  } });
  const countLab = h('span', { class: 'count' });
  const foot = h('div', { class: 'tbl-foot' }, countLab, h('span', { class: 'spacer' }),
    h('span', {}, '点一行可以改名或改链接'));
  const wrap = h('div', { class: 'fill-page' },
    h('div', { class: 'kpis four' }, sAll.root, sOn.root, sBad.root, sYield.root),
    h('section', { class: 'card fill-card', 'aria-label': '来源列表' },
      h('div', { class: 'card-hd' },
        h('div', { class: 'grow' }, h('h2', { class: 'card-title' }, '采集来源'),
          h('div', { class: 'card-sub block' }, '每一轮开始时逐个去抓。连续失败的会拖慢每一轮，可以停掉。')),
        bulk,
        h('button', { class: 'btn primary', html: `${svg('plus', 16)}<span>添加</span>`, onclick: openAdd })),
      h('div', { class: 'pools' }, segEl),
      h('div', { class: 'toolbar' }, search),
      h('div', { class: 'loadbar' }, h('i'))));

  /* ---------------- 列表 ---------------- */
  function visible() {
    const v = list.filter((s) => (view === 'all' || s.kind === view || (view === 'bad' && bad(s)) || (view === 'off' && !isOn(s)))
      && (!q || s.name.toLowerCase().includes(q) || (s.url || '').toLowerCase().includes(q)));
    const get = (s) => (sort.key === 'name' ? s.name.toLowerCase() : sort.key === 'count' ? s.last_count || 0
      : sort.key === 'fetch' ? s.last_fetch || 0 : s.fail_streak || 0);
    const dir = sort.dir === 'desc' ? -1 : 1;
    return [...v].sort((a, b) => {
      const c = typeof get(a) === 'string' ? get(a).localeCompare(get(b), 'zh-CN') : get(a) - get(b);
      return c * dir || a.id - b.id;
    });
  }

  const streakTag = (s) => (bad(s)
    ? h('span', { class: 'tag danger' }, `连续失败 ${s.fail_streak} 轮`)
    : s.fail_streak ? h('span', { class: 'tag warn' }, `失败 ${s.fail_streak} 轮`)
    : s.ok_streak ? h('span', { class: 'tag ok' }, `连续成功 ${s.ok_streak} 轮`) : h('span', { class: 'muted xsmall' }, '还没抓过'));

  function buildTable() {
    table = new Table({
      rowH: 48,
      sort,
      cols: [
        { key: 'on', w: 70, label: '在用' },
        { key: 'name', label: '名称', flex: true, minW: 220, sort: true },
        { key: 'kind', label: '类型', w: 100, cls: 'c-x' },
        { key: 'count', label: '上一轮抓到', w: 124, align: 'right', sort: true, descFirst: true },
        { key: 'fail', label: '状态', w: 172, sort: true, descFirst: true },
        { key: 'fetch', label: '最近抓取', w: 124, sort: true, descFirst: true, cls: 'c-x' },
      ],
      onSort: (s) => { sort = s; paint(); },
      onRowClick: (s) => openEdit(s),
      cell: (col, s, td) => {
        if (col.key === 'on') {
          td.append(h('button', {
            type: 'button', class: `switch${isOn(s) ? ' on' : ''}`, role: 'switch', 'aria-checked': isOn(s) ? 'true' : 'false',
            'aria-label': `${isOn(s) ? '停用' : '启用'} ${s.name}`,
            onclick: async (e) => {
              const b = e.currentTarget, next = !b.classList.contains('on');
              b.classList.toggle('on', next); b.setAttribute('aria-checked', next ? 'true' : 'false');
              try {
                await api(`/api/sources/${s.id}`, { method: 'PATCH', body: { enabled: next ? 1 : 0 } });
                s.enabled = next ? 1 : 0;
                paintStats(); paint();
              } catch (err) {
                toast(err.message, 'err');
                b.classList.toggle('on', !next); b.setAttribute('aria-checked', next ? 'false' : 'true');
              }
            },
          }, h('i')));
          return;
        }
        if (col.key === 'name') {
          td.append(h('div', { class: 'list-main' },
            h('div', { class: 'list-name' }, h('span', { class: 'trunc', title: s.name }, s.name)),
            h('div', { class: 'list-url', title: s.url || '' }, s.kind === 'tg' ? 'Telegram 公开频道' : s.url)));
          return;
        }
        if (col.key === 'kind') { td.append(h('span', { class: 'tag' }, KIND[s.kind] || s.kind)); return; }
        if (col.key === 'count') {
          td.append(h('span', { class: 'agg', title: '上一轮从这个来源抓到的链接数（去重前）' }, fmtNum(s.last_count || 0)));
          return;
        }
        if (col.key === 'fail') { td.append(streakTag(s)); return; }
        td.append(h('span', { class: 'small muted' }, fmtSince(s.last_fetch)));
      },
    });
    wrap.querySelector('.fill-card').append(table.root, foot);
  }

  function paintStats() {
    sAll.set(count('all'));
    sOn.set(count('all') - count('off'));
    sBad.set(count('bad'));
    sBad.root.classList.toggle('danger', count('bad') > 0);      // 有在报错的才把数字标红
    sYield.set(list.reduce((a, s) => a + (isOn(s) ? s.last_count || 0 : 0), 0));
  }
  function paint() {
    if (!table) buildTable();
    const rows = visible();
    table.setSort(sort);
    table.update(rows);
    table.setEmpty(empty({ icon: 'sources', small: true, title: q ? '没有匹配的来源' : '这里还没有来源',
      hint: q ? '换个关键词试试。' : '点右上角「添加」，填一个 Telegram 公开频道或一条订阅链接。' }));
    put(countLab, `共 ${fmtNum(rows.length)} 个`);
    paintStats();
    segEl.refresh();
    const n = list.filter((s) => isOn(s) && s.fail_streak >= FAIL_WAIT).length;
    bulk.style.display = n ? '' : 'none';
    bulk.innerHTML = `${svg('stop', 15)}<span>停用长期失败的（${n} 个）</span>`;
  }

  async function reload() {
    wrap.classList.add('loading');
    try {
      const d = await api('/api/sources');
      if (ctx.dead) return;
      list = d.sources || [];
      paint();
    } catch (e) { toast(e.message, 'err'); }
    wrap.classList.remove('loading');
  }

  /* ---------------- 添加 / 编辑 / 删除 ---------------- */
  // lockKind：编辑时类型不能改（后端只允许改名称和链接）
  function form(body, s, lockKind) {
    const nameIn = h('input', { class: 'input', value: s.name, 'aria-label': '名称', autocomplete: 'off' });
    const urlIn = h('input', { class: 'input mono', value: s.url || '', placeholder: 'https://…', 'aria-label': '订阅链接', autocomplete: 'off', spellcheck: 'false' });
    const urlRow = h('label', { class: 'field' }, h('span', { class: 'lab' }, '订阅链接'), urlIn,
      h('span', { class: 'hint' }, '要能直接拿到节点内容的地址：base64 订阅、Clash YAML、明文链接列表都行。'));
    const err = h('div', { class: 'small danger-txt', style: { minHeight: '18px' } });
    const kindHint = h('span', { class: 'hint' });
    // 换类型：链接框只在订阅源时出现，名称的占位提示和说明也跟着变
    const apply = (kind) => {
      urlRow.hidden = kind !== 'feed';
      nameIn.placeholder = kind === 'tg' ? '频道名，例如 VlessConfig' : '给自己看的名字，例如 某个机场的免费订阅';
      kindHint.textContent = kind === 'tg' ? '从频道的公开网页抓最近几页里的链接。' : '填一条能直接拿到节点内容的地址。';
    };
    apply(s.kind);
    const kindEl = lockKind
      ? h('span', { class: 'tag' }, KIND[s.kind] || s.kind)
      : seg([['tg', 'TG 频道'], ['feed', '订阅源']], { value: s.kind, solid: true, label: '来源类型', onChange: apply });
    if (!lockKind) kindEl.setValue(s.kind);
    body.append(
      h('div', { class: 'field' }, h('span', { class: 'lab' }, '类型'), h('div', { class: 'row' }, kindEl, kindHint)),
      h('label', { class: 'field', style: { marginTop: 'var(--sp-4)' } }, h('span', { class: 'lab' }, '名称'), nameIn,
        h('span', { class: 'hint' }, 'TG 频道填频道名（网址 t.me/ 后面那一段），不用加 @。')),
      h('div', { style: { marginTop: 'var(--sp-4)' } }, urlRow),
      h('div', { style: { marginTop: 'var(--sp-4)' } }, err));
    return {
      kind: () => (lockKind ? s.kind : kindEl.getValue()),
      values: () => ({ name: nameIn.value.trim().replace(/^@/, ''), url: urlIn.value.trim() }),
      err,
    };
  }
  const valid = (f) => {
    const v = f.values();
    if (!v.name) { f.err.textContent = '名称要填'; return null; }
    if (f.kind() === 'feed' && !/^https?:\/\//.test(v.url)) { f.err.textContent = '订阅源要填一个 http(s) 开头的链接'; return null; }
    return { ...v, kind: f.kind() };
  };
  function openAdd() {
    modal('添加来源', (body) => { body._f = form(body, { kind: 'tg', name: '', url: '' }); }, {
      ok: '添加', wide: true,
      onOk: async (body) => {
        const v = valid(body._f);
        if (!v) return false;
        try {
          await api('/api/sources', { method: 'POST', body: v });
          toast(`已添加 ${v.name}，下一轮就会去抓`, 'ok');
          store.refresh(300);
          await reload();
          return true;
        } catch (e) { body._f.err.textContent = e.message; return false; }
      },
    });
  }
  function openEdit(s0) {
    modal(`编辑：${s0.name}`, (body, done) => {
      body._f = form(body, s0, true);
      // 删除放在左下角，离「保存」远一点，免得点错
      body.closest('.modal')?.querySelector('.modal-foot')?.prepend(h('button', {
        class: 'btn danger', onclick: async () => {
          if (!(await confirmDlg(`删除来源「${s0.name}」`, '删除后不再从这里抓节点。已经抓到手的节点不受影响。', '删除', true))) return;
          try { await api(`/api/sources/${s0.id}`, { method: 'DELETE' }); toast('已删除', 'ok'); done(false); reload(); }
          catch (e) { toast(e.message, 'err'); }
        },
      }, '删除'));
    }, {
      ok: '保存', wide: true,
      onOk: async (body) => {
        const v = valid(body._f);
        if (!v) return false;
        try { await api(`/api/sources/${s0.id}`, { method: 'PATCH', body: { name: v.name, url: v.url } }); toast('已保存', 'ok'); await reload(); return true; }
        catch (e) { body._f.err.textContent = e.message; return false; }
      },
    });
  }

  host.replaceChildren(wrap);
  paint();
  ctx.on('change', debounce(() => reload(), 900));
}
