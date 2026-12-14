import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, onMdBar, onMdStatus, onMdTick } from "../api";
import { errorText } from "../format";
import type { InstrumentSpec, MarketQuote, MarketView, MdBar, MdTick } from "../types";
import type { TapeTick } from "../components/Trading";
import type { WatchRow } from "../components/Watchlist";
import { useDataRevision } from "./useDataRevision";
import {
  HIDDEN_KEY,
  WATCH_KEY,
  isOptionCode,
  loadList,
  loadSelection,
  productOf,
  saveList,
  saveSelection,
  type MarketSelection,
} from "../watchlist";

export interface FocusRequest {
  code: string;
  nonce: number;
}

const periodList = (quotes: MarketQuote[], instrument: string): string[] => {
  const out: string[] = [];
  for (const q of quotes) {
    if (q.instrument === instrument && !out.includes(q.period)) out.push(q.period);
  }
  return out;
};

/** 把一条实时 tick 合并进行情视图：更新尾根 K 线与当日汇总。 */
function applyTick(v: MarketView | null, t: MdTick, tickSize: number): MarketView {
  if (!v) {
    return {
      instrument: t.instrument,
      name: "",
      period: "1d",
      tick_size: tickSize,
      bars: [],
      last: t.last,
      prev_close: t.pre_close,
      change: t.change,
      change_pct: t.change_pct,
      open: t.open,
      high: t.high,
      low: t.low,
      volume: t.volume,
      open_interest: t.open_interest,
    };
  }
  const bars = v.period === "1m" ? v.bars : [...v.bars];
  const last = bars[bars.length - 1];
  // 1 分钟线由后端合成后通过 md-bar 精确写入；这里不再用 tick 粗改尾根，
  // 否则跨分钟的第一笔会把上一根的收盘价改错。
  if (last && v.period !== "1m") {
    bars[bars.length - 1] = {
      ...last,
      close: t.last,
      high: Math.max(last.high, t.last),
      low: Math.min(last.low, t.last),
      open_interest: t.open_interest,
    };
  }
  return {
    ...v,
    bars,
    last: t.last,
    change: t.change,
    change_pct: t.change_pct,
    high: v.high === null ? t.high : Math.max(v.high, t.high),
    low: v.low === null ? t.low : Math.min(v.low, t.low),
    volume: t.volume,
    open_interest: t.open_interest,
  };
}

/**
 * 行情数据层：自选、报价、K 线、CTP 实时推送与订阅状态。
 * 行情页与交易台共用，避免两处维护同一套订阅/恢复逻辑。
 *
 * `account` 为全局行情源（右上角选择），行情与交易共用；undefined 表示仅本地数据。
 */
export function useMarketFeed({
  account,
  instruments,
  focus,
}: {
  account?: string;
  instruments: InstrumentSpec[];
  focus?: FocusRequest | null;
}) {
  const [quotes, setQuotes] = useState<MarketQuote[]>([]);
  const [custom, setCustom] = useState<string[]>(() => loadList(WATCH_KEY));
  const [hidden, setHidden] = useState<string[]>(() => loadList(HIDDEN_KEY));
  const [selected, setSelected] = useState<MarketSelection | null>(() => loadSelection());
  // 期权合约数量大，只在自选/当前选中出现时按需拉取规格。
  const [extraSpecs, setExtraSpecs] = useState<InstrumentSpec[]>([]);
  const [view, setView] = useState<MarketView | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [live, setLive] = useState(false);
  const [liveMsg, setLiveMsg] = useState("");
  /** 行情健康度：延迟（ms）、距上一条 tick 的秒数、交易时段内是否断流。 */
  const [mdLatencyMs, setMdLatencyMs] = useState<number | null>(null);
  const [mdTickAgeSecs, setMdTickAgeSecs] = useState<number | null>(null);
  const [mdStale, setMdStale] = useState(false);
  const [depth, setDepth] = useState<MdTick | null>(null);
  const [ticks, setTicks] = useState<TapeTick[]>([]);
  /** 各合约最近一条实时行情（含买卖盘）：套利页等按腿取价的页面直接读取。 */
  const [latestTicks, setLatestTicks] = useState<Record<string, MdTick>>({});
  const [updatedAt, setUpdatedAt] = useState("");

  const selectedRef = useRef<string | null>(selected?.instrument ?? null);
  selectedRef.current = selected?.instrument ?? null;
  /** 每个合约最近一条实时 tick：重新拉取历史 K 线后用它覆盖磁盘旧价。 */
  const tickRef = useRef(new Map<string, MdTick>());
  /** 页面按需关注的合约（如套利两腿）：只影响订阅，不写入自选列表。 */
  const requestedRef = useRef(new Set<string>());
  const startedRef = useRef(new Set<string>());
  const retryRef = useRef(new Map<string, number>());
  /** 全局数据修订号：数据管理页写入成功后自动刷新报价与当前图表。 */
  const dataRevision = useDataRevision();

  useEffect(() => saveList(WATCH_KEY, custom), [custom]);
  useEffect(() => saveList(HIDDEN_KEY, hidden), [hidden]);
  useEffect(() => saveSelection(selected), [selected]);

  // 旧版本在本地存储里存的是裸合约代码（`rb2601`）；统一标识后一次性改写成规范
  // 形态（`SHFE.rb2601`），否则会和行情返回的规范标识并存，自选里出现重复行。
  const migratedRef = useRef(false);
  useEffect(() => {
    if (migratedRef.current) return;
    migratedRef.current = true;
    const normalize = (list: string[]) =>
      Promise.all(list.map((v) => api.normalizeInstrument(v).catch(() => v))).then((fixed) => [
        ...new Set(fixed),
      ]);
    void Promise.all([normalize(custom), normalize(hidden)]).then(([c, h]) => {
      setCustom(c);
      setHidden(h);
    });
    if (selected) {
      void api
        .normalizeInstrument(selected.instrument)
        .then((instrument) => setSelected((prev) => (prev ? { ...prev, instrument } : prev)))
        .catch(() => undefined);
    }
  }, []);

  const allSpecs = useMemo(
    () => (extraSpecs.length ? [...instruments, ...extraSpecs] : instruments),
    [instruments, extraSpecs],
  );

  // 规格按 id 建索引：allSpecs 可能含上千条期权合约，持仓表每行多次查询不能走线性查找。
  const specById = useMemo(() => {
    const m = new Map<string, InstrumentSpec>();
    for (const s of allSpecs) m.set(s.id, s);
    return m;
  }, [allSpecs]);

  const missingOptionIds = useMemo(() => {
    const known = new Set(instruments.map((s) => s.id));
    const ids = new Set<string>();
    for (const id of custom) {
      if (isOptionCode(id) && !known.has(id)) ids.add(id);
    }
    if (selected && isOptionCode(selected.instrument) && !known.has(selected.instrument)) {
      ids.add(selected.instrument);
    }
    return [...ids];
  }, [custom, selected, instruments]);

  useEffect(() => {
    if (missingOptionIds.length === 0) return;
    let alive = true;
    void Promise.all(missingOptionIds.map((id) => api.instrumentSpec(id)))
      .then((list) => {
        if (!alive) return;
        setExtraSpecs((prev) => {
          const have = new Set(prev.map((s) => s.id));
          return [
            ...prev,
            ...list.filter((s): s is InstrumentSpec => !!s && !have.has(s.id)),
          ];
        });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [missingOptionIds]);

  const specOf = useCallback(
    (id: string) => {
      const exact = specById.get(id);
      if (exact) return exact;
      // 期权只做精确匹配，避免未导入时误用同品种期货规格。
      if (isOptionCode(id)) return undefined;
      return allSpecs.find((s) => s.id === productOf(id));
    },
    [specById, allSpecs],
  );
  const tickSizeOf = useCallback((id: string) => specOf(id)?.tick_size, [specOf]);

  /** 自选列表：一个合约只留一行，优先用日线报价；手动添加的即使没有本地行情也保留。
   * 未变化的行复用上一轮 row 对象，配合 WatchRowView 的 memo，tick 只重渲染命中的行。 */
  const prevRowsRef = useRef(new Map<string, WatchRow>());
  const watchRows = useMemo<WatchRow[]>(() => {
    const map = new Map<string, MarketQuote>();
    for (const q of quotes) {
      const prev = map.get(q.instrument);
      if (!prev || q.period === "1d") map.set(q.instrument, q);
    }
    const codes = new Set([...map.keys(), ...custom]);
    for (const code of hidden) codes.delete(code);
    const cached = prevRowsRef.current;
    const rows = [...codes]
      .sort((a, b) => a.localeCompare(b))
      .map((instrument) => {
        const quote = map.get(instrument) ?? null;
        const old = cached.get(instrument);
        if (old && old.quote === quote) return old;
        return { instrument, quote };
      });
    prevRowsRef.current = new Map(rows.map((r) => [r.instrument, r]));
    return rows;
  }, [quotes, custom, hidden]);

  const refreshOverview = useCallback(async () => {
    try {
      const list = await api.marketOverview();
      setQuotes(list);
      setSelected((cur) => {
        if (!cur || hidden.includes(cur.instrument)) {
          const visible = list.filter((q) => !hidden.includes(q.instrument));
          const first = visible.find((q) => q.period === "1d") ?? visible[0];
          if (first) return { instrument: first.instrument, period: first.period };
          const code = custom.find((c) => !hidden.includes(c));
          return code ? { instrument: code, period: "1d" } : null;
        }
        const available = list.filter((q) => q.instrument === cur.instrument);
        if (available.length === 0) {
          // 已订阅但尚未落库的自选合约：保留选择，等待推送建图。
          return custom.includes(cur.instrument) ? cur : null;
        }
        if (available.some((q) => q.period === cur.period)) return cur;
        const fallback = available.find((q) => q.period === "1d") ?? available[0];
        return { instrument: cur.instrument, period: fallback.period };
      });
      setError("");
      setUpdatedAt(
        new Date().toLocaleTimeString("zh-CN", {
          hour12: false,
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }),
      );
    } catch (e) {
      setError(errorText(e));
    }
  }, [custom, hidden]);

  const loadMarket = useCallback(
    async (instrument: string, period: string) => {
      setLoading(true);
      try {
        const data = await api.getMarket(instrument, period);
        // 推送期间重新拉历史时，磁盘里的尾根收盘价可能是旧的，
        // 用最近一条 tick 覆盖，避免价格先回退再被下一笔 tick 拉回。
        const tick = tickRef.current.get(instrument);
        setView(tick ? applyTick(data, tick, tickSizeOf(instrument) ?? data.tick_size) : data);
        setError("");
      } catch (e) {
        setView(null);
        setError(errorText(e));
      } finally {
        setLoading(false);
      }
    },
    [tickSizeOf],
  );

  const pick = useCallback(
    (instrument: string) => {
      const periods = periodList(quotes, instrument);
      const period = periods.includes("1d") ? "1d" : (periods[0] ?? "1d");
      setSelected({ instrument, period });
      setDepth(null);
      setTicks([]);
      // 推送中切换合约：复用已启动的行情网关动态追加订阅。
      if (live) {
        void api.mdSubscribe(instrument, account || undefined).catch((e) => setError(errorText(e)));
      }
    },
    [quotes, live, account],
  );

  const focusInstrument = useCallback(
    async (raw: string) => {
      try {
        const code = await api.normalizeInstrument(raw);
        setCustom((prev) => (prev.includes(code) ? prev : [...prev, code]));
        setHidden((prev) => prev.filter((v) => v !== code));
        const periods = periodList(quotes, code);
        const period = periods.includes("1d") ? "1d" : (periods[0] ?? "1d");
        setSelected({ instrument: code, period });
        setDepth(null);
        setTicks([]);
        setError("");
        if (live) {
          await api.mdSubscribe(code, account || undefined);
        }
      } catch (e) {
        setError(errorText(e));
      }
    },
    [quotes, live, account],
  );

  const startLive = useCallback(
    async (instrument: string) => {
      try {
        setLiveMsg("连接中…");
        await api.mdStart(instrument, account || undefined);
      } catch (e) {
        setLive(false);
        setLiveMsg("");
        setError(errorText(e));
      }
    },
    [account],
  );

  const toggleLive = useCallback(async () => {
    if (live) {
      await api.mdStop().catch(() => undefined);
      setLive(false);
      setLiveMsg("已停止推送");
      return;
    }
    if (selected) await startLive(selected.instrument);
  }, [live, selected, startLive]);

  /**
   * 按需订阅一组合约（不改自选）：网关未启动时顺带拉起，已启动则动态追加。
   * 并发首次订阅时后端只允许一个请求拉起网关，其余会返回「行情正在推送」，
   * 失败必须退避重试，否则那条腿会永久没有行情。
   */
  const ensureRef = useRef<(codes: string[]) => void>(() => {});
  const ensureSubscribed = useCallback(
    (codes: string[]) => {
      for (const code of codes) {
        const id = code.trim();
        if (!id || startedRef.current.has(id)) continue;
        requestedRef.current.add(id);
        startedRef.current.add(id);
        void api.mdSubscribe(id, account || undefined).catch((e) => {
          startedRef.current.delete(id);
          const tries = (retryRef.current.get(id) ?? 0) + 1;
          retryRef.current.set(id, tries);
          if (tries > 3) {
            setError(errorText(e));
            return;
          }
          // 退避重试：第二次起网关已就绪，会走动态追加而不是再次抢启动。
          window.setTimeout(() => ensureRef.current([id]), 400 * tries);
        });
      }
    },
    [account],
  );
  ensureRef.current = ensureSubscribed;

  /** 添加自选 = 立即订阅（未连接时按当前行情环境启动网关）。 */
  const addWatch = useCallback(
    async (raw: string) => {
      const code = raw.trim();
      if (!code) return;
      try {
        const normalized = await api.normalizeInstrument(code);
        setCustom((prev) => (prev.includes(normalized) ? prev : [...prev, normalized]));
        setHidden((prev) => prev.filter((v) => v !== normalized));
        setError("");
        setSelected({ instrument: normalized, period: "1d" });
        if (account) {
          try {
            await api.mdSubscribe(normalized, account);
          } catch (e) {
            setError(errorText(e));
          }
        }
      } catch (e) {
        setError(errorText(e));
      }
    },
    [account],
  );

  /** 删除自选 = 取消订阅；本地数据集合约同时隐藏，避免再次自动出现。 */
  const removeWatch = useCallback(
    (code: string) => {
      setCustom((prev) => prev.filter((v) => v !== code));
      if (quotes.some((q) => q.instrument === code)) {
        setHidden((h) => (h.includes(code) ? h : [...h, code]));
      }
      void api.mdUnsubscribe(code).catch((e) => setError(errorText(e)));
      if (selected?.instrument === code) {
        setSelected(null);
        setDepth(null);
        setTicks([]);
      }
    },
    [quotes, selected],
  );

  // 首次进入与 focus 请求跨页跳转时的合约定位。
  useEffect(() => {
    void refreshOverview();
  }, [refreshOverview]);

  // 数据被导入/删除/更新后（含在其它页面操作），报价与当前图表自动刷新。
  const seenRevision = useRef(0);
  useEffect(() => {
    if (dataRevision === 0 || dataRevision === seenRevision.current) return;
    seenRevision.current = dataRevision;
    void refreshOverview();
    if (selected) void loadMarket(selected.instrument, selected.period);
  }, [dataRevision, selected, refreshOverview, loadMarket]);

  const quoteCount = quotes.length;

  useEffect(() => {
    if (!selected) {
      setView(null);
      return;
    }
    // 订阅了但还没落库时先保持空图，收到 tick 后会由推送直接构建视图。
    if (periodList(quotes, selected.instrument).length === 0) {
      setView(null);
      return;
    }
    void loadMarket(selected.instrument, selected.period);
    // quotes 只关心数据集数量变化，避免每个 tick 都重新拉 K 线。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, loadMarket, quoteCount]);

  const focusNonce = useRef<number>(-1);
  useEffect(() => {
    if (!focus || focus.nonce === focusNonce.current) return;
    focusNonce.current = focus.nonce;
    void focusInstrument(focus.code);
  }, [focus, focusInstrument]);

  const customRef = useRef(custom);
  customRef.current = custom;

  // 右上角切换行情源后重建行情网关：先停旧连接，再按新账户重新订阅自选。
  const prevAccount = useRef(account);
  useEffect(() => {
    if (prevAccount.current === account) return;
    prevAccount.current = account;
    void (async () => {
      await api.mdStop().catch(() => undefined);
      // 换账户后旧网关的 tick 不再代表当前行情，清空缓存避免价格串台。
      tickRef.current.clear();
      setLatestTicks({});
      startedRef.current.clear();
      retryRef.current.clear();
      setLive(false);
      setLiveMsg("");
      if (!account) return;
      // 自选 + 页面按需关注（如套利两腿）一并恢复订阅。
      for (const code of [...customRef.current, ...requestedRef.current]) {
        try {
          await api.mdSubscribe(code, account);
        } catch (e) {
          setError(errorText(e));
        }
      }
    })();
  }, [account]);

  // 上次保存的自选合约在启动后自动恢复订阅（仅本地数据模式不连接 CTP）。
  const restoredRef = useRef(false);
  useEffect(() => {
    if (restoredRef.current || !account || custom.length === 0) return;
    restoredRef.current = true;
    void (async () => {
      for (const code of custom) {
        try {
          await api.mdSubscribe(code, account);
        } catch (e) {
          setError(errorText(e));
        }
      }
    })();
  }, [account, custom]);

  // CTP 行情推送：更新盘口、成交明细，并把最新价写回最后一根 K 线。
  // 高频 tick 每秒可达数十条，逐条 setState 会让整页反复重渲染；
  // 这里按帧合并——同一帧内同一合约只保留最后一条，整帧只刷新一次。
  useEffect(() => {
    const pending = new Map<string, MdTick>();
    let pendingTape: MdTick[] = [];
    let frame: number | null = null;

    const flush = () => {
      frame = null;
      if (pending.size === 0 && pendingTape.length === 0) return;
      const batch = pending;
      const tapeBatch = pendingTape;
      pending.clear();
      pendingTape = [];

      // 各合约最近一条行情：套利页等按腿取价。
      setLatestTicks((prev) => {
        let next = prev;
        for (const [inst, t] of batch) {
          if (next[inst] === t) continue;
          if (next === prev) next = { ...prev };
          next[inst] = t;
        }
        return next;
      });

      // 概览报价：同一合约在概览里有多条周期报价（1m/5m/…/1d），自选表读的是 1d 那条，
      // 因此要更新该合约的全部周期条目；值未变的条目保持原对象，整组无变化时返回原数组。
      setQuotes((prev) => {
        let changed = false;
        const next = prev.map((q) => {
          const t = batch.get(q.instrument);
          if (!t) return q;
          if (
            q.last === t.last &&
            q.change_pct === t.change_pct &&
            q.volume === t.volume &&
            q.open_interest === t.open_interest
          ) {
            return q;
          }
          changed = true;
          return {
            ...q,
            last: t.last,
            change_pct: t.change_pct,
            volume: t.volume,
            open_interest: t.open_interest,
          };
        });
        // 概览里还没有的合约补一条 1d 报价，避免自选表看不到新订阅的价格。
        const known = new Set(prev.map((q) => q.instrument));
        const appended: MarketQuote[] = [];
        for (const [inst, t] of batch) {
          if (known.has(inst)) continue;
          appended.push({
            instrument: inst,
            period: "1d",
            last: t.last,
            change_pct: t.change_pct,
            volume: t.volume,
            open_interest: t.open_interest,
          });
        }
        if (appended.length) return [...next, ...appended];
        return changed ? next : prev;
      });

      const sel = selectedRef.current;
      if (!sel) return;
      const latest = batch.get(sel);
      if (latest) {
        setDepth(latest);
        setView((v) =>
          v && v.instrument !== sel
            ? v
            : applyTick(v, latest, tickSizeOf(sel) ?? v?.tick_size ?? 0),
        );
      }
      if (tapeBatch.length) {
        setTicks((prev) => {
          let next = prev;
          let head = prev[0]?.price;
          for (const t of tapeBatch) {
            const dir = head === undefined || head === t.last ? 0 : t.last > head ? 1 : -1;
            next = [{ dt: t.dt, price: t.last, volume: t.volume, dir }, ...next].slice(0, 50);
            head = t.last;
          }
          return next;
        });
      }
    };

    const unTick = onMdTick((t) => {
      // tickRef 立即写入：重新拉历史时用它覆盖磁盘旧价，不必等下一帧。
      tickRef.current.set(t.instrument, t);
      pending.set(t.instrument, t);
      if (t.instrument === selectedRef.current) pendingTape.push(t);
      if (frame === null) frame = window.requestAnimationFrame(flush);
    });
    const unStatus = onMdStatus((status) => {
      // 网关被别处停掉（停止推送/切换行情源）后清空订阅记录，下次交互能自愈重订。
      if (!status.running) startedRef.current.clear();
      setLive(status.running);
      setLiveMsg(status.message);
      setMdLatencyMs(status.latency_ms ?? null);
      setMdTickAgeSecs(status.tick_age_secs ?? null);
      setMdStale(status.stale ?? false);
    });
    // 后端由 tick 合成的 1 分钟 K 线：同分钟覆盖尾根，跨分钟追加新根。
    const unBar = onMdBar((bar: MdBar) => {
      setView((v) => {
        if (!v || v.instrument !== bar.instrument || v.period !== "1m") return v;
        const bars = [...v.bars];
        const last = bars[bars.length - 1];
        const next = {
          dt: bar.dt,
          open: bar.open,
          high: bar.high,
          low: bar.low,
          close: bar.close,
          volume: bar.volume,
          open_interest: bar.open_interest,
        };
        if (last && last.dt === bar.dt) {
          bars[bars.length - 1] = next;
        } else if (!last || last.dt < bar.dt) {
          bars.push(next);
          if (bars.length > 2000) bars.splice(0, bars.length - 2000);
        } else {
          return v;
        }
        return { ...v, bars };
      });
    });
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      void unTick.then((off) => off());
      void unStatus.then((off) => off());
      void unBar.then((off) => off());
    };
  }, [tickSizeOf]);

  const periods = useMemo(
    () => (selected ? periodList(quotes, selected.instrument) : []),
    [quotes, selected],
  );

  return {
    quotes,
    custom,
    hidden,
    selected,
    setSelected,
    view,
    loading,
    error,
    setError,
    live,
    liveMsg,
    mdLatencyMs,
    mdTickAgeSecs,
    mdStale,
    depth,
    ticks,
    latestTicks,
    watchRows,
    periods,
    updatedAt,
    specOf,
    tickSizeOf,
    refreshOverview,
    loadMarket,
    pick,
    ensureSubscribed,
    addWatch,
    removeWatch,
    toggleLive,
    focusInstrument,
  };
}

/** 全局共享的行情数据层：在 App 顶层实例化，切换页面不丢失实时状态。 */
export type MarketFeed = ReturnType<typeof useMarketFeed>;
