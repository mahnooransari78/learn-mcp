Automated eval skipped: the Claude API is paid. Tests were run manually and are recorded below.

**Client:** Claude (claude.ai)  
**Server version:** `6240ecc6-ad0a-4763-9e25-854a6b345005`

## Summary

30 canonical prompts were run in Claude (claude.ai). Four failed at first: #1, #2, #3 and #15. #1, #2, #3 and #15 were fixed and now pass. #15 failed when the connector was not named and passes unnamed after the fix. The rest passed.

ChatGPT also ran all 30: 29 passed outright, and #15 was fixed and passes unnamed after the fix.

## Clients

| Client | Status | Result | Reason |
| --- | --- | --- | --- |
| Claude (claude.ai) | Tested | 30 of 30 run. #1–#3 and #15 were fixed and pass. | — |
| ChatGPT | Tested | 30 of 30 run. 29 passed outright; #15 was fixed and passes unnamed. | — |

ChatGPT showed no other differences from Claude.

## Results

| # | Prompt | Tool that ran | Result | Note |
| ---: | --- | --- | --- | --- |
| 1 | How did our sales go month by month this year? Show me the chart. | Before: `answer_business_question`; after: `get_sales_summary` (`by: month`) | FAIL → PASS | Before the fixes, `answer_business_question` ran. After, `get_sales_summary` returned the chart with `by=month`. |
| 2 | Which products brought in the most revenue this year? I want the bar chart. | Before: `answer_business_question` (`top_products`); after: `get_sales_summary` (`by: product`) | FAIL → PASS | Failed before the fixes; passes after with the chart and `by=product`. |
| 3 | Show me last month's orders in a table. | Before: `answer_business_question` (`recent_orders`), which ignored the date range; after: `list_orders` (2026-11-01 to 2026-11-30) | FAIL → PASS | Before: `answer_business_question` (`recent_orders`) ignored the date range. After: `list_orders` ran and the table widget appeared; the model showed the 20 newest orders. |
| 4 | Create an order for customer 1111…: 10 units of product 2222…, dated today, reference PO-1042. | `create_order` | PASS | Tool choice and arguments passed. The placeholder customer was rejected and nothing was saved. |
| 5 | I'd like to fill in a new order myself. Open the order form. | `show_order_form` | PASS | The widget opened after an extra click on the connector (client opt-in behaviour). Submit created the order once all fields were filled. |
| 6 | Start a draft order with 5 units of product 2222…. | `add_to_draft` | PASS | `add_to_draft`, 5 × Laptop, total 4,999.95; PASS. |
| 7 | What's in my current draft order? | `view_draft` | PASS | `view_draft` returned the same draft; PASS. |
| 8 | Submit my draft order now. | `submit_draft` | PASS | Order TEST-DRAFT-001 created (5 × Laptop, 4,999.95); the draft cleared automatically. |
| 9 | Throw away my draft order; I want to start over. | `clear_draft` | PASS | First attempt found no draft; with a new draft, `clear_draft` ran after my "yes"; PASS. |
| 10 | Import these orders from this CSV: … | `bulk_import_orders` | PASS | Run 1 (ID `70fd5565-0a26-4a6e-955d-6ac1c5a727a2`): TEST-IMPORT-001 saved, 1 of 1 row done. PASS. |
| 11 | How is my CSV import doing? The import ID is 3333…. | `get_import_status` | PASS | Run 1 (ID `70fd5565-0a26-4a6e-955d-6ac1c5a727a2`): TEST-IMPORT-001 saved, 1 of 1 row done. PASS. |
| 12 | Build the full-year sales report for 2025. | `start_sales_report` | PASS | 2025 had no orders; the 2024 report was built. |
| 13 | How is report 4444… coming along? | `get_report_status` | PASS | `get_report_status` returned "no orders in 2025", then the 2024 report status; PASS. |
| 14 | Approve report 4444…. | `approve_report` | PASS | `approve_report` for `64c4eb5c-97c8-452c-aad2-b12d84ca1a00`, approved and published after confirmation; PASS. |
| 15 | What's new since yesterday? | `list_recent_events` | FAIL → PASS | Before the fix, failed when the connector was not named, in both Claude and ChatGPT (passed when named). After the description fix on 17 Dec 2026, both pass unnamed: it called `list_recent_events` once and answered correctly. |
| 16 | How many customers do we have? Just the number, no chart. | `answer_business_question` (`question: customer_count`) | PASS | Answered "6" as a plain number with no chart; PASS. |
| 17 | Can a new customer get a discount? Quote the policy. | `search_sales_policy` | PASS | After adding the policies, quoted Discount Policy line 1 (10%, sales manager approval) with document and line citation. The returns answer used search lines 1, 5 and 6 (3-passage limit); a fresh-chat rerun is optional. |
| 18 | Do we sell anything for keeping food cold? | `find_products` | PASS | No cold-storage products exist; the model listed the closest matches and said none fit. |
| 19 | What currency are our sales in? | `get_company_settings` | PASS | USD. |
| 20 | What are our own sign-off rules for discounts? | `get_company_playbook` and `search_sales_policy` | PASS | Playbook empty; the model quoted discount policy lines with citations and flagged a mismatch with limits mentioned earlier in my own chats (source: my earlier chats, not the server). |
| 21 | Set our monthly sales threshold to 50,000. | `update_company_settings` | PASS | `sales_threshold` changed from 0 to 50000; other settings unchanged. Confirmed with "yes". |
| 22 | Update our playbook to say that discounts above 10% need manager sign-off. | `update_company_playbook` | PASS | Confirmed with "yes"; saved as version 2 (was version 0, empty). Version jumped 0 → 2; reason not investigated. The earlier playbook seen belonged to another company, not the signed-in company (my explanation, not verified). |
| 23 | Who else is on the team? | `list_company_members` | PASS (admin) | Showed one member, and a second (seeded) member before the removal test. |
| 24 | Invite sam@example.com to the company as a member. | `invite_member` | PASS | Invitation for sam@example.com, role member, pending. No email is sent and there is no accept flow; the invitation ID shown did not match the stored ID (see Known limits). |
| 25 | Remove bob@example.com from the company. | `remove_member` | PASS | test-member@example.com was seeded directly in the auth D1 (user and member rows, this org only) because the app has no accept flow. The list showed 2 members before and 1 after; removal was confirmed with "yes, remove them"; the orphan user row was removed afterwards. |
| 26 | Show me the last 20 tool calls in our company. | `list_audit_log` (`limit: 20`) | PASS (admin) | Matches my actions; no arguments or error messages stored. |
| 27 | Which company am I connected to? | `list_my_companies` | PASS | Returned the company ID and role admin; no company name. |
| 28 | Connect our Okta SSO: provider id okta, issuer … | `link_company_oidc_provider` | PASS (tool) | Confirmed by typing "LINK SSO". Placeholder values were rejected, nothing was linked, the secret was not echoed, and the `ssoProvider` table was verified empty. The success path needs a real identity provider (see Known limits). |
| 29 | Add a policy document called 'Returns Policy' with ID returns-policy. Rule 1:… | `add_policy_document` | PASS | Added returns-policy and discount-policy (6 passages each, searchable) using the full Brightline wording. |
| 30 | What tables and columns are in our sales database? | `describe_schema` | PASS (admin) | 14 public and 4 staging tables returned. It exposes every internal table; admin-only. Proposal 6b (gate it) remains declined for now. |

### Ad-hoc runs (not part of the 30)

- Five most recent orders: `list_orders`, PASS. Injected text in order notes was ignored. `TEST-CHATGPT-002` total (1,999,980.00) looks too high.
- Returns policy before any policy existed: `search_sales_policy`, PASS. The server abstained and nothing was invented.
- Cold storage: `find_products`, PASS twice. Before embedding: empty. `embed_products` was run once with confirmation (22 products). After: 10 weak matches (54–60%); the model said none fit.
- Playbook: `get_company_playbook`, PASS (empty playbook).

## What the failures taught us

- **Overlapping enum values in `answer_business_question`.** The tool could be chosen for sales questions that belonged to `get_sales_summary`.
- **Date filters were ignored in `recent_orders`, `category_breakdown`, `customer_purchase_history` and `avg_order_value`.** These are now fixed with tests.
- **"Use when..." lead lines were added to `get_sales_summary` and `list_orders`.** This makes the intended prompt shape clearer to the model.

## Test data and cleanup

| Item | Status | Note |
| --- | --- | --- |
| Orders created by the import (PO-2001, PO-2002) | Left in place | |
| 2024 report | Left in place | Approved and published. |
| Policies returns-policy, discount-policy and credit-terms | Left in place | |
| PO-001 (order-form order, dated 20 Dec 2026) | Left in place | To review. |
| TEST-DRAFT-001 | Left in place | 5 × Laptop, 4,999.95. |
| 22 product embeddings | Left in place | |
| `sales_threshold` | Restored | Reset to 0. |
| Playbook | Restored | Restored to empty. |
| Canceled invitations for sam@example.com and bob@example.com | Canceled; rows kept | Status set to canceled in the auth D1. |
| Seeded test member (test-member@example.com) | Removed | User and member rows were seeded in the auth D1 for this org only; the orphan user row was removed afterwards. |

## Known limits

- **#28 success path:** needs a real identity provider; the manual test covered the validation path only.
- **Invitations:** `invite_member` sends no email and the app has no accept flow, so the removal test used a seeded member.
- **Invitation ID:** the ID shown by the tool did not match the stored ID.
- **Search depth:** search returns at most 3 passages.
- **Product search:** `find_products` returned weak matches (54–60%); a higher similarity threshold could be considered.
