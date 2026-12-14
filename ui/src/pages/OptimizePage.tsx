import { useEffect, useState } from "react";
import { api, onOptimizeProgress } from "../api";
import {
  BacktestForm,
  defaultForm,
  toRequest,
  validateForm,
  type BacktestFormState,
} from "../BacktestForm";
import { errorText, num, pct, yuan } from "../format";
import { usePersistedState } from "../hooks/usePersistedState";
import type { BacktestResult, InstrumentSpec, OptimizeResponse, StrategyInfo } from "../types";
import { Card, Empty, ErrorBanner, Field, Sparkline, toast } from "../ui";

/** 容量测试的参与率扫描点（占该 bar 成交量比例）。 */
const CAPACITY_POINTS = [0.01, 0.02, 0.05, 0.1, 0.2];

/** `fast=3,5,8` 每行一个轴。 */
function parseAxes(text: string): [string, number[]][] {
  const axes: [string, number[]][] = [];
  for (const line of text.split("\n")) {
    const [name, values] = line.split("=");
    if (!name || !values) continue;
    const nums = values
      .split(",")
      .map((v) => Number(v.trim()))
      .filter((v) => Number.isFinite(v));
    if (nums.length > 0) axes.push([name.trim(), nums]);
  }
  return axes;
}

export default function OptimizePage({
  instruments,
  strategies,
}: {
  instruments: InstrumentSpec[];
  strategies: StrategyInfo[];
}) {
  const [form, setForm] = usePersistedState<BacktestFormState>("rt.opt.form", () =>
    defaultForm("rb", "1d", strategies),
  );
  const [axesText, setAxesText] = useState("fast=3,5,8,13\nslow=20,40,60");
  const [splitText, setSplitText] = useState("");
  const [mode, setMode] = useState<"grid" | "random" | "ga">("grid");
  const [result, setResult] = useState<OptimizeResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** 优化进度：后端按 120ms 节流推送。 */
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  // 容量测试：固定策略参数，扫描单 bar 成交量参与率。
  const [capacity, setCapacity] = useState<{ participation: number; result: BacktestResult }[]>(
    [],
  );
  const [capBusy, setCapBusy] = useState(false);

  // 订阅后端优化进度；离开页面时解除监听。
  useEffect(() => {
    let alive = true;
    let off: (() => void) | undefined;
    void onOptimizeProgress((p) => {
      if (alive) setProgress(p);
    }).then((fn) => {
      if (alive) off = fn;
      else fn();
    });
    return () => {
      alive = false;
      off?.();
    };
  }, []);

  // 切换内置策略时给出匹配的默认扫描轴，避免扫了不生效的参数。
  useEffect(() => {
    setAxesText(
      form.kind === "breakout"
        ? "entry=10,20,30\nexit=5,10,20"
        : "fast=3,5,8,13\nslow=20,40,60",
    );
  }, [form.kind]);

  const axes = parseAxes(axesText);
  const combos = axes.reduce((acc, [, vs]) => acc * vs.length, 1);
  const split = splitText.trim() === "" ? null : Number(splitText);
  const hasOos = !!result?.results[0]?.oos_metrics;

  /** 优化前的公共校验：基础参数 + 扫描轴 + 样本内比例。 */
  const check = (): string | null => {
    const reason = validateForm(form);
    if (reason) return reason;
    if (axes.length === 0) return "请至少配置一个扫描轴，例如 fast=3,5,8";
    if (split !== null && (!Number.isFinite(split) || split <= 0 || split >= 1)) {
      return "样本内比例须在 0 与 1 之间（如 0.7）";
    }
    return null;
  };

  const run = async () => {
    const reason = check();
    if (reason) {
      setError(reason);
      return;
    }
    setBusy(true);
    setError("");
    setProgress({ done: 0, total: combos });
    try {
      const r = await api.runOptimize({
        base: toRequest(form),
        grid: { axes },
        split,
        mode,
        ...(mode === "ga"
          ? { population_size: 32, generations: 10, crossover_rate: 0.8, mutation_rate: 0.1 }
          : {}),
      });
      setResult(r);
      toast(`扫描完成：${r.combos} 组`, "success");
    } catch (e) {
      setError(errorText(e));
      setResult(null);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  /** 请求取消当前优化：后端在下一个参数组合前中止。 */
  const cancelRun = async () => {
    try {
      await api.cancelOptimize();
    } catch {
      // 取消指令失败不影响正在等待的优化结果。
    }
  };

  const keys = result?.results[0] ? Object.keys(result.results[0].params) : [];

  const runCapacity = async () => {
    const reason = validateForm(form);
    if (reason) {
      setError(reason);
      return;
    }
    setCapBusy(true);
    setError("");
    setCapacity([]);
    try {
      const base = toRequest(form);
      const out: { participation: number; result: BacktestResult }[] = [];
      for (const participation of CAPACITY_POINTS) {
        const r = await api.runBacktest({ ...base, max_fill_participation: participation });
        out.push({ participation, result: r });
      }
      setCapacity(out);
      toast("容量测试完成", "success");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setCapBusy(false);
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>参数优化</h1>
          <p>
            网格并行扫描（rayon），按 卡玛 → 夏普 → 年化 排序；填写样本内比例可启用
            walk-forward 并用样本外表现排序。
          </p>
        </div>
        <div className="row gap">
          {busy && progress && (
            <span className="muted small">
              {progress.done}/{progress.total}
            </span>
          )}
          {busy && (
            <button className="ghost small-btn" onClick={() => void cancelRun()}>
              取消
            </button>
          )}
          <button
            className="primary"
            onClick={() => void run()}
            disabled={busy || axes.length === 0}
            aria-busy={busy}
          >
            {busy && <span className="btn-spinner" aria-hidden="true" />}
            {busy ? "扫描中…" : `扫描 ${combos} 组`}
          </button>
        </div>
      </div>

      {busy && progress && progress.total > 0 && (
        <div
          className="progress"
          role="progressbar"
          aria-label="参数优化进度"
          aria-valuemin={0}
          aria-valuemax={progress.total}
          aria-valuenow={progress.done}
        >
          <div
            className="progress-fill"
            style={{ width: `${Math.min(100, Math.round((progress.done / progress.total) * 100))}%` }}
          />
        </div>
      )}

      {error && <ErrorBanner message={error} onClose={() => setError("")} />}

      <div className="split">
        <Card
          title="参数"
          actions={
            <button
              className="ghost small-btn"
              disabled={busy}
              onClick={() => {
                setForm(defaultForm("rb", "1d", strategies));
                toast("已恢复默认参数");
              }}
            >
              恢复默认
            </button>
          }
        >
          <BacktestForm
            value={form}
            onChange={setForm}
            instruments={instruments}
            strategies={strategies}
            compact
          />
          <div className="hr" />
          <Field label="扫描轴" hint="每行 key=v1,v2,...">
            <textarea
              style={{ minHeight: "8.8rem" }}
              value={axesText}
              onChange={(e) => setAxesText(e.target.value)}
            />
          </Field>
          <Field label="样本内比例" hint="0.05~0.95，空则全样本">
            <input
              type="number"
              min={0.05}
              max={0.95}
              step={0.05}
              value={splitText}
              placeholder="0.7"
              onChange={(e) => setSplitText(e.target.value)}
            />
          </Field>
          <Field label="优化方式" hint="网格全扫 / 随机搜索 / 遗传算法">
            <select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
              <option value="grid">网格搜索</option>
              <option value="random">随机搜索</option>
              <option value="ga">遗传算法</option>
            </select>
          </Field>
          <p className="muted small" style={{ marginBottom: 0 }}>
            共 {axes.length} 个轴 / {combos} 组组合
            {split !== null && Number.isFinite(split) ? ` · walk-forward ${split}` : ""}
          </p>
        </Card>

        <Card
          title="扫描结果"
          subtitle={
            result ? `${result.combos} 组，耗时 ${result.elapsed_ms} ms` : "按综合评分降序"
          }
        >
          {!result ? (
            <Empty
              text="配置扫描轴后开始优化"
              action={
                <button
                  className="primary small-btn"
                  onClick={() => void run()}
                  disabled={busy || axes.length === 0}
                >
                  {busy ? "扫描中…" : `扫描 ${combos} 组`}
                </button>
              }
            />
          ) : result.results.length === 0 ? (
            <Empty text="全部组合都失败了，请检查数据与参数" />
          ) : (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    {keys.map((k) => (
                      <th key={k}>{k}</th>
                    ))}
                    <th>样本内收益</th>
                    <th>回撤</th>
                    <th>夏普</th>
                    <th>卡玛</th>
                    {hasOos && <th>样本外收益</th>}
                    {hasOos && <th>样本外回撤</th>}
                    {hasOos && <th>样本外卡玛</th>}
                    <th>期末权益</th>
                    <th>笔数</th>
                  </tr>
                </thead>
                <tbody>
                  {result.results.slice(0, 60).map((r, i) => (
                    <tr key={i}>
                      <td>{i + 1}</td>
                      {keys.map((k) => (
                        <td key={k} className="mono">
                          {num(r.params[k], 0)}
                        </td>
                      ))}
                      <td className={r.metrics.total_return_pct >= 0 ? "up" : "down"}>
                        {pct(r.metrics.total_return_pct)}
                      </td>
                      <td className="down">{pct(r.metrics.max_drawdown_pct)}</td>
                      <td>{num(r.metrics.sharpe)}</td>
                      <td>{num(r.metrics.calmar)}</td>
                      {hasOos && (
                        <td
                          className={
                            (r.oos_metrics?.total_return_pct ?? 0) >= 0 ? "up" : "down"
                          }
                        >
                          {pct(r.oos_metrics?.total_return_pct ?? null)}
                        </td>
                      )}
                      {hasOos && (
                        <td className="down">{pct(r.oos_metrics?.max_drawdown_pct ?? null)}</td>
                      )}
                      {hasOos && <td>{num(r.oos_metrics?.calmar ?? null)}</td>}
                      <td>{yuan(r.metrics.final_equity)}</td>
                      <td>{r.metrics.trade_count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <Card
        title="容量测试"
        subtitle="固定策略参数，扫描单根 bar 的最大成交参与率；参与率越低越接近真实容量约束"
        actions={
          <button className="ghost" disabled={capBusy || busy} onClick={() => void runCapacity()}>
            {capBusy ? "测试中…" : "开始容量测试"}
          </button>
        }
      >
        {capacity.length === 0 ? (
          <Empty text="点击「开始容量测试」按参与率 1% / 2% / 5% / 10% / 20% 各跑一次回测" />
        ) : (
          <>
            <Sparkline values={capacity.map((c) => c.result.metrics.total_return_pct)} />
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>参与率</th>
                    <th>总收益</th>
                    <th>最大回撤</th>
                    <th>夏普</th>
                    <th>期末权益</th>
                    <th>成交笔数</th>
                  </tr>
                </thead>
                <tbody>
                  {capacity.map(({ participation, result: r }) => (
                    <tr key={participation}>
                      <td className="mono">{Math.round(participation * 100)}%</td>
                      <td className={r.metrics.total_return_pct >= 0 ? "up" : "down"}>
                        {pct(r.metrics.total_return_pct)}
                      </td>
                      <td className="down">{pct(r.metrics.max_drawdown_pct)}</td>
                      <td>{num(r.metrics.sharpe)}</td>
                      <td>{yuan(r.metrics.final_equity)}</td>
                      <td>{r.metrics.trade_count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted small">
              曲线随参与率提高应单调上升；若某点成交量数据缺失（成交笔数明显偏少），结果会失真，请先补齐数据。
            </p>
          </>
        )}
      </Card>
    </>
  );
}
