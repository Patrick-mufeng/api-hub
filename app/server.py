# -*- coding: utf-8 -*-
"""FastAPI 路由 v3.1：REST API + 订阅下载 + 静态前端"""
from __future__ import annotations

import gzip
import json
import os
import shutil
import socket
import sqlite3
import stat
import subprocess
import time
from contextvars import ContextVar
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request, Response
from starlette.datastructures import MutableHeaders
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import Headers, MutableHeaders
from starlette.responses import FileResponse
from starlette.staticfiles import NotModifiedResponse

from . import (collect, db, engine, export as nodexport, maint, notify, parser, qr, scheduler,
               speed, subs, vault)

WEB = Path(__file__).resolve().parent.parent / "web"
app = FastAPI(title="API-HUB v3", docs_url=None, redoc_url=None)
app.add_middleware(GZipMiddleware, minimum_size=1500, compresslevel=5)

# 当前请求上下文：二维码接口需要知道对外的 host（局域网扫码）
_current_request: ContextVar = ContextVar("current_request", default=None)


class _RequestMiddleware:
    """一个请求只过这一层中间件，做两件事：

    1. 把当前请求挂到 contextvar，二维码接口据此推断对外地址（局域网扫码）。
    2. 静态资源每次重新验证，但不禁止存储。之前是 no-store：浏览器连副本都不许留，
       每开一次页面都把字体、五个 css、十几个 js 全量重下一遍。静态服务带 ETag，
       改成 no-cache 之后浏览器发条件请求，没改过的文件回 304，改过的照常生效。

    写成纯 ASGI 而不是 @app.middleware：那种写法每个请求都要多起一个任务、再切回
    来，一个页面 27 个静态文件就是 27 次。实测（本机、空闲、长连接）静态文件从 17ms
    降到 12ms，状态接口 8ms → 5ms。
    """

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        token = _current_request.set(Request(scope))
        try:
            p = scope["path"]
            if p.startswith(("/assets/", "/ui/")) or p == "/" or p.endswith(".html"):
                async def send_static(message):
                    if message["type"] == "http.response.start":
                        headers = MutableHeaders(scope=message)
                        headers["Cache-Control"] = "no-cache, must-revalidate, max-age=0"
                        headers["Pragma"] = "no-cache"
                    await send(message)
                await self.app(scope, receive, send_static)
            else:
                await self.app(scope, receive, send)
        finally:
            _current_request.reset(token)


# 后加的在最外层：请求先过这一层，再过 gzip；缓存头加在压缩后的响应上
app.add_middleware(_RequestMiddleware)


@app.on_event("startup")
def _startup():
    db.init()
    scheduler.start()


def jresp(obj, status_code: int = 200) -> Response:
    """直接序列化的 JSON 响应。

    FastAPI 默认会先把整个返回值过一遍 jsonable_encoder：纯 Python 递归
    两万多个字典，节点列表光这一步就要好几秒。"""
    return Response(json.dumps(obj, ensure_ascii=False, separators=(",", ":")),
                    media_type="application/json", status_code=status_code)


# ---------------- 节点行的精简格式 ----------------
# 列表页每行只需要这些字段。旧接口每行是一个带 22 个键的字典，还带着
# 34 字节的指纹和完整的错误文本：21,154 行 = 12MB，服务端 12~15 秒。
# 现在每行是一个数组，per_target 摊平成 [ok, ms, err, ok, ms, err, ...]，顺序见 targets。
# err 是失败原因（timeout / reset / ssl / skipped …），连通时为空串。提前判死没测到的
# 目标是 skipped：它不是「不通」，表格里要显示成「未测」。
NODE_COLS = ("id,fp,name,type,server,port,cc,alive,best_latency,per_target,"
             "fav_status,pass_streak,fail_streak,last_checked,speed_kbps,fav_since")
FAV_CODE = {"active": "a", "locked": "l", "banned": "b"}


def _pack(r, tids: list) -> list:
    try:
        pt = json.loads(r["per_target"]) if r["per_target"] else {}
    except Exception:
        pt = {}
    flat = []
    for tid in tids:
        v = pt.get(str(tid)) or {}
        flat += [1 if v.get("ok") else 0, v.get("ms"), v.get("err") or ""]
    return [r["id"], r["name"], r["type"], r["cc"] or "", r["alive"] or 0, r["best_latency"],
            FAV_CODE.get(r["fav_status"], ""), r["pass_streak"] or 0, r["fail_streak"] or 0,
            r["last_checked"] or 0, r["speed_kbps"], flat, r["fav_since"]]


COMPACT_COLS = ["id", "name", "type", "cc", "alive", "best", "fav", "pass",
                "fail", "checked", "speed", "pt", "since"]


def _compact_sql(tids: list) -> str:
    """让 SQLite 直接把每一行产成一串 JSON 数组文本。

    在 Python 里逐行 json.loads(per_target) 再拼数组，3,500 行要 100ms、
    两万行接近一秒。json_extract 一次传入全部路径会直接返回结果数组，
    整段 JSON 每行只解析一次（逐个路径调用是每次都重新解析，实测慢 5 倍）。
    没测过的节点 per_target 是空串，先转成 NULL，结果为空时补一串 null。"""
    paths = ", ".join(f"'$.\"{t}\".ok', '$.\"{t}\".ms', '$.\"{t}\".err'" for t in tids)
    empty = "[" + ",".join(["null"] * (3 * len(tids))) + "]"
    fav = ("CASE fav_status WHEN 'active' THEN 'a' WHEN 'locked' THEN 'l' "
           "WHEN 'banned' THEN 'b' ELSE '' END")
    return ("SELECT id,json_quote(name),json_quote(type),json_quote(coalesce(cc,'')),coalesce(alive,0),"
            f"coalesce(best_latency,'null'),coalesce(json_quote({fav}),'\"\"'),"
            "coalesce(pass_streak,0),coalesce(fail_streak,0),coalesce(last_checked,0),"
            f"coalesce(speed_kbps,'null'),coalesce(json_extract(nullif(per_target,''),{paths}),'{empty}'),"
            "coalesce(fav_since,'null')")


def _sort_sql(sort: str, direction: str) -> str:
    col = {"best": "best_latency", "checked": "last_checked", "name": "name",
           "streak": "pass_streak"}.get(sort, "best_latency")
    d = "DESC" if direction == "desc" else "ASC"
    if col == "best_latency":
        return f"best_latency IS NULL, best_latency {d}, id"
    return f"{col} {d}, id"


# ---------------- 总览 ----------------
@app.get("/api/overview")
def overview():
    st = engine.get_state()
    with db.conn() as c:
        row = c.execute(
            """SELECT COUNT(*) total, SUM(alive) alive,
                      SUM(fav_status IN ('active','locked')) vault,
                      SUM(fav_status='locked') locked,
                      SUM(fav_status='banned') banned FROM nodes""").fetchone()
        kpi = {"nodes_total": row["total"] or 0, "alive": row["alive"] or 0,
               "vault": row["vault"] or 0, "locked": row["locked"] or 0,
               "banned": row["banned"] or 0, "dead": (row["total"] or 0) - (row["alive"] or 0),
               "sources": c.execute("SELECT COUNT(*) FROM sources WHERE enabled=1").fetchone()[0]}
        targets = [dict(r) for r in c.execute(
            "SELECT id,name,url,enabled,timeout_s FROM targets ORDER BY sort,id")]
        trend = [dict(r) for r in c.execute(
            """SELECT id,started,finished,status,usable,tested,prescreen,raw,uniq,stats FROM rounds
               WHERE status='done' ORDER BY started DESC LIMIT 56""")]
        countries = [dict(r) for r in c.execute(
            """SELECT cc, COUNT(*) n FROM nodes WHERE alive=1 AND cc<>''
               GROUP BY cc ORDER BY n DESC LIMIT 12""")]
        lat_hist = [dict(r) for r in c.execute(
            """SELECT CASE WHEN best_latency<200 THEN '0-200'
                           WHEN best_latency<400 THEN '200-400'
                           WHEN best_latency<800 THEN '400-800'
                           WHEN best_latency<1500 THEN '800-1500'
                           ELSE '1500+' END bucket, COUNT(*) n
               FROM nodes WHERE alive=1 AND best_latency IS NOT NULL GROUP BY bucket""")]
        alerts = [dict(r) for r in c.execute(
            "SELECT ts,level,title FROM alerts WHERE acked=0 ORDER BY id DESC LIMIT 8")]
        # 「存活节点里有多少能连通这个目标」：只看存活的那几十行，不用扫全表
        alive_pt = [(r["cc"] or "", r["per_target"]) for r in c.execute(
            "SELECT cc, per_target FROM nodes WHERE alive=1")]
        risky = c.execute(
            "SELECT COUNT(*) FROM nodes WHERE fav_status IN ('active','locked') AND fail_streak>0"
        ).fetchone()[0]
        fresh_ok = c.execute(
            "SELECT COUNT(*) FROM nodes WHERE alive=1 AND (fav_status IS NULL)").fetchone()[0]

    alive_rate = {t["id"]: 0 for t in targets}
    enabled_ids = [t["id"] for t in targets if t["enabled"]]
    alive_n = full_ok = 0
    cc_n: dict = {}          # 国家 → 可用节点数
    cc_ok: dict = {}         # 国家 → {目标: 能连通的节点数}，主页的「国家 × 目标」热力图用
    for cc, raw in alive_pt:
        if cc:
            cc_n[cc] = cc_n.get(cc, 0) + 1
        if not raw:
            continue
        try:
            pt = json.loads(raw)
        except Exception:
            continue
        alive_n += 1
        for t in targets:
            if (pt.get(str(t["id"])) or {}).get("ok"):
                alive_rate[t["id"]] += 1
        hits = [i for i in enabled_ids if (pt.get(str(i)) or {}).get("ok")]
        # 「全目标都通」的节点数：自动收藏的门槛就是这个口径
        if enabled_ids and len(hits) == len(enabled_ids):
            full_ok += 1
        if cc and hits:
            m = cc_ok.setdefault(cc, {})
            for i in hits:
                m[i] = m.get(i, 0) + 1
    heat = [{"cc": cc.upper(), "n": n, "ok": {str(i): cc_ok.get(cc, {}).get(i, 0) for i in enabled_ids}}
            for cc, n in sorted(cc_n.items(), key=lambda kv: -kv[1])[:8]]
    last = trend[0] if trend else None
    # 每目标连通率：最近一轮该目标 ok / 全轮实测数（全网成功率）
    try:
        last_stats = json.loads((last or {}).get("stats") or "{}")
    except Exception:
        last_stats = {}
    if last and not last_stats.get("per_target"):
        last_stats = _backfill_stats(last["id"]) or last_stats
    per_target = last_stats.get("per_target") or {}
    for t in targets:
        t["rate"] = (round(100.0 * per_target[str(t["id"])]["ok"] / per_target[str(t["id"])]["n"], 1)
                     if per_target.get(str(t["id"])) and per_target[str(t["id"])]["n"] else None)
        # rate 的分母是「被测到这个站点的节点数」，各站不一样（前两关不过的节点后面不再测），
        # 站点之间不能直接比。能比的是：可用节点里有多少个能连上它。
        t["alive_ok"] = alive_rate[t["id"]]
        t["alive_n"] = alive_n
        t["alive_rate"] = round(100.0 * alive_rate[t["id"]] / alive_n, 1) if alive_n else None
    for r in trend:
        r["duration"] = round((r["finished"] or r["started"]) - r["started"], 1)
    nxt = scheduler.next_run_at()
    funnel = {k: (last or {}).get(k, 0) or 0 for k in ("raw", "uniq", "prescreen", "tested", "usable")}
    return jresp({
        "kpi": kpi, "last_round": last, "trend": list(reversed(trend)),
        "rounds_recent": [dict(id=r["id"], started=r["started"], finished=r["finished"],
                               usable=r["usable"], tested=r["tested"], duration=r["duration"])
                          for r in trend[:8]],
        "countries": countries, "lat_hist": lat_hist, "targets": targets,
        "funnel": funnel, "alerts": alerts,
        "vault_risky": risky, "candidates": fresh_ok,
        # 全部启用目标都连通的存活节点数；上一轮新入库的节点数（老版本跑的轮次没有）
        "full_ok": full_ok, "new_nodes": last_stats.get("new_nodes"),
        "heat": heat,
        "next_run_in": max(0, int(nxt - time.time())),
        "state": st,
    })


def _backfill_stats(round_id: int) -> dict:
    """老版本引擎跑的轮次没有 stats 快照。按 round_id 从明细里补算一次并存回去。

    清理过一次的库才有 round_id 索引；没有索引就不补算（那是 4 秒的全表扫描），
    这几个连通率先空着，等新一轮跑完自然就有了。"""
    try:
        with db.conn() as c:
            if not c.execute("SELECT 1 FROM sqlite_master WHERE type='index' "
                             "AND name='idx_checks_round'").fetchone():
                return {}
            rows = c.execute(
                "SELECT target_id, COUNT(*) n, SUM(ok) ok FROM node_checks "
                "WHERE round_id=? GROUP BY target_id", (round_id,)).fetchall()
            if not rows:
                return {}
            stats = {"per_target": {str(r["target_id"]): {"n": r["n"], "ok": r["ok"] or 0}
                                    for r in rows}}
            c.execute("UPDATE rounds SET stats=? WHERE id=? AND stats=''",
                      (json.dumps(stats), round_id))
            c.commit()
        return stats
    except Exception:
        return {}


# ---------------- 节点 ----------------
@app.get("/api/nodes")
def list_nodes(alive: str = "", fav: str = "", cc: str = "", type: str = "",
               target: int = 0, q: str = "", sort: str = "best", dir: str = "asc",
               compact: int = 0):
    w, args = nodexport.node_where(alive=alive, fav=fav, cc=cc, type=type, target=target, q=q)
    order = _sort_sql(sort, dir)
    with db.conn() as c:
        types = [r[0] for r in c.execute("SELECT DISTINCT type FROM nodes ORDER BY type")]
        ccs = [r[0] for r in c.execute("SELECT DISTINCT cc FROM nodes WHERE cc<>'' ORDER BY cc")]
        targets = [dict(r) for r in c.execute(
            "SELECT id,name,url,enabled,timeout_s FROM targets ORDER BY sort,id")]
        # 页签上的数量：可用 / 收藏 / 已失效
        n, a, f = c.execute(
            "SELECT COUNT(*), SUM(alive=1), SUM(fav_status IN ('active','locked')) FROM nodes").fetchone()
        counts = {"total": n, "alive": a or 0, "fav": f or 0}
        counts["dead"] = n - counts["alive"]
        tids = [t["id"] for t in targets]
        rows = packed = None
        if compact:
            try:
                rows = c.execute(
                    f"{_compact_sql(tids)} FROM nodes {w} ORDER BY {order} LIMIT 50000", args).fetchall()
            except sqlite3.OperationalError as e:
                if "JSON" not in str(e):
                    raise
        if rows is None:
            # 旧字典格式，或个别行的 per_target 损坏：退回逐行解包（它对坏行容错）
            wide = c.execute(f"SELECT {NODE_COLS} FROM nodes {w} ORDER BY {order} LIMIT 50000", args).fetchall()
    if compact:
        nodes_json = ("[" + ",".join("[" + ",".join(map(str, r)) + "]" for r in rows) + "]"
                      if rows is not None else json.dumps([_pack(r, tids) for r in wide],
                                                          ensure_ascii=False, separators=(",", ":")))
        head = {"v": engine.get_state()["v"], "cols": COMPACT_COLS, "tids": tids,
                "types": types, "ccs": ccs, "targets": targets, "counts": counts}
        body = (json.dumps(head, ensure_ascii=False, separators=(",", ":"))[:-1]
                + ',"nodes":' + nodes_json + "}")
        return Response(body, media_type="application/json")
    nodes = []
    for r in wide:
        n_ = dict(r)
        n_["per_target"] = json.loads(n_["per_target"]) if n_["per_target"] else {}
        nodes.append(n_)
    return jresp({"nodes": nodes, "types": types, "ccs": ccs, "targets": targets})


@app.get("/api/vault")
def vault_view():
    """收藏库：已收藏的 + 最接近入选的候选。

    收藏库为空时不能只给一句「还是空的」——要说清楚差在哪：
    门槛是连续几轮、至少几个目标，现在最接近的节点到了第几轮。"""
    cfg = db.get_settings()
    with db.conn() as c:
        targets = [dict(r) for r in c.execute(
            "SELECT id,name,url,enabled,timeout_s FROM targets ORDER BY sort,id")]
        tids = [t["id"] for t in targets]
        fav = c.execute(
            f"SELECT {NODE_COLS} FROM nodes WHERE fav_status IN ('active','locked') "
            f"ORDER BY fail_streak DESC, best_latency").fetchall()
        cand = c.execute(
            f"""SELECT {NODE_COLS} FROM nodes WHERE alive=1 AND fav_status IS NULL
                ORDER BY pass_streak DESC, best_latency LIMIT 40""").fetchall()
    enabled = [t for t in targets if t["enabled"]]
    min_t = int(cfg.get("fav_min_targets", 0) or 0)
    return jresp({
        "v": engine.get_state()["v"],
        "fav": [_pack(r, tids) for r in fav], "cand": [_pack(r, tids) for r in cand],
        "targets": targets,
        "rule": {"in_rounds": int(cfg.get("fav_in_rounds", 3)),
                 "out_rounds": int(cfg.get("fav_out_rounds", 3)),
                 "hard_days": int(cfg.get("fav_hard_days", 7)),
                 "min_targets": min_t, "need": min_t or len(enabled)},
    })


@app.post("/api/nodes/import")
async def nodes_import(req: Request):
    """手动导入：粘贴分享链接 / 订阅内容 / Clash YAML / 导出包，无需等 TG 采集。

    支持的形态由 app.export.parse_import 统一识别，前端「导入」与
    「导出 → 对方导入」走的是同一条解析链，避免两边口径不一致。
    """
    b = await req.json()
    text = (b.get("text") or "").strip()
    if not text:
        raise HTTPException(400, "内容为空")

    proxies, kind = nodexport.parse_import(text)
    if not proxies:
        raise HTTPException(400, "没解析出任何节点，请检查格式")

    # 解析 → 校验 → 指纹去重（逐条校验，坏节点只计数不拖垮整批）
    found, bad = nodexport.collect_valid(proxies)

    with db.conn() as c:
        existing = {r["fp"] for r in c.execute("SELECT fp FROM nodes")}
    new_fps = [fp for fp in found if fp not in existing]
    dup = len(found) - len(new_fps)

    added = 0
    if new_fps:
        # 地理定位（命中缓存则秒回）
        servers = [str(found[fp].get("server") or "") for fp in new_fps]
        try:
            geo = collect.geo_lookup(servers, lambda m: None)
        except Exception:
            geo = {}
        now = time.time()
        with db.conn() as c:
            for fp in new_fps:
                p = found[fp]
                name = str(p.get("name") or p["type"])[:60]
                cc = geo.get(str(p.get("server") or ""), "")
                try:
                    c.execute(
                        """INSERT INTO nodes(fp,name,type,server,port,cc,raw_uri,proxy_json,
                           source_id,first_seen,last_seen)
                           VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
                        (fp, name, p["type"], str(p.get("server") or ""),
                         parser.clean_port(p.get("port")),
                         cc, (parser.to_link(p) or "")[:2000],
                         json.dumps(p, ensure_ascii=False), 0, now, now))
                    added += 1
                except Exception:
                    pass
            c.commit()
    if added:
        db.log_event("import", f"手动导入 {added} 个节点（{kind}）", "ok")
        engine.touch()
    return jresp({"ok": True, "added": added, "dup": dup, "bad": bad,
                  "total": len(proxies), "source_format": kind,
                  "msg": f"新增 {added} · 重复 {dup} · 无效 {bad}"})


# ---------------- 导出（一次性快照文件，给别人导入） ----------------
@app.get("/api/nodes/export/formats")
def export_formats():
    """导出格式清单：无损包 / 各客户端格式 / CSV"""
    return jresp({"formats": nodexport.format_list()})


@app.post("/api/nodes/export/preview")
async def export_preview(req: Request):
    """导出前预览：会导出多少个、都是什么协议/国家。"""
    b = await req.json()
    ids = [int(i) for i in (b.get("ids") or [])]
    scope = (b.get("scope") or "alive").strip()
    filters = dict(b.get("filters") or {})
    if b.get("limit"):
        filters["limit"] = int(b["limit"])
    view = b.get("view") if scope == "view" else None
    return jresp(nodexport.preview(scope="ids" if ids else scope, filters=filters,
                                   ids=ids or None, view=view))


@app.post("/api/nodes/export")
async def nodes_export(req: Request):
    """按范围导出节点为文件。

    body:
      scope   alive | all | vault | dead | ids
      ids     勾选的节点 id（scope=ids 时必填）
      format  见 /api/nodes/export/formats
      filters 与订阅一致的过滤：max_latency/min_latency/countries/types/include/exclude/limit
      limit   额外上限（可选）

    返回文件流，浏览器直接下载；filename 带范围与时间戳，便于对方区分版本。
    """
    b = await req.json()
    fmt = nodexport.normalize_format(b.get("format") or "api-hub-json")
    if fmt not in {f["key"] for f in nodexport.format_list()}:
        raise HTTPException(400, f"不支持的导出格式：{fmt}")
    scope = (b.get("scope") or "alive").strip()
    ids = [int(i) for i in (b.get("ids") or [])]
    filters = dict(b.get("filters") or {})
    if b.get("limit"):
        filters["limit"] = int(b["limit"])

    view = b.get("view") if scope == "view" else None
    nodes = nodexport.select_nodes(
        scope="ids" if ids else scope, filters=filters, ids=ids or None, view=view)
    if not nodes:
        raise HTTPException(400, "当前筛选条件下没有节点可导出")

    body, ct, fname = nodexport.render(fmt, nodes, scope="ids" if ids else scope)
    # shadowrocket conf / singbox 可能跳过客户端不支持传输层的节点，
    # 计数按文件实际内容算；跳过时在日志里点名，不让用户对不上数
    n_out = nodexport.export_count(fmt, nodes, body)
    if n_out < len(nodes):
        db.log_event("export", f"导出 {n_out} 个节点（{fmt}，跳过 {len(nodes) - n_out} "
                               f"个客户端不支持的传输层）", "info")
    else:
        db.log_event("export", f"导出 {n_out} 个节点（{fmt}）", "info")
    return Response(content=body.encode("utf-8"), media_type=ct, headers={
        "Content-Disposition": f'attachment; filename="{fname}"',
        "X-Export-Count": str(n_out),
    })


@app.get("/api/nodes/dups")
def nodes_dups():
    """疑似同源节点：相同 server+port+type 视为同一物理出口，只保留一个。

    公开频道重复转发很常见，池子里常有几十个「同一机场不同备注」的节点，
    白占测试轮次。这里按 server+port+type 分组给出重复组。
    """
    with db.conn() as c:
        rows = [dict(r) for r in c.execute(
            """SELECT server, port, type, COUNT(*) n,
                      GROUP_CONCAT(id) ids, GROUP_CONCAT(name, ' | ') names
               FROM nodes GROUP BY server, port, type HAVING n > 1
               ORDER BY n DESC LIMIT 300""")]
    total_extra = sum(r["n"] - 1 for r in rows)
    return jresp({"groups": rows, "extra": total_extra,
                  "msg": f"{len(rows)} 组重复，可清理 {total_extra} 个"})


@app.post("/api/nodes/dups/prune")
async def nodes_dups_prune(req: Request):
    """清理重复节点：每组只保留延迟最好的（或最早入库的）"""
    b = await req.json()
    keep = b.get("keep") or "best"   # best | oldest | newest
    order = {"best": "best_latency IS NULL, best_latency ASC",
             "oldest": "first_seen ASC",
             "newest": "first_seen DESC"}.get(keep, "best_latency IS NULL, best_latency ASC")
    removed = 0
    with db.conn() as c:
        groups = c.execute(
            """SELECT server, port, type FROM nodes
               GROUP BY server, port, type HAVING COUNT(*) > 1""").fetchall()
        for g in groups:
            rows = c.execute(
                f"""SELECT id FROM nodes WHERE server=? AND port=? AND type=?
                    ORDER BY {order}""",
                (g["server"], g["port"], g["type"])).fetchall()
            drop = [r["id"] for r in rows[1:]]
            for nid in drop:
                c.execute("DELETE FROM node_checks WHERE node_id=?", (nid,))
                c.execute("DELETE FROM nodes WHERE id=?", (nid,))
                removed += 1
        c.commit()
    if removed:
        db.log_event("cleanup", f"清理重复节点 {removed} 个", "warn")
        engine.touch()
    return jresp({"ok": True, "removed": removed, "msg": f"已清理 {removed} 个重复节点"})


@app.get("/api/nodes/{node_id}")
def node_detail(node_id: int):
    with db.conn() as c:
        row = c.execute("SELECT * FROM nodes WHERE id=?", (node_id,)).fetchone()
        if not row:
            raise HTTPException(404, "节点不存在")
        node = dict(row)
        node["proxy"] = json.loads(node["proxy_json"])
        events = [dict(r) for r in c.execute(
            "SELECT ts,type,level,message FROM events WHERE node_id=? ORDER BY id DESC LIMIT 30",
            (node_id,))]
    node["per_target"] = json.loads(node["per_target"]) if node["per_target"] else {}
    node.pop("proxy_json", None)
    return jresp({"node": node, "events": events, "trend": node_trend(node_id)})


def node_trend(node_id: int, hours: int = 168, buckets: int = 42):
    """节点历史趋势：按时间分桶，返回每桶的平均/最佳延迟与成功率。

    默认 7 天、42 个桶（每桶 4 小时）。走 idx_checks_node 索引。
    """
    now = time.time()
    since = now - hours * 3600
    span = max(1.0, (now - since) / buckets)
    with db.conn() as c:
        rows = c.execute(
            "SELECT ts, ok, latency_ms FROM node_checks WHERE node_id=? AND ts>=? ORDER BY ts",
            (node_id, since)).fetchall()
    out = []
    i = 0
    n = len(rows)
    for b in range(buckets):
        lo = since + b * span
        hi = lo + span
        grp = []
        while i < n and rows[i]["ts"] < hi:      # rows 有序，单次扫描，不用每个桶过滤一遍
            if rows[i]["ts"] >= lo:
                grp.append(rows[i])
            i += 1
        if not grp:
            out.append({"t": round(lo), "n": 0, "ok": 0,
                        "avg": None, "best": None, "rate": None})
            continue
        oks = [r for r in grp if r["ok"]]
        lats = [r["latency_ms"] for r in oks if r["latency_ms"]]
        out.append({
            "t": round(lo),
            "n": len(grp),
            "ok": len(oks),
            "avg": round(sum(lats) / len(lats)) if lats else None,
            "best": min(lats) if lats else None,
            "rate": round(len(oks) / len(grp) * 100),
        })
    return {"buckets": out, "hours": hours, "span_s": round(span)}


@app.post("/api/nodes/retest")
async def retest(req: Request):
    body = await req.json()
    ids = [int(i) for i in (body.get("ids") or [])]
    ok = engine.retest_nodes(ids)
    return jresp({"ok": ok, "msg": "" if ok else "没有可测节点，或测试实例没能启动"})


@app.post("/api/nodes/{node_id}/fav")
async def fav(node_id: int, req: Request):
    body = await req.json()
    action = body.get("action", "")
    ok, msg = vault.set_fav(node_id, action)
    if not ok:
        raise HTTPException(400, msg)
    return jresp({"ok": True, "msg": msg})


@app.post("/api/nodes/batch")
async def batch(req: Request):
    body = await req.json()
    ids = [int(i) for i in (body.get("ids") or [])]
    action = body.get("action", "")
    if not ids:
        return jresp({"ok": False, "msg": "未选择节点"})
    if action == "retest":
        ok = engine.retest_nodes(ids)
        return jresp({"ok": ok, "msg": "" if ok else "测试实例没能启动，稍后再试"})
    if action in ("lock", "unlock", "ban", "unban"):
        n = 0
        for i in ids:
            ok, _ = vault.set_fav(i, action)
            n += 1 if ok else 0
        return jresp({"ok": True, "msg": f"已处理 {n} 个节点"})
    return jresp({"ok": False, "msg": "未知操作"})


# ---------------- 轮次 / 事件 ----------------
@app.get("/api/rounds")
def rounds(limit: int = 50):
    with db.conn() as c:
        rows = [dict(r) for r in c.execute(
            """SELECT id,started,finished,status,trigger,raw,uniq,prescreen,tested,usable,error,stats
               FROM rounds ORDER BY id DESC LIMIT ?""", (min(200, limit),))]
    return jresp({"rounds": rows})


@app.get("/api/rounds/{round_id}")
def round_detail(round_id: int):
    with db.conn() as c:
        row = c.execute("SELECT * FROM rounds WHERE id=?", (round_id,)).fetchone()
        if not row:
            raise HTTPException(404, "轮次不存在")
    return jresp({"round": dict(row)})


@app.get("/api/events")
def events(type: str = "", level: str = "", limit: int = 200, before_id: int = 0, round_id: int = 0):
    where, args = [], []
    if type:
        where.append("type=?")
        args.append(type)
    if level:
        where.append("level=?")
        args.append(level)
    if round_id:
        where.append("round_id=?")
        args.append(round_id)
    if before_id:
        where.append("id<?")
        args.append(before_id)
    w = ("WHERE " + " AND ".join(where)) if where else ""
    with db.conn() as c:
        rows = [dict(r) for r in c.execute(
            f"SELECT * FROM events {w} ORDER BY id DESC LIMIT ?", (*args, min(500, limit)))]
    return jresp({"events": rows})


@app.get("/api/run/status")
def run_status():
    """一次请求带回三样东西：轮次进度、数据版本号、距下次测试的秒数。
    前端只轮询这一个接口，版本号没变就不重新拉数据。"""
    st = engine.get_state()
    st["next_run_in"] = max(0, int(scheduler.next_run_at() - time.time()))
    # 顶栏常驻的「可用 N 个」：按 alive 索引数一下，不到 1ms
    with db.conn() as c:
        st["alive"] = c.execute("SELECT COUNT(*) FROM nodes WHERE alive=1").fetchone()[0]
    return jresp(st)


@app.post("/api/run")
def run_now():
    ok, msg = scheduler.manual_run()
    return jresp({"ok": ok, "msg": msg})


@app.post("/api/run/cancel")
def run_cancel():
    ok = engine.cancel_round()
    return jresp({"ok": ok, "msg": "已请求停止" if ok else "当前没有在跑的轮次"})


# ---------------- 测速 ----------------
@app.post("/api/speed/test")
async def speed_test(req: Request):
    """在后台对收藏节点（或指定节点）做下载测速。进度见 /api/speed/status。
    带 wait=1 时等任务结束再返回（给还没刷新的旧页面兜底）。"""
    b = await req.json()
    ids = b.get("ids") or None
    only_fav = bool(b.get("only_fav", not ids))
    size_mb = float(b.get("size_mb") or 2)
    limit = int(b.get("limit") or 40)
    ok, msg = speed.start(ids=ids, only_fav=only_fav, size_mb=size_mb, limit=limit)
    if not ok:
        raise HTTPException(400, msg)
    if b.get("wait"):
        deadline = time.time() + 540
        while speed.status()["running"] and time.time() < deadline:
            time.sleep(0.5)
        r = speed.status()["result"] or {"ok": False, "msg": "测速超时"}
        if not r.get("ok"):
            raise HTTPException(400, r.get("msg") or "测速失败")
        return jresp(r)
    return jresp({"ok": True, "started": True, "msg": msg})


@app.get("/api/speed/status")
def speed_status():
    return jresp(speed.status())


# ---------------- 目标网站 / 来源 ----------------
@app.get("/api/meta")
def meta():
    """前端筛选/导出的枚举值：协议、国家、格式清单"""
    with db.conn() as c:
        types = [r[0] for r in c.execute(
            "SELECT DISTINCT type FROM nodes WHERE type<>'' ORDER BY type")]
        ccs = [r[0] for r in c.execute(
            "SELECT DISTINCT cc FROM nodes WHERE cc<>'' ORDER BY cc")]
        total = c.execute("SELECT COUNT(*) FROM nodes").fetchone()[0]
        alive = c.execute("SELECT COUNT(*) FROM nodes WHERE alive=1").fetchone()[0]
    return jresp({"types": types, "countries": ccs, "total": total, "alive": alive,
                  "formats": [{"key": k, "clients": subs.FORMAT_CLIENTS.get(k, ""),
                               "ext": subs.FORMAT_META[k][1]} for k in subs.FORMATS]})


@app.get("/api/targets")
def targets_list():
    with db.conn() as c:
        rows = [dict(r) for r in c.execute("SELECT * FROM targets ORDER BY sort,id")]
    return jresp({"targets": rows})


@app.post("/api/targets")
async def targets_create(req: Request):
    b = await req.json()
    name, url = (b.get("name") or "").strip(), (b.get("url") or "").strip()
    if not name or not url.startswith("http"):
        raise HTTPException(400, "名称与 http(s) URL 必填")
    with db.conn() as c:
        c.execute("INSERT INTO targets(name,url,timeout_s,enabled,sort) VALUES(?,?,?,1,99)",
                  (name, url, int(b.get("timeout_s") or 5)))
        c.commit()
    db.log_event("system", f"新增目标网站：{name}")
    engine.touch()
    return jresp({"ok": True})


@app.patch("/api/targets/{tid}")
async def targets_update(tid: int, req: Request):
    b = await req.json()
    fields = []
    args = []
    for k in ("name", "url"):
        if b.get(k):
            fields.append(f"{k}=?")
            args.append(b[k].strip())
    for k in ("timeout_s", "enabled", "sort"):
        if k in b:
            fields.append(f"{k}=?")
            args.append(int(b[k]))
    if not fields:
        return jresp({"ok": False})
    with db.conn() as c:
        c.execute(f"UPDATE targets SET {','.join(fields)} WHERE id=?", (*args, tid))
        c.commit()
    engine.touch()
    return jresp({"ok": True})


@app.delete("/api/targets/{tid}")
def targets_delete(tid: int):
    with db.conn() as c:
        c.execute("DELETE FROM targets WHERE id=?", (tid,))
        c.commit()
    engine.touch()
    return jresp({"ok": True})


@app.get("/api/sources")
def sources_list():
    with db.conn() as c:
        rows = [dict(r) for r in c.execute("SELECT * FROM sources ORDER BY kind,name")]
    return jresp({"sources": rows})


@app.post("/api/sources")
async def sources_create(req: Request):
    b = await req.json()
    kind = b.get("kind", "tg")
    name = (b.get("name") or "").strip()
    if kind not in ("tg", "feed") or not name:
        raise HTTPException(400, "kind 必须是 tg/feed，名称必填")
    if kind == "feed" and not (b.get("url") or "").startswith("http"):
        raise HTTPException(400, "订阅源需要 http(s) URL")
    with db.conn() as c:
        c.execute("INSERT INTO sources(kind,name,url,enabled) VALUES(?,?,?,1)",
                  (kind, name, (b.get("url") or "").strip()))
        c.commit()
    db.log_event("system", f"新增来源：{name}")
    return jresp({"ok": True})


@app.patch("/api/sources/{sid}")
async def sources_update(sid: int, req: Request):
    b = await req.json()
    fields, args = [], []
    for k in ("name", "url"):
        if k in b:
            fields.append(f"{k}=?")
            args.append((b[k] or "").strip())
    if "enabled" in b:
        fields.append("enabled=?")
        args.append(int(b["enabled"]))
    if not fields:
        return jresp({"ok": False})
    with db.conn() as c:
        c.execute(f"UPDATE sources SET {','.join(fields)} WHERE id=?", (*args, sid))
        c.commit()
    return jresp({"ok": True})


@app.delete("/api/sources/{sid}")
def sources_delete(sid: int):
    with db.conn() as c:
        c.execute("DELETE FROM sources WHERE id=?", (sid,))
        c.commit()
    return jresp({"ok": True})


# ---------------- 设置 / 订阅 ----------------
@app.get("/api/settings")
def settings_get():
    return jresp(db.get_settings())


@app.post("/api/settings")
async def settings_set(req: Request):
    b = await req.json()
    db.set_settings(b)
    return jresp({"ok": True})


@app.get("/api/subs")
def subs_get():
    with db.conn() as c:
        rows = [dict(r) for r in c.execute("SELECT * FROM subs")]
        # 每条订阅现在实际能发出多少个节点——主页要显示，也是用户最关心的数
        alive = c.execute("SELECT COUNT(*) FROM nodes WHERE alive=1").fetchone()[0]
        vault_n = c.execute(
            "SELECT COUNT(*) FROM nodes WHERE alive=1 AND fav_status IN ('active','locked')").fetchone()[0]
    for s in rows:
        s["filters"] = json.loads(s["filters"] or "{}")
        s["count"] = vault_n if s["kind"] == "vault" else alive
    formats = [{"key": k, "clients": subs.FORMAT_CLIENTS.get(k, ""),
                "ext": subs.FORMAT_META[k][1]} for k in subs.FORMATS]
    return jresp({"subs": rows, "formats": formats})


@app.post("/api/subs/{kind}")
async def subs_set(kind: str, req: Request):
    if kind not in ("realtime", "vault"):
        raise HTTPException(404, "未知订阅")
    b = await req.json()
    subs.update_sub(kind, b.get("format", "clash"), b.get("filters") or {})
    return jresp({"ok": True})


@app.post("/api/subs/{kind}/retoken")
def subs_retoken(kind: str):
    if kind not in ("realtime", "vault"):
        raise HTTPException(404, "未知订阅")
    token = subs.retoken(kind)
    db.log_event("sub", f"重建订阅 token：{kind}", "warn")
    return jresp({"ok": True, "token": token})


@app.get("/sub/{token}")
def sub_download(token: str, fmt: str = ""):
    """订阅内容。?fmt= 指定输出格式（见 subs.render），不带就用订阅保存的格式。"""
    with db.conn() as c:
        row = c.execute("SELECT * FROM subs WHERE token=?", (token,)).fetchone()
    if not row:
        raise HTTPException(404, "订阅不存在（token 可能已重建）")
    if fmt and fmt not in subs.FORMATS:
        raise HTTPException(404, "不认识的订阅格式")
    body, ct, fname = subs.render(row["kind"], fmt or None)
    return Response(content=body, media_type=ct, headers={
        "Content-Disposition": f'attachment; filename="{fname}"',
        "profile-update-interval": "1",
    })


_net_cache: dict = {"ts": 0.0, "data": None}


@app.get("/api/net/addrs")
def net_addrs():
    """列出本机可用来访问本服务的地址。

    手机扫码/访问需要局域网 IP，而不是 127.0.0.1。这里把本机所有
    非回环 IPv4 地址连同端口一起返回，前端让用户选一个再生成二维码。
    netstat 一次要半秒到一秒，结果缓存 15 秒——展开二维码时前端会连着请求两次。
    """
    if _net_cache["data"] is not None and time.time() - _net_cache["ts"] < 15:
        return jresp(_net_cache["data"])
    port = int(db.get_setting("listen_port", 8770) or 8770)
    addrs = []
    seen = set()

    # 1) 主机名解析出的地址（通常包含主要网卡）
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ip and not ip.startswith("127.") and ip not in seen:
                seen.add(ip)
                addrs.append(ip)
    except Exception:
        pass

    # 2) UDP 探针：连一个外部地址但不发包，拿到默认出口网卡的 IP
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.settimeout(0.2)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        if ip and not ip.startswith("127.") and ip not in seen:
            seen.add(ip)
            addrs.insert(0, ip)      # 默认出口网卡排最前
    except Exception:
        pass

    # 过滤掉 169.254.*（链路本地地址，手机连不上）
    addrs = [a for a in addrs if not a.startswith("169.254.")]

    # 判断是否监听在 0.0.0.0（否则局域网访问不了）
    lan_ok = True
    try:
        out = subprocess.run(["netstat", "-ano"], capture_output=True, text=True, timeout=3).stdout
        lan_ok = f"0.0.0.0:{port}" in out
    except Exception:
        pass

    _net_cache["data"] = {
        "port": port,
        "lan_enabled": lan_ok,
        "addrs": [{"ip": a, "url": f"http://{a}:{port}", "qr": f"http://{a}:{port}/sub/{{token}}"}
                  for a in addrs],
    }
    _net_cache["ts"] = time.time()
    return jresp(_net_cache["data"])


def sub_link(row, fmt: str = "", root: str = "") -> str:
    """一条订阅链接：/sub/<token>[?fmt=...]。root 是访问地址（含端口），不带末尾斜杠。"""
    url = f"{(root or base_url()).rstrip('/')}/sub/{row['token']}"
    return f"{url}?fmt={fmt}" if fmt and fmt != (row["format"] or "") else url


@app.get("/api/subs/{kind}/preview")
def subs_preview(kind: str, filters: str = ""):
    """这条订阅现在会发出什么：数量、国家、协议、延迟分布、最快的几个。

    不带 filters 就按已保存的条件算（订阅页的「里面有什么」）；带了就按传来的
    算（筛选面板里边改边看会发出多少个）。cc_all / types_all 是不加国家、协议
    条件时的分布，给筛选面板列可选项用。"""
    if kind not in ("realtime", "vault"):
        raise HTTPException(404, "未知订阅")
    with db.conn() as c:
        row = c.execute("SELECT * FROM subs WHERE kind=?", (kind,)).fetchone()
    if not row:
        raise HTTPException(404, "订阅不存在")
    try:
        flt = json.loads(filters) if filters else json.loads(row["filters"] or "{}")
    except Exception:
        flt = {}
    if not isinstance(flt, dict):
        flt = {}
    nodes = subs.node_pool(kind, flt)
    # 只去掉国家 / 协议两个条件再算一遍，得到「可选的范围」
    loose = {k: v for k, v in flt.items() if k not in ("countries", "types")}
    pool = nodes if not (flt.get("countries") or flt.get("types")) else subs.node_pool(kind, loose)

    def dist(rows, key, upper=False):
        out: dict = {}
        for n in rows:
            k = (n[key] or "").upper() if upper else (n[key] or "")
            if k:
                out[k] = out.get(k, 0) + 1
        return sorted(out.items(), key=lambda kv: -kv[1])

    lat = sorted(n["best_latency"] for n in nodes if n["best_latency"])
    mid = (lat[len(lat) // 2] if len(lat) % 2 else (lat[len(lat) // 2 - 1] + lat[len(lat) // 2]) / 2) if lat else None
    return jresp({
        "kind": kind, "format": row["format"], "filters": flt, "count": len(nodes), "pool": len(pool),
        "countries": dist(nodes, "cc", True)[:10], "types": dist(nodes, "type"),
        "cc_all": dist(pool, "cc", True), "types_all": dist(pool, "type"),
        "lat": {"min": lat[0] if lat else None, "mid": mid, "max": lat[-1] if lat else None},
        "fastest": [{"id": n["id"], "name": n["name"], "cc": n["cc"] or "", "lat": n["best_latency"]}
                    for n in nodes[:6]],
    })


@app.get("/api/subs/{kind}/qr")
def subs_qr(kind: str, scale: int = 4, base: str = "", fmt: str = ""):
    """订阅链接的二维码（内联 SVG）。

    base 参数指定二维码里编码的访问地址。手机扫码要的是局域网 IP，
    用 127.0.0.1 编出来的码扫了也连不上，所以允许显式传 base，
    不传时回退到按请求头推断。fmt 是这条链接的输出格式，见 sub_link。
    """
    if kind not in ("realtime", "vault"):
        raise HTTPException(404, "未知订阅")
    if fmt and fmt not in subs.FORMATS:
        raise HTTPException(404, "不认识的订阅格式")
    with db.conn() as c:
        row = c.execute("SELECT * FROM subs WHERE kind=?", (kind,)).fetchone()
    if not row:
        raise HTTPException(404, "订阅不存在")
    url = sub_link(row, fmt, base)
    svg = qr.svg(url, scale=max(2, min(10, scale)))
    if not svg:
        raise HTTPException(503, "二维码组件不可用（pip install segno）")
    return jresp({"ok": True, "url": url, "svg": svg, "kind": kind})


def base_url() -> str:
    """当前服务的对外地址。默认用请求头里的 host，
    这样局域网里用手机扫也能连通；没有 host 时退回配置项。"""
    req = _current_request.get()
    if req is not None:
        host = req.headers.get("host")
        if host:
            scheme = req.headers.get("x-forwarded-proto") or "http"
            return f"{scheme}://{host}"
    return str(db.get_setting("public_base_url", "") or "http://127.0.0.1:8770").rstrip("/")


# ---------------- 告警 / Webhook / 备份 / 数据维护 ----------------
@app.get("/api/alerts")
def alerts_list(limit: int = 50):
    with db.conn() as c:
        rows = [dict(r) for r in c.execute(
            "SELECT * FROM alerts ORDER BY id DESC LIMIT ?", (min(200, limit),))]
    return jresp({"alerts": rows})


@app.post("/api/alerts/ack")
def alerts_ack():
    with db.conn() as c:
        c.execute("UPDATE alerts SET acked=1 WHERE acked=0")
        c.commit()
    return jresp({"ok": True})


@app.post("/api/webhook/test")
def webhook_test():
    return jresp(notify.test_webhook(db.get_settings()))


@app.post("/api/backup")
def backup():
    ts = time.strftime("%Y%m%d-%H%M%S")
    dest = db.DATA / "backups"
    dest.mkdir(exist_ok=True)
    target = dest / f"api-hub-{ts}.db"
    with db.conn() as c:
        c.execute("VACUUM INTO ?", (str(target),))
    db.log_event("system", f"手动备份：{target.name}")
    return jresp({"ok": True, "path": str(target)})


@app.get("/api/maintenance/status")
def maintenance_status():
    return jresp(maint.status())


@app.post("/api/maintenance/purge")
def maintenance_purge():
    """立即按保留策略清一次（不等下一轮结束）"""
    if engine.STATE.get("running"):
        raise HTTPException(409, "测试轮次进行中，等它跑完会自动清理")
    r = maint.purge(db.get_settings())
    if r["checks"] or r["nodes"] or r["events"]:
        db.log_event("cleanup", f"手动清理：明细 {r['checks']} 行、死节点 {r['nodes']} 个", "warn")
    maint.ensure_round_index()
    engine.touch()
    return jresp({"ok": True, "msg": f"清理完成：明细 {r['checks']:,} 行、死节点 {r['nodes']:,} 个",
                  "detail": r, "status": maint.status(max_age=0)})


@app.post("/api/maintenance/vacuum")
def maintenance_vacuum():
    """回收磁盘空间。清理只把页标记成空闲，文件不会自己变小。"""
    if engine.STATE.get("running"):
        raise HTTPException(409, "测试轮次进行中，整理数据库要独占库，稍后再试")
    r = maint.vacuum()
    db.log_event("system", f"整理数据库：{r['before'] / 1048576:.0f}MB → {r['after'] / 1048576:.0f}MB")
    return jresp({"ok": True, "msg": f"{r['before'] / 1048576:.0f}MB → {r['after'] / 1048576:.0f}MB",
                  "status": maint.status(max_age=0)})


@app.get("/api/geo")
def geo_test():
    return jresp({"cc_flags": True})


class _CachedStatic:
    """前端页面和静态资源从这里发，读过一次就留在内存里。

    StaticFiles 每个请求都要去线程池里读盘，gzip 中间件再切一次线程去压缩。磁盘本身
    很快（读一个 css 0.3ms），慢的是这两次线程切换：本机实测一个 3KB 的 css 要 12ms
    （中间件换成纯 ASGI 之前是 17ms），一个页面 27 个文件就是 300 多毫秒；跑批时线程池
    被占着，还会更久。

    这里每个请求只在事件循环里 stat 一次（约 0.1ms）确认文件没改，没改就直接发内存里
    的副本（gzip 副本也备好）。所以改了前端文件，刷新页面就生效，不用重启服务。
    实测一个 css 从 12ms 降到 8ms——已经和这台机器的地板一样快（空接口 6ms 左右）。

    只接普通的 GET / HEAD。带 Range 的（拖动进度条）、目录、找不到的，原样交给
    StaticFiles。响应头沿用 FileResponse 的（类型、ETag、Last-Modified），304 的判断
    也用它自己的，和之前完全一样。"""

    MIN_GZIP = 1500            # 与原来的 gzip 中间件一致
    MAX_CACHE = 4 << 20        # 超过 4MB 的文件不进内存

    def __init__(self, directory: Path):
        self._sf = StaticFiles(directory=str(directory), html=True)
        # 文件路径 → (修改时间, 大小, 原文, gzip 副本或 None)
        self._files: dict[str, tuple[int, int, bytes, bytes | None]] = {}

    @staticmethod
    def _load(path: str) -> bytes:
        with open(path, "rb") as f:
            return f.read()

    async def __call__(self, scope, receive, send):
        if (scope["type"] != "http" or scope["method"] not in ("GET", "HEAD")
                or any(k == b"range" for k, _ in scope["headers"])):
            await self._sf(scope, receive, send)
            return
        sf = self._sf
        rel = sf.get_path(scope)
        full, st = sf.lookup_path(rel)
        if st is not None and stat.S_ISDIR(st.st_mode):
            full, st = sf.lookup_path(os.path.join(rel, "index.html"))
        if st is None or not stat.S_ISREG(st.st_mode) or st.st_size > self.MAX_CACHE:
            await sf(scope, receive, send)
            return
        hit = self._files.get(full)
        if hit is None or hit[0] != st.st_mtime_ns or hit[1] != st.st_size:
            try:
                data = await run_in_threadpool(self._load, full)
            except OSError:
                await sf(scope, receive, send)      # 刚好被删了：让它按 404 处理
                return
            hit = self._files[full] = (st.st_mtime_ns, st.st_size, data,
                                       gzip.compress(data, 5) if len(data) >= self.MIN_GZIP else None)
        req = Headers(scope=scope)
        resp = FileResponse(full, stat_result=st)    # 只借它的响应头，不让它读盘
        if sf.is_not_modified(resp.headers, req):
            await send({"type": "http.response.start", "status": 304,
                        "headers": NotModifiedResponse(resp.headers).raw_headers})
            await send({"type": "http.response.body", "body": b""})
            return
        # content-length 必须是实际发出去的字节数。发 gzip 副本时它比原文件短，
        # 沿用 FileResponse 的头就会对不上：浏览器直接判 ERR_CONTENT_LENGTH_MISMATCH。
        headers = [(k, v) for k, v in resp.raw_headers if k != b"content-length"]
        body = hit[2]
        if hit[3] is not None and "gzip" in req.get("accept-encoding", ""):
            body = hit[3]
            headers += [(b"content-encoding", b"gzip"), (b"vary", b"accept-encoding")]
        headers.append((b"content-length", str(len(body)).encode()))
        await send({"type": "http.response.start", "status": 200, "headers": headers})
        await send({"type": "http.response.body", "body": b"" if scope["method"] == "HEAD" else body})


app.mount("/", _CachedStatic(WEB))
