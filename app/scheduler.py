# -*- coding: utf-8 -*-
"""后台调度器：全自动定时跑批 + 静默时段 + 重启恢复 + 下次运行预告"""
from __future__ import annotations

import threading
import time
import traceback

from . import db


class Scheduler:
    def __init__(self, runner):
        """runner(trigger: str) -> bool  返回是否成功启动"""
        self.runner = runner
        self.thread: threading.Thread | None = None
        self.stop_flag = threading.Event()
        self.next_at: float = 0.0
        self.last_attempt: float = 0.0
        self.last_error: str = ""
        self.enabled = True
        self.interval = 180

    def start(self):
        if self.thread and self.thread.is_alive():
            return
        self.stop_flag.clear()
        self.thread = threading.Thread(target=self._loop, name="subhub-scheduler", daemon=True)
        self.thread.start()

    def stop(self):
        self.stop_flag.set()

    def _in_quiet(self, cfg: dict) -> bool:
        qs = (cfg.get("quiet_start") or "").strip()
        qe = (cfg.get("quiet_end") or "").strip()
        if not qs or not qe:
            return False
        try:
            sh, sm = [int(x) for x in qs.split(":")]
            eh, em = [int(x) for x in qe.split(":")]
        except Exception:
            return False
        now = time.localtime()
        cur = now.tm_hour * 60 + now.tm_min
        start = sh * 60 + sm
        end = eh * 60 + em
        if start == end:
            return False
        if start < end:
            return start <= cur < end
        return cur >= start or cur < end

    def _loop(self):
        time.sleep(8)  # 启动后先让服务稳定
        while not self.stop_flag.is_set():
            try:
                cfg = db.get_settings()
                self.enabled = str(cfg.get("auto_enabled", "1")) == "1"
                self.interval = max(5, int(cfg.get("auto_interval", 180) or 180))
                if not self.enabled:
                    self.next_at = 0
                    self.stop_flag.wait(10)
                    continue
                if self._in_quiet(cfg):
                    self.next_at = 0
                    self.stop_flag.wait(20)
                    continue

                now = time.time()
                with db.conn() as c:
                    last = c.execute("SELECT finished FROM runs WHERE status='done' ORDER BY id DESC LIMIT 1").fetchone()
                last_ts = last["finished"] if last else 0
                base = max(last_ts, self.last_attempt)
                if self.next_at <= 0:
                    self.next_at = base + self.interval * 60
                if now >= self.next_at:
                    ok = self.runner("schedule")
                    self.last_attempt = time.time()
                    if ok:
                        self.next_at = time.time() + self.interval * 60
                    else:
                        self.next_at = time.time() + 60
            except Exception as e:
                self.last_error = f"{type(e).__name__}: {e}"
                self.next_at = time.time() + 120
            self.stop_flag.wait(10)

    def status(self) -> dict:
        return {
            "enabled": self.enabled,
            "interval": self.interval,
            "next_at": self.next_at,
            "in": max(0, int(self.next_at - time.time())) if self.next_at else 0,
            "error": self.last_error,
        }


SCHED: Scheduler | None = None


def schedule_payload(ctx) -> str:
    """每轮结束的推送内容"""
    with db.conn() as c:
        alive = c.execute("SELECT COUNT(*) c FROM nodes WHERE dead_streak=0 AND blocked=0").fetchone()["c"]
        tops = c.execute("""SELECT name,delay,score FROM nodes WHERE dead_streak=0 AND score>0
                            ORDER BY score DESC LIMIT 3""").fetchall()
        alerts = c.execute("SELECT COUNT(*) c FROM alerts WHERE acked=0").fetchone()["c"]
    lines = [
        "subhub 本轮完成",
        f"原始 {ctx.raw} → 去重 {ctx.uniq} → TCP {ctx.tcp} → 可用 {ctx.live}",
        f"深度探测 {ctx.deep} · 平均分 {ctx.score_avg}",
        f"当前可用 {alive} · 未读告警 {alerts}",
    ]
    if tops:
        lines.append("TOP: " + " | ".join(f"{t['name']} {t['delay']}ms {t['score']}分" for t in tops))
    return "\n".join(lines)
