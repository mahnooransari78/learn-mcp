# Monthly review outline

Fill this in from tool results only. Delete any prompt that does not apply.

## Period

- Review month: <start_date> to <end_date>
- Comparison month: <start_date> to <end_date>
- Currency and fiscal note (from get_company_settings): <currency>, fiscal year starts in <month>

## Headline

- Revenue: <revenue from get_sales_summary by month>
- Orders: <order_count>
- Change from the comparison month: <up/down by x%>, or "no earlier month to compare"

## Drivers

1. Product: <name> — <total_revenue> from <total_quantity> units
2. Customer: <name> — <total_spent> across <order_count> orders
3. Order: <order_date> <source_ref> — <total>

## Risks

- <customer or product that fell, with the figures>
- <concentration or policy limit, with the figures>

## Recommendations

1. <action, tied to a named row above>
2. <action, tied to a named row above>

## Sources

- get_sales_summary: by month / product / customer for <dates>
- list_orders: <dates>, <pages> page(s)
- search_sales_policy: <document>, line <number> (only when used)
