//! Tauri 命令层：按业务模块分组，每个文件只是对应模块服务层的薄壳。
//!
//! 命令按 Cargo 特性装配：实时交易、回测与基础命令常驻，价差预览属于套利模块。
//! `generate_handler!` 是编译期宏，无法运行时合并，这里分组注册后按命令名分发。

use yixin_desktop::commands::base::COMMAND_NAMES as BASE_COMMAND_NAMES;
use yixin_desktop::commands::strategy_trading::COMMON_COMMAND_NAMES;

pub(crate) mod arbitrage;
pub(crate) mod base;
pub(crate) mod strategy_trading;

pub(crate) use base::*;
pub(crate) use strategy_trading::*;

/// 本产品相对共享核心追加的常驻命令。
const EXTRA_COMMAND_NAMES: &[&str] = &["run_backtest_source"];

/// 汇总本构建启用的命令名，供启动日志与 debug 自检使用。
pub(crate) fn manifest() -> Vec<&'static str> {
    let mut names = BASE_COMMAND_NAMES.to_vec();
    names.extend_from_slice(COMMON_COMMAND_NAMES);
    names.extend_from_slice(EXTRA_COMMAND_NAMES);
    names.extend_from_slice(arbitrage::names());
    names
}

/// 两端共用命令：基础模块 + 实时交易/回测/数据质检。
fn shared_handler() -> impl Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync + 'static {
    yixin_desktop::shared_handler!(run_backtest_source)
}

/// 应用壳注册的命令处理器：先按命令名分发到套利命令，再落到共用命令。
pub(crate) fn handler() -> impl Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync + 'static {
    let shared = shared_handler();
    let arb = arbitrage::handler();

    move |invoke| {
        let command = invoke.message.command();
        if arbitrage::names().contains(&command) {
            return arb(invoke);
        }
        shared(invoke)
    }
}
