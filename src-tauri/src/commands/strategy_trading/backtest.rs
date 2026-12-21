//! 回测与报告导出。价差预览在套利模块；参数优化属于策略端，不在本壳。
//!
//! 回测/导出都是 CPU 与磁盘密集操作：命令保持 `async`，实际计算放到
//! 阻塞线程池，避免占住 Tauri 命令线程导致整个界面无响应。

use tauri::{Emitter, State};
use yixin_arbitrage_app::BacktestRequest;

use crate::state::{err, AppState};

#[tauri::command]
pub(crate) async fn run_backtest(
    state: State<'_, AppState>,
    req: BacktestRequest,
) -> Result<yixin_engine::BacktestResult, String> {
    let service = state.backtest();
    tauri::async_runtime::spawn_blocking(move || service.run(&req).map_err(err))
        .await
        .map_err(|e| format!("回测任务异常：{e}"))?
}

/// 用编辑器里的内容临时回测（一键回测）：源码不落盘，语法错误原样回传。
#[tauri::command]
pub(crate) async fn run_backtest_source(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    req: BacktestRequest,
    source: String,
) -> Result<yixin_engine::BacktestResult, String> {
    let service = state.backtest();
    tauri::async_runtime::spawn_blocking(move || {
        let run = service.run_source(
            &req,
            &source,
            Some(&mut |progress| {
                let _ = app.emit("backtest-progress", &progress);
                true
            }),
        );
        run.map_err(err)
    })
    .await
    .map_err(|e| format!("回测任务异常结束: {e}"))?
}

/// 导出回测 HTML 报告；`path` 为空时写入工作区 `output/`。
#[tauri::command]
pub(crate) async fn export_report(
    state: State<'_, AppState>,
    req: BacktestRequest,
    path: Option<String>,
) -> Result<String, String> {
    let service = state.backtest();
    let out = path
        .filter(|p| !p.trim().is_empty())
        .map(std::path::PathBuf::from);
    tauri::async_runtime::spawn_blocking(move || {
        service
            .export_report(&req, out)
            .map(|p| p.display().to_string())
            .map_err(err)
    })
    .await
    .map_err(|e| format!("导出任务异常：{e}"))?
}
