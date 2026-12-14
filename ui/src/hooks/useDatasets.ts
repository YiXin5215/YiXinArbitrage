import { useEffect, useMemo, useState } from "react";

import { api } from "../api";
import { errorText } from "../format";
import type { DatasetDetail } from "../types";
import { useDataRevision } from "./useDataRevision";

/**
 * 行情数据模块里已有的数据集清单。
 *
 * 历史数据入口（回测、优化、模拟盘回放）只允许从这里选择合约与周期；
 * 数据管理页导入/删除后修订号变化会自动重拉。
 */
export function useDatasets(): { datasets: DatasetDetail[]; error: string } {
  const revision = useDataRevision();
  const [datasets, setDatasets] = useState<DatasetDetail[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    void api
      .listDatasetInfos()
      .then((list) => {
        if (!alive) return;
        setDatasets(list);
        setError("");
      })
      .catch((e) => {
        if (!alive) return;
        setDatasets([]);
        setError(errorText(e));
      });
    return () => {
      alive = false;
    };
  }, [revision]);

  return { datasets, error };
}

/** 数据集按合约去重（保留首个数据集），用于只需要选合约的场景。 */
export function useDatasetInstruments(): DatasetDetail[] {
  const { datasets } = useDatasets();
  return useMemo(() => {
    const seen = new Map<string, DatasetDetail>();
    for (const ds of datasets) if (!seen.has(ds.instrument)) seen.set(ds.instrument, ds);
    return [...seen.values()];
  }, [datasets]);
}
