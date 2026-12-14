import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { errorText } from "../format";
import type { StrategyInfo } from "../types";
import { Card, Empty, ErrorBanner, Field, toast } from "../ui";

const TEMPLATE = `// 新策略：params 可在回测/优化时被外部覆盖
let params = #{ instrument: "rb", fast: 5, slow: 20, lots: 1 };

fn on_init(ctx) {
    subscribe(ctx, params.instrument);
    log(ctx, "策略已启动");
}

fn on_bar(ctx, bar) {
    let fast = param(ctx, "fast").to_int();
    let slow = param(ctx, "slow").to_int();
    let lots = param(ctx, "lots").to_int();
    if fast <= 0 || slow <= fast {
        return;
    }
    let closes = close_series(ctx, slow + 1);
    if closes.len() < slow + 1 {
        return;
    }
    let fast_ma = ind_sma(closes, fast);
    let slow_ma = ind_sma(closes, slow);
    if fast_ma != fast_ma || slow_ma != slow_ma {
        return; // NaN：数据不足
    }
    let pos = position(ctx, params.instrument);
    if fast_ma > slow_ma && pos.long == 0 {
        buy(ctx, params.instrument, lots);
    } else if fast_ma < slow_ma && pos.long > 0 {
        sell_close(ctx, params.instrument, pos.long);
    }
}
`;

export default function StrategyPage() {
  const [list, setList] = useState<StrategyInfo[]>([]);
  const [name, setName] = useState("");
  const [source, setSource] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    try {
      const items = await api.listStrategies();
      setList(items);
      if (!name && items.length > 0) {
        setName(items[0].name);
        setSource(await api.readStrategy(items[0].name));
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, [name]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const open = async (target: string) => {
    setError("");
    try {
      setName(target);
      setSource(await api.readStrategy(target));
    } catch (e) {
      setError(errorText(e));
    }
  };

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await api.saveStrategy(name.trim(), source);
      toast(`已保存 ${name.trim()}.rhai（编译通过）`, "success");
      await refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>策略</h1>
          <p>Rhai 脚本：保存前先编译，语法错误不会写进磁盘。</p>
        </div>
        <div className="row gap">
          <button
            className="ghost"
            onClick={() => {
              setName("");
              setSource(TEMPLATE);
              setError("");
            }}
          >
            新建
          </button>
          <button
            className="primary"
            onClick={() => void save()}
            disabled={busy || !name.trim()}
            aria-busy={busy}
          >
            {busy && <span className="btn-spinner" aria-hidden="true" />}
            {busy ? "保存中…" : "保存"}
          </button>
        </div>
      </div>

      {error && <ErrorBanner message={error} onClose={() => setError("")} />}

      <div className="split">
        <Card title="脚本列表">
          {loading ? (
            <p className="muted small" style={{ margin: 0 }}>
              加载中…
            </p>
          ) : list.length === 0 ? (
            <Empty text="strategies/ 下还没有 .rhai 文件" />
          ) : (
            <div className="list-nav">
              {list.map((s) => (
                <button
                  key={s.name}
                  className={s.name === name ? "active" : ""}
                  aria-current={s.name === name}
                  onClick={() => void open(s.name)}
                >
                  <span className="list-name">{s.name}</span>
                  <span className="list-meta mono">{s.bytes} B</span>
                </button>
              ))}
            </div>
          )}
        </Card>

        <Card
          title={name ? `${name}.rhai` : "未命名脚本"}
          subtitle="可用函数：on_bar/on_tick/buy/sell/ind_sma/ind_atr/position/account…"
        >
          <div className="grid">
            <Field label="文件名" hint="不带 .rhai">
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="my_strategy" />
            </Field>
            <textarea
              value={source}
              onChange={(e) => setSource(e.target.value)}
              spellCheck={false}
              aria-label="策略源码"
            />
          </div>
        </Card>
      </div>
    </>
  );
}
