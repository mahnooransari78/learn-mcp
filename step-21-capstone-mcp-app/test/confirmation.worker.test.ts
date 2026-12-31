import { describe, expect, it } from "vitest";
import { ALICE, BOB, COMPANY_B, callTool, directory, listTools, textOf, toolResult } from "./helpers";

// Over the real server: a destructive or sensitive tool asks before it acts, a token is
// bound to the person and company it was issued to, and a client that declared elicitation
// gets a form the multi-round-trip way. The refusals themselves are covered in
// test/confirmation.test.ts; this file proves the wiring: the tools are gated, the SDK's
// request-state hook is installed, and nothing runs before confirmation.

const TIMEOUT = 60_000;

type Pending = {
  confirmation_required?: boolean;
  confirmation_token?: string;
  required_confirmation_word?: string;
  summary?: string;
  expires_in_seconds?: number;
};

type ToolSummary = {
  name: string;
  inputSchema?: { properties?: Record<string, unknown> };
  annotations?: { destructiveHint?: boolean };
};

const MEMBER_EMAIL = "staff.person@example.com";
const MANAGER_B = { user: "user_manager_b", org: COMPANY_B };
directory.add(COMPANY_B, MANAGER_B.user, "manager", "Mina Manager", "mina@example.com");

async function askRemove(id: number, options: { form?: boolean } = {}) {
  const { body } = await callTool(
    id,
    "remove_member",
    { email: MEMBER_EMAIL },
    ALICE,
    options.form ? { clientCapabilities: { elicitation: {} } } : {},
  );
  const result = toolResult(body);
  const pending = result?.structuredContent as Pending | undefined;
  return {
    result,
    state: (result as { requestState?: string } | null)?.requestState,
    token: pending?.confirmation_token ?? "",
  };
}

describe("sensitive tools ask before they act", () => {
  it("update_company_settings asks first and changes nothing", async () => {
    const { body } = await callTool(40, "update_company_settings", {
      currency: "USD",
      default_lead_time_days: 5,
      low_stock_email: null,
    }, ALICE);
    const result = toolResult(body);

    expect(result?.isError ?? false).toBe(false);
    const pending = result?.structuredContent as Pending;
    expect(pending.confirmation_required).toBe(true);
    expect(pending.summary).toMatch(/settings/i);
    expect(pending.required_confirmation_word).toBe("SETTINGS");
    expect(pending.confirmation_token).toMatch(/^v1\./);
    expect(pending.expires_in_seconds).toBe(300);
    // The text tells the model exactly how to retry, and that nothing changed yet.
    expect(textOf(result)).toMatch(/nothing has been changed yet/i);
    expect(textOf(result)).toMatch(/confirmation_token: v1\./);
    expect(textOf(result)).toMatch(/must type SETTINGS exactly/i);
    expect(textOf(result)).toMatch(/Never fill confirmation_word yourself/i);
  }, TIMEOUT);

  it("remove_member asks first and names what cannot be undone", async () => {
    const { result, token } = await askRemove(41);
    const pending = result?.structuredContent as Pending;
    expect(pending.confirmation_required).toBe(true);
    expect(pending.summary).toContain(MEMBER_EMAIL);
    expect(pending.summary).toMatch(/cannot be undone/i);
    expect(pending.required_confirmation_word).toBe(MEMBER_EMAIL);
    expect(token).toMatch(/^v1\./);
  }, TIMEOUT);

  it("a fallback retry without the exact word does not reach the handler", async () => {
    const { token } = await askRemove(53);

    // "yes" and a missing word must both be refused before the handler runs.
    for (const confirmationWord of ["yes", undefined]) {
      const { body } = await callTool(
        54,
        "remove_member",
        {
          email: MEMBER_EMAIL,
          confirmation_token: token,
          ...(confirmationWord === undefined ? {} : { confirmation_word: confirmationWord }),
        },
        ALICE,
      );
      const refused = toolResult(body);
      expect(refused?.isError).toBe(true);
      expect(textOf(refused)).toMatch(/nothing was changed/i);
      expect(textOf(refused)).toContain(MEMBER_EMAIL);
      expect(textOf(refused)).toMatch(/Never fill confirmation_word yourself/i);
    }
  }, TIMEOUT);

  it("a fallback retry with the exact typed word reaches the handler", async () => {
    const { token } = await askRemove(55);
    const { body } = await callTool(
      56,
      "remove_member",
      {
        email: MEMBER_EMAIL,
        confirmation_token: token,
        confirmation_word: MEMBER_EMAIL,
      },
      ALICE,
    );
    const result = toolResult(body);
    // The gate passed and the handler ran. The test auth double finds no such member, so
    // the handler answers with its ordinary not-found error, not a confirmation prompt.
    expect(result?.isError).toBe(true);
    expect(textOf(result)).toMatch(/No member with that email was found/i);
  }, TIMEOUT);

  it("staff cannot remove a member and are refused before confirmation", async () => {
    const { body } = await callTool(57, "remove_member", { email: MEMBER_EMAIL }, BOB);
    const result = toolResult(body);
    expect(result?.isError).toBe(true);
    expect(textOf(result)).toMatch(/403/);
    expect(textOf(result)).toMatch(/only company managers can remove members/i);
    expect((result?.structuredContent as Pending | undefined)?.confirmation_required).toBeUndefined();
  }, TIMEOUT);

  it("another company's manager cannot replay the token", async () => {
    const { token } = await askRemove(42);

    // The state is bound to Alice's company and user, so a manager of a different company
    // must be refused even though the tool, arguments and role are the same.
    const { body } = await callTool(
      43,
      "remove_member",
      { email: MEMBER_EMAIL, confirmation_token: token },
      MANAGER_B,
    );
    const replay = toolResult(body);
    expect(replay?.isError).toBe(true);
    expect(textOf(replay)).toMatch(/invalid or has expired|different person or company/i);
  }, TIMEOUT);

  it("a client that declared elicitation gets a form naming the word", async () => {
    const { result: asked } = await askRemove(44, { form: true });
    const result = asked as {
      resultType?: string;
      inputRequests?: Record<string, { params?: { mode?: string; message?: string } }>;
      requestState?: string;
    };
    expect(result?.resultType).toBe("input_required");
    expect(result?.inputRequests?.confirm?.params?.mode).toBe("form");
    expect(result?.inputRequests?.confirm?.params?.message).toContain(
      `type ${MEMBER_EMAIL} exactly`,
    );
    expect(typeof result.requestState).toBe("string");
  }, TIMEOUT);

  it("a confirmed form retry passes the gate and reaches the handler", async () => {
    const formClient = { clientCapabilities: { elicitation: {} } };
    const { state } = await askRemove(45, { form: true });

    const retried = await callTool(
      46,
      "remove_member",
      { email: MEMBER_EMAIL },
      ALICE,
      {
        ...formClient,
        requestState: state,
        inputResponses: {
          confirm: { action: "accept", content: { confirmation: MEMBER_EMAIL } },
        },
      },
    );
    // The gate passed and the handler ran. The test auth double finds no such member, so
    // the handler answers with its ordinary not-found error, not a confirmation prompt.
    const result = toolResult(retried.body);
    expect(result?.isError).toBe(true);
    expect(textOf(result)).toMatch(/No member with that email was found/i);
    expect((result?.structuredContent as Pending | undefined)?.confirmation_required).toBeUndefined();
  }, TIMEOUT);

  it("a declined form changes nothing", async () => {
    const formClient = { clientCapabilities: { elicitation: {} } };
    const { state } = await askRemove(47, { form: true });

    const retried = await callTool(
      48,
      "remove_member",
      { email: MEMBER_EMAIL },
      ALICE,
      {
        ...formClient,
        requestState: state,
        inputResponses: { confirm: { action: "decline" } },
      },
    );
    const declined = toolResult(retried.body);
    expect(declined?.isError).toBe(true);
    expect(textOf(declined)).toMatch(/declined or cancelled/i);
  }, TIMEOUT);

  it("an edited state is refused before the tool runs", async () => {
    const { state } = await askRemove(49, { form: true });
    const signed = state ?? "";
    // Flip one character of the signed payload: the HMAC no longer matches.
    const index = 20;
    const tampered = signed.slice(0, index) + (signed[index] === "A" ? "B" : "A") + signed.slice(index + 1);

    const { body } = await callTool(
      50,
      "remove_member",
      { email: MEMBER_EMAIL },
      ALICE,
      {
        clientCapabilities: { elicitation: {} },
        requestState: tampered,
        inputResponses: {
          confirm: { action: "accept", content: { confirmation: MEMBER_EMAIL } },
        },
      },
    );

    // The server's requestState.verify hook rejects it, so the handler never runs: the
    // client gets the protocol error the spec defines for invalid state.
    expect(body?.error?.code).toBe(-32602);
    expect(body?.error?.message).toMatch(/Invalid or expired requestState/i);
    expect(body?.error?.data?.reason).toBe("invalid_request_state");
  }, TIMEOUT);

  it("every tool that can destroy data accepts the confirmation token", async () => {
    const { body } = await listTools(52);
    const tools = (body?.result as { tools: ToolSummary[] }).tools;

    // The tools whose annotations say they can destroy data, plus the irreversible ones that
    // are not destructive in that sense: they replace company settings.
    const irreversible = ["remove_member", "update_company_settings"];
    const destructive = tools
      .filter((tool) => tool.annotations?.destructiveHint === true)
      .map((tool) => tool.name);

    for (const name of [...new Set([...destructive, ...irreversible])]) {
      const tool = tools.find((candidate) => candidate.name === name);
      expect(tool, `${name} must be registered`).toBeDefined();
      expect(Object.keys(tool?.inputSchema?.properties ?? {})).toContain("confirmation_token");
      expect(Object.keys(tool?.inputSchema?.properties ?? {})).toContain("confirmation_word");
    }
  }, TIMEOUT);
});
