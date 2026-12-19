import { describe, expect, it } from 'vitest';
import { budgetSentence, formatUnitPrice, groupOutcomes, relativeTime, suggestChange, unitPrice } from './display.ts';
import { budgetLabel } from './explain.ts';
import type { PlanResult } from './engine.ts';

describe('unitPrice', () => {
  it('per oz / fl oz / ct', () => {
    expect(formatUnitPrice(unitPrice(329, { quantity: 566.99, unit: 'g' }))).toBe('16.5¢/oz'); // $3.29 / 20 oz
    expect(formatUnitPrice(unitPrice(1199, { quantity: 144 * 29.5735295625, unit: 'ml' }))).toBe('8.3¢/fl oz');
    expect(formatUnitPrice(unitPrice(179, { quantity: 12, unit: 'each' }))).toBe('14.9¢/ct');
    expect(formatUnitPrice(unitPrice(899, { quantity: 1, unit: 'each' }))).toBe('$8.99/ct');
    expect(unitPrice(null, { quantity: 1, unit: 'g' })).toBeNull();
  });
});

const outcome = (o: any) => ({ itemId: o.itemId ?? 'x', description: o.description ?? 'Nature Valley Oats n Honey Bars', detail: '', ...o });
const result = (itemOutcomes: any[]): PlanResult =>
  ({ swaps: [], itemOutcomes: itemOutcomes.map(outcome), maxExtraSpendCents: 200 }) as unknown as PlanResult;

describe('no-swap panel helpers', () => {
  it('suggests raising the budget to the cheapest over-budget swap, rounded up to $0.25', () => {
    const r = result([
      { code: 'over_budget', cheapestQualifying: { differenceCents: 350, description: 'Fiber One Chewy Bars', group: 'bars', replacementRef: 'k:1', tripImpact: 10 } },
      { code: 'over_budget', cheapestQualifying: { differenceCents: 512, description: 'Healthy Choice Bowl', group: 'frozen_meal', replacementRef: 'k:2', tripImpact: 4 } },
    ]);
    expect(suggestChange(r)).toBe('Raise your budget to $3.50 to unlock a granola bar swap (Fiber One Chewy Bars).');
    r.itemOutcomes[0]!.cheapestQualifying!.differenceCents = 333;
    expect(suggestChange(r)).toMatch(/^Raise your budget to \$3\.50/);
  });
  it('falls back to choices, then goals', () => {
    expect(suggestChange(result([{ code: 'unresolved', unresolved: { reason: 'ambiguous', candidates: [] } }]))).toMatch(/Pick which product/);
    expect(suggestChange(result([{ code: 'below_threshold' }]))).toMatch(/different goal/);
    expect(suggestChange(result([{ code: 'unresolved', unresolved: { reason: 'no_barcode', candidates: [] } }]))).toBeNull();
  });
  it('groups reasons, most actionable first', () => {
    const g = groupOutcomes(result([{ code: 'locked' }, { code: 'below_threshold' }, { code: 'over_budget', cheapestQualifying: {} }, { code: 'goal_nutrient_unknown' }, { code: 'unresolved' }, { code: 'swapped' }]));
    expect(g.map((x) => x.id)).toEqual(['over_budget', 'not_enough', 'label_missing', 'needs_choice', 'kept']);
  });
});

describe('relativeTime', () => {
  it('formats', () => {
    const now = '2026-11-22T12:00:00Z';
    expect(relativeTime('2026-11-22T11:59:40Z', now)).toBe('just now');
    expect(relativeTime('2026-11-22T11:15:00Z', now)).toBe('45 min ago');
    expect(relativeTime('2026-11-22T09:00:00Z', now)).toBe('3 hours ago');
    expect(relativeTime('2026-11-20T12:00:00Z', now)).toBe('2 days ago');
    expect(relativeTime(null, now)).toBe('at an unknown time');
  });
});

describe('Automatic budget display', () => {
  const swap = (d: number, brand = 'Dave') =>
    ({ itemId: `i${d}`, group: 'bread', replacement: { brand, description: `${brand} Bread`, ref: `k:${d}` }, cost: { regular: { differenceCents: d } } }) as any;
  const res = (swaps: any[], maxExtraSpendCents: number | null) => ({ swaps, itemOutcomes: [], maxExtraSpendCents, combined: null }) as unknown as PlanResult;
  it('budgetLabel', () => {
    expect([budgetLabel(null), budgetLabel(undefined), budgetLabel(0), budgetLabel(250)]).toEqual(['no limit', 'no limit', '$0.00', '$2.50']);
  });
  it('budgetSentence says there is no limit instead of a $ budget', () => {
    expect(budgetSentence(res([swap(571)], null))).toBe('These swaps add $5.71 to the trip (no spend limit set).');
    expect(budgetSentence(res([swap(-201, 'Bubly'), swap(50)], null))).toBe('Across the whole trip, the Bubly swap saves $2.01, which pays for the $0.50 bread swap.');
    expect(budgetSentence(res([swap(-20, 'Bubly'), swap(50)], null))).toBe(
      'Across the whole trip, the Bubly swap saves $0.20, which covers part of the $0.50 bread swap; together they add $0.30 (no spend limit set).',
    );
    expect(budgetSentence(res([swap(571)], 600))).toBe('These swaps add $5.71 to the trip, within your $6.00 budget for the whole trip.');
  });
});
