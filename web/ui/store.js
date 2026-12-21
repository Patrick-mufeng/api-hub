// ============ 全局状态：整个页面只轮询一个接口 ============
// /api/run/status 带回三样东西：运行状态、数据版本号 v、距下次测试的秒数。
// v 没变就不重新拉数据；变了通知当前页面刷新。跑批时 2 秒一次，空闲 15 秒一次。
import { api } from './core.js';

const subs = new Map();          // 事件 → 回调集合
let timer = 0, busy = false, started = false;
export const state = { st: { running: false }, prev: null };

export function on(evt, fn) {
  if (!subs.has(evt)) subs.set(evt, new Set());
  subs.get(evt).add(fn);
  return () => subs.get(evt)?.delete(fn);
}
function emit(evt, arg) {
  for (const fn of [...(subs.get(evt) || [])]) {
    try { fn(arg); } catch (e) { console.error(e); }
  }
}

async function poll() {
  if (busy) return;
  busy = true;
  try {
    const st = await api('/api/run/status');
    const prev = state.st;
    state.prev = prev;
    state.st = st;
    emit('status', st);
    if (started) {
      if (prev.v !== st.v) emit('change', st);
      if (!prev.running && st.running) emit('start', st);
      if (prev.running && !st.running) emit('end', st);
    }
    started = true;
  } catch {
    emit('down');
  }
  busy = false;
  schedule(state.st.running ? 2000 : 15000);
}

function schedule(delay) {
  clearTimeout(timer);
  timer = setTimeout(poll, delay);
}

/** 刚做了会改数据的操作：别等下一个轮询周期，尽快刷一次 */
export function refresh(delay = 350) {
  clearTimeout(timer);
  timer = setTimeout(poll, delay);
}

export function start() { poll(); }
