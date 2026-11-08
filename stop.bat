@echo off
rem ===========================================================================
rem  API-HUB stop script
rem
rem  Encoding: UTF-8 without BOM. Same self-restart rule as start.bat --
rem  cmd reads .bat by byte offset, so the ASCII-only header must come first,
rem  chcp 65001, then re-exec this file. See start.bat for the full notes.
rem ===========================================================================

chcp 65001 >nul 2>&1
if "%~1"=="__u8" goto :main
cmd /c ""%~f0" __u8 %*"
exit /b 1

:main
setlocal DisableDelayedExpansion
cd /d "%~dp0"
set "PORT=8770"
set "PYTHONIOENCODING=utf-8"
set "PYTHONUTF8=1"
if "%~1"=="__u8" shift

echo.
echo   API-HUB 停止服务
echo   ========================================

set "PID="
for /f "tokens=5" %%a in ('netstat -ano ^| findstr /r /c:":%PORT% .*LISTENING"') do set "PID=%%a"

if not defined PID goto :not_running

echo   发现监听 %PORT% 的进程, PID = %PID%
tasklist /FI "PID eq %PID%" /NH 2>nul | findstr /i python >nul && (
  echo   确认是 Python 进程
) || (
  echo   警告: 该 PID 不是 Python 进程，请自行确认！
  echo.
  echo         为避免误杀，已停止操作。如确认要结束，请手动执行:
  echo           taskkill /PID %PID% /F
  goto :fail
)

echo   正在停止 ...
taskkill /PID %PID% /F >nul 2>&1
if errorlevel 1 goto :kill_failed

rem 等服务真正释放端口
set /a WAIT=0
:wait_loop
netstat -ano | findstr /r /c:":%PORT% .*LISTENING" >nul 2>&1
if errorlevel 1 goto :stopped
set /a WAIT+=1
if %WAIT% GEQ 10 goto :stopped_slow
timeout /t 1 /nobreak >nul 2>&1
goto :wait_loop

:stopped
echo.
echo   已停止。端口 %PORT% 已释放。
goto :end

:stopped_slow
echo.
echo   进程已结束，但端口 %PORT% 仍显示占用（可能处于 TIME_WAIT，通常几十秒后自动释放）。
goto :end

:not_running
echo   没有检测到监听 %PORT% 的服务，可能本来就没在运行。
echo.
echo   提示: 若有残留的 Python 进程，可用以下命令查看:
echo           tasklist /FI "IMAGENAME eq python.exe"
goto :end

:kill_failed
echo.
echo   [错误] 停止失败，可能权限不足。
echo         请右键以管理员身份运行本脚本，或手动执行:
echo           taskkill /PID %PID% /F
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
