# -*- coding: utf-8 -*-
"""矩阵探测器：单线程异步，经 mihomo 的独立监听端口对目标网站发真实 HTTP 请求。

保留的口径（与旧实现 requests + 线程一致。改之前在同一批真实节点上背靠背
对照过：整节点 66 对，节点级判活 47 对 48；逐探测 396 对，成功 264 对 256）：
  - 经节点发真实 GET，连通 = 收到目标站点的响应头
  - 一个节点的多个目标串行测，测的是「单根连接」的延迟
  - 连接阶段 5 秒、响应阶段取目标的 timeout_s

改掉的只有并发模型：
  - 旧实现一个节点占一个线程，40 个节点测完才换下一批。死节点 6 个目标
    串着等超时要 30 秒，一万个就是几小时
  - 这里在途的是一个请求预算（几百），节点数不再受线程数限制

两条规则都是实测得出的，不是估计：
  1. 目标不能并行发。同一节点 6 个目标同时发出，测到的延迟中位数从 2.0s
     抬到 7.0s、成功数从 62 掉到 37——弱节点被并发压垮，测出来的不是
     日常使用的体验。
  2. 可以提前判死，但要两票。失败分两种：目标站点拒绝（证书、IP 被封）1 秒多
     就断；节点本身拨不通要等到 mihomo 拨号超时，约 5 秒。后者剩下的目标多半
     一样，继续等只是白耗时间。但只凭第一个目标就判死误杀太多——对 23 个
     可用节点逐个测完整矩阵，Google 排第一会误杀 3 个、YouTube 排第一 7 个。
     所以：还没有任何目标连通、并且已经慢失败两次，才跳过其余目标；连败多轮
     的僵尸节点一票即停。每个死节点的开销从 6 次请求降到 2 次。

另外三个踩过的坑：
  - 升级 TLS 必须用 writer.start_tls() 原地升级。自己新建 writer 的话，
    旧 writer 被回收时它的 __del__ 会把连接关掉，表现为握手一完成就 EOF
    （第一版 432 次探测 0 次成功）。
  - 探测结束用 RST 关连接（见 _rst_close）：端口立刻释放，不用等对端。
  - 每秒请求数必须限速（见 set_rate）。真正占临时端口的不是探测器这一侧
    （实测峰值只有几十个 TIME_WAIT），而是 mihomo 连各个代理服务器的外连：
    拨不通由它先关，端口进 TIME_WAIT 要等 240 秒。第 175 轮峰值 13,488 个，
    离 Windows 的 16,384 个上限只差一点。
"""
from __future__ import annotations

import asyncio
import contextlib
import socket
import ssl
import struct
import time
import urllib.parse

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0 Safari/537.36")

# 失败耗时到这个值，说明是节点拨不通在等超时，而不是目标站点在拒绝
SLOW_FAIL_S = 3.0
# 比 mihomo 的拨号超时（约 5 秒）多留的余量，让它先断开
CLOSE_MARGIN_S = 0.35

_SKIP = {"ok": False, "ms": None, "err": "skipped"}


def _ssl_ctx() -> ssl.SSLContext:
    """与 requests 同一套根证书（certifi），校验口径不变。"""
    try:
        import certifi
        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        return ssl.create_default_context()


def _err(e: BaseException) -> str:
    if isinstance(e, (asyncio.TimeoutError, TimeoutError)):
        return "timeout"
    if isinstance(e, (ConnectionResetError, ConnectionAbortedError, BrokenPipeError)):
        return "reset"
    if isinstance(e, asyncio.IncompleteReadError):
        return "eof"
    if isinstance(e, ssl.SSLCertVerificationError):
        return "ssl"
    if isinstance(e, ssl.SSLError):
        return "eof" if isinstance(e, ssl.SSLEOFError) else "ssl"
    if isinstance(e, ConnectionRefusedError):
        return "refused"
    if isinstance(e, OSError):
        return "io"
    return "error"


async def _probe(port: int, url: str, connect_timeout: float, read_timeout: float,
                 ctx: ssl.SSLContext) -> dict:
    """经 127.0.0.1:port 的 HTTP 代理（CONNECT 隧道）访问 url，收到响应头即返回。

    返回 {ok, ms, err, dt}：dt 是本次探测的实际耗时（秒），用来判断慢失败。
    """
    u = urllib.parse.urlsplit(url)
    host = u.hostname or ""
    tport = u.port or (443 if u.scheme.lower() == "https" else 80)
    authority = f"[{host}]:{tport}" if ":" in host and not host.startswith("[") else f"{host}:{tport}"
    path = (u.path or "/") + (f"?{u.query}" if u.query else "")
    loop = asyncio.get_running_loop()
    t0 = time.perf_counter()
    writer = None
    try:
        reader = asyncio.StreamReader(limit=2 ** 16)
        protocol = asyncio.StreamReaderProtocol(reader)
        async with asyncio.timeout(connect_timeout + CLOSE_MARGIN_S):
            transport, _ = await loop.create_connection(lambda: protocol, "127.0.0.1", port)
            writer = asyncio.StreamWriter(transport, protocol, reader, loop)
            writer.write(f"CONNECT {authority} HTTP/1.1\r\nHost: {authority}\r\n\r\n".encode("ascii"))
            await writer.drain()
            head = await reader.readuntil(b"\r\n\r\n")
            if head.split(b" ", 2)[1:2] != [b"200"]:
                return {"ok": False, "ms": None, "err": "proxy", "dt": time.perf_counter() - t0}
            if u.scheme.lower() == "https":
                await writer.start_tls(ctx, server_hostname=host)
        async with asyncio.timeout(read_timeout + CLOSE_MARGIN_S):
            req = (f"GET {path} HTTP/1.1\r\nHost: {host}\r\nUser-Agent: {UA}\r\n"
                   f"Accept: */*\r\nConnection: close\r\n\r\n")
            writer.write(req.encode("ascii"))
            await writer.drain()
            while True:                      # 1xx 中间响应后面才是真正的响应
                head = await reader.readuntil(b"\r\n\r\n")
                parts = head.split(b" ", 2)
                if len(parts) < 2 or not parts[1].startswith(b"1"):
                    break
        return {"ok": True, "ms": int((time.perf_counter() - t0) * 1000), "err": "",
                "dt": time.perf_counter() - t0}
    except Exception as e:
        return {"ok": False, "ms": None, "err": _err(e), "dt": time.perf_counter() - t0}
    finally:
        if writer is not None:
            with contextlib.suppress(Exception):
                _rst_close(writer)


def _rst_close(writer: asyncio.StreamWriter) -> None:
    """用 RST 关连接：本机端口立刻释放，不用等对端，也不等发送缓冲区清空。

    close() 走的是四次挥手，本地端口要进 TIME_WAIT；而且它在发送缓冲区没
    清空时不会立刻关，对端不收就一直挂着。设 SO_LINGER=0 再 abort，内核直接
    发 RST。对端收到 RST 会把这条连接连同它到目标站的那段一起丢掉，正是
    我们想要的。
    注意：真正占满临时端口的不是这一侧（实测峰值只有几十个），是 mihomo
    的外连，那个靠 set_rate() 限速解决。"""
    sock = writer.get_extra_info("socket")
    try:
        if sock is not None:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("HH", 1, 0))
    except OSError:
        pass
    # close() 会等发送缓冲区清空才真正关，对端不收就一直挂着；abort 立刻关
    writer.transport.abort()


def set_rate(rps: float) -> None:
    """限制每秒新发起的请求数，0 表示不限。引擎每轮开始时按设置调一次。

    为什么需要：每次请求 mihomo 都要先连一遍代理服务器，拨不通再主动关掉，
    本机那个临时端口就进了 TIME_WAIT，Windows 上要等 240 秒才能复用，而默认
    一共只有 16,384 个临时端口——也就是每秒超过约 68 次请求就会耗尽，届时
    这台电脑上所有程序都建不了新连接。第 175 轮实测峰值 13,488 个（85%）。
    默认 36 次/秒，占用封顶在一半左右。"""
    _MAX_RPS[0] = max(0.0, float(rps or 0))


_MAX_RPS = [0.0]


class _Gate:
    """限速闸：先在锁内排好各自的放行时刻，再在锁外等，等待不会堵住别人。"""

    def __init__(self, rate: float):
        self.rate = max(0.0, rate)
        self._next = 0.0
        self._lock = asyncio.Lock()

    async def wait(self) -> None:
        if not self.rate:
            return
        async with self._lock:
            loop = asyncio.get_running_loop()
            now = loop.time()
            start = max(now, self._next)
            self._next = start + 1.0 / self.rate
        if start > now:
            await asyncio.sleep(start - now)


async def _probe_node(port: int, targets: list[dict], connect_timeout: float, ctx: ssl.SSLContext,
                      fast_fail: int, cancelled) -> dict:
    """一个节点的全部目标，按给定顺序串行测。

    fast_fail 是提前退出的档位：
      0  不提前退出。收藏节点和手动重测要把每个目标都看清楚。
      1  首个目标慢失败就停。只给僵尸节点（连败多轮且近期没成功过）。
      2  还没有任何目标连通、并且已经慢失败两次，才停。给其余节点。

    「慢失败」= 不通且耗时 ≥ 3 秒，是节点自己拨不出去；目标站点拒绝
    （证书不对、IP 被封）1 秒多就断，不算。对 23 个可用节点实测：只看首个目标
    就停会误杀 3～7 个（取决于哪个目标排第一）；要「连续两次慢失败且一无所获」
    才停，一个都没误杀，而每个死节点的开销从 6 次请求降到 2 次。"""
    res: dict = {}
    slow = 0
    for i, t in enumerate(targets):
        if cancelled is not None and cancelled():
            return res
        r = await _probe(port, t["url"], connect_timeout, float(t["timeout_s"]), ctx)
        res[t["id"]] = r
        if not fast_fail:
            continue
        if r["ok"]:
            fast_fail = 0 if fast_fail == 2 else fast_fail     # 档位 2：已经有目标连通，后面全部测完
        elif r["dt"] >= SLOW_FAIL_S:
            slow += 1
            if (fast_fail == 1 and i == 0) or (fast_fail == 2 and slow >= 2):
                for t2 in targets[i + 1:]:
                    res[t2["id"]] = dict(_SKIP)
                break
    return res


async def run_matrix(items: list[tuple[int, int]], targets: list[dict], conc: int,
                     connect_timeout: float = 5.0, on_progress=None, cancelled=None,
                     fast_fail=None) -> dict:
    """items: [(node_id, 监听端口)]。返回 {node_id: {target_id: {ok, ms, err, dt}}}。

    conc 是全局在途请求数的上限；一个节点同一时刻只占一个，所以它也是在途
    节点数。另外受 set_rate() 的每秒请求数限制。
    fast_fail(node_id) 返回这个节点的提前退出档位（见 _probe_node）。
    on_progress(done_nodes, total_nodes, elapsed_s) 至多每半秒回调一次。
    被取消时只返回已经测完的节点。
    """
    out: dict = {}
    if not items or not targets:
        return out
    total = len(items)
    sem = asyncio.Semaphore(max(1, conc))
    gate = _Gate(_MAX_RPS[0])
    ctx = await asyncio.get_running_loop().run_in_executor(None, _ssl_ctx)
    should_fast = fast_fail or (lambda _nid: False)
    state = {"done": 0, "last": 0.0}
    t0 = time.perf_counter()

    async def one(nid: int, port: int) -> None:
        async with sem:
            await gate.wait()
            if cancelled is not None and cancelled():
                return
            res = await _probe_node(port, targets, connect_timeout, ctx, should_fast(nid), cancelled)
            if len(res) == len(targets):
                out[nid] = res
            state["done"] += 1
            now = time.perf_counter()
            if on_progress is not None and (state["done"] >= total or now - state["last"] >= 0.5):
                state["last"] = now
                on_progress(state["done"], total, now - t0)

    await asyncio.gather(*[asyncio.create_task(one(nid, port)) for nid, port in items])
    return out


def clean(result: dict) -> dict:
    """落库前的结果：去掉 dt，统一成 {ok: 0/1, ms, err}。"""
    return {str(tid): {"ok": 1 if v.get("ok") else 0, "ms": v.get("ms"), "err": v.get("err", "")}
            for tid, v in result.items()}
