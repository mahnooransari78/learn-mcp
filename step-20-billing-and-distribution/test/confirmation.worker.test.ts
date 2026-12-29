import { describe, expect, it } from "vitest";
import { ALICE, CAROL, callTool, listTools, textOf, toolResult } from "./helpers";

// Step 16, prompt 4, over the real server: a destructive tool over HTTP asks before it
// acts, a token is bound to the person and company it was issued to, and a client that
// declared elicitation gets a form the multi-round-trip way. The refusals themselves are
// covered in test/confirmation.test.ts; this file proves the wiring: the tools are gated,
// the SDK's request-state hook is installed, and nothing runs before confirmation.

const TIMEOUT = 60_000;

type Pending = {
  confirmation_required?: boolean;
  confirmation_token?: string;
  summary?: string;
  expires_in_seconds?: number;
};

type ToolSummary = {
  name: string;
  inputSchema?: { properties?: Record<string, unknown> };
  annotations?: { destructiveHint?: boolean };
};

async function askClearDraft(id: number): Promise<{
  state: string | undefined;
  token: string;
  message: string;
}> {
  const { body } = await callTool(id, "clear_draft", {}, ALICE);
  const result = toolResult(body);
  const pending = result?.structuredContent as Pending | undefined;
  return {
    state: (result as { requestState?: string } | null)?.requestState,
    token: pending?.confirmation_token ?? "",
    message: textOf(result),
  };
}

describe("destructive tools ask before they act", () => {
  it("clear_draft asks first and changes nothing", async () => {
    const { body } = await callTool(41, "clear_draft", {}, ALICE);
    const result = toolResult(body);

    expect(result?.isError ?? false).toBe(false);
    const pending = result?.structuredContent as Pending;
    expect(pending.confirmation_required).toBe(true);
    expect(pending.summary).toMatch(/draft/i);
    expect(pending.confirmation_token).toMatch(/^v1\./);
    expect(pending.expires_in_seconds).toBe(300);
    // The text tells the model exactly how to retry, and that nothing changed yet.
    expect(textOf(result)).toMatch(/nothing has been changed yet/i);
    expect(textOf(result)).toMatch(/confirmation_token: v1\./);
  }, TIMEOUT);

  it("sending the token back completes the same call", async () => {
    const { token } = await askClearDraft(42);
    expect(token).not.toBe("");

    const { body } = await callTool(43, "clear_draft", { confirmation_token: token }, ALICE);
    expect(toolResult(body)?.structuredContent).toEqual({ cleared: true });
  }, TIMEOUT);

  it("another company cannot replay the token", async () => {
    const { token } = await askClearDraft(44);

    // Carol is a member of a different company. The state is bound to Alice's company and
    // user, so it must be refused even though the tool and arguments are the same.
    const { body } = await callTool(45, "clear_draft", { confirmation_token: token }, CAROL);
    const replay = toolResult(body);
    expect(replay?.isError).toBe(true);
    expect(textOf(replay)).toMatch(/invalid or has expired|different person or company/i);
  }, TIMEOUT);

  it("a client that declared elicitation gets a form, and its answer runs the tool", async () => {
    const formClient = { clientCapabilities: { elicitation: {} } };

    const asked = toolResult((await callTool(46, "clear_draft", {}, ALICE, formClient)).body) as {
      resultType?: string;
      inputRequests?: Record<string, { params?: { mode?: string; message?: string } }>;
      requestState?: string;
    };
    expect(asked?.resultType).toBe("input_required");
    expect(asked?.inputRequests?.confirm?.params?.mode).toBe("form");
    expect(asked?.inputRequests?.confirm?.params?.message).toMatch(/type CLEAR exactly/);
    expect(typeof asked.requestState).toBe("string");

    const retried = await callTool(47, "clear_draft", {}, ALICE, {
      ...formClient,
      requestState: asked.requestState,
      inputResponses: { confirm: { action: "accept", content: { confirmation: "CLEAR" } } },
    });
    expect(toolResult(retried.body)?.structuredContent).toEqual({ cleared: true });
  }, TIMEOUT);

  it("a declined form changes nothing", async () => {
    const formClient = { clientCapabilities: { elicitation: {} } };
    const asked = toolResult((await callTool(48, "clear_draft", {}, ALICE, formClient)).body) as {
      requestState?: string;
    };

    const retried = await callTool(49, "clear_draft", {}, ALICE, {
      ...formClient,
      requestState: asked.requestState,
      inputResponses: { confirm: { action: "decline" } },
    });
    const declined = toolResult(retried.body);
    expect(declined?.isError).toBe(true);
    expect(textOf(declined)).toMatch(/declined or cancelled/i);
  }, TIMEOUT);

  it("an edited state is refused before the tool runs", async () => {
    const formClient = { clientCapabilities: { elicitation: {} } };
    const asked = toolResult((await callTool(50, "clear_draft", {}, ALICE, formClient)).body) as {
      requestState?: string;
    };
    const state = asked.requestState ?? "";
    // Flip one character of the signed payload: the HMAC no longer matches.
    const index = 20;
    const tampered = state.slice(0, index) + (state[index] === "A" ? "B" : "A") + state.slice(index + 1);

    const { body } = await callTool(51, "clear_draft", {}, ALICE, {
      ...formClient,
      requestState: tampered,
      inputResponses: { confirm: { action: "accept", content: { confirmation: "CLEAR" } } },
    });

    // The server's requestState.verify hook rejects it, so the handler never runs: the
    // client gets the protocol error the spec defines for invalid state.
    expect(body?.error?.code).toBe(-32602);
    expect(body?.error?.message).toMatch(/Invalid or expired requestState/i);
    expect(body?.error?.data?.reason).toBe("invalid_request_state");
  }, TIMEOUT);

  it("start_sales_report asks before spending a paid background run", async () => {
    // A form-capable client gets the elicitation itself, so this also proves the word the
    // person must type. No report row or Workflow instance is created before the answer.
    const { body } = await callTool(61, "start_sales_report", {}, ALICE, {
      clientCapabilities: { elicitation: {} },
    });
    const asked = toolResult(body) as {
      resultType?: string;
      structuredContent?: unknown;
      inputRequests?: Record<string, { params?: { message?: string } }>;
    };
    expect(asked?.resultType).toBe("input_required");
    expect(asked?.inputRequests?.confirm?.params?.message).toMatch(/type REPORT exactly/);
    expect(asked?.inputRequests?.confirm?.params?.message).toMatch(/monthly (plan usage|limit)/i);
    expect(asked?.structuredContent).toBeUndefined();
  }, TIMEOUT);

  it("embed_products asks before spending Workers AI credit", async () => {
    const { body } = await callTool(62, "embed_products", {}, ALICE, {
      clientCapabilities: { elicitation: {} },
    });
    const asked = toolResult(body) as {
      resultType?: string;
      structuredContent?: unknown;
      inputRequests?: Record<string, { params?: { message?: string } }>;
    };
    expect(asked?.resultType).toBe("input_required");
    expect(asked?.inputRequests?.confirm?.params?.message).toMatch(/type EMBED exactly/);
    expect(asked?.structuredContent).toBeUndefined();
  }, TIMEOUT);

  it("every tool that can destroy data accepts the confirmation token", async () => {
    const { body } = await listTools(52);
    const tools = (body?.result as { tools: ToolSummary[] }).tools;

    // The tools whose annotations say they can destroy data, plus the irreversible ones that
    // are not destructive in that sense: they publish, replace or grant access.
    const irreversible = [
      "remove_member",
      "bulk_import_orders",
      "add_policy_document",
      "update_company_settings",
      "update_company_playbook",
      "link_company_oidc_provider",
      "approve_report",
      "clear_draft",
      // Additive, but costly and irreversible at volume: a report spends paid background
      // compute, and an embedding run spends Workers AI credit, with no undo.
      "start_sales_report",
      "embed_products",
    ];
    const destructive = tools
      .filter((tool) => tool.annotations?.destructiveHint === true)
      .map((tool) => tool.name);

    for (const name of [...new Set([...destructive, ...irreversible])]) {
      const tool = tools.find((candidate) => candidate.name === name);
      expect(tool, `${name} must be registered`).toBeDefined();
      expect(Object.keys(tool?.inputSchema?.properties ?? {})).toContain("confirmation_token");
    }
  }, TIMEOUT);
});
