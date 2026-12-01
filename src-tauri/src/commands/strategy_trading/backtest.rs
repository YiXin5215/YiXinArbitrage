//! 回测与优化：参数运行与报告导出。价差预览在套利模块。

use tauri::State;
use yixin_app::BacktestRequest;
#[cfg(feature = "strategy")]
use yixin_app::OptimizeRequest;
#[cfg(feature = "strategy")]
use yixin_mod_strategy_trading::OptimizationService;

use crate::state::{err, AppState};

#[tauri::command]
pub(crate) fn run_backtest(
    state: State<'_, AppState>,
    req: BacktestRequest,
) -> Result<yixin_engine::BacktestResult, String> {
    state.backtest().run(&req).map_err(err)
}

#[cfg(feature = "strategy")]
#[tauri::command]
pub(crate) fn run_optimize(
    state: State<'_, AppState>,
    req: OptimizeRequest,
) -> Result<yixin_app::OptimizeResponse, String> {
    OptimizationService::new(state.backtest())
        .run(&req)
        .map_err(err)
}

/// 导出回测 HTML 报告；`path` 为空时写入工作区 `output/`。
#[tauri::command]
pub(crate) fn export_report(
    state: State<'_, AppState>,
    req: BacktestRequest,
    path: Option<String>,
) -> Result<String, String> {
    let out = path
        .filter(|p| !p.trim().is_empty())
        .map(std::path::PathBuf::from);
    state
        .backtest()
        .export_report(&req, out)
        .map(|p| p.display().to_string())
        .map_err(err)
}
