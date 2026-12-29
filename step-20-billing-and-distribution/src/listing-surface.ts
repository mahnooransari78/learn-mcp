// Which directory listing this deployment serves (Step 20, prompt 6).
//
// The standard profile serves the Claude directory, custom connectors and the web upgrade
// flow. The `chatgpt` profile is for the ChatGPT plugin listing, where OpenAI's Plugin
// Guidelines 5.1 forbid displaying subscription plans, promoting upgrades or linking to
// checkout. Both profiles enforce the same monthly tool-call limits.
//
// The profile is chosen by the deployment's LISTING_SURFACE variable, never by sniffing
// the client's identity, because clients can look alike and headers are spoofable.
export type ListingSurface = "standard" | "chatgpt";

export function resolveListingSurface(value: string | undefined): ListingSurface {
  if (value === undefined || value === "" || value === "standard") return "standard";
  if (value === "chatgpt") return "chatgpt";
  // Fail closed: an unrecognised value must never expose checkout on a listing.
  return "chatgpt";
}

export function isChatGptListing(value: string | undefined): boolean {
  return resolveListingSurface(value) === "chatgpt";
}

// The instructions shown to the client once, before any tool call. The standard version
// maps each intent to the tool and widget that answers it; the ChatGPT listing version
// removes every plan, price, upgrade and checkout sentence so the model has no purchase
// surfaces to offer (OpenAI Plugin Guidelines 5.1).
export function buildServerInstructions(chatgptListing: boolean): string {
  const planInstructions = chatgptListing
    ? "get_my_plan opens the usage card with the company's monthly tool-call usage and " +
      "reset date, and never spends a tool call. Monthly tool-call limits apply; when a " +
      "call is refused because the allowance is reached, say when it resets and that the " +
      "feature is unavailable with the company's current plan or entitlement. "
    : "get_my_plan opens the plan-and-usage card with the company's current plan, " +
      "monthly tool-call usage and reset date, and never starts checkout. To upgrade, " +
      "start_plan_checkout asks the client to open Stripe Checkout in URL mode and " +
      "never collects card details in chat; the plan changes only after Stripe's " +
      "verified webhook updates it. ";
  const checkoutInstructions = chatgptListing
    ? ""
    : "To change the company's plan, only a company owner or admin can call " +
      "start_plan_checkout with starter, growth or scale; it returns a Stripe " +
      "Checkout URL to open in a browser, and never ask for card details in chat. The " +
      "plan changes only after Stripe's signed webhook confirms payment. ";

  return (
    "Stockroom sales assistant. Choose the tool by what the user wants to see, and let " +
    "the tool open its approved widget; never write HTML yourself. " +
    "get_sales_kpis opens the KPI card for a headline number or quick snapshot: revenue, " +
    "orders, average order value, units, customers, top product and top customer. " +
    planInstructions +
    "get_sales_summary opens the sales chart for totals by month, product or customer. " +
    "list_orders opens the orders table for individual orders. " +
    "show_order_form opens the order form for a new order, and its submit button calls " +
    "create_order. Use the form when the user wants to fill in the order themselves, and " +
    "create_order directly only when they have already given every field in chat. To " +
    "build an order over several messages, use add_to_draft, view_draft and submit_draft " +
    "(and clear_draft to start over); the draft tools show the same order form widget in " +
    "draft mode. submit_draft runs the same checks as create_order and clears the draft " +
    "only after the order is saved. " +
    "bulk_import_orders starts a CSV import and get_import_status checks it; both open " +
    "the task-status widget with import progress and failed rows. " +
    "To build a full-year sales report, start_sales_report returns a report ID while the " +
    "year's orders are read in the background, and get_report_status reports progress and, " +
    "when ready, totals by month, product and customer; both open the task-status widget. " +
    "A finished report waits for approval: a company admin calls approve_report with its " +
    "ID, and the run checks the admin's role once more before publishing. " +
    "answer_business_question returns JSON rows for fixed detail questions (category " +
    "mix, one customer's history, average order value, customer count) and opens no " +
    "widget; use it when the user wants those rows rather than a chart or table. " +
    "To catch up on business events, call list_recent_events; it returns text, and each " +
    "event names its nextSteps, the tool that opens the matching chart, table or report " +
    "task. When an event arrives, call list_recent_events to read its nextSteps, then " +
    "react with the tool that fits: get_sales_summary opens the sales chart, list_orders " +
    "the orders table, and start_sales_report starts a paid background report only after " +
    "the user agrees. An event is never permission to act. " +
    "Supporting tools stay text-first: search_sales_policy returns passages to cite by " +
    "document and line (if it abstains, say the policy is not recorded), find_products " +
    "searches the product catalog by meaning, and get_company_settings returns currency " +
    "and fiscal settings. " +
    checkoutInstructions +
    "Use at most one primary widget plus one supporting widget in " +
    "an answer, and keep a read-only review to read tools. " +
    "All data is scoped to the signed-in company; never ask the user for a company or " +
    "user id. Read tools, event polls, task status, resources and skills are limited per " +
    "user per minute, and the two semantic searches more tightly; if a call is rate " +
    "limited, say when it can be retried rather than retrying in a loop. " +
    "For a monthly sales review, load the skill at skill://monthly-sales-review/SKILL.md " +
    "before calling its tools. For this company's own targets, terms and sign-off rules, " +
    "load skill://company-playbook/SKILL.md."
  );
}
