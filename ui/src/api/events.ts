import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export {
  onDataChanged,
  onMdBar,
  onMdStatus,
  onMdTick,
  onTradingError,
  onTradingSnapshot,
  onTradingStopped,
} from "../shared/api/events";

/** 数据后台任务（导入/巡检/更新/生成）的进度：后端按 120ms 节流。 */
export type DataProgress = {
  task: string;
  done: number;
  total: number;
  /** 当前处理的数据集或文件路径。 */
  current: string;
  /** 已完成项中的失败数量。 */
  failed: number;
};

export function onDataProgress(cb: (p: DataProgress) => void): Promise<UnlistenFn> {
  return listen<DataProgress>("data-progress", (e) => cb(e.payload));
}

/** 参数优化进度：`done/total`，后端按 120ms 节流。 */
export function onOptimizeProgress(
  cb: (p: { done: number; total: number }) => void,
): Promise<UnlistenFn> {
  return listen<{ done: number; total: number }>("optimize-progress", (e) => cb(e.payload));
}
