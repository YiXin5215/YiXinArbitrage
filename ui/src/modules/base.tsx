import { lazy } from "react";
import type { ModuleDef } from "./types";

// 基础页：数据、品种、设置。
const DataPage = lazy(() => import("../pages/DataPage"));
const ProductPage = lazy(() => import("../pages/ProductPage"));
const SettingsPage = lazy(() => import("../pages/SettingsPage"));

export const dataModule: ModuleDef = {
  key: "data",
  label: "数据",
  icon: "data",
  group: "数据",
  preload: () => void import("../pages/DataPage"),
  render: (ctx) => <DataPage instruments={ctx.instruments} defaultInstrument="rb" />,
};

export const productModule: ModuleDef = {
  key: "product",
  label: "品种",
  icon: "product",
  group: "数据",
  preload: () => void import("../pages/ProductPage"),
  render: () => <ProductPage />,
};

export const settingsModule: ModuleDef = {
  key: "settings",
  label: "设置",
  icon: "settings",
  group: "系统",
  preload: () => void import("../pages/SettingsPage"),
  render: () => <SettingsPage />,
};
