import { test } from 'node:test';
import assert from 'node:assert/strict';
import { taskStatusView } from '../widgets/src/lib/task-status.js';

// The task-status widget receives structured content from two tools with different status
// vocabularies: start_sales_report uses task statuses, and get_report_status returns the
// stored report statuses. Every value must reach the view that shows its state.

test('task statuses render the summary, input, stopped and progress views', () => {
  assert.equal(taskStatusView('completed'), 'summary');
  assert.equal(taskStatusView('complete'), 'summary');
  assert.equal(taskStatusView('published'), 'summary');

  assert.equal(taskStatusView('input_required'), 'input');
  assert.equal(taskStatusView('awaiting_confirmation'), 'input');
  assert.equal(taskStatusView('awaiting_approval'), 'input');

  assert.equal(taskStatusView('failed'), 'stopped');
  assert.equal(taskStatusView('cancelled'), 'stopped');
  assert.equal(taskStatusView('refused'), 'stopped');
  assert.equal(taskStatusView('queue_failed'), 'stopped');
  assert.equal(taskStatusView('expired'), 'stopped');
  assert.equal(taskStatusView('no_data'), 'stopped');

  assert.equal(taskStatusView('queued'), 'progress');
  assert.equal(taskStatusView('building'), 'progress');
  assert.equal(taskStatusView('working'), 'progress');
  assert.equal(taskStatusView('running'), 'progress');
  assert.equal(taskStatusView(undefined), 'progress');
});
