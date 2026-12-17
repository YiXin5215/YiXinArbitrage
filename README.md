# YiXinArbitrage

[![CI](https://github.com/YiXin5215/YiXinArbitrage/actions/workflows/ci.yml/badge.svg)](https://github.com/YiXin5215/YiXinArbitrage/actions/workflows/ci.yml)
[![License: AGPL-3.0-or-later](https://img.shields.io/badge/license-AGPL--3.0--or--later-blue.svg)](LICENSE)
[![Rust 1.85+](https://img.shields.io/badge/rust-1.85%2B-orange.svg)](https://www.rust-lang.org)
[![Tests](https://img.shields.io/badge/tests-400%2B-brightgreen.svg)](#测试)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20Linux%20%7C%20macOS-lightgrey.svg)](#环境要求)
[![CLA](https://img.shields.io/badge/CLA-required-blueviolet.svg)](CLA.md)

Rust 编写的期货套利交易系统：**两腿对齐 → 价差统计 → 套利回测 → 参数优化 → 模拟盘 / CTP 实盘** 共用同一套价差口径，以及同一份撮合、账户与风控实现，提供 Tauri 桌面端与命令行两种外壳。

本仓库是 YiXinTrader 拆分出的**套利端**：与策略端共用同一套框架与引擎，桌面壳固定装配套利模块（不再用 Cargo feature 切换产品）。

> **免责声明**：本项目仅用于技术研究与学习，**不构成任何投资建议**。历史回测与模拟盘结果不代表未来收益，期货交易具有高风险，实盘使用所产生的盈亏与后果由使用者自行承担。请勿将本项目用于代客理财或对外提供投资建议。

![套利工作台](docs/images/spread.png)

## 亮点

- **监控与回测同一套口径**：价差预览（`ArbitrageService`）与三条内置套利策略都走 `yixin_arbitrage_spread::pair` 原语——监控曲线上读到的 z，就是回测里触发开平仓的那个 z，不会出现「看板一套、回测一套」。
- **三条内置套利策略**：`spread`（z-score 均值回归）、`spread_ols`（OLS / Kalman 流式 β 残差）、`spread_fixed`（固定价差阈值），差异只留在信号单位与手数缩放上。
- **两种价差空间**：`linear`（A − βB）与 `log`（ln A − ln B）；量级不同的两腿（螺纹 / 热卷、股指）用比值口径更稳，非法价格直接作废该样本而不是错位对齐。
- **风控写进策略**：协整门禁 `coint_t`、半衰期上限、最大持仓天数、冷却期、最大亏损、手数上限，参数缺省即生效。
- **回测、模拟盘、实盘只有一套代码**：`matcher`、`AccountBook`、`RiskEngine`、`TradingCalendar` 各只有一份实现；转实盘只把 `OrderRouter` 从 `SimRouter` 换成 `TdGateway`。
- **整数计价，账不怕累加漂移**：价格 `Price(i64)` 以最小变动价位为单位，金额 `Money(i64)` 以分为单位，盈亏、手续费、保证金全程整数运算。
- **不给漂亮的假曲线**：优化器默认按样本外卡玛 / 夏普排序；脏数据（重复时间戳、OHLC 非法、涨跌停越界、缺失工作日等）会阻断回测，而不是静默算完。
- **成果可直接交付**：一键导出内嵌 SVG 的自包含 HTML 报告；命令行与桌面端同源，不依赖 Python 运行时。

> 400+ 单元与集成测试覆盖撮合、账户、风控、交易日历、价差统计与绩效口径，重构引擎不至于悄悄改错账。

## 一套代码，三种跑法

| 环节 | 回测 | 模拟盘 | CTP 实盘 |
| --- | --- | --- | --- |
| 行情来源 | Parquet 历史 Bar（两腿对齐） | Bar / Tick 回放（`feed_bar`） | CTP 行情前置 |
| 下单出口 | 内部撮合 `matcher` | 同一个 `matcher`（`SimRouter`） | 柜台回报 `OrderUpdate` |
| 撮合规则 | T+1 开盘 + 滑点 + 涨跌停钳制 | 完全一致 | 期货公司撮合 |
| 账户入账 | `AccountBook::apply_fill` | 同左 | 同左 |
| 手续费 / 保证金 | 引擎按合约规格计算 | 同左 | 同左（不采信柜台数字） |
| 事前风控 | `RiskEngine` | 同左 | 同左 |
| 交易日历 | `TradingCalendar` | 同左 | 同左 |
| 策略代码 | Rust 内置（含三条套利策略）/ Rhai | 同左 | 同左 |

上表每一行都对应同一份实现：`matcher`、`AccountBook`、`RiskEngine`、`TradingCalendar` 在 [`backtest`](crates/engine/src/backtest) 与 [`live`](crates/engine/src/live) 模块中被直接复用，而不是各写一套近似逻辑。

## 套利口径

| 主题 | 约定 |
| --- | --- |
| 价差空间 | `linear`：A − β·B；`log`：ln A − ln B（比值口径） |
| 对冲比例 β | `diff` 口径固定 1:1 或手填 `hedge_ratio`；`ols` 口径滚动 OLS 或 Kalman 流式估计 |
| 统计量 | 滚动窗口内价差的均值 / 标准差 / z / 半衰期 / 协整 t；标准差用样本口径（n−1），预热不足不出信号 |
| 开仓 | `z ≥ entry_z` 或 `z ≤ −entry_z`（或价差越过 `entry_spread`），两腿同一根 bar 成交 |
| 平仓 | `z` 回到 `exit_z` 以内、价差回归、止损 `stop_z`、最大持仓 `max_hold`、协整失效 |
| 过滤 | 半衰期超过 `max_half_life`、协整 t 未通过 `coint_t`、冷却期 `cooldown` 内不重复开仓 |
| 双腿下单 | 按 β 与合约乘数换算两腿手数，成对提交；未成交部分走单腿补单 / 平腿 |
| 参数覆盖 | 回测、优化与实盘实例统一走 `app::strategy_params`，同一份默认值与钳制规则 |

## 工程约定

| 主题 | 约定 |
| --- | --- |
| 价格 | `Price(i64)`，单位为一跳；价格运算全部在整数域完成 |
| 金额 | `Money(i64)`，单位为分；前后端传输同样用分 |
| 撮合 | T 根收盘出信号 → **T+1 开盘成交**；市价单加滑点，限价单按可成交价；成交价钳制在涨跌停内 |
| 腿差 | 同一批订单里的非首腿可晚 N 个撮合机会成交并加额外滑点（`--leg-delay` / `--leg-delay-slip`）；0 = 两腿同根同价，为理想态 |
| 交易日 | 夜盘归属下一交易日；绩效按交易日聚合，夏普按 252 个交易日年化 |
| 合约代码 | 统一用「交易所.合约」（`SHFE.rb2601`、`CZCE.MA605`、`CFFEX.IF2611`）；主力连续为 `SHFE.rb`。输入仍可写裸代码（`rb2601`），交易所由品种前缀推断，但所有输出（DTO、落盘目录、日志、前端）一律是带交易所的规范形态 |
| 主连移仓 | 回测按主连拼接出的换月事件自动「平旧开新」：旧合约按前收平、新合约按当日开盘开，双边各计一次滑点与手续费，缺口自然计入盈亏、不做二次调整 |
| 账户 | `AccountBook` 是唯一入账点；网关只报增量，费用由引擎统一计算 |
| 风控 | 手数、持仓、日亏损、报撤单次数、限价偏离、交易时段；熔断仅禁止开仓 |
| 优化 | walk-forward 支持单折与多折滚动（`--folds`），多折按样本外聚合评分；`--heatmap` 输出两轴参数平原热力图 |
| 模块 | `Module` + `StrategyFactory` 注册表；套利端只登记 `arbitrage` 模块，新增策略只改枚举与工厂 |

## 目录结构

```
crates/
  core/                 价格/金额/合约规格/订单/持仓/账户/交易日历/事件与路由 trait
  data/                 Parquet BarStore、合约规格表、连续合约、行情录制、数据质量检查
  strategy/             Strategy trait、策略上下文、指标库、Rhai 脚本宿主、内置 CTA 策略
  arbitrage/            套利原语：两腿对齐、价差统计、OLS / Kalman β、三条内置套利策略
  risk/                 风控引擎与阈值
  engine/               撮合、账户簿、回测、绩效指标、HTML 报告、参数优化、实盘事件循环
  gateway-ctp/          CTP 行情/交易网关（默认纯 Rust；`ctp` feature 才编译 C++ bridge）
  app/                  应用框架：配置/DTO/路径/数据服务 + 模块注册框架（Module / StrategyFactory）
  mod-strategy-trading/ 策略交易模块：策略管理、回测、优化、实盘交易与合规（策略端使用）
  mod-arbitrage/        套利模块：价差预览服务与套利策略工厂
  cli/                  命令行入口（`yixin-arbitrage`）
src-tauri/              套利桌面端 Tauri 2 应用壳 `YiXinArbitrage`（独立工作区，feature `ctp`）
ui/                     React + TypeScript 前端（双入口：index.html 策略端 / arbitrage.html 套利端）
config/                 app.toml（策略端）/ app.arbitrage.toml（套利端）/ instruments.toml / products.toml / trading_calendar.toml
strategies/             Rhai 策略脚本（内置 CTA 示例 + arbitrage/）
docs/                   架构说明、踩坑清单与界面截图
3rdparty/               CTP SDK 放置说明（SDK 受授权限制，不随仓库分发）
```

## 环境要求

- Rust **1.85+**（工作区使用 `edition = "2024"`）
- Node.js **18+**（仅桌面端前端需要）
- 可选：CTP 实盘需要 C++ 工具链与 CTP API 库（见下文）

CI 在 `windows-latest` 上验证 Rust 工作区与前端构建；Linux / macOS 可正常构建与回测，CTP 实盘目前仅 Windows 可用。

> CTP SDK 受授权限制，**不随仓库分发**，需自行获取并按 [3rdparty/README.md](3rdparty/README.md) 所述用环境变量指定路径。缺少 SDK 时相关功能不可用，其余功能不受影响。

## 快速开始

命令行可独立跑通「造数据 → 回测 → 优化」，便于在没有桌面环境时验证引擎：

```powershell
cargo build --workspace

# 生成 500 根确定性模拟日线
cargo run -p yixin-arbitrage-cli -- synth --instrument rb --bars 500

# 双均线回测，终端直接打印绩效
cargo run -p yixin-arbitrage-cli -- backtest --instrument rb --strategy sma --fast 5 --slow 20 --lots 1
```

其余常用命令：

```powershell
# 完整结果：逐 bar 权益 + 成交明细（JSON）
cargo run -p yixin-arbitrage-cli -- backtest --instrument rb --full

# 网格优化，按 卡玛 → 夏普 → 年化 排序
cargo run -p yixin-arbitrage-cli -- optimize --instrument rb --fast 3,5,8,13 --slow 20,40,60 --top 10

# walk-forward：前 70% 调参、后 30% 验证，按样本外表现排序
cargo run -p yixin-arbitrage-cli -- optimize --instrument rb --strategy sma --fast 3,5,8 --slow 20,40 --split 0.7

# 多折滚动 WFO + 参数平原热力图（着色指标 calmar/sharpe/return/drawdown/profit_factor）
cargo run -p yixin-arbitrage-cli -- optimize --instrument rb --strategy sma --fast 3,5,10 --slow 20,40,60 `
  --split 0.6 --folds 3 --heatmap fast,slow --metric sharpe --out output\heatmap.html

# 双腿时序偏差：后一腿晚 1 个撮合机会成交，并多付 1 tick 滑点
cargo run -p yixin-arbitrage-cli -- backtest --instrument SHFE.rb --strategy spread `
  --leg-a SHFE.rb --leg-b SHFE.hc --leg-delay 1 --leg-delay-slip 1

# 通道突破与脚本策略
cargo run -p yixin-arbitrage-cli -- backtest --instrument rb --strategy breakout --entry 20 --exit 10
cargo run -p yixin-arbitrage-cli -- backtest --instrument rb --strategy script:donchian_breakout

# 多合约组合回测
cargo run -p yixin-arbitrage-cli -- backtest --instrument rb --instruments rb,hc --strategy sma

# 导出自包含 HTML 报告（默认写入 output/）
cargo run -p yixin-arbitrage-cli -- backtest --instrument rb --strategy breakout --report
cargo run -p yixin-arbitrage-cli -- report --instrument rb --strategy sma --out output\rb.html

# 套利报告：额外带价差/z-score 曲线、双腿持仓与成本拆解
cargo run -p yixin-arbitrage-cli -- report --strategy spread --leg-a SHFE.rb --leg-b SHFE.hc --window 30

# 数据质量体检 / 数据集列表 / 脚本列表
cargo run -p yixin-arbitrage-cli -- quality --instrument rb
cargo run -p yixin-arbitrage-cli -- data
cargo run -p yixin-arbitrage-cli -- strategies
```

套利策略（`spread` / `spread_ols` / `spread_fixed`）同样走命令行，与桌面端共用同一份策略实现：

```powershell
# z-score 均值回归：默认 window 60 / entry_z 2 / exit_z 0.5 / stop_z 4
cargo run -p yixin-arbitrage-cli -- backtest --strategy spread --leg-a rb --leg-b hc `
  --window 60 --entry-z 2 --exit-z 0.5 --stop-z 4 --price-space log

# OLS / Kalman 动态 β + 协整与半衰期门禁
cargo run -p yixin-arbitrage-cli -- backtest --strategy spread_ols --leg-a rb --leg-b hc `
  --window 60 --max-half-life 20 --coint-t -2.86 --kalman-q 0.02

# 固定价差阈值（只支持 linear 口径）
cargo run -p yixin-arbitrage-cli -- backtest --strategy spread_fixed --leg-a rb --leg-b hc `
  --entry-spread 80 --exit-spread 10 --stop-spread 200

# 套利参数优化：--grid 指定任意参数轴（可重复），未给 --grid 时直接报错
cargo run -p yixin-arbitrage-cli -- optimize --strategy spread --leg-a rb --leg-b hc `
  --grid window=30,60,90 --grid entry_z=1.5,2,2.5 --split 0.7
```

`--grid key=v1,v2` 对 `sma` / `breakout` 同样有效（例如 `--grid fast=3,5,8 --grid slow=20,40`），
指定后覆盖内置轴；两腿行情需各自先用 `synth` / `import` 落盘。

> 用 `synth` 造两腿数据时，第二腿务必换个 `--seed`（例如 `synth --instrument hc --seed 9137`）：
> 同 seed 且同起点价会生成完全相同的走势，价差恒为 0、标准差为 0，套利策略必然 0 成交。

配对扫描：把一批品种两两做成候选价差，先筛再回测，省去手工翻组合。

```powershell
# 两两做「差分相关 + 协整 t + 半衰期」检验，按综合分排序
cargo run -p yixin-arbitrage-cli -- scan --instruments rb,hc,i,j --window 60 --min-bars 120 --top 10

# 以 JSON 输出，便于脚本串联
cargo run -p yixin-arbitrage-cli -- scan --instruments rb,hc,i,j --window 60 --json
```

表格各列：`corr` 为一阶差分相关（`linear` 用价格变化、`log` 用收益率），`beta` 为 OLS 对冲比，
`z` 为最新价差 z，`half_life` / `adf_t` 为回归速度与协整检验，`score` 是
「协整 35% + 差分相关 25% + |z| 20% + 回归速度 20%」的百分制综合分；`--min-corr`（默认 0.5）
先滤掉弱相关对，`--min-bars` 默认取 `window × 2`。扫出的候选可直接接回测：

```powershell
cargo run -p yixin-arbitrage-cli -- backtest --strategy spread_ols --leg-a rb --leg-b hc --window 60
```

> 输入既可以写品种级主连（`SHFE.rb`、`SHFE.hc`，由同品种具体合约拼接），也可以直接写具体合约（`SHFE.rb2601`）；
> 省略交易所前缀（`rb`、`rb2601`）同样能解析，但落盘与回报一律用带交易所的规范形态。
> 主连只需两腿各有具体合约日线，不必先落盘拼接结果。

导入 CSV（列：`date[,time],open,high,low,close,volume[,open_interest]`）：

```powershell
cargo run -p yixin-arbitrage-cli -- import --instrument rb --csv D:\data\rb_1d.csv
```

> 套利策略（`spread` / `spread_ols` / `spread_fixed`）在桌面端「套利」页做参数表单、成对下单与持仓管理，在命令行做批量回测与调参；两侧共用 `yixin_arbitrage_spread::pair` 的同一套口径。

## 桌面端（套利端）

```powershell
# 首次准备：根目录安装 Tauri CLI，前端安装依赖
npm install
npm --prefix ui install

# 开发：一条命令同时启动 vite 与桌面窗口
npm run dev

# 打包（含安装包）
npm run build

# 只调试前端（后端命令会失败，仅用于看页面）
npm --prefix ui run dev   # 打开 http://localhost:5173/arbitrage.html
```

`ui/` 是策略端与套利端共用的前端：`index.html` 挂策略端，`arbitrage.html` 挂套利端；本仓库的桌面壳 `src-tauri` 只装配套利模块，套利端包含四个页面：

| 页面 | 快捷键 | 内容 |
| --- | --- | --- |
| 套利 | Alt+1 | 组合管理、实时价差监控矩阵、分钟 z-score 与半衰期、价差 K 线与双腿副图、成对下单与单腿补单、组合持仓账本、声音 / 系统通知告警 |
| 数据 | Alt+2 | 生成 / 导入 / 覆盖度 / 质量体检 |
| 品种 | Alt+3 | 合约规格、基本面与交易费率维护 |
| 设置 | Alt+4 | 资金 / 风控 / CTP 账户 |

策略端页面（交易台、账户风控、策略、回测、优化）仍保留在 `ui/` 与共享壳的 `strategy` feature 中，供策略端（YiXinTrader）复用。

| 套利 | 数据 |
| :---: | :---: |
| ![套利](docs/images/spread.png) | ![数据](docs/images/data.png) |

| 品种 | 设置 |
| :---: | :---: |
| ![品种](docs/images/product.png) | ![设置](docs/images/settings.png) |

## CTP 实盘

默认构建**不编译 C++**，`MdGateway::start` / `TdGateway::start` 返回 `FeatureDisabled`，没有 C++ 工具链的机器照常构建与回测。

启用方式：

```powershell
# 需要 MSVC（或 MinGW）与 CTP API 头文件/库
cargo build -p yixin-arbitrage-gateway-ctp --features ctp
cd src-tauri; cargo build --features ctp
```

或直接运行 `build.bat`：一键关闭旧进程、检查 npm / 前端依赖 / CTP SDK，再以 `--features custom-protocol,ctp` 编译 release 产物。

CTP 行情与交易是两套 SDK（头文件同名但内容不同），需要分别指定；环境变量缺失时按 `%USERPROFILE%\ctp\v6.7.7` → `third_party\ctp` 顺序探测：

- `CTP_SDK_INCLUDE` / `CTP_SDK_LIB_DIR`（行情）
- `CTP_TRADE_SDK_INCLUDE` / `CTP_TRADE_SDK_LIB_DIR`（交易）

账户写在 `config/app.arbitrage.toml` 的 `[[accounts]]` 中（策略端为 `config/app.toml`），密码建议通过环境变量注入：

```powershell
$env:YIXIN_CTP_PASSWORD = "******"
```

登录在回调线程内自动完成：连接 → 认证（配置了 AppID / AuthCode 时）→ 登录 → 结算单确认 → 查询账户与持仓 → 就绪。报单引用（OrderRef）按交易日持久化到 `data/orders/` 并跨日自动重置，重启不会撞号。

## 配置

- `config/app.arbitrage.toml`：套利端账户配置（初始资金、滑点、风控阈值、CTP 账户），不进仓库；首次使用可把 `config/app.example.toml` 复制为该文件。策略端对应文件为 `config/app.toml`
- `config/instruments.toml`：合约规格（tick、乘数、保证金率、手续费、平今费率、交易小节）；缺省时用 `YiXinShared/crates/data/src/specs.rs` 内置表兜底
- `config/products.toml`：品种基本面（板块、报价单位、合约月份、最后交易日、交割方式、品种简介），由「品种」页维护
- `config/trading_calendar.toml`：法定节假日与交易所休市日；未提供时仅按周末推断交易日
- `config/instances.json`：策略实例持久化（套利端 / 策略端共用）
- `YIXIN_ROOT`：指定工作区根目录（含 `config/`）；未设置时按「当前目录 → 可执行文件目录」探测

## 测试

```powershell
cargo fmt --all
cargo test --workspace
cargo clippy --workspace --all-targets

# 前端类型检查、构建与单元测试
npm --prefix ui run build
npm --prefix ui run test
```

## 更多文档

- [架构说明](docs/architecture.md)：分层、模块职责、数据流与线程模型
- [CTP 与回测陷阱清单](docs/pitfalls.md)：实际踩过的坑与对应的处理方式

## 贡献

欢迎提交 Issue 与 PR。首次提交 PR 需签署[贡献者许可协议（CLA）](CLA.md)：**你保留自己代码的版权**，仅授权维护者以 AGPL 或商业许可再授权；机器人会自动引导，回复一句话即可完成。

- 开发环境、提交流程与代码风格见 [CONTRIBUTING.md](CONTRIBUTING.md)
- 想找切入点可看 `good first issue` 标签
- 文档修正、示例补充、Issue 复现同样欢迎，微小改动无需签署 CLA

## 许可证

本项目采用 [GNU Affero General Public License v3.0](LICENSE)（AGPL-3.0-or-later）授权。

- 个人学习、研究、自用实盘：免费，可自由修改
- 修改后分发，或把修改版作为网络服务对外提供（云端部署、SaaS、代运营），须按 AGPL 公开对应源码
- 需要闭源集成、私有部署或二次分发而不适用 AGPL 的场景，可联系作者购买商业授权
