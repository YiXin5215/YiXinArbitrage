//! 交易会话：共享核心的 `#[tauri::command]` 包装（模拟盘、CTP 实盘与会话轮询）。
//!
//! 套利端无账户覆盖与策略实例持久化，会话清单只用请求自带合约；
//! 停止、对账与全量快照沿用异步命令外壳，避免阻塞界面线程。

use tauri::State;
use yixin_arbitrage_app::SessionRequest;
use yixin_arbitrage_mod_strategy_trading::ReconcileReport;
use yixin_desktop::commands::strategy_trading as st;
use yixin_engine::LiveSnapshot;

pub(crate) use yixin_desktop::commands::strategy_trading::{TradingPoll, TradingSnapshot};

use crate::startup::Host;
use crate::state::AppState;

#[tauri::command]
pub(crate) fn start_paper(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    req: SessionRequest,
    interval_ms: Option<u64>,
) -> Result<LiveSnapshot, String> {
    st::start_paper(state.core(), &Host(app), req, interval_ms, false)
}

#[tauri::command]
pub(crate) async fn stop_trading(state: State<'_, AppState>) -> Result<(), String> {
    let trading = state.trading.clone();
    let stop = state.trading_stop.clone();
    tauri::async_runtime::spawn_blocking(move || st::stop_trading(&trading, &stop))
        .await
        .map_err(|e| format!("停止任务异常：{e}"))?
}

#[tauri::command]
pub(crate) fn start_ctp_trading(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    req: SessionRequest,
    account: Option<String>,
) -> Result<LiveSnapshot, String> {
    st::start_ctp_trading(state.core(), &Host(app), req, account, false)
}

#[tauri::command]
pub(crate) async fn reconcile_now(state: State<'_, AppState>) -> Result<ReconcileReport, String> {
    let trading = state.trading.clone();
    tauri::async_runtime::spawn_blocking(move || st::reconcile_now(&trading))
        .await
        .map_err(|e| format!("对账任务异常：{e}"))?
}

#[tauri::command]
pub(crate) async fn trading_snapshot(
    state: State<'_, AppState>,
) -> Result<TradingSnapshot, String> {
    let trading = state.trading.clone();
    // 全量快照含净值曲线与成交流水，克隆开销大，移出命令线程执行。
    let snapshot = tauri::async_runtime::spawn_blocking(move || st::trading_snapshot(&trading))
        .await
        .unwrap_or_else(|_| TradingSnapshot::empty());
    Ok(snapshot)
}

#[tauri::command]
pub(crate) fn trading_poll(state: State<'_, AppState>) -> TradingPoll {
    st::trading_poll(&state.trading)
}
