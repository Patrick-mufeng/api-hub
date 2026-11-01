// ============ UI 组件：Toast / 抽屉 / 弹窗 ============
import { $, el } from './core.js';

const layer = () => document.getElementById('layer');

// ---- Toast ----
export function toast(msg, kind = 'ok', ms = 2600) {
  const root = $('.toasts') || layer().appendChild(el('div', { class: 'toasts' }));
  const t = root.appendChild(el('div', { class: `toast ${kind}` }, msg));
  setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity .3s'; setTimeout(() => t.remove(), 320); }, ms);
}

// ---- 抽屉 ----
export function drawer(title, build) {
  const root = layer();
  const mask = root.appendChild(el('div', { class: 'drawer-mask' }));
  const d = root.appendChild(el('div', { class: 'drawer', role: 'dialog' }));
  const body = el('div', { class: 'drawer-body' });
  d.append(
    el('div', { class: 'drawer-head' },
      el('h3', {}, title),
      el('button', { class: 'btn ghost sm', onclick: close }, '✕')),
    body,
  );
  function close() { mask.remove(); d.remove(); document.removeEventListener('keydown', onKey); if (d._onclose) d._onclose(); }
  function onKey(e) { if (e.key === 'Escape') close(); }
  mask.addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  build(body, close);
  return { close, root: d };
}

// ---- 弹窗确认 ----
export function confirmDlg(title, message, okLabel = '确定') {
  return new Promise((resolve) => {
    const root = layer();
    const mask = root.appendChild(el('div', { class: 'modal-mask' }));
    const m = mask.appendChild(el('div', { class: 'modal' }));
    m.append(
      el('div', { class: 'modal-head' }, el('h3', {}, title)),
      el('div', { class: 'modal-body' }, message),
      el('div', { class: 'modal-foot' },
        el('button', { class: 'btn', onclick: () => done(false) }, '取消'),
        el('button', { class: 'btn primary', onclick: () => done(true) }, okLabel)),
    );
    function done(v) { mask.remove(); resolve(v); }
    mask.addEventListener('click', (e) => { if (e.target === mask) done(false); });
  });
}

// ---- 复制框 ----
export function copyBox(text) {
  const input = el('code', {}, text);
  const btn = el('button', {
    class: 'btn sm', title: '复制',
    onclick: async () => {
      try { await navigator.clipboard.writeText(text); }
      catch {
        const ta = el('textarea', { style: { position: 'fixed', opacity: '0' } }, text);
        document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove();
      }
      btn.textContent = '已复制';
      setTimeout(() => (btn.textContent = '复制'), 1400);
    },
  }, '复制');
  return el('div', { class: 'copy-box' }, input, btn);
}
