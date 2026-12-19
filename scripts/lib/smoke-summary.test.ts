import { describe, expect, it } from 'vitest';
import { DEFAULT_ARGS, NO_GROUP_DETAIL, formatCoverage, parseSmokeArgs, summarizeCoverage } from './smoke-summary';

describe('parseSmokeArgs', () => {
  it('defaults to the demo run', () => {
    expect(parseSmokeArgs([])).toEqual(DEFAULT_ARGS);
  });

  it('reads list, auto budget and goal; picks a differing secondary', () => {
    expect(parseSmokeArgs(['--list', 'docs/unhealthy-list.txt', '--budget', 'auto', '--goal=less_sodium'])).toEqual({
      list: 'docs/unhealthy-list.txt',
      budgetCents: null,
      goal: 'less_sodium',
      secondary: 'more_fiber',
    });
  });

  it('reads cents budget', () => {
    expect(parseSmokeArgs(['--budget', '0']).budgetCents).toBe(0);
    expect(parseSmokeArgs(['--budget=350']).budgetCents).toBe(350);
  });

  it('rejects bad input', () => {
    expect(() => parseSmokeArgs(['--budget', '2.5'])).toThrow(/whole cents/);
    expect(() => parseSmokeArgs(['--budget', '-1'])).toThrow(/whole cents/);
    expect(() => parseSmokeArgs(['--goal', 'tasty'])).toThrow(/one of/);
    expect(() => parseSmokeArgs(['--list'])).toThrow(/needs a value/);
    expect(() => parseSmokeArgs(['--nope', 'x'])).toThrow(/unknown flag/);
    expect(() => parseSmokeArgs(['stray'])).toThrow(/unexpected/);
    expect(() => parseSmokeArgs(['--goal', 'more_fiber', '--secondary', 'more_fiber'])).toThrow(/differ/);
  });
});

describe('summarizeCoverage', () => {
  const outcomes = [
    { itemId: 'i01', query: 'bread', code: 'swapped', detail: 'swap chosen' },
    { itemId: 'i02', query: 'candy', description: 'Snickers', code: 'no_candidates', detail: NO_GROUP_DETAIL },
    { itemId: 'i03', query: 'soda', code: 'goal_nutrient_unknown', detail: 'original: no nutrition record' },
    { itemId: 'i04', query: 'chips', code: 'no_candidates', detail: 'no candidates of the same kind (Chips) were found' },
    { itemId: 'i05', query: 'gum', code: 'goal_nutrient_unknown', detail: 'x' },
  ];
  const s = summarizeCoverage(outcomes, { not_better: 3, goal_nutrient_unknown: 7 });

  it('counts outcomes and reasons, most frequent first', () => {
    expect(s.items).toBe(5);
    expect(s.swapped).toBe(1);
    expect(s.outcomeCounts).toEqual([
      ['goal_nutrient_unknown', 2],
      ['no_candidates', 2],
      ['swapped', 1],
    ]);
    expect(s.reasonCounts).toEqual([
      ['goal_nutrient_unknown', 7],
      ['not_better', 3],
    ]);
  });

  it('lists only items with no group, and every unswapped item', () => {
    expect(s.noGroup.map((o) => o.itemId)).toEqual(['i02']);
    expect(s.notSwapped).toHaveLength(4);
  });

  it('formats tables with shares', () => {
    const text = formatCoverage(s);
    expect(text).toContain('Swapped: 1/5 (20%)');
    expect(text).toContain('| goal_nutrient_unknown | 7 | 70% |');
    expect(text).toContain('- i02 candy -> Snickers');
  });
});
