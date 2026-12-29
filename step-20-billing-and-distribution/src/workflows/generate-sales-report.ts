// The year-end sales report, as a durable Cloudflare Workflow inside the MCP server.
//
// A Worker request cannot hold a job that reads a year of orders in pages: it would time
// out, and anything held in memory would vanish. So the work is a list of named steps.
// Workflows saves each step's result; if the instance crashes, is redeployed or hibernates,
// run() starts again and every finished step returns its saved result instead of redoing
// the work.
//
// Each step below says why it is safe to run twice. The short version:
//   * the reads are reads (the year and the pages cannot change what they return later,
//     because their results are saved);
//   * the writes are upserts or guarded updates keyed by (org_id, report_id), so repeating
//     them cannot duplicate a row or overwrite a finished report;
//   * decisions that affect which steps run come from saved step results, never from the
//     clock or a fresh query.
//
// The person who started the run is re-checked in D1 inside each step that reads company
// data or records progress, not just at the start and at publish time. A run can sleep for
// a day before it starts and take minutes per page, so removal has to take effect on the
// next step rather than whenever the run happens to finish.
//
// Step by step:
//   * "check access"              reads D1 only; its one write is an upsert.
//   * "count this year's orders"  COUNT is a read; the row write is an upsert that leaves a
//                                 finished report alone.
//   * "read and total orders page N"  a read plus pure maths; the saved result means a
//                                 replay does not read the page again.
//   * "record progress after page N"  stores absolute counts, not increments, so the second
//                                 run writes the same numbers.
//   * "merge the page totals"     pure function of the saved page results.
//   * "save the report for approval"  an UPDATE that only matches a row still being built.
//   * "wait for an admin's approval"  a wait, not work: nothing is written while it waits.
//   * "re-check rights and publish"   reads D1, then one guarded UPDATE. A refused check
//                                 writes the refusal instead.
//   * "mark the report as failed" an upsert that never touches a published report.
//
// While a run waits for approval the instance is `waiting`: the platform keeps its saved
// steps and hibernates it, so it uses no CPU and takes no concurrency slot, and it can wait
// while the Worker is redeployed. An approval event sent before the run reaches the wait is
// buffered. When the event arrives (or the window closes) the instance wakes and replays
// `run()` from the top: every earlier step returns its saved result, so only the step after
// the wait runs. If no approval arrives within APPROVAL_WINDOW the wait throws, and the run
// records `expired` and ends without publishing.
//
// The tools that start, read and approve a run live in src/tools; this class is the run.

import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";
import type { OrderCursor } from "../sales/cursor";
import type { TenantContext } from "../db/tenant";
import { SUBSCRIPTION_CANCELLED_REASON } from "../billing/subscription";
import {
  APPROVAL_WINDOW,
  CONFIRM_WINDOW,
  approvalEventSchema,
  checkActiveSubscription,
  checkApprovalRights,
  checkConfirmationRights,
  checkStarterMembership,
  confirmationEventSchema,
  REPORT_APPROVAL_EVENT,
  REPORT_CONFIRM_EVENT,
  STARTER_REMOVED_REASON,
} from "./approval";
import { directoryFromEnv, tenantContextFromEnv } from "./deps";
import { reportParamsSchema, MAX_SCHEDULE_AHEAD_MS, type ReportParams, type ReportRun } from "./params";
import { aggregatePage, mergePages, type PageTotals } from "./report-summary";
import {
  countOrders,
  latestSalesYear,
  markReportAwaitingConfirmation,
  markReportStopped,
  MAX_ORDERS,
  MAX_PAGES,
  PAGE_SIZE,
  publishReport,
  readOrdersPage,
  saveProgress,
  saveReportForApproval,
  upsertReport,
} from "./report-store";
import { safeErrorMessage } from "../tools/errors";

// Neon can be cold or briefly unavailable; five attempts, five seconds apart, is patient
// without letting one stuck page hold the run for long.
const DB_STEP = {
  retries: { limit: 5, delay: "5 seconds", backoff: "exponential" },
  timeout: "2 minutes",
} as const;

const FAILED_REASON =
  "The report could not be built, so nothing was saved as a finished report. " +
  "Try again; if it keeps failing, ask Stockroom support to check the run.";

// Thrown when a mid-run check finds the person who started the report has left the company.
//
// NonRetryableError stops the step from retrying: no amount of retrying brings the person
// back, and the report must not be built for someone who can no longer see it. The subclass
// is what tells stopAfterFailure to record `refused` with STARTER_REMOVED_REASON instead of
// a generic failure, because the task store maps exactly that pair to `cancelled`. Nothing
// broke; the answer can simply never come.
class StarterRemovedError extends NonRetryableError {
  constructor() {
    super(STARTER_REMOVED_REASON);
  }
}

// Thrown when a mid-run check finds the company's subscription was cancelled (a Stripe
// customer.subscription.deleted webhook while the report was queued, reading or waiting).
// Like StarterRemovedError, stopAfterFailure records `refused` with the shared reason so
// the task store reports it as cancelled rather than failed.
class SubscriptionCancelledError extends NonRetryableError {
  constructor() {
    super(SUBSCRIPTION_CANCELLED_REASON);
  }
}

// Re-checks the starter's current membership in D1. The role captured when the tool
// answered is not authority: the run can sleep for a day (or wait a week for an approval),
// so this is called inside the same step as each consequential action it guards.
async function requireStarterMembership(env: Env, access: { orgId: string; userId: string }): Promise<void> {
  const decision = await checkStarterMembership(directoryFromEnv(env), {
    orgId: access.orgId,
    starterId: access.userId,
  });
  if (!decision.allowed) {
    throw new StarterRemovedError();
  }
}

// Re-checks the company's plan row inside each step that reads company data or writes
// progress. A subscription cancelled while the report was queued must stop the work at the
// next run-time check, not finish on a plan the company no longer has.
async function requireActiveSubscription(ctx: TenantContext): Promise<void> {
  const decision = await checkActiveSubscription(ctx);
  if (!decision.allowed) {
    throw new SubscriptionCancelledError();
  }
}

export class GenerateSalesReportWorkflow extends WorkflowEntrypoint<Env, ReportParams> {
  async run(event: WorkflowEvent<ReportParams>, step: WorkflowStep) {
    // Step 1 checks the caller and normalises everything the later steps rely on.
    //
    // Idempotent because it only reads D1, and because the one write it can make (marking
    // a removed user's report refused) is an upsert keyed by (org_id, report_id).
    const access = await step.do("check access", DB_STEP, async (): Promise<ReportRun> => {
      const parsed = reportParamsSchema.safeParse(event.payload);
      if (!parsed.success) {
        // Nothing safe to write against: a payload without a valid company id must not
        // reach a database. The instance ends errored, which is visible in the dashboard.
        throw new NonRetryableError(
          "The report was started with invalid parameters. Start it again from the sales report tool.",
        );
      }

      const { tenant, reportId, year, startAt } = parsed.data;
      const directory = directoryFromEnv(this.env);
      const role = await directory.roleOf(tenant.orgId, tenant.userId);

      // Re-checked at run time, not trusted from when the tool answered: the user may have
      // been removed in between. The report row the tool created must not wait forever.
      if (role === null) {
        await stopReport(this.env, {
          orgId: tenant.orgId,
          reportId,
          userId: tenant.userId,
          year: year ?? null,
          status: "refused",
          reason: STARTER_REMOVED_REASON,
        });
        throw new NonRetryableError(STARTER_REMOVED_REASON);
      }

      let startAtMs: number | null = null;
      if (startAt) {
        const parsedMs = Date.parse(startAt);
        if (Number.isNaN(parsedMs)) {
          const reason = "startAt is not a valid date and time.";
          await stopReport(this.env, {
            orgId: tenant.orgId,
            reportId,
            userId: tenant.userId,
            year: year ?? null,
            status: "refused",
            reason,
          });
          throw new NonRetryableError(reason);
        }
        startAtMs = parsedMs;
      }

      // Workflows can sleep at most 365 days. Refusing here is better than letting
      // sleepUntil fail after the run has already been recorded.
      if (startAtMs !== null && startAtMs - Date.now() > MAX_SCHEDULE_AHEAD_MS) {
        const reason = "A sales report can be scheduled at most one year ahead.";
        await stopReport(this.env, {
          orgId: tenant.orgId,
          reportId,
          userId: tenant.userId,
          year: year ?? null,
          status: "refused",
          reason,
        });
        throw new NonRetryableError(reason);
      }

      // Keep the sleep decision in the saved result, not in the clock. On a replay this
      // value is returned as saved, so the run takes the same branch it took before.
      return {
        orgId: tenant.orgId,
        userId: tenant.userId,
        reportId,
        year: year ?? null,
        sleepUntil: startAtMs !== null && startAtMs > Date.now() ? startAtMs : null,
      };
    });

    let resolvedYear: number | null = access.year;

    try {
      // A saved pause. Nothing runs while the instance waits, and neither sleep nor
      // hibernation loses the run. A report queued for 1 January simply starts then.
      if (access.sleepUntil !== null) {
        try {
          await step.sleepUntil("wait for the scheduled start", access.sleepUntil);
        } catch (error) {
          // sleepUntil throws when its deadline has already passed. That can happen when a
          // queued instance starts late, after the moment it was meant to run. A missed
          // schedule should build the report now, not fail the run: nothing was waited on,
          // so continuing is the same on every replay.
          console.warn("Sales report schedule was in the past; running now", {
            operation: "sales_report.workflow.sleep",
            error: safeErrorMessage(error),
          });
        }
      }

      // Step 2 counts the year and records the run as building.
      //
      // Idempotent: COUNT is a read, and the row write is an upsert that resets progress
      // only while the report is still being built.
      const counted = await step.do("count this year's orders", DB_STEP, async () => {
        // The run may have slept since "check access". Re-check before reading this
        // company's data, so a person removed while the report was scheduled cannot still
        // have a report built for them.
        await requireStarterMembership(this.env, access);
        const ctx = await tenantContextFromEnv(this.env, access.orgId);
        await requireActiveSubscription(ctx);
        const year = access.year ?? (await latestSalesYear(ctx)) ?? new Date().getUTCFullYear();

        // The year is data-derived, so check it here rather than trusting the tool.
        const nextYear = new Date().getUTCFullYear() + 1;
        if (year < 2000 || year > nextYear) {
          throw new NonRetryableError(
            `A sales report needs a year between 2000 and ${nextYear}. Ask for a different year.`,
          );
        }

        const ordersTotal = await countOrders(ctx, year);
        if (ordersTotal > MAX_ORDERS) {
          // A year with more orders than one report can read. Instead of failing, park the
          // run and ask the person who started it to confirm. The run sleeps while it waits;
          // the client polls tasks/get and answers via tasks/update.
          await markReportAwaitingConfirmation(ctx, {
            reportId: access.reportId,
            userId: access.userId,
            year,
            ordersTotal,
          });

          let confirmEvent: { payload: unknown } | null = null;
          try {
            confirmEvent = await step.waitForEvent("confirm large report", {
              type: REPORT_CONFIRM_EVENT,
              timeout: CONFIRM_WINDOW,
            });
          } catch (error) {
            // No confirmation arrived before the window closed. Mark the report expired and
            // end the run without building anything.
            await step.do("record confirmation timeout", DB_STEP, async () => {
              const confirmCtx = await tenantContextFromEnv(this.env, access.orgId);
              await markReportStopped(confirmCtx, {
                reportId: access.reportId,
                userId: access.userId,
                year,
                status: "expired",
                reason:
                  "No confirmation was received before the time limit, so the large report was not built.",
              });
              return { expired: true };
            });
            return { year, ordersTotal, status: "awaiting_confirmation" as const, expired: true };
          }

          // Validate the confirmation payload. Events can be sent through the CLI as well as
          // through tasks/update, so never trust the payload shape.
          const parsedConfirm = confirmationEventSchema.safeParse(confirmEvent.payload);
          if (!parsedConfirm.success) {
            await step.do("refuse invalid confirmation", DB_STEP, async () => {
              const confirmCtx = await tenantContextFromEnv(this.env, access.orgId);
              await markReportStopped(confirmCtx, {
                reportId: access.reportId,
                userId: access.userId,
                year,
                status: "refused",
                reason: "The confirmation event was invalid, so the report was not built.",
              });
              return { refused: true };
            });
            return { year, ordersTotal, status: "refused" as const, confirmed: false };
          }

          const confirmation = parsedConfirm.data;

          // The answer must come from the same user who started the task, and that person
          // must still be in the company: they may have been removed while the run slept.
          // The confirmerId is set server-side from the verified token in tasks/update, so
          // the client cannot forge it. Both checks live in approval.ts next to the
          // publish gate, and the reason they return is what the Tasks extension reads back
          // to decide whether the task was cancelled or failed.
          const rights = await checkConfirmationRights(directoryFromEnv(this.env), {
            orgId: access.orgId,
            starterId: access.userId,
            confirmerId: confirmation.confirmerId,
          });
          if (!rights.allowed) {
            await step.do("refuse confirmation", DB_STEP, async () => {
              const confirmCtx = await tenantContextFromEnv(this.env, access.orgId);
              await markReportStopped(confirmCtx, {
                reportId: access.reportId,
                userId: access.userId,
                year,
                status: "refused",
                reason: rights.reason,
              });
              return { refused: true };
            });
            return { year, ordersTotal, status: "refused" as const, confirmed: false };
          }

          if (!confirmation.confirmed) {
            await step.do("refuse declined confirmation", DB_STEP, async () => {
              const confirmCtx = await tenantContextFromEnv(this.env, access.orgId);
              await markReportStopped(confirmCtx, {
                reportId: access.reportId,
                userId: access.userId,
                year,
                status: "refused",
                reason: "The report was not confirmed and will not be built.",
              });
              return { refused: true };
            });
            return { year, ordersTotal, status: "refused" as const, confirmed: false };
          }

          // Confirmed: fall through to upsert the report as building and continue reading.
        }

        await upsertReport(ctx, {
          reportId: access.reportId,
          userId: access.userId,
          year,
          ordersTotal,
        });

        return { year, ordersTotal };
      });
      resolvedYear = counted.year;

      // If the large-report confirmation was declined, expired, or refused, the run ends
      // here. The report row already carries the final status (written inside step.do
      // above), so we just return the outcome.
      if ("status" in counted && counted.status !== undefined) {
        return {
          report_id: access.reportId,
          status: counted.status === "awaiting_confirmation" ? "expired" : counted.status,
          year: counted.year,
        };
      }

      // A year with no orders is a real answer, not an error. Record it and finish, so the
      // model can say "no orders were recorded in 2024" instead of "the report failed".
      if (counted.ordersTotal === 0) {
        await step.do("record a year with no orders", DB_STEP, async () => {
          const ctx = await tenantContextFromEnv(this.env, access.orgId);
          await markReportStopped(ctx, {
            reportId: access.reportId,
            userId: access.userId,
            year: counted.year,
            status: "no_data",
            reason: `No orders were recorded in ${counted.year}.`,
          });
          return { marked: true };
        });
        return { report_id: access.reportId, status: "no_data", year: counted.year };
      }

      // Steps 3 and 4, repeated once per page.
      //
      // The page read and its totals share one step, so a retry re-reads only that page and
      // returns the same shape. The query is a plain read; the saved result means a replay
      // does not read the page again. Names include the page number so the instance's
      // history reads like a table of contents.
      const pages: PageTotals[] = [];
      let ordersDone = 0;
      let cursor: OrderCursor | null = null;

      for (let page = 1; ; page += 1) {
        if (page > MAX_PAGES) {
          throw new NonRetryableError(
            `The report reached its ${MAX_PAGES}-page limit before finishing. Ask Stockroom support to raise MAX_PAGES.`,
          );
        }

        const pageResult = await step.do(`read and total orders page ${page}`, DB_STEP, async () => {
          const ctx = await tenantContextFromEnv(this.env, access.orgId);
          const read = await readOrdersPage(ctx, counted.year, cursor, PAGE_SIZE);
          return {
            totals: aggregatePage(read.orders, read.lines),
            next_cursor: read.next_cursor,
          };
        });

        pages.push(pageResult.totals);
        ordersDone += pageResult.totals.orders_done;

        // A tiny write step of its own: absolute counts, so running it twice is the same
        // as running it once. This is what makes progress visible while the run continues.
        await step.do(`record progress after page ${page}`, DB_STEP, async () => {
          // A run can take minutes. Check again before each write that records progress
          // (and before the reads that lead to it are continued), so removal takes effect
          // on the next page rather than only at publish time.
          await requireStarterMembership(this.env, access);
          const ctx = await tenantContextFromEnv(this.env, access.orgId);
          await requireActiveSubscription(ctx);
          await saveProgress(ctx, access.reportId, {
            ordersDone,
            pagesDone: page,
            step: `read ${ordersDone} of ${counted.ordersTotal} orders`,
          });
          return { ordersDone };
        });

        cursor = pageResult.next_cursor;
        if (cursor === null) break;
      }

      // Step 5 merges the saved page totals. Pure maths, no database: the same pages always
      // give the same summary, which is exactly what a retry or replay needs.
      const summary = await step.do("merge the page totals", async () =>
        mergePages(pages, counted.year),
      );

      // Step 6 saves the finished report and parks the run for approval.
      //
      // Idempotent: the UPDATE only touches a row that is still queued or building, so a
      // repeat finds nothing to change and cannot overwrite a finished or published
      // report. false means "already saved", not "failed".
      await step.do("save the report for approval", DB_STEP, async () => {
        // The last write before the run parks for approval. A report must not be queued for
        // an admin to approve on behalf of someone who has already left the company.
        await requireStarterMembership(this.env, access);
        const ctx = await tenantContextFromEnv(this.env, access.orgId);
        await requireActiveSubscription(ctx);
        return { saved: await saveReportForApproval(ctx, access.reportId, summary) };
      });
      // Step 7 waits for a person.
      //
      // While this runs the instance is `waiting`: it is hibernating, its finished steps
      // stay saved, and it uses no CPU and no concurrency slot. An approval sent before
      // the run reaches this line is buffered and delivered now; one sent while it waits
      // wakes it up. If nobody approves within APPROVAL_WINDOW, waitForEvent throws, and a
      // report that waits forever would hold state for nothing, so the run records
      // `expired` and ends.
      //
      // The catch treats every failure here as "no approval". That is the safe direction:
      // the only effect is that nothing is published.
      let approvalEvent: { payload: unknown } | null = null;
      try {
        approvalEvent = await step.waitForEvent("wait for an admin's approval", {
          type: REPORT_APPROVAL_EVENT,
          timeout: APPROVAL_WINDOW,
        });
      } catch (error) {
        console.warn("No approval arrived before the window closed", {
          operation: "sales_report.workflow.approval_wait",
          reportId: access.reportId,
          error: safeErrorMessage(error),
        });
      }

      if (approvalEvent === null) {
        await step.do("record the expired approval", DB_STEP, async () => {
          const ctx = await tenantContextFromEnv(this.env, access.orgId);
          await markReportStopped(ctx, {
            reportId: access.reportId,
            userId: access.userId,
            year: counted.year,
            status: "expired",
            reason: `No one approved the report within ${APPROVAL_WINDOW}, so it was not published.`,
          });
          return { expired: true };
        });
        return {
          report_id: access.reportId,
          status: "expired",
          year: counted.year,
          summary,
        };
      }

      // An event payload is untyped data, and events can be sent through the CLI as well as
      // by the tool, so validate it instead of trusting it.
      const parsedApproval = approvalEventSchema.safeParse(approvalEvent.payload);
      if (!parsedApproval.success) {
        const reason = "The approval event was invalid, so the report was not published.";
        await step.do("refuse an invalid approval", DB_STEP, async () => {
          const ctx = await tenantContextFromEnv(this.env, access.orgId);
          await markReportStopped(ctx, {
            reportId: access.reportId,
            userId: access.userId,
            year: counted.year,
            status: "refused",
            reason,
          });
          return { refused: true };
        });
        return {
          report_id: access.reportId,
          status: "refused",
          year: counted.year,
          summary,
        };
      }

      const approval = parsedApproval.data;

      // Step 8 re-checks both people and publishes, in ONE step.
      //
      // The check and the write share a step so there is no gap between "is still an admin"
      // and "published", and both halves are idempotent: the directory reads change nothing,
      // and publishReport only matches a report still awaiting approval. A retried step
      // therefore cannot publish twice, and an approval that arrives after a refusal cannot
      // resurrect the report.
      const outcome = await step.do("re-check rights and publish", DB_STEP, async () => {
        const ctx = await tenantContextFromEnv(this.env, access.orgId);
        await requireActiveSubscription(ctx);
        const rights = await checkApprovalRights(directoryFromEnv(this.env), {
          orgId: access.orgId,
          approverId: approval.approverId,
          starterId: access.userId,
        });

        if (!rights.allowed) {
          await markReportStopped(ctx, {
            reportId: access.reportId,
            userId: access.userId,
            year: counted.year,
            status: "refused",
            reason: rights.reason,
          });
          return { status: "refused" as const, published: false, reason: rights.reason };
        }

        const published = await publishReport(ctx, {
          reportId: access.reportId,
          approvedBy: approval.approverId,
        });
        return {
          status: "published" as const,
          published,
          approved_by: approval.approverId,
        };
      });

      // Saved as the instance's output, so status() can return the result even after the
      // stored instance state has aged out. The reports row stays the durable copy.
      return {
        report_id: access.reportId,
        year: counted.year,
        summary,
        ...outcome,
      };
    } catch (error) {
      // An expected refusal is already recorded with its own reason above. Anything that
      // gets here is a failure: mark the row before the instance settles into 'errored',
      // so get_report_status can explain it instead of leaving a row stuck at 'building'.
      await stopAfterFailure(this.env, step, {
        orgId: access.orgId,
        reportId: access.reportId,
        userId: access.userId,
        year: resolvedYear,
        error,
      });
      throw error;
    }
  }
}

// Marks a run as refused or failed from outside a step's own logic. Kept small so both the
// access check and the failure path record the ending the same way.
async function stopReport(
  env: Env,
  input: {
    orgId: string;
    reportId: string;
    userId: string;
    year: number | null;
    status: "refused" | "failed" | "no_data" | "expired";
    reason: string;
  },
): Promise<void> {
  const { orgId, ...stop } = input;
  const ctx = await tenantContextFromEnv(env, orgId);
  await markReportStopped(ctx, stop);
}

// The failure path. The real error goes to the Worker's logs and the instance's own error
// field; the row gets a short, user-safe reason that never quotes SQL or row values.
async function stopAfterFailure(
  env: Env,
  step: WorkflowStep,
  input: {
    orgId: string;
    reportId: string;
    userId: string;
    year: number | null;
    error: unknown;
  },
): Promise<void> {
  // A starter removed mid-run, or a subscription cancelled mid-run, is a refusal, not a
  // failure: the run stopped for a reason the task store can explain, so the row status and
  // reason must match that pair exactly.
  const removed = input.error instanceof StarterRemovedError;
  const subscriptionCancelled = input.error instanceof SubscriptionCancelledError;
  const reason = removed
    ? STARTER_REMOVED_REASON
    : subscriptionCancelled
      ? SUBSCRIPTION_CANCELLED_REASON
      : input.error instanceof NonRetryableError
        ? input.error.message
        : FAILED_REASON;

  console.error("Sales report run stopped", {
    operation: "sales_report.workflow",
    reportId: input.reportId,
    error: safeErrorMessage(input.error),
  });

  try {
    await step.do("mark the report as failed", DB_STEP, async () => {
      await stopReport(env, {
        orgId: input.orgId,
        reportId: input.reportId,
        userId: input.userId,
        year: input.year,
        status: removed || subscriptionCancelled ? "refused" : "failed",
        reason: reason.slice(0, 500),
      });
      return { stopped: true };
    });
  } catch (markError) {
    // Never hide the original failure behind the bookkeeping one. The instance will still
    // end errored, and the dashboard shows why.
    console.error("Could not mark a sales report as failed", {
      operation: "sales_report.workflow.mark_failed",
      reportId: input.reportId,
      error: safeErrorMessage(markError),
    });
  }
}
