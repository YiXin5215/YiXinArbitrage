//! 套利策略 × 回测引擎集成测试。
//!
//! 由共享 `yixin-engine` 迁出：共享 crate 不能反向依赖产品 crate。

use std::sync::Arc;

use chrono::NaiveDate;
use yixin_core::{Bar, CommissionRate, InstrumentId, InstrumentSpec, Offset, Price};
use yixin_engine::{BacktestConfig, BacktestEngine, BacktestResult, SimpleSpecs};

fn spec() -> InstrumentSpec {
    InstrumentSpec {
        id: "SHFE.rb".parse().unwrap(),
        name: "螺纹钢".into(),
        tick_size: 1.0,
        multiplier: 10,
        margin_rate: 0.10,
        commission_open: CommissionRate::Ratio(0.0001),
        commission_close: CommissionRate::Ratio(0.0001),
        commission_close_today: Some(CommissionRate::Ratio(0.0003)),
        session: vec![],
        price_limit_pct: 0.07,
        option: None,
    }
}

fn config(slippage: i64) -> BacktestConfig {
    BacktestConfig {
        slippage_ticks: slippage,
        ..BacktestConfig::default()
    }
}

fn spread_bar(id: &str, minute: u32, close: i64) -> Bar {
    let d = NaiveDate::from_ymd_opt(2026, 11, 13).unwrap();
    let dt = d.and_hms_opt(9, 0, 0).unwrap() + chrono::Duration::minutes(minute as i64);
    Bar::new(
        id.parse().unwrap(),
        d,
        dt,
        Price(close),
        Price(close + 5),
        Price(close - 5),
        Price(close),
        100,
        1000,
    )
}

#[test]
fn spread_strategy_backtests_two_legs() {
    let hc = InstrumentSpec {
        id: "SHFE.hc".parse().unwrap(),
        name: "热卷".into(),
        ..spec()
    };
    let specs = Arc::new(crate::SimpleSpecs::new(vec![spec(), hc]));
    let strategy =
        yixin_arbitrage_spread::SpreadStrategy::new(yixin_arbitrage_spread::SpreadParams {
            leg_a: "rb".into(),
            leg_b: "hc".into(),
            window: 10,
            entry_z: 2.0,
            exit_z: 0.5,
            lots: 1,
            ..Default::default()
        })
        .unwrap();
    let engine = BacktestEngine::new(config(0), specs, Box::new(strategy));

    // rb - hc 的价差先窄幅波动（0/10），随后跳升到 60 再回落到 5，
    // 依次触发「卖 A 买 B」开仓与「价差回归」平仓。
    let mut bars = Vec::new();
    for i in 0..90u32 {
        let spread = if i < 60 {
            if i % 2 == 0 { 0 } else { 10 }
        } else if i < 70 {
            60
        } else {
            5
        };
        bars.push(spread_bar("SHFE.rb", i, 3000 + spread));
        bars.push(spread_bar("SHFE.hc", i, 3000));
    }

    let r = engine.run(&bars, None).unwrap();
    let legs: std::collections::HashSet<String> =
        r.trades.iter().map(|t| t.instrument.to_string()).collect();
    assert!(r.trades.len() >= 2, "至少开平各触发一次");
    assert_eq!(legs.len(), 2, "两腿都应成交");
    assert!(r.risk_rejects.is_empty(), "合成数据不应触发风控拒单");
}

#[test]
fn spread_ols_strategy_scales_leg_lots() {
    let hc = InstrumentSpec {
        id: "SHFE.hc".parse().unwrap(),
        name: "热卷".into(),
        ..spec()
    };
    let specs = Arc::new(crate::SimpleSpecs::new(vec![spec(), hc]));
    let strategy = yixin_arbitrage_spread::SpreadOlsStrategy::new(
        yixin_arbitrage_spread::SpreadOlsParams {
            leg_a: "rb".into(),
            leg_b: "hc".into(),
            window: 12, // 12 = 3 个完整 4 周期噪声块，OLS 估计出的 beta 恰为 2.0
            entry_z: 2.0,
            exit_z: 1.5,
            lots: 1,
            max_lots: 10,
            ..Default::default()
        },
    )
    .unwrap();
    let engine = BacktestEngine::new(config(0), specs, Box::new(strategy));

    // A = 2B + e：B 在 3000/3010 交替，残差 e 以 4 根为周期取 0/10/0/-10，
    // 保证协整残差均值 0、样本标准差 ≈7.39（总体口径 7.07）；中段 e 跳到 60
    // 触发开仓，随后回归平仓。
    let noise = |i: u32| match i % 4 {
        1 => 10.0,
        3 => -10.0,
        _ => 0.0,
    };
    let mut bars = Vec::new();
    for i in 0..90u32 {
        let b_close: i64 = 3000 + (i % 2) as i64 * 10;
        let e = if (60..70).contains(&i) {
            60.0
        } else {
            noise(i)
        };
        bars.push(spread_bar("SHFE.rb", i, (2.0 * b_close as f64 + e) as i64));
        bars.push(spread_bar("SHFE.hc", i, b_close));
    }

    let r = engine.run(&bars, None).unwrap();
    let legs: std::collections::HashSet<String> =
        r.trades.iter().map(|t| t.instrument.to_string()).collect();
    assert!(r.trades.len() >= 2, "至少开平各触发一次");
    assert_eq!(legs.len(), 2, "两腿都应成交");
    // β 精确等于 2 时价差是 A - 2B：B 腿敞口必须是 A 腿的两倍，
    // 即 A 1 手 / B 2 手。旧实现按 A 2 手 / B 1 手，那是反向对冲。
    let qty_of = |code: &str| -> std::collections::HashSet<i64> {
        r.trades
            .iter()
            .filter(|t| t.instrument == code.parse().unwrap())
            .map(|t| t.qty)
            .collect()
    };
    assert!(
        qty_of("SHFE.rb").contains(&1),
        "A 腿应为 1 手，实际 {:?}",
        qty_of("SHFE.rb")
    );
    assert!(
        qty_of("SHFE.hc").contains(&2),
        "B 腿应为 2 手，实际 {:?}",
        qty_of("SHFE.hc")
    );
}

#[test]
fn spread_legs_are_scaled_by_contract_multiplier() {
    // A 腿乘数 10、B 腿乘数 20：1:1 手数的名义敞口差一倍，
    // 乘数归一后 A 腿应下 2 手才与 1 手 B 腿等价。
    let hc = InstrumentSpec {
        id: "SHFE.hc".parse().unwrap(),
        name: "热卷".into(),
        multiplier: 20,
        ..spec()
    };
    let specs = Arc::new(crate::SimpleSpecs::new(vec![spec(), hc]));
    let strategy = yixin_arbitrage_spread::SpreadFixedStrategy::new(
        yixin_arbitrage_spread::SpreadFixedParams {
            leg_a: "rb".into(),
            leg_b: "hc".into(),
            entry_spread: 50.0,
            exit_spread: 15.0,
            lots: 1,
            slippage_ticks: 0,
            fee_per_lot: 0.0,
            ..Default::default()
        },
    )
    .unwrap();
    let engine = BacktestEngine::new(config(0), specs, Box::new(strategy));

    let mut bars = Vec::new();
    for i in 0..90u32 {
        let spread = if i < 60 {
            if i % 2 == 0 { 0 } else { 10 }
        } else if i < 70 {
            60
        } else {
            5
        };
        bars.push(spread_bar("SHFE.rb", i, 3000 + spread));
        bars.push(spread_bar("SHFE.hc", i, 3000));
    }

    let r = engine.run(&bars, None).unwrap();
    let rb: InstrumentId = "SHFE.rb".parse().unwrap();
    let hc_id: InstrumentId = "SHFE.hc".parse().unwrap();
    let a_open: Vec<i64> = r
        .trades
        .iter()
        .filter(|t| t.instrument == rb && t.offset == Offset::Open)
        .map(|t| t.qty)
        .collect();
    let b_open: Vec<i64> = r
        .trades
        .iter()
        .filter(|t| t.instrument == hc_id && t.offset == Offset::Open)
        .map(|t| t.qty)
        .collect();
    assert!(!a_open.is_empty() && !b_open.is_empty(), "两腿都应开仓");
    assert_eq!(a_open[0], 2, "A 腿按乘数比放大到 2 手");
    assert_eq!(b_open[0], 1);
}

#[test]
fn spread_fixed_strategy_trades_on_absolute_thresholds() {
    let hc = InstrumentSpec {
        id: "SHFE.hc".parse().unwrap(),
        name: "热卷".into(),
        ..spec()
    };
    let specs = Arc::new(crate::SimpleSpecs::new(vec![spec(), hc]));
    let strategy = yixin_arbitrage_spread::SpreadFixedStrategy::new(
        yixin_arbitrage_spread::SpreadFixedParams {
            leg_a: "rb".into(),
            leg_b: "hc".into(),
            entry_spread: 50.0,
            exit_spread: 15.0,
            lots: 1,
            // 只验证阈值逻辑，成本项单独测。
            slippage_ticks: 0,
            fee_per_lot: 0.0,
            ..Default::default()
        },
    )
    .unwrap();
    let engine = BacktestEngine::new(config(0), specs, Box::new(strategy));

    // 与 z-score 测试同一份数据：价差 0/10 窄幅震荡，随后跳到 60
    // （>= 50 开仓），最后回落到 5（|5| <= 15 平仓）。无预热期，首根即可评估。
    let mut bars = Vec::new();
    for i in 0..90u32 {
        let spread = if i < 60 {
            if i % 2 == 0 { 0 } else { 10 }
        } else if i < 70 {
            60
        } else {
            5
        };
        bars.push(spread_bar("SHFE.rb", i, 3000 + spread));
        bars.push(spread_bar("SHFE.hc", i, 3000));
    }

    let r = engine.run(&bars, None).unwrap();
    let legs: std::collections::HashSet<String> =
        r.trades.iter().map(|t| t.instrument.to_string()).collect();
    assert!(r.trades.len() >= 2, "至少开平各触发一次");
    assert_eq!(legs.len(), 2, "两腿都应成交");
    let a_qty: std::collections::HashSet<i64> = r
        .trades
        .iter()
        .filter(|t| t.instrument == "SHFE.rb".parse().unwrap())
        .map(|t| t.qty)
        .collect();
    assert!(a_qty.contains(&1), "固定价差 1:1 对冲，A 腿 1 手");
}

/// 用固定价差阈值跑一遍风控出口：绝对阈值可手算，不必迁就滚动统计的预热。
fn fixed_run(
    entry: f64,
    exit: f64,
    stop: f64,
    max_hold: usize,
    spreads: &[i64],
) -> BacktestResult {
    let hc = InstrumentSpec {
        id: "SHFE.hc".parse().unwrap(),
        name: "热卷".into(),
        ..spec()
    };
    let specs = Arc::new(crate::SimpleSpecs::new(vec![spec(), hc]));
    let strategy = yixin_arbitrage_spread::SpreadFixedStrategy::new(
        yixin_arbitrage_spread::SpreadFixedParams {
            leg_a: "rb".into(),
            leg_b: "hc".into(),
            entry_spread: entry,
            exit_spread: exit,
            lots: 1,
            stop_spread: stop,
            max_hold,
            cooldown: 0,
            slippage_ticks: 0,
            fee_per_lot: 0.0,
            ..Default::default()
        },
    )
    .unwrap();
    let engine = BacktestEngine::new(config(0), specs, Box::new(strategy));
    let bars: Vec<Bar> = spreads
        .iter()
        .enumerate()
        .flat_map(|(i, s)| {
            [
                spread_bar("SHFE.rb", i as u32, 3000 + s),
                spread_bar("SHFE.hc", i as u32, 3000),
            ]
        })
        .collect();
    engine.run(&bars, None).unwrap()
}

#[test]
fn spread_fixed_stop_loss_exits_widening_spread() {
    // 开仓后价差继续拉大到 200（止损 120），既没回归也没到时限，只能由止损出场。
    let spreads: Vec<i64> = (0..30u32)
        .map(|i| match i {
            0..=9 => 0,
            10..=14 => 60,
            _ => 200,
        })
        .collect();
    let r = fixed_run(50.0, 15.0, 120.0, 0, &spreads);
    let msgs: Vec<&str> = r.logs.iter().map(|l| l.message.as_str()).collect();
    assert!(
        msgs.iter().any(|m| m.contains("触发止损")),
        "应记录止损出场，实际日志 {msgs:?}"
    );
    // 止损平掉两腿后价差仍在 200，远高于开仓阈值：不该再开新仓之外的其它出口。
    assert!(
        !msgs.iter().any(|m| m.contains("价差回归")),
        "价差从未回归，不应出现止盈平仓"
    );
    let closes = r
        .orders
        .iter()
        .filter(|o| o.request.offset == Offset::Close)
        .count();
    assert!(closes >= 2, "止损应平掉两腿，实际平仓委托 {closes} 笔");
}

#[test]
fn spread_fixed_timeout_exits_stalled_spread() {
    // 价差停在 60：高于平仓 15、低于止损 200，只有持仓时限能让它出场。
    let spreads: Vec<i64> = (0..30u32).map(|i| if i < 10 { 0 } else { 60 }).collect();
    let r = fixed_run(50.0, 15.0, 200.0, 3, &spreads);
    let msgs: Vec<&str> = r.logs.iter().map(|l| l.message.as_str()).collect();
    assert!(
        msgs.iter().any(|m| m.contains("持仓超时")),
        "应记录超时出场，实际日志 {msgs:?}"
    );
    assert!(
        !msgs.iter().any(|m| m.contains("触发止损")),
        "价差未达止损，不应出现止损出场"
    );

    // 同一段数据不设时限：仓位会一直挂着，证明确实是 max_hold 起的作用。
    let r_forever = fixed_run(50.0, 15.0, 200.0, 0, &spreads);
    let forever: Vec<&str> = r_forever.logs.iter().map(|l| l.message.as_str()).collect();
    assert!(
        !forever.iter().any(|m| m.contains("持仓超时")),
        "关闭时限后不应再出现超时出场"
    );
    let timed_closes = r
        .orders
        .iter()
        .filter(|o| o.request.offset == Offset::Close)
        .count();
    let open_closes = r_forever
        .orders
        .iter()
        .filter(|o| o.request.offset == Offset::Close)
        .count();
    assert!(
        timed_closes > open_closes,
        "启用时限应产生更多平仓：{timed_closes} vs {open_closes}"
    );
}
