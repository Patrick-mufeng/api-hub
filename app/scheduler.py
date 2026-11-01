# -*- coding: utf-8 -*-
"""调度器：定时跑批 + 手动触发 + 启动恢复 + 时段限制

- 每 5 秒醒来检查一次；到点即以 schedule 触发跑一轮，跑完重算下次时间
- 手动触发立即开跑，不打断既定节奏（下次时间不变）
- 进程异常退出会留下僵尸 running 轮次，启动时统一收尾为 interrupted
- 时段限制：可配置只在某几个小时之间跑，避开白天占用带宽
"""
from __future__ import annotations

import threading
import time
from datetime import datetime, timedelta

from . import db, engine

_timer: threading.Timer | None = None
_lock = threading.Lock()


def _log_event(msg: str, level: str = "info"):
    try:
        db.log_event("system", msg, level)
    except Exception:
        pass


def in_window(now: float | None = None) -> tuple[bool, str]:
    """判断当前是否在允许跑批的时段内。

    设置项：
      sched_window_enabled  0/1 是否启用时段限制
      sched_window_start    起始小时 0-23
      sched_window_end      结束小时 0-23（支持跨零点，如 23 → 6）
    返回 (是否允许, 说明)
    """
    if not int(db.get_setting("sched_window_enabled", 0) or 0):
        return True, ""
    try:
        start = int(db.get_setting("sched_window_start", 2) or 2)
        end = int(db.get_setting("sched_window_end", 6) or 6)
    except (TypeError, ValueError):
        return True, ""
    h = datetime.fromtimestamp(now or time.time()).hour
    if start == end:
        ok = True
    elif start < end:
        ok = start <= h < end
    else:                      # 跨零点，如 23:00 → 06:00
        ok = h >= start or h < end
    return ok, "" if ok else f"当前 {h} 点不在允许时段 {start}-{end} 点内"


def _next_interval() -> int:
    """下一次调度间隔（分钟）"""
    try:
        return max(1, int(db.get_setting("run_interval_min", 60)))
    except (TypeError, ValueError):
        return 60


def _secs_until_window(now: float | None = None) -> float:
    """不在时段内时，算出距离进入时段还有多少秒"""
    try:
        start = int(db.get_setting("sched_window_start", 2) or 2)
    except (TypeError, ValueError):
        start = 2
    now = now or time.time()
    dt = datetime.fromtimestamp(now)
    target = dt.replace(hour=start, minute=0, second=0, microsecond=0)
    if target.timestamp() <= now:
        target = target + timedelta(days=1)
    return max(60.0, target.timestamp() - now)


def recover():
    """启动恢复：收尾僵尸 running 轮次，重排下一次调度"""
    with db.conn() as c:
        rows = c.execute("SELECT id FROM rounds WHERE status='running'").fetchall()
        if rows:
            c.execute("UPDATE rounds SET status='interrupted',finished=? WHERE status='running'",
                      (time.time(),))
            c.commit()
            _log_event(f"启动恢复：收尾 {len(rows)} 个中断轮次")
    interval = _next_interval()
    with db.conn() as c:
        last = c.execute("SELECT MAX(started) m FROM rounds").fetchone()["m"] or 0
        c.execute("INSERT OR REPLACE INTO settings(key,value) VALUES('next_run_at',?)",
                  (str(max(time.time(), last + interval * 60)),))
        c.commit()
    _log_event("调度器就绪")


def next_run_at() -> float:
    try:
        return float(db.get_setting("next_run_at", 0) or 0)
    except (TypeError, ValueError):
        return 0.0


def _loop():
    global _timer
    try:
        if not engine.STATE.get("running"):
            interval = _next_interval()
            nxt = next_run_at()
            now = time.time()
            if nxt and now >= nxt:
                allowed, why = in_window(now)
                if not allowed:
                    # 不在时段内：不跑，但要把下次时间推到时段开始
                    wait = _secs_until_window(now)
                    with db.conn() as c:
                        c.execute("INSERT OR REPLACE INTO settings(key,value) VALUES('next_run_at',?)",
                                  (str(now + wait),))
                        c.commit()
                    _log_event(f"跳过本轮：{why}，推迟到时段开始", "warn")
                else:
                    try:
                        engine.run_round("schedule")
                    except Exception as e:
                        _log_event(f"调度轮次失败：{type(e).__name__}: {e}", "error")
                    with db.conn() as c:
                        c.execute("INSERT OR REPLACE INTO settings(key,value) VALUES('next_run_at',?)",
                                  (str(time.time() + interval * 60),))
                        c.commit()
    except Exception:
        pass
    with _lock:
        _timer = threading.Timer(5.0, _loop)
        _timer.daemon = True
        _timer.start()


def manual_run() -> tuple[bool, str]:
    """手动触发：不打断调度节奏，也不受时段限制（人主动点的就该跑）"""
    if engine.STATE.get("running"):
        return False, "已有轮次在运行"
    t = threading.Thread(target=engine.run_round, args=("manual",), daemon=True)
    t.start()
    return True, "已触发"


def start():
    recover()
    with _lock:
        global _timer
        if _timer is None:
            _timer = threading.Timer(5.0, _loop)
            _timer.daemon = True
            _timer.start()


def stop():
    with _lock:
        global _timer
        if _timer:
            _timer.cancel()
            _timer = None
