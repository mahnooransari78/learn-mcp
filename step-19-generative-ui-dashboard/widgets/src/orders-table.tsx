import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ConnectionError, Connecting, Waiting, useWidget } from "./lib/app";
import type { OrderPage } from "./lib/types";
import { OrdersTableView } from "./lib/views/orders-table";

function OrdersTableWidget() {
  const { app, data, input, hostContext, error } = useWidget<OrderPage>("Orders table");

  if (error) return <ConnectionError error={error} />;
  if (!app) return <Connecting />;
  if (!data) return <Waiting />;

  return (
    <OrdersTableView
      data={data}
      input={input}
      app={app}
      hostContext={hostContext}
    />
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <OrdersTableWidget />
  </StrictMode>,
);
