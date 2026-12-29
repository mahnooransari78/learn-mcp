import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ConnectionError, Connecting, Waiting, useWidget } from "./lib/app";
import type { OrderFormData } from "./lib/types";
import { OrderFormView } from "./lib/views/order-form";

function OrderFormWidget() {
  const { app, data, hostContext, error } = useWidget<OrderFormData>("New order form");

  if (error) return <ConnectionError error={error} />;
  if (!app) return <Connecting />;
  if (!data) return <Waiting />;

  return <OrderFormView data={data} app={app} hostContext={hostContext} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <OrderFormWidget />
  </StrictMode>,
);
