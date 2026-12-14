# HR Warehouse ERP — Complete Audit Report

**Date:** 2026-12-08
**Scope:** Full module-by-module audit, verified bug fixes, regression testing. Companion deliverable: `docs/HR_WAREHOUSE_ERP_USER_MANUAL_GU.md`.

## 1. Method

Audited every module listed in the brief by reading the actual frontend pages, backend controllers/models/routes/validators, and existing automated tests — not by assuming a feature works because its menu entry exists. Work was split across four parallel audit passes (Parties/Inquiries/Inventory; Sales/Invoicing/Dispatch; Finance/Settlement/Commission; Admin/Settings/Stickers/Dashboard/Reports), each instructed to distinguish "verified correct," "verified broken," and "needs further verification," and to run only against the isolated in-memory test database — never the project's real `hrwarehouse_dev` database, never a live dev server. Every bug reported back was independently re-verified against the actual backend validator/controller rule before being fixed; one reported "bug" (role dropdowns listing "Sales Agent") was checked and found not to exist in the current code, and was not acted on.

## 2. Your two reported issues

### A. Payment Amount Validation (₹43,660 rejected)

**Root cause, confirmed:** `PaymentFormModal.jsx`'s amount input had `min="0.01"` combined with `step="1"`. The browser's native number-input validation only accepts values on the grid `min + n×step` — here, `{0.01, 1.01, 2.01, ..., 43659.01, 43660.01, ...}` — so a whole-Rupee amount like 43660 (the only kind the backend ever accepts) could never satisfy it, and the browser blocked the form before any of the app's own JavaScript validation ran. **Fixed** by changing `min` to `1` (aligning the grid with whole-Rupee values), with zero change to any actual limit — the backend's `amount > 0` + whole-Rupee rule is unchanged.

**This exact defect class was not isolated to this one field.** A systematic sweep of the whole frontend found **20 more occurrences** across 18 other files — some needed the same `min="1"` fix (4 more whole-Rupee fields), most needed `step="any"` instead (16 fields that are legitimately allowed to be decimal — commission %, GST %, rental rates, item dimensions, area — where the missing/mismatched `step` was blocking valid decimal entries like 12.5% or 2.5 sq-ft rates). Every fix was checked against the specific backend rule for that exact field before being applied.

### B. Combined Invoice showing "garrage" for both Owners

**Investigated thoroughly, not reproduced as a code defect.** Added a dedicated regression test that creates two Items under two distinctly-named Owners, fetches them exactly the way the Combined Invoice screen does (`GET /api/items?sellable=true`), and creates a Combined Invoice from them — the backend correctly returns and stores two distinct Owners throughout. The most likely explanation is that the two test Items used in your manual test genuinely shared one real Owner record you didn't intend. As a safeguard regardless, the Owner label shown while adding items now always includes the Owner's own Customer ID alongside their name (e.g. "Garage (CUST-00031)"), so two Owners can never look identical even if their names happen to match or one is blank.

## 3. All other verified, fixed bugs

1. **Sale Proposal Detail page showed blank/₹0 for any Combined-Invoice-origin proposal.** `GET /sale-proposals/:id` never populated the multi-item `items[].item` or `owner` fields, and the page only ever read the legacy single-item top-level fields. Fixed on both sides: the backend now populates both, and the page renders a proper per-item table for this case.
2. **Dispatch form let you pick a multi-item Combined Invoice proposal, which always failed.** Its own Invoice only links back via the plural `saleProposals` array, which the ordinary Dispatch lookup never checked. Fixed by excluding these proposals from the picker, and rejecting them server-side too (defense in depth) with a clear message pointing at Combined Dispatch instead.
3. **`OwnerAllocationPanel`, `SettlementList`'s "New Settlement"/"Mark Settled", `InvoiceView`'s "Record Payment", and `CustomerProfile`'s "SpaceRent" tab were all shown to every role**, while their underlying endpoints are Admin/Accounts-only (or dynamically permissioned). Every other role saw either a raw permission error or a button that would always fail on submit. All four now correctly hide for roles that can't use them.
4. **Approving a public sign-up request with role "Sales Agent" succeeded**, creating an orphaned User account with no matching SalesAgent record — every other account-creation path in the system explicitly blocks this role. Fixed to match.
5. **6 of the 8 newer multi-owner reports had no row-count safety cap on PDF/Excel export**, unlike all 9 original reports and the other 2 newer ones. A very large dataset could have produced an uncapped, slow export. Fixed by adding the same cap used everywhere else.

## 4. Changed files

**Backend:**
`controllers/saleProposalController.js`, `controllers/userController.js`, `controllers/multiOwnerReportController.js`, `controllers/dispatchController.js`
`tests/combinedInvoiceWorkflow.test.js`, `tests/publicSignup.test.js`, `tests/dispatchWorkflow.test.js`, `tests/combinedInvoicePdf.test.js` (new regression tests added/extended)

**Frontend:**
`pages/invoices/PaymentFormModal.jsx`, `OwnerAllocationPanel.jsx`, `InvoiceView.jsx`, `CombinedDispatchPanel.jsx`
`pages/sales/CombinedSaleForm.jsx`, `SaleProposalForm.jsx`, `SaleProposalDetail.jsx`
`pages/dispatch/DispatchForm.jsx`
`pages/settlements/SettlementList.jsx`, `SettlementForm.jsx`, `OwnerSettlementRecoveryList.jsx`
`pages/sales-agents/AgentCommissionRecoveryList.jsx`, `CommissionManagement.jsx`, `SalesAgentList.jsx`
`pages/customers/CustomerForm.jsx`, `CustomerProfile.jsx`, `OwnerRentTab.jsx`
`pages/warehouse/LocationForm.jsx`
`pages/inventory/ItemForm.jsx`, `ItemDetail.jsx`
`pages/sales-inquiries/SalesInquiryForm.jsx`
`pages/costing/ExpenseFormModal.jsx`
`pages/buyers/BuyerProfile.jsx`
`pages/settings/SettingsPage.jsx`
`i18n/modules/saleProposals.js`

**New documentation:** `docs/HR_WAREHOUSE_ERP_USER_MANUAL_GU.md`, `docs/HR_WAREHOUSE_ERP_COMPLETE_AUDIT_REPORT.md` (this file).

## 5. Module-wise completion table

| # | Module | Status | Notes |
|---|--------|--------|-------|
| 1 | Dashboard | Completed | Pre- and post-multi-owner KPIs both verified correct. |
| 2 | Customers / Owners | Completed | Minor edge case flagged below. |
| 3 | Buyers | Completed | |
| 4 | Buyer Inquiries | Completed | |
| 5 | Sales Inquiries | Completed | Decimal dimension bug fixed. |
| 6 | Inventory | Completed | Decimal dimension bug fixed; minor update-validation gap flagged below. |
| 7 | Warehouse Map | Completed | Decimal area/rate bug fixed. |
| 8 | Refurbishment | Completed | |
| 9 | Direct Sale | Completed | |
| 10 | Sale Proposals | Completed | Group-proposal display bug fixed. |
| 11 | Approvals | Completed | |
| 12 | Combined Invoice | Completed | Reported Owner-display issue investigated, not reproduced; safeguard added. |
| 13 | Invoice List / Details | Completed | Payment-amount and permission-gate bugs fixed. |
| 14 | Buyer Payments | Completed | |
| 15 | Owner Payment Allocation | Completed | Decimal-amount and permission-gate bugs fixed. |
| 16 | Dispatch | Completed | Group-proposal bug fixed. |
| 17 | Combined Dispatch | Completed | Logistics-cost field bug fixed. |
| 18 | Settlements | Completed | Decimal commission-rate and permission-gate bugs fixed. |
| 19 | Owner Rent Management | Completed | Decimal rate/space and tab-visibility bugs fixed. |
| 20 | Agent Commissions | Completed | Decimal percent/amount bugs fixed. |
| 21 | Agent Commission Recovery | Completed | Decimal receipt-amount bug fixed. |
| 22 | Owner Settlement Recovery | Completed | Decimal receipt-amount bug fixed. |
| 23 | Reports | Completed | Missing export row-limit cap fixed on 6 reports. |
| 24 | User Management | Completed | Sales-Agent-role approval gap fixed. |
| 25 | Sales Agents | Completed | Decimal commission % bug fixed. |
| 26 | Settings | Completed | Decimal rate/GST%/commission% bugs fixed. |
| 27 | Manage Permissions | Completed | Dual permission system (dynamic + hardcoded) confirmed working as designed. |
| 28 | Sticker / Barcode / QR | Completed | No issues found. |

## 6. Known limitations (Needs Verification — not reproduced, not fixed)

- **Customer permanent-delete dependency guard** doesn't explicitly check for a Combined Invoice `lineItems[].owner` reference. If every Item under an Owner were deleted first, a stale Invoice line could theoretically still reference that Owner afterward. Not reproduced; a narrow, low-severity gap.
- **`PUT /items/:id`** has no dedicated validator chain for `length`/`width`/`height`/`gstin` on *update* (only on create) — a direct API update could set a negative dimension. Low severity, not reproduced through the UI (which always sends valid values).
- **`itemBatchGrouping.test.js`** showed a 30-second timeout on a different individual test in each of two standalone runs during this audit — consistent with this project's known resource-contention flake pattern (confirmed non-deterministic, not a single reproducible failure), but flagged for a clean re-run in a less-loaded environment.
- **No frontend automated test framework exists** (no Vitest/Jest+RTL). All frontend fixes this round were verified by code-level tracing against backend rules and a production build, not by automated UI tests. Recommend considering one if frontend regressions become a recurring concern — not built this round, since introducing a new test framework is a larger decision than this audit's scope.
- **`GET /settings`'s per-role field-filtering logic** has no actual consumer today (only the Admin-only Settings page calls it) — not broken, just currently dead code.

## 7. Pending business decisions (carried over, unchanged, not touched)

- **GST split (CGST/SGST/IGST) and Place of Supply rules** — still awaiting accountant-confirmed values; not implemented or guessed at.
- **HSN/SAC mandatory/optional status and required digit length** — still awaiting accountant-confirmed values; not enforced or invented.
- **AgentCommission index migration** — reviewed only, not run; needs your separate explicit approval before any `--confirm` run against a real database.

## 8. Manual testing still required (by you / your staff)

- A live browser walkthrough of every permission fix in this report (confirm each hidden panel/button actually disappears for the intended roles) — not done this session, for the same reason as before: the project's configured database is a real MongoDB Atlas cluster, and a dev server was already running on the relevant ports, so no new server was started and no test data was written to your real database.
- Re-entering the exact ₹43,660 payment scenario to confirm the fix in your own browser.
- Re-testing the Combined Invoice flow with two Items you've personally confirmed belong to two different Owner records.
- A staff read-through of the Gujarati manual for clarity and completeness against your actual day-to-day usage.
- Visual QA of PDF/Excel exports for all 19 reports (11 original + 8 multi-owner).

## 9. Testing — exact results

- **Targeted regression suites** run throughout this audit (combined invoice, dispatch, settlements, payment allocation, reports, user management, sales agents, permissions, public signup, etc.): all passing at time of fix, including several newly added regression tests for this round's fixes.
- **Full backend regression suite (final run, after every fix in this report):**
  ```
  Test Suites: 81 passed, 81 total
  Tests:       1448 passed, 1448 total
  Snapshots:   0 total
  Time:        955.193 s
  ```
  This includes a clean re-run of `itemBatchGrouping.test.js` (flagged earlier in this audit as an intermittent timeout) — it passed without issue here, confirming it as resource contention, not a deterministic bug.
- **Frontend production build:** succeeded (`vite build`, no errors). One pre-existing warning about bundle chunk size (>500 kB) — unrelated to this audit, not a new issue.
