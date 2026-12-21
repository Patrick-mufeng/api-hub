# -*- coding: utf-8 -*-
"""测试引擎 v3.1：采集 → 指纹去重 → 端口预筛 → mihomo 矩阵测试 → 收藏 → 告警 → 保留策略

v3 的一轮要 2~4.5 小时（实测第 172 轮 4 小时 34 分，矩阵测试占 265 分钟），
慢的根因不是哪行代码，而是把时间全花在了必然失败的节点上：
  6.4 万次探测只有 130 次成功；池子里 91.6% 的节点从没通过一次，
  其中 12,705 个已经连败 51 轮以上，每轮照样全价重测。

这一版对着这些数字改，口径（怎么算连通、怎么算延迟）没动：

  1. 新节点入库当轮就测。旧逻辑把「入库预筛」当成了测试，新节点要等
     下一轮才进矩阵——免费节点里最新鲜的一批反而最晚出结果。
  2. 预筛按「服务器 + 端口」去重。同一台机器的同一个端口，TCP 通不通
     跟凭据无关，探一次结果给所有节点共用（死节点里 10,604 个只对应
     6,395 个端点）。DNS 一轮内每个主机只解析一次。
  3. 连败节点降频。连败 3 轮起每 2 轮测一次，10 轮起每 4 轮，30 轮起
     每 8 轮。节点真复活了最多晚 8 轮发现，换来每轮少测八成死节点。
     被跳过的节点不动任何字段——未测不等于失败。
  4. 从没成功过的节点，首个目标等满超时才失败就判本轮失败（见 probe.py）。
  5. 矩阵测试换成单线程异步探测器，在途的是请求预算而不是线程数。
  6. 落库改批量写；明细只给「成功过或在收藏」的节点记。
  7. 轮次结束执行保留策略（见 maint.py），并把这一轮的统计快照写进
     rounds.stats，总览页不用再扫明细表。
"""
from __future__ import annotations

import asyncio
import json
import socket
import struct
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

from . import collect, db, maint, mihomo, parser, probe, vault

STATE = {"running": False, "round_id": 0, "trigger": "", "stage": "idle",
         "progress": 0.0, "started": 0.0, "msg": "",
         "stage_label": "", "done": 0, "total": 0, "eta": 0.0, "stages": {}}
_STATE_LOCK = threading.Lock()
_VERSION = [0]            # 节点数据版本号：任何写入后 +1，前端据此决定要不要刷新
_VERSION_LOCK = threading.Lock()
_current: list = []       # 当前轮次的 Ctx，供取消使用
UDP_TYPES = ("hysteria2", "tuic")

# 阶段：中文名 → 进度区间。前端据此画步骤条，不用各自翻译。
STAGES = {
    "collect":    ("采集", 0.00, 0.12),
    "parse":      ("解析去重", 0.12, 0.14),
    "prescreen":  ("端口预筛", 0.14, 0.34),
    "matrix":     ("矩阵测试", 0.34, 0.93),
    "store":      ("写入结果", 0.93, 0.97),
    "vault":      ("收藏与清理", 0.97, 1.00),
}


def _set_state(**kw):
    with _STATE_LOCK:
        for k, v in kw.items():
            if v is not None:
                STATE[k] = v


def get_state() -> dict:
    with _STATE_LOCK:
        st = dict(STATE)
    st["v"] = _VERSION[0]
    return st


def touch():
    """节点数据变了。所有改节点表的入口（重测、收藏、导入、清理）都要调。"""
    with _VERSION_LOCK:
        _VERSION[0] += 1


def cancel_round() -> bool:
    """请求停止当前轮次。停止后测完的结果不落库，轮次记为 cancelled。"""
    with _STATE_LOCK:
        ctx = _current[0] if _current else None
    if ctx is None or ctx.cancelled:
        return False
    ctx.cancelled = True
    _set_state(msg="正在停止本轮…")
    return True


class Ctx:
    """一轮运行的上下文：日志行 + 取消位 + 进度 + 跑批期事件队列"""

    def __init__(self, round_id: int):
        self.round_id = round_id
        self.lines: list[str] = []
        self.events: list[tuple] = []
        self.cancelled = False
        self.lock = threading.Lock()
        self.timings: dict = {}          # 各阶段耗时（秒）
        self._cur = ""
        self._t0 = time.perf_counter()

    def log(self, msg: str):
        stamp = time.strftime("%H:%M:%S")
        with self.lock:
            self.lines.append(f"[{stamp}] {msg}")
        _set_state(msg=msg)

    def stage(self, name: str, msg: str = ""):
        now = time.perf_counter()
        if self._cur:
            self.timings[self._cur] = self.timings.get(self._cur, 0.0) + now - self._t0
        self._cur, self._t0 = name, now
        _set_state(stage=name, stage_label=STAGES[name][0], progress=STAGES[name][1],
                   msg=msg or STAGES[name][0], done=0, total=0, eta=0.0)

    def progress(self, done: int, total: int, elapsed: float):
        """当前阶段内的进度。eta 按本阶段已用的速度外推。"""
        if not total or self._cur not in STAGES:
            return
        lo, hi = STAGES[self._cur][1:]
        done = min(done, total)
        eta = elapsed / done * (total - done) if done else 0.0
        _set_state(progress=lo + (hi - lo) * done / total, done=done, total=total, eta=eta,
                   msg=f"{STAGES[self._cur][0]} {done:,} / {total:,}")

    def close_timing(self):
        if self._cur:
            self.timings[self._cur] = self.timings.get(self._cur, 0.0) + time.perf_counter() - self._t0
            self._cur = ""

    def queue_event(self, message: str, level: str = "info", node_id: int = 0, data: str = "",
                    type_: str = ""):
        with self.lock:
            self.events.append((time.time(), type_ or "round", level, node_id, self.round_id,
                                message[:500], data[:2000]))


class _Silent:
    """手动重测用的静默上下文：不留日志、不改进度、不可取消"""

    cancelled = False

    def log(self, msg: str):
        pass

    def progress(self, done: int, total: int, elapsed: float):
        pass

    def queue_event(self, *a, **kw):
        pass


class _Progress:
    """矩阵测试的跨批进度。二分排查时子批次各自接在已完成的部分后面，
    进度条只往前走、不回跳。"""

    def __init__(self, ctx, total: int):
        self.ctx, self.total = ctx, total
        self.done = 0
        self.spent = 0.0

    def child(self):
        base, spent = self.done, self.spent

        def fn(done, total, elapsed):
            self.ctx.progress(base + done, self.total, spent + elapsed)
        return fn

    def add(self, n: int, elapsed: float):
        self.done += n
        self.spent += elapsed


# ---------------- 调度：这一轮测谁 ----------------
def backoff_every(fail_streak: int) -> int:
    """连败节点每隔几轮重测一次"""
    if fail_streak < 3:
        return 1
    if fail_streak < 10:
        return 2
    if fail_streak < 30:
        return 4
    return 8


def _due(n: dict, round_id: int, backoff_on: bool) -> bool:
    """存活、在收藏、连败不足 3 轮的节点每轮必测；其余按连败轮数降频。
    取模里带上节点 id，让不同节点错开轮次，负载摊平。"""
    if n["alive"] or n["fav_status"] in ("active", "locked"):
        return True
    if not backoff_on:
        return True
    k = backoff_every(n["fail_streak"] or 0)
    return k == 1 or (round_id + n["id"]) % k == 0


def _zombie(n: dict, now: float) -> bool:
    """近期没成功过：连败至少 3 轮，且从没通过或最近一次可用已超过一天。
    收藏里的节点永远不算——它们正是要逐个目标看清楚的那批。"""
    if n.get("fav_status") in ("active", "locked") or (n.get("fail_streak") or 0) < 3:
        return False
    last = n.get("last_alive_at") or 0.0
    return last == 0 or now - last > 86400


# ---------------- 端口预筛 ----------------
class _Resolver:
    """一轮内每个主机只解析一次 DNS。只缓存成功结果：解析失败不缓存，
    免得 DNS 抖一下就把同一台主机上的节点全判死。"""

    def __init__(self):
        self._ok: dict = {}
        self._lock = threading.Lock()

    def get(self, host: str, port: int, socktype: int):
        key = (host, socktype)
        with self._lock:
            hit = self._ok.get(key)
        if hit is not None:
            return hit
        try:
            infos = socket.getaddrinfo(host, port, 0, socktype)
        except Exception:
            return None
        with self._lock:
            self._ok[key] = infos
        return infos


def tcp_ok(host: str, port: int, timeout: float, resolver: _Resolver) -> bool:
    infos = resolver.get(host, port, socket.SOCK_STREAM)
    for family, socktype, proto, _cn, addr in (infos or [])[:2]:
        s = socket.socket(family, socktype, proto)
        s.settimeout(timeout)
        try:
            s.connect(addr)
            return True
        except Exception:
            continue
        finally:
            _rst_close(s)
    return False


def _rst_close(s: socket.socket) -> None:
    """连上就关的短连接用 RST 关，不留 TIME_WAIT。

    预筛每个通过的节点都是「connect 成功、马上关闭」，正常关闭会让本机端口
    进 TIME_WAIT 等 4 分钟。一轮几千个通过，白白占掉几千个临时端口。"""
    try:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("HH", 1, 0))
    except OSError:
        pass
    s.close()


def udp_ok(host: str, port: int, timeout: float, resolver: _Resolver) -> bool:
    """QUIC 类节点（hysteria2/tuic）预筛：真的发一个 UDP 包。
    收到回包→活；静默超时→可能被过滤 ICMP，放行交 mihomo 兜底；
    ICMP port unreachable → ConnectionResetError → 判死。"""
    infos = resolver.get(host, port, socket.SOCK_DGRAM)
    if not infos:
        return False
    fam, _, _, _, addr = infos[0]
    s = None
    try:
        s = socket.socket(fam, socket.SOCK_DGRAM)
        s.settimeout(max(0.8, min(timeout, 3.0)))
        s.connect(addr)
        s.send(b"\x00" * 64)
        try:
            s.recv(64)
            return True
        except (socket.timeout, TimeoutError):
            return True
        except OSError:
            return False
    except Exception:
        return False
    finally:
        if s is not None:
            try:
                s.close()
            except Exception:
                pass


def _endpoint(p: dict) -> tuple:
    """预筛的去重键：同一台服务器的同一个端口，探测结果与凭据无关。"""
    return (str(p.get("server") or "").lower(), parser.clean_port(p.get("port")),
            p.get("type") in UDP_TYPES)


def _prescreen(cands: list[dict], timeout: float, ctx, resolver: _Resolver) -> set:
    """cands: [{fp, proxy}]（已校验）。按唯一端点探测，结果按端点共享。
    返回通过的 fp 集合。"""
    by_ep: dict = {}
    for n in cands:
        by_ep.setdefault(_endpoint(n["proxy"]), []).append(n["fp"])
    eps = list(by_ep)
    passed: set = set()
    if not eps:
        return passed

    def probe_ep(ep):
        host, port, is_udp = ep
        if not host or port <= 0:
            return False
        return udp_ok(host, port, timeout, resolver) if is_udp else tcp_ok(host, port, timeout, resolver)

    ctx.progress(0, len(eps), 0.0)
    t0 = time.perf_counter()
    done = 0
    with ThreadPoolExecutor(max_workers=200) as ex:
        futs = {ex.submit(probe_ep, ep): ep for ep in eps}
        for fut in as_completed(futs):
            if ctx.cancelled:
                break
            ep = futs[fut]
            try:
                ok = fut.result()
            except Exception:
                ok = False
            if ok:
                passed.update(by_ep[ep])
            done += 1
            if done % 100 == 0 or done == len(eps):
                ctx.progress(done, len(eps), time.perf_counter() - t0)
    return passed


# ---------------- 主流程 ----------------
def run_round(trigger: str = "schedule") -> int:
    """跑一整轮。返回 round_id。同一时间只允许一轮（scheduler 保证）。"""
    cfg = db.get_settings()
    with db.conn() as c:
        cur = c.execute("INSERT INTO rounds(started,status,trigger) VALUES(?, 'running', ?)",
                        (time.time(), trigger))
        round_id = cur.lastrowid
        c.commit()
    ctx = Ctx(round_id)
    with _STATE_LOCK:
        _current[:] = [ctx]
    started = time.time()
    _set_state(running=True, round_id=round_id, trigger=trigger, stage="collect",
               stage_label=STAGES["collect"][0], progress=0.0, started=started, msg="",
               done=0, total=0, eta=0.0, stages={})
    error = ""
    stats: dict = {}
    try:
        stats = _run_round_body(ctx, cfg, round_id)
    except Exception as e:
        error = f"{type(e).__name__}: {e}"
        ctx.log(f"本轮失败：{error}")
        ctx.queue_event(f"本轮运行失败：{type(e).__name__}", "critical",
                        data=error[:500], type_="error")
    finally:
        _finish_round(ctx, cfg, round_id, error, stats, started)
        with _STATE_LOCK:
            _current[:] = []
    return round_id


def _run_round_body(ctx: Ctx, cfg: dict, round_id: int) -> dict:
    backoff_on = bool(int(cfg.get("cold_backoff", 1) or 0))
    stats: dict = {}

    # ---- 1. 采集 ----
    ctx.stage("collect")
    with db.conn() as c:
        sources = [dict(r) for r in c.execute("SELECT * FROM sources WHERE enabled=1")]
    ctx.log(f"开始采集：{sum(1 for s in sources if s['kind'] == 'tg')} 个 TG 频道 + "
            f"{sum(1 for s in sources if s['kind'] == 'feed')} 个订阅源")
    raw, counts = collect.collect_sources(sources, int(cfg.get("tg_pages", 2)), ctx.log)
    ctx.log(f"采集完成：{len(raw)} 条原始链接")

    # 来源健康度
    with db.conn() as c:
        for s in sources:
            n = counts.get(s["id"], 0)
            if n > 0:
                c.execute("UPDATE sources SET last_fetch=?,last_count=?,ok_streak=ok_streak+1,fail_streak=0 WHERE id=?",
                          (time.time(), n, s["id"]))
            else:
                c.execute("UPDATE sources SET last_fetch=?,last_count=0,ok_streak=0,fail_streak=fail_streak+1 WHERE id=?",
                          (time.time(), s["id"]))
        bad = c.execute("SELECT name,fail_streak FROM sources WHERE enabled=1 AND fail_streak>=?",
                        (int(cfg.get("alert_source_fails", 2)),)).fetchall()
        c.commit()
    for s in bad:
        ctx.queue_event(f"来源连续失败 {s['fail_streak']} 轮：{s['name']}", "warn", type_="collect")

    # ---- 2. 解析 + 指纹去重 ----
    #      一轮两万多条链接里大半是各来源互相重复的。同一条字符串只解析一次：
    #      解析是纯计算，会占住解释器锁，这段时间里网页接口要慢到零点几秒。
    ctx.stage("parse")
    uniq: dict[str, tuple[str, dict]] = {}
    bad_count = 0
    # 原始链接 → (指纹, 配置)；"bad" 解析出来了但校验不过；"skip" 解析不了
    parsed: dict[str, object] = {}
    for u in raw:
        hit = parsed.get(u, False)
        if hit is False:
            p = parser.parse_uri(u)
            if not p:
                hit = parsed[u] = "skip"
            else:
                ok, _why = parser.validate_proxy(p)
                hit = parsed[u] = (parser.fingerprint(p), p) if ok else "bad"
        if hit == "bad":
            bad_count += 1
        elif hit != "skip" and hit[0] not in uniq:
            uniq[hit[0]] = (u, hit[1])
    ctx.log(f"去重后 {len(uniq)} 个节点（校验剔除 {bad_count} 个坏配置）")
    if ctx.cancelled:
        return stats

    # ---- 3. 这一轮测谁 ----
    #      池子里每个节点都在订阅的候选范围里，不管这轮有没有再抓到，都得定期
    #      重新验证——只测「这轮又抓到的」会让抓到过一次的好节点永远停在旧结果上。
    #      这里只按连败轮数降频；本轮新抓到的节点全部参测。
    with db.conn() as c:
        existing = {r["fp"] for r in c.execute("SELECT fp FROM nodes")}
        pool = [dict(r) for r in c.execute(
            "SELECT id,fp,proxy_json,alive,fail_streak,pass_streak,last_alive_at,fav_status FROM nodes")]
        targets = [dict(r) for r in c.execute(
            "SELECT * FROM targets WHERE enabled=1 ORDER BY sort,id")]
        prev = c.execute(
            "SELECT stats FROM rounds WHERE status='done' AND id<? ORDER BY id DESC LIMIT 1",
            (round_id,)).fetchone()
    targets = _order_targets(targets, prev)
    cands: list[dict] = []       # 待预筛；id 为 0 表示还没入库的新节点
    skipped_cold = 0
    for n in pool:
        if not _due(n, round_id, backoff_on):
            skipped_cold += 1
            continue
        try:
            p = json.loads(n["proxy_json"])
        except Exception:
            skipped_cold += 1
            continue
        # 重新校验：存量节点可能早于校验规则入库，毒节点在这里就地拦下
        ok, _why = parser.validate_proxy(p)
        if not ok:
            skipped_cold += 1
            continue
        cands.append({"fp": n["fp"], "proxy": p, "id": n["id"], "alive": n["alive"],
                      "fail_streak": n["fail_streak"] or 0, "pass_streak": n["pass_streak"] or 0,
                      "last_alive_at": n["last_alive_at"] or 0.0, "fav_status": n["fav_status"]})
    fresh_n = 0
    for fp, (u, p) in uniq.items():
        if fp in existing:
            continue
        fresh_n += 1
        cands.append({"fp": fp, "proxy": p, "id": 0, "alive": 0, "fail_streak": 0, "pass_streak": 0,
                      "last_alive_at": 0.0, "fav_status": None, "uri": u})
    stats["pool"] = len(pool)
    stats["usable_before"] = sum(1 for n in pool if n["alive"])
    stats["scheduled"] = len(cands)
    stats["skipped_cold"] = skipped_cold
    stats["fresh"] = fresh_n
    ctx.log(f"本轮参测 {len(cands)} 个（其中新抓到 {fresh_n} 个），降频跳过 {skipped_cold} 个")

    # ---- 4. 端口预筛 ----
    ctx.stage("prescreen")
    passed = _prescreen(cands, float(cfg.get("prescreen_timeout", 3.0)), ctx, _Resolver())
    survivors = [n for n in cands if n["fp"] in passed]
    stats["prescreen"] = len(survivors)
    ctx.log(f"预筛通过 {len(survivors)} 个（淘汰 {len(cands) - len(survivors)}）")
    if ctx.cancelled:
        return stats

    # ---- 5. 新节点入库（只入端口通的）----
    new_nodes = [n for n in survivors if n["id"] == 0]
    now = time.time()
    if new_nodes:
        geo = collect.geo_lookup([str(n["proxy"].get("server") or "") for n in new_nodes], ctx.log)
        with db.conn() as c:
            for n in new_nodes:
                p = n["proxy"]
                cur = c.execute(
                    """INSERT INTO nodes(fp,name,type,server,port,cc,raw_uri,proxy_json,
                       source_id,first_seen,last_seen)
                       VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
                    (n["fp"], str(p.get("name") or p["type"])[:60], p["type"],
                     str(p.get("server") or ""), parser.clean_port(p.get("port")),
                     geo.get(str(p.get("server") or ""), ""), n["uri"][:2000],
                     json.dumps(p, ensure_ascii=False), 0, now, now))
                n["id"] = cur.lastrowid
            c.commit()
    # 这轮又抓到的老节点刷新 last_seen
    with db.conn() as c:
        c.executemany("UPDATE nodes SET last_seen=? WHERE id=?",
                      [(now, n["id"]) for n in pool if n["fp"] in uniq])
        c.commit()
    stats["new_nodes"] = len(new_nodes)
    if ctx.cancelled:
        return stats

    # ---- 6. 矩阵测试：节点 × 启用目标 ----
    ctx.stage("matrix")
    if not targets:
        ctx.log("没有启用的目标网站，跳过矩阵测试")
        results: dict = {}
    else:
        results = _matrix(survivors, targets, cfg, ctx)
    stats["tested"] = len(results)
    stats["untested"] = len(survivors) - len(results)
    stats["fast_failed"] = sum(1 for per in results.values()
                               if any(v.get("err") == "skipped" for v in per.values()))
    if ctx.cancelled:
        return stats

    # ---- 7. 结果落库 ----
    ctx.stage("store")
    now = time.time()
    # 收藏门槛：连续 N 轮至少连通 need 个目标。默认全部目标（原口径）。
    need = int(cfg.get("fav_min_targets", 0) or 0) or len(targets)
    upd_alive, upd_dead, checks = [], [], []
    per_target = {t["id"]: [0, 0] for t in targets}      # target_id → [连通数, 实测数]
    all_ok_n = 0
    for n in survivors:
        per = results.get(n["id"])
        if not per:
            continue                       # mihomo 没起来：未测，不动
        ok_ms = [v["ms"] for v in per.values() if v.get("ok") and v.get("ms")]
        alive = 1 if ok_ms else 0
        all_ok = len(ok_ms) >= need
        ptj = json.dumps(probe.clean(per), ensure_ascii=False, separators=(",", ":"))
        if alive:
            all_ok_n += all_ok
            upd_alive.append((min(ok_ms), ptj, now, now,
                              n["pass_streak"] + 1 if all_ok else 0, n["id"]))
            if n["last_alive_at"] == 0:
                stats["new_alive"] = stats.get("new_alive", 0) + 1
        else:
            # 提前判死没测的目标（skipped）不算失败原因
            upd_dead.append((ptj, now, ";".join(v.get("err", "") for v in per.values()
                                               if not v.get("ok") and v.get("err") != "skipped")[:200],
                             n["id"]))
        for tid, v in per.items():
            if v.get("err") == "skipped":
                continue               # 没测不计入分母，否则后排目标的连通率会被拉低
            slot = per_target.setdefault(int(tid), [0, 0])
            slot[0] += 1 if v.get("ok") else 0
            slot[1] += 1
        # 明细只记给用得上的节点：从没通过的节点，历史全是失败，趋势图用不上。
        # 旧版不区分，一轮写 6 万行，四周就攒到 500 万行、库 426MB。
        if alive or n["last_alive_at"] > 0 or n["fav_status"] in ("active", "locked"):
            for tid, v in per.items():
                if v.get("err") == "skipped":
                    continue           # 没测的目标不写明细：历史曲线只记真正测过的
                checks.append((n["id"], int(tid), round_id, now, 1 if v.get("ok") else 0,
                               v.get("ms"), v.get("err", "")[:100]))
    # 预筛没通过的存量节点：本轮确认过端口不通，记一次失败
    nopass_ids = [c_["id"] for c_ in cands if c_["id"] and c_["fp"] not in passed]
    with db.conn() as c:
        c.executemany(
            """UPDATE nodes SET alive=1,best_latency=?,per_target=?,last_checked=?,
               last_alive_at=?,last_error='',pass_streak=?,fail_streak=0 WHERE id=?""", upd_alive)
        c.executemany(
            """UPDATE nodes SET alive=0,best_latency=NULL,per_target=?,last_checked=?,
               pass_streak=0,fail_streak=fail_streak+1,last_error=? WHERE id=?""", upd_dead)
        c.executemany(
            """UPDATE nodes SET alive=0,best_latency=NULL,per_target='',last_checked=?,
               pass_streak=0,fail_streak=fail_streak+1,
               last_error=CASE WHEN last_error='mihomo config reject' THEN last_error ELSE 'prescreen fail' END
               WHERE id=?""", [(now, i) for i in nopass_ids])
        if checks:
            c.executemany(
                """INSERT INTO node_checks(node_id,target_id,round_id,ts,ok,latency_ms,err)
                   VALUES(?,?,?,?,?,?,?)""", checks)
        usable = c.execute("SELECT COUNT(*) FROM nodes WHERE alive=1").fetchone()[0]
        c.commit()
    ctx.log(f"本轮可用 {usable} 个（实测 {len(results)} / 预筛通过 {len(survivors)}，"
            f"新入库 {len(new_nodes)}）")
    stats["usable"] = usable
    stats["all_ok"] = all_ok_n
    stats["raw"] = len(raw)
    stats["uniq"] = len(uniq)
    stats["per_target"] = {str(tid): {"ok": v[0], "n": v[1]} for tid, v in per_target.items()}
    stats["checks_written"] = len(checks)

    # ---- 8. 收藏引擎 ----
    ctx.stage("vault")
    moves = vault.apply_round(
        cfg, round_id,
        lambda message, level="info", node_id=0: ctx.queue_event(message, level, node_id, type_="vault"))
    if moves:
        ctx.log(f"收藏变动：+{sum(1 for _, m in moves if m > 0)} / -{sum(1 for _, m in moves if m < 0)}")

    # ---- 9. 告警评估 ----
    _evaluate_alerts(cfg, round_id, len(raw), len(survivors))

    # ---- 10. 保留策略 ----
    purged = maint.purge(cfg, ctx.log)
    if purged["checks"] or purged["nodes"] or purged["events"]:
        ctx.queue_event(
            f"保留策略清理：测试明细 {purged['checks']:,} 行、死节点 {purged['nodes']:,} 个"
            + (f"、事件 {purged['events']:,} 条" if purged["events"] else ""), "info", type_="cleanup")
    stats["purged"] = {k: v for k, v in purged.items() if k != "backup"}
    maint.ensure_round_index()
    return stats


def _order_targets(targets: list[dict], prev_row) -> list[dict]:
    """把上一轮最多节点能连通的目标排在前面测。

    对 23 个可用节点逐个做完整矩阵的实测：同样是「首个目标不通就不再测」，
    Google 排第一会误杀 3 个，YouTube 排第一 7 个，X 排第一 5 个；
    ChatGPT 或 GitHub 排第一一个都不误杀。顺序只影响提前退出的时机，
    不影响各目标自己的结果（串行、逐个独立测）。没跑过一轮时保持配置顺序。"""
    ok: dict = {}
    if prev_row and prev_row[0]:
        try:
            ok = {int(k): int(v.get("ok") or 0)
                  for k, v in (json.loads(prev_row[0]).get("per_target") or {}).items()}
        except Exception:
            ok = {}
    return sorted(targets, key=lambda t: -ok.get(t["id"], -1))


def _max_rps(cfg: dict) -> float:
    """每秒请求上限。Windows 上临时端口少、TIME_WAIT 长，默认 36；其它系统默认不限。"""
    return max(0.0, float(cfg.get("probe_rps", 36 if sys.platform == "win32" else 0) or 0))


def _matrix(survivors: list[dict], targets: list[dict], cfg: dict, ctx) -> dict:
    """所有批次跑完，返回 {node_id: {target_id: {ok, ms, err, dt}}}。"""
    conc = max(16, min(1024, int(cfg.get("probe_concurrency", 400) or 400)))
    probe.set_rate(_max_rps(cfg))
    batch_sz = max(50, int(cfg.get("listener_batch", 800) or 800))
    batches = [survivors[i:i + batch_sz] for i in range(0, len(survivors), batch_sz)]
    ctx.log(f"矩阵测试 {len(survivors)} 个节点 × {len(targets)} 个目标，并发 {conc}，分 {len(batches)} 批")
    results: dict = {}
    prog = _Progress(ctx, len(survivors))
    for batch in batches:
        if ctx.cancelled:
            break
        results.update(_matrix_batch(batch, targets, conc, ctx, prog))
    return results


def _matrix_batch(batch: list[dict], targets: list[dict], conc: int, ctx, prog: _Progress,
                  depth: int = 0) -> dict:
    """一个 mihomo 实例测一批节点。返回 {node_id: {target_id: {...}}}。

    只返回真正测过的节点：实例起不来按未测处理（不记失败），下一轮再测。
    mihomo 是「一个 proxy 解析失败，整份配置作废」——配置被拒时二分排查，
    把毒节点隔离出去，好节点照常测试（v2 验证过的方案）。
    """
    proxies, ids, modes = [], [], {}
    now = time.time()
    used: set = set()
    for n in batch:
        p = dict(n["proxy"])
        base = "n" + n["fp"][:10]
        name = base if base not in used else f"{base}{len(used)}"     # mihomo 按 name 索引，必须唯一
        used.add(name)
        p["name"] = name
        proxies.append(p)
        ids.append(n["id"])
        # 提前退出档位：收藏节点 0（每个目标都测），僵尸 1，其余 2。见 probe._probe_node
        modes[n["id"]] = (0 if n["fav_status"] in ("active", "locked")
                          else 1 if _zombie(n, now) else 2)

    on_progress = prog.child()
    last_err = ""
    for _attempt in range(2):           # Windows 上可能撞到刚退出的实例留下的端口，换端口再来一次
        mh = mihomo.Mihomo(proxies)
        try:
            with mh:
                if not mh.ready:
                    tail = mh.log_tail()
                    if "Parse config error" in tail:
                        return _bisect(batch, targets, conc, ctx, prog, tail, depth)
                    last_err = tail[-160:]
                    continue
                res = asyncio.run(probe.run_matrix(
                    [(ids[i], mh.port_for(i)) for i in range(len(ids))], targets, conc,
                    on_progress=on_progress, cancelled=lambda: ctx.cancelled,
                    fast_fail=modes.get))
                prog.add(len(batch), mh.startup_s)
                return res
        except Exception as e:
            if ctx.cancelled:
                prog.add(len(batch), 0.0)
                return {}
            last_err = f"{type(e).__name__}: {e}"
            ctx.log(f"矩阵批次异常：{last_err}")
    # 两次都没起来：整批未测。不判死、不动连败计数，日志里说清楚。
    prog.add(len(batch), 0.0)
    ctx.log(f"mihomo 未能启动，本批 {len(batch)} 个节点本轮未测：{last_err}")
    ctx.queue_event(f"测试实例启动失败，本批 {len(batch)} 个节点本轮未测（结果保持上一轮）",
                    "critical", data=last_err[:500], type_="error")
    return {}


def _bisect(batch, targets, conc, ctx, prog: _Progress, tail: str, depth: int) -> dict:
    """配置被拒：二分排查，只隔离真毒节点，不误伤邻居。"""
    if len(batch) == 1:
        # 单独一个节点还被拒，就是它毒的，直接隔离。
        # 旧实现在这里缺了这一条：单节点批次被拒会无限递归到 RecursionError。
        n = batch[0]
        with db.conn() as c:
            c.execute("UPDATE nodes SET last_error='mihomo config reject' WHERE id=?", (n["id"],))
            c.commit()
        prog.add(1, 0.0)
        ctx.log(f"隔离毒节点 {n['fp'][:8]}：{tail[-120:]}")
        return {}
    if len(batch) <= 4:
        out: dict = {}
        for n in batch:
            res = _matrix_batch([n], targets, conc, ctx, prog, depth + 1)
            if res:
                out.update(res)
        return out
    mid = len(batch) // 2
    ctx.log(f"配置被拒，二分排查：{len(batch)} → {mid} + {len(batch) - mid}")
    out = _matrix_batch(batch[:mid], targets, conc, ctx, prog, depth + 1)
    out.update(_matrix_batch(batch[mid:], targets, conc, ctx, prog, depth + 1))
    return out


def _evaluate_alerts(cfg: dict, round_id: int, raw: int, prescreen: int):
    ev: list[tuple] = []
    with db.conn() as c:
        usable = c.execute("SELECT COUNT(*) FROM nodes WHERE alive=1").fetchone()[0]
        avg_lat = c.execute("SELECT AVG(best_latency) a FROM nodes WHERE alive=1").fetchone()["a"] or 0
        prev = c.execute("""SELECT usable FROM rounds WHERE status='done' AND id<?
                            ORDER BY id DESC LIMIT 1""", (round_id,)).fetchone()

    def alert(level, rule, title, detail=""):
        now = time.time()
        with db.conn() as c:
            c.execute("INSERT INTO alerts(ts,level,rule,title,detail) VALUES(?,?,?,?,?)",
                      (now, level, rule, title, detail))
            c.commit()
        ev.append((now, "alert", level, 0, round_id, title, detail[:500]))

    umin = int(cfg.get("alert_usable_min", 20))
    if usable == 0:
        alert("critical", "usable_low", f"可用节点 0 个（阈值 {umin}）")
    elif usable < umin:
        alert("warn", "usable_low", f"可用节点仅 {usable} 个（阈值 {umin}）")
    if prev and prev["usable"] > 0 and usable < prev["usable"]:
        drop = (prev["usable"] - usable) / prev["usable"] * 100
        if drop >= int(cfg.get("alert_drop_pct", 40)):
            alert("warn", "usable_drop", f"可用数环比下降 {int(drop)}%")
    if avg_lat > int(cfg.get("alert_avg_latency", 1200)):
        alert("warn", "latency_high", f"平均延迟 {int(avg_lat)}ms（阈值 {cfg.get('alert_avg_latency')}ms）")
    if ev:
        with db.conn() as c:
            c.executemany(
                "INSERT INTO events(ts,type,level,node_id,round_id,message,data) VALUES(?,?,?,?,?,?,?)", ev)
            c.commit()


def _finish_round(ctx: Ctx, cfg: dict, round_id: int, error: str, stats: dict, started: float):
    ctx.close_timing()
    now = time.time()
    stats = dict(stats or {})
    duration = now - started
    stats["duration_s"] = round(duration, 1)
    stats["stages"] = {k: round(v, 1) for k, v in ctx.timings.items()}
    if ctx.cancelled:
        status = "cancelled"
    elif error:
        status = "failed"
    else:
        status = "done"
    summary = ""
    if status == "done":
        summary = (f"第 {round_id} 轮完成：可用 {stats.get('usable', 0)} 个，"
                   f"实测 {stats.get('tested', 0)} / 参测 {stats.get('scheduled', 0)}，"
                   f"耗时 {_fmt_dur(duration)}")
        ctx.events.append((now, "round", "info", 0, round_id, summary, ""))
    elif status == "cancelled":
        summary = f"第 {round_id} 轮已手动停止，本轮结果未写入"
        ctx.events.append((now, "round", "warn", 0, round_id, summary, ""))
    with db.conn() as c:
        c.execute(
            """UPDATE rounds SET finished=?,status=?,error=?,log=?,raw=?,uniq=?,prescreen=?,
               tested=?,usable=?,stats=? WHERE id=?""",
            (now, status, (error or "")[:500], "\n".join(ctx.lines)[-60000:],
             stats.get("raw", 0), stats.get("uniq", 0), stats.get("prescreen", 0),
             stats.get("tested", 0), stats.get("usable", 0),
             json.dumps(stats, ensure_ascii=False), round_id))
        if ctx.events:
            c.executemany(
                "INSERT INTO events(ts,type,level,node_id,round_id,message,data) VALUES(?,?,?,?,?,?,?)",
                ctx.events)
        c.commit()
    _set_state(running=False, stage="idle", progress=1.0 if status == "done" else 0.0,
               done=0, total=0, eta=0.0, stages=dict(ctx.timings),
               msg=summary or (error[:80] if error else "完成"))
    touch()
    # Webhook 推送未推送的告警
    try:
        from . import notify
        for a in notify.pending_alerts():
            notify.push_alert(a, cfg)
    except Exception:
        pass


def seed_last_round() -> None:
    """进程刚启动时，把最近一轮的结果填进状态。

    总览页的「测试进度」卡片读的是内存里的状态：各阶段耗时、上一轮什么时候跑的。
    跑完一轮后这些值一直留着，但重启进程就没了，卡片会变成一排横线，直到下一轮
    跑完才恢复。从轮次表里读回来，重启后照样能看到上一轮的情况。"""
    try:
        with db.conn() as c:
            r = c.execute(
                "SELECT id,started,finished,status,trigger,tested,usable,stats FROM rounds "
                "ORDER BY id DESC LIMIT 1").fetchone()
        if not r:
            return
        try:
            stats = json.loads(r["stats"] or "{}")
        except Exception:
            stats = {}
        if r["status"] == "done":
            msg = (f"第 {r['id']} 轮完成：可用 {r['usable'] or 0} 个，"
                   f"实测 {r['tested'] or 0} / 参测 {stats.get('scheduled', 0)}，"
                   f"耗时 {_fmt_dur((r['finished'] or r['started']) - r['started'])}")
        elif r["status"] == "cancelled":
            msg = f"第 {r['id']} 轮已手动停止，本轮结果未写入"
        else:
            msg = f"第 {r['id']} 轮没有正常结束（{r['status']}）"
        _set_state(round_id=r["id"], trigger=r["trigger"] or "", started=r["started"],
                   progress=1.0 if r["status"] == "done" else 0.0,
                   stages=stats.get("stages") or {}, msg=msg)
    except Exception:
        pass


def _fmt_dur(sec: float) -> str:
    sec = int(max(0, sec))
    if sec < 60:
        return f"{sec} 秒"
    m, s = divmod(sec, 60)
    return f"{m} 分 {s} 秒" if s else f"{m} 分钟"


def retest_nodes(ids: list[int]) -> bool:
    """手动重测指定节点。不计入连胜/连败，也不要求当前没有轮次在跑。"""
    ids = [int(i) for i in dict.fromkeys(ids or [])][:300]
    if not ids:
        return False
    with db.conn() as c:
        rows = {r["id"]: dict(r) for r in c.execute(
            f"""SELECT id,fp,proxy_json,fail_streak,last_alive_at,fav_status FROM nodes
                WHERE id IN ({','.join('?' * len(ids))})""", ids)}
        targets = [dict(r) for r in c.execute(
            "SELECT * FROM targets WHERE enabled=1 ORDER BY sort,id")]
    if not rows or not targets:
        return False
    survivors = []
    for nid in ids:
        n = rows.get(nid)
        if not n:
            continue
        try:
            p = json.loads(n["proxy_json"])
        except Exception:
            continue
        survivors.append({"id": nid, "fp": n["fp"], "proxy": p,
                          "fail_streak": n["fail_streak"] or 0,
                          "last_alive_at": n["last_alive_at"] or 0.0, "fav_status": n["fav_status"]})
    cfg = db.get_settings()
    conc = max(16, min(1024, int(cfg.get("probe_concurrency", 400) or 400)))
    ctx = _Silent()
    results = _matrix_batch(survivors, targets, conc, ctx, _Progress(ctx, len(survivors)))
    if not results:
        return False
    now = time.time()
    upd, checks = [], []
    for nid, per in results.items():
        n = rows[nid]
        ok_ms = [v["ms"] for v in per.values() if v.get("ok") and v.get("ms")]
        alive = 1 if ok_ms else 0
        upd.append((alive, min(ok_ms) if ok_ms else None,
                    json.dumps(probe.clean(per), ensure_ascii=False, separators=(",", ":")),
                    now, alive, now, nid))
        if alive or (n["last_alive_at"] or 0) > 0 or n["fav_status"] in ("active", "locked"):
            for tid, v in per.items():
                checks.append((nid, int(tid), 0, now, 1 if v.get("ok") else 0,
                               v.get("ms"), v.get("err", "")[:100]))
    with db.conn() as c:
        c.executemany(
            """UPDATE nodes SET alive=?,best_latency=?,per_target=?,last_checked=?,
               last_alive_at=CASE WHEN ?=1 THEN ? ELSE last_alive_at END WHERE id=?""", upd)
        if checks:
            c.executemany(
                """INSERT INTO node_checks(node_id,target_id,round_id,ts,ok,latency_ms,err)
                   VALUES(?,?,?,?,?,?,?)""", checks)
        c.commit()
    db.log_event("retest", f"手动重测 {len(results)} 个节点，"
                f"{sum(1 for u in upd if u[0])} 个连通", "info")
    touch()
    return True
