// ============ 虚拟滚动表格：只渲染视口内的行，行节点反复复用 ============
// 几千行也只建二三十个行节点；滚动时只补新露出来的那几行，重绘按帧合并。
//
// cols: [{ key, label, w?, flex?, minW?, align?, sort?, descFirst?, icon?, cls? }]
// cell(col, row, td)：把 row 在这一列的内容写进 td（直接 append）。cls 会加到表头和单元格上，
// 窄屏时靠它把次要列收起来。
export class Table {
  constructor({ cols, rowH = 40, overscan = 5, sort, onSort, onRowClick, cell, isSelected }) {
    this.cols = cols;
    this.rowH = rowH;
    this.over = overscan;
    this.sort = sort || { key: '', dir: 'asc' };
    this.onSort = onSort;
    this.onRowClick = onRowClick;
    this.cellFn = cell;
    this.selFn = isSelected || (() => false);
    this.rows = [];
    this.pool = [];
    this._raf = 0;

    this.head = h('div', { class: 'tbl-head', role: 'row' });
    this.canvas = h('div', { class: 'tbl-canvas' });
    this.scroll = h('div', { class: 'tbl-scroll' }, this.head, this.canvas);
    this.empty = h('div', { class: 'tbl-empty' });
    this.root = h('div', { class: 'tbl' }, this.scroll, this.empty);
    this.buildHead();
    this.scroll.addEventListener('scroll', () => this.schedule(), { passive: true });
    this._ro = new ResizeObserver(() => this.schedule());
    this._ro.observe(this.scroll);
    this.canvas.addEventListener('click', (e) => {
      const r = e.target.closest('.tbl-row');
      if (!r || r._i == null || r._i >= this.rows.length) return;
      if (e.target.closest('button, a, input, label, [data-stop]')) return;
      this.onRowClick && this.onRowClick(this.rows[r._i], e);
    });
  }

  _style(c) {
    return c.flex ? `flex:1 1 ${c.minW || 180}px;min-width:${c.minW || 180}px` : `flex:0 0 ${c.w}px`;
  }

  buildHead() {
    put(this.head);
    for (const c of this.cols) {
      const th = h('div', { class: `tbl-col ${c.align || ''} ${c.sort ? 'sortable' : ''} ${c.cls || ''}`.trim(), style: this._style(c) });
      if (c.icon) th.append(typeof c.icon === 'string' ? h('span', { class: 'row', style: { display: 'inline-flex' }, html: c.icon }) : c.icon);
      th.append(h('span', { class: 'trunc', title: c.label }, c.label));
      const on = c.sort && this.sort.key === c.key;
      if (on) {
        th.setAttribute('aria-sort', this.sort.dir === 'asc' ? 'ascending' : 'descending');
        th.append(h('span', { class: 'sort-ind', html: `<svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" style="display:block;transform:${this.sort.dir === 'asc' ? 'rotate(180deg)' : 'none'}"><path d="m6 9 6 6 6-6"/></svg>` }));
      }
      if (c.sort) {
        th.tabIndex = 0;
        th.setAttribute('role', 'button');
        const go = () => {
          // 第一次点的方向由列自己定（descFirst），再点一次反过来
          const dir = !on ? (c.descFirst ? 'desc' : 'asc') : this.sort.dir === 'asc' ? 'desc' : 'asc';
          this.sort = { key: c.key, dir };
          this.buildHead();
          this.onSort && this.onSort(this.sort);
        };
        th.addEventListener('click', go);
        th.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
      }
      this.head.append(th);
    }
  }

  setSort(sort) { this.sort = sort; this.buildHead(); }

  _makeRow() {
    const cells = this.cols.map((c) => {
      const td = h('div', { class: `tbl-cell ${c.align || ''} ${c.cls || ''}`.trim(), style: this._style(c) });
      td._col = c;
      return td;
    });
    const r = h('div', { class: 'tbl-row', style: { height: `${this.rowH}px` } }, cells);
    r._cells = cells;
    r._i = -1;
    // 建出来的行必须进池子：paint() 靠遍历 this.pool 决定哪些行留、哪些行藏。
    // 不登记的话池子永远是空的，行只增不减，换池子后新旧两批行全堆在画布里，
    // 超出 canvas 高度的那截会压到表头和卡片上——看到的就是文字叠在一起。
    this.pool.push(r);
    return r;
  }

  _fill(r, i) {
    const row = this.rows[i];
    r._i = i;
    r.style.display = '';
    r.style.transform = `translateY(${i * this.rowH}px)`;
    r.dataset.id = row.id;
    r.classList.toggle('sel', this.selFn(row));
    r.classList.toggle('click', !!this.onRowClick);
    for (const td of r._cells) {
      put(td);
      this.cellFn(td._col, row, td);
    }
  }

  _size(rows) {
    this.rows = rows;
    this.canvas.style.height = `${rows.length * this.rowH}px`;
    this.empty.style.display = rows.length ? 'none' : 'flex';
    this.scroll.style.display = rows.length ? '' : 'none';
  }

  /** 整批替换：行序变了，滚动位置回到顶部 */
  setRows(rows) {
    this._size(rows);
    this.pool.forEach((r) => { r._i = -1; });
    this.scroll.scrollTop = 0;
    this.paint();
  }

  /** 换一批数据：行序没变就原地重画（滚动位置和勾选都不动），变了才整体重排 */
  update(rows) {
    // 必须在 _size 之前比：_size 会把 this.rows 换成新数据，之后再比就是「新数据跟它自己比」，
    // 永远相等，于是走 repaint、旧行没人清——换池子时新旧两批行叠在同一个位置，文字重影
    const same = this.rows.length === rows.length && this.rows.every((r, i) => String(r.id) === String(rows[i].id));
    this._size(rows);
    if (!rows.length) { this.pool.forEach((r) => { r.style.display = 'none'; r._i = -1; }); return; }
    if (same) this.repaint(); else this.setRows(rows);
  }

  /** 只重画当前可见行的内容，不动行序和滚动位置 */
  repaint() {
    for (const r of this.pool) {
      if (r._i < 0 || r._i >= this.rows.length) continue;
      if (String(this.rows[r._i].id) !== r.dataset.id) { r._i = -1; continue; }
      this._fill(r, r._i);
    }
    this.paint();
  }

  flashRow(id, ms = 1100) {
    for (const r of this.pool) {
      if (String(r.dataset.id) !== String(id)) continue;
      r.classList.remove('flash');
      void r.offsetWidth;
      r.classList.add('flash');
      clearTimeout(r._flashT);
      r._flashT = setTimeout(() => r.classList.remove('flash'), ms);
    }
  }

  scrollTo(id) {
    const i = this.rows.findIndex((r) => String(r.id) === String(id));
    if (i < 0) return;
    this.scroll.scrollTop = Math.max(0, i * this.rowH - this.scroll.clientHeight / 2);
    this.schedule();
  }

  setSelection() {
    for (const r of this.pool) {
      if (r._i < 0 || r._i >= this.rows.length) continue;
      r.classList.toggle('sel', this.selFn(this.rows[r._i]));
    }
  }

  setEmpty(node) { put(this.empty, node); }

  schedule() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => { this._raf = 0; this.paint(); });
  }

  paint() {
    const n = this.rows.length;
    if (!n) return;
    const top = this.scroll.scrollTop;
    const first = Math.max(0, Math.floor(top / this.rowH) - this.over);
    const last = Math.min(n, Math.ceil((top + this.scroll.clientHeight) / this.rowH) + this.over + 1);
    const free = [];
    const kept = new Set();
    for (const r of this.pool) {
      if (r._i >= first && r._i < last) kept.add(r._i);
      else free.push(r);
    }
    for (let i = first; i < last; i++) {
      if (kept.has(i)) continue;
      const r = free.pop() || this._makeRow();
      if (!r.parentNode) this.canvas.append(r);
      this._fill(r, i);
    }
    for (const r of free) { r.style.display = 'none'; r._i = -1; }
  }

  destroy() {
    cancelAnimationFrame(this._raf);
    this._ro.disconnect();
    this.root.remove();
  }
}

function h(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null) continue;
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
    else node.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c != null) node.append(c);
  return node;
}
function put(node, ...children) { node.replaceChildren(...children.flat().filter((c) => c != null && c !== false)); }
