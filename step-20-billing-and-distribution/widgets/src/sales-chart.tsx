import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ConnectionError, Connecting, Waiting, useWidget } from "./lib/app";
import type { SalesSummary } from "./lib/types";
import { SalesChartView } from "./lib/views/sales-chart";

function SalesChartWidget() {
  const { app, data, hostContext, error } = useWidget<SalesSummary>("Sales chart");

  if (error) return <ConnectionError error={error} />;
  if (!app) return <Connecting />;
  if (!data) return <Waiting />;

  return <SalesChartView data={data} hostContext={hostContext} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SalesChartWidget />
  </StrictMode>,
);
