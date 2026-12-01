import { useState } from "react";
import { api } from "../api";
import {
  BacktestForm,
  defaultForm,
  toRequest,
  type BacktestFormState,
} from "../BacktestForm";
import { BacktestResultView } from "../components/BacktestResultView";
import { errorText } from "../format";
import type { BacktestResult, InstrumentSpec, StrategyInfo } from "../types";
import { Card, Empty, ErrorBanner } from "../ui";

export default function BacktestPage({
  instruments,
  strategies,
}: {
  instruments: InstrumentSpec[];
  strategies: StrategyInfo[];
}) {
  const [form, setForm] = useState<BacktestFormState>(() =>
    defaultForm("rb", "1d", strategies),
  );
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [reportPath, setReportPath] = useState("");
  const [error, setError] = useState("");

  const run = async () => {
    setBusy(true);
    setError("");
    try {
      setResult(await api.runBacktest(toRequest(form)));
    } catch (e) {
      setError(errorText(e));
      setResult(null);
    } finally {
      setBusy(false);
    }
  };

  const exportReport = async () => {
    setExporting(true);
    setError("");
    try {
      setReportPath(await api.exportReport(toRequest(form)));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setExporting(false);
    }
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
        <Card title="参数">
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
              <Empty text="设置参数后点击「开始回测」" />
            </Card>
          ) : (
            <BacktestResultView result={result} />
          )}
        </div>
      </div>
    </>
  );
}
