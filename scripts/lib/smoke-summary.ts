/** Pure helpers for scripts/smoke-plan.ts: CLI flags and the coverage summary. */

export const GOALS = ['more_protein', 'more_fiber', 'less_added_sugar', 'less_sodium'] as const;
export type SmokeGoal = (typeof GOALS)[number];

export interface SmokeArgs {
  list: string;
  /** null = Automatic (no spend limit) */
  budgetCents: number | null;
  goal: SmokeGoal;
  secondary: SmokeGoal;
}

export const DEFAULT_ARGS: SmokeArgs = { list: 'docs/demo-list.txt', budgetCents: 200, goal: 'more_fiber', secondary: 'less_sodium' };

const isGoal = (v: string): v is SmokeGoal => (GOALS as readonly string[]).includes(v);

/** Parses `--list <file> --budget auto|<cents> --goal <g> --secondary <g>` (also `--flag=value`). */
export function parseSmokeArgs(argv: string[]): SmokeArgs {
  const out: SmokeArgs = { ...DEFAULT_ARGS };
  let secondarySet = false;
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i]!;
    if (!raw.startsWith('--')) throw new Error(`unexpected argument: ${raw}`);
    const eq = raw.indexOf('=');
    const flag = eq >= 0 ? raw.slice(2, eq) : raw.slice(2);
    const value = eq >= 0 ? raw.slice(eq + 1) : argv[++i];
    if (value == null || value === '') throw new Error(`--${flag} needs a value`);
    switch (flag) {
      case 'list':
        out.list = value;
        break;
      case 'budget':
        if (value === 'auto') out.budgetCents = null;
        else if (/^\d+$/.test(value)) out.budgetCents = Number(value);
        else throw new Error(`--budget must be "auto" or whole cents, got "${value}"`);
        break;
      case 'goal':
      case 'secondary':
        if (!isGoal(value)) throw new Error(`--${flag} must be one of ${GOALS.join(', ')}`);
        out[flag] = value;
        if (flag === 'secondary') secondarySet = true;
        break;
      default:
        throw new Error(`unknown flag --${flag}`);
    }
  }
  if (out.goal === out.secondary) {
    if (secondarySet) throw new Error('--goal and --secondary must differ');
    out.secondary = out.goal === 'less_sodium' ? 'more_fiber' : 'less_sodium';
  }
  return out;
}

export const budgetText = (cents: number | null) => (cents == null ? 'Automatic (no limit)' : `$${(cents / 100).toFixed(2)}`);

export interface OutcomeLike {
  itemId: string;
  query: string;
  description?: string;
  code: string;
  detail: string;
}

export const NO_GROUP_DETAIL = 'product is not in any curated swap group';

export interface CoverageSummary {
  items: number;
  swapped: number;
  outcomeCounts: [string, number][];
  reasonCounts: [string, number][];
  noGroup: OutcomeLike[];
  notSwapped: OutcomeLike[];
}

const sortCounts = (m: Record<string, number>): [string, number][] =>
  Object.entries(m).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

export function summarizeCoverage(outcomes: OutcomeLike[], reasonTotals: Record<string, number> = {}): CoverageSummary {
  const counts: Record<string, number> = {};
  for (const o of outcomes) counts[o.code] = (counts[o.code] ?? 0) + 1;
  return {
    items: outcomes.length,
    swapped: counts.swapped ?? 0,
    outcomeCounts: sortCounts(counts),
    reasonCounts: sortCounts(reasonTotals),
    noGroup: outcomes.filter((o) => o.code === 'no_candidates' && o.detail === NO_GROUP_DETAIL),
    notSwapped: outcomes.filter((o) => o.code !== 'swapped'),
  };
}

const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : '-');

/** Markdown-ish text, pasteable into plans/swap-quality-baseline.md. */
export function formatCoverage(s: CoverageSummary): string {
  const lines: string[] = [];
  lines.push(`Swapped: ${s.swapped}/${s.items} (${pct(s.swapped, s.items)})`);
  lines.push('', '| outcome | items | share |', '|---|---|---|');
  for (const [k, n] of s.outcomeCounts) lines.push(`| ${k} | ${n} | ${pct(n, s.items)} |`);
  const totalReasons = s.reasonCounts.reduce((a, [, n]) => a + n, 0);
  lines.push('', '| candidate rejection reason | candidates | share |', '|---|---|---|');
  if (!s.reasonCounts.length) lines.push('| (none) | 0 | - |');
  for (const [k, n] of s.reasonCounts) lines.push(`| ${k} | ${n} | ${pct(n, totalReasons)} |`);
  lines.push('', `Not in any swap group (${s.noGroup.length}):`);
  if (!s.noGroup.length) lines.push('- none');
  for (const o of s.noGroup) lines.push(`- ${o.itemId} ${o.query}${o.description ? ` -> ${o.description}` : ''}`);
  lines.push('', `Not swapped (${s.notSwapped.length}):`);
  for (const o of s.notSwapped) lines.push(`- ${o.itemId} ${o.query} | ${o.code}: ${o.detail}`);
  return lines.join('\n');
}
