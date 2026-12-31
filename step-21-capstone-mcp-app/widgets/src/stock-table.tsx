import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ConnectionError, Connecting, Waiting, useWidget } from "./lib/app";
import type { StockPage } from "./lib/types";
import { StockTableView } from "./lib/views/stock-table";

function StockTableWidget() {
  const { app, data, input, hostContext, error } = useWidget<StockPage>("Stock table");

  if (error) return <ConnectionError error={error} />;
  if (!app) return <Connecting />;
  if (!data) return <Waiting />;

  return (
    <StockTableView
      data={data}
      input={input}
      app={app}
      hostContext={hostContext}
    />
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <StockTableWidget />
  </StrictMode>,
);
