# -*- coding: utf-8 -*-
"""测试引擎 v3：采集 → 指纹去重 → 端口预筛 → mihomo 矩阵测试 → 收藏 → 告警 → 清理

矩阵测试：每个通过预筛的节点经 mihomo 独立监听端口，对每个启用的
目标网站各发一次 HTTP 请求；收到完整响应即连通，延迟=总耗时毫秒。
"""
from __future__ import annotations

import json
import socket
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

import requests

from . import collect, db, mihomo, parser, vault

STATE = {"running": False, "round_id": 0, "trigger": "", "stage": "idle",
         "progress": 0.0, "started": 0.0, "msg": ""}
_STATE_LOCK = threading.Lock()


def _set_state(**kw):
    with _STATE_LOCK:
        STATE.update(kw)


def get_state() -> dict:
    with _STATE_LOCK:
        return dict(STATE)


class Ctx:
    """一轮运行的上下文：日志行 + 取消位 + 进度 + 跑批期事件队列"""

    def __init__(self, round_id: int):
        self.round_id = round_id
        self.lines: list[str] = []
        self.events: list[tuple] = []
        self.cancelled = False
        self.lock = threading.Lock()

    def log(self, msg: str):
        stamp = time.strftime("%H:%M:%S")
        with self.lock:
            self.lines.append(f"[{stamp}] {msg}")
            _set_state(msg=msg)

    def stage(self, name: str, progress: float):
        _set_state(stage=name, progress=round(progress, 3))

    def queue_event(self, message: str, level: str = "info", node_id: int = 0, data: str = "",
                    type_: str = ""):
        with self.lock:
            self.events.append((time.time(), type_ or self._type, level, node_id, self.round_id,
                                message[:500], data[:2000]))


def tcp_ok(p: dict, timeout: float) -> bool:
    host = str(p.get("server") or "")
    port = parser.clean_port(p.get("port"))
    if not host or port <= 0:
        return False
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except Exception:
        return False


def udp_ok(p: dict, timeout: float) -> bool:
    """QUIC 类节点（hysteria2/tuic）预筛：真的发一个 UDP 包。
    收到回包→活；静默超时→可能被过滤 ICMP，放行交 mihomo 兜底；
    ICMP port unreachable → ConnectionResetError → 判死。"""
    host = str(p.get("server") or "")
    port = parser.clean_port(p.get("port"))
    if not host or port <= 0:
        return False
    try:
        infos = socket.getaddrinfo(host, port, 0, socket.SOCK_DGRAM)
    except Exception:
        return False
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


def prescreen_alive(p: dict, timeout: float) -> bool:
    if p.get("type") in ("hysteria2", "tuic"):
        return udp_ok(p, timeout)
    return tcp_ok(p, timeout)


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
    ctx._type = "round"
    _set_state(running=True, round_id=round_id, trigger=trigger, stage="collect",
               progress=0.0, started=time.time(), msg="")
    error = ""
    try:
        _run_round_body(ctx, cfg, round_id)
    except Exception as e:
        error = f"{type(e).__name__}: {e}"
        ctx.log(f"本轮失败：{error}")
        ctx.queue_event(f"本轮运行失败：{type(e).__name__}", "critical",
                        data=error[:500], type_="error")
    finally:
        _finish_round(ctx, cfg, round_id, error)
    return round_id


def _run_round_body(ctx: Ctx, cfg: dict, round_id: int):
    # ---- 1. 采集 ----
    ctx.stage("collect", 0.05)
    with db.conn() as c:
        sources = [dict(r) for r in c.execute("SELECT * FROM sources WHERE enabled=1")]
    ctx.log(f"开始采集：{sum(1 for s in sources if s['kind'] == 'tg')} 个 TG 频道 + "
            f"{sum(1 for s in sources if s['kind'] == 'feed')} 个订阅源")
    raw, counts = collect.collect_sources(sources, int(cfg.get("tg_pages", 2)), ctx.log)
    ctx.log(f"采集完成：{len(raw)} 条原始链接")
    ctx._type = "collect"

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
        ctx.queue_event(f"来源连续失败 {s['fail_streak']} 轮：{s['name']}", "warn")

    # ---- 2. 解析 + 指纹去重 ----
    ctx.stage("parse", 0.15)
    uniq: dict[str, tuple[str, dict]] = {}
    bad_count = 0
    for u in raw:
        p = parser.parse_uri(u)
        if not p:
            continue
        ok, _why = parser.validate_proxy(p)
        if not ok:
            bad_count += 1
            continue
        fp = parser.fingerprint(p)
        if fp not in uniq:
            uniq[fp] = (u, p)
    ctx.log(f"去重后 {len(uniq)} 个节点（校验剔除 {bad_count} 个坏配置）")
    if ctx.cancelled:
        return

    # ---- 3. 入库预筛：没用的节点（端口不通）不进池，减轻测试压力 ----
    ctx.stage("store", 0.25)
    servers = [p["server"] for _u, p in uniq.values()]
    geo = collect.geo_lookup(servers, ctx.log) if servers else {}
    existing = {r["fp"]: r["id"] for r in db.conn().execute("SELECT id,fp FROM nodes").fetchall()}
    brand_new = [(fp, u, p) for fp, (u, p) in uniq.items() if fp not in existing]
    fresh_ids: set[int] = set()   # 本轮刚入库的（刚过预筛，无需再测）
    prescreen_timeout = float(cfg.get("prescreen_timeout", 3.0))

    if brand_new:
        ctx.log(f"入库预筛 {len(brand_new)} 个新节点（端口不通的不进池）")

        def _alive(args):
            fp, u, p = args
            return fp, prescreen_alive(p, prescreen_timeout)

        kept = []
        with ThreadPoolExecutor(max_workers=200) as ex:
            for fp, alive in ex.map(_alive, brand_new):
                if alive:
                    kept.append(fp)
        rejected = len(brand_new) - len(kept)
        with db.conn() as c:
            for fp in kept:
                u, p = uniq[fp]
                name = str(p.get("name") or p["type"])[:60]
                cur = c.execute(
                    """INSERT INTO nodes(fp,name,type,server,port,cc,raw_uri,proxy_json,
                       source_id,first_seen,last_seen)
                       VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
                    (fp, name, p["type"], str(p.get("server") or ""), parser.clean_port(p.get("port")),
                     geo.get(str(p.get("server") or ""), ""), u[:2000],
                     json.dumps(p, ensure_ascii=False),
                     0, time.time(), time.time()))
                fresh_ids.add(cur.lastrowid)
            # uniq 的 value 是 (uri, proxy) 二元组，这里只遍历 key
            for fp in uniq:
                if fp in existing:
                    c.execute("UPDATE nodes SET last_seen=? WHERE id=?", (time.time(), existing[fp]))
            c.commit()
        if rejected:
            ctx.queue_event(f"入库过滤：淘汰 {rejected} 个端口不通的新节点", "info")
        ctx.log(f"新节点入库 {len(kept)} 个（淘汰 {rejected}），全库共 "
                f"{db.conn().execute('SELECT COUNT(*) FROM nodes').fetchone()[0]} 个")
    else:
        with db.conn() as c:
            for fp in existing:
                if fp in uniq:
                    c.execute("UPDATE nodes SET last_seen=? WHERE id=?",
                              (time.time(), existing[fp]))
            c.commit()
    if ctx.cancelled:
        return

    # ---- 4. 端口预筛（刚入库的新节点刚过筛，跳过）----
    ctx.stage("prescreen", 0.35)
    with db.conn() as c:
        all_nodes = [dict(r) for r in c.execute(
            "SELECT id,fp,proxy_json FROM nodes ORDER BY id")]
    if fresh_ids:
        all_nodes = [n for n in all_nodes if n["id"] not in fresh_ids]
    ctx.log(f"端口预筛 {len(all_nodes)} 个节点（超时 {prescreen_timeout}s）")
    survivors: list[dict] = []
    checked = 0
    with ThreadPoolExecutor(max_workers=200) as ex:
        futs = {}
        for n in all_nodes:
            p = json.loads(n["proxy_json"])
            # 重新校验：存量节点可能早于校验规则入库，毒节点在这里就地拦下
            ok, _why = parser.validate_proxy(p)
            futs[ex.submit(prescreen_alive if ok else lambda *_: False, p, prescreen_timeout)] = (n, p)
        for fut in as_completed(futs):
            if ctx.cancelled:
                break
            n, p = futs[fut]
            checked += 1
            if checked % 500 == 0:
                ctx.stage("prescreen", 0.35 + 0.25 * checked / max(1, len(all_nodes)))
            if fut.result():
                n["_proxy"] = p
                survivors.append(n)
    if ctx.cancelled:
        return
    ctx.log(f"预筛存活 {len(survivors)} 个")

    # ---- 5. 矩阵测试：节点 × 启用目标 ----
    ctx.stage("matrix", 0.62)
    with db.conn() as c:
        targets = [dict(r) for r in c.execute(
            "SELECT * FROM targets WHERE enabled=1 ORDER BY sort,id")]
    if not targets:
        ctx.log("没有启用的目标网站，跳过矩阵测试")
    results: dict[int, dict] = {}
    if targets and survivors:
        conc = max(2, int(cfg.get("test_concurrency", 24)))
        batch_sz = max(50, int(cfg.get("listener_batch", 800)))
        batches = [survivors[i:i + batch_sz] for i in range(0, len(survivors), batch_sz)]
        for bi, batch in enumerate(batches):
            if ctx.cancelled:
                break
            ctx.log(f"矩阵测试批次 {bi + 1}/{len(batches)}：{len(batch)} 节点 × {len(targets)} 目标")
            res = _matrix_batch(batch, targets, conc, ctx)
            results.update(res)
            ctx.stage("matrix", 0.62 + 0.3 * (bi + 1) / len(batches))
            if bi < len(batches) - 1:
                time.sleep(1.5)  # 让上一批监听端口离开 TIME_WAIT

    # ---- 6. 结果落库 + 连败/连胜计数 ----
    ctx.stage("store_results", 0.93)
    now = time.time()
    with db.conn() as c:
        for n in all_nodes:
            nid = n["id"]
            if results.get(nid):
                per = results[nid]
                ok_ms = [v["ms"] for v in per.values() if v.get("ok") and v.get("ms")]
                alive = 1 if ok_ms else 0
                best = min(ok_ms) if ok_ms else None
                all_ok = len(ok_ms) == len(per) and alive
                # ok 统一存 1/0，方便「按目标连通」筛选与前端渲染
                pt = {str(k): {"ok": int(bool(v.get("ok"))), "ms": v.get("ms"), "err": v.get("err", "")}
                      for k, v in per.items()}
                if alive:
                    prev_streak = c.execute("SELECT pass_streak FROM nodes WHERE id=?",
                                            (nid,)).fetchone()["pass_streak"] or 0
                    c.execute("""UPDATE nodes SET alive=1,best_latency=?,per_target=?,last_checked=?,
                                 last_alive_at=?,last_error='',
                                 pass_streak=?,fail_streak=0 WHERE id=?""",
                              (best, json.dumps(pt, ensure_ascii=False), now, now,
                               prev_streak + 1 if all_ok else 0, nid))
                else:
                    c.execute("""UPDATE nodes SET alive=0,best_latency=NULL,per_target=?,last_checked=?,
                                 pass_streak=0,fail_streak=fail_streak+1,last_error=? WHERE id=?""",
                              (json.dumps(pt, ensure_ascii=False), now,
                               ";".join(v.get("err", "") for v in per.values() if not v.get("ok"))[:200], nid))
                for tid, v in per.items():
                    c.execute("""INSERT INTO node_checks(node_id,target_id,round_id,ts,ok,latency_ms,err)
                                 VALUES(?,?,?,?,?,?,?)""",
                              (nid, int(tid), round_id, now, 1 if v.get("ok") else 0,
                               v.get("ms"), v.get("err", "")[:100]))
            else:
                # 预筛未通过 / 本轮未测（保留 mihomo 隔离标记，不被覆盖）
                c.execute("""UPDATE nodes SET alive=0,best_latency=NULL,per_target='',last_checked=?,
                             pass_streak=0,fail_streak=fail_streak+1,
                             last_error=CASE WHEN last_error='mihomo config reject'
                                        THEN last_error ELSE 'prescreen fail' END WHERE id=?""",
                          (now, nid))
        usable = c.execute("SELECT COUNT(*) FROM nodes WHERE alive=1").fetchone()[0]
        tested_n = sum(1 for v in results.values() if v)
        c.execute("UPDATE rounds SET raw=?,uniq=?,prescreen=?,tested=?,usable=? WHERE id=?",
                  (len(raw), len(uniq), len(survivors), tested_n, usable, round_id))
        c.commit()
    ctx.log(f"本轮可用 {usable} 个（实测 {sum(1 for v in results.values() if v)}/{len(survivors)}）")

    # ---- 7. 收藏引擎 ----
    ctx._type = "vault"
    moves = vault.apply_round(cfg, round_id, ctx.queue_event)
    if moves:
        ctx.log(f"收藏变动：+{sum(1 for _, m in moves if m > 0)} / -{sum(1 for _, m in moves if m < 0)}")

    # ---- 8. 告警评估 ----
    _evaluate_alerts(cfg, round_id, len(raw), len(survivors))


def _matrix_batch(batch: list[dict], targets: list[dict], conc: int, ctx: Ctx) -> dict[int, dict]:
    """一个 mihomo 实例测一批节点。返回 {node_id: {target_id: {"ok":bool,"ms":int,"err":str}}}

    只返回真正测过的节点：起不来时按未测处理（冻结连败计数），绝不能记成失败。
    mihomo 是「一个 proxy 解析失败，整份配置作废」——批次起不来时二分排查，
    把毒节点隔离出去，好节点照常测试（v2 验证过的方案）。
    """
    proxies = []
    ids: list[int] = []  # 位置 i -> node_id（work 按位置取）
    used = set()
    for n in batch:
        p = dict(n["_proxy"])
        base = "n" + n["fp"][:10]
        name = base if base not in used else f"{base}{len(used)}"
        used.add(name)
        p["name"] = name
        proxies.append(p)
        ids.append(n["id"])
    out: dict[int, dict] = {}

    def work(i: int, port: int):
        nid = ids[i]
        s = requests.Session()
        s.trust_env = False
        s.proxies = {}
        px = {"http": f"http://127.0.0.1:{port}", "https": f"http://127.0.0.1:{port}"}
        res = {}
        for t in targets:
            t0 = time.perf_counter()
            try:
                s.get(t["url"], proxies=px, timeout=(5, float(t["timeout_s"])),
                      allow_redirects=True, stream=False)
                ms = int((time.perf_counter() - t0) * 1000)
                res[t["id"]] = {"ok": True, "ms": ms, "err": ""}
            except requests.exceptions.Timeout:
                res[t["id"]] = {"ok": False, "ms": None, "err": "timeout"}
            except Exception as e:
                res[t["id"]] = {"ok": False, "ms": None, "err": type(e).__name__}
        if res:
            out[nid] = res

    if not _start_instance(proxies, work, conc, ctx):
        # 配置被拒：二分排查。极小批次逐个测试，只隔离真毒节点，不误伤邻居。
        if len(batch) <= 4:
            quarantined = []
            for j, n in enumerate(batch):
                solo = _matrix_batch([n], targets, conc, ctx)
                if not solo:
                    quarantined.append(n["fp"][:8])
                    with db.conn() as c:
                        c.execute("UPDATE nodes SET last_error='mihomo config reject' WHERE id=?", (n["id"],))
                        c.commit()
                else:
                    out.update(solo)
            if quarantined:
                ctx.log(f"逐个测试定位毒节点，隔离：{quarantined}")
            return out
        mid = len(batch) // 2
        ctx.log(f"配置被拒，二分排查：{len(batch)} → {mid} + {len(batch) - mid}")
        left = _matrix_batch(batch[:mid], targets, conc, ctx)
        right = _matrix_batch(batch[mid:], targets, conc, ctx)
        left.update(right)
        return left
    return out


def _start_instance(proxies: list[dict], work, conc: int, ctx: Ctx) -> bool:
    """起 mihomo 并跑完全部 work(i, port)。成功返回 True；两起两败返回 False。
    Windows 上刚退出的实例留下一堆 TIME_WAIT 监听端口，紧跟着重启可能
    撞上绑定失败，所以给 2 次机会（换随机端口）。"""
    for attempt in range(1, 3):
        try:
            with mihomo.Mihomo(proxies) as mh:
                if not mh.ready:
                    tail = _mihomo_log_tail(mh)
                    ctx.log(f"mihomo 第 {attempt} 次未就绪（端口 {mh.base_port}）{tail}")
                    if "Parse config error" in tail:
                        return False  # 配置被拒是确定性的，换端口重试没有意义，直接二分
                    time.sleep(1.5 * attempt)
                    continue
                done = 0
                with ThreadPoolExecutor(max_workers=conc) as ex:
                    futs = [ex.submit(work, i, mh.port_for(i)) for i in range(len(proxies))]
                    for fut in as_completed(futs):
                        fut.result()
                        done += 1
                        if done % 20 == 0:
                            ctx.log(f"  已测 {done}/{len(proxies)}")
                return True
        except Exception as e:
            ctx.log(f"矩阵批次异常（第 {attempt} 次）：{type(e).__name__}: {e}")
            time.sleep(1.5 * attempt)
    return False


def _mihomo_log_tail(mh) -> str:
    """读 mihomo 日志尾部，定位毒节点（log-level 需为 error 才有解析报错）"""
    try:
        f = mh.work / "mihomo.log"
        if f.exists():
            lines = [ln for ln in f.read_text("utf-8", errors="replace").splitlines() if ln.strip()]
            for ln in lines[-5:]:
                if "proxy" in ln.lower() or "error" in ln.lower() or "decode" in ln.lower():
                    return f"：{ln[:160]}"
            return f"：{lines[-1][:160]}" if lines else ""
    except Exception:
        pass
    return ""


def _evaluate_alerts(cfg: dict, round_id: int, raw: int, prescreen: int):
    ctx_events: list[tuple] = []
    with db.conn() as c:
        usable = c.execute("SELECT COUNT(*) FROM nodes WHERE alive=1").fetchone()[0]
        avg_lat = c.execute("SELECT AVG(best_latency) a FROM nodes WHERE alive=1").fetchone()["a"] or 0
        prev = c.execute("""SELECT usable FROM rounds WHERE status='done' AND id<? 
                            ORDER BY id DESC LIMIT 1""", (round_id,)).fetchone()
        c.commit()

    def alert(level, rule, title, detail=""):
        with db.conn() as c:
            c.execute("INSERT INTO alerts(ts,level,rule,title,detail) VALUES(?,?,?,?,?)",
                      (time.time(), level, rule, title, detail))
            c.commit()
        ctx_events.append((time.time(), "alert", level, 0, round_id, title, detail[:500]))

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
    # 落库事件
    if ctx_events:
        with db.conn() as c:
            c.executemany("INSERT INTO events(ts,type,level,node_id,round_id,message,data) VALUES(?,?,?,?,?,?,?)",
                          ctx_events)
            c.commit()


def _finish_round(ctx: Ctx, cfg: dict, round_id: int, error: str):
    status = "failed" if error else ("done" if not ctx.cancelled else "interrupted")
    with db.conn() as c:
        c.execute("UPDATE rounds SET finished=?,status=?,error=?,log=? WHERE id=?",
                  (time.time(), status, error[:500], "\n".join(ctx.lines)[-60000:], round_id))
        if ctx.events:
            c.executemany(
                "INSERT INTO events(ts,type,level,node_id,round_id,message,data) VALUES(?,?,?,?,?,?,?)",
                ctx.events)
        c.commit()
    _set_state(running=False, stage="idle", progress=1.0 if not error else 0.0,
               msg="完成" if not error else error[:80])
    # Webhook 推送未推送的告警
    try:
        from . import notify
        for a in notify.pending_alerts():
            notify.push_alert(a, cfg)
    except Exception:
        pass


def retest_nodes(ids: list[int]) -> bool:
    """手动重测指定节点（不计入连胜/连败）。"""
    if not ids or STATE["running"]:
        return False
    with db.conn() as c:
        rows = [dict(r) for r in c.execute(
            f"SELECT id,fp,proxy_json FROM nodes WHERE id IN ({','.join('?' * len(ids))})", ids)]
        targets = [dict(r) for r in c.execute(
            "SELECT * FROM targets WHERE enabled=1 ORDER BY sort,id")]
    if not rows or not targets:
        return False
    for n in rows:
        n["_proxy"] = json.loads(n["proxy_json"])
    import json as _json
    res = _matrix_batch(rows, targets, min(24, len(rows)), _CtxStub())
    now = time.time()
    with db.conn() as c:
        for nid, per in res.items():
            ok_list = [v["ms"] for v in per.values() if v.get("ok")]
            alive = 1 if ok_list else 0
            best = min(ok_list) if ok_list else None
            pt = {str(k): v for k, v in per.items()}
            pt = {str(k): {"ok": int(bool(v.get("ok"))), "ms": v.get("ms"), "err": v.get("err", "")}
                  for k, v in per.items()}
            c.execute("""UPDATE nodes SET alive=?,best_latency=?,per_target=?,last_checked=?,
                         last_alive_at=CASE WHEN ?=1 THEN ? ELSE last_alive_at END WHERE id=?""",
                      (alive, best, _json.dumps(pt, ensure_ascii=False), now, alive, now, nid))
            for tid, v in per.items():
                c.execute("""INSERT INTO node_checks(node_id,target_id,round_id,ts,ok,latency_ms,err)
                             VALUES(?,?,0,?,?,?,?)""",
                          (nid, int(tid), now, 1 if v.get("ok") else 0, v.get("ms"), v.get("err", "")[:100]))
        c.commit()
    return True


class _CtxStub:
    """retest 用的小上下文"""

    def log(self, msg):
        pass

    def stage(self, *a):
        pass
