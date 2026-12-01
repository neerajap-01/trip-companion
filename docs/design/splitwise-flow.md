# Money: the Splitwise flow, mapped onto this app

Source: the owner's 17 Splitwise screenshots in `seed/Photos-1-001/` (IMG_5930 to IMG_5946), studied on 25 Nov 2026.
What was taken is the flow: the steps, their order and the choices at each step. Colours, illustrations, logo and wording are this app's own.

## What each screenshot shows
| File | Screen | Choices it offers |
|---|---|---|
| IMG_5930 | Groups list | "Overall, you are owed X"; one row per group with its balance; a "Non-group expenses" row; Add expense |
| IMG_5931 | Recent activity | Who added, updated or paid what, newest first, with the effect on you |
| IMG_5932 | One friend | What they owe you; Settle up, Remind, Charts; expenses shared with them |
| IMG_5933 | Add an expense (non-group) | "With you and: [person]"; description; amount; "Paid by you and split equally"; date, group, camera, note |
| IMG_5934 | Two-person split | You paid, split equally · You are owed the full amount · They paid, split equally · They are owed the full amount · More options |
| IMG_5935 | Split options, equally | "Paid by X" row; five tabs; tick who owes a share; "per person (n people)"; All |
| IMG_5936 | Split by exact amounts | An amount per person; "X of total, Y left" |
| IMG_5937 | Split by percentages | A percentage per person; "X% of 100%, Y% left" |
| IMG_5938 | Split by shares | Shares per person with each one's resulting amount; "n total shares" |
| IMG_5939 | Split by adjustment | An extra per person; the remainder is shared equally |
| IMG_5940 | A group | Balance line; Settle up, Convert, Charts; list with date column, icon, "X paid", "you lent / you borrowed" |
| IMG_5941 | Add an expense (group) | "With you and: All of [group]" |
| IMG_5942 | A settled group | "All settled up"; payments and "not involved" rows in the list |
| IMG_5943 | Add an expense (4 people) | "Paid by [you] and split [equally]" as two separate taps |
| IMG_5944 | Choose payer | Each member; "Multiple people" |
| IMG_5945 | Enter paid amounts | An amount per person; "X of total, Y left" |
| IMG_5946 | Split equally, 4 people | As IMG_5935 |

## The flow as built
In this app the trip is the group, so there is one group and no groups list.

1. **Money screen** (IMG_5930 + IMG_5940): "Overall, you are owed/owe X", then one row per other person ("owes you" / "you owe" / "settled up"). Tapping a person filters the list to what involves them (the friend screen, IMG_5932) and turns the button into "Add expense with [name]". Chips: Add expense, Settle up, Kitty, Rates. Three sections: Expenses, Budget, Activity.
2. **Add an expense** (IMG_5933/5941/5943): "With you and:" (everyone, or chosen people), description with a category button, amount with a currency button, the sentence "Paid by [x] and split [y]", then date/note and the camera.
3. **Who is this with?**: everyone in the trip (a group expense) or "just you and" one or more people (a non-group expense).
4. **Choose payer** (IMG_5944): any person involved, the Kitty, or "Several people".
5. **Enter paid amounts** (IMG_5945): what each person paid, with a running "X of total, Y left". Done only when it adds up.
6. **How was this split?** (IMG_5934), shown when exactly two people are involved: the four quick answers and "More options".
7. **Split options** (IMG_5935 to 5939): "Paid by" row, five tabs (equally, exact amounts, percentages, shares, adjustment), each with its own running total. Done only when valid.
8. **Expense detail**: tapping an expense shows who paid and who owes what, the receipt, and "Edit expense".
9. **Settle up** (IMG_5932/5940): pick the balance, then "Record a payment" with the amount filled in.
10. **Activity** (IMG_5931): every add, edit, delete and payment, read from the change log.

## Features
| Splitwise feature | Here |
|---|---|
| Group and non-group expenses | Built (the trip is the group; non-group = "just you and…") |
| Paid by one person or several | Built |
| Split equally, exact, percentage, shares, adjustment | Built |
| Two-person quick split choices | Built |
| "you lent / you borrowed / not involved" per row | Built |
| Per-person balances, simplified debts | Built (kept from before, now shown per person) |
| Settle up and recorded payments in the list | Built |
| Activity feed | Built |
| Expense detail | Built |
| Categories, notes, dates | Built |
| Receipt photo | Built (attach and view) |
| Currency conversion | Kept from before: NPR/INR/USD with the rate saved per expense |
| Totals and charts | Kept from before, under Budget (by category, per person) |
| Kitty, budget, cash for the trail | Kept from before; Splitwise has no equivalent |
| Several groups, a friends list | Left out: one trip of three people is one group |
| Remind | Left out: needs push notifications, which are not built |
| Recurring expenses, itemised bills, receipt text scanning, search | Left out (see below for scanning) |
| Comments on an expense | Left out: the group chat covers it |
| Export to a spreadsheet | Left out for now |

## Receipt scanning
Attaching a photo works: it is shrunk on the phone (longest side 1,600 px, JPEG) and synced with the expense.
Reading the amount from the photo was not built. A free, offline reader (tesseract.js) adds several megabytes of engine and language files, is slow on a weak phone, and does poorly on handwritten bills, which is what teahouses give. A wrong amount filled in automatically is worse than typing it.

## Data model
- `split.mode` gains `percent` and `adjust`; `parts` holds percentages, or extras in the expense's currency.
- `payers` (member → amount in the expense's currency) is set when several people paid. `paidBy` is still written (the largest payer) so older app versions show someone sensible; if `payers` does not add up to the total, `paidBy` is used.
- `receipt` holds the photo's file hash.
- Expenses stored before this change read exactly as before.
