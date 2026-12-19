/**
 * CartTweak swap engine. Pure and deterministic: same input -> same output.
 *
 * Rules (see docs/DECISIONS.md):
 *  - locked / unresolved items are never swapped; unresolved items are returned with candidates, never guessed
 *  - candidates must share a specific Kroger category AND a curated swap group
 *  - units are decoupled (never convert g <-> mL):
 *      nutrients: both NUTRITION records must share a basis (per 100 g or per 100 mL)
 *      cost:      both PACKAGE sizes must share a dimension (weight, volume or count)
 *      trip impact: only when the package dimension matches the nutrition basis; else null
 *  - unknown goal nutrient -> ineligible; when added sugar is missing on either label, both products'
 *    TOTAL sugars are compared instead and the goal is marked `estimated`
 *  - cost: replace the ORIGINAL quantity with whole packages (ceil) at REGULAR price; promo is a separate line
 *  - ranking: per-100 delta x quantity bought (trip impact); best option per item, top MAX_SWAPS, trimmed to the budget
 */
import {
  chooseNutrition,
  PER100_KEYS,
  type NutritionChoice,
  type NutritionRecord,
  type Per100Key,
  type PriceObservation,
  type Product,
} from './model.ts';
import { sameKind, swapGroupFor } from './swapGroups.ts';
import { normalizeTokens } from './resolve.ts';

// ---------- goals & thresholds ----------
export type Goal = 'more_protein' | 'more_fiber' | 'less_added_sugar' | 'less_sodium';

/** Minimum meaningful change per 100 g / 100 mL. Tune here. */
export const THRESHOLDS = {
  protein_g: 2,
  fiber_g: 2,
  addedSugars_g: 3,
  sodium_mg: 100,
} as const;

export type TrackedKey = keyof typeof THRESHOLDS;

export const GOALS: Record<Goal, { nutrient: TrackedKey; better: 'higher' | 'lower'; label: string }> = {
  more_protein: { nutrient: 'protein_g', better: 'higher', label: 'protein' },
  more_fiber: { nutrient: 'fiber_g', better: 'higher', label: 'fiber' },
  less_added_sugar: { nutrient: 'addedSugars_g', better: 'lower', label: 'added sugar' },
  less_sodium: { nutrient: 'sodium_mg', better: 'lower', label: 'sodium' },
};

const TRACKED: Array<{ key: TrackedKey; better: 'higher' | 'lower'; label: string }> = [
  { key: 'protein_g', better: 'higher', label: 'protein' },
  { key: 'fiber_g', better: 'higher', label: 'fiber' },
  { key: 'addedSugars_g', better: 'lower', label: 'added sugar' },
  { key: 'sodium_mg', better: 'lower', label: 'sodium' },
];

export const NUTRIENT_UNIT: Record<Per100Key, string> = {
  calories: 'kcal',
  protein_g: 'g',
  fiber_g: 'g',
  addedSugars_g: 'g',
  totalSugars_g: 'g',
  sodium_mg: 'mg',
};

export const NUTRIENT_LABEL: Record<Per100Key, string> = {
  calories: 'calories',
  protein_g: 'protein',
  fiber_g: 'fiber',
  addedSugars_g: 'added sugar',
  totalSugars_g: 'total sugars',
  sodium_mg: 'sodium',
};

export const LABEL_OUTDATED_YEARS = 2;

/** Promo prices at these chains usually need the store's loyalty card. */
export const CARD_NAME: Record<string, string> = { kroger: 'Kroger card' };
export const MAX_SWAPS = 5;
const EPS = 1e-9;

// ---------- input ----------
export interface ResolvedItem {
  product: Product;
  price: PriceObservation | null;
  /** all nutrition records for the product (FDC and/or label observations); precedence applied here */
  nutrition: NutritionRecord[];
}

export type UnresolvedReason = 'ambiguous' | 'not_found' | 'no_barcode' | 'too_vague';

export interface TripItem {
  id: string;
  /** packages bought */
  quantity: number;
  /** what the shopper typed */
  query?: string;
  resolved?: ResolvedItem;
  unresolved?: { reason: UnresolvedReason; detail?: string; candidates: Product[] };
}

export interface PlanInput {
  items: TripItem[];
  /** replacement candidates per trip item id */
  candidates: Record<string, ResolvedItem[]>;
  primaryGoal: Goal;
  secondaryGoal?: Goal | null;
  lockedItemIds: string[];
  /**
   * max combined extra spend in cents; 0 allowed; savings (negative) always allowed.
   * null = Automatic: no limit (equal-impact sets still prefer the cheaper one).
   */
  maxExtraSpendCents: number | null;
  /** ISO date used to flag outdated labels (keeps the engine deterministic) */
  asOf: string;
  maxSwaps?: number;
  /** candidate product refs the shopper rejected; never suggested again (reason 'excluded') */
  excludedCandidateIds?: string[];
  /**
   * Swaps the shopper accepted. They stay in the plan (if still eligible);
   * only the open slots are re-planned, with remaining budget =
   * budget - pinned swaps' combined regular-price difference.
   */
  pinnedSwaps?: Array<{ itemId: string; candidateRef: string }>;
}

// ---------- output ----------
export type CandidateReason =
  | 'same_product'
  | 'not_same_kind'
  | 'excluded'
  | 'price_unknown'
  | 'size_unknown'
  | 'basis_mismatch' // nutrition per 100 g vs per 100 mL
  | 'package_dimension_mismatch' // packages sold by weight vs volume vs count
  | 'goal_nutrient_unknown'
  | 'below_threshold'
  | 'secondary_worse';

export interface CandidateRejection {
  candidateRef: string;
  description: string;
  reason: CandidateReason;
  detail: string;
  /** goal improvement per 100 (positive = better) when computable */
  improvementPer100?: number | null;
}

export interface NutrientRow {
  key: Per100Key;
  label: string;
  unit: string;
  original: number | null;
  replacement: number | null;
  /** replacement - original; null = unknown */
  delta: number | null;
  /** total sugars are context only, never a stand-in for added sugars */
  contextOnly?: boolean;
}

export interface CostLine {
  label: string;
  originalCents: number;
  replacementCents: number;
  /** replacement - original; positive = costs more, negative = saves */
  differenceCents: number;
  priceTypes: { original: 'regular' | 'promo'; replacement: 'regular' | 'promo' };
}

export type SwapFlagCode =
  | 'secondary_unknown'
  | 'nutrient_worse'
  | 'label_outdated'
  | 'size_conflict'
  | 'size_inferred'
  | 'stale_price'
  | 'sample_data';

export interface SwapFlag {
  code: SwapFlagCode;
  detail: string;
  nutrient?: Per100Key;
  delta?: number;
}

export interface ProductSummary {
  ref: string;
  brand: string | null;
  description: string;
  sizeLabel: string | null;
  quantity: number | null;
  unit: string | null;
  gtin14: string | null;
  isSample: boolean;
  imageUrl: string | null;
}

export interface SourceInfo {
  role: 'original' | 'replacement';
  kind: 'price' | 'nutrition';
  source: string;
  sourceRef: string;
  /** price: observedAt; nutrition: labelDate */
  date: string | null;
  branch?: string;
  stale?: boolean;
  outdated?: boolean;
  choice?: NutritionChoice['reason'];
  method?: NutritionRecord['method'];
  /** retailer_listing: product page on the chain's site */
  sourceUrl?: string;
  transcribedBy?: NutritionRecord['transcribedBy'];
  alternatives?: NutritionChoice['alternatives'];
}

export interface SwapOption {
  itemId: string;
  group: string;
  original: ProductSummary;
  replacement: ProductSummary;
  basis: 'g' | 'ml';
  nutrients: NutrientRow[];
  goal: {
    goal: Goal;
    nutrient: TrackedKey;
    deltaPer100: number;
    improvementPer100: number;
    /** quantity of the original actually bought = packages x package size, in the package unit */
    quantityBought: number;
    quantityUnit: 'g' | 'ml' | 'each';
    /** improvement x quantityBought / 100, in the nutrient's unit; null when the package
     *  dimension differs from the nutrition basis (e.g. milk sold by volume, label per 100 g) */
    tripImpact: number | null;
    tripImpactNote: string | null;
    /** added sugar missing on a label: total sugars were compared instead (estimate) */
    estimated?: true;
  };
  secondary: { goal: Goal; nutrient: TrackedKey; deltaPer100: number | null; status: 'ok' | 'unknown' } | null;
  packagesNeeded: number;
  originalPackages: number;
  cost: { regular: CostLine; promo: CostLine | null };
  sources: SourceInfo[];
  flags: SwapFlag[];
  why: { codes: string[]; numbers: Record<string, number | string | null> };
  /** oldest label date among the two products (display) */
  oldestLabelDate: string | null;
  /** replacement's label date (tie-break: newer wins) */
  replacementLabelDate: string | null;
  /** accepted by the shopper and kept fixed while re-planning */
  pinned?: boolean;
}

export type ItemOutcomeCode =
  | 'swapped'
  | 'locked'
  | 'unresolved'
  | 'price_unknown'
  | 'size_unknown'
  | 'basis_mismatch'
  | 'package_dimension_mismatch'
  | 'goal_nutrient_unknown'
  | 'no_candidates'
  | 'below_threshold'
  | 'secondary_worse'
  | 'over_budget'
  | 'excluded'
  | 'not_selected';

export interface ItemOutcome {
  itemId: string;
  query?: string;
  description?: string;
  code: ItemOutcomeCode;
  detail: string;
  unresolved?: TripItem['unresolved'];
  /** over_budget: cheapest qualifying option */
  cheapestQualifying?: { replacementRef: string; description: string; differenceCents: number; tripImpact: number | null; group: string };
  /** below_threshold: best improvement seen */
  bestImprovementPer100?: number;
  candidateReasonCounts?: Partial<Record<CandidateReason, number>>;
  rejections?: CandidateRejection[];
  eligibleCount?: number;
}

export interface BudgetUse {
  /** null = Automatic (no limit) */
  maxExtraSpendCents: number | null;
  /** combined regular difference of pinned (accepted) swaps */
  pinnedCents: number;
  /** budget left for the open slots; null when there is no limit */
  remainingCents: number | null;
  openSlots: number;
}

export interface PlanResult {
  budget: BudgetUse;
  /** pinned swaps that no longer qualify (e.g. price or label changed) */
  pinnedDropped: Array<{ itemId: string; candidateRef: string; reason: string }>;
  primaryGoal: Goal;
  secondaryGoal: Goal | null;
  /** null = Automatic (no limit) */
  maxExtraSpendCents: number | null;
  swaps: SwapOption[];
  combined: {
    differenceCents: number;
    promoDifferenceCents: number | null;
    /** sum over swaps whose trip impact is known */
    tripImpact: number;
    /** swaps in the set whose trip impact is unknown (per-100 only) */
    tripImpactUnknown: number;
    unit: string;
  } | null;
  itemOutcomes: ItemOutcome[];
  noSwapReason: { items: ItemOutcome[] } | null;
  stats: {
    items: number;
    resolved: number;
    unresolved: number;
    locked: number;
    candidatesEvaluated: number;
    eligibleOptions: number;
    candidateReasonCounts: Partial<Record<CandidateReason, number>>;
  };
  containsSample: boolean;
}

// ---------- helpers ----------
function summarize(p: Product): ProductSummary {
  return {
    ref: p.ref,
    brand: p.brand,
    description: p.description,
    sizeLabel: p.size?.label ?? null,
    quantity: p.size?.quantity ?? null,
    unit: p.size?.unit ?? null,
    gtin14: p.gtin14,
    isSample: p.isSample,
    imageUrl: p.imageUrl ?? null,
  };
}

function improvement(delta: number, better: 'higher' | 'lower'): number {
  return better === 'higher' ? delta : -delta;
}

function yearsBefore(asOf: string, years: number): string {
  const d = new Date(`${asOf.slice(0, 10)}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return d.toISOString().slice(0, 10);
}

function fmt(n: number, d = 1): string {
  return (Math.round(n * 10 ** d) / 10 ** d).toString();
}

function itemSample(r: ResolvedItem | undefined): boolean {
  if (!r) return false;
  return r.product.isSample || !!r.price?.isSample || r.nutrition.some((n) => n.isSample);
}

interface Prepared {
  ok: true;
  r: ResolvedItem;
  choice: NutritionChoice;
  basis: 'g' | 'ml';
  qty: number; // package size in the package unit
  unit: 'g' | 'ml' | 'each';
}

type PrepareFail = { ok: false; code: 'price_unknown' | 'size_unknown' | 'goal_nutrient_unknown'; detail: string };

function prepare(r: ResolvedItem, goalKey: TrackedKey): Prepared | PrepareFail {
  if (!r.price) return { ok: false, code: 'price_unknown', detail: 'no regular price at this branch' };
  if (!r.product.size) {
    const rej = r.product.flags.find((f) => f.code === 'size_rejected');
    return { ok: false, code: 'size_unknown', detail: rej ? `size rejected: ${rej.detail}` : 'package size unknown' };
  }
  const choice = chooseNutrition(r.nutrition);
  if (!choice) return { ok: false, code: 'goal_nutrient_unknown', detail: 'no nutrition record' };
  const basis = choice.used.basis;
  if (!basis) return { ok: false, code: 'goal_nutrient_unknown', detail: 'serving size not convertible to g/mL' };
  if (choice.used.qualityIssues?.length) {
    return { ok: false, code: 'goal_nutrient_unknown', detail: `implausible label data (${choice.used.sourceRef}): ${choice.used.qualityIssues.join('; ')}` };
  }
  const p = choice.used.per100;
  if (p[goalKey] == null && !(goalKey === 'addedSugars_g' && p.totalSugars_g != null)) {
    return { ok: false, code: 'goal_nutrient_unknown', detail: `${NUTRIENT_LABEL[goalKey]} not on label (${choice.used.source} ${choice.used.sourceRef})` };
  }
  return { ok: true, r, choice, basis, qty: r.product.size.quantity, unit: r.product.size.unit };
}

/**
 * Goal values for a pair. Added sugar missing on either label -> compare total sugars
 * on both (estimate: includes natural sugar). Never mixes added on one side with total on the other.
 */
export function goalPair(
  key: TrackedKey,
  o: Prepared['choice']['used']['per100'],
  c: Prepared['choice']['used']['per100'],
): { o: number; c: number; estimated: boolean } | null {
  const ok = o[key];
  const ck = c[key];
  if (ok != null && ck != null) return { o: ok, c: ck, estimated: false };
  if (key === 'addedSugars_g' && o.totalSugars_g != null && c.totalSugars_g != null) {
    return { o: o.totalSugars_g, c: c.totalSugars_g, estimated: true };
  }
  return null;
}

/** Words that only describe size or packaging ("Gallon" vs "Half Gallon", "Cup" vs "Tub"). */
const PACKAGE_WORDS = new Set([
  'half', 'gallon', 'quart', 'pint', 'liter', 'giant', 'family', 'large', 'small', 'mini', 'value', 'pack', 'size',
  'party', 'bag', 'tub', 'cup', 'can', 'bottle', 'box', 'jar', 'multipack', 'count', 'single', 'twin', 'big', 'loaf',
]);

function lineKey(p: Pick<Product, 'brand' | 'description'>): string {
  return [...new Set(normalizeTokens(p.description).filter((t) => !PACKAGE_WORDS.has(t) && !/^\d+(\.\d+)?$/.test(t)))].sort().join(' ');
}

/** Same brand and the same name once size/package words are removed. */
export function sameLine(a: Pick<Product, 'brand' | 'description'>, b: Pick<Product, 'brand' | 'description'>): boolean {
  if (!a.brand || !b.brand || a.brand.trim().toLowerCase() !== b.brand.trim().toLowerCase()) return false;
  const ka = lineKey(a);
  return ka.length > 0 && ka === lineKey(b);
}

// ---------- evaluate one candidate ----------
function evaluate(
  item: TripItem,
  orig: Prepared,
  cand: ResolvedItem,
  input: PlanInput,
): { option: SwapOption } | { rejection: CandidateRejection } {
  const goal = GOALS[input.primaryGoal];
  const sec = input.secondaryGoal ? GOALS[input.secondaryGoal] : null;
  const c = cand.product;
  const reject = (reason: CandidateReason, detail: string, improvementPer100?: number | null) => ({
    rejection: { candidateRef: c.ref, description: c.description, reason, detail, improvementPer100 },
  });

  if (c.ref === orig.r.product.ref || (c.gtin14 && c.gtin14 === orig.r.product.gtin14)) return reject('same_product', 'same product');
  if (sameLine(orig.r.product, c)) return reject('same_product', 'same product in another size or package');
  const kind = sameKind(orig.r.product, c);
  if (!kind.ok) return reject('not_same_kind', kind.reason);
  // reuse prepare for the candidate but with candidate-specific mapping
  const cp = prepare(cand, goal.nutrient);
  if (!cp.ok) {
    if (cp.code === 'price_unknown') return reject('price_unknown', cp.detail);
    if (cp.code === 'size_unknown') return reject('size_unknown', cp.detail);
    return reject('goal_nutrient_unknown', cp.detail);
  }
  if (cp.basis !== orig.basis) {
    return reject('basis_mismatch', `original nutrition is per 100 ${orig.basis}, candidate per 100 ${cp.basis}; g and mL are never compared`);
  }
  if (cp.unit !== orig.unit) {
    return reject(
      'package_dimension_mismatch',
      `original is sold by ${DIMENSION[orig.unit]} ("${orig.r.product.size!.label}"), candidate by ${DIMENSION[cp.unit]} ("${c.size!.label}"); cost can't be compared`,
    );
  }
  const on = orig.choice.used.per100;
  const cn = cp.choice.used.per100;
  // goal nutrient: added sugar missing -> total sugars on BOTH (estimated)
  const pair = goalPair(goal.nutrient, on, cn);
  if (!pair) {
    const which = on[goal.nutrient] == null ? 'original' : 'candidate';
    return reject('goal_nutrient_unknown', `${goal.label} unknown for the ${which}${goal.nutrient === 'addedSugars_g' ? ' and total sugars not on both labels' : ''}`);
  }
  const estimated = pair.estimated;
  const gDelta = pair.c - pair.o;
  const gImp = improvement(gDelta, goal.better);
  const threshold = THRESHOLDS[goal.nutrient];
  if (gImp < threshold - EPS) {
    return reject(
      'below_threshold',
      `${goal.label} ${gImp >= 0 ? 'improves' : 'worsens'} by ${fmt(Math.abs(gImp), 2)} ${NUTRIENT_UNIT[goal.nutrient]}/100 ${orig.basis} (minimum ${threshold})`,
      gImp,
    );
  }
  const flags: SwapFlag[] = [];
  let secondary: SwapOption['secondary'] = null;
  if (sec && input.secondaryGoal) {
    const sO = on[sec.nutrient];
    const sC = cn[sec.nutrient];
    if (sO == null || sC == null) {
      secondary = { goal: input.secondaryGoal, nutrient: sec.nutrient, deltaPer100: null, status: 'unknown' };
      flags.push({ code: 'secondary_unknown', detail: `${sec.label} unknown for ${sO == null ? 'original' : 'replacement'}`, nutrient: sec.nutrient });
    } else {
      const sDelta = sC - sO;
      const worse = -improvement(sDelta, sec.better);
      if (worse > THRESHOLDS[sec.nutrient] + EPS) {
        return reject(
          'secondary_worse',
          `${sec.label} worsens by ${fmt(worse, 1)} ${NUTRIENT_UNIT[sec.nutrient]}/100 ${orig.basis} (limit ${THRESHOLDS[sec.nutrient]})`,
          gImp,
        );
      }
      secondary = { goal: input.secondaryGoal, nutrient: sec.nutrient, deltaPer100: sDelta, status: 'ok' };
    }
  }
  // other tracked nutrients: flag (don't block) when worse past threshold
  for (const t of TRACKED) {
    if (t.key === goal.nutrient || t.key === sec?.nutrient) continue;
    const o = on[t.key];
    const n = cn[t.key];
    if (o == null || n == null) continue;
    const worse = -improvement(n - o, t.better);
    if (worse > THRESHOLDS[t.key] + EPS) {
      flags.push({
        code: 'nutrient_worse',
        nutrient: t.key,
        delta: n - o,
        detail: `${t.label} ${n - o > 0 ? '+' : ''}${fmt(n - o, 1)} ${NUTRIENT_UNIT[t.key]}/100 ${orig.basis}`,
      });
    }
  }

  // ---- cost: replace the ORIGINAL quantity with whole packages ----
  const origTotal = item.quantity * orig.qty;
  const packagesNeeded = Math.max(1, Math.ceil(origTotal / cp.qty - EPS));
  const op = orig.r.price!;
  const rp = cand.price!;
  const regular: CostLine = {
    label: 'regular price',
    originalCents: item.quantity * op.regularCents,
    replacementCents: packagesNeeded * rp.regularCents,
    differenceCents: packagesNeeded * rp.regularCents - item.quantity * op.regularCents,
    priceTypes: { original: 'regular', replacement: 'regular' },
  };
  let promo: CostLine | null = null;
  if (op.promoCents != null || rp.promoCents != null) {
    const oc = op.promoCents ?? op.regularCents;
    const rc = rp.promoCents ?? rp.regularCents;
    promo = {
      label: `with current promo (may require ${CARD_NAME[rp.branch.chain] ?? 'loyalty card'})`,
      originalCents: item.quantity * oc,
      replacementCents: packagesNeeded * rc,
      differenceCents: packagesNeeded * rc - item.quantity * oc,
      priceTypes: { original: op.promoCents != null ? 'promo' : 'regular', replacement: rp.promoCents != null ? 'promo' : 'regular' },
    };
  }

  // ---- sources & flags ----
  const outdatedBefore = yearsBefore(input.asOf, LABEL_OUTDATED_YEARS);
  const sources: SourceInfo[] = [];
  for (const [role, pr, pp] of [
    ['original', op, orig],
    ['replacement', rp, cp],
  ] as const) {
    sources.push({ role, kind: 'price', source: pr.source, sourceRef: pr.sourceRef, date: pr.observedAt, branch: pr.branch.name, stale: !!pr.stale });
    if (pr.stale) flags.push({ code: 'stale_price', detail: `${role} price served from cache, retrieved ${pr.observedAt}` });
    const u = pp.choice.used;
    const outdated = !u.labelDate || u.labelDate < outdatedBefore;
    sources.push({
      role,
      kind: 'nutrition',
      source: u.source,
      sourceRef: u.sourceRef,
      date: u.labelDate,
      outdated,
      choice: pp.choice.reason,
      method: u.method,
      alternatives: pp.choice.alternatives,
      ...(u.sourceUrl ? { sourceUrl: u.sourceUrl } : {}),
      ...(u.transcribedBy ? { transcribedBy: u.transcribedBy } : {}),
    });
    if (outdated) flags.push({ code: 'label_outdated', detail: `${role} label ${u.labelDate ?? 'undated'}: label may be outdated` });
    for (const f of pp.r.product.flags) {
      if (f.code === 'size_conflict' || f.code === 'size_inferred') flags.push({ code: f.code, detail: `${role}: ${f.detail}` });
    }
    if (itemSample(pp.r)) flags.push({ code: 'sample_data', detail: `${role} uses sample data` });
  }

  const nutrients: NutrientRow[] = PER100_KEYS.map((k) => {
    const o = on[k];
    const n = cn[k];
    return {
      key: k,
      label: NUTRIENT_LABEL[k],
      unit: NUTRIENT_UNIT[k],
      original: o,
      replacement: n,
      delta: o == null || n == null ? null : n - o,
      ...(k === 'totalSugars_g' ? { contextOnly: true } : {}),
    };
  });
  // trip impact needs the package dimension to match the nutrition basis (never convert g <-> mL)
  const tripKnown = orig.unit === orig.basis;
  const tripImpact = tripKnown ? (gImp * origTotal) / 100 : null;
  const tripImpactNote = tripKnown
    ? null
    : `package sold by ${DIMENSION[orig.unit]} ("${orig.r.product.size!.label}") but nutrition is per 100 ${orig.basis}; trip total unknown, per-100 values only`;
  const dates = [orig.choice.used.labelDate, cp.choice.used.labelDate].filter((d): d is string => !!d).sort();
  const why = {
    codes: [
      `goal_${input.primaryGoal}`,
      'meets_threshold',
      ...(estimated ? ['goal_estimated'] : []),
      ...(secondary?.status === 'ok' ? ['secondary_ok'] : secondary?.status === 'unknown' ? ['secondary_unknown'] : []),
      regular.differenceCents < 0 ? 'saves_money' : regular.differenceCents === 0 ? 'same_cost' : 'costs_more',
      ...(tripKnown ? [] : ['trip_impact_unknown']),
      ...flags.map((f) => f.code),
    ],
    numbers: {
      deltaPer100: gDelta,
      improvementPer100: gImp,
      threshold,
      quantityBought: origTotal,
      tripImpact,
      packagesNeeded,
      regularDifferenceCents: regular.differenceCents,
      promoDifferenceCents: promo?.differenceCents ?? null,
    },
  };
  return {
    option: {
      itemId: item.id,
      group: kind.group.id,
      original: summarize(orig.r.product),
      replacement: summarize(c),
      basis: orig.basis,
      nutrients,
      goal: {
        goal: input.primaryGoal,
        nutrient: goal.nutrient,
        deltaPer100: gDelta,
        improvementPer100: gImp,
        quantityBought: origTotal,
        quantityUnit: orig.unit,
        tripImpact,
        tripImpactNote,
        ...(estimated ? { estimated: true as const } : {}),
      },
      secondary,
      packagesNeeded,
      originalPackages: item.quantity,
      cost: { regular, promo },
      sources,
      flags,
      why,
      oldestLabelDate: dates[0] ?? null,
      replacementLabelDate: cp.choice.used.labelDate,
    },
  };
}

// ---------- set selection ----------
/** Full order for options: compareSingle, then lower cost, newer replacement label, stable key. */
function rank(a: SwapOption, b: SwapOption): number {
  const c = compareSingle(a, b);
  if (Math.abs(c) > EPS) return c;
  if (a.cost.regular.differenceCents !== b.cost.regular.differenceCents) return a.cost.regular.differenceCents - b.cost.regular.differenceCents;
  const la = a.replacementLabelDate ?? '0000-00-00';
  const lb = b.replacementLabelDate ?? '0000-00-00';
  if (la !== lb) return la > lb ? -1 : 1; // newer label wins
  const ka = `${a.itemId}>${a.replacement.ref}`;
  const kb = `${b.itemId}>${b.replacement.ref}`;
  return ka < kb ? -1 : ka > kb ? 1 : 0;
}

const costOf = (o: SwapOption) => o.cost.regular.differenceCents;

/**
 * Greedy set selection (replaces exhaustive pairs; scales to MAX_SWAPS 5):
 *  1. per item, the best option (a saving on one swap can pay for a cost on another)
 *  2. top `maxSwaps` items by that option
 *  3. while the set is over budget: the lowest-ranked swap that costs extra moves to its
 *     item's next cheaper option, or is dropped when there is none
 *  4. open slots are refilled, in rank order, with options that still fit
 */
export function chooseBestSet(options: SwapOption[], budgetCents: number, maxSwaps = MAX_SWAPS): SwapOption[] {
  if (maxSwaps <= 0 || !options.length) return [];
  const byItem = new Map<string, SwapOption[]>();
  for (const o of options) {
    const list = byItem.get(o.itemId) ?? [];
    list.push(o);
    byItem.set(o.itemId, list);
  }
  for (const list of byItem.values()) list.sort(rank);
  const heads = [...byItem.values()].map((l) => l[0]!).sort(rank);
  const chosen = heads.slice(0, maxSwaps);
  const total = () => chosen.reduce((s, o) => s + costOf(o), 0);
  while (chosen.length && total() > budgetCents) {
    // lowest-ranked swap that costs extra (savers only help the budget)
    let idx = -1;
    for (let i = chosen.length - 1; i >= 0; i--) {
      if (costOf(chosen[i]!) > 0) {
        idx = i;
        break;
      }
    }
    if (idx < 0) break; // unreachable: all <= 0 cannot exceed a budget >= 0
    const cur = chosen[idx]!;
    const cheaper = byItem.get(cur.itemId)!.find((o) => costOf(o) < costOf(cur));
    if (cheaper) chosen[idx] = cheaper;
    else chosen.splice(idx, 1);
  }
  // refill open slots with items left out, best first, if they still fit
  const used = new Set(chosen.map((o) => o.itemId));
  for (const list of [...byItem.values()].sort((a, b) => rank(a[0]!, b[0]!))) {
    if (chosen.length >= maxSwaps) break;
    if (used.has(list[0]!.itemId)) continue;
    const spare = budgetCents - total();
    const fit = list.find((o) => costOf(o) <= spare);
    if (fit) {
      chosen.push(fit);
      used.add(fit.itemId);
    }
  }
  return chosen.sort(rank);
}

/** Single swaps: known trip impact first (largest), then unknown by per-100 improvement. */
export function compareSingle(a: SwapOption, b: SwapOption): number {
  const ak = a.goal.tripImpact != null;
  const bk = b.goal.tripImpact != null;
  if (ak !== bk) return ak ? -1 : 1;
  if (ak && bk) return b.goal.tripImpact! - a.goal.tripImpact!;
  return b.goal.improvementPer100 - a.goal.improvementPer100;
}

const REASON_PRIORITY: CandidateReason[] = [
  'secondary_worse',
  'below_threshold',
  'goal_nutrient_unknown',
  'size_unknown',
  'basis_mismatch',
  'package_dimension_mismatch',
  'price_unknown',
  'excluded',
];

const DIMENSION: Record<'g' | 'ml' | 'each', string> = { g: 'weight', ml: 'volume', each: 'count' };

// ---------- main ----------
export function planSwaps(input: PlanInput): PlanResult {
  const goal = GOALS[input.primaryGoal];
  const locked = new Set(input.lockedItemIds);
  const excluded = new Set(input.excludedCandidateIds ?? []);
  const outcomes = new Map<string, ItemOutcome>();
  const allOptions: SwapOption[] = [];
  const optionsByItem = new Map<string, SwapOption[]>();
  const reasonTotals: Partial<Record<CandidateReason, number>> = {};
  let candidatesEvaluated = 0;
  let containsSample = false;

  for (const item of input.items) {
    const base = { itemId: item.id, query: item.query, description: item.resolved?.product.description };
    if (itemSample(item.resolved)) containsSample = true;
    if (locked.has(item.id)) {
      outcomes.set(item.id, { ...base, code: 'locked', detail: 'locked by shopper; never swapped' });
      continue;
    }
    if (!item.resolved) {
      outcomes.set(item.id, {
        ...base,
        code: 'unresolved',
        detail: item.unresolved?.detail ?? `needs resolution (${item.unresolved?.reason ?? 'unknown'})`,
        unresolved: item.unresolved ?? { reason: 'not_found', candidates: [] },
      });
      continue;
    }
    const orig = prepare(item.resolved, goal.nutrient);
    if (!orig.ok) {
      outcomes.set(item.id, { ...base, code: orig.code, detail: `original: ${orig.detail}` });
      continue;
    }
    const cands = input.candidates[item.id] ?? [];
    const rejections: CandidateRejection[] = [];
    const opts: SwapOption[] = [];
    for (const cand of cands) {
      if (itemSample(cand)) containsSample = true;
      if (excluded.has(cand.product.ref)) {
        rejections.push({ candidateRef: cand.product.ref, description: cand.product.description, reason: 'excluded', detail: 'you rejected this swap' });
        continue;
      }
      const res = evaluate(item, orig, cand, input);
      if ('option' in res) opts.push(res.option);
      else rejections.push(res.rejection);
    }
    const relevant = rejections.filter((r) => r.reason !== 'same_product' && r.reason !== 'not_same_kind');
    candidatesEvaluated += relevant.length + opts.length;
    const counts: Partial<Record<CandidateReason, number>> = {};
    for (const r of rejections) {
      counts[r.reason] = (counts[r.reason] ?? 0) + 1;
      if (r.reason !== 'same_product' && r.reason !== 'not_same_kind') reasonTotals[r.reason] = (reasonTotals[r.reason] ?? 0) + 1;
    }
    optionsByItem.set(item.id, opts);
    allOptions.push(...opts);
    const common = { ...base, candidateReasonCounts: counts, rejections, eligibleCount: opts.length };
    if (!opts.length) {
      if (!relevant.length) {
        const group = swapGroupFor(item.resolved.product);
        outcomes.set(item.id, {
          ...common,
          code: 'no_candidates',
          detail: group
            ? `no candidates of the same kind (${group.label}) were found`
            : 'product is not in any curated swap group',
        });
        continue;
      }
      const code = REASON_PRIORITY.find((r) => counts[r]) ?? 'goal_nutrient_unknown';
      const best = Math.max(...relevant.map((r) => r.improvementPer100 ?? -Infinity));
      outcomes.set(item.id, {
        ...common,
        code: code as ItemOutcomeCode,
        detail: `${counts[code]} of ${relevant.length} same-kind candidates: ${relevant.find((r) => r.reason === code)!.detail}`,
        ...(Number.isFinite(best) ? { bestImprovementPer100: best } : {}),
      });
      continue;
    }
    outcomes.set(item.id, { ...common, code: 'not_selected', detail: 'qualifying swaps exist' });
  }

  // pinned (accepted) swaps stay; only the open slots are re-planned with the remaining budget
  const maxSwaps = input.maxSwaps ?? MAX_SWAPS;
  const pinned: SwapOption[] = [];
  const pinnedDropped: PlanResult['pinnedDropped'] = [];
  for (const p of input.pinnedSwaps ?? []) {
    if (pinned.length >= maxSwaps || pinned.some((x) => x.itemId === p.itemId)) {
      pinnedDropped.push({ ...p, reason: 'only one pinned swap per item and at most the maximum number of swaps' });
      continue;
    }
    const opt = allOptions.find((o) => o.itemId === p.itemId && o.replacement.ref === p.candidateRef);
    if (opt) pinned.push({ ...opt, pinned: true });
    else {
      const rej = outcomes.get(p.itemId)?.rejections?.find((r) => r.candidateRef === p.candidateRef);
      pinnedDropped.push({ ...p, reason: rej ? rej.detail : 'no longer available for this item' });
    }
  }
  const pinnedItems = new Set(pinned.map((x) => x.itemId));
  const pinnedCents = pinned.reduce((s, o) => s + o.cost.regular.differenceCents, 0);
  const remainingCents = input.maxExtraSpendCents == null ? null : input.maxExtraSpendCents - pinnedCents;
  const openSlots = maxSwaps - pinned.length;
  const swaps = [
    ...pinned,
    ...chooseBestSet(
      allOptions.filter((o) => !pinnedItems.has(o.itemId)),
      remainingCents ?? Infinity,
      openSlots,
    ),
  ];
  const chosenItems = new Set(swaps.map((s) => s.itemId));
  for (const [itemId, opts] of optionsByItem) {
    if (!opts.length) continue;
    const o = outcomes.get(itemId)!;
    if (chosenItems.has(itemId)) {
      outcomes.set(itemId, { ...o, code: 'swapped', detail: 'swap chosen' });
      continue;
    }
    const cheapest = [...opts].sort((a, b) => a.cost.regular.differenceCents - b.cost.regular.differenceCents || compareSingle(a, b))[0]!;
    const cq = {
      replacementRef: cheapest.replacement.ref,
      description: cheapest.replacement.description,
      differenceCents: cheapest.cost.regular.differenceCents,
      tripImpact: cheapest.goal.tripImpact,
      group: cheapest.group,
    };
    if (remainingCents != null && cheapest.cost.regular.differenceCents > remainingCents) {
      outcomes.set(itemId, {
        ...o,
        code: 'over_budget',
        detail: `cheapest qualifying swap costs ${cq.differenceCents} cents more; budget left ${remainingCents} of ${input.maxExtraSpendCents}`,
        cheapestQualifying: cq,
      });
    } else {
      outcomes.set(itemId, {
        ...o,
        code: 'not_selected',
        detail:
          remainingCents == null
            ? `a better set of up to ${input.maxSwaps ?? MAX_SWAPS} swaps was chosen`
            : `fits the budget alone, but a better set of up to ${input.maxSwaps ?? MAX_SWAPS} swaps within the combined budget was chosen`,
        cheapestQualifying: cq,
      });
    }
  }

  const itemOutcomes = input.items.map((i) => outcomes.get(i.id)!);
  const promoParts = swaps.map((s) => s.cost.promo?.differenceCents ?? s.cost.regular.differenceCents);
  return {
    primaryGoal: input.primaryGoal,
    secondaryGoal: input.secondaryGoal ?? null,
    maxExtraSpendCents: input.maxExtraSpendCents,
    budget: { maxExtraSpendCents: input.maxExtraSpendCents, pinnedCents, remainingCents, openSlots },
    pinnedDropped,
    swaps,
    combined: swaps.length
      ? {
          differenceCents: swaps.reduce((s, o) => s + o.cost.regular.differenceCents, 0),
          promoDifferenceCents: swaps.some((s) => s.cost.promo) ? promoParts.reduce((a, b) => a + b, 0) : null,
          tripImpact: swaps.reduce((s, o) => s + (o.goal.tripImpact ?? 0), 0),
          tripImpactUnknown: swaps.filter((o) => o.goal.tripImpact == null).length,
          unit: NUTRIENT_UNIT[goal.nutrient],
        }
      : null,
    itemOutcomes,
    noSwapReason: swaps.length ? null : { items: itemOutcomes },
    stats: {
      items: input.items.length,
      resolved: input.items.filter((i) => i.resolved).length,
      unresolved: input.items.filter((i) => !i.resolved).length,
      locked: input.items.filter((i) => locked.has(i.id)).length,
      candidatesEvaluated,
      eligibleOptions: allOptions.length,
      candidateReasonCounts: reasonTotals,
    },
    containsSample,
  };
}

