import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ConnectionError, Connecting, Waiting, useWidget } from "./lib/app";
import type { ReorderPage } from "./lib/types";
import { ReorderFormView } from "./lib/views/reorder-form";

function ReorderFormWidget() {
  const { app, data, input, hostContext, error } = useWidget<ReorderPage>("Reorder form");

  if (error) return <ConnectionError error={error} />;
  if (!app) return <Connecting />;
  if (!data) return <Waiting />;

  return (
    <ReorderFormView
      data={data}
      input={input}
      app={app}
      hostContext={hostContext}
    />
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ReorderFormWidget />
  </StrictMode>,
);
