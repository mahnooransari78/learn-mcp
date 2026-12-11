-- Migration 0014: allow the awaiting_confirmation status on reports.
--
-- The generate_sales_report Workflow parks a run in 'awaiting_confirmation' when the year
-- has more orders than one report can read, and the Tasks extension reads that status to
-- build its confirm_report input request (tasks/get -> input_required, tasks/update to
-- answer). Migration 0013's check constraint predated that gate, so the UPDATE that parks
-- the run was rejected with 23514 ("new row for relation reports violates check
-- constraint reports_status_check") and a large report could never be confirmed.
--
-- Recreate the constraint with the extra value. DROP IF EXISTS keeps this idempotent, and
-- the list stays identical to migration 0013 otherwise, so no other status changes meaning.

ALTER TABLE public.reports DROP CONSTRAINT IF EXISTS reports_status_check;
ALTER TABLE public.reports ADD CONSTRAINT reports_status_check
  CHECK (status IN (
    'queued', 'building', 'complete', 'awaiting_approval', 'awaiting_confirmation',
    'published', 'refused', 'expired', 'failed', 'no_data'
  ));
