import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ConnectionError, Connecting, Waiting, useWidget } from "./lib/app";
import type { PurchaseOrderCardData } from "./lib/types";
import { PurchaseOrderCardView } from "./lib/views/purchase-order-card";

function PurchaseOrderCardWidget() {
  const { app, data, hostContext, error } = useWidget<PurchaseOrderCardData>(
    "Purchase order card",
  );

  if (error) return <ConnectionError error={error} />;
  if (!app) return <Connecting />;
  if (!data) return <Waiting />;

  return (
    <PurchaseOrderCardView data={data} app={app} hostContext={hostContext} />
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PurchaseOrderCardWidget />
  </StrictMode>,
);
