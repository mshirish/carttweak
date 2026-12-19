# Plan: Automatic price + better swap coverage (slug: swap-quality)

## Context
Many unhealthy receipt items get no swap. The suspected cause was price, but exploring (`plans/swap-quality-explore.md`) showed the bigger cause is coverage. Only 16 regex swap groups exist (`shared/swapGroups.ts`), and candidates go through strict filters. Plan: first add an "Automatic" price setting that removes the spend limit, then measure why items fail, then fix the biggest causes.

**Goal:** Users can turn off the price limit, and the share of unhealthy items that get a swap goes up measurably.

## Decisions & assumptions
- "Automatic" = no spend limit. When two swaps are equally healthy (same impact), the cheaper one wins, and the price difference is still shown.
- Automatic is the default for new visitors. The setting (Automatic or a $ amount) is saved in localStorage.
- Wire format: `budget: { maxExtraSpendCents: number | null }`, where `null` means Automatic. The engine type is `number | null`. Saved trips from before this change keep their number.
- Measure before tuning: a new "unhealthy" list next to `docs/demo-list.txt`.
- Keep the hand-written groups and the single-nutrient scoring. No new external data sources.
- If added sugar is missing, fall back to total sugar and mark the value as an estimate.
- Raise limits: MAX_SWAPS 2→5 and perTerm 10→25. Set selection becomes "best option per item, then top 5 by impact, then trim to the budget if one is set". This replaces exhaustive pairs.
- No deploy. The user runs /deploy.

## Phases

### [x] Phase 0 — Setup
- Goal: project CLAUDE.md with commands (`npm test`, `npm run typecheck`, `npm run dev`, `npm run smoke:plan`), Active plan and Stack (TS workspaces shared/server/web, Vite+React, Vitest, Kroger + FDC APIs).
- Files: `CLAUDE.md`, `plans/swap-quality.md`.
- Done when: test + typecheck pass on clean master.

### [x] Phase 1 — "Automatic" price setting
- Engine: `PlanInput.maxExtraSpendCents: number | null` (`shared/engine.ts:107`). Pass `Infinity` to `chooseBestSet` when it is null, and add a cost tiebreak in `better()`. When the budget is null, `over_budget` never fires.
- Server: `server/src/service.ts:312` accepts `null` and still rejects negatives and non-integers.
- Web: Automatic toggle in `web/src/components/BudgetControl.tsx` (slider disabled when it is on). `App.tsx:84` state is `number | null`, defaults to null and is loaded from and saved to localStorage, next to the helpers in `web/src/storage.ts`. Request at `App.tsx:296`.
- Display: "no limit" text in `shared/display.ts:121`, `shared/explain.ts:142`, `ResultsScreen.tsx:92-101` (no "over" state) and `SavedScreens.tsx:60`.
- Docs: update the budget section of `docs/DECISIONS.md:56`.
- Tests: extend `shared/engine.test.ts`, `server/test/app.test.ts`, `BudgetControl.test.tsx`, `ResultsScreen.test.tsx`, `storage.test.ts` and `display.test.ts`.
- Done when: tests and typecheck pass. In `npm run dev`, Automatic is the default, survives a reload, and an expensive swap that was `over_budget` at $0 now appears.

### [x] Phase 2 — Measure why swaps fail
- Add `docs/unhealthy-list.txt`, about 25 typical unhealthy items (candy, cookies, ice cream, chips, soda, frozen pizza, deli meat, sweetened cereal, chocolate milk, buns, cheese crackers…), in the same format as the demo list.
- `scripts/smoke-plan.ts`: add `--list <file>` and `--budget auto|<cents>` flags. Print a summary that counts outcome codes, counts candidate rejection reasons, and lists items with no group. The script already prints the raw counts.
- Record the baseline in `plans/swap-quality-baseline.md`.
- Done when: the baseline table exists and the top causes are ranked.

### [x] Phase 3 — Sugar fallback + higher limits
- Added sugar → total-sugar fallback, with an `estimated` flag on the goal value (engine `prepare`/goal lookup, around `engine.ts:362-447`). Show "est." in the UI.
- `MAX_SWAPS = 5`. Rewrite `chooseBestSet` as best per item → top 5 by `compareSingle` → drop the lowest-impact options until the cost fits the budget (when one is set).
- `perTerm` 25 in `service.ts:255`.
- Tests: fallback cases, 5-swap selection, budget trimming.
- Done when: tests pass, and a smoke rerun shows fewer `goal_nutrient_unknown` and `not_selected` outcomes than the baseline.

### [x] Phase 4 — More groups + looser exclusions
- Based on the Phase 2 data: add groups to `shared/swapGroups.ts` (likely candy, cookies, ice cream, frozen pizza, deli/lunch meat, sweetened cereal split, snacks). Relax the excludes that block common items (chocolate milk, buns/rolls, cheese crackers) or give them their own groups.
- Tests: a group-match table test for each new pattern, plus no-regression on the existing groups.
- Done when: a smoke rerun drops the "not in any curated swap group" count to near zero and raises the swapped count against the baseline.

### [x] Phase 5 — Polish
- Rerun both lists and add the before/after numbers to `plans/swap-quality-baseline.md`. Update the README and DECISIONS. Review the explanation text for the new outcomes.
- Done when: all tests pass and the before/after numbers are recorded. Deploy only when the user runs /deploy.

## Verification
- `npm test`, `npm run typecheck` after every phase.
- `npm run smoke:plan -- --list docs/unhealthy-list.txt --budget auto` (live Kroger and FDC, uses `.env`) before and after Phases 3–4.
- Manual check in `npm run dev`: Automatic toggle, persistence, a no-limit results screen, and a saved trip from before the change still renders.

## Risks
- The total-sugar fallback can penalize natural sugar (milk, fruit), so it is marked as an estimate.
- perTerm 25 means larger Kroger responses and more FDC lookups per group, which affects rate limits and cache size.
- New regex groups can mis-match items. Table tests guard against this.

## Unresolved questions
- Tiebreak: exact impact equality, or within ±x%? (Phase 1 kept existing exact/EPS tiebreak in `better()`)
- Show the total extra cost when Automatic is on? (assumed yes)
- Will the user supply real failing items to add to the unhealthy list? (Phase 2 used a made-up 26-item list; real items can be appended any time)

## Later
- Multipack size check: Kroger total size vs FDC per-unit packageWeight (Pepsi 12 pk, buns 8 ct) fails the 5% check → compare per unit (baseline cause 4).
- Missing FDC records on candidates are the largest rejection reason for every goal (47–73%); look into a fallback after this plan.

## Progress log
- 2026-12-18 Phase 0: CLAUDE.md commands/stack filled; checkboxes + log added to plan. Baseline green: 300 tests, typecheck clean. Next: Phase 1 Automatic price.
- 2026-12-18 Phase 1: `maxExtraSpendCents: number|null` end to end (engine Infinity + no over_budget, server accepts null, missing budget still 400). BudgetControl "Automatic (no limit)" toggle restores last $ limit; App loads/saves `carttweak.budget` (default null). `budgetLabel()` → "no limit" in sentences, TripTotal, saved trips. Tiebreak: existing exact-impact → cheaper in `better()`. 315 tests green. Live check: Automatic default, survives reload, $9.79 bread swap shown, not over. Gotcha: dev ports already held by another running dev server. Next: Phase 2 measure.
- 2026-12-18 Phase 2: `docs/unhealthy-list.txt` (26 items, names checked against Kroger, all resolve). `smoke:plan` gains `--list/--budget auto|cents/--goal/--secondary` and a coverage summary (`scripts/lib/smoke-summary.ts`, tested). Baseline in `plans/swap-quality-baseline.md`: unhealthy list 2/26 swapped for both sugar and sodium. Top causes: 16/26 not in any group, added sugar missing (8 originals, 73% of rejections), MAX_SWAPS. Gotcha: in the sugar run, no-group items fail goal_nutrient_unknown first, so group coverage comes from the sodium run; dev server on :8787 was already running (smoke reuses it). 322 tests green. Next: Phase 3.
- 2026-12-18 Phase 3: `goalPair()` compares total sugars on BOTH labels when added sugar is missing on either (never mixes), `goal.estimated` + why `goal_estimated`; "(est.)" on SwapCard, explanation sentence. MAX_SWAPS 5; `chooseBestSet` greedy (best per item → top 5 → downgrade/drop lowest-ranked costly swap until within budget → refill). perTerm 25. UI copy "up to five swaps", About + DECISIONS updated. 333 tests green. Smoke (unhealthy, auto): sugar goal_nutrient_unknown 10→2; sodium not_selected 2→0, swapped 2→4. Gotcha: Kroger auth 403 on 3rd run (demo list not rerun); :8787 held by another server, smoke run with PORT=8790. Next: Phase 4 groups.
- 2026-12-18 Phase 4 (code done, live check pending): 11 new groups in `shared/swapGroups.ts` (frozen_pizza, ice_cream, flavored_milk, deli_meat, snack_cakes, toaster_pastry, buns, cookies, candy, cheese_snacks, sports_drink); cereal gains brand names (Froot Loops); cheese now requires Dairy/Deli (Cheetos/Doritos were wrongly "cheese") and excludes icing/rolls. New `shared/swapGroups.test.ts` table (52 cases, no-regression + must-not-match). Offline over 965 cached Kroger products: ungrouped 284→189, only intended moves; all 26 unhealthy items now grouped (was 16 with none). 385 tests green. Blocker: Kroger auth 403 (`kroger_unavailable`) on every smoke run, so swapped count vs baseline not measured. Chocolate milk is its own group (no swap to plain milk); sweetened-cereal split skipped (would shrink candidate pools). Next: when Kroger auth works, rerun sugar + sodium smoke, then tick Phase 4.
- 2026-12-18 Phase 4 retry: smoke still `kroger_unavailable`. Cause is Akamai edge "Access Denied" 403 on the token URL, from this IP; curl and Node get it too, creds fine (one curl call got 200 between blocks). Not a code issue. Phase 4 stays unticked. 385 tests green, typecheck clean. Next: rerun sugar + sodium smoke later (or other network), then tick.
- 2026-12-18 Phase 4 done: live smoke (unhealthy, auto) no-group 16→0; swapped sugar 2→5, sodium 4→5 (MAX_SWAPS cap; 7/6 more not_selected). Table in baseline doc. Unblocked Kroger: `krogerToken` retries 403/429/5xx (2s/5s/10s) and shares one in-flight request; edge 403 is intermittent, product calls fine once a token exists. New `server/test/kroger-token.test.ts`. 389 tests green. Next: Phase 5 polish.
- 2026-12-18 Phase 5: live rerun of all lists, final table in baseline doc: unhealthy swapped 2→5 (sugar and sodium), items with a qualifying swap 2→12 / 4→11, no-group 16→0; demo $2 swapped 2→4, Automatic 5. `not_selected` sentence now names the 5-swap cap on Automatic (budget wording kept when a limit is set). README (five swaps, Automatic, est., reasons) + DECISIONS (28 groups, not_selected, token retry). 389 tests green, typecheck + web build clean. Kroger token fine this time. Next: /deploy when the user chooses.
