# Swap coverage baseline (plans/swap-quality.md, Phase 2)

Measured 2026-12-18 at commit 04bb614 (Phase 1). Live Kroger + FDC, Kroger On the Rhine (01400513).
MAX_SWAPS 2, perTerm 10, no sugar fallback. Rerun with:

```
npm run smoke:plan -- --list docs/unhealthy-list.txt --budget auto --goal less_added_sugar
npm run smoke:plan -- --list docs/unhealthy-list.txt --budget auto --goal less_sodium
npm run smoke:plan                      # demo list, more_fiber, $2.00
```

## Results

All 26 unhealthy items resolve (names checked against Kroger), so these numbers measure swap coverage only.

| outcome | unhealthy, added sugar | unhealthy, sodium | demo, fiber $2 |
|---|---|---|---|
| swapped | 2 (8%) | 2 (8%) | 2 (10%) |
| no_candidates: not in any group | 10 | 16 | 0 |
| no_candidates: group, no same-kind found | 0 | 1 | 0 |
| goal_nutrient_unknown (original) | 10 | 2 | 2 |
| below_threshold | 2 | 1 | 7 |
| size_unknown (original) | 2 | 2 | 0 |
| not_selected | 0 | 2 | 2 |
| over_budget | - | - | 3 |
| unresolved / locked | 0 | 0 | 3 / 1 |
| **items** | 26 | 26 | 20 |

Candidate rejection reasons (same-kind candidates only):

| reason | added sugar | sodium | demo |
|---|---|---|---|
| goal_nutrient_unknown | 55 (73%) | 39 (50%) | 110 (47%) |
| below_threshold | 17 (23%) | 27 (35%) | 77 (33%) |
| basis_mismatch | 0 | 7 (9%) | 28 (12%) |
| size_unknown | 3 (4%) | 3 (4%) | 5 (2%) |
| secondary_worse | 0 | 2 (3%) | 8 (3%) |
| package_dimension_mismatch | 0 | 0 | 6 (3%) |

Swaps chosen: sugar Mountain Dew Code Red → Bubly Lime, Cap'n Crunch → Kroger Shredded Wheat; sodium Cheez-It → Wheat Thins Hint of Salt, Cap'n Crunch → Bob's Red Mill Oat Bran hot cereal; demo Wonder bread → Aunt Millie's whole grain, RITZ → whole grain saltines.

## Top causes, ranked

1. **Not in any curated swap group.** 16 of 26 unhealthy items (sodium run; the sugar run shows only 10 because 6 fail the label check first). Affected: candy (Snickers, Reese's, Skittles), cookies (Oreo, Chips Ahoy), ice cream (Breyers, Ben & Jerry's), Gatorade, Totino's pizza, deli meat (bologna, ham), **Froot Loops** (Cap'n Crunch does match: check the cereal pattern), Nesquik chocolate milk, Pop-Tarts, snack cakes (Swiss Rolls, Twinkies). → Phase 4.
2. **Added sugar missing from the label.** 8 originals (Snickers, Chips Ahoy, Cheetos, Gatorade, bologna, ham, Nesquik, ramen) plus 55 candidates, which is 73% of the added-sugar rejections. → Phase 3 total-sugar fallback.
3. **Goal nutrient unknown on candidates** (any goal) is the largest rejection reason in every run (47–73%). The fallback only helps added sugar. For fiber and sodium the cause is missing FDC records. Not tackled in this plan.
4. **Multipack size versus FDC per-unit packageWeight.** Pepsi 12 pk (4258 mL vs 355 mL) and Kroger buns 8 ct (2722 g vs 340 g) fail the 5% size check. → Later.
5. **The swap limit.** `not_selected` 2 (sodium) + 2 (demo): qualifying swaps are dropped because of MAX_SWAPS 2. → Phase 3 (MAX_SWAPS 5).
6. **No FDC record for the original.** Doritos and DiGiorno. Not in scope.

Goal fit: `below_threshold` mostly means the goal doesn't suit the item (added sugar on chips and crackers, fiber on milk or soda). That is not a coverage bug.

## After Phase 3 (sugar fallback, MAX_SWAPS 5, perTerm 25)

Measured 2026-12-18, same store, unhealthy list, Automatic.

| outcome | added sugar (base → P3) | sodium (base → P3) |
|---|---|---|
| swapped | 2 → 2 | 2 → **4** |
| no_candidates (not in any group + no same-kind) | 10 → 17 | 17 → 17 |
| goal_nutrient_unknown (original) | 10 → **2** | 2 → 2 |
| below_threshold | 2 → 3 | 1 → 1 |
| size_unknown | 2 → 2 | 2 → 2 |
| not_selected | 0 → 0 | 2 → **0** |

Candidate `goal_nutrient_unknown` (sugar) 55 (73%) → 68 (52%) of a larger pool (75 → 130 candidates, perTerm 25).
The fallback moves no-group items out of goal_nutrient_unknown into no_candidates, so sugar swaps stay at 2 until Phase 4 adds groups.
Demo list (fiber $2) not rerun: Kroger auth returned 403 after the two runs above.

## After Phase 4 (11 new groups, looser excludes)

Measured 2026-12-18, same store, unhealthy list, Automatic.

| outcome | added sugar (base → P3 → P4) | sodium (base → P3 → P4) |
|---|---|---|
| swapped | 2 → 2 → **5** | 2 → 4 → **5** |
| not in any group | 10 → 17* → **0** | 16 → 17* → **0** |
| not_selected | 0 → 0 → 7 | 2 → 0 → 6 |
| goal_nutrient_unknown | 10 → 2 → 3 | 2 → 2 → 3 |
| below_threshold | 2 → 3 → 6 | 1 → 1 → 9 |
| size_unknown | 2 → 2 → 2 | 2 → 2 → 2 |
| secondary_worse / package_dimension_mismatch | - → - → 2 / 1 | - → - → 0 / 1 |

\* P3 counted no_candidates (no group + no same-kind) together.
Swapped is capped by MAX_SWAPS 5. Items with at least one qualifying swap: sugar 12/26, sodium 11/26 (swapped + not_selected).
Candidate goal_nutrient_unknown is still the largest rejection reason (sugar 53%, sodium 46%), mostly missing FDC records (Later).

## After (Phase 5, final)

Measured 2026-12-18 at commit 6e24c9f (Phase 4), same store. All three lists rerun, plus the demo list on Automatic.

| outcome | unhealthy, added sugar | unhealthy, sodium | demo, fiber $2 | demo, fiber Automatic |
|---|---|---|---|---|
| swapped | 2 → **5** (19%) | 2 → **5** (19%) | 2 → **4** (20%) | **5** (25%) |
| not in any group | 10 → **0** | 16 → **0** | 0 → 0 | 0 |
| no_candidates (group, no same-kind) | 0 → 0 | 1 → 0 | 0 → 0 | 0 |
| not_selected (5-swap cap) | 0 → 7 | 2 → 6 | 2 → 0 | 2 |
| goal_nutrient_unknown (original) | 10 → 3 | 2 → 3 | 2 → 2 | 2 |
| below_threshold | 2 → 6 | 1 → 9 | 7 → 7 | 7 |
| secondary_worse | 0 → 2 | 0 → 0 | - | - |
| size_unknown / package_dimension_mismatch | 2 / 0 → 2 / 1 | 2 / 0 → 2 / 1 | 0 / 0 | 0 / 0 |
| over_budget | - | - | 3 → 3 | - |
| unresolved / locked | 0 | 0 | 3 / 1 | 3 / 1 |

Items with at least one qualifying swap (swapped + not_selected + over_budget): sugar 2 → **12**/26, sodium 4 → **11**/26, demo 7 → 7/20 (the demo list was already grouped).

Demo $2 gained two swaps (Barilla → Kroger whole grain penne, Jif → Jif Natural) because greedy selection and perTerm 25 replace exhaustive pairs with MAX_SWAPS 2. On Automatic the three `over_budget` items (Lay's +$3.89, Nature Valley +$3.50, Stouffer's +$2.70) become eligible; one is chosen and two are `not_selected`.

What remains, by size:
1. **5-swap cap** (`not_selected` 6–7 on the unhealthy list). By design; the explanation now says "a trip gets at most 5 swaps" on Automatic instead of mentioning a budget.
2. **Goal doesn't fit the item** (`below_threshold`: added sugar on chips, sodium on candy, fiber on milk). Not a coverage bug.
3. **Missing FDC records**: largest candidate rejection reason everywhere (46–53%), plus Doritos, DiGiorno, Frosted Flakes, Almondmilk originals. → Later.
4. **Multipack sizes** (Pepsi 12 pk, buns 8 ct) and count-vs-weight (Pop-Tarts). → Later.
