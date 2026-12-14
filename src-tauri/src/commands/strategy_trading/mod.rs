//! 策略交易模块命令：数据质检、回测与实时交易（套利端共用基础设施）。

mod backtest;
mod compliance;
mod orders;
mod session;
mod strategy;

pub(crate) use backtest::*;
pub(crate) use compliance::*;
pub(crate) use orders::*;
pub(crate) use session::*;
pub(crate) use strategy::*;

/// 两端共用命令：数据质检、回测与实时交易。
pub(crate) fn names() -> &'static [&'static str] {
    &[
        // strategy（数据质检两端共用）
        "check_quality",
        // backtest
        "run_backtest",
        "run_backtest_source",
        "export_report",
        // trading
        "start_paper",
        "stop_trading",
        "start_ctp_trading",
        "trading_snapshot",
        "trading_poll",
        "reconcile_now",
        "place_order",
        "spawn_algo",
        "cancel_algo",
        "resume_algo",
        "portfolio_var",
        "cancel_order",
        "cancel_batch",
        "modify_order",
        "emergency_stop",
        "resume_trading",
        "close_position",
        "set_position_stop",
        "journal_index",
        "order_journal",
        "trade_journal",
        "trade_journal_export",
        "order_journal_export",
        "compliance_index",
        "compliance_day",
        "compliance_export",
        "latest_position_snapshot",
        "list_position_snapshots",
    ]
}

