# -*- coding: utf-8 -*-
"""数据维护：保留策略清理、索引、回收磁盘空间。

设置页一直摆着「明细保留 7 天 / 事件 30 天 / 轮次 200 轮 / 死节点 14 天」，
但清理逻辑从来没写。后果是实测出来的：库涨到 426MB、node_checks 505 万行，
总览页按 round_id 查这张表是全表扫描，一次 3.9 秒；池子里 21,154 个节点
有 17,441 个早就超过 14 天该清了，却每轮还在被重测。

清理规则：
  - 测试明细按时间清。另外从现在起只给「成功过或在收藏」的节点记明细——
    从没通过的节点，历史全是失败，趋势图用不上，白占八成写入量。
  - 死节点：alive=0、不在收藏、距最近一次存活（从未存活则按入库时间）
    超过 N 天。banned 是用户的屏蔽名单，清掉就会被自动收回来，永不清理。
  - 首次执行前自动整库备份一次（data/backups/api-hub-before-cleanup-*.db），
    老库上第一次跑删的是几百万行，得留退路。
"""
from __future__ import annotations

import time

from . import db

CHUNK = 20000        # 每个事务删这么多行，不长时间占着写锁
BIG_DB = 50000       # 明细超过这个 id 才算老库，首次清理前要备份


def _backup_before_first_purge(c, log) -> str:
    """第一次在老库上执行清理前，整库备份一份。返回备份路径（没做则空串）。"""
    if c.execute("SELECT value FROM settings WHERE key='retention_v'").fetchone():
        return ""
    mark = lambda: c.execute("INSERT OR REPLACE INTO settings(key,value) VALUES('retention_v','1')")
    max_id = c.execute("SELECT MAX(id) FROM node_checks").fetchone()[0] or 0
    if max_id < BIG_DB:
        c.commit()
        mark()
        c.commit()
        return ""
    dest = db.DATA / "backups"
    dest.mkdir(exist_ok=True)
    target = dest / f"api-hub-before-cleanup-{time.strftime('%Y%m%d-%H%M%S')}.db"
    if log:
        log(f"首次执行保留策略，先整库备份到 {target.name}")
    c.execute("VACUUM INTO ?", (str(target),))
    c.commit()
    mark()
    c.commit()
    return str(target)


def _chunked(c, sql: str, args: tuple, limit: int = CHUNK) -> int:
    """分批删除，直到一批删不满为止。返回总行数。"""
    total = 0
    while True:
        n = c.execute(sql, (*args, limit)).rowcount
        total += n
        c.commit()
        if n < limit:
            return total


def _compact(c, log) -> list[int]:
    """压实文件并截断 WAL。返回 [整理前字节数, 整理后字节数]。"""
    page_size = c.execute("PRAGMA page_size").fetchone()[0]
    before = c.execute("PRAGMA page_count").fetchone()[0] * page_size
    c.execute("VACUUM")
    c.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    after = c.execute("PRAGMA page_count").fetchone()[0] * page_size
    if log:
        log(f"数据库整理：{before / 1048576:.0f}MB → {after / 1048576:.0f}MB")
    return [before, after]


def purge(cfg: dict | None = None, log=None) -> dict:
    """按保留策略清理。返回 {backup, checks, events, rounds, nodes, node_checks, vacuum}。"""
    cfg = cfg or db.get_settings()
    now = time.time()
    out = {"backup": "", "checks": 0, "events": 0, "rounds": 0, "nodes": 0,
           "node_checks": 0, "vacuum": None}
    days = lambda key, default: max(1, int(cfg.get(key, default) or default)) * 86400
    with db.conn() as c:
        out["backup"] = _backup_before_first_purge(c, log)
        # 1. 测试明细（走 idx_checks_ts，从最旧的开始删）
        out["checks"] = _chunked(
            c, "DELETE FROM node_checks WHERE id IN (SELECT id FROM node_checks WHERE ts<? LIMIT ?)",
            (now - days("checks_retention_days", 7),))
        # 2. 事件
        out["events"] = _chunked(
            c, "DELETE FROM events WHERE id IN (SELECT id FROM events WHERE ts<? LIMIT ?)",
            (now - days("events_retention_days", 30),))
        # 3. 轮次：只留最近 N 轮
        keep = max(10, int(cfg.get("rounds_retention", 200) or 200))
        out["rounds"] = c.execute(
            "DELETE FROM rounds WHERE id <= (SELECT MAX(id) FROM rounds) - ?", (keep,)).rowcount
        c.commit()
        # 4. 死节点：先删明细再删节点，每 2000 个一批
        cut = now - days("cleanup_dead_days", 14)
        while True:
            ids = [r[0] for r in c.execute(
                """SELECT id FROM nodes WHERE alive=0 AND fav_status IS NULL
                   AND MAX(first_seen, last_alive_at) < ? ORDER BY id LIMIT 2000""", (cut,))]
            if not ids:
                break
            marks = ",".join("?" * len(ids))
            out["node_checks"] += c.execute(
                f"DELETE FROM node_checks WHERE node_id IN ({marks})", ids).rowcount
            out["nodes"] += c.execute(f"DELETE FROM nodes WHERE id IN ({marks})", ids).rowcount
            c.commit()
        c.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        c.commit()
        # 老库首次清理：刚删掉的是几百万行，整库备份也已经在手，顺手把文件压实。
        # 删除只会把页标记成空闲，文件不会自己变小——而节点表的叶子页被
        # 500 万行明细挤得四散在 426MB 里，光扫一遍节点表就要 1.5 秒。
        # 之后每轮只删零星几行，不再自动整理（要独占库，留给设置页手动做）。
        page_count = c.execute("PRAGMA page_count").fetchone()[0]
        free = c.execute("PRAGMA freelist_count").fetchone()[0]
        if out["backup"] and page_count and free * 4 >= page_count:
            out["vacuum"] = _compact(c, log)
    return out


def ensure_round_index() -> None:
    """node_checks(round_id) 索引。不放进建表脚本：在 500 万行的老库上建这个
    索引要几十秒，会把启动卡住；清理完之后再建只要一秒。"""
    with db.conn() as c:
        c.execute("CREATE INDEX IF NOT EXISTS idx_checks_round ON node_checks(round_id)")
        c.commit()


def vacuum() -> dict:
    """回收磁盘空间。清理只把页标记成空闲，文件不会自己变小。
    需要独占库，期间其它读写会等待；只能在设置页手动触发。"""
    with db.conn() as c:
        before, after = _compact(c, None)
    return {"before": before, "after": after}


_status_cache: dict = {"ts": 0.0, "data": None}


def status(max_age: float = 30.0) -> dict:
    """设置页「数据维护」用的体检结果。

    COUNT(*) 要把整张表数一遍，老库上 500 万行明细要 1.5 秒；
    结果缓存半分钟，清理/整理之后调用方传 max_age=0 强制刷新。"""
    if _status_cache["data"] is not None and time.time() - _status_cache["ts"] < max_age:
        return _status_cache["data"]
    with db.conn() as c:
        page_count = c.execute("PRAGMA page_count").fetchone()[0]
        free = c.execute("PRAGMA freelist_count").fetchone()[0]
        page_size = c.execute("PRAGMA page_size").fetchone()[0]
        nodes = c.execute("SELECT COUNT(*) FROM nodes").fetchone()[0]
        dead = c.execute("SELECT COUNT(*) FROM nodes WHERE alive=0").fetchone()[0]
        checks = c.execute("SELECT COUNT(*) FROM node_checks").fetchone()[0]
        events = c.execute("SELECT COUNT(*) FROM events").fetchone()[0]
        rounds = c.execute("SELECT COUNT(*) FROM rounds").fetchone()[0]
    size = page_count * page_size
    wal = db.DB.with_name(db.DB.name + "-wal")
    _status_cache["data"] = {
        "db_mb": round(size / 1048576, 1),
        "wal_mb": round(wal.stat().st_size / 1048576, 1) if wal.exists() else 0,
        "free_pct": round(free * 100 / page_count, 1) if page_count else 0,
        "nodes": nodes, "dead": dead, "checks": checks, "events": events, "rounds": rounds,
        "vacuum_recommended": page_count > 0 and free * 100 / page_count >= 20,
    }
    _status_cache["ts"] = time.time()
    return _status_cache["data"]
