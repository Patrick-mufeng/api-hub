# -*- coding: utf-8 -*-
"""订阅分发：多软件格式输出 + 多订阅（realtime / vault / custom）

支持的输出格式（按客户端生态归类）：
  clash        Clash / mihomo / Clash Verge / ClashMetaForAndroid  → YAML
  clash-meta   同上但带 meta 专属字段（client-fingerprint / reality）
  v2ray        V2RayN / V2RayNG / NekoBox / Shadowrocket          → base64 分享链接
  v2ray-raw    同上但不做 base64（纯分享链接逐行，便于人工阅读）
  singbox      sing-box / SFI / SFM / Karing                       → JSON
  singbox-yaml 保留占位（sing-box 只吃 JSON，这里给 Hiddify 风格）
  surge        Surge / Shadowrocket(Surge 语法)                    → conf
  quantumult   Quantumult X                                        → conf
  loon         Loon                                               → conf
  shadowrocket Shadowrocket 订阅（base64，等价 v2ray）              → base64
               另有 to_shadowrocket_json 给导出文件用（备份 JSON，见 export.py）
  trojan       Trojan-Go                                          → 分享链接

过滤条件（filters JSON）：
  max_latency(ms) / min_latency / countries([]) / types([])
  include / exclude（节点名正则） / only_fav / limit
"""
from __future__ import annotations

import base64
import json
import re
import secrets
import time
import uuid
from typing import Any

import yaml

from . import db, mihomo, parser

# 格式 → (content_type, 扩展名)
FORMAT_META = {
    "clash":        ("text/yaml; charset=utf-8", "yaml"),
    "clash-meta":   ("text/yaml; charset=utf-8", "yaml"),
    "v2ray":        ("text/plain; charset=utf-8", "txt"),
    "v2ray-raw":    ("text/plain; charset=utf-8", "txt"),
    "singbox":      ("application/json; charset=utf-8", "json"),
    "surge":        ("text/plain; charset=utf-8", "conf"),
    "quantumult":   ("text/plain; charset=utf-8", "conf"),
    "loon":         ("text/plain; charset=utf-8", "conf"),
    "shadowrocket": ("text/plain; charset=utf-8", "txt"),
    "trojan":       ("text/plain; charset=utf-8", "txt"),
}

FORMATS = tuple(FORMAT_META.keys())

# 格式 → 面向的客户端（前端展示用）
FORMAT_CLIENTS = {
    "clash":        "Clash · mihomo · Clash Verge · CFW",
    "clash-meta":   "Clash Meta · mihomo · FlClash · Verge Rev",
    "v2ray":        "V2RayN · V2RayNG · NekoBox · v2rayA",
    "v2ray-raw":    "V2RayN（明文链接，便于复制）",
    "singbox":      "sing-box · SFI · SFM · Karing · Hiddify",
    "surge":        "Surge · Shadowrocket（Surge 语法）",
    "quantumult":   "Quantumult X",
    "loon":         "Loon",
    "shadowrocket": "Shadowrocket · Stash",
    "trojan":       "Trojan-Go · 通用链接",
}


def apply_filters(nodes: list[dict], filters: dict) -> list[dict]:
    max_lat = filters.get("max_latency") or None
    min_lat = filters.get("min_latency") or None
    try:
        max_lat = int(max_lat) if max_lat else None
        min_lat = int(min_lat) if min_lat else None
    except (TypeError, ValueError):
        max_lat = min_lat = None
    countries = {c.upper() for c in (filters.get("countries") or []) if c}
    types = {t.lower() for t in (filters.get("types") or []) if t}
    inc = (filters.get("include") or "").strip()
    exc = (filters.get("exclude") or "").strip()
    only_fav = bool(filters.get("only_fav"))
    limit = filters.get("limit")
    try:
        limit = int(limit) if limit else 0
    except (TypeError, ValueError):
        limit = 0
    try:
        inc_re = re.compile(inc, re.I) if inc else None
        exc_re = re.compile(exc, re.I) if exc else None
    except re.error:
        inc_re = exc_re = None

    out = []
    for n in nodes:
        lat = n["best_latency"]
        if max_lat and (lat or 10 ** 9) > max_lat:
            continue
        if min_lat and (lat or 0) < min_lat:
            continue
        if countries and (n["cc"] or "").upper() not in countries:
            continue
        if types and n["type"].lower() not in types:
            continue
        if inc_re and not inc_re.search(n["name"] or ""):
            continue
        if exc_re and exc_re.search(n["name"] or ""):
            continue
        if only_fav and n.get("fav_status") not in ("active", "locked"):
            continue
        out.append(n)
    out.sort(key=lambda x: (x["best_latency"] if x["best_latency"] is not None else 10 ** 9, x["id"]))
    return out[:limit] if limit else out


def _display_name(n: dict, used: set) -> str:
    base = f"{(n['cc'] or 'NA').upper()} · {n['fp'][:4]}" if n.get("fp") else (n["name"] or "node")
    # 各客户端对名字里的特殊字符容忍度不同，统一剔除
    base = re.sub(r"[\\/\"'\[\]{}(),:=]", "", base)[:40] or "node"
    name = base
    i = 2
    while name in used:  # mihomo 按 name 索引，必须唯一
        name = f"{base} {i}"
        i += 1
    used.add(name)
    return name


def _proxies(nodes: list[dict]) -> list[dict]:
    """把节点的 proxy_json 取出并赋予唯一显示名"""
    used: set = set()
    out = []
    for n in nodes:
        try:
            p = json.loads(n["proxy_json"])
        except Exception:
            continue
        p["name"] = _display_name(n, used)
        out.append(p)
    return out


# ---------------- Clash 系 ----------------
def _clash_proxy(p: dict, meta: bool) -> dict:
    """单个 proxy 转为 Clash 可识别结构；meta=True 时补 reality / fingerprint"""
    q = dict(p)
    # Clash 不认识 sing-box 的字段，去掉以免报错
    for k in ("udp", "tls"):
        if k == "tls" and q.get("tls") is True:
            q["tls"] = True  # clash 支持 tls 布尔
        elif k == "udp":
            pass
    if not meta:
        q.pop("client-fingerprint", None)
        ro = q.get("reality-opts")
        if ro:
            # 老版 Clash 不支持 reality，降级为普通 tls
            q.pop("reality-opts", None)
    return q


def to_clash(nodes: list[dict], meta: bool = False) -> str:
    proxies = [_clash_proxy(p, meta) for p in _proxies(nodes)]
    names = [p["name"] for p in proxies]
    cfg: dict[str, Any] = {
        "mixed-port": 7890,
        "allow-lan": False,
        "mode": "rule",
        "log-level": "info",
        "proxies": proxies,
        "proxy-groups": [],
        "rules": ["MATCH,PROXY"],
    }
    if names:
        cfg["proxy-groups"] = [
            {"name": "PROXY", "type": "select", "proxies": ["AUTO"] + names},
            {"name": "AUTO", "type": "url-test", "proxies": names,
             "url": "http://www.gstatic.com/generate_204", "interval": 300,
             "tolerance": 50},
        ]
    return mihomo.dump_config(cfg)


# ---------------- 分享链接系 ----------------
def to_v2ray(nodes: list[dict], raw: bool = False) -> str:
    used: set = set()
    lines = []
    for n in nodes:
        try:
            p = json.loads(n["proxy_json"])
        except Exception:
            continue
        p["name"] = _display_name(n, used)
        link = parser.to_link(p)
        if link:
            lines.append(link)
    body = "\n".join(lines)
    return body if raw else base64.b64encode(body.encode()).decode()


def to_shadowrocket(nodes: list[dict]) -> str:
    return to_v2ray(nodes, raw=False)


# ---------------- sing-box ----------------
def _singbox_outbound(p: dict) -> dict | None:
    t = (p.get("type") or "").lower()
    net = (p.get("network") or "tcp").lower()
    if net not in ("tcp", "raw", "ws", "grpc"):
        # sing-box 没有 xhttp / httpupgrade 这类传输层，硬转 tcp 会产出
        # 「看着正常但永远连不上」的死节点——与 shadowrocket 备份 JSON 同一原则：跳过
        return None
    tls = {}
    if p.get("tls") or t in ("trojan", "hysteria2", "hy2", "tuic"):
        tls = {"enabled": True}
        sni = p.get("servername") or p.get("sni") or p.get("server")
        if sni:
            tls["server_name"] = sni
        if p.get("skip-cert-verify") or p.get("insecure"):
            tls["insecure"] = True
        alpn = p.get("alpn")
        if alpn:
            tls["alpn"] = alpn if isinstance(alpn, list) else [alpn]
        fp = p.get("client-fingerprint")
        if fp:
            tls["utls"] = {"enabled": True, "fingerprint": fp}
        ro = p.get("reality-opts") or {}
        if ro:
            tls["reality"] = {"enabled": True,
                              "public_key": ro.get("public-key", ""),
                              "short_id": ro.get("short-id", "")}

    base = {"tag": p["name"], "server": p.get("server", ""), "server_port": int(p.get("port") or 0)}
    net = (p.get("network") or "tcp").lower()
    transport = None
    if net == "ws":
        ws = p.get("ws-opts") or {}
        transport = {"type": "ws", "path": ws.get("path", "/")}
        hdrs = (ws.get("headers") or {})
        if hdrs:
            transport["headers"] = hdrs
    elif net == "grpc":
        transport = {"type": "grpc",
                     "service_name": (p.get("grpc-opts") or {}).get("grpc-service-name", "")}
    elif net in ("http", "h2"):
        h2 = p.get("h2-opts") or {}
        transport = {"type": "http", "path": h2.get("path", "/")}
        host = h2.get("host") or []
        if host:
            transport["host"] = host if isinstance(host, list) else [host]

    if t == "vmess":
        o = {**base, "type": "vmess", "uuid": p.get("uuid", ""),
             "security": p.get("cipher") or "auto",
             "alter_id": int(p.get("alterId", 0) or 0)}
    elif t == "vless":
        o = {**base, "type": "vless", "uuid": p.get("uuid", "")}
        flow = p.get("flow")
        if flow:
            o["flow"] = flow
    elif t == "trojan":
        o = {**base, "type": "trojan", "password": p.get("password", "")}
    elif t in ("hysteria2", "hy2"):
        o = {**base, "type": "hysteria2", "password": p.get("password") or p.get("auth", "")}
        # obfs（salamander）不写出去，客户端那边就连不上：sing-box 需要
        # 显式的 obfs 块，不是从密码里猜出来的
        if p.get("obfs"):
            o["obfs"] = {"type": p["obfs"], "password": p.get("obfs-password", "")}
    elif t == "tuic":
        o = {**base, "type": "tuic", "uuid": p.get("uuid", ""),
             "password": p.get("password", "")}
        cc = p.get("congestion-controller")
        if cc:
            o["congestion_control"] = cc
    elif t == "ss":
        o = {**base, "type": "shadowsocks", "method": p.get("cipher", ""),
             "password": p.get("password", "")}
    else:
        return None

    if tls:
        o["tls"] = tls
    if transport:
        o["transport"] = transport
    return o


def to_singbox(nodes: list[dict]) -> str:
    outbounds = []
    tags = []
    for p in _proxies(nodes):
        o = _singbox_outbound(p)
        if o:
            outbounds.append(o)
            tags.append(o["tag"])
    cfg = {
        "log": {"level": "info"},
        "inbounds": [{"type": "mixed", "tag": "mixed-in",
                      "listen": "127.0.0.1", "listen_port": 2080}],
        "outbounds": [
            {"type": "selector", "tag": "proxy", "outbounds": ["auto"] + tags,
             "default": "auto"},
            {"type": "urltest", "tag": "auto", "outbounds": tags or ["direct"],
             "url": "http://www.gstatic.com/generate_204", "interval": "5m"},
        ] + outbounds + [{"type": "direct", "tag": "direct"}],
        # 不带任何 route rule：旧写法 {"protocol": "dns", ...} 在 sing-box 1.12+
        # 直接解析失败（unknown field，新内核一加载就报格式错误，Hiddify / Karing /
        # NekoBox 全中招），新写法 {"action": "hijack-dns"} 又是 1.11 才引入的，
        # 两头不讨好。干脆全走 final=proxy，新旧内核都能加载。
        "route": {"final": "proxy", "auto_detect_interface": True},
    }
    return json.dumps(cfg, ensure_ascii=False, indent=2)


# ---------------- 规则型客户端（Surge / Quantumult / Loon）----------------
def _surge_line(p: dict) -> str:
    t = (p.get("type") or "").lower()
    name = p["name"]
    srv, port = p.get("server", ""), int(p.get("port") or 0)
    tls = bool(p.get("tls")) or t in ("trojan", "hysteria2", "hy2", "tuic")
    sni = p.get("servername") or p.get("sni") or ""
    net = (p.get("network") or "tcp").lower()
    ws = p.get("ws-opts") or {}
    parts = []

    if t == "ss":
        parts = [f"{name} = ss", srv, str(port), f'encrypt-method={p.get("cipher","")}',
                 f'password={p.get("password","")}']
    elif t == "vmess":
        parts = [f"{name} = vmess", srv, str(port), f'username={p.get("uuid","")}',
                 f'vmess-aead={"true" if not p.get("alterId") else "false"}']
    elif t == "vless":
        parts = [f"{name} = vless", srv, str(port), f'username={p.get("uuid","")}']
        if p.get("flow"):
            parts.append(f'flow={p["flow"]}')
    elif t == "trojan":
        parts = [f"{name} = trojan", srv, str(port), f'password={p.get("password","")}']
    elif t in ("hysteria2", "hy2"):
        parts = [f"{name} = hysteria2", srv, str(port),
                 f'password={p.get("password") or p.get("auth","")}']
    else:
        return ""

    if tls and t not in ("trojan", "hysteria2", "hy2"):
        parts.append("tls=true")
    if sni:
        parts.append(f"sni={sni}")
    if p.get("skip-cert-verify") or p.get("insecure"):
        parts.append("skip-cert-verify=true")
    if net == "ws":
        parts.append("ws=true")
        parts.append(f'ws-path={ws.get("path", "/")}')
        host = (ws.get("headers") or {}).get("Host")
        if host:
            parts.append(f"ws-headers=Host:{host}")
    elif net == "grpc":
        parts.append("grpc=true")
        gname = (p.get("grpc-opts") or {}).get("grpc-service-name", "")
        if gname:
            parts.append(f"grpc-service-name={gname}")
    return ", ".join(parts)


def to_surge(nodes: list[dict]) -> str:
    lines = []
    for p in _proxies(nodes):
        ln = _surge_line(p)
        if ln:
            lines.append(ln)
    head = [
        "#!MANAGED-CONFIG interval=600",
        "",
        "[General]",
        "loglevel = notify",
        "internet-test-url = http://www.gstatic.com/generate_204",
        "",
        "[Proxy]",
    ]
    groups = [
        "",
        "[Proxy Group]",
        f'Proxy = select, {"Auto, " if lines else ""}DIRECT',
        f"Auto = url-test, {', '.join(p['name'] for p in _proxies(nodes)) or 'DIRECT'}",
        "",
        "[Rule]",
        "FINAL,Proxy",
    ]
    return "\n".join(head + lines + groups)


def to_quantumult(nodes: list[dict]) -> str:
    lines = []
    for p in _proxies(nodes):
        ln = _surge_line(p)
        if ln:
            lines.append(ln.replace(" = ", " = ", 1))
    names = [p["name"] for p in _proxies(nodes)]
    head = [
        "[General]",
        "server_check_url=http://www.gstatic.com/generate_204",
        "",
        "[Proxy]",
    ]
    tail = [
        "",
        "[Proxy Group]",
        f"Proxy = select, {', '.join(names) if names else 'direct'}",
        f"Auto = url-test, {', '.join(names) if names else 'direct'}, url=http://www.gstatic.com/generate_204, interval=600",
        "",
        "[filter_local]",
        "final, Proxy",
    ]
    return "\n".join(head + lines + tail)


# ---------------- Shadowrocket 原生备份 JSON（导出文件专用） ----------------
# 字段名的唯一权威依据是 Shadowrocket 自己「导出」的备份 JSON（app 直出样本）。
# 社区文档只覆盖 .conf，与备份 JSON 是两套字段体系：vless 的 uuid 在 password
# 里、传输层走 obfs 字段（websocket/grpc）、ws 的 Host 头在 obfsParam、REALITY
# 是驼峰 publicKey/shortId。凡样本里出现过的字段照抄；样本没有、靠推断补的
# 字段（flow / allowInsecure / gRPC 的 path）在代码里逐处注明。
_SR_EMPTY_FIELDS = (
    "obfsParam", "alpn", "cert", "mode", "mtu", "tlsProfile", "hpkp",
    "path", "downmbps", "privateKey", "user", "ech", "plugin", "method",
    "data", "filter", "protoParam", "reserved", "alterId", "upmbps",
    "keepalive", "dns", "publicKey", "peer", "title", "proto", "password",
    "shortId", "chain", "ip",
)


def _sr_entry(p: dict, cc: str, now: float) -> dict | None:
    """单个 mihomo proxy dict → Shadowrocket 备份 JSON 条目。"""
    t = (p.get("type") or "").lower()
    if t == "hy2":
        t = "hysteria2"
    net = (p.get("network") or "tcp").lower()
    if net not in ("tcp", "raw", "ws", "grpc"):
        return None  # xhttp 等 Shadowrocket 没有的传输层，不产出死节点

    e = {k: "" for k in _SR_EMPTY_FIELDS}
    e.update({
        "uuid": str(uuid.uuid4()).upper(),   # app 内部条目 id，随机即可
        "type": t.upper(),
        "host": str(p.get("server") or ""),
        "port": str(int(p.get("port") or 0)),
        "udp": 1,
        "obfs": "none",
        "proto": "none",
        "flag": (cc or "WW").upper(),
        "created": now, "updated": now, "weight": now, "ping": "",
    })

    if net == "ws":
        ws = p.get("ws-opts") or {}
        e["obfs"] = "websocket"
        e["path"] = str(ws.get("path") or "")
        hdrs = ws.get("headers") or {}
        e["obfsParam"] = str(hdrs.get("Host") or "") if isinstance(hdrs, dict) else ""
    elif net == "grpc":
        # gRPC 的 serviceName 在它的分享链接里就走 path 参数
        # （Xboard 给 Shadowrocket 的下发同理），备份 JSON 沿用这一惯例
        e["obfs"] = "grpc"
        e["path"] = str((p.get("grpc-opts") or {}).get("grpc-service-name") or "")

    # tls 只给天生 TLS 的协议恒置 true；vmess/vless/ss 按 dict 原值
    if t in ("trojan", "hysteria2", "tuic") or p.get("tls"):
        e["tls"] = True
    sni = p.get("sni") or p.get("servername") or ""
    if sni:
        e["peer"] = sni
    if p.get("skip-cert-verify") or p.get("insecure"):
        # 字段名按它的分享链接参数 allowInsecure 推断（样本节点未带此字段）
        e["allowInsecure"] = 1
    alpn = p.get("alpn")
    if isinstance(alpn, list) and alpn:
        e["alpn"] = ",".join(str(a) for a in alpn)  # JSON 字符串放得下逗号，多值无损

    if t == "vless":
        e["password"] = p.get("uuid", "")    # vless 的 uuid 在 password 字段（样本证实）
        e["method"] = "none"
        ro = p.get("reality-opts") or {}
        if ro.get("public-key"):
            e["publicKey"] = ro["public-key"]
        if ro.get("short-id"):
            e["shortId"] = ro["short-id"]
        if p.get("flow"):
            e["flow"] = p["flow"]            # 字段名推断：样本无流控节点，未见此字段
    elif t == "vmess":
        e["password"] = p.get("uuid", "")
        e["alterId"] = int(p.get("alterId") or 0)
        e["method"] = p.get("cipher") or "auto"
    elif t == "trojan":
        e["password"] = p.get("password", "")
    elif t == "ss":
        e["method"] = p.get("cipher") or "none"
        e["password"] = p.get("password", "")
        po = p.get("plugin-opts") or {}
        if po.get("mode"):
            e["obfs"] = po["mode"]
            if po.get("host"):
                e["obfsParam"] = po["host"]
    elif t == "hysteria2":
        e["password"] = p.get("password") or p.get("auth") or ""
        if p.get("obfs"):
            e["obfs"] = p["obfs"]
            if p.get("obfs-password"):
                # hysteria 系的混淆密码在分享链接里就是 obfsParam 参数，沿用
                e["obfsParam"] = p["obfs-password"]
    elif t == "tuic":
        e["password"] = p.get("password", "")
        if p.get("uuid"):
            e["user"] = p["uuid"]
    else:
        return None
    return e


def to_shadowrocket_json(nodes: list[dict]) -> str:
    """Shadowrocket 备份 JSON（与 app「导出」完全同格式），导入时选文件即可。

    为什么换掉 .conf：conf 的「编写本地节点」是兼容写法，实测 Shadowrocket
    的文件导入不认；备份 JSON 是 app 自身导出/还原用的格式，走它自己的
    解析器。base64 更不行——那只在订阅 URL / 剪贴板路径生效。
    Shadowrocket 不支持传输层（xhttp / httpupgrade 等）的节点直接跳过，
    不产出死节点；跳过数由 export.export_count 折算进导出计数。
    订阅侧的 to_shadowrocket（base64）保持不动：订阅 URL 路径吃的仍是 base64。
    """
    now = time.time()
    out = []
    used: set = set()
    for n in nodes:
        try:
            p = json.loads(n["proxy_json"])
        except Exception:
            continue
        p["name"] = _display_name(n, used)
        e = _sr_entry(p, n.get("cc") or "", now)
        if e:
            out.append(e)
    return json.dumps(out, ensure_ascii=False, indent=2)


def to_loon(nodes: list[dict]) -> str:
    lines = []
    for p in _proxies(nodes):
        ln = _surge_line(p)
        if ln:
            lines.append(ln)
    names = [p["name"] for p in _proxies(nodes)]
    head = ["[General]", "internet-test-url = http://www.gstatic.com/generate_204", "", "[Proxy]"]
    tail = [
        "",
        "[Proxy Group]",
        f"Proxy = select, {', '.join(names) if names else 'DIRECT'}",
        f"Auto = url-test, {', '.join(names) if names else 'DIRECT'}, url = http://www.gstatic.com/generate_204, interval = 600",
        "",
        "[Rule]",
        "FINAL,Proxy",
    ]
    return "\n".join(head + lines + tail)


# ---------------- 渲染入口 ----------------
def render_body(kind: str, fmt: str, filters: dict, nodes: list[dict]) -> str:
    if fmt == "clash":
        return to_clash(nodes, meta=False)
    if fmt == "clash-meta":
        return to_clash(nodes, meta=True)
    if fmt == "v2ray":
        return to_v2ray(nodes, raw=False)
    if fmt == "v2ray-raw":
        return to_v2ray(nodes, raw=True)
    if fmt == "singbox":
        return to_singbox(nodes)
    if fmt == "surge":
        return to_surge(nodes)
    if fmt == "quantumult":
        return to_quantumult(nodes)
    if fmt == "loon":
        return to_loon(nodes)
    if fmt == "shadowrocket":
        return to_shadowrocket(nodes)
    if fmt == "trojan":
        return to_v2ray(nodes, raw=True)
    return to_clash(nodes, meta=False)


def node_pool(kind: str, filters: dict) -> list[dict]:
    with db.conn() as c:
        if kind == "realtime":
            rows = c.execute("SELECT * FROM nodes WHERE alive=1").fetchall()
        elif kind == "vault":
            rows = c.execute(
                "SELECT * FROM nodes WHERE alive=1 AND fav_status IN ('active','locked')").fetchall()
        else:
            # 自定义订阅：按 filters 里的 pool 决定
            pool = filters.get("pool") or "vault"
            if pool == "all":
                rows = c.execute("SELECT * FROM nodes WHERE alive=1").fetchall()
            elif pool == "fav":
                rows = c.execute(
                    "SELECT * FROM nodes WHERE alive=1 AND fav_status IN ('active','locked')").fetchall()
            else:
                rows = c.execute("SELECT * FROM nodes WHERE alive=1").fetchall()
    return apply_filters([dict(r) for r in rows], filters)


def render(kind: str, fmt: str | None = None) -> tuple[str, str, str]:
    """返回 (body, content_type, filename)。

    fmt 不传就用这条订阅保存的格式；传了就按它渲染（/sub/<token>?fmt=clash-meta）。
    这样同一条订阅可以给不同客户端各发一份：手机要 base64、电脑要 Clash YAML，
    各存各的链接，不用改保存的格式——改了会让别的设备上已经导入的链接跟着变。"""
    with db.conn() as c:
        sub = c.execute("SELECT * FROM subs WHERE kind=?", (kind,)).fetchone()
        if not sub:
            return "# 未知订阅", "text/plain", "sub.txt"
        filters = json.loads(sub["filters"] or "{}")
        fmt = fmt if fmt in FORMATS else (sub["format"] or "clash")
    nodes = node_pool(kind, filters)
    body = render_body(kind, fmt, filters, nodes)
    ct, ext = FORMAT_META.get(fmt, ("text/plain; charset=utf-8", "txt"))
    return body, ct, f"api-hub-{kind}.{ext}"


def retoken(kind: str) -> str:
    token = secrets.token_urlsafe(16)
    with db.conn() as c:
        c.execute("UPDATE subs SET token=? WHERE kind=?", (token, kind))
        c.commit()
    return token


def update_sub(kind: str, fmt: str, filters: dict) -> bool:
    if fmt not in FORMATS:
        return False
    with db.conn() as c:
        c.execute("UPDATE subs SET format=?,filters=? WHERE kind=?",
                  (fmt, json.dumps(filters, ensure_ascii=False), kind))
        c.commit()
    return True
