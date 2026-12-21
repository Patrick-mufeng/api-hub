# -*- coding: utf-8 -*-
"""节点导出 / 导入：把节点池打包成文件，别人拿走就能直接用。

为什么不塞进 subs.py：
  订阅是「常驻更新的 URL」，导出是「一次性快照文件」，语义不同。
  订阅必须走 token + filters 的固定配置，导出要允许任意范围（当前筛选结果、
  勾选的一批、全部存活、收藏库）和额外格式（api-hub-json / csv）。

格式选择的原则——先保证对方客户端能直接吃：
  clash / clash-meta   → Clash Verge、mihomo、FlClash 直接加载
  singbox              → sing-box、Karing、Hiddify 直接加载
  v2ray / v2ray-raw    → base64 订阅 / 明文链接，V2RayN、NekoBox 导入
  surge / quantumult / loon / shadowrocket / trojan  → 对应客户端
  api-hub-json         → 自己人之间传的「无损包」：完整 proxy dict + 测试信息
  csv                  → 表格核对，同时把分享链接列塞进去，也能再导回来

导入优先走 api-hub-json 的原生 proxy dict，而不是 to_link→parse_uri 往返：
后者是有损的（aid=0、skip-cert-verify、部分 grpc 参数会在往返中丢失），
实测会导致「导进来看着正常、其实少参数连不上」。
"""
from __future__ import annotations

import csv
import io
import json
import time
from typing import Any

import yaml

from . import db, parser, subs

MAGIC = "api-hub/nodes"
VERSION = 1

# 除 subs 里已有的客户端格式外，导出专用格式
_EXTRA = {
    "api-hub-json": {
        "clients": "API-HUB（保留完整参数与测试信息，互相导入用这个）",
        "ext": "json",
        "ctype": "application/json; charset=utf-8",
    },
    "csv": {
        "clients": "Excel / 表格工具（含分享链接列，可再导回）",
        "ext": "csv",
        "ctype": "text/csv; charset=utf-8",
    },
}

# 导出与订阅对同一格式键的语义分叉：订阅走 URL（Shadowrocket 吃 base64），
# 导出是文件（Shadowrocket「文件」入口只认 conf，base64 会弹「配置文件
# 格式不正确」）。只在导出侧覆盖展示元数据与扩展名，subs 本体不动。
_EXPORT_OVERRIDE = {
    "shadowrocket": {
        "clients": "Shadowrocket（原生备份 JSON，与 app「导出」同格式）",
        "ext": "json",
        "ctype": "application/json; charset=utf-8",
    },
}


def format_list() -> list[dict]:
    """给前端用的格式清单：无损包排第一，客户端格式居中，csv 收尾。"""
    out = [dict(key=k, label=_EXTRA[k]["clients"].split('（')[0], **_EXTRA[k])
           for k in ("api-hub-json",)]
    for k in subs.FORMATS:
        ov = _EXPORT_OVERRIDE.get(k) or {}
        ct, ext = ov.get("ctype"), ov.get("ext")
        if not (ct and ext):
            ct, ext = subs.FORMAT_META[k]
        out.append({"key": k, "clients": ov.get("clients") or subs.FORMAT_CLIENTS.get(k, ""),
                    "ext": ext, "ctype": ct})
    out.append(dict(key="csv", **_EXTRA["csv"]))
    return out


# 旧键 → 新键。改名后仍要认得出以前导出的包与别人缓存下来的请求体，
# 否则「昨天能导，今天报不支持的格式」这种回退最伤信任。
FORMAT_ALIAS = {"subhub-json": "api-hub-json"}


def normalize_format(fmt: str) -> str:
    return FORMAT_ALIAS.get((fmt or "").strip(), (fmt or "").strip())


def format_meta(fmt: str) -> tuple[str, str]:
    """返回 (content_type, ext)"""
    fmt = normalize_format(fmt)
    if fmt in _EXTRA:
        return _EXTRA[fmt]["ctype"], _EXTRA[fmt]["ext"]
    ov = _EXPORT_OVERRIDE.get(fmt)
    if ov:
        return ov["ctype"], ov["ext"]
    return subs.FORMAT_META.get(fmt, ("text/plain; charset=utf-8", "txt"))


# ---------------- 选节点 ----------------
def node_where(alive: str = "", fav: str = "", cc: str = "", type: str = "",
               target: Any = "", q: str = "") -> tuple[str, list]:
    """节点池列表与导出共用的筛选口径。

    必须共用地基：导出抽屉里的「当前筛选结果」如果自己另写一套 WHERE，
    迟早和列表页对不上——用户看到 200 条、导出 187 条，就再也不敢用了。
    所以这里只写一次，server.list_nodes 与 export.select_nodes 都调它。
    """
    where: list[str] = []
    args: list = []
    if alive == "1":
        where.append("alive=1")
    elif alive == "0":
        where.append("alive=0")
    if fav == "1":
        where.append("fav_status IN ('active','locked')")
    elif fav == "banned":
        where.append("fav_status='banned'")
    if cc:
        where.append("cc=?")
        args.append(str(cc).upper())
    if type:
        where.append("type=?")
        args.append(str(type))
    if target:
        # 按目标连通筛选。旧写法是 CAST(per_target AS TEXT) LIKE '%"3": {"ok": 1%'，
        # 依赖 JSON 冒号后面有空格；引擎改写紧凑 JSON 之后会一条都匹配不上。
        # 换成精确的 json_extract，per_target 为空串的行跳过。
        where.append("CASE WHEN per_target='' THEN 0 "
                     "ELSE json_extract(per_target, '$.' || ? || '.ok') END = 1")
        args.append(str(int(target)))
    if q:
        where.append("(name LIKE ? OR server LIKE ?)")
        args += [f"%{q}%", f"%{q}%"]
    return ("WHERE " + " AND ".join(where)) if where else "", args


def select_nodes(scope: str = "alive", filters: dict | None = None,
                 ids: list[int] | None = None, view: dict | None = None) -> list[dict]:
    """按范围取节点行，再套用与订阅一致的过滤语义。

    scope=view 时按 view 里的节点池筛选条件取（导出「当前筛选结果」用）。
    """
    filters = filters or {}
    with db.conn() as c:
        if ids:
            marks = ",".join("?" * len(ids))
            rows = c.execute(f"SELECT * FROM nodes WHERE id IN ({marks})", ids).fetchall()
        elif view is not None:
            w, args = node_where(**(view or {}))
            rows = c.execute(f"SELECT * FROM nodes {w}", args).fetchall()
        elif scope == "vault":
            rows = c.execute(
                "SELECT * FROM nodes WHERE alive=1 AND fav_status IN ('active','locked')").fetchall()
        elif scope == "all":
            rows = c.execute("SELECT * FROM nodes").fetchall()
        elif scope == "dead":
            rows = c.execute("SELECT * FROM nodes WHERE alive=0").fetchall()
        else:
            rows = c.execute("SELECT * FROM nodes WHERE alive=1").fetchall()
    nodes = subs.apply_filters([dict(r) for r in rows], filters)
    if ids:  # 勾选导出保持用户勾选顺序，方便对照
        order = {nid: i for i, nid in enumerate(ids)}
        nodes.sort(key=lambda n: order.get(n["id"], 10 ** 9))
    return nodes


# ---------------- 各格式渲染 ----------------
def to_api_hub_json(nodes: list[dict]) -> str:
    """无损节点包：完整 proxy dict + 测试快照 + 目标站点清单。

    不走 to_link 往返——分享链接承载不了 aid=0 / skip-cert-verify /
    obfs 这类字段，回来就变了个节点。这里直接存 proxy_dict 原件。
    """
    with db.conn() as c:
        targets = [dict(r) for r in c.execute(
            "SELECT id,name,url,enabled FROM targets ORDER BY sort,id")]
    used: set = set()
    out_nodes = []
    for n in nodes:
        try:
            p = json.loads(n["proxy_json"])
        except Exception:
            continue
        p["name"] = subs._display_name(n, used)
        try:
            pt = json.loads(n["per_target"] or "{}")
        except Exception:
            pt = {}
        out_nodes.append({
            "name": p["name"],
            "type": n["type"],
            "server": n["server"],
            "port": n["port"],
            "cc": (n.get("cc") or "").upper(),
            "proxy": p,
            "test": {
                "alive": 1 if n.get("alive") else 0,
                "best_latency": n.get("best_latency"),
                "per_target": pt,
                "last_checked": n.get("last_checked") or 0,
                "last_alive_at": n.get("last_alive_at") or 0,
                "pass_streak": n.get("pass_streak") or 0,
                "fail_streak": n.get("fail_streak") or 0,
            },
            "fav_status": n.get("fav_status") or "",
        })
    doc = {
        "format": MAGIC,
        "version": VERSION,
        "generator": "API-HUB v3",
        "exported_at": int(time.time()),
        "count": len(out_nodes),
        "targets": [{"name": t["name"], "url": t["url"]} for t in targets if t["enabled"]],
        "nodes": out_nodes,
    }
    return json.dumps(doc, ensure_ascii=False, indent=2)


def to_csv(nodes: list[dict]) -> str:
    """表格导出。link 列带分享链接，所以这份 csv 也能被导回来。"""
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(["name", "type", "country", "server", "port", "alive",
                "best_latency_ms", "fav_status", "pass_streak", "fail_streak",
                "last_checked", "link"])
    used: set = set()
    for n in nodes:
        try:
            p = json.loads(n["proxy_json"])
        except Exception:
            continue
        p["name"] = subs._display_name(n, used)
        w.writerow([
            p["name"], n["type"], (n.get("cc") or "").upper(), n["server"], n["port"],
            1 if n.get("alive") else 0,
            n.get("best_latency") if n.get("best_latency") is not None else "",
            n.get("fav_status") or "",
            n.get("pass_streak") or 0, n.get("fail_streak") or 0,
            int(n.get("last_checked") or 0),
            parser.to_link(p) or "",
        ])
    return buf.getvalue()


def render(fmt: str, nodes: list[dict], scope: str = "nodes") -> tuple[str, str, str]:
    """返回 (body, content_type, filename)"""
    ct, ext = format_meta(fmt)
    tag = time.strftime("%Y%m%d-%H%M")
    fname = f"api-hub-{scope}-{tag}.{ext}"
    if fmt == "api-hub-json":
        return to_api_hub_json(nodes), ct, fname
    if fmt == "csv":
        # 加 BOM：否则 Excel 打开中文列名是乱码
        return "\ufeff" + to_csv(nodes), ct, fname
    if fmt == "shadowrocket":
        # 导出是「文件」：Shadowrocket 的文件导入只认它自己的备份 JSON
        # （conf / base64 实测都不认），订阅侧仍是 base64
        return subs.to_shadowrocket_json(nodes), ct, fname
    return subs.render_body(scope, fmt, {}, nodes), ct, fname


def export_count(fmt: str, nodes: list[dict], body: str) -> int:
    """导出事件与 X-Export-Count 的统一口径。

    shadowrocket 备份 JSON 与 singbox 会跳过客户端不支持传输层的节点（xhttp 等），
    按文件里实际节点数算，避免「预览 67、文件 63」这种口径漂移——
    数量对不上用户就不敢用了。其余格式节点数即文件内容数。
    """
    if fmt == "shadowrocket":
        try:
            doc = json.loads(body)
            return len(doc) if isinstance(doc, list) else len(nodes)
        except Exception:
            return len(nodes)
    if fmt == "singbox":
        try:
            doc = json.loads(body)
            return sum(1 for o in doc.get("outbounds", [])
                       if o.get("type") not in ("selector", "urltest", "direct"))
        except Exception:
            return len(nodes)
    return len(nodes)


# ---------------- 导入解析 ----------------
def _as_proxy(obj: Any) -> dict | None:
    """把任意 dict 尽量认成 mihomo proxy；认不出返回 None"""
    if not isinstance(obj, dict):
        return None
    if obj.get("type") not in ("ss", "ssr", "vmess", "vless", "trojan",
                               "hysteria2", "hy2", "tuic", "socks5", "http"):
        return None
    if not (obj.get("server") and obj.get("port")):
        return None
    return obj


def _parse_json(text: str) -> tuple[list[dict], str]:
    try:
        doc = json.loads(text)
    except Exception:
        return [], ""
    kind = "json"
    items: list[Any] = []
    if isinstance(doc, dict):
        if isinstance(doc.get("nodes"), list):
            kind = "api-hub-json" if doc.get("format") == MAGIC else "json"
            for it in doc["nodes"]:
                p = _as_proxy(it.get("proxy")) if isinstance(it, dict) else None
                if p is None:
                    p = _as_proxy(it)
                if p is not None:
                    if isinstance(it, dict) and not p.get("name") and it.get("name"):
                        p["name"] = it["name"]
                    items.append(p)
            if items:
                return items, kind
        if isinstance(doc.get("proxies"), list):
            return [_as_proxy(p) for p in doc["proxies"] if _as_proxy(p)], "json"
        one = _as_proxy(doc)
        if one:
            return [one], "json"
        return [], ""
    if isinstance(doc, list):
        got = [_as_proxy(p) for p in doc if _as_proxy(p)]
        return got, "json"
    return [], ""


def _singbox_to_proxy(o: Any) -> dict | None:
    """sing-box outbound -> mihomo proxy dict。

    我们自己导出的 singbox 文件必须能读回来，否则「导出 → 对方导入」
    这一条链在最常用客户端上断掉。字段是 sing-box 命名（server_port /
    transport / tls.reality），这里逐个映射回 mihomo 命名。
    """
    if not isinstance(o, dict):
        return None
    t = str(o.get("type") or "").lower()
    tmap = {"shadowsocks": "ss", "hysteria2": "hysteria2"}
    t = tmap.get(t, t)
    if t not in ("vmess", "vless", "trojan", "ss", "hysteria2", "tuic"):
        return None
    srv = o.get("server")
    prt = o.get("server_port") or o.get("port")
    if not srv or not prt:
        return None

    p: dict = {"name": str(o.get("tag") or t), "type": t, "server": srv, "port": prt}
    if t == "ss":
        p["cipher"] = o.get("method", "")
        p["password"] = o.get("password", "")
    elif t == "hysteria2":
        p["password"] = o.get("password", "")
        obfs = o.get("obfs") or {}
        if isinstance(obfs, dict) and obfs.get("type"):
            p["obfs"] = obfs["type"]
            p["obfs-password"] = obfs.get("password", "")
    elif t == "tuic":
        p["uuid"] = o.get("uuid", "")
        p["password"] = o.get("password", "")
        if o.get("congestion_control"):
            p["congestion-controller"] = o["congestion_control"]
    else:
        p["uuid"] = o.get("uuid", "")
        if t == "trojan":
            p["password"] = o.get("password", "")
        if o.get("security"):
            p["cipher"] = o["security"]
        if o.get("alter_id") is not None:
            p["alterId"] = o["alter_id"]
        if o.get("flow"):
            p["flow"] = o["flow"]

    tls = o.get("tls") or {}
    if isinstance(tls, dict) and tls.get("enabled"):
        # trojan / hysteria2 / tuic 在 mihomo 里本来就是 TLS，proxy dict 里
        # 不写 tls 字段；这里补上会让指纹变化，同一个节点变成两个
        if t in ("vmess", "vless", "ss"):
            p["tls"] = True
        if tls.get("server_name"):
            p["servername" if t == "vless" else "sni"] = tls["server_name"]
        if tls.get("insecure"):
            p["skip-cert-verify"] = True
        if tls.get("alpn"):
            p["alpn"] = tls["alpn"] if isinstance(tls["alpn"], list) else [tls["alpn"]]
        utls = tls.get("utls") or {}
        if utls.get("fingerprint"):
            p["client-fingerprint"] = utls["fingerprint"]
        reality = tls.get("reality") or {}
        if reality.get("enabled"):
            p["reality-opts"] = {"public-key": reality.get("public_key", ""),
                                 "short-id": reality.get("short_id", "")}

    tr = o.get("transport") or {}
    if isinstance(tr, dict) and tr.get("type"):
        kind = tr["type"]
        if kind == "ws":
            p["network"] = "ws"
            p["ws-opts"] = {"path": tr.get("path", "/"),
                            "headers": tr.get("headers") or {}}
        elif kind == "grpc":
            p["network"] = "grpc"
            p["grpc-opts"] = {"grpc-service-name": tr.get("service_name", "")}
        elif kind in ("http", "h2"):
            p["network"] = "http"
            p["h2-opts"] = {"path": tr.get("path", "/"),
                            "host": tr.get("host") or []}
    else:
        p["network"] = "tcp"
    p["udp"] = True
    return p


def _parse_singbox(text: str) -> list[dict]:
    try:
        doc = json.loads(text)
    except Exception:
        return []
    if not isinstance(doc, dict) or not isinstance(doc.get("outbounds"), list):
        return []
    return [q for q in (_singbox_to_proxy(o) for o in doc["outbounds"]) if q]


def _parse_yaml(text: str) -> list[dict]:
    try:
        doc = yaml.safe_load(text)
    except Exception:
        return []
    if isinstance(doc, dict):
        return [_as_proxy(p) for p in (doc.get("proxies") or []) if _as_proxy(p)]
    return []


def _parse_srjson(text: str) -> list[dict]:
    """Shadowrocket 备份 JSON → proxy dict（app 自己「导出」的同构格式）。

    字段体系与 mihomo 不同：vless 的 uuid 在 password、传输层在 obfs 字段、
    ws 的 Host 头在 obfsParam、REALITY 是驼峰 publicKey/shortId。
    顺带能吃别人从 Shadowrocket 里导出的备份文件（含 Subscribe 条目，
    按 host 缺失过滤掉）。
    """
    try:
        doc = json.loads(text)
    except Exception:
        return []
    if isinstance(doc, dict):
        doc = doc.get("data")   # 有的备份会包一层
    if not isinstance(doc, list):
        return []
    out = []
    for it in doc:
        if not isinstance(it, dict) or not it.get("host"):
            continue
        t = str(it.get("type") or "").lower()
        t = {"hy2": "hysteria2"}.get(t, t)
        if t not in ("ss", "ssr", "vmess", "vless", "trojan", "hysteria2", "tuic",
                     "socks5", "http"):
            continue
        p: dict = {"name": str(it.get("title") or t), "type": t,
                   "server": str(it.get("host") or ""),
                   "port": parser.clean_port(it.get("port"))}
        peer = str(it.get("peer") or "")
        obfs = str(it.get("obfs") or "").lower()
        insecure = str(it.get("allowInsecure") or "") in ("1", "true") or it.get("allowInsecure") is True
        # tls 只给 vmess/vless/ss 写：trojan / hysteria2 / tuic 天生 TLS，
        # 写了会凭空改变指纹，与 _singbox_to_proxy 同一取舍
        if t in ("vmess", "vless", "ss") and it.get("tls"):
            p["tls"] = True
        if t == "vless":
            p["uuid"] = str(it.get("password") or "")
            if it.get("flow"):
                p["flow"] = str(it["flow"])
            if peer:
                p["servername"] = peer
            if it.get("publicKey"):
                p["reality-opts"] = {"public-key": str(it["publicKey"]),
                                     "short-id": str(it.get("shortId") or "")}
        elif t == "vmess":
            p["uuid"] = str(it.get("password") or "")
            p["cipher"] = str(it.get("method") or "auto")
            try:
                p["alterId"] = int(it.get("alterId") or 0)
            except (TypeError, ValueError):
                p["alterId"] = 0
            if peer:
                p["sni"] = peer
        elif t == "trojan":
            p["password"] = str(it.get("password") or "")
            if peer:
                p["sni"] = peer
        elif t == "ss":
            p["cipher"] = str(it.get("method") or "")
            p["password"] = str(it.get("password") or "")
        elif t == "hysteria2":
            p["password"] = str(it.get("password") or "")
            if peer:
                p["sni"] = peer
            if obfs and obfs != "none":
                p["obfs"] = str(it.get("obfs"))
                if it.get("obfsParam"):
                    # hysteria 系的混淆密码在分享链接里就是 obfsParam 参数
                    p["obfs-password"] = str(it["obfsParam"])
        elif t == "tuic":
            p["password"] = str(it.get("password") or "")
            if it.get("user"):
                p["uuid"] = str(it["user"])
            if peer:
                p["sni"] = peer
        else:  # socks5 / http
            if it.get("password"):
                p["password"] = str(it["password"])
            if it.get("user"):
                p["username"] = str(it["user"])
        if insecure:
            p["skip-cert-verify"] = True
        if it.get("alpn"):
            p["alpn"] = [a for a in str(it["alpn"]).split(",") if a]
        if obfs == "websocket":
            p["network"] = "ws"
            p["ws-opts"] = {"path": str(it.get("path") or ""),
                            "headers": {"Host": str(it.get("obfsParam"))} if it.get("obfsParam") else {}}
        elif obfs == "grpc":
            p["network"] = "grpc"
            p["grpc-opts"] = {"grpc-service-name": str(it.get("path") or "")}
        out.append(p)
    return out


def _parse_conf(text: str) -> list[dict]:
    """Surge / Shadowrocket / Loon 风格 conf 的 [Proxy] 段 → proxy dict。

    主要为自导的 shadowrocket(.conf) 回读服务，顺带能吃别人发来的
    Surge/Loon conf 里的本地节点。参数名按 Shadowrocket 的字段体系收
    （peer/sni、allowInsecure/insecure、public-key/pbk 都认），认不出的
    类型整行跳过——坏行只丢自己，不拖垮整份文件。
    """
    out: list[dict] = []
    in_proxy = False
    for raw in (text or "").splitlines():
        line = raw.strip()
        if line.startswith("["):
            in_proxy = line.lower() == "[proxy]"
            continue
        if not in_proxy or not line or "=" not in line:
            continue
        name, _, rest = line.partition("=")
        name = name.strip()
        toks = [t.strip() for t in rest.split(",") if t.strip()]
        if len(toks) < 3:
            continue
        t = toks[0].lower()
        t = {"hy2": "hysteria2"}.get(t, t)
        if t not in ("ss", "vmess", "vless", "trojan", "hysteria2", "tuic",
                     "socks5", "http"):
            continue
        kv = {}
        for tok in toks[3:]:
            k, _, v = tok.partition("=")
            if k.strip():
                kv[k.strip().lower()] = v.strip()
        peer = kv.get("peer") or kv.get("sni") or ""
        obfs = (kv.get("obfs") or "").lower()
        insecure = kv.get("allowinsecure", kv.get("insecure", "")) in ("1", "true")
        p: dict = {"name": name, "type": t,
                   "server": toks[1], "port": toks[2]}
        # tls 字段只给 vmess/vless/ss 写：trojan / hysteria2 / tuic 在 mihomo
        # 里本来就是 TLS，写入会凭空改变指纹，同一节点变成两条
        explicit_tls = kv.get("tls") in ("true", "1")
        if t == "ss":
            p["cipher"] = kv.get("method") or kv.get("encrypt-method") or ""
            p["password"] = kv.get("password", "")
            if explicit_tls:
                p["tls"] = True
            if obfs in ("http", "websocket"):
                p["plugin"] = "obfs-local"
                p["plugin-opts"] = {"mode": obfs}
                if kv.get("obfs-host"):
                    p["plugin-opts"]["host"] = kv["obfs-host"]
            if insecure:
                p["skip-cert-verify"] = True
        elif t == "vmess":
            p["uuid"] = kv.get("password", "")
            p["cipher"] = kv.get("method") or "auto"
            try:
                p["alterId"] = int(kv.get("alterid") or 0)
            except ValueError:
                p["alterId"] = 0
            if explicit_tls:
                p["tls"] = True
            if peer:
                p["sni"] = peer
            if insecure:
                p["skip-cert-verify"] = True
        elif t == "vless":
            p["uuid"] = kv.get("username") or kv.get("password") or ""
            if explicit_tls:
                p["tls"] = True
            if kv.get("flow"):
                p["flow"] = kv["flow"]
            if peer:
                p["servername"] = peer
            pk = kv.get("public-key") or kv.get("pbk")
            if pk:
                p["reality-opts"] = {"public-key": pk,
                                     "short-id": kv.get("short-id") or kv.get("sid") or ""}
            if insecure:
                p["skip-cert-verify"] = True
        elif t == "trojan":
            p["password"] = kv.get("password", "")
            if peer:
                p["sni"] = peer
            if insecure:
                p["skip-cert-verify"] = True
        elif t == "hysteria2":
            p["password"] = kv.get("auth") or kv.get("password") or ""
            if peer:
                p["sni"] = peer
            if kv.get("obfs"):
                p["obfs"] = kv["obfs"]
            if kv.get("obfs-password"):
                p["obfs-password"] = kv["obfs-password"]
            if insecure:
                p["skip-cert-verify"] = True
        elif t == "tuic":
            p["password"] = kv.get("password", "")
            if kv.get("user"):
                p["uuid"] = kv["user"]
            if peer:
                p["sni"] = peer
        else:  # socks5 / http
            if kv.get("username"):
                p["username"] = kv["username"]
            if kv.get("password"):
                p["password"] = kv["password"]
            if explicit_tls or kv.get("tls") in ("true", "1"):
                p["tls"] = True

        if obfs == "websocket":
            p["network"] = "ws"
            p["ws-opts"] = {"path": kv.get("path") or "/",
                            "headers": {"Host": kv.get("host")} if kv.get("host") else {}}
        elif obfs == "grpc":
            p["network"] = "grpc"
            p["grpc-opts"] = {"grpc-service-name": kv.get("path") or ""}
        # uTLS 指纹与 alpn 所有 TLS 协议共有；多值 alpn 在 conf 里放不下，
        # 导出侧只带第一个，这里也只回一个值（见 subs.to_shadowrocket_conf）
        if kv.get("fp") or kv.get("client-fingerprint"):
            p["client-fingerprint"] = kv.get("fp") or kv.get("client-fingerprint")
        if kv.get("alpn"):
            p["alpn"] = [kv["alpn"]]
        out.append(p)
    return out


def parse_import(text: str) -> tuple[list[dict], str]:
    """把用户给的一段内容解析成 proxy dict 列表，同时返回识别到的格式名。

    支持的形态（按优先级）：
      api-hub-json 节点包 / 任意 JSON（nodes[] 或 proxies[] 或单个 proxy）
      Shadowrocket 备份 JSON（app 自己「导出」的同构格式）
      Clash / mihomo YAML（proxies 段）
      Surge / Shadowrocket / Loon conf（[Proxy] 段本地节点）
      分享链接（一行一个，或夹在 csv/yaml 文本里）
      base64 订阅内容
    """
    text = (text or "").strip()
    if not text:
        return [], ""

    body = text.lstrip("\ufeff")
    proxies, kind = _parse_json(body)
    if proxies:
        return proxies, kind

    proxies = _parse_srjson(body)
    if proxies:
        return proxies, "shadowrocket-json"

    proxies = _parse_singbox(body)
    if proxies:
        return proxies, "singbox"

    proxies = _parse_yaml(body)
    if proxies:
        return proxies, "clash"

    proxies = _parse_conf(body)
    if proxies:
        return proxies, "shadowrocket-conf"

    # 分享链接直接抽：csv 的 link 列、yaml 里的字符串都会被抽到
    uris = parser.URI_RE.findall(body)
    if not uris:
        dec = parser.b64maybe(body)
        if dec:
            uris = parser.URI_RE.findall(dec)
            if uris:
                return [p for p in (parser.parse_uri(u) for u in uris) if p], "base64"
    if uris:
        out = []
        for u in uris:
            p = parser.parse_uri(u)
            if p:
                out.append(p)
        return out, "uri"
    return [], ""


def collect_valid(proxies: list[dict]) -> tuple[dict[str, dict], int]:
    """校验 + 指纹去重，返回 ({fp: proxy}, 被拒数)"""
    found: dict[str, dict] = {}
    bad = 0
    for p in proxies:
        # 端口常见是 "443" 字符串或 "443、" 这类脏值，先归一化再校验，
        # 否则 validate_proxy 的非 int 判断会把好节点当坏的扔掉。
        try:
            p["port"] = parser.clean_port(p.get("port"))
        except Exception:
            bad += 1
            continue
        ok, _msg = parser.validate_proxy(p)
        if not ok:
            bad += 1
            continue
        fp = parser.fingerprint(p)
        if fp not in found:
            found[fp] = p
    return found, bad


def preview(scope: str, filters: dict | None = None,
            ids: list[int] | None = None, view: dict | None = None) -> dict:
    """导出前的数量预览：让用户在下手前就知道会导出多少、都是些什么。"""
    nodes = select_nodes(scope="ids" if ids else scope, filters=filters,
                         ids=ids or None, view=view)
    types: dict[str, int] = {}
    ccs: dict[str, int] = {}
    for n in nodes:
        types[n["type"]] = types.get(n["type"], 0) + 1
        cc = (n.get("cc") or "").upper()
        if cc:
            ccs[cc] = ccs.get(cc, 0) + 1
    return {
        "count": len(nodes),
        "types": sorted(types.items(), key=lambda kv: -kv[1]),
        "countries": sorted(ccs.items(), key=lambda kv: -kv[1])[:12],
        "sample": [n["name"] for n in nodes[:5]],
    }
