# -*- coding: utf-8 -*-
"""告警投递：Webhook（JSON / 文本模板 / HMAC 签名 / 重试 / 投递日志 / 冷却）"""
from __future__ import annotations

import hashlib
import hmac
import json
import time

import requests

from . import db


def _cooldown_ok(rule: str, minutes: int) -> bool:
    if minutes <= 0:
        return True
    with db.conn() as c:
        row = c.execute("""SELECT ts FROM alerts WHERE rule=? AND pushed=1
                           ORDER BY id DESC LIMIT 1""", (rule,)).fetchone()
    return not row or (time.time() - row["ts"]) > minutes * 60


def _render(title: str, detail: str, level: str, cfg: dict) -> tuple[str, str]:
    """返回 (body, content_type)"""
    tpl = (cfg.get("webhook_template") or "").strip()
    if tpl:
        body = (tpl.replace("{title}", title)
                   .replace("{detail}", detail)
                   .replace("{level}", level)
                   .replace("{time}", time.strftime("%Y-%m-%d %H:%M:%S")))
        ct = "application/json" if tpl.lstrip().startswith(("{", "[")) else "text/plain"
        return body, ct
    payload = {
        "source": "api-hub",
        "level": level,
        "title": title,
        "detail": detail,
        "ts": int(time.time()),
        "time": time.strftime("%Y-%m-%d %H:%M:%S"),
    }
    return json.dumps(payload, ensure_ascii=False), "application/json"


def push_text(text: str, cfg: dict | None = None) -> dict:
    """推送一段纯文本（用于每轮摘要）"""
    cfg = cfg or db.get_settings()
    url = (cfg.get("webhook_url") or "").strip()
    if not url:
        return {"ok": False, "err": "未配置 Webhook"}
    body = json.dumps({"source": "api-hub", "level": "info", "text": text,
                       "ts": int(time.time())}, ensure_ascii=False)
    return _send(url, body, "application/json", cfg.get("webhook_secret", ""), text[:2000])


def push_alert(alert: dict, cfg: dict | None = None) -> dict:
    cfg = cfg or db.get_settings()
    url = (cfg.get("webhook_url") or "").strip()
    if not url:
        return {"ok": False, "err": "未配置 Webhook"}
    cd = int(cfg.get("alert_cooldown", 60) or 0)
    if not _cooldown_ok(alert.get("rule", ""), cd):
        return {"ok": False, "err": "冷却中，跳过"}

    body, ct = _render(alert["title"], alert.get("detail", ""), alert.get("level", "warn"), cfg)
    res = _send(url, body, ct, cfg.get("webhook_secret", ""), alert["title"])
    with db.conn() as c:
        c.execute("UPDATE alerts SET pushed=?,push_err=? WHERE id=?",
                  (1 if res["ok"] else 0, res.get("err", "")[:300], alert["id"]))
        c.commit()
    return res


def _send(url: str, body: str, ct: str, secret: str, summary: str) -> dict:
    headers = {"Content-Type": ct, "User-Agent": "api-hub/3.0"}
    if secret:
        sig = hmac.new(secret.encode(), body.encode(), hashlib.sha256).hexdigest()
        headers["X-Api-Hub-Signature"] = f"sha256={sig}"
    last_err = ""
    status = 0
    for attempt in range(3):
        try:
            r = requests.post(url, data=body.encode("utf-8"), headers=headers, timeout=10)
            status = r.status_code
            ok = 200 <= r.status_code < 300
            _log(url, ok, status, "" if ok else r.text[:300], summary)
            if ok:
                return {"ok": True, "status": status}
            last_err = f"HTTP {status}"
        except Exception as e:
            last_err = f"{type(e).__name__}: {e}"
            _log(url, False, status, last_err, summary)
        time.sleep(1.5 * (attempt + 1))
    return {"ok": False, "err": last_err, "status": status}


def _log(url: str, ok: bool, status: int, err: str, payload: str):
    with db.conn() as c:
        c.execute("INSERT INTO pushes(ts,url,ok,status,err,payload) VALUES(?,?,?,?,?,?)",
                  (time.time(), url[:200], 1 if ok else 0, status, err[:400], payload[:1000]))
        c.execute("DELETE FROM pushes WHERE id NOT IN (SELECT id FROM pushes ORDER BY id DESC LIMIT 100)")
        c.commit()


def test_webhook(cfg: dict) -> dict:
    url = (cfg.get("webhook_url") or "").strip()
    if not url:
        return {"ok": False, "err": "请先填写 Webhook URL"}
    body = json.dumps({"source": "api-hub", "level": "info", "title": "API-HUB 测试推送",
                       "detail": "如果你看到这条消息，说明 Webhook 配置成功。",
                       "ts": int(time.time())}, ensure_ascii=False)
    return _send(url, body, "application/json", cfg.get("webhook_secret", ""), "测试推送")


def pending_alerts() -> list[dict]:
    """待推送但还没推送成功的"""
    with db.conn() as c:
        return [dict(r) for r in c.execute(
            "SELECT * FROM alerts WHERE pushed=0 AND acked=0 ORDER BY id DESC LIMIT 20").fetchall()]
