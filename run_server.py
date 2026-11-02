# -*- coding: utf-8 -*-
"""启动入口：start.bat 调用本文件。

监听地址默认 0.0.0.0 —— 只监听 127.0.0.1 的话，手机/平板在同一个
WiFi 下也打不开网页、扫不了订阅二维码。安全边界靠防火墙和局域网本身，
而不是靠绑回环地址（绑回环时本机防火墙也拦不住同机的其它进程）。

需要只允许本机访问时：设 SUBHUB_HOST=127.0.0.1
访问日志默认关闭（排障时设 SUBHUB_ACCESS_LOG=1 开启）。
"""
import os

import uvicorn

HOST = os.environ.get("SUBHUB_HOST", "0.0.0.0")
PORT = int(os.environ.get("SUBHUB_PORT", "8770"))

if __name__ == "__main__":
    uvicorn.run("app.server:app", host=HOST, port=PORT, reload=False,
                access_log=os.environ.get("SUBHUB_ACCESS_LOG") == "1")
