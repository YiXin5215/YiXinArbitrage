//! 数据质量检查。

use tauri::State;
use yixin_desktop::commands::strategy_trading::strategy as shared;

use crate::state::AppState;

#[tauri::command]
pub(crate) fn check_quality(
    state: State<'_, AppState>,
    instrument: String,
    period: String,
) -> Result<yixin_data::QualityReport, String> {
    shared::check_quality(state.core(), instrument, period)
}
