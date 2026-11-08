# -*- coding: utf-8 -*-
"""启动入口：start.bat 调用本文件。

监听地址默认 0.0.0.0 —— 只监听 127.0.0.1 的话，手机/平板在同一个
WiFi 下也打不开网页、扫不了订阅二维码。安全边界靠防火墙和局域网本身，
而不是靠绑回环地址（绑回环时本机防火墙也拦不住同机的其它进程）。

需要只允许本机访问时：设 APIHUB_HOST=127.0.0.1
访问日志默认关闭（排障时设 APIHUB_ACCESS_LOG=1 开启）。
"""
import os

import uvicorn

def env(name: str, default: str = "") -> str:
    """读环境变量，兼容改名前的 SUBHUB_* 前缀。

    改名是给新用户看的，老用户的启动脚本/系统环境里可能还留着旧名，
    这里必须两个都认，否则他们重启后服务会静默绑到别的端口。
    """
    legacy = "SUBHUB_" + name[len("APIHUB_"):]
    return os.environ.get(name) or os.environ.get(legacy) or default


HOST = env("APIHUB_HOST", "0.0.0.0")
PORT = int(env("APIHUB_PORT", "8770"))

if __name__ == "__main__":
    uvicorn.run("app.server:app", host=HOST, port=PORT, reload=False,
                access_log=env("APIHUB_ACCESS_LOG") == "1")
