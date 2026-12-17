@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0"

echo ==========================================================
echo   YiXinArbitrage 一键编译（release + CTP）
echo ==========================================================
echo.

set "EXE=src-tauri\target\release\yixin-arbitrage-desktop.exe"
set "RELEASE_DIR=src-tauri\target\release"
rem 与 crates/gateway-ctp/build.rs 的默认探测顺序保持一致：
rem %USERPROFILE%\ctp\v6.7.7 -> third_party\ctp
set "CTP_DEFAULT_DIR=%USERPROFILE%\ctp\v6.7.7"
set "CTP_LOCAL_DIR=third_party\ctp"

rem ---- 1. 先关掉正在运行的程序，避免 exe 被占用导致链接失败 ----
echo [1/4] 关闭正在运行的程序 ...
taskkill /IM yixin-arbitrage-desktop.exe /F >nul 2>&1
timeout /t 1 /nobreak >nul

rem ---- 2. 检查编译工具与前端依赖 ----
echo [2/4] 检查编译工具与前端依赖 ...
where npm >nul 2>&1
if errorlevel 1 (
    echo [错误] 未找到 npm，请先安装 Node.js 并加入 PATH。
    goto failed
)
if not exist "node_modules\.bin\tauri.cmd" (
    echo [错误] 未找到 Tauri CLI：node_modules\.bin\tauri.cmd
    echo        请先在仓库根目录执行 npm install
    goto failed
)
if not exist "ui\node_modules" (
    echo [错误] 未找到前端依赖：ui\node_modules
    echo        请先执行 npm --prefix ui install
    goto failed
)

rem ---- 3. 定位 CTP SDK：环境变量优先，否则按 build.rs 的默认路径探测 ----
echo [3/4] 检查 CTP SDK ...
if not defined CTP_SDK_LIB_DIR if exist "%CTP_DEFAULT_DIR%" set "CTP_SDK_LIB_DIR=%CTP_DEFAULT_DIR%"
if not defined CTP_SDK_LIB_DIR if exist "%CTP_LOCAL_DIR%" set "CTP_SDK_LIB_DIR=%CTP_LOCAL_DIR%"
if not defined CTP_SDK_LIB_DIR (
    echo.
    echo [错误] 未找到 CTP SDK 目录。
    echo        请设置 CTP_SDK_LIB_DIR / CTP_TRADE_SDK_LIB_DIR 等环境变量，
    echo        或把 SDK 放到 %CTP_DEFAULT_DIR%（或 third_party\ctp）。
    goto failed
)
if not defined CTP_SDK_INCLUDE set "CTP_SDK_INCLUDE=%CTP_SDK_LIB_DIR%"
if not defined CTP_TRADE_SDK_LIB_DIR set "CTP_TRADE_SDK_LIB_DIR=%CTP_SDK_LIB_DIR%"
if not defined CTP_TRADE_SDK_INCLUDE set "CTP_TRADE_SDK_INCLUDE=%CTP_SDK_LIB_DIR%"

rem 库名与 DLL 名同样允许用环境变量覆盖，默认取官方 _se 版本（与 build.rs 一致）
set "CTP_MD_LIB_NAME=thostmduserapi_se"
if defined CTP_SDK_LIB_NAME set "CTP_MD_LIB_NAME=%CTP_SDK_LIB_NAME%"
set "CTP_TRADE_LIB_NAME=thosttraderapi_se"
if defined CTP_TRADE_SDK_LIB_NAME set "CTP_TRADE_LIB_NAME=%CTP_TRADE_SDK_LIB_NAME%"
set "CTP_MD_DLL_NAME=%CTP_MD_LIB_NAME%.dll"
if defined CTP_SDK_DLL_NAME set "CTP_MD_DLL_NAME=%CTP_SDK_DLL_NAME%"
set "CTP_TRADE_DLL_NAME=%CTP_TRADE_LIB_NAME%.dll"
if defined CTP_TRADE_SDK_DLL_NAME set "CTP_TRADE_DLL_NAME=%CTP_TRADE_SDK_DLL_NAME%"

echo   行情 SDK: %CTP_SDK_LIB_DIR%\%CTP_MD_LIB_NAME%.lib
echo   交易 SDK: %CTP_TRADE_SDK_LIB_DIR%\%CTP_TRADE_LIB_NAME%.lib

if not exist "%CTP_SDK_LIB_DIR%\%CTP_MD_LIB_NAME%.lib" (
    echo.
    echo [错误] 未找到行情库 %CTP_SDK_LIB_DIR%\%CTP_MD_LIB_NAME%.lib
    echo        请检查 CTP_SDK_LIB_DIR / CTP_SDK_LIB_NAME。
    goto failed
)
if not exist "%CTP_TRADE_SDK_LIB_DIR%\%CTP_TRADE_LIB_NAME%.lib" (
    echo.
    echo [错误] 未找到交易库 %CTP_TRADE_SDK_LIB_DIR%\%CTP_TRADE_LIB_NAME%.lib
    echo        请检查 CTP_TRADE_SDK_LIB_DIR / CTP_TRADE_SDK_LIB_NAME。
    goto failed
)
if not exist "%CTP_SDK_INCLUDE%\ThostFtdcMdApi.h" (
    echo.
    echo [错误] 行情头文件目录缺少 ThostFtdcMdApi.h：%CTP_SDK_INCLUDE%
    echo        请检查 CTP_SDK_INCLUDE。
    goto failed
)
if not exist "%CTP_TRADE_SDK_INCLUDE%\ThostFtdcTraderApi.h" (
    echo.
    echo [错误] 交易头文件目录缺少 ThostFtdcTraderApi.h：%CTP_TRADE_SDK_INCLUDE%
    echo        行情与交易是两套 SDK，头文件同名但内容不同，需分别指定 CTP_TRADE_SDK_INCLUDE。
    goto failed
)

rem ---- 4. 编译前端 + release 可执行文件（--no-bundle 不打包安装包）----
echo [4/4] 开始编译（增量编译通常几十秒，改动依赖时会久一些）...
call npm run build -- --no-bundle --features custom-protocol,ctp
if errorlevel 1 goto failed

if not exist "%EXE%" (
    echo [错误] 编译结束但未找到 %EXE%
    goto failed
)
for %%f in ("%EXE%") do (
    echo   可执行文件: %%~ff
    echo   生成时间  : %%~tf   大小: %%~zf 字节
)
if not exist "%RELEASE_DIR%\%CTP_MD_DLL_NAME%" (
    echo   [警告] 产物目录缺少行情 DLL %CTP_MD_DLL_NAME%，请检查 CTP SDK 编译是否生效。
)
if not exist "%RELEASE_DIR%\%CTP_TRADE_DLL_NAME%" (
    echo   [警告] 产物目录缺少交易 DLL %CTP_TRADE_DLL_NAME%，请检查 CTP SDK 编译是否生效。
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
pause
exit /b 1

:end
echo.
pause
endlocal
