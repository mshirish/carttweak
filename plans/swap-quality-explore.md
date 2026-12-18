# Explore: swap quality + "Automatic" price (2026-12-18)

## Findings
- Only price gate: one combined budget `maxExtraSpendCents` for the swap set, applied in `chooseBestSet` (`shared/engine.ts:658`, remaining budget at 794-802, `over_budget` outcome at 812-826). No per-item price filter.
- Budget path: slider $0-$10 (`web/src/components/BudgetControl.tsx`, mounted `web/src/screens/GoalsScreen.tsx:65`) -> state `web/src/App.tsx:84` (not persisted except in saved trips, `web/src/storage.ts:43`) -> request `App.tsx:296` -> server validates int >= 0 (`server/src/service.ts:312-313`) -> `planSwaps`.
- Budget also shown in `ResultsScreen.tsx:92-101`, `SavedScreens.tsx:60`, `shared/display.ts:121`, `shared/explain.ts:142`. Semantics in `docs/DECISIONS.md:56`.
- Main coverage limit: only 16 regex swap groups (`shared/swapGroups.ts:25-165`). Anything else returns "not in any curated swap group" (`engine.ts:751-759`). Missing groups include candy, cookies, ice cream, meat/deli, pizza, condiments and many snacks. Exclude rules are aggressive (chocolate milk, buns, cheese crackers).
- Candidates: about 3 Kroger search terms per group, 10 results each (`service.ts:255-276`), then filtered on same kind/shared category (`swapGroups.ts:185-196`), price, size, g/mL basis, nutrient threshold (`engine.ts:31-36, 441`) and secondary-goal worsening (`engine.ts:459`). MAX_SWAPS=2 (`engine.ts:76`).
- Scoring is one goal nutrient per 100 g/mL. There is no overall health score (Nutri-Score/NOVA). Added sugar never falls back to total sugars, so missing labels likely drop many candidates.
- External options: Open Food Facts for Nutri-Score/NOVA/categories (ODbL, about 100 req/min, use the bulk dump at scale), USDA FDC (CC0, fills gaps by UPC), embeddings for nearest-neighbour matching within a category, and an LLM only to map categories or re-rank real candidates. Several of these limits are unverified.

## Choices
1. "Automatic" price: no limit at all, or price as a soft ranking penalty? Send it as `budget: 'auto'`, `null` or a sentinel? Persist the setting?
2. Fix order: measure outcome counts per reason first, or go straight to adding swap groups?
3. Coverage: add more regex groups by hand, or match on Kroger categories / Open Food Facts categories instead?
4. Scoring: keep the single goal nutrient, or add an overall score (Nutri-Score 2023)?
5. Raise MAX_SWAPS=2 and perTerm=10?

## Decisions (user, 2026-12-18)
- Automatic price: no spend limit; price is a soft tiebreaker among equally healthy swaps; price delta still shown.
- Remember price setting (Automatic or $) in localStorage.
- Measure first: report failure counts per reason on real receipts, then fix the biggest cause.
- Matching: keep hand-written groups; add more and loosen strict excludes.
- Scoring: keep single goal nutrient.
- Added sugar missing -> fall back to total sugar, marked as estimated.
- Raise limits: MAX_SWAPS 2 -> ~5, perTerm 10 -> ~25.

## Unknowns
- Real rejection breakdown on actual receipts (`over_budget` vs `no group` vs `goal_nutrient_unknown`).
- How often FDC/label enrichment fills nutrition; whether Kroger returns nutrition; Open Food Facts US completeness; caching terms.
