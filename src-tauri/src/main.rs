//! 套利交易桌面端。

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::Arc;

use tauri::Manager;
use yixin_arbitrage_app::modules::StrategyFactoryRegistry;
use yixin_arbitrage_desktop::{AppState, Product};

fn main() {
    let mut registry = StrategyFactoryRegistry::new();
    registry.install(yixin_arbitrage_mod_spread::ArbitrageModule);
    let state = AppState::new(Arc::new(registry), Product::ARBITRAGE);
    yixin_arbitrage_desktop::init(&state);

    let app = tauri::Builder::default()
        .manage(state)
        .setup(|app| {
            let state = app.state::<AppState>();
            yixin_arbitrage_desktop::setup(app.handle(), &state);
            Ok(())
        })
        .invoke_handler(yixin_arbitrage_desktop::handler())
        .build(tauri::generate_context!())
        .expect("Tauri 启动失败");
    app.run(|handle, event| {
        if let tauri::RunEvent::Exit = event {
            yixin_arbitrage_desktop::on_exit(handle);
        }
    });
}
