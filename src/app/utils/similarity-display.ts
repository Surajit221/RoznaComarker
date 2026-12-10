// Similarity panel display helpers: source colours (always shown with the source number: colour is never the only signal), percentages,
// and the fixed English texts for states and reasons.
import type { SimilarityOrigin, SimilaritySource } from '../api/similarity-api.service';

// Ten light hues, each at least 7.9:1 with the dark text (#17233d) on it. From source 11 they repeat: the number tells the sources apart,
// and the underline changes (solid for 1-10, dashed for 11-20, dotted after). The same list as the teacher PDF (backend pdfHtml.js COLORS).
export const SIMILARITY_COLORS: readonly string[] = ['#f5b8b8', '#f5d6b8', '#f1ea9d', '#ccf5b8', '#b8f5d1', '#b8f5f5', '#b8d6f5', '#bdb8f5', '#e0b8f5', '#f5b8e0'];
export const colorFor = (number: number | null | undefined): string =>
  number ? SIMILARITY_COLORS[(number - 1) % SIMILARITY_COLORS.length] : '#e5e7eb';
export const underlineFor = (number: number | null | undefined): 'solid' | 'dashed' | 'dotted' =>
  (['solid', 'dashed', 'dotted'] as const)[Math.min(2, Math.floor((Math.max(1, number || 1) - 1) / SIMILARITY_COLORS.length))];
/**
 * A passage cut at its sentence and paragraph ends, so that every piece starts with its source numbers (a long match never shows colour
 * alone): [[start, end], ...] on the same text, the spaces between pieces left out. A sentence ends at . ! or ? (and any closing quote or
 * bracket) before a space; a paragraph at a line break. The same rule as the PDF (backend pdfHtml.js passagePieces).
 */
export function passagePieces(text: string, start: number, end: number): [number, number][] {
  const out: [number, number][] = [];
  let from = start;
  for (let i = start; i < end; i++) {
    let stop = -1;
    if (text[i] === '\n') stop = i;
    else if ('.!?'.includes(text[i])) {
      let k = i + 1;
      while (k < end && '"\'\u2019\u201d)]'.includes(text[k])) k++;
      if (k < end && /\s/.test(text[k])) stop = k;
    }
    if (stop < 0) continue;
    if (text.slice(from, stop).trim()) out.push([from, stop]);
    let j = stop;
    while (j < end && /\s/.test(text[j])) j++;
    from = j;
    i = j - 1;
  }
  if (from < end && text.slice(from, end).trim()) out.push([from, end]);
  return out.length ? out : [[start, end]];
}
/** How overlapping matches are shown (the same rule as the PDF). */
export const OVERLAP_RULE_TEXT = 'Each passage starts with the number of its source. Where sources overlap, the passage takes the colour of the source with '
  + 'the most matching words, and the numbers after it are the other sources with the same words.';

/** "20%", "<1%" for a source with words that rounds to 0, "" when there is no percentage (excluded, not compared). */
export function percentText(source: Pick<SimilaritySource, 'percent' | 'words'>): string {
  if (source.percent === null || source.percent === undefined) return '';
  return source.percent === 0 && source.words > 0 ? '<1%' : `${source.percent}%`;
}
/** The source type under its name (the same words as the PDF, backend pdfHtml.js ORIGIN_TEXT). */
export const ORIGIN_TEXT: Readonly<Record<SimilarityOrigin, string>> = { web: 'Web', repository: 'Academic or repository', own_class: 'Rubrilo essay',
  same_student: 'Same student, another assignment', other_class: 'Another class', removed: '' };
/** The type line for a source, or '' (a removed essay, an unknown type, or a type that would only repeat its name). */
export function originText(source: Pick<SimilaritySource, 'origin' | 'label'>): string {
  const text = source.origin && Object.prototype.hasOwnProperty.call(ORIGIN_TEXT, source.origin) ? ORIGIN_TEXT[source.origin] : '';
  return text && text !== source.label ? text : '';
}
/** Why a found source was not compared, when exclusions removed its matched words (the same words as the PDF, backend pdfHtml.js). */
export const NOT_COMPARED_TEXT: Readonly<Record<string, string>> = {
  excluded_quotes: 'Matched text excluded: inside quotation marks',
  excluded_assignment_material: 'Matched text excluded: from the assignment material'
};
/** The line for a source that was not compared: its reason, else "Found but not compared" (with the provider's count); '' when compared. */
export function notComparedText(source: Pick<SimilaritySource, 'compared' | 'approxWords' | 'notComparedReason'>): string {
  if (source.compared) return '';
  const reason = source.notComparedReason;
  if (reason && Object.prototype.hasOwnProperty.call(NOT_COMPARED_TEXT, reason)) return NOT_COMPARED_TEXT[reason];
  return `Found but not compared${source.approxWords ? ` (about ${source.approxWords} words)` : ''}`;
}
export const overallText = (percent: number, matchedWords: number): string => (percent === 0 && matchedWords > 0 ? '<1%' : `${percent}%`);

export const NOT_ELIGIBLE_TEXT: Readonly<Record<string, string>> = {
  no_text: 'This essay has no text to check yet.',
  transcript_not_confirmed: 'The similarity check needs a confirmed transcript. Review the source text first.',
  too_long: 'This essay is too long for a similarity check.'
};

export const ERROR_TEXT: Readonly<Record<string, string>> = {
  SIMILARITY_IN_PROGRESS: 'A similarity check is already running for this essay.',
  SIMILARITY_SUBMISSION_CAP: 'This essay has been checked the maximum number of times.',
  SIMILARITY_DAILY_CAP: 'You have used all of today\'s similarity checks. Try again tomorrow.',
  SIMILARITY_NOT_RETRYABLE: 'There is nothing to try again for this check.',
  SIMILARITY_NOT_ELIGIBLE: 'This essay cannot be checked yet.',
  SIMILARITY_REVISION_CONFLICT: 'This report changed and has been reloaded.'
};

const RUBRILO_ONLY = 'Compared with other essays in Rubrilo only';
const UNAVAILABLE = `The internet check is unavailable right now. ${RUBRILO_ONLY}.`;
/** Why an internet check was not sent (state skipped), by reason. */
const SKIPPED_TEXT: Readonly<Record<string, string>> = {
  daily_spend_reached: `${RUBRILO_ONLY}: today's internet check limit was reached.`,
  monthly_credits_reached: `${RUBRILO_ONLY}: this month's internet check limit was reached.`,
  too_long_for_internet: `${RUBRILO_ONLY}: this essay is too long for the internet check.`,
  out_of_credits: `${RUBRILO_ONLY}: the internet check has no credits left.`,
  service_unavailable: UNAVAILABLE
};
/** A completed internet check that is not a full new result, by reason. */
const COMPLETED_TEXT: Readonly<Record<string, string>> = {
  partial_results: 'The internet check returned only part of its results: some internet matches may be missing.',
  reused_unchanged_text: 'This essay has not changed since its last internet check, so those internet results are shown again.'
};
const byReason = (table: Readonly<Record<string, string>>, reason: string | null): string | undefined =>
  reason && Object.prototype.hasOwnProperty.call(table, reason) ? table[reason] : undefined;

export function externalNote(state: string, reason: string | null): string {
  switch (state) {
    case 'not_permitted': return `${RUBRILO_ONLY}: this essay was submitted before the similarity notice.`;
    case 'not_configured': return `${RUBRILO_ONLY}.`;
    case 'skipped': return byReason(SKIPPED_TEXT, reason) ?? `${RUBRILO_ONLY}.`;
    case 'submitted': case 'pending': return 'Rubrilo comparison done. The internet check is still running.';
    case 'failed': return reason === 'service_unavailable' ? UNAVAILABLE
      : reason === 'out_of_credits' ? `The internet check has no credits left. ${RUBRILO_ONLY}.` : `The internet check could not be completed. ${RUBRILO_ONLY}.`;
    case 'expired': return `The internet check did not finish. ${RUBRILO_ONLY}.`;
    case 'completed': return byReason(COMPLETED_TEXT, reason) ?? '';
    default: return '';
  }
}

/**
 * Display only: the essay as flowing paragraphs. A single line break (the handwriting's line ends) becomes a space; a paragraph break (a
 * blank line, also with spaces or a carriage return on it) and the page separator stay. Same length and every other character unchanged,
 * so highlight offsets stay exact. Never applied to the stored text or to anything sent to the server.
 */
export function flowText(text: string): string {
  const t = typeof text === 'string' ? text : '';
  const out = t.split('');
  const blank = (c: string) => c === ' ' || c === '\t' || c === '\r';
  for (let i = 0; i < t.length; i++) {
    if (t[i] !== '\n') continue;
    let j = i - 1; while (j >= 0 && blank(t[j])) j--;
    let k = i + 1; while (k < t.length && blank(t[k])) k++;
    if ((j >= 0 && t[j] === '\n') || (k < t.length && t[k] === '\n')) continue;
    out[i] = ' ';
    if (i > 0 && t[i - 1] === '\r') out[i - 1] = ' ';
  }
  return out.join('');
}

/**
 * Brings el into view inside its panel scroller by setting that scroller's scrollTop only. Never scrollIntoView: it also scrolls every
 * scrolling ancestor (the layout's main area, the document), which is how a second page scrollbar and a page that jumps came about.
 * Does nothing when el is already fully visible or is not inside the scroller.
 */
export function scrollWithin(scroller: HTMLElement, el: HTMLElement, margin = 8): void {
  if (!scroller || !el || el === scroller || !scroller.contains(el)) return;
  const box = scroller.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  if (r.top < box.top + margin) scroller.scrollTop += r.top - box.top - margin;
  else if (r.bottom > box.bottom - margin) scroller.scrollTop += Math.min(r.bottom - box.bottom + margin, r.top - box.top - margin);
}
