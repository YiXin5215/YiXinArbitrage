//! 命令行入口：无 UI 也能完成「造数据 → 回测 → 优化」的完整验证。

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;

use anyhow::{Context, Result};
use clap::{Parser, Subcommand};
use tracing_subscriber::EnvFilter;
use yixin_arbitrage_app::modules::{Module, StrategyFactoryRegistry};
use yixin_arbitrage_app::{
    AppConfig, AppPaths, BacktestRequest, DataService, OptimizeRequest, Product, StrategyRef,
};
use yixin_engine::{HeatmapSpec, ParamGrid, render_heatmap_html, write_text};
use yixin_arbitrage_mod_spread::ArbitrageModule;
use yixin_arbitrage_mod_strategy_trading::{
    BacktestService, OptimizationService, StrategyService, StrategyTradingModule,
};
use yixin_arbitrage_spread::{PriceSpace, scan_pairs};
use yixin_core::{InstrumentId, ParamValue};
use yixin_data::InstrumentSpecs;

#[derive(Debug, Parser)]
#[command(
    name = "yixin-arbitrage",
    version,
    about = "YiXinArbitrage · Rust 期货量化工具（回测/优化/模拟盘）"
)]
struct Cli {
    /// 工作区根目录（含 config/data/strategies）。
    #[arg(long, global = true)]
    root: Option<PathBuf>,
    #[command(subcommand)]
    command: Command,
}

#[derive(Debug, Subcommand)]
enum Command {
    /// 生成确定性模拟日线，写入 data/bars。
    Synth {
        #[arg(long, default_value = "rb")]
        instrument: String,
        #[arg(long, default_value = "1d")]
        period: String,
        #[arg(long, default_value_t = 500)]
        bars: usize,
        #[arg(long)]
        start: Option<String>,
        #[arg(long, default_value_t = 20260101)]
        seed: u64,
    },
    /// 导入 CSV 行情。
    Import {
        #[arg(long)]
        instrument: String,
        #[arg(long, default_value = "1d")]
        period: String,
        #[arg(long)]
        csv: PathBuf,
    },
    /// 跑一次回测。
    Backtest {
        #[arg(long)]
        instrument: Option<String>,
        /// 多品种组合回测的合约列表（逗号分隔，含 `--instrument`）。留空则单合约。
        #[arg(long, value_delimiter = ',')]
        instruments: Vec<String>,
        #[arg(long, default_value = "1d")]
        period: String,
        /// `sma`、`breakout`、`spread`、`spread_ols`、`spread_fixed` 或 `script:<名称>`。
        #[arg(long, default_value = "sma")]
        strategy: String,
        #[arg(long, default_value_t = 5)]
        fast: usize,
        #[arg(long, default_value_t = 20)]
        slow: usize,
        #[arg(long, default_value_t = 1)]
        lots: i64,
        /// 突破策略入场通道周期（`--strategy breakout`）。
        #[arg(long, default_value_t = 20)]
        entry: usize,
        /// 突破策略离场通道周期。
        #[arg(long, default_value_t = 10)]
        exit: usize,
        /// 价差策略参数（`--strategy spread|spread_ols|spread_fixed`）。
        #[command(flatten)]
        spread: SpreadArgs,
        #[arg(long)]
        from: Option<String>,
        #[arg(long)]
        to: Option<String>,
        #[arg(long)]
        initial_balance: Option<f64>,
        /// 输出完整结果（逐 bar 权益 + 成交）。
        #[arg(long)]
        full: bool,
        /// 输出机器可读 JSON（默认仅指标；与 --full 同用时输出完整结果），不附加人类可读行。
        #[arg(long)]
        json: bool,
        /// 同时导出 HTML 报告（可选自定义路径）。
        #[arg(long, num_args = 0..=1, default_missing_value = "")]
        report: Option<String>,
    },
    /// 导出回测 HTML 报告。
    Report {
        #[arg(long)]
        instrument: Option<String>,
        /// 多品种组合回测的合约列表（逗号分隔，含 `--instrument`）。留空则单合约。
        #[arg(long, value_delimiter = ',')]
        instruments: Vec<String>,
        #[arg(long, default_value = "1d")]
        period: String,
        #[arg(long, default_value = "sma")]
        strategy: String,
        #[arg(long, default_value_t = 5)]
        fast: usize,
        #[arg(long, default_value_t = 20)]
        slow: usize,
        #[arg(long, default_value_t = 1)]
        lots: i64,
        #[arg(long, default_value_t = 20)]
        entry: usize,
        #[arg(long, default_value_t = 10)]
        exit: usize,
        #[arg(long)]
        from: Option<String>,
        #[arg(long)]
        to: Option<String>,
        #[arg(long)]
        initial_balance: Option<f64>,
        /// 输出路径，默认 `output/report_<合约>_<时间>.html`。
        #[arg(long)]
        out: Option<PathBuf>,
        /// 价差策略参数（`--strategy spread|spread_ols|spread_fixed`）。
        #[command(flatten)]
        spread: SpreadArgs,
    },
    /// 检查数据集质量。
    Quality {
        #[arg(long)]
        instrument: Option<String>,
        #[arg(long, default_value = "1d")]
        period: String,
    },
    /// 参数网格优化。
    Optimize {
        #[arg(long)]
        instrument: Option<String>,
        #[arg(long, default_value = "1d")]
        period: String,
        #[arg(long, default_value = "sma")]
        strategy: String,
        /// 逗号分隔，如 `5,10,20`。
        #[arg(long, default_value = "5,10")]
        fast: String,
        #[arg(long, default_value = "20,60")]
        slow: String,
        #[arg(long, default_value_t = 1)]
        lots: i64,
        /// 突破策略入场通道周期。
        #[arg(long, default_value_t = 20)]
        entry: usize,
        /// 突破策略离场通道周期。
        #[arg(long, default_value_t = 10)]
        exit: usize,
        /// 样本内比例（0~1），设置后启用 walk-forward。
        #[arg(long)]
        split: Option<f64>,
        /// walk-forward 折数（>1 启用多折滚动验证，需同时给 --split）。
        #[arg(long, default_value_t = 1)]
        folds: usize,
        /// 只看前 N 名。
        #[arg(long, default_value_t = 10)]
        top: usize,
        /// 参数轴，可重复：`--grid window=30,60,90`。指定后覆盖内置轴。
        #[arg(long = "grid")]
        grid: Vec<String>,
        /// 参数平原热力图：给出两个轴名，如 `--heatmap fast,slow`，输出 HTML。
        #[arg(long)]
        heatmap: Option<String>,
        /// 热力图着色指标：`calmar`（默认）/`sharpe`/`return`/`drawdown`/`profit_factor`。
        #[arg(long, default_value = "calmar")]
        metric: String,
        /// 热力图输出路径，缺省写到 `output/heatmap_<策略>_<时间戳>.html`。
        #[arg(long)]
        out: Option<PathBuf>,
        /// 价差策略参数（`--strategy spread|spread_ols|spread_fixed`）。
        #[command(flatten)]
        spread: SpreadArgs,
    },
    /// 扫描配对：两两做协整/相关性检验，输出可交易的价差候选。
    Scan {
        /// 品种或合约列表（逗号分隔），如 `rb,hc,i,j`。
        #[arg(long, value_delimiter = ',')]
        instruments: Vec<String>,
        #[arg(long, default_value = "1d")]
        period: String,
        /// 价差统计窗口（bar 数），与回测的 `--window` 同口径。
        #[arg(long, default_value_t = 60)]
        window: usize,
        /// 两腿最少对齐样本数，留空取 `window×2`。
        #[arg(long)]
        min_bars: Option<usize>,
        /// 差分相关性下限。
        #[arg(long, default_value_t = 0.5)]
        min_corr: f64,
        /// 只看前 N 名。
        #[arg(long, default_value_t = 10)]
        top: usize,
        /// 价差空间：`linear` 或 `log`。
        #[arg(long, default_value = "linear")]
        price_space: String,
        #[arg(long)]
        from: Option<String>,
        #[arg(long)]
        to: Option<String>,
        /// 以 JSON 输出（便于脚本串联）。
        #[arg(long)]
        json: bool,
    },
    /// 数据管理（不带子命令时列出数据集）。
    Data {
        #[command(subcommand)]
        action: Option<DataCommand>,
    },
    /// 列出策略脚本。
    Strategies,
}

#[derive(Debug, Subcommand)]
enum DataCommand {
    /// 区间数据审计：1m 质量体检 + tick 覆盖率，可疑数据只标记不删除。
    Audit {
        #[arg(long)]
        from: Option<String>,
        #[arg(long)]
        to: Option<String>,
        /// 清理上次审计标记的可疑区间（默认仅预览，配 `--yes` 才删除）。
        #[arg(long)]
        clean: bool,
        /// 与 --clean 连用：真正执行删除（否则只预览）。
        #[arg(long)]
        yes: bool,
    },
}

/// 价差策略参数：`backtest` / `report` / `optimize` 共用一份定义。
///
/// 默认值对齐 `spread` 的内置默认（`spread_fixed` 不读统计窗口，可用 `--cooldown 0` 关闭冷却）。
#[derive(Debug, Clone, clap::Args)]
struct SpreadArgs {
    /// A 腿合约，如 `rb2601`；主力连续可省略月份（`rb`）。
    #[arg(long)]
    leg_a: Option<String>,
    /// B 腿合约。
    #[arg(long)]
    leg_b: Option<String>,
    /// 价差统计窗口（bar 数）。
    #[arg(long, default_value_t = 60)]
    window: usize,
    /// 开仓 |z| 阈值。
    #[arg(long, default_value_t = 2.0)]
    entry_z: f64,
    /// 平仓 |z| 阈值。
    #[arg(long, default_value_t = 0.5)]
    exit_z: f64,
    /// 反向止损 |z|，0 关闭。
    #[arg(long, default_value_t = 4.0)]
    stop_z: f64,
    /// 价差空间：`linear` 或 `log`（`spread_fixed` 只支持 linear）。
    #[arg(long, default_value = "linear")]
    price_space: String,
    /// 最长持仓 bar 数，0 不限。
    #[arg(long, default_value_t = 0)]
    max_hold: usize,
    /// 最小回归空间（价差单位），会被双边成本顶高。
    #[arg(long, default_value_t = 0.0)]
    min_edge: f64,
    /// 半衰期上限（bar 数），0 关闭。
    #[arg(long, default_value_t = 0)]
    max_half_life: usize,
    /// 止损后冷却 bar 数。
    #[arg(long, default_value_t = 5)]
    cooldown: usize,
    /// 断腿补单额度（bar 数），用尽转强平。
    #[arg(long, default_value_t = 1)]
    repair_bars: usize,
    /// β 漂移容差，0 关闭。
    #[arg(long, default_value_t = 0.0)]
    beta_drift: f64,
    /// 协整门禁：残差 ADF t 需 <= 该值才开仓，0 关闭。
    #[arg(long, default_value_t = 0.0)]
    coint_t: f64,
    /// 组合最大亏损（金额），0 关闭。
    #[arg(long, default_value_t = 0.0)]
    max_loss: f64,
    /// 单腿手数上限，0 取策略默认。
    #[arg(long, default_value_t = 0)]
    max_lots: i64,
    /// Kalman 流式 β 的过程噪声（>0 启用，`spread_ols` 专用）。
    #[arg(long, default_value_t = 0.0)]
    kalman_q: f64,
    /// `spread_fixed` 开仓价差阈值。
    #[arg(long, default_value_t = 100.0)]
    entry_spread: f64,
    /// `spread_fixed` 平仓价差阈值。
    #[arg(long, default_value_t = 20.0)]
    exit_spread: f64,
    /// `spread_fixed` 反向止损价差，0 关闭。
    #[arg(long, default_value_t = 0.0)]
    stop_spread: f64,
    /// `spread_fixed` 对冲比例（B 腿 / A 腿）。
    #[arg(long, default_value_t = 1.0)]
    hedge_ratio: f64,
    /// 双腿时序偏差：后一腿晚成交的撮合次数（bar 回测为 bar 数，tick 回测为 tick 数），0 关闭。
    #[arg(long, default_value_t = 0)]
    leg_delay: u32,
    /// 后一腿额外滑点（tick），叠加在全局滑点之上。
    #[arg(long, default_value_t = 0)]
    leg_delay_slip: i64,
}

impl SpreadArgs {
    /// 两腿合约必须显式给出且互不相同。
    fn legs(&self) -> Result<(String, String)> {
        let leg_a = self.leg_a.as_deref().unwrap_or("").trim().to_string();
        let leg_b = self.leg_b.as_deref().unwrap_or("").trim().to_string();
        if leg_a.is_empty() || leg_b.is_empty() {
            anyhow::bail!("套利策略需要 --leg-a 与 --leg-b 指定两腿合约");
        }
        if leg_a == leg_b {
            anyhow::bail!("两腿合约不能相同：{leg_a}");
        }
        Ok((leg_a, leg_b))
    }

    fn checked_window(&self) -> Result<usize> {
        if self.window < 3 {
            anyhow::bail!("--window 至少为 3，收到 {}", self.window);
        }
        Ok(self.window)
    }

    fn checked_space(&self) -> Result<String> {
        let raw = self.price_space.trim().to_ascii_lowercase();
        match raw.as_str() {
            "linear" | "log" => Ok(raw),
            other => anyhow::bail!("--price-space 只支持 linear 或 log，收到 {other}"),
        }
    }
}

/// 装配策略工厂注册表：策略交易 + 套利模块，与桌面端壳层的装配一致。
fn build_registry() -> Arc<StrategyFactoryRegistry> {
    let mut registry = StrategyFactoryRegistry::new();
    StrategyTradingModule.register(&mut registry);
    ArbitrageModule.register(&mut registry);
    Arc::new(registry)
}

fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .with_target(false)
        .init();

    let cli = Cli::parse();
    let paths = match cli.root {
        Some(root) => AppPaths::new(root).with_product(Product::Arbitrage),
        None => AppPaths::discover().with_product(Product::Arbitrage),
    };
    paths.ensure_dirs().context("创建工作区目录失败")?;
    tracing::info!(root = %paths.root().display(), "工作区已就绪");

    let config =
        AppConfig::load_or_default(paths.config_file("app.toml")).context("读取配置失败")?;
    let specs = std::sync::Arc::new(
        InstrumentSpecs::load_or_builtin(paths.config_file("instruments.toml"))
            .context("读取合约规格失败")?,
    );

    match cli.command {
        Command::Synth {
            instrument,
            period,
            bars,
            start,
            seed,
        } => {
            let start = match start {
                Some(s) => Some(parse_date(&s)?),
                None => None,
            };
            let svc = DataService::new(paths.clone(), &config, specs);
            let info = svc.generate_daily(&instrument, &period, bars, start, seed)?;
            println!("{}", serde_json::to_string_pretty(&info)?);
        }
        Command::Import {
            instrument,
            period,
            csv,
        } => {
            let svc = DataService::new(paths.clone(), &config, specs);
            let info = svc.import_csv(&instrument, &period, &csv)?;
            println!("{}", serde_json::to_string_pretty(&info)?);
        }
        Command::Backtest {
            instrument,
            period,
            strategy,
            fast,
            slow,
            lots,
            entry,
            exit,
            from,
            to,
            initial_balance,
            full,
            json,
            report,
            instruments,
            spread,
        } => {
            let instrument = instrument.unwrap_or_else(|| config.default_instrument.clone());
            let (strategy, params) =
                parse_strategy(&strategy, fast, slow, lots, entry, exit, &spread)?;
            let req = BacktestRequest {
                instrument,
                instruments,
                period,
                strategy,
                from: from.as_deref().map(parse_date).transpose()?,
                to: to.as_deref().map(parse_date).transpose()?,
                initial_balance,
                slippage_ticks: None,
                max_fill_participation: None,
                leg_delay_bars: Some(spread.leg_delay),
                leg_delay_slip_ticks: Some(spread.leg_delay_slip),
                margin_discount: None,
                params,
                tick: None,
                monte_carlo: None,
            };
            let svc =
                BacktestService::new(paths.clone(), specs, config).with_registry(build_registry());
            let result = svc.run(&req)?;
            if json {
                // 统一输出契约：{ schema_version, data }；data 为指标或完整结果。
                let data = if full {
                    serde_json::to_value(&result)?
                } else {
                    serde_json::to_value(&result.metrics)?
                };
                println!(
                    "{}",
                    serde_json::to_string_pretty(&serde_json::json!({
                        "schema_version": 1,
                        "data": data,
                    }))?
                );
            } else if full {
                println!("{}", serde_json::to_string_pretty(&result)?);
            } else {
                println!("{}", serde_json::to_string_pretty(&result.metrics)?);
                println!("成交笔数: {}", result.trades.len());
                println!("拒单记录: {}", result.risk_rejects.len());
            }
            if let Some(path) = report {
                let path = if path.is_empty() {
                    None
                } else {
                    Some(PathBuf::from(path))
                };
                let out = svc.export_report(&req, path)?;
                println!("报告已写入: {}", out.display());
            }
        }
        Command::Report {
            instrument,
            period,
            strategy,
            fast,
            slow,
            lots,
            entry,
            exit,
            from,
            to,
            initial_balance,
            out,
            instruments,
            spread,
        } => {
            let instrument = instrument.unwrap_or_else(|| config.default_instrument.clone());
            let (strategy, params) =
                parse_strategy(&strategy, fast, slow, lots, entry, exit, &spread)?;
            let req = BacktestRequest {
                instrument,
                instruments,
                period,
                strategy,
                from: from.as_deref().map(parse_date).transpose()?,
                to: to.as_deref().map(parse_date).transpose()?,
                initial_balance,
                slippage_ticks: None,
                max_fill_participation: None,
                leg_delay_bars: Some(spread.leg_delay),
                leg_delay_slip_ticks: Some(spread.leg_delay_slip),
                margin_discount: None,
                params,
                tick: None,
                monte_carlo: None,
            };
            let svc =
                BacktestService::new(paths.clone(), specs, config).with_registry(build_registry());
            let path = svc.export_report(&req, out)?;
            println!("报告已写入: {}", path.display());
        }
        Command::Quality { instrument, period } => {
            let instrument = instrument.unwrap_or_else(|| config.default_instrument.clone());
            let svc = DataService::new(paths.clone(), &config, specs);
            let report = svc.quality(&instrument, &period)?;
            println!("{}", serde_json::to_string_pretty(&report)?);
            if report.ok {
                println!(
                    "检查通过：{} 行 / {} 个交易日，{} 个警告",
                    report.rows,
                    report.trading_days,
                    report.warning_count()
                );
            } else {
                println!(
                    "发现错误：{} 个错误 / {} 个警告",
                    report.error_count(),
                    report.warning_count()
                );
            }
        }
        Command::Optimize {
            instrument,
            period,
            strategy,
            fast,
            slow,
            lots,
            entry,
            exit,
            split,
            folds,
            top,
            grid: grid_specs,
            heatmap,
            metric,
            out,
            spread,
        } => {
            let instrument = instrument.unwrap_or_else(|| config.default_instrument.clone());
            let mut grid = ParamGrid::new();
            if !grid_specs.is_empty() {
                for spec in &grid_specs {
                    let (name, values) = parse_axis(spec)?;
                    grid = grid.axis(name, values);
                }
            } else if matches!(strategy.as_str(), "sma") {
                grid = grid
                    .axis("fast", parse_list(&fast)?)
                    .axis("slow", parse_list(&slow)?);
            } else if matches!(strategy.as_str(), "breakout") {
                grid = grid
                    .axis("entry", parse_list(&fast)?)
                    .axis("exit", parse_list(&slow)?);
            } else if matches!(strategy.as_str(), "spread" | "spread_ols" | "spread_fixed") {
                anyhow::bail!(
                    "套利策略请用 --grid 指定参数轴，例如 --grid window=30,60,90 --grid entry_z=1.5,2"
                );
            }
            let (strategy, params) = parse_strategy(&strategy, 5, 20, lots, entry, exit, &spread)?;
            let req = OptimizeRequest {
                base: BacktestRequest {
                    instrument,
                    instruments: Vec::new(),
                    period,
                    strategy,
                    from: None,
                    to: None,
                    initial_balance: None,
                    slippage_ticks: None,
                    max_fill_participation: None,
                    leg_delay_bars: Some(spread.leg_delay),
                    leg_delay_slip_ticks: Some(spread.leg_delay_slip),
                    margin_discount: None,
                    params,
                    tick: None,
                    monte_carlo: None,
                },
                grid,
                split,
                folds: (folds > 1).then_some(folds),
                mode: None,
                samples: None,
                seed: None,
                population_size: None,
                generations: None,
                crossover_rate: None,
                mutation_rate: None,
            };
            let backtest =
                BacktestService::new(paths.clone(), specs, config).with_registry(build_registry());
            let response = OptimizationService::new(backtest).run(&req)?;
            println!(
                "组合 {}，耗时 {}ms，成功 {}{}",
                response.combos,
                response.elapsed_ms,
                response.results.len(),
                if split.is_some() {
                    if folds > 1 {
                        "（walk-forward：多折，按样本外聚合评分）"
                    } else {
                        "（walk-forward：按样本外评分）"
                    }
                } else {
                    ""
                }
            );
            let fmt_opt = |v: Option<f64>| match v {
                Some(x) => format!("{x:.2}"),
                None => "—".to_string(),
            };
            for (i, r) in response.results.iter().take(top).enumerate() {
                let oos = r
                    .oos_metrics
                    .as_ref()
                    .map(|m| {
                        format!(
                            " | 样本外收益={:>7.2}% 回撤={:>7.2}% 卡玛={}",
                            m.total_return_pct,
                            m.max_drawdown_pct,
                            fmt_opt(m.calmar)
                        )
                    })
                    .unwrap_or_default();
                println!(
                    "#{:>2} {:<34} 样本内收益={:>8.2}% 回撤={:>7.2}% 夏普={} 卡玛={}{}",
                    i + 1,
                    fmt_params(&r.params),
                    r.metrics.total_return_pct,
                    r.metrics.max_drawdown_pct,
                    fmt_opt(r.metrics.sharpe),
                    fmt_opt(r.metrics.calmar),
                    oos
                );
            }

            if let Some(spec) = heatmap {
                let (x, y) = spec.split_once(',').ok_or_else(|| {
                    anyhow::anyhow!("--heatmap 需要「横轴,纵轴」两个轴名，例如 --heatmap fast,slow")
                })?;
                let axes = req.grid.axes();
                for name in [x, y] {
                    if !axes.iter().any(|(n, _)| n == name) {
                        anyhow::bail!(
                            "--heatmap 轴 `{name}` 不在网格里，现有轴：{}",
                            axes.iter()
                                .map(|(n, _)| n.as_str())
                                .collect::<Vec<_>>()
                                .join(", ")
                        );
                    }
                }
                let subject = match req.base.strategy.legs() {
                    Some((a, b)) => format!("{a} / {b}"),
                    None => req.base.instrument.clone(),
                };
                let heat_spec = HeatmapSpec {
                    x: x.to_string(),
                    y: y.to_string(),
                    metric: metric.clone(),
                    use_oos: req.split.is_some(),
                    title: format!("{} 参数平原", req.base.strategy.kind()),
                    subtitle: format!(
                        "{} · {} · {} · {} 组合 · 着色 {}",
                        subject,
                        req.base.period,
                        if req.split.is_some() {
                            format!("walk-forward {} 折", req.folds.unwrap_or(1))
                        } else {
                            "全样本".to_string()
                        },
                        response.results.len(),
                        metric
                    ),
                };
                let html = render_heatmap_html(&response.results, &req.grid, &heat_spec);
                let path = out.unwrap_or_else(|| {
                    paths.output_dir().join(format!(
                        "heatmap_{}_{}.html",
                        req.base.strategy.kind(),
                        chrono::Local::now().format("%Y%m%d_%H%M%S")
                    ))
                });
                write_text(&path, &html)?;
                println!("热力图已写入 {}", path.display());
            }
        }
        Command::Scan {
            instruments,
            period,
            window,
            min_bars,
            min_corr,
            top,
            price_space,
            from,
            to,
            json,
        } => {
            if instruments.len() < 2 {
                anyhow::bail!("scan 至少需要两个品种，例如 --instruments rb,hc");
            }
            if window < 3 {
                anyhow::bail!("--window 至少为 3，收到 {window}");
            }
            let space: PriceSpace = price_space
                .parse()
                .map_err(|e: String| anyhow::anyhow!(e))?;
            let from = from.as_deref().map(parse_date).transpose()?;
            let to = to.as_deref().map(parse_date).transpose()?;
            let svc = DataService::new(paths.clone(), &config, specs.clone());
            let mut series = Vec::with_capacity(instruments.len());
            for inst in &instruments {
                // 批量扫描时个别品种没有数据不应中断整轮扫描，跳过并提示即可。
                let bars = match svc.bars_for(inst, &period, from, to, None) {
                    Ok(bars) => bars,
                    Err(e) => {
                        tracing::warn!(instrument = %inst, error = %e, "读取行情失败，跳过");
                        continue;
                    }
                };
                let id: InstrumentId = inst
                    .parse()
                    .map_err(|e| anyhow::anyhow!("合约代码 {inst} 无法解析：{e}"))?;
                // 扫描按实际价格（元）算统计：同一价位刻度下 z 与最小价差才有可比性。
                let tick = specs.tick_size(&id);
                let points = bars.iter().map(|b| (b.dt, b.close.to_f64(tick))).collect();
                series.push((inst.clone(), points));
            }
            if series.len() < 2 {
                anyhow::bail!("可用于扫描的品种不足两个（有效：{}）", series.len());
            }
            let need = min_bars.unwrap_or(window * 2);
            let mut candidates = scan_pairs(&series, window, space, min_corr);
            candidates.retain(|c| c.bars >= need);
            candidates.truncate(top);
            if json {
                println!("{}", serde_json::to_string_pretty(&candidates)?);
            } else if candidates.is_empty() {
                println!(
                    "无候选配对：窗口 {window}、差分相关下限 {min_corr}、样本下限 {need} 条都没有通过。\
                     要求 β>0 且窗口内残差可估；可放宽 --min-corr、缩短 --window 或延长数据区间。"
                );
            } else {
                println!(
                    "{:<4} {:<9} {:<9} {:>6} {:>7} {:>7} {:>7} {:>8} {:>8} {:>6}",
                    "#", "A", "B", "bars", "corr", "beta", "z", "half_life", "adf_t", "score"
                );
                for (i, c) in candidates.iter().enumerate() {
                    let hl = c
                        .half_life
                        .map(|v| format!("{v:.1}"))
                        .unwrap_or_else(|| "—".into());
                    let adf = c
                        .coint_t
                        .map(|v| format!("{v:.2}"))
                        .unwrap_or_else(|| "—".into());
                    println!(
                        "{:<4} {:<9} {:<9} {:>6} {:>7.3} {:>7.3} {:>7.2} {:>8} {:>8} {:>6.1}",
                        i + 1,
                        c.a,
                        c.b,
                        c.bars,
                        c.corr,
                        c.beta,
                        c.z,
                        hl,
                        adf,
                        c.score
                    );
                }
                let best = &candidates[0];
                println!(
                    "提示：{} / {}（β={:.3}）可直接接回测：--strategy spread_ols --leg-a {} --leg-b {} --window {window}",
                    best.a, best.b, best.beta, best.a, best.b
                );
            }
        }
        Command::Data { action } => {
            let svc = DataService::new(paths.clone(), &config, specs);
            match action {
                None => {
                    for dataset in svc.datasets()? {
                        println!("{dataset}");
                    }
                }
                Some(DataCommand::Audit {
                    from,
                    to,
                    clean,
                    yes,
                }) => {
                    if clean {
                        let report = svc.audit_clean(!yes)?;
                        println!("{}", serde_json::to_string_pretty(&report)?);
                        if report.dry_run {
                            println!(
                                "预览模式：确认上面 {} 个数据集共 {} 根 K 线后将删除，加 --yes 才会真正执行",
                                report.datasets, report.bars_removed
                            );
                        }
                    } else {
                        let report = svc.audit(
                            from.as_deref().map(parse_date).transpose()?,
                            to.as_deref().map(parse_date).transpose()?,
                        )?;
                        println!("{}", serde_json::to_string_pretty(&report)?);
                        println!(
                            "审计 {} 个数据集（跳过 {}），可疑 {} 个",
                            report.scanned,
                            report.skipped,
                            report.suspects.len()
                        );
                        for row in &report.coverage {
                            println!(
                                "  {:<16} bar {} 日 / tick {} 日 / 有 bar 无 tick {} 日 / 无 bar 有 tick {} 日 / 两者皆无 {} 日",
                                row.instrument,
                                row.bar_days,
                                row.tick_days,
                                row.bar_without_tick,
                                row.tick_without_bar.len(),
                                row.empty_days.len()
                            );
                        }
                        for message in &report.messages {
                            println!("{message}");
                        }
                    }
                }
            }
        }
        Command::Strategies => {
            for info in StrategyService::new(paths.clone()).list()? {
                println!("{:<24} {:>6} bytes  {}", info.name, info.bytes, info.path);
            }
        }
    }
    Ok(())
}

/// 解析策略名。价差策略的 `max_lots` 走 `params` 覆盖，因此与策略引用一起返回。
fn parse_strategy(
    raw: &str,
    fast: usize,
    slow: usize,
    lots: i64,
    entry: usize,
    exit: usize,
    sp: &SpreadArgs,
) -> Result<(StrategyRef, HashMap<String, ParamValue>)> {
    if let Some(name) = raw.strip_prefix("script:") {
        if name.is_empty() {
            anyhow::bail!("script: 后面需要策略名");
        }
        return Ok((
            StrategyRef::Script {
                name: name.to_string(),
            },
            HashMap::new(),
        ));
    }
    let mut params = HashMap::new();
    let strategy = match raw {
        "sma" => StrategyRef::SmaCross { fast, slow, lots },
        "breakout" => StrategyRef::Breakout { entry, exit, lots },
        "spread" | "spread_ols" | "spread_fixed" => {
            let (leg_a, leg_b) = sp.legs()?;
            let space = sp.checked_space()?;
            if raw == "spread_fixed" && space == "log" {
                anyhow::bail!("spread_fixed 只支持 --price-space linear");
            }
            // `spread` / `spread_fixed` 没有 max_lots 字段，只能通过参数覆盖生效。
            if raw != "spread_ols" && sp.max_lots > 0 {
                params.insert(
                    "max_lots".to_string(),
                    ParamValue::Number(sp.max_lots as f64),
                );
            }
            match raw {
                "spread" => StrategyRef::Spread {
                    leg_a,
                    leg_b,
                    window: sp.checked_window()?,
                    entry_z: sp.entry_z,
                    exit_z: sp.exit_z,
                    lots,
                    price_space: Some(space),
                    stop_z: sp.stop_z,
                    max_hold: sp.max_hold,
                    min_edge: sp.min_edge,
                    max_half_life: sp.max_half_life,
                    cooldown: sp.cooldown,
                    repair_bars: sp.repair_bars,
                    beta_drift: sp.beta_drift,
                    coint_t: sp.coint_t,
                    max_loss: sp.max_loss,
                },
                "spread_ols" => StrategyRef::SpreadOls {
                    leg_a,
                    leg_b,
                    window: sp.checked_window()?,
                    entry_z: sp.entry_z,
                    exit_z: sp.exit_z,
                    lots,
                    max_lots: if sp.max_lots > 0 { sp.max_lots } else { 5 },
                    price_space: Some(space),
                    stop_z: sp.stop_z,
                    max_hold: sp.max_hold,
                    min_edge: sp.min_edge,
                    max_half_life: sp.max_half_life,
                    cooldown: sp.cooldown,
                    repair_bars: sp.repair_bars,
                    beta_drift: sp.beta_drift,
                    coint_t: sp.coint_t,
                    max_loss: sp.max_loss,
                    kalman_q: sp.kalman_q,
                },
                _ => {
                    if sp.entry_spread <= 0.0 {
                        anyhow::bail!("--entry-spread 必须大于 0，收到 {}", sp.entry_spread);
                    }
                    if sp.hedge_ratio <= 0.0 {
                        anyhow::bail!("--hedge-ratio 必须大于 0，收到 {}", sp.hedge_ratio);
                    }
                    StrategyRef::SpreadFixed {
                        leg_a,
                        leg_b,
                        entry_spread: sp.entry_spread,
                        exit_spread: sp.exit_spread,
                        lots,
                        hedge_ratio: sp.hedge_ratio,
                        stop_spread: sp.stop_spread,
                        max_hold: sp.max_hold,
                        cooldown: sp.cooldown,
                        repair_bars: sp.repair_bars,
                        max_loss: sp.max_loss,
                    }
                }
            }
        }
        other => anyhow::bail!(
            "未知策略 {other}，可用：sma、breakout、spread、spread_ols、spread_fixed 或 script:<名称>"
        ),
    };
    Ok((strategy, params))
}

/// 参数组合的展示文本：按参数名排序，空组合显示为默认参数。
fn fmt_params(params: &HashMap<String, f64>) -> String {
    if params.is_empty() {
        return "默认参数".to_string();
    }
    let mut items: Vec<(&String, &f64)> = params.iter().collect();
    items.sort_by(|a, b| a.0.cmp(b.0));
    items
        .iter()
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<Vec<_>>()
        .join(" ")
}

/// 解析 `--grid key=v1,v2` 形式的参数轴。
fn parse_axis(raw: &str) -> Result<(String, Vec<f64>)> {
    let (name, values) = raw
        .split_once('=')
        .with_context(|| format!("--grid 需要 key=v1,v2 形式，收到 {raw}"))?;
    let name = name.trim();
    if name.is_empty() {
        anyhow::bail!("--grid 的参数名不能为空：{raw}");
    }
    let values = parse_list(values)?;
    if values.is_empty() {
        anyhow::bail!("--grid {name} 没有候选值");
    }
    Ok((name.to_string(), values))
}

fn parse_date(raw: &str) -> Result<chrono::NaiveDate> {
    chrono::NaiveDate::parse_from_str(raw, "%Y-%m-%d")
        .with_context(|| format!("日期格式应为 YYYY-MM-DD，收到 {raw}"))
}

fn parse_list(raw: &str) -> Result<Vec<f64>> {
    raw.split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| {
            s.parse::<f64>()
                .with_context(|| format!("不是合法数字: {s}"))
        })
        .collect()
}
