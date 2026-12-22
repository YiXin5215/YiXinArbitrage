import { strategyApi as sharedStrategyApi } from "../shared/api/strategy";

/** 套利端只使用共享回测命令：价差回测与报告导出。 */
export const strategyApi = {
  runBacktest: sharedStrategyApi.runBacktest,
  exportReport: sharedStrategyApi.exportReport,
};
