import { invoke } from "@tauri-apps/api/core";
import { strategyApi as sharedStrategyApi } from "../shared/api/strategy";

/** 策略交易命令：公共命令来自共享层，这里保留优化取消等额外命令。 */
export const strategyApi = {
  ...sharedStrategyApi,
  /** 取消正在运行的参数优化；后端在下一个组合前中止。 */
  cancelOptimize: () => invoke<void>("cancel_optimize"),
};
