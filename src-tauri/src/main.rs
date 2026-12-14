//! 套利交易桌面端。

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::Arc;

use tauri::Manager;
use yixin_app::modules::StrategyFactoryRegistry;
use yixinarbitrage::{AppState, Product};

fn main() {
    let mut registry = StrategyFactoryRegistry::new();
    registry.install(yixin_mod_arbitrage::ArbitrageModule);
    let state = AppState::new(Arc::new(registry), Product::ARBITRAGE);
    yixinarbitrage::init(&state);

    tauri::Builder::default()
        .manage(state)
        .setup(|app| {
            let state = app.state::<AppState>();
            yixinarbitrage::setup(app.handle(), &state);
            Ok(())
        })
        .invoke_handler(yixinarbitrage::handler())
        .run(tauri::generate_context!())
        .expect("Tauri 启动失败");
}
