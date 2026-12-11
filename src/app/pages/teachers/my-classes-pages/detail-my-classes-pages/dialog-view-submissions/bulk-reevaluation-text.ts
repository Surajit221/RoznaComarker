import type { BulkEvaluationStartResult, StaleEvaluationSummary } from '../../../../../api/assignment-api.service';

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What "Re-evaluate outdated submissions" will do, told before it starts: how many, the credits, and whether error marks may change. */
export function bulkReEvaluationConfirmText(summary: StaleEvaluationSummary): string {
  const eligible = summary.eligibleCount || 0;
  const full = summary.fullCount || 0;
  const rescore = summary.rescoreCount ?? Math.max(0, eligible - full);
  const credits = summary.creditsNeeded ?? eligible;
  const parts = [
    `Re-evaluate ${count(eligible, 'submission')} with the current rubric and grading settings?`,
    `This uses up to ${count(credits, 'Assessment Credit')}, 1 per submission.`
  ];
  if (rescore > 0) parts.push(`${rescore} will be re-scored on ${rescore === 1 ? 'its' : 'their'} existing corrections; error marks stay the same.`);
  if (full > 0) {
    const settings = (summary.fullReasons?.settings || 0) > 0;
    const context = (summary.fullReasons?.context || 0) > 0;
    const reason = settings && context ? 'the AI grading settings or the title or instructions changed'
      : context ? 'the title or instructions changed' : 'the AI grading settings changed';
    parts.push(`${full} need${full === 1 ? 's' : ''} a full re-analysis because ${reason}; ${full === 1 ? 'its' : 'their'} error marks may change.`);
  }
  parts.push('Submissions whose score you changed by hand are skipped.');
  return parts.join(' ');
}

/** What actually happened: queued, skipped and refused, from the server's counts. */
export function bulkReEvaluationResultText(result: BulkEvaluationStartResult): { text: string; icon: 'success' | 'warning' } {
  const parts: string[] = [];
  const hasSplit = result.rescoreQueuedCount != null || result.fullQueuedCount != null;
  if (hasSplit) {
    if (result.rescoreQueuedCount) parts.push(`${count(result.rescoreQueuedCount, 'submission')} queued for re-scoring`);
    if (result.fullQueuedCount) parts.push(`${count(result.fullQueuedCount, 'submission')} queued for full re-analysis`);
  } else if (result.startedCount) parts.push(`${count(result.startedCount, 'submission')} queued`);
  if (result.skippedOverrideCount) parts.push(`${result.skippedOverrideCount} skipped (score changed by hand)`);
  if (result.skippedProcessingCount) parts.push(`${result.skippedProcessingCount} already processing`);
  if (result.skippedNotReadyCount) parts.push(`${result.skippedNotReadyCount} not ready`);
  const refused = result.refusedNoCreditsCount || 0;
  if (refused) parts.push(`${refused} refused: not enough Assessment Credits`);
  const unconfirmed = result.needsConfirmationCount || 0;
  if (unconfirmed) parts.push(`${unconfirmed} not started: full re-analysis was not confirmed`);
  const text = parts.length ? `${parts.join(', ')}.` : 'No submissions were re-evaluated.';
  return { text, icon: result.startedCount > 0 && !refused && !unconfirmed ? 'success' : 'warning' };
}
