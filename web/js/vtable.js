// ============ 虚拟滚动表格：4800+ 行流畅滚动 ============
// cols: [{key, label, w (flex 基准 px), align?, sort?}]
// rows: 数据数组；render(row) 返回每列的 DOM/文本
export class VTable {
  constructor({ cols, rowH = 34, render, onSort, sort, onRowClick }) {
    this.cols = cols;
    this.rowH = rowH;
    this.render = render;
    this.onSort = onSort;
    this.onRowClick = onRowClick;
    this.sort = sort || { key: cols[0].key, dir: 'asc' };
    this.rows = [];
    this.totalW = cols.reduce((a, c) => a + (c.flex ? 0 : c.w), 0);

    this.root = document.createElement('div');
    this.root.className = 'vtable';
    this.head = document.createElement('div');
    this.head.className = 'vt-head';
    this._buildHead();
    this.body = document.createElement('div');
    this.body.style.position = 'relative';
    this.spacer = document.createElement('div');
    this.spacer.className = 'vt-spacer';
    this.window = document.createElement('div');
    this.window.className = 'vt-rows';
    this.body.append(this.spacer, this.window);
    this.root.append(this.head, this.body);

    // 真正滚动的是 .vtable 根节点（CSS overflow:auto）——
    // 之前监听 body 导致 scrollTop 恒为 0，全量渲染 4800 行直接卡死
    this._onScroll = this._onScroll.bind(this);
    this.root.addEventListener('scroll', this._onScroll, { passive: true });
    this._resize = () => this.paint();
    new ResizeObserver(this._resize).observe(this.root);
  }

  _buildHead() {
    this.head.innerHTML = '';
    for (const c of this.cols) {
      const th = document.createElement('div');
      th.className = 'vt-col';
      th.style.flex = c.flex ? `1 1 ${c.minW || 180}px` : `0 0 ${c.w}px`;
      if (c.minW) th.style.minWidth = c.minW + 'px';
      th.style.textAlign = c.align || 'left';
      th.textContent = '';
      if (c.iconNode) th.appendChild(c.iconNode);
      th.appendChild(document.createTextNode(c.label));
      if (c.sort) {
        th.classList.add('sortable');
        th.addEventListener('click', () => {
          const dir = this.sort.key === c.key && this.sort.dir === 'asc' ? 'desc' : 'asc';
          this.sort = { key: c.key, dir };
          this._buildHead();
          this.onSort && this.onSort(this.sort);
        });
        if (this.sort.key === c.key) {
          th.innerHTML += ` <span class="arr">${this.sort.dir === 'asc' ? '▲' : '▼'}</span>`;
        }
      }
      this.head.appendChild(th);
    }
  }

  setRows(rows) {
    this.rows = rows;
    this.spacer.style.height = `${rows.length * this.rowH}px`;
    this.paint();
  }

  setSort(sort) {
    this.sort = sort;
    this._buildHead();
  }

  _onScroll() { this.paint(); }

  paint() {
    const h = this.root.clientHeight || 400;
    const start = Math.max(0, Math.floor(this.root.scrollTop / this.rowH) - 6);
    const count = Math.ceil(h / this.rowH) + 12;
    const end = Math.min(this.rows.length, start + count);
    const w = this.window;
    w.innerHTML = '';
    w.style.transform = `translateY(${start * this.rowH}px)`;
    for (let i = start; i < end; i++) {
      const row = this.rows[i];
      const div = document.createElement('div');
      div.className = 'vt-row';
      div.style.height = `${this.rowH}px`;
      const frag = document.createDocumentFragment();
      for (const c of this.cols) {
        const td = document.createElement('div');
        td.className = 'vt-col';
        td.style.flex = c.flex ? `1 1 ${c.minW || 180}px` : `0 0 ${c.w}px`;
        if (c.minW) td.style.minWidth = c.minW + 'px';
        td.style.textAlign = c.align || 'left';
        const v = this.render(c, row);
        if (v != null) td.append(v.nodeType ? v : document.createTextNode(String(v)));
        frag.appendChild(td);
      }
      div.appendChild(frag);
      div.addEventListener('click', (e) => {
        if (e.target.closest('button, a, input, .lat')) return;
        this.onRowClick && this.onRowClick(row);
      });
      w.appendChild(div);
    }
  }

  destroy() {
    this.root.removeEventListener('scroll', this._onScroll);
  }
}
