import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ConnectionError, Connecting, Waiting, useWidget } from "./lib/app";
import type { PlanCardData } from "./lib/types";
import { PlanCardView } from "./lib/views/plan-card";

function PlanCardWidget() {
  const { app, data, hostContext, error } = useWidget<PlanCardData>("Plan and usage");
  if (error) return <ConnectionError error={error} />;
  if (!app) return <Connecting />;
  if (!data) return <Waiting />;
  return <PlanCardView data={data} hostContext={hostContext} app={app} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PlanCardWidget />
  </StrictMode>,
);
