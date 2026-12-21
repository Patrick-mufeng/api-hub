# -*- coding: utf-8 -*-
"""节点测速：延迟只反映握手，真正影响体验的是带宽。

设计取舍：
  - 默认只测收藏节点（收藏库才是长期资产），避免流量与时间浪费
  - 用固定大小的测速文件（默认 2 MB），限时读取，算实际吞吐
  - 结果单独存 speed_kbps / speed_ts 两个字段，不覆盖延迟数据
  - 一个 mihomo 实例 + N 个 listener 端口

v3 的测速是阻塞的 POST，而且每 4 个节点就重启一个 mihomo 实例：40 个
节点要等两分多钟，按钮一直显示「测速中…」，请求超时了还看不到结果。
现在改成后台任务：整批只起一个实例，做完一个记一个，页面轮询进度。
"""
from __future__ import annotations

import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import requests

from . import db, engine, mihomo, parser

# 测速基准文件：Cloudflare 的 10MB 测速端点支持 Range，取部分即可
SPEED_URL = "https://speed.cloudflare.com/__down?bytes="
DEFAULT_BYTES = 2 * 1024 * 1024
DEFAULT_TIMEOUT = 12
# 并发 4：测速会互相抢带宽，高并发得到的数全是错的
CONC = 4

STATE = {"running": False, "done": 0, "total": 0, "result": None, "started": 0.0, "current": []}
_LOCK = threading.Lock()


def status() -> dict:
    with _LOCK:
        st = dict(STATE)
    st["elapsed"] = round(time.time() - st["started"], 1) if st["started"] else 0
    return st


def _update(**kw):
    with _LOCK:
        STATE.update(kw)


def start(ids: list[int] | None = None, only_fav: bool = True,
          size_mb: float = 2, limit: int = 40) -> tuple[bool, str]:
    """在后台开始一次测速。已有任务在跑时拒绝。"""
    with _LOCK:
        if STATE["running"]:
            return False, "已有测速在跑"
        STATE.update(running=True, done=0, total=0, result=None, started=time.time(), current=[])
    t = threading.Thread(target=_run, args=(ids, only_fav, size_mb, limit), daemon=True)
    t.start()
    return True, "测速已在后台开始"


def _run(ids, only_fav, size_mb, limit):
    try:
        result = _speed_test(ids=ids, only_fav=only_fav, size_mb=size_mb, limit=limit)
    except Exception as e:
        result = {"ok": False, "msg": f"测速失败：{e}"}
    _update(running=False, result=result, current=[])


def _speed_test(ids: list[int] | None = None, only_fav: bool = True,
                size_mb: float = 2, timeout: int = DEFAULT_TIMEOUT,
                limit: int = 40) -> dict:
    """对指定节点做下载测速。返回统计摘要。"""
    if engine.STATE.get("running"):
        return {"ok": False, "msg": "测试轮次进行中，测速会抢带宽干扰延迟结果，稍后再试"}
    with db.conn() as c:
        if ids:
            q = f"SELECT id,name,fp,proxy_json FROM nodes WHERE id IN ({','.join('?' * len(ids))})"
            rows = [dict(r) for r in c.execute(q, ids)]
        else:
            where = "alive=1"
            if only_fav:
                where += " AND fav_status IN ('active','locked')"
            rows = [dict(r) for r in c.execute(
                f"SELECT id,name,fp,proxy_json FROM nodes WHERE {where} ORDER BY best_latency LIMIT ?",
                (limit,))]
    prepared = []
    for n in rows:
        try:
            p = json.loads(n["proxy_json"])
        except Exception:
            continue
        # 一个坏节点毒死整份配置，进实例前先校验
        if parser.validate_proxy(p)[0]:
            prepared.append((n, p))
    if not prepared:
        return {"ok": False, "msg": "没有可测速的节点（先测活或把好节点锁定进收藏）"}

    proxies, ids2, used = [], [], set()
    for n, p in prepared:
        p = dict(p)
        base = "s" + n["fp"][:10]
        p["name"] = base if base not in used else f"{base}{len(used)}"   # mihomo 按 name 索引，必须唯一
        used.add(p["name"])
        proxies.append(p)
        ids2.append(n["id"])

    nbytes = int(size_mb * 1024 * 1024)
    url = SPEED_URL + str(nbytes)
    results: dict[int, int | None] = {}

    def work(i: int, port: int):
        nid = ids2[i]
        px = {"http": f"http://127.0.0.1:{port}", "https": f"http://127.0.0.1:{port}"}
        s = requests.Session()
        s.trust_env = False
        s.proxies = {}
        t0 = time.perf_counter()
        got = 0
        _update(current=sorted(set(STATE["current"]) | {nid}))
        try:
            with s.get(url, proxies=px, timeout=(6, timeout), stream=True, allow_redirects=True) as r:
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
        _save(nid, results[nid])
        _update(done=len(results), current=[x for x in STATE["current"] if x != nid])

    _update(total=len(ids2))
    with mihomo.Mihomo(proxies) as mh:
        if not mh.ready:
            return {"ok": False, "msg": "测速实例启动失败，稍后再试"}
        with ThreadPoolExecutor(max_workers=CONC) as ex:
            list(ex.map(lambda i: work(i, mh.port_for(i)), range(len(ids2))))

    good = [v for v in results.values() if v]
    avg = int(sum(good) / len(good)) if good else 0
    msg = f"测速完成 {len(good)}/{len(ids2)}，均值 {avg} kbps"
    db.log_event("speed", msg, "ok")
    engine.touch()
    return {"ok": True, "tested": len(ids2), "ok_count": len(good),
            "avg_kbps": avg, "max_kbps": max(good) if good else 0, "msg": msg}


def _save(nid: int, kbps: int | None):
    """做一个记一个：任务中途停了，已完成的结果也不丢。"""
    with db.conn() as c:
        if kbps:
            c.execute("UPDATE nodes SET speed_kbps=?, speed_ts=? WHERE id=?", (kbps, time.time(), nid))
        else:
            c.execute("UPDATE nodes SET speed_kbps=0, speed_ts=? WHERE id=?", (time.time(), nid))
        c.commit()
