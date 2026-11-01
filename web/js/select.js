// ============ 自研下拉选择器 ============
// 浏览器原生 <select> 的弹层由操作系统绘制，CSS 完全无法控制
//（蓝底高亮、直角、系统字体）。这里用 button + 浮层完全自绘。
import { el } from './core.js';

let openOne = null;   // 同时只允许一个展开
let seq = 0;

/**
 * @param {Array<[value, label]>} options
 * @param {Object} opts
 *   value        当前值
 *   placeholder  未选择时显示的文案
 *   onChange     (value) => void
 *   width        触发按钮宽度（默认 auto，最小 128px）
 *   size         'sm' | 'md'
 */
export function select(options, opts = {}) {
  const id = 'sel' + (++seq);
  let value = opts.value != null ? opts.value : '';
  let isOpen = false;

  const labelOf = (v) => {
    const hit = options.find(o => String(o[0]) === String(v));
    return hit ? hit[1] : (opts.placeholder || '请选择');
  };

  const trigger = el('button', {
    type: 'button',
    class: 'csel-trigger' + (opts.size === 'sm' ? ' sm' : ''),
    'aria-haspopup': 'listbox',
    'aria-expanded': 'false',
  },
    el('span', { class: 'csel-text' }, labelOf(value)),
    el('span', {
      class: 'csel-caret',
      html: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>',
    }));

  const menu = el('div', { class: 'csel-menu', role: 'listbox', id });

  options.forEach(([v, label]) => {
    const item = el('button', {
      type: 'button',
      class: 'csel-item' + (String(v) === String(value) ? ' on' : ''),
      role: 'option',
      'data-v': String(v),
    },
      el('span', { class: 'csel-item-label' }, label),
      el('span', {
        class: 'csel-check',
        html: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5l5 5L20 6.5"/></svg>',
      }));
    item.addEventListener('click', (e) => {
      e.stopPropagation();
      set(v);
      close();
      opts.onChange && opts.onChange(v);
    });
    menu.appendChild(item);
  });

  const root = el('div', { class: 'csel' }, trigger, menu);
  if (opts.width) root.style.width = opts.width;
  if (opts.full) root.style.width = '100%';

  function set(v) {
    value = v;
    trigger.querySelector('.csel-text').textContent = labelOf(v);
    trigger.classList.toggle('is-active', !!v);
    menu.querySelectorAll('.csel-item').forEach((it) => {
      it.classList.toggle('on', it.dataset.v === String(v));
    });
  }

  function open() {
    if (openOne && openOne !== close) openOne();
    isOpen = true;
    root.classList.add('open');
    trigger.setAttribute('aria-expanded', 'true');
    openOne = close;
    // 视口内翻转：下方空间不足则向上弹
    requestAnimationFrame(() => {
      const r = trigger.getBoundingClientRect();
      const need = menu.offsetHeight + 8;
      const below = window.innerHeight - r.bottom;
      menu.classList.toggle('up', below < need && r.top > need);
    });
  }

  function close() {
    isOpen = false;
    root.classList.remove('open');
    menu.classList.remove('up');
    trigger.setAttribute('aria-expanded', 'false');
    if (openOne === close) openOne = null;
  }

  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    isOpen ? close() : open();
  });

  // 键盘可达
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { close(); trigger.focus(); return; }
    if (!isOpen && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(); return; }
    if (!isOpen) return;
    const items = [...menu.querySelectorAll('.csel-item')];
    const cur = items.findIndex(it => it.classList.contains('on'));
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = e.key === 'ArrowDown'
        ? Math.min(items.length - 1, cur + 1)
        : Math.max(0, cur - 1);
      items[next] && items[next].focus();
    }
  });

  // 点击外部关闭
  document.addEventListener('click', (e) => {
    if (isOpen && !root.contains(e.target)) close();
  });

  // 对外接口（兼容原 select 的常用操作）
  root.getValue = () => value;
  root.setValue = (v) => set(v);
  root.reset = (v) => { set(v == null ? '' : v); };

  return root;
}
