import { assessmentCategoryLabel, assessmentCategoryRank } from '../../constants/assessment-categories';
import { categoryTone, type CorrectionCategoryKey } from '../../constants/category-palette';
import { DEFAULT_CORRECTION_LEGEND } from '../../constants/correction-legend.default';
import type { DetailedFeedbackArea, DetailedFeedbackExample } from '../../models/submission-feedback.model';
import type { CanonicalCategory, CanonicalResultViewState } from '../../utils/canonical-result-state.util';
import type { TrialCorrection, TrialResult } from './free-trial-api';

/**
 * What the free result shows of the real result page, built from the shown corrections only (the server sends nothing else: no score, no
 * feedback, no other words). Every function reads result.corrections and result.correctionsAvailable, never any other field.
 */

const CATEGORIES: readonly CanonicalCategory[] = ['content', 'grammar', 'organization', 'vocabulary', 'mechanics'];

/** The category of a correction ("GRAMMAR", "Grammar", "Grammar (Sentence & Structure)"), or null when it is not one of the five. */
function keyOf(item: TrialCorrection): CorrectionCategoryKey | null {
  return categoryTone(item.category)?.key ?? null;
}

function counts(result: TrialResult): Record<CanonicalCategory, number> {
  const tally = Object.fromEntries(CATEGORIES.map(category => [category, 0])) as Record<CanonicalCategory, number>;
  if (!result.correctionsAvailable) return tally;
  for (const item of result.corrections) {
    const key = keyOf(item);
    if (key) tally[key.toLowerCase() as CanonicalCategory] += 1;
  }
  return tally;
}

/**
 * The two fields of a result state that the shared Correction Statistics card reads (categoryDisplay: availability and statistics).
 * The rest of a real result state does not exist for a free try, so it is left out on purpose.
 */
export function trialStatisticsState(result: TrialResult): CanonicalResultViewState {
  const tally = counts(result), availability = result.correctionsAvailable ? 'available' : 'failed';
  return {
    categoryAvailability: Object.fromEntries(CATEGORIES.map(category => [category, availability])),
    statistics: Object.fromEntries(CATEGORIES.map(category => [category, result.correctionsAvailable ? tally[category] : null])),
  } as unknown as CanonicalResultViewState;
}

/** The bar widths of the real page (my-submission-page.ts barPct): each category's share of all counted corrections, rounded. */
export function trialBarWidths(result: TrialResult): Partial<Record<CanonicalCategory, string>> {
  const tally = counts(result), total = Math.max(1, CATEGORIES.reduce((sum, category) => sum + tally[category], 0));
  return Object.fromEntries(CATEGORIES.map(category => [category, `${Math.max(0, Math.min(100, Math.round((tally[category] / total) * 100)))}%`]));
}

export interface TrialLegendItem { symbol: string; label: string; fill: string; text: string; edge: string; }

/** The real page's Correction Legend card for the fixed default legend: every symbol, in order, with its category colours (the legend has no repeats). */
export function trialLegendItems(): TrialLegendItem[] {
  const items: TrialLegendItem[] = [];
  for (const group of DEFAULT_CORRECTION_LEGEND.groups) {
    const tone = categoryTone(group.key, group.color);
    for (const entry of group.symbols) {
      const symbol = String(entry.symbol || '').trim().toUpperCase().replace(/\s+/g, '_');
      if (!symbol || !tone) continue;
      items.push({ symbol, label: String(entry.label || symbol), fill: tone.fill, text: tone.text, edge: tone.edge });
    }
  }
  return items;
}

const EXAMPLES_PER_CARD = 2;
const SYMBOLS_PER_CARD = 3;

/**
 * The first `count` cards of "Areas for Improvement", in the real card's shape: the categories with the most shown corrections, ties in
 * the usual category order. Each card holds its count, its most frequent symbols and its first examples in text order. No score and no
 * written explanation: those are part of the feedback, which a free try does not have.
 */
export function trialFeedbackAreas(result: TrialResult, count = 2): DetailedFeedbackArea[] {
  if (!result.correctionsAvailable) return [];
  const groups = new Map<CorrectionCategoryKey, { item: TrialCorrection; index: number }[]>();
  result.corrections.forEach((item, index) => {
    const key = keyOf(item);
    if (key && item.symbol && item.quotedText) groups.set(key, [...(groups.get(key) ?? []), { item, index }]);
  });
  return [...groups].sort(([a, left], [b, right]) => right.length - left.length || assessmentCategoryRank(a) - assessmentCategoryRank(b))
    .slice(0, count)
    .map(([key, entries]): DetailedFeedbackArea => {
      const symbols = new Map<string, number>();
      for (const { item } of entries) symbols.set(item.symbol!, (symbols.get(item.symbol!) ?? 0) + 1);
      const examples = [...entries].sort((x, y) => x.item.startChar - y.item.startChar).slice(0, EXAMPLES_PER_CARD)
        .map(({ item, index }): DetailedFeedbackExample => ({ correctionId: `c${index}`, symbol: item.symbol!, symbolLabel: item.symbolLabel ?? '',
          quotedText: item.quotedText!, message: item.message ?? '', suggestedText: item.suggestedText ?? '' }));
      return {
        id: `trial_${key.toLowerCase()}`, category: key, title: assessmentCategoryLabel(key), issueCount: entries.length, score: 0, maxScore: 0,
        explanation: '', dominantSymbols: [...symbols].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).slice(0, SYMBOLS_PER_CARD).map(([symbol]) => symbol),
        examples,
      };
    });
}
