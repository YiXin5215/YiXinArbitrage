//! 配对扫描：把一批品种两两配对，按"能不能配 + 现在值不值得做"打分排序。
//!
//! 只做纯计算、不碰 IO：调用方负责把各品种收盘价换算成实际价格（元）后传进来，
//! CLI、桌面端与回测因此共用同一份口径，不会出现"扫描器一套、回测另一套"的漂移。
//! 统计内核直接复用 [`crate::pair`]，扫描出来的 β/z/半衰期/ADF 与策略开仓时
//! 看到的数值同源。

use std::cmp::Ordering;

use chrono::NaiveDateTime;
use serde::{Deserialize, Serialize};

use crate::pair::{PairMode, PriceSpace, align_points, pair_stats_with_beta};

/// ADF 的 5% 临界值（含常数项、无滞后）：残差 t 值低于它才认为存在协整。
const ADF_CRIT_5PCT: f64 = -2.86;

/// 一条候选配对。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PairCandidate {
    /// A 腿：残差被解释的一边（`resid = A - β·B`）。
    pub a: String,
    /// B 腿：对冲腿。
    pub b: String,
    /// 两腿对齐后的总样本数（不只是窗口内样本）。
    pub bars: usize,
    /// 一阶差分的 Pearson 相关：线性空间是价格变化，对数空间是收益率。
    pub corr: f64,
    /// 窗口 OLS 对冲比率。
    pub beta: f64,
    /// 最新样本的残差 z：绝对值越大，当前偏离越大。
    pub z: f64,
    /// 均值回归半衰期（bar 数），无法估计时为空。
    pub half_life: Option<f64>,
    /// 残差 ADF t 值：越负越像协整。
    pub coint_t: Option<f64>,
    /// 综合打分（0~100），只用于排序，不参与任何交易决策。
    pub score: f64,
}

/// 扫描一组品种，返回按打分降序排列的候选配对。
///
/// `series` 每条必须是时间正序的 `(时间戳, 实际价格)`。样本不足 `window + 1`、
/// β 不可用（B 无波动或为负）、窗口内残差恒定、或差分相关性低于 `min_corr`
/// 的组合直接丢弃——留在结果里只会诱导人去做没法对冲的"配对"。
pub fn scan_pairs(
    series: &[(String, Vec<(NaiveDateTime, f64)>)],
    window: usize,
    space: PriceSpace,
    min_corr: f64,
) -> Vec<PairCandidate> {
    if window < 2 || series.len() < 2 {
        return Vec::new();
    }
    let mut out = Vec::new();
    for i in 0..series.len() {
        for j in (i + 1)..series.len() {
            if let Some(c) = evaluate(&series[i], &series[j], window, space, min_corr) {
                out.push(c);
            }
        }
    }
    out.sort_by(|x, y| {
        // 打分相同的按代码排序，保证同样的输入永远得到同样的名次（可复现）。
        y.score
            .partial_cmp(&x.score)
            .unwrap_or(Ordering::Equal)
            .then_with(|| x.a.cmp(&y.a))
            .then_with(|| x.b.cmp(&y.b))
    });
    out
}

/// 评估单个配对；任一门禁不过返回 None。
fn evaluate(
    a: &(String, Vec<(NaiveDateTime, f64)>),
    b: &(String, Vec<(NaiveDateTime, f64)>),
    window: usize,
    space: PriceSpace,
    min_corr: f64,
) -> Option<PairCandidate> {
    let merged = align_points(&a.1, &b.1, space);
    if merged.len() < window + 1 {
        return None;
    }
    // 只用最近 window+1 个样本：扫描口径必须与策略开仓时的窗口完全一致。
    let tail = &merged[merged.len() - (window + 1)..];
    // 约定最新在前：pairs[0] 是当前样本，pairs[1..=window] 是历史窗口。
    let pairs: Vec<(f64, f64)> = tail.iter().rev().map(|(_, x, y)| (*x, *y)).collect();
    let stats = pair_stats_with_beta(&pairs, PairMode::Ols, window, None)?;
    let z = stats.z?;
    let corr = diff_corr(tail)?;
    if corr.abs() < min_corr {
        return None;
    }
    Some(PairCandidate {
        a: a.0.clone(),
        b: b.0.clone(),
        bars: merged.len(),
        corr,
        beta: stats.beta,
        z,
        half_life: stats.half_life,
        coint_t: stats.coint_t,
        score: score(corr, stats.coint_t, z, stats.half_life, window),
    })
}

/// 一阶差分的 Pearson 相关。
///
/// 用差分而不是价格水平：两条同趋势的序列水平相关性天然接近 1，
/// 但它们的"变化"可能毫无联动，按水平筛选会把一堆假配对排在前面。
fn diff_corr(pts: &[(NaiveDateTime, f64, f64)]) -> Option<f64> {
    if pts.len() < 3 {
        return None;
    }
    let dx: Vec<f64> = pts.windows(2).map(|w| w[1].1 - w[0].1).collect();
    let dy: Vec<f64> = pts.windows(2).map(|w| w[1].2 - w[0].2).collect();
    pearson(&dx, &dy)
}

/// 皮尔逊相关系数；任一序列无波动时无定义。
fn pearson(x: &[f64], y: &[f64]) -> Option<f64> {
    if x.len() != y.len() || x.len() < 2 {
        return None;
    }
    let n = x.len() as f64;
    let mx = x.iter().sum::<f64>() / n;
    let my = y.iter().sum::<f64>() / n;
    let (mut cov, mut vx, mut vy) = (0.0, 0.0, 0.0);
    for (a, b) in x.iter().zip(y) {
        let (da, db) = (a - mx, b - my);
        cov += da * db;
        vx += da * da;
        vy += db * db;
    }
    if vx <= 1e-18 || vy <= 1e-18 {
        return None;
    }
    let r = cov / (vx.sqrt() * vy.sqrt());
    r.is_finite().then(|| r.clamp(-1.0, 1.0))
}

/// 综合打分（0~100）。
///
/// 四项加权，权重是经验值，只影响排序：
/// - 协整 35%：ADF t 达到或超过 5% 临界值得满分，关系断裂（t→0）得 0；
/// - 相关性 25%：差分相关的绝对值，衡量两腿是否真的联动；
/// - 偏离度 20%：|z| 到 2 就满分，再大的偏离通常是数据异常而非机会；
/// - 回归速度 20%：半衰期越短越好，接近整个窗口时得 0。
fn score(corr: f64, coint_t: Option<f64>, z: f64, half_life: Option<f64>, window: usize) -> f64 {
    let coint = coint_t.map_or(0.0, |t| (-t / ADF_CRIT_5PCT.abs()).clamp(0.0, 1.0));
    let corr = corr.abs().clamp(0.0, 1.0);
    let dev = (z.abs() / 2.0).clamp(0.0, 1.0);
    let speed = match half_life {
        Some(h) if h.is_finite() && h > 0.0 => (1.0 - h / window as f64).clamp(0.0, 1.0),
        _ => 0.0,
    };
    100.0 * (0.35 * coint + 0.25 * corr + 0.20 * dev + 0.20 * speed)
}

#[cfg(test)]
mod tests {
    use super::*;

    use chrono::{Duration, NaiveDate};

    fn at(i: i64) -> NaiveDateTime {
        NaiveDate::from_ymd_opt(2026, 1, 1)
            .unwrap()
            .and_hms_opt(9, 0, 0)
            .unwrap()
            + Duration::days(i)
    }

    fn packs(values: Vec<f64>) -> Vec<(NaiveDateTime, f64)> {
        values
            .into_iter()
            .enumerate()
            .map(|(i, v)| (at(i as i64), v))
            .collect()
    }

    /// A 带趋势与波动，B = 2A + 均值回归噪声，C 与二者无关。
    fn three_series(n: usize) -> Vec<(String, Vec<(NaiveDateTime, f64)>)> {
        let a: Vec<f64> = (0..n)
            .map(|i| {
                let x = i as f64;
                3000.0 + 2.0 * x + 6.0 * (x / 5.0).sin()
            })
            .collect();
        let b: Vec<f64> = a
            .iter()
            .enumerate()
            .map(|(i, v)| 2.0 * v + 8.0 * ((i as f64) / 3.0).sin())
            .collect();
        // 锯齿：一阶差分在 ±5 之间反复，且与 A/B 的差分不相关。
        let c: Vec<f64> = (0..n)
            .map(|i| if i % 2 == 0 { 5000.0 } else { 5005.0 })
            .collect();
        vec![
            ("A".to_string(), packs(a)),
            ("B".to_string(), packs(b)),
            ("C".to_string(), packs(c)),
        ]
    }

    #[test]
    fn ranks_the_cointegrated_pair_first() {
        let cands = scan_pairs(&three_series(80), 40, PriceSpace::Linear, 0.5);
        let top = cands.first().expect("应至少有一对候选");
        assert_eq!((top.a.as_str(), top.b.as_str()), ("A", "B"));
        // B = 2A + 噪声 → A = 0.5·B
        assert!(
            (top.beta - 0.5).abs() < 0.05,
            "β 应接近 0.5，实际 {}",
            top.beta
        );
        assert!(top.corr > 0.5, "差分相关应显著，实际 {}", top.corr);
        assert!(top.score > 0.0 && top.score <= 100.0);
        assert_eq!(top.bars, 80);
    }

    #[test]
    fn drops_pairs_below_corr_floor() {
        let cands = scan_pairs(&three_series(80), 40, PriceSpace::Linear, 0.5);
        // C 与 A/B 无联动，任何含 C 的组合都必须被相关性下限挡掉。
        assert!(
            cands.iter().all(|c| c.a != "C" && c.b != "C"),
            "含无关腿的组合不应入选：{cands:?}"
        );
    }

    #[test]
    fn requires_enough_samples() {
        // 30 个样本不足 window+1（41），一对都出不来。
        assert!(scan_pairs(&three_series(30), 40, PriceSpace::Linear, 0.0).is_empty());
        // window 非法直接返回空集。
        assert!(scan_pairs(&three_series(80), 1, PriceSpace::Linear, 0.0).is_empty());
    }

    #[test]
    fn score_orders_by_cointegration_and_speed() {
        let tight = score(0.9, Some(-3.5), 2.0, Some(5.0), 60);
        let loose = score(0.9, Some(-0.5), 0.1, Some(55.0), 60);
        assert!(tight > loose, "协整强、回归快、偏离大的组合应排更前");
        // 缺 ADF/半衰期时只按剩下的项计分，不能变成 NaN。
        let sparse = score(1.0, None, 1.0, None, 60);
        assert!(sparse.is_finite() && sparse > 0.0);
    }
}
