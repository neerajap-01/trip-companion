# Screenrove references (structure only)

Looked up 25 Nov 2026 through the screenrove MCP server. These are observed products, used for layout and behaviour ideas only; no words, colours, logos or type were taken. Each entry cites the screen id, capture date and page.

| Idea adopted | Where it came from | Where it went in this app |
|---|---|---|
| Each expense row states what it means for the viewer ("you lent", "your share") | Splitwise group expenses, `splitwise-product-group`, captured 2026-10-22, https://screenrove.com/splitwise/product/splitwise-product-group | `routes/Money.tsx` rows |
| Per-person lines for one expense ("paid X, owes Y") | Splitwise expense detail, `splitwise-expense-detail`, captured 2026-10-22, https://screenrove.com/splitwise/flows#splitwise-expense-detail | Live split preview in `features/money/ExpenseEditor.tsx` |
| Quick actions on a place: mark visited, add cost | Wanderlog place detail, `wanderlog-place-detail`, captured 2026-10-24, https://screenrove.com/wanderlog/flows#wanderlog-place-detail | `features/itinerary/StopCard.tsx` |
| A compact per-day index beside the itinerary | Wanderlog itinerary, `wanderlog-product-itinerary`, captured 2026-10-24, https://screenrove.com/wanderlog/product/wanderlog-product-itinerary | Day strip in `routes/Plan.tsx` |

Not adopted yet, worth revisiting:
- Connector between consecutive stops with the travel leg ("11 min, 0.56 mi") from the Wanderlog itinerary: needs route distances on the Plan screen without pulling the route data into the first load.
- Numbered pins that match the list order (Wanderlog map): this app's pins show altitude instead.
- Big total with "Set budget" and "Group balances" (Wanderlog budget, `wanderlog-product-budget`, captured 2026-10-24): a per-person budget is in the plan but not built.

Motion: screenrove's guidelines (press scale 0.97, UI animation under 300 ms, exits faster than entrances, strong ease-out, transform and opacity only) match the rules this app already follows.

12ui was not used: its tools are metered and the project rule is free tiers only. Ask the owner before spending.
