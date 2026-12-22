import { invoke } from "@tauri-apps/api/core";
import type { BatchImportReport } from "../types";
import { baseApi as sharedBaseApi } from "../shared/api/base";

/** 基础模块命令：公共命令来自共享层，这里保留套利端额外命令。 */
export const baseApi = {
  ...sharedBaseApi,
  /** 批量导入 CSV：跨数据集并行、同一数据集串行，单个失败只记入明细。 */
  importCsvBatch: (items: { instrument: string; period: string; path: string }[]) =>
    invoke<BatchImportReport>("import_csv_batch", { items }),
  /** 取消当前数据后台任务（导入/巡检/更新/生成）。 */
  cancelDataTask: () => invoke<void>("cancel_data_task"),
};
