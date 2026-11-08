@echo off
rem ===========================================================================
rem  API-HUB launcher  --  start / self-check
rem
rem  Usage:
rem    start.bat            start the server (offers to install deps if missing)
rem    start.bat /check     environment self-check only, does not start
rem
rem  ---------------------------------------------------------------------------
rem  WHY THIS FILE HAS AN ASCII-ONLY HEADER  (encoding notes, all measured):
rem
rem  1. Save this file as UTF-8 WITHOUT BOM.
rem     - With BOM: cmd echoes the BOM as the first command byte and
rem       swallows the last line of the file.
rem     - As GBK/ANSI: the Chinese text turns into garbage the moment
rem       the code page switches to 65001.
rem
rem  2. Do NOT just run chcp 65001 and continue in the same pass.
rem     cmd reads a .bat by BYTE OFFSET. After switching to UTF-8 every
rem     Chinese char grows from 2 to 3 bytes, so the offsets shift and the
rem     remaining lines get split mid-character. That yields bogus errors
rem     like "'xxx' is not recognized as an internal or external command".
rem     Fix = the self-restart used below:
rem       pass 1 runs this ASCII-only header in the original code page,
rem       switches the code page, then re-executes this very file;
rem       pass 2 reads from byte 0 with cp65001 already active, so all
rem       offsets line up.
rem     Everything above :main must stay pure ASCII. No exceptions.
rem
rem  3. PYTHONIOENCODING=utf-8 is required.
rem     Measured on Python 3.14: with chcp 65001, sys.stdout.encoding is
rem     STILL gbk, so every Chinese log line is garbled without it.
rem
rem  4. PYTHONUTF8=1 enables Python UTF-8 mode, covering open() and
rem     non-ASCII paths.
rem
rem  5. setlocal DisableDelayedExpansion: Chinese text and '!' are eaten
rem     under delayed expansion.
rem  ---------------------------------------------------------------------------

rem ---- keep ASCII-only from here to :main (see note 2 above) ----
chcp 65001 >nul 2>&1
if "%~1"=="__u8" goto :main
cmd /c ""%~f0" __u8 %*"
exit /b 1


rem ===========================================================================
rem  Chinese messages are safe from this point on (pass 2 only)
rem ===========================================================================

:main
setlocal DisableDelayedExpansion
title API-HUB 节点工作台

cd /d "%~dp0"
set "ROOT=%~dp0"
set "HOST=127.0.0.1"
set "PORT=8770"
if "%~1"=="__u8" shift

rem ---- 统一 UTF-8 环境（编码三件套）----
set "PYTHONIOENCODING=utf-8"
set "PYTHONUTF8=1"

call :find_python
if not defined PY goto :no_python
call :fix_usersite

if /i "%~1"=="/check" goto :doctor
if /i "%~1"=="-check" goto :doctor
if /i "%~1"=="doctor" goto :doctor

goto :start


rem ===========================================================================
rem  正常启动
rem ===========================================================================
:start
echo.
echo   API-HUB 节点工作台
echo   ========================================
echo.

rem ---- 1. Python 可用性 ----
%PY% -c "import sys" >nul 2>&1
if errorlevel 1 (
  echo   [1/5] [错误] 找到的 Python 无法执行: %PY%
  echo         可能指向了 Microsoft Store 的占位程序，请安装正式版 Python。
  goto :fail
)
for /f "delims=" %%v in ('%PY% -c "import sys;print(sys.version.split()[0])"') do set "PYVER=%%v"
for /f "delims=" %%e in ('%PY% -c "import sys;print(sys.executable)"') do set "PYEXE=%%e"
echo   [1/5] Python %PYVER%
echo         %PYEXE%

rem ---- 2. 依赖 ----
%PY% -c "import fastapi,uvicorn,yaml,requests" >nul 2>&1
if not errorlevel 1 goto :deps_ok
echo   [2/5] 依赖缺失: fastapi / uvicorn / pydantic / pyyaml / requests
echo.
set "ANS="
set /p "ANS=        现在自动安装？[Y/n] "
if /i "%ANS%"=="n" goto :deps_skip
echo.
echo         正在安装，请稍候 ...
%PY% -m pip install -r "requirements.txt"
if errorlevel 1 (
  echo.
  echo   [2/5] [错误] 自动安装失败。请手动执行:
  echo         %PY% -m pip install -r "requirements.txt"
  goto :fail
)
%PY% -c "import fastapi,uvicorn,yaml,requests" >nul 2>&1
if errorlevel 1 (
  echo.
  echo   [2/5] [错误] 安装后仍无法导入。多半是 pip 装到了另一个 Python，
  echo         请确认 pip 与上面显示的可执行文件是同一个。
  goto :fail
)
echo.
goto :deps_ok
:deps_skip
echo   [2/5] 已跳过安装，但服务无法启动。
goto :fail
:deps_ok
echo   [2/5] 依赖 OK

rem ---- 3. 端口 ----
call :port_pid
if defined OLDPID goto :port_busy
echo   [3/5] 端口 %PORT% 可用
goto :port_done
:port_busy
echo   [3/5] 端口 %PORT% 已被占用 ^(PID %OLDPID%^)
echo.
echo         服务可能已经在运行，可直接打开:
echo           http://%HOST%:%PORT%
echo.
echo         若要重启，请先运行 stop.bat，或执行:
echo           taskkill /PID %OLDPID% /F
goto :fail
:port_done

rem ---- 4. 测活引擎 ----
if exist "%ROOT%bin\mihomo.exe" goto :mihomo_ok
if exist "%ROOT%bin\mihomo" goto :mihomo_ok
echo   [4/5] mihomo 未找到
echo.
echo         警告: 缺少 bin\mihomo.exe 时只能做 TCP 连通性筛选，
echo               节点真实测活与深度探测都不可用，数据会明显失真。
echo.
goto :mihomo_done
:mihomo_ok
echo   [4/5] mihomo OK
:mihomo_done

rem ---- 5. 数据目录 ----
if not exist "%ROOT%data" mkdir "%ROOT%data" 2>nul
echo   [5/5] 数据目录 OK

echo.
echo   ========================================
echo   服务地址: http://%HOST%:%PORT%
echo   用浏览器打开上面这个地址
echo   停止服务: 按 Ctrl+C，或运行 stop.bat
echo   ========================================
echo.

%PY% run_server.py
set "RC=%errorlevel%"
echo.
if not "%RC%"=="0" (
  echo   服务异常退出，错误码 %RC%，请查看上方报错信息。
  goto :fail
)
echo   服务已停止。
goto :end


rem ===========================================================================
rem  环境自检
rem ===========================================================================
:doctor
echo.
echo   API-HUB 环境自检
echo   ========================================
echo.
echo   编码:
chcp
%PY% -c "import sys;print('         Python 输出编码:',sys.stdout.encoding)" 2>nul
%PY% -c "import sys;print('         Python UTF-8 模式:',sys.flags.utf8_mode)" 2>nul
echo.
echo   Python:
%PY% -c "import sys;print('         版本:',sys.version.split()[0])" 2>nul
%PY% -c "import sys;print('         路径:',sys.executable)" 2>nul
%PY% -c "import site;print('         user-site:',site.getusersitepackages())" 2>nul
if defined PYTHONPATH echo         已注入: %PYTHONPATH%
echo.
echo   依赖:
for %%m in (fastapi uvicorn pydantic yaml requests) do (
  %PY% -c "import %%m" >nul 2>&1 && echo         OK    %%m || echo         缺失  %%m
)
echo.
echo   运行时:
call :port_pid
if defined OLDPID ( echo         端口 %PORT%: 占用 ^(PID=%OLDPID%^) ) else ( echo         端口 %PORT%: 空闲 )
if exist "%ROOT%bin\mihomo.exe" ( echo         mihomo: 存在 ) else ( echo         mihomo: 缺失 )
if exist "%ROOT%data\subhub.db" ( echo         数据库: 存在 ) else ( echo         数据库: 首次启动时创建 )
for %%f in (run_server.py requirements.txt web\index.html app\server.py app\engine.py) do (
  if exist "%ROOT%%%f" ( echo         文件 OK: %%f ) else ( echo         文件缺失: %%f )
)
echo.
echo   ========================================
goto :end


rem ===========================================================================
rem  子过程
rem ===========================================================================

:find_python
set "PY="
where python >nul 2>&1 && set "PY=python"
if defined PY goto :find_python_done
where py >nul 2>&1 && set "PY=py -3"
:find_python_done
exit /b 0

rem 把 user-site 补进 PYTHONPATH。
rem 某些启动方式（计划任务 / 精简环境 / 其他账户）拿不到 user-site，
rem 表现为 ModuleNotFoundError: No module named fas...（依赖缺失）。
rem 注意 site.getusersitepackages() 在拿不到 APPDATA 时会返回字面量
rem ~\Python\Python3XX\site-packages，波浪号不会被展开，
rem 所以这里必须手工兜底，否则存在性检查会静默失败。
:fix_usersite
set "USERSITE="
for /f "delims=" %%p in ('%PY% -c "import site;print(site.getusersitepackages())" 2^>nul') do set "USERSITE=%%p"
if not defined USERSITE exit /b 0
echo %USERSITE% | findstr /c:"~" >nul 2>&1
if errorlevel 1 goto :us_direct
if not defined APPDATA exit /b 0
set "USERSITE="
for /f "delims=" %%v in ('%PY% -c "import sys;print(sys.version_info[1])" 2^>nul') do set "USERSITE=%APPDATA%\Python\Python3%%v\site-packages"
:us_direct
if exist "%USERSITE%" set "PYTHONPATH=%USERSITE%"
exit /b 0

rem 查监听 %PORT% 的 PID
:port_pid
set "OLDPID="
for /f "tokens=5" %%a in ('netstat -ano ^| findstr /r /c:":%PORT% .*LISTENING"') do set "OLDPID=%%a"
exit /b 0

:no_python
echo.
echo   [错误] 没有找到 Python。
echo.
echo         请安装 Python 3.10 或更高版本，安装时勾选
echo         Add Python to PATH，然后重新打开本脚本。
echo.
echo         下载地址: https://www.python.org/downloads/windows/
goto :fail

:fail
echo.
if defined APIHUB_NO_PAUSE goto :end_fail
echo   按任意键关闭窗口 ...
pause >nul
:end_fail
endlocal
exit /b 1

:end
endlocal
exit /b 0
