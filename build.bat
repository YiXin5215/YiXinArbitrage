@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0"

echo ==========================================================
echo   YiXinArbitrage 一键编译（release + CTP）
echo ==========================================================
echo.

rem ---- 1. 先关掉正在运行的程序，避免 exe 被占用导致链接失败 ----
echo [1/3] 关闭正在运行的程序 ...
taskkill /IM yixintrader-arbitrage.exe /F >nul 2>&1
timeout /t 1 /nobreak >nul

rem ---- 2. CTP SDK 路径：已设置环境变量则以你的为准 ----
if not defined CTP_SDK_INCLUDE set "CTP_SDK_INCLUDE=%USERPROFILE%\ctp\v6.7.7"
if not defined CTP_SDK_LIB_DIR set "CTP_SDK_LIB_DIR=%USERPROFILE%\ctp\v6.7.7"
if not defined CTP_TRADE_SDK_INCLUDE set "CTP_TRADE_SDK_INCLUDE=%USERPROFILE%\ctp\v6.7.7"
if not defined CTP_TRADE_SDK_LIB_DIR set "CTP_TRADE_SDK_LIB_DIR=%USERPROFILE%\ctp\v6.7.7"
echo [2/3] CTP SDK: %CTP_SDK_LIB_DIR%
if not exist "%CTP_SDK_LIB_DIR%\thostmduserapi_se.lib" (
    echo.
    echo [错误] 未找到 %CTP_SDK_LIB_DIR%\thostmduserapi_se.lib
    echo        请把 CTP 6.7.7 SDK 放到 %USERPROFILE%\ctp\v6.7.7，
    echo        或在双击本脚本前先设置 CTP_SDK_INCLUDE / CTP_SDK_LIB_DIR 等环境变量。
    goto failed
)

rem ---- 3. 编译前端 + release 可执行文件（--no-bundle 不打包安装包）----
echo [3/3] 开始编译（增量编译通常几十秒，改动依赖时会久一些）...
call npm --prefix apps\arbitrage run build -- --no-bundle --features custom-protocol,ctp
if errorlevel 1 goto failed

set "EXE=apps\arbitrage\src-tauri\target\release\yixintrader-arbitrage.exe"
if not exist "%EXE%" (
    echo [错误] 编译结束但未找到 %EXE%
    goto failed
)
for %%f in ("%EXE%") do (
    echo   可执行文件: %%~ff
    echo   生成时间  : %%~tf   大小: %%~zf 字节
)
if not exist "apps\arbitrage\src-tauri\target\release\thostmduserapi_se.dll" (
    echo   [警告] 未在产物目录找到 CTP DLL，请检查 CTP SDK 编译是否生效。
)

echo.
echo ==========================================================
echo   编译完成
echo ==========================================================
goto end

:failed
echo.
echo ==========================================================
echo   编译失败，请查看上面的错误信息。
echo ==========================================================

:end
echo.
pause
endlocal
