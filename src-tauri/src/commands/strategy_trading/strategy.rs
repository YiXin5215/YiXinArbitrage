//! 数据质量检查。

use tauri::State;

use crate::state::{err, AppState};

#[tauri::command]
pub(crate) fn check_quality(
    state: State<'_, AppState>,
    instrument: String,
    period: String,
) -> Result<yixin_data::QualityReport, String> {
    state.data().quality(&instrument, &period).map_err(err)
}
