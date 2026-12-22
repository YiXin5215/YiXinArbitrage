import { CompliancePanel } from "../components/CompliancePanel";
import { useInstrumentNames } from "../instrumentNames";
import SharedSettingsPage from "../shared/pages/SettingsPage";

export default function SettingsPage() {
  const { labelOf } = useInstrumentNames();
  return (
    <SharedSettingsPage
      productName="YiXinArbitrage"
      renderCompliance={() => (
        <CompliancePanel
          labelOf={labelOf}
          logHint="logs/arbitrage/compliance/<账户>/<YYYYMMDD>.jsonl；运行日志：logs/arbitrage/yixin-arbitrage.log.*"
        />
      )}
    />
  );
}
