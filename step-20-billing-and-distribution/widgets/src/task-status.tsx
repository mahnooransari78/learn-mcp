import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ConnectionError, Connecting, Waiting, useWidget } from "./lib/app";
import { ReportView, type TaskStatusData } from "./lib/views/report";

function ReportWidget() {
  const { app, data, hostContext, error } = useWidget<TaskStatusData>("Report");

  if (error) return <ConnectionError error={error} />;
  if (!app) return <Connecting />;
  if (!data) return <Waiting />;

  return <ReportView data={data} hostContext={hostContext} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ReportWidget />
  </StrictMode>,
);
