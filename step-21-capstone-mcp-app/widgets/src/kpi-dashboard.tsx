import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ConnectionError, Connecting, Waiting, useWidget } from "./lib/app";
import type { InventoryKpis } from "./lib/types";
import { KpiDashboardView } from "./lib/views/kpi-dashboard";

function KpiDashboardWidget() {
  const { app, data, hostContext, error } = useWidget<InventoryKpis>("Inventory dashboard");

  if (error) return <ConnectionError error={error} />;
  if (!app) return <Connecting />;
  if (!data) return <Waiting />;

  return <KpiDashboardView data={data} hostContext={hostContext} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <KpiDashboardWidget />
  </StrictMode>,
);
