# -*- coding: utf-8 -*-
"""调度器：定时跑批 + 手动触发 + 启动恢复

- 每 5 秒醒来检查一次；到点即以 schedule 触发跑一轮，跑完重算下次时间
- 手动触发立即开跑，不打断既定节奏（下次时间不变）
- 进程异常退出会留下僵尸 running 轮次，启动时统一收尾为 interrupted
"""
from __future__ import annotations

import threading
import time

from . import db, engine

_timer: threading.Timer | None = None
_lock = threading.Lock()


def _log_event(msg: str, level: str = "info"):
    try:
        db.log_event("system", msg, level)
    except Exception:
        pass


def recover():
    """启动恢复：收尾僵尸 running 轮次，重排下一次调度"""
    with db.conn() as c:
        rows = c.execute("SELECT id FROM rounds WHERE status='running'").fetchall()
        if rows:
            c.execute("UPDATE rounds SET status='interrupted',finished=? WHERE status='running'",
                      (time.time(),))
            c.commit()
        if rows:
            _log_event(f"启动恢复：收尾 {len(rows)} 个中断轮次")
    interval = int(db.get_setting("run_interval_min", 60))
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
            interval = int(db.get_setting("run_interval_min", 60))
            nxt = next_run_at()
            now = time.time()
            if nxt and now >= nxt:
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
    """手动触发：不打断调度节奏。已在跑则拒绝。"""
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
