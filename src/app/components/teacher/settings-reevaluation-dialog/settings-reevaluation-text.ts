import type { SettingsReevaluationStartResult, SettingsReevaluationSummary } from '../../../api/assignment-api.service';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const isAre = (n: number) => (n === 1 ? 'is' : 'are');

/** Shown for essays only, where the teacher reads before confirming: a full re-analysis hides the score while it runs. */
export const ESSAY_HIDDEN_SCORE_WARNING = 'While each essay is re-analysed, the student does not see a score. If a re-analysis fails, its score stays hidden until you retry.';
export const INCLUDE_REVIEWED_LABEL = 'Include already reviewed submissions';
export const OLDER_SETTINGS_ESSAY_NOTE = 'This essay was evaluated with older AI settings. Use "Generate AI Feedback" to re-evaluate it with the current settings (1 credit).';
export const OLDER_SETTINGS_SPEAKING_NOTE = 'This recording was marked with older AI settings. Use "Re-evaluate" to mark it again with the current settings (1 credit).';

/** Submissions a re-evaluation can include (re-evaluated by default, plus the reviewed ones the teacher may include). */
export function offerableCount(summary: SettingsReevaluationSummary | null | undefined): number {
  return summary ? (summary.eligibleCount || 0) + (summary.reviewedCount || 0) : 0;
}

/** Credits the confirmed run needs: 1 per submission it includes. */
export function creditsFor(summary: SettingsReevaluationSummary, includeReviewed: boolean): number {
  return includeReviewed ? summary.creditsNeededWithReviewed : summary.creditsNeeded;
}

/** "You need N credits and have B." when the balance is known and too low; otherwise null. */
export function shortfallText(summary: SettingsReevaluationSummary, includeReviewed: boolean): string | null {
  const needed = creditsFor(summary, includeReviewed);
  const have = summary.availableCredits;
  return typeof have === 'number' && needed > have ? `You need ${needed} credits and have ${have}.` : null;
}

export interface SettingsReevaluationCopy {
  heading: string;
  intro: string;
  credits: string;
  /** Lines the teacher reads before confirming, in order. */
  details: string[];
  /** Essays only. */
  warning: string | null;
  /** The checkbox is offered only when some submissions are reviewed. */
  offerInclude: boolean;
}

export function settingsReevaluationCopy(summary: SettingsReevaluationSummary, { afterSave, includeReviewed }: { afterSave: boolean; includeReviewed: boolean }):
  SettingsReevaluationCopy {
  const essay = summary.kind !== 'speaking';
  const n = summary.outdatedCount;
  const evaluated = `${plural(n, 'submission')} ${n === 1 ? 'was' : 'were'} evaluated with the old settings.`;
  const intro = afterSave ? `You changed the AI settings. ${evaluated} Re-evaluate them now?`
    : `${plural(n, 'submission')} ${n === 1 ? 'was' : 'were'} evaluated with older AI settings. Re-evaluate them now?`;
  const needed = creditsFor(summary, includeReviewed);
  const balance = typeof summary.availableCredits === 'number' ? `You have ${summary.availableCredits}.` : "Your balance couldn't be checked.";
  const credits = `This uses up to ${plural(needed, 'Assessment Credit')}, 1 per submission. ${balance}`;
  const details: string[] = [];
  details.push(essay ? 'Their error marks may change.' : 'Their scores may change.');
  if (summary.reviewedCount) {
    details.push(`${summary.reviewedCount} already reviewed or with your own criterion scores ${isAre(summary.reviewedCount)} skipped unless you include ${summary.reviewedCount === 1 ? 'it' : 'them'}.`);
  }
  if (summary.overriddenCount) details.push(`${summary.overriddenCount} with a score you changed by hand ${isAre(summary.overriddenCount)} always skipped.`);
  if (summary.notReadyCount) details.push(`${summary.notReadyCount} ${isAre(summary.notReadyCount)} not ready and will be skipped.`);
  if (essay) details.push('Your own marks are kept. Any that no longer fit are listed under "Needs review" on the submission page.');
  details.push('Your comments to students are not changed.');
  return {
    heading: 'Re-evaluate with the new AI settings?',
    intro, credits, details,
    warning: essay ? ESSAY_HIDDEN_SCORE_WARNING : null,
    offerInclude: (summary.reviewedCount || 0) > 0
  };
}

/** What the server did, for the toast. */
export function settingsReevaluationResultText(result: SettingsReevaluationStartResult): string {
  const parts = [`${plural(result.queuedCount, 'submission')} queued for re-evaluation`];
  if (result.skippedReviewedCount) parts.push(`${result.skippedReviewedCount} reviewed skipped`);
  if (result.skippedOverrideCount) parts.push(`${result.skippedOverrideCount} skipped (score changed by hand)`);
  if (result.skippedNotReadyCount) parts.push(`${result.skippedNotReadyCount} not ready`);
  if (result.refusedCount) parts.push(`${result.refusedCount} could not be started`);
  return `${parts.join(', ')}.`;
}

/** The submissions view's note. */
export function olderSettingsCountText(count: number): string {
  return `${plural(count, 'submission')} ${count === 1 ? 'was' : 'were'} evaluated with older AI settings.`;
}
export function settingsRunningText(count: number): string {
  return `${plural(count, 'submission')} ${isAre(count)} being re-evaluated.`;
}
/** Failed marking is retried from each submission's own page (its existing "Retry marking" uses the current settings). */
export function needsRetryText(count: number): string {
  return count === 1 ? '1 submission could not be marked. Open it to retry.' : `${count} submissions could not be marked. Open each one to retry.`;
}
