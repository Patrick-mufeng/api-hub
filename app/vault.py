# -*- coding: utf-8 -*-
"""收藏引擎：严进宽出 + 手动优先

进入：连续 fav_in_rounds 轮「全部启用目标连通」→ active
移出：连续 fav_out_rounds 轮未全部连通，或距最近一次可用超过 fav_hard_days 天
手动：locked 永不被自动移出；banned 永不被自动收进
"""
from __future__ import annotations

import time

from . import db


def apply_round(cfg: dict, round_id: int, queue_event) -> list[tuple[str, int]]:
    """跑批结束后调用。返回 [(node_name, 动作)] 供日志摘要。
    queue_event(message, level, node_id) 由 engine 提供跑批期内的事件队列。"""
    if not int(cfg.get("fav_enabled", 1)):
        return []
    in_n = max(1, int(cfg.get("fav_in_rounds", 3)))
    out_n = max(1, int(cfg.get("fav_out_rounds", 3)))
    hard_sec = max(1, int(cfg.get("fav_hard_days", 7))) * 86400
    # 达标的定义由设置决定：默认全部目标连通；放宽后是「至少 N 个」。
    # pass_streak 在引擎落库时已按同一口径累计，这里只管文案。
    min_t = int(cfg.get("fav_min_targets", 0) or 0)
    how = "全部目标连通" if not min_t else f"至少 {min_t} 个目标连通"
    now = time.time()
    moves: list[tuple[str, int]] = []

    with db.conn() as c:
        # 进入：普通节点连续达标
        rows = c.execute(
            "SELECT id,name,pass_streak FROM nodes WHERE fav_status IS NULL AND pass_streak>=?",
            (in_n,)).fetchall()
        for r in rows:
            c.execute("UPDATE nodes SET fav_status='active',fav_reason=?,fav_since=? WHERE id=?",
                      (f"连续 {in_n} 轮{how}", now, r["id"]))
            queue_event(f"自动收藏 {r['name']}（连续 {in_n} 轮{how}）", "info", r["id"])
            moves.append((r["name"], 1))

        # 移出：active 且连败达到阈值
        rows = c.execute(
            "SELECT id,name,fail_streak FROM nodes WHERE fav_status='active' AND fail_streak>=?",
            (out_n,)).fetchall()
        for r in rows:
            c.execute("UPDATE nodes SET fav_status=NULL,fav_reason='',fav_since=NULL WHERE id=?",
                      (r["id"],))
            queue_event(f"移出收藏 {r['name']}（连续 {r['fail_streak']} 轮未全部连通）", "warn", r["id"])
            moves.append((r["name"], -1))

        # 硬上限：active/locked 距最近一次可用超过 N 天（locked 不受自动规则影响，
        # 但 7 天大限是用户定下的唯一例外吗？——不是。locked 语义是「手动锁定」，
        # 用户手动锁的节点只有用户能踢。这里只强制移出 active。）
        rows = c.execute(
            """SELECT id,name,last_alive_at FROM nodes
               WHERE fav_status='active' AND last_alive_at>0 AND ?-last_alive_at>?""",
            (now, hard_sec)).fetchall()
        for r in rows:
            days = int((now - r["last_alive_at"]) / 86400)
            c.execute("UPDATE nodes SET fav_status=NULL,fav_reason='',fav_since=NULL WHERE id=?",
                      (r["id"],))
            queue_event(f"移出收藏 {r['name']}（{days} 天未恢复可用，超过 {int(cfg.get('fav_hard_days', 7))} 天硬上限）",
                        "warn", r["id"])
            moves.append((r["name"], -1))
        c.commit()
    return moves


def set_fav(node_id: int, action: str) -> tuple[bool, str]:
    """手动操作：lock / unlock / ban / unban。手动优先于自动规则。"""
    now = time.time()
    with db.conn() as c:
        row = c.execute("SELECT id,name,fav_status FROM nodes WHERE id=?", (node_id,)).fetchone()
        if not row:
            return False, "节点不存在"
        if action == "lock":
            c.execute("UPDATE nodes SET fav_status='locked',fav_reason='手动锁定',fav_since=? WHERE id=?",
                      (now, node_id))
            msg = f"手动锁定收藏 {row['name']}"
        elif action == "unlock":
            c.execute("UPDATE nodes SET fav_status='active',fav_reason='手动解锁，回到自动规则',fav_since=? WHERE id=?",
                      (now, node_id))
            msg = f"解锁 {row['name']}，回到自动规则管理"
        elif action == "ban":
            c.execute("UPDATE nodes SET fav_status='banned',fav_reason='手动踢出',fav_since=NULL WHERE id=?",
                      (node_id,))
            msg = f"踢出并屏蔽 {row['name']}（不再自动收藏）"
        elif action == "unban":
            c.execute("UPDATE nodes SET fav_status=NULL,fav_reason='',fav_since=NULL WHERE id=?",
                      (node_id,))
            msg = f"解除屏蔽 {row['name']}"
        else:
            return False, "未知操作"
        c.execute("INSERT INTO events(ts,type,level,node_id,message) VALUES(?,?,?,?,?)",
                  (now, "vault", "info", node_id, msg))
        c.commit()
    from . import engine      # 延迟导入：engine 依赖本模块
    engine.touch()            # 收藏变了，通知前端刷新
    return True, msg
