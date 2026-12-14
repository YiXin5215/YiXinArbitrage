import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { MarketBar } from "../types";
import { Empty } from "../ui";
import { priceDigits } from "../watchlist";
import {
  DEFAULT_INDICATOR_PARAMS,
  atr,
  bollinger,
  cloneIndicatorParams,
  donchian,
  ema,
  kdj,
  loadIndicatorSettings,
  macd,
  rsi,
  saveIndicatorSettings,
  sma,
  supportResistance,
  type IndicatorParams,
  type MainOverlay,
  type SRLevel,
  type Series,
  type SubIndicator,
} from "../indicators";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 主图叠加指标文案。 */
const OVERLAY_TEXT: Record<MainOverlay, string> = {
  ma: "MA",
  ema: "EMA",
  boll: "BOLL",
  channel: "通道",
  sr: "支撑阻力",
};

/** 副图指标文案。 */
const SUB_TEXT: Record<SubIndicator, string> = {
  none: "无副图",
  macd: "MACD",
  kdj: "KDJ",
  rsi: "RSI",
  atr: "ATR",
};

/** 主图线条配色：与主题变量互补，深浅色下都可辨识。 */
const MA_COLORS = [
  "var(--ma5)",
  "var(--ma20)",
  "var(--ma60)",
  "var(--ma-ext1)",
  "var(--ma-ext2)",
  "var(--ma-ext3)",
];
const EMA_COLORS = ["var(--ema1)", "var(--ema2)"];
const BOLL_COLOR = "var(--boll)";
const CHANNEL_COLOR = "var(--channel)";

const shortDt = (dt: string) => (dt.length > 10 ? dt.slice(5, 16) : dt.slice(5));

/** 顶部指标控制条高度（像素），画布高度需让出这一段。 */
const CHROME_H = 32;

const finite = (v: number | null | undefined): v is number =>
  typeof v === "number" && Number.isFinite(v);

/** 副图序列的带标签联合，避免在渲染分支里做字符串嗅探。 */
type SubSeries =
  | { kind: "macd"; dif: Series; dea: Series; hist: Series }
  | { kind: "kdj"; k: Series; d: Series; j: Series }
  | { kind: "rsi"; rsi: Series }
  | { kind: "atr"; atr: Series }
  | null;

/* ========================= Canvas 通用工具 ========================= */

/**
 * 主题色板：Canvas 无法直接使用 CSS 的 var()，这里把变量解析成实际颜色。
 * 每次静态层重绘时重新读取，主题切换（<html data-theme>）由外部触发重绘。
 */
interface Palette {
  up: string;
  down: string;
  line: string;
  lineStrong: string;
  muted: string;
  text: string;
  crosshair: string;
  hoverFill: string;
  panel3: string;
  ma: string[];
  ema: string[];
  boll: string;
  channel: string;
  kdj: string[];
  sub: string;
  warn: string;
  fontAxis: string;
  fontTip: string;
  fontTag: string;
}

/** 深色主题兜底值：仅在组件尚未挂载时使用。 */
const FALLBACK_PALETTE: Palette = {
  up: "#f04438",
  down: "#12b886",
  line: "#1b2839",
  lineStrong: "#2a3d55",
  muted: "#7f93aa",
  text: "#e7eef8",
  crosshair: "#8fa6bf",
  hoverFill: "rgba(79, 156, 255, 0.055)",
  panel3: "#182536",
  ma: ["#e9b949", "#b07cf5", "#38bdf8", "#f472b6", "#34d399", "#fb923c"],
  ema: ["#f59e0b", "#22d3ee"],
  boll: "#a78bfa",
  channel: "#94a3b8",
  kdj: ["#e9b949", "#4f9cff", "#f472b6"],
  sub: "#4f9cff",
  warn: "#e8b339",
  fontAxis: "11px Consolas, monospace",
  fontTip: "10px Consolas, monospace",
  fontTag: "11px Consolas, monospace",
};

/** 从容器计算样式解析主题色与字号（--dpi-scale/--ui-zoom 会改变根字号）。 */
function resolvePalette(el: HTMLElement | null): Palette {
  if (!el || typeof window === "undefined") return FALLBACK_PALETTE;
  const cs = getComputedStyle(el);
  const pick = (name: string, fallback: string) => {
    const v = cs.getPropertyValue(name).trim();
    return v || fallback;
  };
  const rootSize = parseFloat(getComputedStyle(document.documentElement).fontSize) || 14;
  const family = pick("--mono", "Consolas, monospace");
  return {
    up: pick("--up-color", FALLBACK_PALETTE.up),
    down: pick("--down-color", FALLBACK_PALETTE.down),
    line: pick("--line", FALLBACK_PALETTE.line),
    lineStrong: pick("--line-strong", FALLBACK_PALETTE.lineStrong),
    muted: pick("--muted", FALLBACK_PALETTE.muted),
    text: pick("--text", FALLBACK_PALETTE.text),
    crosshair: pick("--crosshair", FALLBACK_PALETTE.crosshair),
    hoverFill: pick("--hover-fill", FALLBACK_PALETTE.hoverFill),
    panel3: pick("--panel-3", FALLBACK_PALETTE.panel3),
    ma: [
      pick("--ma5", FALLBACK_PALETTE.ma[0]),
      pick("--ma20", FALLBACK_PALETTE.ma[1]),
      pick("--ma60", FALLBACK_PALETTE.ma[2]),
      pick("--ma-ext1", FALLBACK_PALETTE.ma[3]),
      pick("--ma-ext2", FALLBACK_PALETTE.ma[4]),
      pick("--ma-ext3", FALLBACK_PALETTE.ma[5]),
    ],
    ema: [pick("--ema1", FALLBACK_PALETTE.ema[0]), pick("--ema2", FALLBACK_PALETTE.ema[1])],
    boll: pick("--boll", FALLBACK_PALETTE.boll),
    channel: pick("--channel", FALLBACK_PALETTE.channel),
    kdj: [
      pick("--kdj1", FALLBACK_PALETTE.kdj[0]),
      pick("--kdj2", FALLBACK_PALETTE.kdj[1]),
      pick("--kdj3", FALLBACK_PALETTE.kdj[2]),
    ],
    sub: pick("--accent-2", FALLBACK_PALETTE.sub),
    warn: pick("--warn", FALLBACK_PALETTE.warn),
    fontAxis: `${(0.76 * rootSize).toFixed(2)}px ${family}`,
    fontTip: `${(0.72 * rootSize).toFixed(2)}px ${family}`,
    fontTag: `${(0.76 * rootSize).toFixed(2)}px ${family}`,
  };
}

/**
 * 按 devicePixelRatio 调整画布像素尺寸并返回 2D 上下文。
 * 画布只在尺寸变化时重置位图，避免每帧清空缓冲区。
 */
function fitCanvas(
  canvas: HTMLCanvasElement | null,
  w: number,
  h: number,
): CanvasRenderingContext2D | null {
  if (!canvas) return null;
  const dpr = (typeof window !== "undefined" && window.devicePixelRatio) || 1;
  const pw = Math.max(1, Math.round(w * dpr));
  const ph = Math.max(1, Math.round(h * dpr));
  if (canvas.width !== pw) canvas.width = pw;
  if (canvas.height !== ph) canvas.height = ph;
  const styleW = `${w}px`;
  const styleH = `${h}px`;
  if (canvas.style.width !== styleW) canvas.style.width = styleW;
  if (canvas.style.height !== styleH) canvas.style.height = styleH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return ctx;
}

/** 把 CSS 颜色转成带透明度版本，用于 Canvas 渐变；无法解析时退回原色。 */
function toRgba(color: string, alpha: number): string {
  const c = color.trim();
  if (c.startsWith("#")) {
    const hex = c.slice(1);
    const full = hex.length === 3 ? hex.split("").map((ch) => ch + ch).join("") : hex;
    if (full.length === 6) {
      const r = parseInt(full.slice(0, 2), 16);
      const g = parseInt(full.slice(2, 4), 16);
      const b = parseInt(full.slice(4, 6), 16);
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
  }
  const m = c.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const parts = m[1].split(",").map((s) => s.trim());
    if (parts.length >= 3) return `rgba(${parts[0]}, ${parts[1]}, ${parts[2]}, ${alpha})`;
  }
  return c;
}

/** 单段直线；dash 传入即画虚线。 */
function strokeSegment(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  width = 1,
  dash?: number[],
) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash ?? []);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}

/** 折线：跳过 null/NaN 并在断点处重新起笔，等价于原来的 SVG path 生成。 */
function strokeSeries(
  ctx: CanvasRenderingContext2D,
  values: readonly (number | null)[],
  from: number,
  to: number,
  xOf: (i: number) => number,
  yOf: (v: number) => number,
  color: string,
  width: number,
  dash?: number[],
) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = "round";
  ctx.setLineDash(dash ?? []);
  ctx.beginPath();
  let pen = false;
  const stop = Math.min(to, values.length);
  for (let i = from; i < stop; i += 1) {
    const v = values[i];
    if (!finite(v)) {
      pen = false;
      continue;
    }
    const px = xOf(i);
    const py = yOf(v);
    if (pen) ctx.lineTo(px, py);
    else {
      ctx.moveTo(px, py);
      pen = true;
    }
  }
  ctx.stroke();
  ctx.restore();
}

/** 圆角矩形路径（手工实现，兼容不支持 roundRect 的旧内核）。 */
function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.arcTo(x + w, y, x + w, y + rr, rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
  ctx.lineTo(x + rr, y + h);
  ctx.arcTo(x, y + h, x, y + h - rr, rr);
  ctx.lineTo(x, y + rr);
  ctx.arcTo(x, y, x + rr, y, rr);
  ctx.closePath();
}

/** 主题切换（data-theme/style/class）时返回递增版本号，驱动画布重绘。 */
function useThemeTick(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (typeof MutationObserver === "undefined") return;
    const mo = new MutationObserver(() => setTick((t) => t + 1));
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "style", "class"],
    });
    return () => mo.disconnect();
  }, []);
  return tick;
}

/** 用 rAF 合并高频回调（pointermove），保证每帧最多绘制一次。 */
function useRafCallback<A extends unknown[]>(fn: (...args: A) => void): (...args: A) => void {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const rafRef = useRef<number | null>(null);
  const lastArgs = useRef<A | null>(null);
  useEffect(
    () => () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    },
    [],
  );
  return useCallback((...args: A) => {
    lastArgs.current = args;
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const a = lastArgs.current;
      if (a) fnRef.current(...a);
    });
  }, []);
}

/** 多序列合并极值（副图不同分量共用一套纵轴）。 */
function extentMany(
  list: ReadonlyArray<readonly (number | null)[]>,
  from: number,
  to: number,
  seed: readonly number[] = [],
): [number, number] {
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  for (const v of seed) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  for (const values of list) {
    const stop = Math.min(to, values.length);
    for (let i = from; i < stop; i += 1) {
      const v = values[i];
      if (!finite(v)) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [0, 1];
  return lo === hi ? [lo - 1, hi + 1] : [lo, hi];
}

/* ========================= K 线场景 ========================= */

/** 绘图几何：静态层与顶层共用同一套坐标映射，保证十字线对齐。 */
interface KLineGeo {
  W: number;
  H: number;
  padLeft: number;
  padRight: number;
  padTop: number;
  padBottom: number;
  gap: number;
  plotW: number;
  priceH: number;
  volTop: number;
  volH: number;
  indTop: number;
  indH: number;
  min: number;
  max: number;
  span: number;
  step: number;
  bodyW: number;
  volMax: number;
  view: MarketBar[];
  start: number;
  y: (p: number) => number;
  cx: (i: number) => number;
  volY: (v: number) => number;
}

/** 图例条目：值随 hover 变化，由顶层更新（HTML 文本，不参与 React 渲染）。 */
interface OverlayLegendItem {
  key: string;
  label: string;
  color: string;
  values: Series;
}

/** 副图图例配色令牌：Canvas 不能直接解析 var()，绘制时再映射到色板。 */
type LegendTone = "sub" | "warn" | "muted" | "kdj0" | "kdj1" | "kdj2";

const toneColor = (tone: LegendTone, p: Palette): string => {
  if (tone === "sub") return p.sub;
  if (tone === "warn") return p.warn;
  if (tone === "muted") return p.muted;
  if (tone === "kdj0") return p.kdj[0];
  if (tone === "kdj1") return p.kdj[1];
  return p.kdj[2];
};

/** 副图：标题与数值图例在顶层绘制（随 hover 变化），曲线本身在静态层绘制。 */
interface KLineSub {
  title: string;
  legend: Array<{
    label: string;
    tone: LegendTone;
    values: Series;
    fmt: (v: number | null | undefined) => string;
  }>;
  draw: (ctx: CanvasRenderingContext2D, p: Palette) => void;
}

/** K 线完整场景：只在数据/窗口/尺寸/指标参数变化时重建。 */
interface KLineScene {
  geo: KLineGeo;
  digits: number;
  len: number;
  lastBar: MarketBar;
  showVolume: boolean;
  volMa: Series | null;
  volMaLabel: string;
  overlays: Record<MainOverlay, boolean>;
  ma: Series[];
  ema: Series[];
  boll: { mid: Series; upper: Series; lower: Series } | null;
  channel: { upper: Series; lower: Series } | null;
  sr: SRLevel[];
  overlayLegend: OverlayLegendItem[];
  sub: KLineSub | null;
  grid: number[];
  labelIdx: number[];
}

function buildKLineScene(input: {
  bars: MarketBar[];
  start: number;
  count: number;
  size: { w: number; h: number };
  digits: number;
  showVolume: boolean;
  indicator: SubIndicator;
  overlays: Record<MainOverlay, boolean>;
  params: IndicatorParams;
  maSeries: Series[];
  emaSeries: Series[];
  bollSeries: { mid: Series; upper: Series; lower: Series } | null;
  channelSeries: { mid: Series; upper: Series; lower: Series } | null;
  srLevels: SRLevel[];
  volMaSeries: Series | null;
  subSeries: SubSeries;
}): KLineScene {
  const {
    bars,
    start,
    count,
    size,
    digits,
    showVolume,
    indicator,
    overlays,
    params,
    maSeries,
    emaSeries,
    bollSeries,
    channelSeries,
    srLevels,
    volMaSeries,
    subSeries,
  } = input;

  const W = size.w;
  const H = Math.max(200, size.h - CHROME_H);
  const padLeft = 10;
  const padRight = 64;
  const padTop = 12;
  const padBottom = 22;
  const gap = 12;
  const volH = showVolume ? Math.max(48, Math.round(H * 0.18)) : 0;
  const plotW = Math.max(W - padLeft - padRight, 1);
  // 副图固定占 20% 高度（最少 56px）；选“无副图”时不改变现有布局。
  const indH = indicator === "none" ? 0 : Math.max(56, Math.round(H * 0.2));
  const priceH = Math.max(
    H - padTop - padBottom - (showVolume ? volH + gap : 0) - (indH > 0 ? indH + gap : 0),
    40,
  );

  const view = bars.slice(start, start + count);

  // 单次遍历取极值，避免每笔 tick 都为窗口分配三个中间数组。
  let rawMin = Number.POSITIVE_INFINITY;
  let rawMax = Number.NEGATIVE_INFINITY;
  let volMax = 1;
  for (const b of view) {
    if (b.low < rawMin) rawMin = b.low;
    if (b.high > rawMax) rawMax = b.high;
    if (b.volume > volMax) volMax = b.volume;
  }
  // 主图叠加指标可能超出 K 线高低点（如 BOLL/通道），需并入价格轴范围。
  const include = (series: Series | null | undefined) => {
    if (!series) return;
    const stop = Math.min(start + count, series.length);
    for (let i = start; i < stop; i += 1) {
      const v = series[i];
      if (!finite(v)) continue;
      if (v < rawMin) rawMin = v;
      if (v > rawMax) rawMax = v;
    }
  };
  if (overlays.ma) maSeries.forEach(include);
  if (overlays.ema) emaSeries.forEach(include);
  if (bollSeries) {
    include(bollSeries.upper);
    include(bollSeries.lower);
  }
  if (channelSeries) {
    include(channelSeries.upper);
    include(channelSeries.lower);
  }
  if (!Number.isFinite(rawMin) || !Number.isFinite(rawMax)) {
    rawMin = 0;
    rawMax = 1;
  }
  const rawSpan = rawMax - rawMin || Math.max(rawMax * 0.01, 1);
  const min = rawMin - rawSpan * 0.06;
  const max = rawMax + rawSpan * 0.06;
  const span = max - min;
  const step = plotW / Math.max(view.length, 1);
  const bodyW = clamp(step * 0.62, 1, 14);

  const y = (p: number) => padTop + ((max - p) / span) * priceH;
  const cx = (i: number) => padLeft + (i + 0.5) * step;
  const volTop = padTop + priceH + gap;
  const indTop = (showVolume ? volTop + volH : padTop + priceH) + gap;
  const volY = (v: number) => volTop + volH - (v / volMax) * volH;

  const geo: KLineGeo = {
    W,
    H,
    padLeft,
    padRight,
    padTop,
    padBottom,
    gap,
    plotW,
    priceH,
    volTop,
    volH,
    indTop,
    indH,
    min,
    max,
    span,
    step,
    bodyW,
    volMax,
    view,
    start,
    y,
    cx,
    volY,
  };

  const fmtPrice = (v: number | null | undefined) => (finite(v) ? v.toFixed(digits) : "-");
  const fmt2 = (v: number | null | undefined) => (finite(v) ? v.toFixed(2) : "-");

  const grid = Array.from({ length: 5 }, (_, i) => max - (span * i) / 4);
  const labelCount = 5;
  const labelIdx = [
    ...new Set(
      Array.from({ length: labelCount }, (_, i) =>
        Math.round(((view.length - 1) * i) / (labelCount - 1)),
      ),
    ),
  ];

  const overlayLegend: OverlayLegendItem[] = [];
  if (overlays.ma) {
    params.ma.forEach((period, i) => {
      if (maSeries[i]) {
        overlayLegend.push({
          key: `ma${i}`,
          label: `MA${period}`,
          color: MA_COLORS[i % MA_COLORS.length],
          values: maSeries[i],
        });
      }
    });
  }
  if (overlays.ema) {
    params.ema.forEach((period, i) => {
      if (emaSeries[i]) {
        overlayLegend.push({
          key: `ema${i}`,
          label: `EMA${period}`,
          color: EMA_COLORS[i % EMA_COLORS.length],
          values: emaSeries[i],
        });
      }
    });
  }
  if (overlays.boll && bollSeries) {
    overlayLegend.push(
      { key: "bollU", label: "BOLL上", color: BOLL_COLOR, values: bollSeries.upper },
      { key: "bollM", label: "BOLL中", color: BOLL_COLOR, values: bollSeries.mid },
      { key: "bollL", label: "BOLL下", color: BOLL_COLOR, values: bollSeries.lower },
    );
  }
  if (overlays.channel && channelSeries) {
    overlayLegend.push(
      { key: "chU", label: "通道上", color: CHANNEL_COLOR, values: channelSeries.upper },
      { key: "chL", label: "通道下", color: CHANNEL_COLOR, values: channelSeries.lower },
    );
  }

  // 副图：曲线与参考线在静态层，标题/数值图例交给顶层。
  let sub: KLineSub | null = null;
  if (subSeries && indH > 0) {
    const stop = start + count;
    if (subSeries.kind === "macd") {
      const [lo, hi] = extentMany([subSeries.dif, subSeries.dea, subSeries.hist], start, stop, [0]);
      const pad = (hi - lo) * 0.08 || 1;
      const top = hi + pad;
      const bot = lo - pad;
      const iy = (v: number) => indTop + ((top - v) / (top - bot)) * indH;
      const zero = iy(0);
      sub = {
        title: `MACD(${params.macd.fast},${params.macd.slow},${params.macd.signal})`,
        legend: [
          { label: "DIF", tone: "sub", values: subSeries.dif, fmt: fmt2 },
          { label: "DEA", tone: "warn", values: subSeries.dea, fmt: fmt2 },
          { label: "MACD", tone: "muted", values: subSeries.hist, fmt: fmt2 },
        ],
        draw: (ctx, p) => {
          strokeSegment(ctx, padLeft, zero, padLeft + plotW, zero, p.line, 1, [2, 4]);
          ctx.save();
          ctx.globalAlpha = 0.5;
          for (const wantUp of [true, false]) {
            ctx.fillStyle = wantUp ? p.up : p.down;
            ctx.beginPath();
            for (let i = start; i < Math.min(stop, subSeries.hist.length); i += 1) {
              const v = subSeries.hist[i];
              if (!finite(v)) continue;
              if (v >= 0 !== wantUp) continue;
              const hy = iy(v);
              ctx.rect(
                cx(i - start) - bodyW / 2,
                Math.min(zero, hy),
                bodyW,
                Math.max(Math.abs(hy - zero), 1),
              );
            }
            ctx.fill();
          }
          ctx.restore();
          strokeSeries(ctx, subSeries.dif, start, stop, (i) => cx(i - start), iy, p.sub, 1.1);
          strokeSeries(ctx, subSeries.dea, start, stop, (i) => cx(i - start), iy, p.warn, 1.1);
        },
      };
    } else if (subSeries.kind === "kdj") {
      const [rawLo, rawHi] = extentMany([subSeries.k, subSeries.d, subSeries.j], start, stop);
      const lo = Math.min(rawLo, 0);
      const hi = Math.max(rawHi, 100);
      const pad = (hi - lo) * 0.06 || 1;
      const top = hi + pad;
      const bot = lo - pad;
      const iy = (v: number) => indTop + ((top - v) / (top - bot)) * indH;
      sub = {
        title: `KDJ(${params.kdj.period},${params.kdj.k},${params.kdj.d})`,
        legend: [
          { label: "K", tone: "kdj0", values: subSeries.k, fmt: fmt2 },
          { label: "D", tone: "kdj1", values: subSeries.d, fmt: fmt2 },
          { label: "J", tone: "kdj2", values: subSeries.j, fmt: fmt2 },
        ],
        draw: (ctx, p) => {
          for (const lv of [80, 20]) {
            strokeSegment(ctx, padLeft, iy(lv), padLeft + plotW, iy(lv), p.line, 1, [2, 4]);
          }
          strokeSeries(ctx, subSeries.k, start, stop, (i) => cx(i - start), iy, p.kdj[0], 1.1);
          strokeSeries(ctx, subSeries.d, start, stop, (i) => cx(i - start), iy, p.kdj[1], 1.1);
          strokeSeries(ctx, subSeries.j, start, stop, (i) => cx(i - start), iy, p.kdj[2], 1);
        },
      };
    } else if (subSeries.kind === "rsi") {
      const iy = (v: number) => indTop + ((100 - v) / 100) * indH;
      sub = {
        title: `RSI(${params.rsi.period})`,
        legend: [{ label: "RSI", tone: "sub", values: subSeries.rsi, fmt: fmt2 }],
        draw: (ctx, p) => {
          for (const lv of [70, 30]) {
            strokeSegment(ctx, padLeft, iy(lv), padLeft + plotW, iy(lv), p.line, 1, [2, 4]);
          }
          strokeSeries(ctx, subSeries.rsi, start, stop, (i) => cx(i - start), iy, p.sub, 1.2);
        },
      };
    } else {
      const [lo, hi] = extentMany([subSeries.atr], start, stop);
      const pad = (hi - lo) * 0.12 || 1;
      const top = hi + pad;
      const bot = Math.max(lo - pad, 0);
      const iy = (v: number) => indTop + ((top - v) / (top - bot || 1)) * indH;
      sub = {
        title: `ATR(${params.atr.period})`,
        legend: [{ label: "ATR", tone: "sub", values: subSeries.atr, fmt: fmtPrice }],
        draw: (ctx, p) => {
          strokeSeries(ctx, subSeries.atr, start, stop, (i) => cx(i - start), iy, p.sub, 1.2);
        },
      };
    }
  }

  return {
    geo,
    digits,
    len: bars.length,
    lastBar: bars[bars.length - 1],
    showVolume,
    volMa: showVolume ? volMaSeries : null,
    volMaLabel: `MA${params.volMa}`,
    overlays,
    ma: maSeries,
    ema: emaSeries,
    boll: bollSeries,
    channel: channelSeries,
    sr: overlays.sr ? srLevels : [],
    overlayLegend,
    sub,
    grid,
    labelIdx,
  };
}

/** 静态层：网格、K 线、量柱、指标曲线、最新价与时间轴，仅在场景变化时重绘。 */
function drawKLineStatic(ctx: CanvasRenderingContext2D, scene: KLineScene, p: Palette) {
  const g = scene.geo;
  ctx.clearRect(0, 0, g.W, g.H);
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.font = p.fontAxis;

  // 网格线 + 右侧价格轴
  for (const price of scene.grid) {
    const gy = g.y(price);
    strokeSegment(ctx, g.padLeft, gy, g.padLeft + g.plotW, gy, p.line, 1, [2, 4]);
    ctx.fillStyle = p.muted;
    ctx.fillText(price.toFixed(scene.digits), g.padLeft + g.plotW + 8, gy);
  }

  // 成交量分隔线与 VOL 标签
  if (scene.showVolume) {
    strokeSegment(ctx, g.padLeft, g.volTop, g.padLeft + g.plotW, g.volTop, p.line, 1);
    ctx.font = p.fontTip;
    ctx.fillStyle = p.muted;
    ctx.fillText("VOL", g.padLeft + 2, g.volTop + 8);
    ctx.font = p.fontAxis;
  }

  // K 线：按涨跌各聚合成一条路径，把成千上万次绘制压到 4 次 fill/stroke
  const view = g.view;
  for (const wantUp of [true, false]) {
    const color = wantUp ? p.up : p.down;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < view.length; i += 1) {
      const b = view[i];
      if (b.close >= b.open !== wantUp) continue;
      const x = Math.round(g.cx(i)) + 0.5;
      ctx.moveTo(x, g.y(b.high));
      ctx.lineTo(x, g.y(b.low));
    }
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let i = 0; i < view.length; i += 1) {
      const b = view[i];
      if (b.close >= b.open !== wantUp) continue;
      const top = g.y(Math.max(b.open, b.close));
      const bottom = g.y(Math.min(b.open, b.close));
      ctx.rect(g.cx(i) - g.bodyW / 2, top, g.bodyW, Math.max(bottom - top, 1));
    }
    ctx.fill();
  }

  // 成交量柱与均量线
  if (scene.showVolume) {
    ctx.save();
    ctx.globalAlpha = 0.5;
    for (const wantUp of [true, false]) {
      ctx.fillStyle = wantUp ? p.up : p.down;
      ctx.beginPath();
      for (let i = 0; i < view.length; i += 1) {
        const b = view[i];
        if (b.close >= b.open !== wantUp) continue;
        const top = g.volY(b.volume);
        ctx.rect(g.cx(i) - g.bodyW / 2, top, g.bodyW, Math.max(g.volY(0) - top, 1));
      }
      ctx.fill();
    }
    ctx.restore();
    if (scene.volMa) {
      ctx.save();
      ctx.globalAlpha = 0.85;
      strokeSeries(
        ctx,
        scene.volMa,
        g.start,
        g.start + view.length,
        (i) => g.cx(i - g.start),
        g.volY,
        p.ma[0],
        1,
      );
      ctx.restore();
    }
  }

  const toX = (i: number) => g.cx(i - g.start);
  const stop = g.start + view.length;

  // 主图叠加：MA / EMA / BOLL / 通道
  if (scene.overlays.ma) {
    scene.ma.forEach((series, i) =>
      strokeSeries(ctx, series, g.start, stop, toX, g.y, p.ma[i % p.ma.length], 1.1),
    );
  }
  if (scene.overlays.ema) {
    scene.ema.forEach((series, i) =>
      strokeSeries(ctx, series, g.start, stop, toX, g.y, p.ema[i % p.ema.length], 1.1, [5, 3]),
    );
  }
  if (scene.overlays.boll && scene.boll) {
    strokeSeries(ctx, scene.boll.upper, g.start, stop, toX, g.y, p.boll, 1, [4, 3]);
    strokeSeries(ctx, scene.boll.mid, g.start, stop, toX, g.y, p.boll, 1.1);
    strokeSeries(ctx, scene.boll.lower, g.start, stop, toX, g.y, p.boll, 1, [4, 3]);
  }
  if (scene.overlays.channel && scene.channel) {
    strokeSeries(ctx, scene.channel.upper, g.start, stop, toX, g.y, p.channel, 1, [6, 4]);
    strokeSeries(ctx, scene.channel.lower, g.start, stop, toX, g.y, p.channel, 1, [6, 4]);
  }

  // 支撑阻力位
  if (scene.overlays.sr) {
    for (const lv of scene.sr) {
      const ly = g.y(lv.price);
      if (ly < g.padTop || ly > g.padTop + g.priceH) continue;
      const color = lv.kind === "support" ? p.up : p.down;
      ctx.save();
      ctx.globalAlpha = 0.45;
      strokeSegment(ctx, g.padLeft, ly, g.padLeft + g.plotW, ly, color, 1, [6, 4]);
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = p.muted;
      ctx.font = p.fontAxis;
      ctx.fillText(
        `${lv.kind === "support" ? "S" : "R"} ${lv.price.toFixed(scene.digits)}`,
        g.padLeft + 4,
        ly - 8,
      );
      ctx.restore();
    }
  }

  // 副图曲线
  if (scene.sub) scene.sub.draw(ctx, p);

  // 最新价虚线 + 右侧价签
  const lastBar = scene.lastBar;
  const lastColor = lastBar.close >= lastBar.open ? p.up : p.down;
  const lastY = g.y(lastBar.close);
  ctx.save();
  ctx.globalAlpha = 0.65;
  strokeSegment(ctx, g.padLeft, lastY, g.padLeft + g.plotW, lastY, lastColor, 1, [4, 4]);
  ctx.restore();
  ctx.fillStyle = lastColor;
  roundRectPath(ctx, g.padLeft + g.plotW + 3, lastY - 8, 58, 16, 3);
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.font = p.fontTag;
  ctx.textAlign = "center";
  ctx.fillText(lastBar.close.toFixed(scene.digits), g.padLeft + g.plotW + 32, lastY);
  ctx.textAlign = "left";

  // 时间轴刻度
  ctx.font = p.fontAxis;
  ctx.fillStyle = p.muted;
  scene.labelIdx.forEach((idx, k) => {
    const bar = view[idx];
    if (!bar) return;
    ctx.textAlign = k === 0 ? "left" : k === scene.labelIdx.length - 1 ? "right" : "center";
    ctx.fillText(shortDt(bar.dt), g.cx(idx), g.H - 9);
  });
  ctx.textAlign = "left";
}

/**
 * 顶层：hover 高亮列、十字线、坐标提示与随 hover 变化的数值图例。
 * 只清空并重绘这一层，不触发 React 渲染。
 */
function drawKLineOverlay(
  ctx: CanvasRenderingContext2D,
  scene: KLineScene,
  p: Palette,
  hover: number | null,
  cursorY: number | null,
) {
  const g = scene.geo;
  ctx.clearRect(0, 0, g.W, g.H);
  const view = g.view;
  const hoverIdx = hover !== null && hover >= 0 && hover < view.length ? hover : null;
  const legendIndex = hoverIdx === null ? scene.len - 1 : g.start + hoverIdx;

  if (hoverIdx !== null) {
    ctx.fillStyle = p.hoverFill;
    ctx.fillRect(
      g.cx(hoverIdx) - g.step / 2,
      g.padTop,
      g.step,
      g.priceH + (scene.showVolume ? g.gap + g.volH : 0),
    );
  }

  ctx.textBaseline = "middle";
  ctx.textAlign = "left";

  // 成交量均量数值（跟随 hover）
  if (scene.showVolume) {
    ctx.font = p.fontAxis;
    ctx.fillStyle = p.muted;
    const v = scene.volMa ? scene.volMa[legendIndex] : null;
    ctx.fillText(
      `${scene.volMaLabel} ${finite(v) ? v.toFixed(scene.digits) : "-"}`,
      g.padLeft + 34,
      g.volTop + 8,
    );
  }

  // 副图标题与数值图例
  if (scene.sub) {
    ctx.font = p.fontAxis;
    ctx.fillStyle = p.muted;
    let tx = g.padLeft + 2;
    ctx.fillText(scene.sub.title, tx, g.indTop + 8);
    tx += ctx.measureText(scene.sub.title).width;
    for (const item of scene.sub.legend) {
      const text = `${item.label} ${item.fmt(item.values[legendIndex])}`;
      tx += 8;
      ctx.fillStyle = toneColor(item.tone, p);
      ctx.fillText(text, tx, g.indTop + 8);
      tx += ctx.measureText(text).width;
    }
  }

  if (hoverIdx === null) return;

  // 竖直十字线与横向光标线
  const crossBottom = scene.sub
    ? g.indTop + g.indH
    : scene.showVolume
      ? g.volTop + g.volH
      : g.padTop + g.priceH;
  ctx.save();
  ctx.globalAlpha = 0.7;
  strokeSegment(ctx, g.cx(hoverIdx), g.padTop, g.cx(hoverIdx), crossBottom, p.crosshair, 1, [3, 3]);
  ctx.restore();

  if (cursorY === null) return;
  ctx.save();
  ctx.globalAlpha = 0.5;
  strokeSegment(ctx, g.padLeft, cursorY, g.padLeft + g.plotW, cursorY, p.crosshair, 1, [3, 3]);
  ctx.restore();

  ctx.fillStyle = p.panel3;
  roundRectPath(ctx, g.padLeft + g.plotW + 3, cursorY - 8, 58, 16, 3);
  ctx.fill();
  ctx.strokeStyle = p.lineStrong;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = p.muted;
  ctx.font = p.fontAxis;
  ctx.textAlign = "center";
  ctx.fillText(
    (g.max - ((cursorY - g.padTop) / g.priceH) * g.span).toFixed(scene.digits),
    g.padLeft + g.plotW + 32,
    cursorY,
  );
  ctx.textAlign = "left";
}

function NumberField({
  label,
  value,
  onChange,
  min = 1,
  step = 1,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  step?: number;
}) {
  return (
    <label className="ind-field">
      <span>{label}</span>
      <input
        type="number"
        min={min}
        step={step}
        value={value}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n)) onChange(n);
        }}
      />
    </label>
  );
}

const intAtLeast = (v: number, min = 1) => Math.max(min, Math.floor(Number.isFinite(v) ? v : min));
const realAtLeast = (v: number, min: number) =>
  Number.isFinite(v) ? Math.max(min, v) : min;

/** 指标参数面板：只负责编辑参数，计算与渲染由主组件统一处理。 */
function IndicatorSettings({
  params,
  indicator,
  onChange,
  onClose,
  onReset,
}: {
  params: IndicatorParams;
  indicator: SubIndicator;
  onChange: (next: IndicatorParams) => void;
  onClose: () => void;
  onReset: () => void;
}) {
  const patch = (next: Partial<IndicatorParams>) => onChange({ ...params, ...next });
  return (
    <div className="ind-settings" role="dialog" aria-label="指标参数">
      <div className="ind-settings-head">
        <strong>指标参数</strong>
        <button type="button" title="关闭" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="ind-settings-body">
        <div className="ind-settings-group">
          <div className="ind-settings-title">主图</div>
          <div className="ind-settings-grid">
            {[0, 1, 2].map((i) => (
              <NumberField
                key={`ma${i}`}
                label={`MA${i + 1}`}
                value={params.ma[i]}
                onChange={(v) => {
                  const next = [...params.ma] as [number, number, number];
                  next[i] = intAtLeast(v);
                  patch({ ma: next });
                }}
              />
            ))}
            {[0, 1].map((i) => (
              <NumberField
                key={`ema${i}`}
                label={`EMA${i + 1}`}
                value={params.ema[i]}
                onChange={(v) => {
                  const next = [...params.ema] as [number, number];
                  next[i] = intAtLeast(v);
                  patch({ ema: next });
                }}
              />
            ))}
            <NumberField
              label="BOLL 周期"
              value={params.boll.period}
              onChange={(v) => patch({ boll: { ...params.boll, period: intAtLeast(v) } })}
            />
            <NumberField
              label="BOLL 倍数"
              value={params.boll.mult}
              min={0.1}
              step={0.1}
              onChange={(v) =>
                patch({ boll: { ...params.boll, mult: realAtLeast(v, 0.1) } })
              }
            />
            <NumberField
              label="通道周期"
              value={params.channel.period}
              onChange={(v) => patch({ channel: { period: intAtLeast(v) } })}
            />
            <NumberField
              label="支撑阻力窗口"
              value={params.sr.lookback}
              onChange={(v) =>
                patch({ sr: { ...params.sr, lookback: intAtLeast(v, 5) } })
              }
            />
            <NumberField
              label="支撑阻力强度"
              value={params.sr.pivot}
              onChange={(v) => patch({ sr: { ...params.sr, pivot: intAtLeast(v) } })}
            />
            <NumberField
              label="价位容差 %"
              value={Number((params.sr.tolerancePct * 100).toFixed(2))}
              min={0.01}
              step={0.1}
              onChange={(v) =>
                patch({ sr: { ...params.sr, tolerancePct: realAtLeast(v, 0.01) / 100 } })
              }
            />
            <NumberField
              label="最多价位数"
              value={params.sr.maxLevels}
              onChange={(v) => patch({ sr: { ...params.sr, maxLevels: intAtLeast(v) } })}
            />
          </div>
        </div>

        <div className="ind-settings-group">
          <div className="ind-settings-title">成交量</div>
          <div className="ind-settings-grid">
            <NumberField
              label="均量周期"
              value={params.volMa}
              onChange={(v) => patch({ volMa: intAtLeast(v) })}
            />
          </div>
        </div>

        <div className="ind-settings-group">
          <div className="ind-settings-title">副图 · {SUB_TEXT[indicator]}</div>
          {indicator === "macd" && (
            <div className="ind-settings-grid">
              <NumberField
                label="快线"
                value={params.macd.fast}
                onChange={(v) => patch({ macd: { ...params.macd, fast: intAtLeast(v) } })}
              />
              <NumberField
                label="慢线"
                value={params.macd.slow}
                onChange={(v) => patch({ macd: { ...params.macd, slow: intAtLeast(v) } })}
              />
              <NumberField
                label="信号线"
                value={params.macd.signal}
                onChange={(v) => patch({ macd: { ...params.macd, signal: intAtLeast(v) } })}
              />
            </div>
          )}
          {indicator === "kdj" && (
            <div className="ind-settings-grid">
              <NumberField
                label="RSV 周期"
                value={params.kdj.period}
                onChange={(v) => patch({ kdj: { ...params.kdj, period: intAtLeast(v) } })}
              />
              <NumberField
                label="K 平滑"
                value={params.kdj.k}
                onChange={(v) => patch({ kdj: { ...params.kdj, k: intAtLeast(v) } })}
              />
              <NumberField
                label="D 平滑"
                value={params.kdj.d}
                onChange={(v) => patch({ kdj: { ...params.kdj, d: intAtLeast(v) } })}
              />
            </div>
          )}
          {indicator === "rsi" && (
            <div className="ind-settings-grid">
              <NumberField
                label="周期"
                value={params.rsi.period}
                onChange={(v) => patch({ rsi: { ...params.rsi, period: intAtLeast(v) } })}
              />
            </div>
          )}
          {indicator === "atr" && (
            <div className="ind-settings-grid">
              <NumberField
                label="周期"
                value={params.atr.period}
                onChange={(v) => patch({ atr: { ...params.atr, period: intAtLeast(v) } })}
              />
            </div>
          )}
          {indicator === "none" && <div className="ind-settings-tip">选择副图指标后可调整参数</div>}
        </div>
      </div>
      <div className="ind-settings-foot">
        <button type="button" onClick={onReset}>
          恢复默认
        </button>
        <button type="button" className="primary" onClick={onClose}>
          完成
        </button>
      </div>
    </div>
  );
}

/**
 * 高精度 K 线：Canvas 双层绘制（底层静态场景、顶层交互提示）。
 * 支持滚轮缩放、拖拽平移、十字线、OHLC 悬浮明细；主图叠加 MA/EMA/BOLL/通道/支撑阻力，
 * 副图支持 MACD/KDJ/RSI/ATR。hover 只重绘顶层画布并更新图例文本，不触发 React 重渲染；
 * 静态层只在数据、可视窗口、容器尺寸或指标参数变化时重绘。
 */
export function KLineChart({
  bars,
  tickSize,
  className = "",
}: {
  bars: MarketBar[];
  tickSize?: number;
  className?: string;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement>(null);
  const topCanvasRef = useRef<HTMLCanvasElement>(null);
  const legendRef = useRef<HTMLDivElement>(null);
  const legendDtRef = useRef<HTMLSpanElement>(null);
  const legendOpenRef = useRef<HTMLElement>(null);
  const legendHighRef = useRef<HTMLElement>(null);
  const legendLowRef = useRef<HTMLElement>(null);
  const legendCloseRef = useRef<HTMLElement>(null);
  const legendVolRef = useRef<HTMLElement>(null);
  const legendOiRef = useRef<HTMLElement>(null);
  const overlaySpansRef = useRef<Record<string, HTMLSpanElement | null>>({});
  const sceneRef = useRef<KLineScene | null>(null);
  const paletteRef = useRef<Palette>(FALLBACK_PALETTE);
  // hover/cursorY 放在 ref 中，pointermove 只走 rAF + 重绘顶层，不再进入 React 渲染。
  const hoverRef = useRef<number | null>(null);
  const cursorYRef = useRef<number | null>(null);
  const dragRef = useRef<{ x: number; end: number; step: number } | null>(null);
  const prevLenRef = useRef(bars.length);
  const themeTick = useThemeTick();

  const len = bars.length;
  const [count, setCount] = useState(() => Math.min(120, Math.max(len, 1)));
  const [end, setEnd] = useState(len);
  const [size, setSize] = useState({ w: 900, h: 420 });
  // 指标设置（参数/显隐/副图选择）持久化到 localStorage：切换合约、周期或重启后保留。
  const [saved] = useState(loadIndicatorSettings);
  const [indicator, setIndicator] = useState<SubIndicator>(saved.indicator);
  const [overlays, setOverlays] = useState<Record<MainOverlay, boolean>>(saved.overlays);
  const [showVolume, setShowVolume] = useState(saved.showVolume);
  const [params, setParams] = useState<IndicatorParams>(saved.params);
  const [showSettings, setShowSettings] = useState(false);

  useEffect(() => {
    saveIndicatorSettings({ params, overlays, showVolume, indicator });
  }, [params, overlays, showVolume, indicator]);

  const digits = priceDigits(tickSize);

  // 换合约/加载更多时把窗口夹回数据范围；实时推送只更新最后一根，不打断用户缩放。
  useEffect(() => {
    const prev = prevLenRef.current;
    prevLenRef.current = len;
    if (len === 0) return;
    setEnd((cur) => (prev === 0 || cur >= prev ? len : clamp(cur, 1, len)));
    setCount((cur) => clamp(Math.min(cur, len), Math.min(20, len), len));
  }, [len]);

  const hasBars = len > 0;

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      setSize({ w: Math.max(320, Math.round(rect.width)), h: Math.max(240, Math.round(rect.height)) });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasBars]);

  // 指标基于全量 bars 计算一次，按可视窗口切片；实时 tick 只会让 memo 重算一次。
  const closes = useMemo(() => bars.map((b) => b.close), [bars]);
  const highs = useMemo(() => bars.map((b) => b.high), [bars]);
  const lows = useMemo(() => bars.map((b) => b.low), [bars]);
  const volumes = useMemo(() => bars.map((b) => b.volume), [bars]);

  const maSeries = useMemo(
    () => (overlays.ma ? params.ma.map((p) => sma(closes, p)) : []),
    [closes, overlays.ma, params.ma],
  );
  const emaSeries = useMemo(
    () => (overlays.ema ? params.ema.map((p) => ema(closes, p)) : []),
    [closes, overlays.ema, params.ema],
  );
  const bollSeries = useMemo(
    () => (overlays.boll ? bollinger(closes, params.boll.period, params.boll.mult) : null),
    [closes, overlays.boll, params.boll],
  );
  const channelSeries = useMemo(
    () => (overlays.channel ? donchian(highs, lows, params.channel.period) : null),
    [highs, lows, overlays.channel, params.channel],
  );
  const srLevels = useMemo<SRLevel[]>(
    () => (overlays.sr ? supportResistance(bars, params.sr) : []),
    [bars, overlays.sr, params.sr],
  );
  const volMaSeries = useMemo(
    () => (showVolume ? sma(volumes, params.volMa) : null),
    [showVolume, volumes, params.volMa],
  );
  const subSeries = useMemo<SubSeries>(() => {
    if (indicator === "macd") {
      const r = macd(closes, params.macd.fast, params.macd.slow, params.macd.signal);
      return { kind: "macd", ...r };
    }
    if (indicator === "kdj") {
      const r = kdj(bars, params.kdj.period, params.kdj.k, params.kdj.d);
      return { kind: "kdj", ...r };
    }
    if (indicator === "rsi") return { kind: "rsi", rsi: rsi(closes, params.rsi.period) };
    if (indicator === "atr") return { kind: "atr", atr: atr(bars, params.atr.period) };
    return null;
  }, [indicator, closes, bars, params.macd, params.kdj, params.rsi, params.atr]);

  const start = clamp(end - count, 0, Math.max(len - 1, 0));

  // 场景（含全部几何与切片）只在数据/窗口/尺寸/参数变化时重建。
  const scene = useMemo<KLineScene | null>(
    () =>
      bars.length === 0
        ? null
        : buildKLineScene({
            bars,
            start,
            count,
            size,
            digits,
            showVolume,
            indicator,
            overlays,
            params,
            maSeries,
            emaSeries,
            bollSeries,
            channelSeries,
            srLevels,
            volMaSeries,
            subSeries,
          }),
    [
      bars,
      start,
      count,
      size,
      digits,
      showVolume,
      indicator,
      overlays,
      params,
      maSeries,
      emaSeries,
      bollSeries,
      channelSeries,
      srLevels,
      volMaSeries,
      subSeries,
    ],
  );

  /** 重绘顶层交互层：十字线、高亮列与悬浮数值，不触碰底层。 */
  const paintTop = useCallback(() => {
    const s = sceneRef.current;
    if (!s) return;
    const ctx = fitCanvas(topCanvasRef.current, s.geo.W, s.geo.H);
    if (!ctx) return;
    drawKLineOverlay(ctx, s, paletteRef.current, hoverRef.current, cursorYRef.current);
  }, []);

  /** 更新图例 HTML 文本与涨跌配色（hover 时按所在 K 线，无 hover 时取最后一根）。 */
  const paintLegend = useCallback(() => {
    const s = sceneRef.current;
    if (!s) return;
    const g = s.geo;
    const hover = hoverRef.current;
    const hoverIdx = hover !== null && hover >= 0 && hover < g.view.length ? hover : null;
    const bar = hoverIdx === null ? s.lastBar : g.view[hoverIdx];
    if (!bar) return;
    const index = hoverIdx === null ? s.len - 1 : g.start + hoverIdx;
    const d = s.digits;
    if (legendDtRef.current) legendDtRef.current.textContent = bar.dt;
    if (legendOpenRef.current) legendOpenRef.current.textContent = bar.open.toFixed(d);
    if (legendHighRef.current) legendHighRef.current.textContent = bar.high.toFixed(d);
    if (legendLowRef.current) legendLowRef.current.textContent = bar.low.toFixed(d);
    if (legendCloseRef.current) legendCloseRef.current.textContent = bar.close.toFixed(d);
    if (legendVolRef.current) legendVolRef.current.textContent = bar.volume.toLocaleString("zh-CN");
    if (legendOiRef.current)
      legendOiRef.current.textContent = bar.open_interest.toLocaleString("zh-CN");
    const up = bar.close >= bar.open;
    if (legendRef.current) {
      legendRef.current.classList.toggle("up", up);
      legendRef.current.classList.toggle("down", !up);
    }
    for (const item of s.overlayLegend) {
      const el = overlaySpansRef.current[item.key];
      if (!el) continue;
      const v = item.values[index];
      el.textContent = finite(v) ? v.toFixed(d) : "-";
    }
  }, []);

  // 场景变化（数据/窗口/尺寸/主题）时整体重绘两层；hover 变化不会走到这里。
  useLayoutEffect(() => {
    sceneRef.current = scene;
    if (!scene) return;
    if (hoverRef.current !== null && hoverRef.current >= scene.geo.view.length) {
      hoverRef.current = null;
      cursorYRef.current = null;
    }
    const p = resolvePalette(wrapRef.current);
    paletteRef.current = p;
    const baseCtx = fitCanvas(baseCanvasRef.current, scene.geo.W, scene.geo.H);
    if (baseCtx) drawKLineStatic(baseCtx, scene, p);
    paintTop();
    paintLegend();
  }, [scene, themeTick, paintTop, paintLegend]);

  const zoomAt = useCallback(
    (factor: number, ratio = 1) => {
      if (len === 0) return;
      const minCount = Math.min(20, len);
      const nextCount = clamp(Math.round(count * factor), minCount, len);
      const anchor = start + ratio * count;
      const nextStart = clamp(Math.round(anchor - ratio * nextCount), 0, Math.max(len - nextCount, 0));
      hoverRef.current = null;
      cursorYRef.current = null;
      setCount(nextCount);
      setEnd(nextStart + nextCount);
    },
    [count, len, start],
  );

  /** pointermove 的真实处理：拖拽换算成整根 K 线的位移，否则更新 hover 索引。 */
  const handleMove = (clientX: number, clientY: number) => {
    const stage = stageRef.current;
    const s = sceneRef.current;
    if (!stage || !s) return;
    const g = s.geo;
    const rect = stage.getBoundingClientRect();
    const drag = dragRef.current;
    if (drag) {
      const moved = Math.round((drag.x - clientX) / Math.max(drag.step, 1));
      if (moved !== 0) {
        hoverRef.current = null;
        cursorYRef.current = null;
        setEnd(clamp(drag.end + moved, count, len));
        return;
      }
    }
    const mx = clientX - rect.left;
    const my = clamp(clientY - rect.top, g.padTop, g.padTop + g.priceH);
    const i = Math.floor((mx - g.padLeft) / g.step);
    hoverRef.current = i >= 0 && i < g.view.length ? i : null;
    cursorYRef.current = my;
    paintTop();
    paintLegend();
  };
  const scheduleMove = useRafCallback(handleMove);

  // 原生 wheel（非 passive）+ pointer 事件：与改造前保持一致的缩放与拖拽手感。
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onPointerDown = (ev: PointerEvent) => {
      stage.setPointerCapture(ev.pointerId);
      const s = sceneRef.current;
      if (!s) return;
      dragRef.current = { x: ev.clientX, end, step: s.geo.step };
    };
    const onPointerMove = (ev: PointerEvent) => {
      scheduleMove(ev.clientX, ev.clientY);
    };
    const onPointerUp = () => {
      dragRef.current = null;
    };
    const onPointerLeave = () => {
      dragRef.current = null;
      hoverRef.current = null;
      cursorYRef.current = null;
      paintTop();
      paintLegend();
    };
    const onDoubleClick = () => {
      hoverRef.current = null;
      cursorYRef.current = null;
      setCount(Math.min(120, len));
      setEnd(len);
    };
    const onWheel = (ev: WheelEvent) => {
      const s = sceneRef.current;
      if (!s || len === 0) return;
      ev.preventDefault();
      const rect = stage.getBoundingClientRect();
      const ratio = clamp((ev.clientX - rect.left - s.geo.padLeft) / s.geo.plotW, 0, 1);
      zoomAt(ev.deltaY > 0 ? 1.22 : 0.82, ratio);
    };
    stage.addEventListener("pointerdown", onPointerDown);
    stage.addEventListener("pointermove", onPointerMove);
    stage.addEventListener("pointerup", onPointerUp);
    stage.addEventListener("pointercancel", onPointerUp);
    stage.addEventListener("pointerleave", onPointerLeave);
    stage.addEventListener("dblclick", onDoubleClick);
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      stage.removeEventListener("pointerdown", onPointerDown);
      stage.removeEventListener("pointermove", onPointerMove);
      stage.removeEventListener("pointerup", onPointerUp);
      stage.removeEventListener("pointercancel", onPointerUp);
      stage.removeEventListener("pointerleave", onPointerLeave);
      stage.removeEventListener("dblclick", onDoubleClick);
      stage.removeEventListener("wheel", onWheel);
    };
  }, [hasBars, len, end, count, zoomAt, scheduleMove, paintTop, paintLegend]);

  if (!scene) return <Empty text="没有可绘制的行情" />;

  const toggleOverlay = (key: MainOverlay) =>
    setOverlays((cur) => ({ ...cur, [key]: !cur[key] }));

  const lastUp = scene.lastBar.close >= scene.lastBar.open;

  return (
    <div className={`kline ${className}`} ref={wrapRef}>
      <div className="kline-bar">
        <div className="kline-tools">
          <div className="kline-tool-group">
            {(Object.keys(OVERLAY_TEXT) as MainOverlay[]).map((key) => (
              <button
                key={key}
                className={overlays[key] ? "on" : ""}
                title={`显隐 ${OVERLAY_TEXT[key]}`}
                onClick={() => toggleOverlay(key)}
              >
                {OVERLAY_TEXT[key]}
              </button>
            ))}
          </div>
          <button
            className={showVolume ? "on" : ""}
            title="显隐成交量"
            onClick={() => setShowVolume((v) => !v)}
          >
            VOL
          </button>
          <select
            value={indicator}
            onChange={(e) => setIndicator(e.target.value as SubIndicator)}
            aria-label="副图指标"
            title="副图指标"
          >
            {(Object.keys(SUB_TEXT) as SubIndicator[]).map((k) => (
              <option key={k} value={k}>
                {SUB_TEXT[k]}
              </option>
            ))}
          </select>
          <button
            className={showSettings ? "on" : ""}
            title="指标参数"
            onClick={() => setShowSettings((v) => !v)}
          >
            参数
          </button>
          <button title="放大" onClick={() => zoomAt(0.75)}>＋</button>
          <button title="缩小" onClick={() => zoomAt(1.33)}>－</button>
          <button
            title="复位视图"
            onClick={() => {
              hoverRef.current = null;
              cursorYRef.current = null;
              setCount(Math.min(120, len));
              setEnd(len);
            }}
          >
            复位
          </button>
          <span className="kline-hint">滚轮缩放 · 拖拽平移</span>
        </div>
      </div>

      {/* 两层画布：底层静态场景，顶层只画 hover 相关图形 */}
      <div className="kline-stage" ref={stageRef} role="img" aria-label="K 线图">
        <canvas ref={baseCanvasRef} aria-hidden="true" />
        <canvas ref={topCanvasRef} aria-hidden="true" />
      </div>

      <div className={`kline-legend ${lastUp ? "up" : "down"}`} ref={legendRef}>
        <span className="mono kline-legend-dt" ref={legendDtRef} />
        <span>开 <b ref={legendOpenRef} /></span>
        <span>高 <b ref={legendHighRef} /></span>
        <span>低 <b ref={legendLowRef} /></span>
        <span>收 <b ref={legendCloseRef} /></span>
        <span className="muted">量 <b ref={legendVolRef} /></span>
        <span className="muted">持仓 <b ref={legendOiRef} /></span>
        {scene.overlayLegend.map((item) => (
          <span key={item.key} style={{ color: item.color }}>
            {item.label}{" "}
            <span
              ref={(el) => {
                overlaySpansRef.current[item.key] = el;
              }}
            />
          </span>
        ))}
      </div>

      {showSettings && (
        <IndicatorSettings
          params={params}
          indicator={indicator}
          onChange={setParams}
          onClose={() => setShowSettings(false)}
          onReset={() => setParams(cloneIndicatorParams(DEFAULT_INDICATOR_PARAMS))}
        />
      )}
    </div>
  );
}

/* ========================= 分时图 ========================= */

interface IntradayGeo {
  W: number;
  H: number;
  padLeft: number;
  padRight: number;
  padTop: number;
  padBottom: number;
  gap: number;
  plotW: number;
  priceH: number;
  volTop: number;
  volH: number;
  volMax: number;
  min: number;
  max: number;
  span: number;
  step: number;
  len: number;
  x: (i: number) => number;
  y: (p: number) => number;
  volY: (v: number) => number;
}

interface IntradayScene {
  geo: IntradayGeo;
  digits: number;
  prices: number[];
  avg: number[];
  ref: number;
  bars: MarketBar[];
  up: boolean;
  grid: number[];
  labelIdx: number[];
}

/** 分时场景：价格线/均价线/量柱的坐标全部预计算，hover 时只读不重建。 */
function buildIntradayScene(input: {
  bars: MarketBar[];
  base?: number | null;
  last?: number | null;
  tickSize?: number;
  size: { w: number; h: number };
}): IntradayScene {
  const { bars, base, last, tickSize, size } = input;
  const len = bars.length;
  const digits = priceDigits(tickSize);
  const live = last ?? null;
  const prices = bars.map((b, i) => (i === len - 1 && live !== null ? live : b.close));
  const ref = base ?? prices[0];

  // 均价线：按成交量加权的累计成交价，无量时退回算术均值。
  const avg: number[] = [];
  let amount = 0;
  let volumeSum = 0;
  let priceSum = 0;
  for (let i = 0; i < len; i += 1) {
    amount += prices[i] * bars[i].volume;
    volumeSum += bars[i].volume;
    priceSum += prices[i];
    avg.push(volumeSum > 0 ? amount / volumeSum : priceSum / (i + 1));
  }

  const W = size.w;
  const H = size.h;
  const padLeft = 10;
  const padRight = 62;
  const padTop = 14;
  const padBottom = 20;
  const gap = 10;
  const volH = Math.max(40, Math.round(H * 0.18));
  const plotW = Math.max(W - padLeft - padRight, 1);
  const priceH = Math.max(H - padTop - padBottom - volH - gap, 40);

  // 单次遍历取极值，避免实时刷新时反复分配中间数组；实时价并入尾根极值。
  let rawMin = ref;
  let rawMax = ref;
  let volMax = 1;
  for (const b of bars) {
    if (b.low < rawMin) rawMin = b.low;
    if (b.high > rawMax) rawMax = b.high;
    if (b.volume > volMax) volMax = b.volume;
  }
  if (live !== null) {
    if (live < rawMin) rawMin = live;
    if (live > rawMax) rawMax = live;
  }
  const rawSpan = rawMax - rawMin || Math.max(rawMax * 0.01, 1);
  const min = rawMin - rawSpan * 0.06;
  const max = rawMax + rawSpan * 0.06;
  const span = max - min;

  const step = plotW / Math.max(len, 1);
  const x = (i: number) => padLeft + (i + 0.5) * step;
  const y = (p: number) => padTop + ((max - p) / span) * priceH;
  const volTop = padTop + priceH + gap;
  const volY = (v: number) => volTop + volH - (v / volMax) * volH;

  const grid = Array.from({ length: 5 }, (_, i) => max - (span * i) / 4);
  const labelCount = 5;
  const labelIdx = [
    ...new Set(
      Array.from({ length: labelCount }, (_, i) =>
        Math.round(((len - 1) * i) / (labelCount - 1)),
      ),
    ),
  ];

  return {
    geo: {
      W,
      H,
      padLeft,
      padRight,
      padTop,
      padBottom,
      gap,
      plotW,
      priceH,
      volTop,
      volH,
      volMax,
      min,
      max,
      span,
      step,
      len,
      x,
      y,
      volY,
    },
    digits,
    prices,
    avg,
    ref,
    bars,
    up: prices[len - 1] >= ref,
    grid,
    labelIdx,
  };
}

/** 分时静态层：网格、参考价虚线、面积/价格线/均价线、量柱与时间轴。 */
function drawIntradayStatic(ctx: CanvasRenderingContext2D, scene: IntradayScene, p: Palette) {
  const g = scene.geo;
  const { prices, avg, digits, bars, ref } = scene;
  const tone = scene.up ? p.up : p.down;
  ctx.clearRect(0, 0, g.W, g.H);
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.font = p.fontAxis;

  for (const price of scene.grid) {
    const gy = g.y(price);
    strokeSegment(ctx, g.padLeft, gy, g.padLeft + g.plotW, gy, p.line, 1, [2, 4]);
    ctx.fillStyle = p.muted;
    ctx.fillText(price.toFixed(digits), g.padLeft + g.plotW + 8, gy);
  }

  // 参考价（昨收）虚线
  ctx.save();
  ctx.globalAlpha = 0.6;
  strokeSegment(ctx, g.padLeft, g.y(ref), g.padLeft + g.plotW, g.y(ref), p.muted, 1, [4, 4]);
  ctx.globalAlpha = 0.7;
  ctx.fillStyle = p.muted;
  ctx.fillText(ref.toFixed(digits), g.padLeft + g.plotW + 8, g.y(ref));
  ctx.restore();

  // 面积渐变
  const grad = ctx.createLinearGradient(0, g.padTop, 0, g.padTop + g.priceH);
  grad.addColorStop(0, toRgba(tone, 0.28));
  grad.addColorStop(1, toRgba(tone, 0.02));
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < prices.length; i += 1) {
    const px = g.x(i);
    const py = g.y(prices[i]);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.lineTo(g.x(prices.length - 1), g.y(g.min));
  ctx.lineTo(g.x(0), g.y(g.min));
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.restore();

  // 价格线与均价线
  strokeSeries(
    ctx,
    prices,
    0,
    prices.length,
    (i) => g.x(i),
    g.y,
    tone,
    1.4,
  );
  ctx.save();
  ctx.globalAlpha = 0.9;
  strokeSeries(ctx, avg, 0, avg.length, (i) => g.x(i), g.y, p.ma[0], 1.1);
  ctx.restore();

  // 成交量区
  strokeSegment(ctx, g.padLeft, g.volTop, g.padLeft + g.plotW, g.volTop, p.line, 1);
  ctx.font = p.fontTip;
  ctx.fillStyle = p.muted;
  ctx.fillText("VOL", g.padLeft + 2, g.volTop + 8);
  ctx.save();
  ctx.globalAlpha = 0.55;
  const barW = Math.max(g.step * 0.64, 1);
  for (const wantUp of [true, false]) {
    ctx.fillStyle = wantUp ? p.up : p.down;
    ctx.beginPath();
    for (let i = 0; i < bars.length; i += 1) {
      if (prices[i] >= ref !== wantUp) continue;
      const top = g.volY(bars[i].volume);
      ctx.rect(g.x(i) - Math.max(g.step * 0.32, 0.5), top, barW, Math.max(g.volY(0) - top, 1));
    }
    ctx.fill();
  }
  ctx.restore();

  // 时间轴
  ctx.font = p.fontAxis;
  ctx.fillStyle = p.muted;
  scene.labelIdx.forEach((idx, k) => {
    if (!bars[idx]) return;
    ctx.textAlign = k === 0 ? "left" : k === scene.labelIdx.length - 1 ? "right" : "center";
    ctx.fillText(bars[idx].dt.slice(11, 16), g.x(idx), g.H - 8);
  });
  ctx.textAlign = "left";
}

/** 分时顶层：hover 竖直十字线与价格圆点。 */
function drawIntradayOverlay(
  ctx: CanvasRenderingContext2D,
  scene: IntradayScene,
  p: Palette,
  hover: number | null,
) {
  const g = scene.geo;
  ctx.clearRect(0, 0, g.W, g.H);
  if (hover === null || hover < 0 || hover >= g.len) return;
  const tone = scene.up ? p.up : p.down;
  ctx.save();
  ctx.globalAlpha = 0.65;
  strokeSegment(ctx, g.x(hover), g.padTop, g.x(hover), g.volTop + g.volH, p.crosshair, 1, [3, 3]);
  ctx.restore();
  ctx.beginPath();
  ctx.arc(g.x(hover), g.y(scene.prices[hover]), 3, 0, Math.PI * 2);
  ctx.fillStyle = tone;
  ctx.fill();
}

/**
 * 分时图：按 1 分钟收盘价绘制价格线与均价线，下方为分钟成交量。
 * `base` 通常是昨收，用于零轴与涨跌配色；`last` 让实时价并入最后一根分钟线。
 * 与 K 线一致采用双层 Canvas，hover 只重绘顶层。
 */
export function IntradayChart({
  bars,
  base,
  last,
  tickSize,
}: {
  bars: MarketBar[];
  base?: number | null;
  last?: number | null;
  tickSize?: number;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement>(null);
  const topCanvasRef = useRef<HTMLCanvasElement>(null);
  const legendRef = useRef<HTMLDivElement>(null);
  const dtRef = useRef<HTMLSpanElement>(null);
  const priceRef = useRef<HTMLElement>(null);
  const avgRef = useRef<HTMLSpanElement>(null);
  const chgRef = useRef<HTMLElement>(null);
  const pctRef = useRef<HTMLElement>(null);
  const volRef = useRef<HTMLElement>(null);
  const oiRef = useRef<HTMLElement>(null);
  const sceneRef = useRef<IntradayScene | null>(null);
  const paletteRef = useRef<Palette>(FALLBACK_PALETTE);
  const hoverRef = useRef<number | null>(null);
  const themeTick = useThemeTick();
  const [size, setSize] = useState({ w: 900, h: 420 });

  const len = bars.length;
  const hasBars = len > 0;

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      setSize({ w: Math.max(320, Math.round(rect.width)), h: Math.max(240, Math.round(rect.height)) });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasBars]);

  const scene = useMemo<IntradayScene | null>(
    () => (bars.length === 0 ? null : buildIntradayScene({ bars, base, last, tickSize, size })),
    [bars, base, last, tickSize, size],
  );

  const paintTop = useCallback(() => {
    const s = sceneRef.current;
    if (!s) return;
    const ctx = fitCanvas(topCanvasRef.current, s.geo.W, s.geo.H);
    if (!ctx) return;
    drawIntradayOverlay(ctx, s, paletteRef.current, hoverRef.current);
  }, []);

  const paintLegend = useCallback(() => {
    const s = sceneRef.current;
    if (!s) return;
    const hover = hoverRef.current;
    const shown = hover === null ? s.geo.len - 1 : clamp(hover, 0, s.geo.len - 1);
    const bar = s.bars[shown];
    if (!bar) return;
    const price = s.prices[shown];
    const d = s.digits;
    if (dtRef.current) dtRef.current.textContent = bar.dt;
    if (priceRef.current) priceRef.current.textContent = price.toFixed(d);
    if (avgRef.current) avgRef.current.textContent = s.avg[shown].toFixed(d);
    if (chgRef.current)
      chgRef.current.textContent = `${price - s.ref > 0 ? "+" : ""}${(price - s.ref).toFixed(d)}`;
    if (pctRef.current) {
      const pct = s.ref === 0 ? null : ((price - s.ref) / s.ref) * 100;
      pctRef.current.textContent =
        pct === null ? "  -" : `  ${pct > 0 ? "+" : ""}${pct.toFixed(2)}%`;
    }
    if (volRef.current) volRef.current.textContent = bar.volume.toLocaleString("zh-CN");
    if (oiRef.current) oiRef.current.textContent = bar.open_interest.toLocaleString("zh-CN");
    if (legendRef.current) {
      const up = price >= s.ref;
      legendRef.current.classList.toggle("up", up);
      legendRef.current.classList.toggle("down", !up);
    }
  }, []);

  useLayoutEffect(() => {
    sceneRef.current = scene;
    if (!scene) return;
    if (hoverRef.current !== null && hoverRef.current >= scene.geo.len) hoverRef.current = null;
    const p = resolvePalette(wrapRef.current);
    paletteRef.current = p;
    const baseCtx = fitCanvas(baseCanvasRef.current, scene.geo.W, scene.geo.H);
    if (baseCtx) drawIntradayStatic(baseCtx, scene, p);
    paintTop();
    paintLegend();
  }, [scene, themeTick, paintTop, paintLegend]);

  const handleMove = (clientX: number) => {
    const stage = stageRef.current;
    const s = sceneRef.current;
    if (!stage || !s) return;
    const rect = stage.getBoundingClientRect();
    const i = Math.floor((clientX - rect.left - s.geo.padLeft) / s.geo.step);
    hoverRef.current = i >= 0 && i < s.geo.len ? i : null;
    paintTop();
    paintLegend();
  };
  const scheduleMove = useRafCallback(handleMove);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onPointerMove = (ev: PointerEvent) => scheduleMove(ev.clientX);
    const onPointerLeave = () => {
      hoverRef.current = null;
      paintTop();
      paintLegend();
    };
    stage.addEventListener("pointermove", onPointerMove);
    stage.addEventListener("pointerleave", onPointerLeave);
    return () => {
      stage.removeEventListener("pointermove", onPointerMove);
      stage.removeEventListener("pointerleave", onPointerLeave);
    };
  }, [hasBars, scheduleMove, paintTop, paintLegend]);

  if (!scene) return <Empty text="暂无分时数据" />;

  return (
    <div className="kline intraday" ref={wrapRef}>
      <div className="kline-stage" ref={stageRef} role="img" aria-label="分时图">
        <canvas ref={baseCanvasRef} aria-hidden="true" />
        <canvas ref={topCanvasRef} aria-hidden="true" />
      </div>

      <div className={`kline-legend ${scene.up ? "up" : "down"}`} ref={legendRef}>
        <span className="mono kline-legend-dt" ref={dtRef} />
        <span>价 <b ref={priceRef} /></span>
        <span style={{ color: "var(--ma5)" }}>均 <span ref={avgRef} /></span>
        <span>
          涨跌 <b ref={chgRef} />
          <b ref={pctRef} />
        </span>
        <span className="muted">量 <b ref={volRef} /></span>
        <span className="muted">持仓 <b ref={oiRef} /></span>
      </div>
    </div>
  );
}
