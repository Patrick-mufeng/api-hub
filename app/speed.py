# -*- coding: utf-8 -*-
"""节点测速：延迟只反映握手，真正影响体验的是带宽。

设计取舍：
  - 默认只测收藏节点（收藏库才是长期资产），避免流量与时间浪费
  - 用固定大小的测速文件（默认 2 MB），限时读取，算实际吞吐
  - 结果单独存 speed_kbps / speed_ts 两个字段，不覆盖延迟数据
  - 复用 engine 的 mihomo 单实例能力：一个实例 + N 个 listener 端口
"""
from __future__ import annotations

import json
import time

import requests

from . import db, engine, parser

# 测速基准文件：Cloudflare 的 10MB 测速端点支持 Range，取部分即可
SPEED_URL = "https://speed.cloudflare.com/__down?bytes="
DEFAULT_BYTES = 2 * 1024 * 1024
DEFAULT_TIMEOUT = 12


def _ensure_columns():
    """给 nodes 表补测速字段。

    正常路径由 db.init() 的 _migrate() 完成；这里保留一份幂等兜底，
    覆盖「进程没重启、代码已更新」的场景。两处都只做 IF NOT EXISTS 语义。
    """
    with db.conn() as c:
        cols = {r[1] for r in c.execute("PRAGMA table_info(nodes)")}
        if "speed_kbps" not in cols:
            c.execute("ALTER TABLE nodes ADD COLUMN speed_kbps INTEGER")
        if "speed_ts" not in cols:
            c.execute("ALTER TABLE nodes ADD COLUMN speed_ts REAL DEFAULT 0")
        c.commit()


def run_speed_test(ids: list[int] | None = None, only_fav: bool = True,
                   size_mb: float = 2, timeout: int = DEFAULT_TIMEOUT,
                   limit: int = 40) -> dict:
    """对指定节点做下载测速。返回统计摘要。

    并发度受测速性质影响：每个连接都在真实拉数据，并发高了互相抢带宽，
    结果全部失真。这里固定小并发（4），宁可慢也不给错数。
    """
    _ensure_columns()
    if engine.STATE.get("running"):
        return {"ok": False, "msg": "测试轮次进行中，稍后再试"}

    with db.conn() as c:
        if ids:
            q = f"SELECT id,name,fp,proxy_json FROM nodes WHERE id IN ({','.join('?' * len(ids))})"
            rows = [dict(r) for r in c.execute(q, ids)]
        else:
            where = "alive=1"
            if only_fav:
                where += " AND fav_status IN ('active','locked')"
            rows = [dict(r) for r in c.execute(
                f"SELECT id,name,fp,proxy_json FROM nodes WHERE {where} LIMIT ?", (limit,))]
    if not rows:
        return {"ok": False, "msg": "没有可测速的节点（先测活或勾选收藏）"}

    for n in rows:
        try:
            n["_proxy"] = json.loads(n["proxy_json"])
        except Exception:
            n["_proxy"] = None
    rows = [n for n in rows if n["_proxy"]]
    if not rows:
        return {"ok": False, "msg": "节点配置解析失败"}

    nbytes = int(size_mb * 1024 * 1024)
    url = SPEED_URL + str(nbytes)
    results: dict[int, int | None] = {}

    def work_batch(batch: list[dict], conc: int) -> bool:
        proxies, ids, used = [], [], set()
        for n in batch:
            p = dict(n["_proxy"])
            base = "s" + n["fp"][:10]
            name = base if base not in used else f"{base}{len(used)}"
            used.add(name)
            p["name"] = name
            proxies.append(p)
            ids.append(n["id"])

        def work(i: int, port: int):
            nid = ids[i]
            px = {"http": f"http://127.0.0.1:{port}", "https": f"http://127.0.0.1:{port}"}
            s = requests.Session()
            s.trust_env = False
            s.proxies = {}
            t0 = time.perf_counter()
            got = 0
            try:
                with s.get(url, proxies=px, timeout=(6, timeout),
                           stream=True, allow_redirects=True) as r:
                    r.raise_for_status()
                    for chunk in r.iter_content(64 * 1024):
                        got += len(chunk)
                        if time.perf_counter() - t0 > timeout:
                            break
            except Exception:
                got = 0
            el = max(0.001, time.perf_counter() - t0)
            if got < 32 * 1024:      # 太小说明没真正跑起来，视为失败
                results[nid] = None
            else:
                results[nid] = int(got * 8 / el / 1000)   # kbps
        return engine._start_instance(proxies, work, conc, _Stub())

    # 并发 4：测速会互相抢带宽，高并发得到的数全是错的
    CONC = 4
    for i in range(0, len(rows), CONC):
        if not work_batch(rows[i:i + CONC], CONC):
            for n in rows[i:i + CONC]:
                results[n["id"]] = None

    now = time.time()
    done = 0
    with db.conn() as c:
        for nid, kbps in results.items():
            if kbps:
                c.execute("UPDATE nodes SET speed_kbps=?, speed_ts=? WHERE id=?", (kbps, now, nid))
                done += 1
            else:
                c.execute("UPDATE nodes SET speed_kbps=0, speed_ts=? WHERE id=?", (now, nid))
        c.commit()

    good = [v for v in results.values() if v]
    avg = int(sum(good) / len(good)) if good else 0
    db.log_event("speed", f"测速完成 {done}/{len(rows)} 个节点成功，均值 {avg} kbps", "ok")
    return {"ok": True, "tested": len(rows), "ok_count": done,
            "avg_kbps": avg, "max_kbps": max(good) if good else 0,
            "msg": f"测速完成 {done}/{len(rows)}，均值 {avg} kbps"}


class _Stub:
    """engine._start_instance 需要一个 ctx.log，这里给个静默实现"""
    def log(self, msg: str):
        pass
