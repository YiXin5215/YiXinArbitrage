//! P2-7：把全部 wire 类型导出为 `ui/src/types/<Name>.ts`（ts-rs 生成）。
//!
//! 运行方式（MSVC 工具链由 rust-toolchain.toml 保证）：
//! `cargo test --manifest-path src-tauri/Cargo.toml export_bindings`
//!
//! 新增/删除 wire 类型时同步本清单与 `ui/src/types/index.ts` barrel。

#[cfg(test)]
mod tests {
    use ts_rs::{Config, TS};

    /// 62 个 wire 类型，按 crate 分组；每个类型调用 `export()` 生成同名 .ts。
    macro_rules! export_all {
        ($cfg:expr; $($ty:ty),+ $(,)?) => {
            $(
                <$ty>::export(&$cfg).unwrap_or_else(|e| {
                    panic!("导出 {} 失败: {e}", stringify!($ty))
                });
            )+
        };
    }

    #[test]
    fn export_bindings() {
        let cfg = Config::new()
            .with_large_int("number") // i64/u64 → number（Money 单位为分）
            .with_out_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/../ui/src/types"));

        // yixin-core（16）
        export_all! { cfg;
            yixin_core::Money,
            yixin_core::Price,
            yixin_core::CommissionRate,
            yixin_core::OptionType,
            yixin_core::OptionSpec,
            yixin_core::InstrumentSpec,
            yixin_core::Side,
            yixin_core::Direction,
            yixin_core::Offset,
            yixin_core::OrderType,
            yixin_core::OrderStatus,
            yixin_core::OrderRequest,
            yixin_core::Order,
            yixin_core::Trade,
            yixin_core::Account,
            yixin_core::Position,
            yixin_core::HealthLevel,
            yixin_core::HealthCheck,
            yixin_core::SystemHealth,
            yixin_core::RuntimeMetrics,
            yixin_core::DepthLevel,
            yixin_core::Tick,
        }

        // yixin-arbitrage-risk（5）
        export_all! { cfg;
            yixin_arbitrage_risk::limits::RiskLimits,
            yixin_arbitrage_risk::monitor::AlertLevel,
            yixin_arbitrage_risk::monitor::AlertCode,
            yixin_arbitrage_risk::monitor::RiskAlert,
            yixin_arbitrage_risk::monitor::MonitorLimits,
            yixin_arbitrage_risk::monitor::GroupBudget,
            yixin_arbitrage_risk::stats::RiskStats,
            yixin_arbitrage_risk::stats::InstrumentStats,
            yixin_arbitrage_risk::PortfolioVar,
        }

        // yixin-data（4）
        export_all! { cfg;
            yixin_data::store::Gap,
            yixin_data::quality::Severity,
            yixin_data::quality::QualityIssue,
            yixin_data::quality::QualityReport,
        }

        // yixin-arbitrage-engine（15）
        export_all! { cfg;
            yixin_arbitrage_engine::EquityPoint,
            yixin_arbitrage_engine::DailyEquity,
            yixin_arbitrage_engine::LogEntry,
            yixin_arbitrage_engine::RiskRejectRecord,
            yixin_arbitrage_engine::BacktestResult,
            yixin_arbitrage_engine::IndicatorPoint,
            yixin_arbitrage_engine::FoldResult,
            yixin_arbitrage_engine::Metrics,
            yixin_arbitrage_engine::MonthlyReturn,
            yixin_arbitrage_engine::InstrumentAttribution,
            yixin_arbitrage_engine::live::EquitySample,
            yixin_arbitrage_engine::ProductContribution,
            yixin_arbitrage_engine::CostBreakdown,
            yixin_arbitrage_engine::PositionStopView,
            yixin_arbitrage_engine::LiveSnapshot,
            yixin_arbitrage_engine::PortfolioGreeks,
            yixin_arbitrage_engine::StrategyInstanceView,
            yixin_arbitrage_engine::CancelScope,
            yixin_arbitrage_engine::BatchCancelReport,
            yixin_arbitrage_engine::StopLevels,
            yixin_arbitrage_engine::StopRules,
            yixin_arbitrage_engine::OptResult,
            yixin_arbitrage_engine::ParamGrid,
            yixin_arbitrage_engine::AxisSensitivity,
            yixin_arbitrage_engine::SensitivityPoint,
            yixin_arbitrage_engine::AlgoKind,
            yixin_arbitrage_engine::AlgoRequest,
            yixin_arbitrage_engine::AlgoView,
            yixin_arbitrage_engine::AlgoStatus,
            yixin_arbitrage_engine::BootstrapCI,
            yixin_arbitrage_engine::MonteCarloConfig,
            yixin_arbitrage_engine::MonteCarloStats,
        }

        // yixin-arbitrage-app（20）
        export_all! { cfg;
            yixin_arbitrage_app::BacktestRequest,
            yixin_arbitrage_app::SessionRequest,
            yixin_arbitrage_app::SpreadPreviewRequest,
            yixin_arbitrage_app::SpreadPoint,
            yixin_arbitrage_app::SpreadLatest,
            yixin_arbitrage_app::SpreadPreview,
            yixin_arbitrage_app::StrategyRef,
            yixin_arbitrage_app::StrategyInstanceSpec,
            yixin_arbitrage_app::OptimizeRequest,
            yixin_arbitrage_app::OptimizeResponse,
            yixin_arbitrage_app::DataResponse,
            yixin_arbitrage_app::SinaUpdate,
            yixin_arbitrage_app::ContractRow,
            yixin_arbitrage_app::DatasetDetail,
            yixin_arbitrage_app::DatasetQualitySummary,
            yixin_arbitrage_app::StoreQualityReport,
            yixin_arbitrage_app::ImportFileResult,
            yixin_arbitrage_app::BatchImportReport,
            yixin_arbitrage_app::DatasetReadiness,
            yixin_arbitrage_app::TickDayInfo,
            yixin_arbitrage_app::DeleteReport,
            yixin_arbitrage_app::ClearReport,
            yixin_arbitrage_app::ExportReport,
            yixin_arbitrage_app::StrategyInfo,
            yixin_arbitrage_app::AppConfig,
            yixin_arbitrage_app::AccountConfig,
            yixin_arbitrage_app::NotifyConfig,
        }

        // yixin-arbitrage-mod-strategy-trading（9）
        export_all! { cfg;
            yixin_arbitrage_mod_strategy_trading::StoredPositionSnapshot,
            yixin_arbitrage_mod_strategy_trading::DiffKind,
            yixin_arbitrage_mod_strategy_trading::PositionDiff,
            yixin_arbitrage_mod_strategy_trading::OrderDiff,
            yixin_arbitrage_mod_strategy_trading::ReconcileReport,
            yixin_arbitrage_mod_strategy_trading::OrderEvent,
            yixin_arbitrage_mod_strategy_trading::JournalArchive,
            yixin_arbitrage_mod_strategy_trading::ComplianceKind,
            yixin_arbitrage_mod_strategy_trading::ComplianceEntry,
        }

        // gateway-ctp（3）
        export_all! { cfg;
            yixin_arbitrage_gateway_ctp::GatewaySessionState,
            yixin_arbitrage_gateway_ctp::ConnEvent,
            yixin_arbitrage_gateway_ctp::GatewayHealth,
            yixin_arbitrage_gateway_ctp::TdSnapshot,
        }

        // desktop 壳库（16，命令层类型）
        export_all! { cfg;
            crate::commands::base::AppInfo,
            crate::commands::base::OptionGreeks,
            crate::commands::base::ProductView,
            crate::commands::base::MarketBar,
            crate::commands::base::MarketView,
            crate::commands::base::MarketQuote,
            crate::commands::base::MdTick,
            crate::commands::base::PriceLevel,
            crate::commands::base::MdBar,
            crate::commands::base::MdStatus,
            crate::commands::base::AccountInfo,
            crate::commands::strategy_trading::TradingSnapshot,
            crate::commands::strategy_trading::TradingPoll,
            crate::commands::strategy_trading::CloseReport,
            crate::commands::strategy_trading::ManualOrder,
            crate::commands::base::DataChanged,
        }
    }
}
