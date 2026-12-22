//! 全局状态：产品包装共享 `yixin_desktop::CoreState`，并保留套利服务扩展。

use std::ops::Deref;
use std::sync::Arc;

use yixin_arbitrage_app::modules::StrategyFactoryRegistry;
use yixin_arbitrage_app::SessionRequest;
use yixin_desktop::CoreState;
use yixin_engine::LiveConfig;

pub(crate) use yixin_desktop::{append_live_bar, err};

/// 产品元信息：仅套利交易端。
#[derive(Debug, Clone, Copy)]
pub struct Product {
    pub id: &'static str,
    pub name: &'static str,
}

impl Product {
    pub const ARBITRAGE: Product = Product {
        id: "arbitrage",
        name: "套利交易",
    };
}

pub struct AppState {
    pub(crate) core: CoreState,
    pub(crate) product: Product,
}

impl AppState {
    pub fn new(registry: Arc<StrategyFactoryRegistry>, product: Product) -> Self {
        AppState {
            core: CoreState::new(yixin_arbitrage_app::Product::Arbitrage, registry),
            product,
        }
    }

    pub fn core(&self) -> &CoreState {
        &self.core
    }

    pub fn product(&self) -> Product {
        self.product
    }

    /// 套利服务：复用同一份规格与日历，价差口径与回测一致。
    pub(crate) fn arbitrage(&self) -> yixin_arbitrage_mod_spread::ArbitrageService {
        yixin_arbitrage_mod_spread::ArbitrageService::with_calendar(
            self.paths.clone(),
            self.specs(),
            self.config(),
            self.calendar(),
        )
    }

    /// 会话启动的资金/滑点与驱动周期（套利端无账户覆盖）。
    pub(crate) fn live_config_session(
        &self,
        req: &SessionRequest,
        bar_period: yixin_core::Timeframe,
    ) -> LiveConfig {
        self.core.live_config_session(req, bar_period, None)
    }
}

impl Deref for AppState {
    type Target = CoreState;

    fn deref(&self) -> &Self::Target {
        &self.core
    }
}
