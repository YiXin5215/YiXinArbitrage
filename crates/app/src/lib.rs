//! 应用基础层：配置、DTO 契约、路径、数据服务与模块注册框架。
//!
//! 这一层不含 Tauri/HTTP 依赖，也不含具体业务模块；策略交易、套利等能力由
//! 各自的 `yixin-arbitrage-mod-*` crate 以 [`modules::Module`] 形式注册进来。

pub use yixin_app::{
    config, dto, error, fetch, flow, modules, notify, paths, services, strategy_params,
};

pub use config::{
    live_config, load_calendar, AccountConfig, AppConfig, GlobalRiskConfig, MultiAccountConfig,
    NodeConfig, NotifyConfig, RiskOverride,
};
pub use dto::{
    BacktestRequest, BacktestSummary, BatchImportReport, ClearReport, ContractRow, CsvImportItem,
    DataResponse, DatasetDetail, DatasetQualitySummary, DatasetReadiness, DeleteReport,
    ExportReport, ImportFileResult, OptimizeRequest, OptimizeResponse, SessionRequest, SinaUpdate,
    SpreadLatest, SpreadPoint, SpreadPreview, SpreadPreviewRequest, StoreQualityReport,
    StrategyInfo, StrategyInstanceSpec, StrategyRef, StrategyVersion, TickDayInfo,
};
pub use error::{AppError, AppResult};
pub use flow::{flow_tag, front_tag};
pub use modules::{Module, StrategyFactory, StrategyFactoryRegistry};
pub use notify::WebhookNotifier;
pub use paths::{AppPaths, Product};
pub use services::{DataHub, DataService, DataTaskControl};
