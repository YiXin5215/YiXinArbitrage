import { useState } from "react";
import { api } from "../api";
import {
  BacktestForm,
  defaultForm,
  toRequest,
  validateForm,
  type BacktestFormState,
} from "../BacktestForm";
import { BacktestResultView } from "../components/BacktestResultView";
import { errorText } from "../format";
import { usePersistedState } from "../hooks/usePersistedState";
import type { BacktestResult, InstrumentSpec, StrategyInfo } from "../types";
import { Card, Empty, ErrorBanner, toast } from "../ui";

export default function BacktestPage({
  instruments,
  strategies,
}: {
  instruments: InstrumentSpec[];
  strategies: StrategyInfo[];
}) {
  // 表单参数记忆：重开应用仍保留上次的合约/周期/资金设置。
  const [form, setForm] = usePersistedState<BacktestFormState>("rt.bt.form", () =>
    defaultForm("rb", "1d", strategies),
  );
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [reportPath, setReportPath] = useState("");
  const [error, setError] = useState("");

  const run = async () => {
    const reason = validateForm(form);
    if (reason) {
      setError(reason);
      return;
    }
    setBusy(true);
    setError("");
    try {
      setResult(await api.runBacktest(toRequest(form)));
      toast("回测完成", "success");
    } catch (e) {
      setError(errorText(e));
      setResult(null);
    } finally {
      setBusy(false);
    }
  };

  const exportReport = async () => {
    const reason = validateForm(form);
    if (reason) {
      setError(reason);
      return;
    }
    setExporting(true);
    setError("");
    try {
      setReportPath(await api.exportReport(toRequest(form)));
      toast("HTML 报告已生成", "success");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setExporting(false);
    }
  };

  const reset = () => {
    setForm(defaultForm("rb", "1d", strategies));
    setError("");
    toast("已恢复默认参数");
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>回测</h1>
          <p>T 根收盘出信号，T+1 开盘成交；含滑点、手续费、平今费率与涨跌停钳制。</p>
        </div>
        <div className="row gap">
          {result && (
            <button className="ghost" onClick={() => void exportReport()} disabled={exporting}>
              {exporting ? "生成中…" : "导出 HTML 报告"}
            </button>
          )}
          <button className="primary" onClick={() => void run()} disabled={busy}>
            {busy ? "运行中…" : "开始回测"}
          </button>
        </div>
      </div>

      {error && <ErrorBanner message={error} onClose={() => setError("")} />}
      {reportPath && (
        <div className="banner">
          <span>报告已生成：{reportPath}</span>
          <button className="link" onClick={() => setReportPath("")}>
            关闭
          </button>
        </div>
      )}

      <div className="split">
        <Card
          title="参数"
          actions={
            <button className="ghost small-btn" onClick={reset} disabled={busy}>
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
        </Card>

        <div>
          {!result ? (
            <Card title="结果">
              <Empty
                text="设置参数后开始回测"
                action={
                  <button className="primary small-btn" onClick={() => void run()} disabled={busy}>
                    {busy ? "运行中…" : "开始回测"}
                  </button>
                }
              />
            </Card>
          ) : (
            <BacktestResultView result={result} />
          )}
        </div>
      </div>
    </>
  );
}
