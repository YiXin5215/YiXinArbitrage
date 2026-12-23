# YiXinArbitrage

[![CI](https://github.com/YiXin5215/YiXinArbitrage/actions/workflows/ci.yml/badge.svg)](https://github.com/YiXin5215/YiXinArbitrage/actions/workflows/ci.yml)
[![License: AGPL-3.0-or-later](https://img.shields.io/badge/license-AGPL--3.0--or--later-blue.svg)](LICENSE)
[![Rust 1.85+](https://img.shields.io/badge/rust-1.85%2B-orange.svg)](https://www.rust-lang.org)
[![Tests](https://img.shields.io/badge/tests-400%2B-brightgreen.svg)](#测试)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20Linux%20%7C%20macOS-lightgrey.svg)](#环境要求)
[![CLA](https://img.shields.io/badge/CLA-required-blueviolet.svg)](CLA.md)

Rust 写的期货套利系统。两腿对齐、价差统计、回测、调参、模拟盘、CTP 实盘走的是同一套价差口径，底下共用同一份撮合、账户和风控实现。命令行能跑，Tauri 桌面端也能跑。

本仓库是从 YiXinTrader 拆出来的套利端，框架和引擎跟策略端共用一份。桌面壳固定只装套利模块，不再用 Cargo feature 切换产品。

> **免责声明**
>
> 本项目仅用于技术研究与学习，不构成任何投资建议。历史回测与模拟盘结果不代表未来收益，期货交易具有高风险，实盘使用所产生的盈亏与后果由使用者自行承担。请勿将本项目用于代客理财或对外提供投资建议。

![套利工作台](docs/images/spread.png)

## 亮点

- 监控和回测看的是同一个 z。价差预览（`ArbitrageService`）和三条内置套利策略都调 `yixin_arbitrage_spread::pair` 的原语，监控曲线上读到的 z，就是回测里触发开平仓的那个 z，不会出现看板一套、回测一套。
- 三条内置套利策略。`spread` 做 z-score 均值回归，`spread_ols` 用 OLS 或 Kalman 流式 β 算残差，`spread_fixed` 按固定价差阈值开平，区别只在信号单位和手数缩放。
- 两种价差空间。`linear` 是 A − βB，`log` 是 ln A − ln B。两腿量级差得多的组合（螺纹配热卷、股指之类）用比值口径更稳，碰到非法价格直接丢掉这个样本，不会错位对齐。
- 风控跟着策略走。协整门禁 `coint_t`、半衰期上限、最大持仓天数、冷却期、最大亏损、手数上限，都有默认值，参数不填也生效。
- 回测、模拟盘、实盘用同一份代码。`matcher`、`AccountBook`、`RiskEngine`、`TradingCalendar` 各只有一份实现，转实盘只是把 `OrderRouter` 从 `SimRouter` 换成 `TdGateway`。
- 全程整数计价。价格 `Price(i64)` 按最小变动价位算，金额 `Money(i64)` 按分算，盈亏、手续费、保证金都在整数域里计算，累加不会漂。
- 优化器不看漂亮的假曲线。默认按样本外卡玛 / 夏普排序；重复时间戳、OHLC 非法、涨跌停越界、缺工作日这类脏数据会直接拦住回测，不会静默算完给你一个结果。
- 报告一键导出。生成的是内嵌 SVG 的 HTML 文件，双击就能看，不依赖 Python 运行时，命令行和桌面端导出的报告同源。

> 400 多个单元和集成测试覆盖撮合、账户、风控、交易日历、价差统计和绩效口径，改引擎不容易悄悄改错账。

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

表里每一行都是同一份实现。`matcher`、`AccountBook`、`RiskEngine`、`TradingCalendar` 在 `yixin-engine`（来自 YiXinShared）的 `backtest` 和 `live` 两个模块里直接复用，没有各写一套近似逻辑。

## 套利口径

| 主题 | 约定 |
| --- | --- |
| 价差空间 | `linear` 是 A − β·B，`log` 是 ln A − ln B（比值口径） |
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
| 腿差 | 同一批订单里的非首腿可晚 N 个撮合机会成交并加额外滑点（`--leg-delay` / `--leg-delay-slip`）；0 表示两腿同根同价，这是理想态 |
| 交易日 | 夜盘归属下一交易日；绩效按交易日聚合，夏普按 252 个交易日年化 |
| 合约代码 | 统一用「交易所.合约」（`SHFE.rb2601`、`CZCE.MA605`、`CFFEX.IF2611`）；主力连续为 `SHFE.rb`。输入仍可写裸代码（`rb2601`），交易所由品种前缀推断，但所有输出（DTO、落盘目录、日志、前端）一律是带交易所的规范形态 |
| 主连移仓 | 回测按主连拼接出的换月事件自动「平旧开新」，旧合约按前收平、新合约按当日开盘开，双边各计一次滑点与手续费，缺口自然计入盈亏、不做二次调整 |
| 账户 | `AccountBook` 是唯一入账点；网关只报增量，费用由引擎统一计算 |
| 风控 | 手数、持仓、日亏损、报撤单次数、限价偏离、交易时段；熔断只禁止开仓 |
| 优化 | walk-forward 支持单折与多折滚动（`--folds`），多折按样本外聚合评分；`--heatmap` 输出两轴参数平原热力图 |
| 模块 | `Module` + `StrategyFactory` 注册表；套利端只登记 `arbitrage` 模块，新增策略只改枚举与工厂 |

## 目录结构

```
crates/
  arbitrage/            套利原语：两腿对齐、价差统计、OLS / Kalman β、三条内置套利策略
  app/                  套利端应用框架：配置 / DTO / 路径 / 数据服务 + 模块注册框架
  mod-strategy-trading/ 套利端策略交易模块：策略管理、回测、优化、实盘交易与合规
  mod-arbitrage/        套利模块：价差预览服务与套利策略工厂
  cli/                  命令行入口（yixin-arbitrage）
src-tauri/              套利桌面端 Tauri 2 应用壳 `YiXinArbitrage`（独立工作区，feature `ctp`）
ui/                     React + TypeScript 前端（双入口：index.html 策略端 / arbitrage.html 套利端）
config/                 app.toml（策略端）/ app.arbitrage.toml（套利端）/ instruments.toml / products.toml / trading_calendar.toml
strategies/             Rhai 策略脚本（内置 CTA 示例 + arbitrage/）
docs/                   界面截图
3rdparty/               CTP SDK 放置说明（SDK 受授权限制，不随仓库分发）
```

核心、数据、策略、引擎、风控、CTP 网关和共享 CLI 内核这些依赖来自 YiXinShared，在 `Cargo.toml` 里按 tag 用 git 依赖引入，`cargo build` 会自动拉取。桌面端前端还要把共享 UI 源码同步到 `ui/src/shared`，由 `ui/scripts/sync-shared.mjs` 完成。它按 `YIXIN_SHARED_UI`、上级目录 `../YiXinShared/ui/src`、`.shared/ui/src` 的顺序找，所以构建前要先把 YiXinShared 检出到本仓库同级目录，或者设好 `YIXIN_SHARED_UI`。

## 环境要求

- Rust **1.85+**（工作区使用 `edition = "2024"`）
- Node.js **18+**（只有桌面端前端需要）
- 可选，CTP 实盘需要 C++ 工具链和 CTP API 库（见下文）

CI 在 `windows-latest` 上验证 Rust 工作区和前端构建。Linux / macOS 能正常构建和回测，CTP 实盘目前只有 Windows 能用。

> CTP SDK 受授权限制，**不随仓库分发**，需要自己获取，然后按 [3rdparty/README.md](3rdparty/README.md) 里说的用环境变量指定路径。缺了 SDK 只是相关功能不可用，其余不受影响。

## 快速开始

命令行不用桌面环境也能把「造数据 → 回测 → 优化」跑通，方便验证引擎：

```powershell
cargo build --workspace

# 生成 500 根确定性模拟日线
cargo run -p yixin-arbitrage-cli -- synth --instrument rb --bars 500

# 双均线回测，终端直接打印绩效
cargo run -p yixin-arbitrage-cli -- backtest --instrument rb --strategy sma --fast 5 --slow 20 --lots 1
```

其余常用命令，按需取用：

```powershell
# 完整结果，逐 bar 权益 + 成交明细（JSON）
cargo run -p yixin-arbitrage-cli -- backtest --instrument rb --full

# 网格优化，按 卡玛 → 夏普 → 年化 排序
cargo run -p yixin-arbitrage-cli -- optimize --instrument rb --fast 3,5,8,13 --slow 20,40,60 --top 10

# walk-forward，前 70% 调参、后 30% 验证，按样本外表现排序
cargo run -p yixin-arbitrage-cli -- optimize --instrument rb --strategy sma --fast 3,5,8 --slow 20,40 --split 0.7

# 多折滚动 WFO + 参数平原热力图（着色指标 calmar/sharpe/return/drawdown/profit_factor）
cargo run -p yixin-arbitrage-cli -- optimize --instrument rb --strategy sma --fast 3,5,10 --slow 20,40,60 `
  --split 0.6 --folds 3 --heatmap fast,slow --metric sharpe --out output\heatmap.html

# 双腿时序偏差，后一腿晚 1 个撮合机会成交，并多付 1 tick 滑点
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

# 套利报告，额外带价差/z-score 曲线、双腿持仓与成本拆解
cargo run -p yixin-arbitrage-cli -- report --strategy spread --leg-a SHFE.rb --leg-b SHFE.hc --window 30

# 数据质量体检 / 数据集列表 / 脚本列表
cargo run -p yixin-arbitrage-cli -- quality --instrument rb
cargo run -p yixin-arbitrage-cli -- data
cargo run -p yixin-arbitrage-cli -- strategies
```

套利策略（`spread` / `spread_ols` / `spread_fixed`）同样走命令行，跟桌面端共用同一份策略实现：

```powershell
# z-score 均值回归，默认 window 60 / entry_z 2 / exit_z 0.5 / stop_z 4
cargo run -p yixin-arbitrage-cli -- backtest --strategy spread --leg-a rb --leg-b hc `
  --window 60 --entry-z 2 --exit-z 0.5 --stop-z 4 --price-space log

# OLS / Kalman 动态 β + 协整与半衰期门禁
cargo run -p yixin-arbitrage-cli -- backtest --strategy spread_ols --leg-a rb --leg-b hc `
  --window 60 --max-half-life 20 --coint-t -2.86 --kalman-q 0.02

# 固定价差阈值（只支持 linear 口径）
cargo run -p yixin-arbitrage-cli -- backtest --strategy spread_fixed --leg-a rb --leg-b hc `
  --entry-spread 80 --exit-spread 10 --stop-spread 200

# 套利参数优化，--grid 指定任意参数轴（可重复），不给 --grid 会直接报错
cargo run -p yixin-arbitrage-cli -- optimize --strategy spread --leg-a rb --leg-b hc `
  --grid window=30,60,90 --grid entry_z=1.5,2,2.5 --split 0.7
```

`--grid key=v1,v2` 对 `sma` / `breakout` 同样有效（比如 `--grid fast=3,5,8 --grid slow=20,40`），给了就覆盖内置轴；两腿行情得各自先用 `synth` / `import` 落盘。

> 用 `synth` 造两腿数据时，第二腿记得换个 `--seed`（比如 `synth --instrument hc --seed 9137`）。同 seed、同起点价会生成完全一样的走势，价差恒为 0、标准差也是 0，套利策略必然 0 成交。

配对扫描是把一批品种两两凑成候选价差，先筛一遍再回测，省得手工翻组合。

```powershell
# 两两做「差分相关 + 协整 t + 半衰期」检验，按综合分排序
cargo run -p yixin-arbitrage-cli -- scan --instruments rb,hc,i,j --window 60 --min-bars 120 --top 10

# 以 JSON 输出，便于脚本串联
cargo run -p yixin-arbitrage-cli -- scan --instruments rb,hc,i,j --window 60 --json
```

表里几列的意思，`corr` 是一阶差分相关（`linear` 用价格变化、`log` 用收益率），`beta` 是 OLS 对冲比，`z` 是最新价差 z，`half_life` / `adf_t` 分别对应回归速度和协整检验，`score` 是「协整 35% + 差分相关 25% + |z| 20% + 回归速度 20%」算出来的百分制综合分。`--min-corr`（默认 0.5）先滤掉弱相关对，`--min-bars` 默认取 `window × 2`。扫出来的候选可以直接拿去回测：

```powershell
cargo run -p yixin-arbitrage-cli -- backtest --strategy spread_ols --leg-a rb --leg-b hc --window 60
```

> 输入既可以写品种级主连（`SHFE.rb`、`SHFE.hc`，由同品种具体合约拼接），也可以直接写具体合约（`SHFE.rb2601`）；省略交易所前缀（`rb`、`rb2601`）同样能解析，但落盘和回报一律用带交易所的规范形态。主连只要两腿各有具体合约日线，不用先落盘拼接结果。

导入 CSV 的列顺序是 `date[,time],open,high,low,close,volume[,open_interest]`。

```powershell
cargo run -p yixin-arbitrage-cli -- import --instrument rb --csv D:\data\rb_1d.csv
```

> 套利策略（`spread` / `spread_ols` / `spread_fixed`）在桌面端「套利」页做参数表单、成对下单和持仓管理，在命令行做批量回测和调参，两边共用 `yixin_arbitrage_spread::pair` 的同一套口径。

## 桌面端（套利端）

```powershell
# 首次准备，根目录安装 Tauri CLI，前端安装依赖
npm install
npm --prefix ui install

# 开发，一条命令同时启动 vite 与桌面窗口
npm run dev

# 打包（含安装包）
npm run build

# 只调试前端（后端命令会失败，仅用于看页面）
npm --prefix ui run dev   # 打开 http://localhost:5173/arbitrage.html
```

`ui/` 是策略端和套利端共用的前端，`index.html` 挂策略端，`arbitrage.html` 挂套利端。本仓库的桌面壳 `src-tauri` 只装套利模块，所以桌面端只有四个页面：

| 页面 | 快捷键 | 内容 |
| --- | --- | --- |
| 套利 | Alt+1 | 组合管理、实时价差监控矩阵、分钟 z-score 与半衰期、价差 K 线与双腿副图、成对下单与单腿补单、组合持仓账本、声音 / 系统通知告警 |
| 数据 | Alt+2 | 生成 / 导入 / 覆盖度 / 质量体检 |
| 品种 | Alt+3 | 合约规格、基本面与交易费率维护 |
| 设置 | Alt+4 | 资金 / 风控 / CTP 账户 |

策略端那几个页面（交易台、账户风控、策略、回测、优化）还留在 `ui/` 和共享壳的 `strategy` feature 里，给 YiXinTrader 复用。

| 套利 | 数据 |
| :---: | :---: |
| ![套利](docs/images/spread.png) | ![数据](docs/images/data.png) |

| 品种 | 设置 |
| :---: | :---: |
| ![品种](docs/images/product.png) | ![设置](docs/images/settings.png) |

## CTP 实盘

默认构建**不编译 C++**，`MdGateway::start` / `TdGateway::start` 会返回 `FeatureDisabled`。没有 C++ 工具链的机器照样能构建、回测。

要开实盘，两种办法都行：

```powershell
# 需要 MSVC（或 MinGW）与 CTP API 头文件/库；CTP 网关来自 YiXinShared 的 yixin-gateway-ctp
cd src-tauri; cargo build --features ctp
```

或者直接跑 `build.bat`，它会关掉旧进程、检查 npm / 前端依赖 / CTP SDK，再按 `--features custom-protocol,ctp` 编 release 产物。

CTP 行情和交易是两套 SDK（头文件同名，内容不一样），得分别指定路径。环境变量没配时按 `%USERPROFILE%\ctp\v6.7.7` → `third_party\ctp` 的顺序去找，需要配的是这两个：

- `CTP_SDK_INCLUDE` / `CTP_SDK_LIB_DIR`（行情）
- `CTP_TRADE_SDK_INCLUDE` / `CTP_TRADE_SDK_LIB_DIR`（交易）

账户写在 `config/app.arbitrage.toml` 的 `[[accounts]]` 里（策略端是 `config/app.toml`），密码建议走环境变量：

```powershell
$env:YIXIN_CTP_PASSWORD = "******"
```

登录在回调线程里自动走完，连接、认证（配了 AppID / AuthCode 才做）、登录、结算单确认、查账户与持仓，最后就绪。报单引用（OrderRef）按交易日存到 `data/orders/`，跨日自动重置，重启不会撞号。

## 配置

- `config/app.arbitrage.toml` 管套利端账户配置（初始资金、滑点、风控阈值、CTP 账户），不进仓库；第一次用可以从 `config/app.example.toml` 复制一份。策略端对应的是 `config/app.toml`
- `config/instruments.toml` 管合约规格（tick、乘数、保证金率、手续费、平今费率、交易小节），没配的用 `YiXinShared/crates/data/src/specs.rs` 里的内置表兜底
- `config/products.toml` 管品种基本面（板块、报价单位、合约月份、最后交易日、交割方式、品种简介），在「品种」页维护
- `config/trading_calendar.toml` 管法定节假日和交易所休市日，不提供时只按周末推断交易日
- `config/instances.json` 存策略实例（套利端和策略端共用）
- `YIXIN_ROOT` 指定工作区根目录（里面要有 `config/`），不设就按「当前目录 → 可执行文件目录」找

## 测试

```powershell
cargo fmt --all
cargo test --workspace
cargo clippy --workspace --all-targets

# 前端类型检查、构建与单元测试
npm --prefix ui run build
npm --prefix ui run test
```

## 贡献

欢迎提交 Issue 与 PR。第一次提 PR 需要签[贡献者许可协议（CLA）](CLA.md)，签法就是回一句话，机器人会引导你。代码版权还是你的，只是授权维护者按 AGPL 或商业许可再授权。

- 开发环境、提交流程和代码风格看 [CONTRIBUTING.md](CONTRIBUTING.md)
- 想找切入点可以看 `good first issue` 标签
- 改文档、补示例、提最小复现同样算贡献，微小改动不用签 CLA

## 许可证

本项目采用 [GNU Affero General Public License v3.0](LICENSE)（AGPL-3.0-or-later）授权。

- 个人学习、研究、自用实盘免费，可以随意修改
- 修改后分发，或把修改版作为网络服务对外提供（云端部署、SaaS、代运营），要按 AGPL 公开对应源码
- 需要闭源集成、私有部署或二次分发而不适用 AGPL 的场景，可以联系作者购买商业授权
