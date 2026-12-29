import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ConnectionError, Connecting, Waiting, useWidget } from "./lib/app";
import type { KpiCardData } from "./lib/types";
import { KpiCardView } from "./lib/views/kpi-card";

function KpiCardWidget() {
  const { app, data, hostContext, error } = useWidget<KpiCardData>("KPI card");

  if (error) return <ConnectionError error={error} />;
  if (!app) return <Connecting />;
  if (!data) return <Waiting />;

  return <KpiCardView data={data} hostContext={hostContext} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <KpiCardWidget />
  </StrictMode>,
);
