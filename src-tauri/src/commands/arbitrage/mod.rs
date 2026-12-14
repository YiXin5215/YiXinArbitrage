//! 套利模块命令：价差预览。

mod spread;

pub(crate) use spread::*;

/// 本组命令名。
pub(crate) fn names() -> &'static [&'static str] {
    &["spread_preview"]
}

/// 套利命令处理器。
pub(crate) fn handler() -> impl Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync + 'static {
    tauri::generate_handler![spread_preview]
}
