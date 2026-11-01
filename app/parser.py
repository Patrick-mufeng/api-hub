# -*- coding: utf-8 -*-
"""URI / YAML 解析:把各种订阅格式统一成 mihomo proxy dict"""
from __future__ import annotations

import base64
import hashlib
import json
import re
import urllib.parse

URI_RE = re.compile(r"(?:vless|vmess|trojan|ss|ssr|hysteria2|hy2|tuic)://[^\s<>\"'\\]+")


def b64maybe(s: str) -> str:
    s = s.strip().replace("-", "+").replace("_", "/")
    try:
        return base64.b64decode(s + "=" * (-len(s) % 4)).decode("utf-8", "replace")
    except Exception:
        return ""


def _qs(uri: str) -> dict:
    return {k: v[0] for k, v in urllib.parse.parse_qs(urllib.parse.urlparse(uri).query).items()}


def _frag(uri: str, default: str) -> str:
    try:
        f = urllib.parse.urlparse(uri).fragment
    except Exception:
        return default
    return urllib.parse.unquote(f).strip() or default if f else default


def clean_port(v) -> int:
    m = re.search(r"\d{1,5}", str(v or ""))
    return int(m.group(0)) if m else 0


def safe_port(u) -> int:
    """从 urlparse 结果安全取端口。

    urlparse 遇到 "443、" 这类带非法字符的端口会抛 ValueError，
    而公开频道里的畸形链接非常多——不能让一个坏链接中断整轮抓取。
    """
    try:
        v = u.port
    except (ValueError, TypeError):
        # 退化为从 netloc 手动解析
        netloc = getattr(u, "netloc", "") or ""
        if "@" in netloc:
            netloc = netloc.rsplit("@", 1)[1]
        if netloc.startswith("["):           # IPv6
            v = None
        else:
            v = netloc.rsplit(":", 1)[1] if ":" in netloc else None
    return clean_port(v)


def parse_uri(uri: str) -> dict | None:
    if uri.startswith("{"):
        try:
            p = json.loads(uri)
        except Exception:
            return None
        if str(p.get("type", "")).lower() in ("vless", "vmess", "trojan", "ss", "hysteria2", "hy2", "tuic"):
            return p
        return None

    if uri.startswith("vless://"):
        u = urllib.parse.urlparse(uri); q = _qs(uri); net = q.get("type", "tcp")
        p = {"name": _frag(uri, "vless"), "type": "vless", "server": u.hostname, "port": safe_port(u),
             "uuid": urllib.parse.unquote(u.username or ""), "network": net, "udp": True,
             "tls": q.get("security") in ("tls", "reality", "xtls"),
             "servername": q.get("sni") or q.get("peer") or "",
             "client-fingerprint": q.get("fp") or "chrome"}
        if q.get("flow"): p["flow"] = q["flow"]
        if q.get("security") == "reality":
            p["reality-opts"] = {"public-key": q.get("pbk", ""), "short-id": q.get("sid", "")}
        if net == "ws":
            p["ws-opts"] = {"path": q.get("path", "/"), "headers": {"Host": q.get("host", "")}}
        elif net == "grpc":
            p["grpc-opts"] = {"grpc-service-name": q.get("serviceName", "")}
        elif net in ("http", "h2"):
            p["h2-opts"] = {"path": q.get("path", "/"),
                            "host": [q["host"]] if q.get("host") else []}
        return p

    if uri.startswith("vmess://"):
        try:
            j = json.loads(b64maybe(uri[8:]))
        except Exception:
            return None
        net = str(j.get("net", "tcp"))
        p = {"name": str(j.get("ps") or "vmess"), "type": "vmess",
             "server": str(j.get("add", "")), "port": clean_port(j.get("port")),
             "uuid": str(j.get("id", "")), "alterId": int(j.get("aid") or 0),
             "cipher": str(j.get("scy") or "auto"), "network": net, "udp": True,
             "tls": str(j.get("tls", "")).lower() in ("tls", "reality"),
             "servername": str(j.get("sni") or j.get("host") or ""),
             "client-fingerprint": "chrome"}
        if net == "ws":
            p["ws-opts"] = {"path": str(j.get("path") or "/"), "headers": {"Host": str(j.get("host") or "")}}
        elif net == "grpc":
            p["grpc-opts"] = {"grpc-service-name": str(j.get("path") or "")}
        return p

    if uri.startswith("trojan://"):
        u = urllib.parse.urlparse(uri); q = _qs(uri); net = q.get("type", "tcp")
        p = {"name": _frag(uri, "trojan"), "type": "trojan", "server": u.hostname,
             "port": safe_port(u), "password": urllib.parse.unquote(u.username or ""), "udp": True,
             "network": net,
             "sni": q.get("sni") or q.get("peer") or "",
             "skip-cert-verify": q.get("allowInsecure") in ("1", "true"),
             "client-fingerprint": "chrome"}
        if q.get("alpn"):
            p["alpn"] = [x for x in q["alpn"].split(",") if x]
        if net == "ws":
            p["ws-opts"] = {"path": q.get("path", "/"), "headers": {"Host": q.get("host", "")}}
        elif net == "grpc":
            p["grpc-opts"] = {"grpc-service-name": q.get("serviceName", "")}
        return p

    if uri.startswith("ss://"):
        body = uri[5:].split("#")[0]
        name = _frag(uri, "ss"); method = password = server = None; port = 0
        if "@" in body:
            head, _, tail = body.rpartition("@")
            head = urllib.parse.unquote(head)
            if ":" not in head:
                head = b64maybe(head)
            method, _, password = head.partition(":")
            tail = tail.split("?")[0]
            if ":" in tail:
                h, _, pt = tail.rpartition(":"); server, port = h, clean_port(pt)
        else:
            dec = b64maybe(body.split("?")[0])
            if "@" in dec:
                creds, _, hostpart = dec.rpartition("@")
                method, _, password = creds.partition(":")
                h, _, pt = hostpart.rpartition(":"); server, port = h, clean_port(pt)
        if not (method and server and port):
            return None
        return {"name": name, "type": "ss", "server": server, "port": port,
                "cipher": method, "password": password or "", "udp": True}

    if uri.startswith(("hysteria2://", "hy2://")):
        u = urllib.parse.urlparse(uri); q = _qs(uri)
        p = {"name": _frag(uri, "hy2"), "type": "hysteria2", "server": u.hostname,
             "port": safe_port(u), "password": urllib.parse.unquote(u.username or ""), "udp": True,
             "sni": q.get("sni") or "",
             "skip-cert-verify": q.get("insecure") in ("1", "true") or q.get("allowInsecure") in ("1", "true")}
        if q.get("obfs") == "salamander":
            p["obfs"] = "salamander"; p["obfs-password"] = q.get("obfs-password", "")
        return p

    if uri.startswith("tuic://"):
        u = urllib.parse.urlparse(uri); q = _qs(uri)
        p = {"name": _frag(uri, "tuic"), "type": "tuic", "server": u.hostname,
             "port": safe_port(u), "uuid": urllib.parse.unquote(u.username or ""),
             "password": urllib.parse.unquote(u.password or ""), "udp": True,
             "sni": q.get("sni") or "", "skip-cert-verify": True,
             "alpn": [x for x in (q.get("alpn") or "h3").split(",") if x] or ["h3"]}
        return p
    return None


def fingerprint(p: dict) -> str:
    """节点指纹：必须覆盖「影响连通的全部参数」。

    早期只取 type|server|port|uuid，结果同机同端口不同 ws path 的两个节点
    会被当成重复而互相吞掉（实测 path=/a 与 /b 指纹相同），既丢节点，
    又可能把能用的那个丢掉、留下坏的那个。传输层参数一并纳入。
    """
    ws = p.get("ws-opts") or {}
    h2 = p.get("h2-opts") or {}
    gr = p.get("grpc-opts") or {}
    ro = p.get("reality-opts") or {}
    host = (ws.get("headers") or {}).get("Host", "") if isinstance(ws.get("headers"), dict) else ""
    parts = [
        p.get("type"), p.get("server"), p.get("port"),
        p.get("uuid") or "",
        p.get("password") or "",
        p.get("network") or "tcp",
        1 if p.get("tls") else 0,
        p.get("servername") or p.get("sni") or "",
        p.get("flow") or "",
        p.get("cipher") or "",
        p.get("alterId") or 0,
        ws.get("path") or "", host,
        h2.get("path") or "", ",".join(h2.get("host") or []) if isinstance(h2.get("host"), list) else "",
        gr.get("grpc-service-name") or "",
        ro.get("public-key") or "", ro.get("short-id") or "",
        p.get("obfs") or "", p.get("obfs-password") or "",
        ",".join(p.get("alpn") or []) if isinstance(p.get("alpn"), list) else "",
    ]
    key = "|".join(str(x) for x in parts)
    return hashlib.md5(key.encode()).hexdigest()


def to_link(p: dict) -> str:
    """proxy dict -> 分享链接(用于 base64 / txt 订阅)

    必须与 parse_uri 严格对称。早期版本只回吐 type/security/sni/ws-path，
    导致 grpc 的 serviceName、h2 的 path/host 在导出时被静默丢掉——
    订阅发出去是一堆「连不上但看起来正常」的节点（实测 serviceName
    从 mygrpc 变成空串）。凡是影响连通的参数，这里一个都不能漏。
    """
    t = p.get("type")
    nm = urllib.parse.quote(str(p.get("name", "")))
    srv = p.get("server", "")
    prt = p.get("port", 0)
    net = p.get("network") or "tcp"
    ws = p.get("ws-opts") or {}
    ws_headers = ws.get("headers") if isinstance(ws.get("headers"), dict) else {}
    ws_host = (ws_headers or {}).get("Host", "") or ""
    grpc_name = (p.get("grpc-opts") or {}).get("grpc-service-name", "") or ""
    h2 = p.get("h2-opts") or {}
    h2_host = h2.get("host") or []
    if isinstance(h2_host, str):
        h2_host = [h2_host]

    if t == "ss":
        cred = base64.b64encode(f"{p['cipher']}:{p['password']}".encode()).decode()
        return f"ss://{cred}@{srv}:{prt}#{nm}"

    if t == "vmess":
        # vmess 的 grpc serviceName 就放在 path 字段里；ws 则放真实 path
        if net == "grpc":
            path, host = grpc_name, ""
        elif net in ("http", "h2"):
            path, host = h2.get("path", "/"), ",".join(h2_host)
        elif net == "ws":
            path, host = ws.get("path", "/"), ws_host
        else:
            path, host = "", ""
        j = {"v": "2", "ps": p.get("name", ""), "add": srv, "port": str(prt),
             "id": p.get("uuid", ""), "aid": str(p.get("alterId", 0) or 0),
             "scy": p.get("cipher") or "auto", "net": net, "type": "none",
             "host": host, "path": path,
             "tls": "tls" if p.get("tls") else "",
             "sni": p.get("servername") or ""}
        if p.get("flow"):
            j["flow"] = p["flow"]
        return "vmess://" + base64.b64encode(json.dumps(j, ensure_ascii=False).encode()).decode()

    if t == "vless":
        q = {"type": net, "security": "tls" if p.get("tls") else "none"}
        ro = p.get("reality-opts")
        if ro:
            q["security"] = "reality"
            q["pbk"] = ro.get("public-key", "")
            q["sid"] = ro.get("short-id", "") or ""
        if p.get("servername"):
            q["sni"] = p["servername"]
        if p.get("flow"):
            q["flow"] = p["flow"]
        if p.get("client-fingerprint"):
            q["fp"] = p["client-fingerprint"]
        if net == "ws":
            q["path"] = ws.get("path", "/")
            q["host"] = ws_host
        elif net == "grpc":
            q["serviceName"] = grpc_name
            if p.get("grpc-mode"):
                q["mode"] = p["grpc-mode"]
        elif net in ("http", "h2"):
            q["path"] = h2.get("path", "/")
            q["host"] = ",".join(h2_host)
        if p.get("alpn"):
            q["alpn"] = ",".join(p["alpn"]) if isinstance(p["alpn"], list) else str(p["alpn"])
        return f"vless://{p.get('uuid','')}@{srv}:{prt}?{urllib.parse.urlencode(q)}#{nm}"

    if t == "trojan":
        q = {}
        if p.get("sni"):
            q["sni"] = p["sni"]
        if p.get("skip-cert-verify"):
            q["allowInsecure"] = "1"
        if net == "ws":
            q["type"] = "ws"
            q["path"] = ws.get("path", "/")
            q["host"] = ws_host
        elif net == "grpc":
            q["type"] = "grpc"
            q["serviceName"] = grpc_name
        if p.get("alpn"):
            q["alpn"] = ",".join(p["alpn"]) if isinstance(p["alpn"], list) else str(p["alpn"])
        qs = ("?" + urllib.parse.urlencode(q)) if q else ""
        return f"trojan://{urllib.parse.quote(str(p.get('password','')))}@{srv}:{prt}{qs}#{nm}"

    if t == "hysteria2":
        q = {}
        if p.get("sni"):
            q["sni"] = p["sni"]
        if p.get("obfs"):
            q["obfs"] = p["obfs"]
            q["obfs-password"] = p.get("obfs-password", "")
        if p.get("skip-cert-verify"):
            q["insecure"] = "1"
        qs = ("?" + urllib.parse.urlencode(q)) if q else ""
        return f"hysteria2://{urllib.parse.quote(str(p.get('password','')))}@{srv}:{prt}{qs}#{nm}"

    if t == "tuic":
        q = {}
        if p.get("sni"):
            q["sni"] = p["sni"]
        alpn = p.get("alpn") or []
        if alpn:
            q["alpn"] = ",".join(alpn) if isinstance(alpn, list) else str(alpn)
        if p.get("skip-cert-verify"):
            q["insecure"] = "1"
        qs = ("?" + urllib.parse.urlencode(q)) if q else ""
        return (f"tuic://{p.get('uuid','')}:{urllib.parse.quote(str(p.get('password','')))}"
                f"@{srv}:{prt}{qs}#{nm}")

    return ""


SS_CIPHERS = {
    "aes-128-gcm", "aes-192-gcm", "aes-256-gcm", "aes-128-cfb", "aes-192-cfb",
    "aes-256-cfb", "aes-128-ctr", "aes-192-ctr", "aes-256-ctr", "rc4-md5",
    "chacha20-ietf", "chacha20", "xchacha20", "chacha20-ietf-poly1305",
    "xchacha20-ietf-poly1305", "chacha8-ietf-poly1305", "2022-blake3-aes-128-gcm",
    "2022-blake3-aes-256-gcm", "2022-blake3-chacha20-poly1305", "none", "dummy",
}
OK_TYPES = {"vless", "vmess", "trojan", "ss", "hysteria2", "tuic"}
_UUID_RE = re.compile(r"^[0-9a-fA-F]{8}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{12}$")
_B64URL_RE = re.compile(r"^[A-Za-z0-9_\-]+=*$")
_HEX_RE = re.compile(r"^[0-9a-fA-F]+$")


def validate_proxy(p: dict) -> tuple[bool, str]:
    """返回 (是否可用, 原因). 目的是防止单个坏节点毒化整份 mihomo 配置"""
    t = str(p.get("type", "")).lower()
    if t not in OK_TYPES:
        return False, f"unsupported type {t}"
    srv = str(p.get("server") or "").strip()
    if not srv or any(c in srv for c in " \t\r\n"):
        return False, "bad server"
    port = p.get("port")
    if not isinstance(port, int) or not (0 < port < 65536):
        return False, "bad port"
    if t == "ss":
        cipher = str(p.get("cipher") or "").strip().lower()
        if cipher not in SS_CIPHERS:
            return False, f"bad ss cipher"
        if not str(p.get("password") or ""):
            return False, "ss no password"
    elif t in ("vless", "vmess"):
        u = str(p.get("uuid") or "").strip()
        if not _UUID_RE.match(u):
            return False, "bad uuid"
    elif t == "trojan":
        if not str(p.get("password") or ""):
            return False, "trojan no password"
    elif t == "hysteria2":
        if not str(p.get("password") or ""):
            return False, "hy2 no password"
    elif t == "tuic":
        if not str(p.get("uuid") or "") or not str(p.get("password") or ""):
            return False, "tuic missing creds"
    # ws/h2 相关选项必须是干净字符串
    for key in ("ws-opts", "h2-opts", "grpc-opts", "reality-opts"):
        if key in p and not isinstance(p[key], dict):
            return False, f"bad {key}"

    # REALITY：short-id 必须是 0~16 位十六进制，public-key 必须是 43 位 base64url
    # 只要 reality-opts 存在就查（哪怕全空）——空 pbk/sid 的 reality URI 会让
    # mihomo 整份配置解析失败（实测 "invalid REALITY short ID" 毒死整批）
    ro = p.get("reality-opts")
    if isinstance(ro, dict) and (ro or str(p.get("security", "")).lower() == "reality"):
        pk = str(ro.get("public-key") or "").strip()
        sid = str(ro.get("short-id") or "").strip()
        if not pk:
            return False, "reality no public-key"
        if not _B64URL_RE.match(pk) or len(pk) != 43:
            return False, "reality bad public-key"
        if sid and (not _HEX_RE.match(sid) or len(sid) > 16 or len(sid) % 2):
            return False, "reality bad short-id"

    # flow 只允许三种取值，非法 flow 同样会让配置解析失败
    flow = str(p.get("flow") or "").strip()
    if flow and flow not in ("xtls-rprx-vision", "xtls-rprx-vision-udp443", ""):
        return False, "bad flow"

    # grpc serviceName 必须是字符串
    go = p.get("grpc-opts")
    if isinstance(go, dict) and go.get("grpc-service-name") is not None:
        if not isinstance(go["grpc-service-name"], str):
            return False, "bad grpc service name"

    try:
        import json as _j
        _j.dumps(p, ensure_ascii=False)
    except Exception:
        return False, "not serializable"
    return True, ""


def cc_flag(cc: str) -> str:
    cc = (cc or "").upper()
    return "".join(chr(0x1F1E6 + ord(c) - ord("A")) for c in cc) if len(cc) == 2 else ""


def extract(raw: str) -> list:
    """从任意订阅文本里抽取:先当纯链接,再试 base64,最后当 clash yaml"""
    raw = raw.strip()
    if not raw:
        return []
    uris = URI_RE.findall(raw)
    if uris:
        return uris
    dec = b64maybe(raw)
    uris = URI_RE.findall(dec)
    if uris:
        return uris
    try:
        import yaml
        doc = yaml.safe_load(raw)
    except Exception:
        return []
    if isinstance(doc, dict):
        return [json.dumps(p, ensure_ascii=False) for p in (doc.get("proxies") or []) if isinstance(p, dict)]
    if isinstance(doc, list):
        return [json.dumps(p, ensure_ascii=False) for p in doc if isinstance(p, dict)]
    return []
