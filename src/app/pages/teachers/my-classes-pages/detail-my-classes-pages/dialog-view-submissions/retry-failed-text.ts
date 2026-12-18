import type { FailedEvaluationRetryResult, FailedEvaluationSummary } from '../../../../../api/assignment-api.service';

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const RETRY_FAILED_TITLE = 'Retry failed marking';
export const RETRY_FAILED_NONE = 'These submissions failed in another way: open each one to retry.';

/** The confirmation: how many, the most credits it may use (1 each, only when marked), and what it leaves out. Plain text only. */
export function retryFailedConfirmText(summary: FailedEvaluationSummary): string {
  const n = summary.eligibleCount;
  const parts = [`Retry marking for ${count(n, 'submission')}? Each one that is marked uses 1 Assessment Credit, so this uses at most `
    + `${count(n, 'credit')}. A retry that fails uses none.`];
  const have = summary.availableCredits;
  if (typeof have === 'number' && have < n) {
    parts.push(`You have ${count(have, 'credit')}, so only ${count(have, 'submission')} will be retried.`);
  }
  const other = summary.openIndividuallyCount || 0;
  if (other > 0) parts.push(`${count(other, 'other submission')} failed in another way: open each one to retry.`);
  return parts.join(' ');
}

export function retryFailedConfirmLabel(summary: FailedEvaluationSummary): string {
  return `Retry ${count(summary.eligibleCount, 'submission')}`;
}

/** What the start did. */
export function retryFailedResultText(result: FailedEvaluationRetryResult): string {
  const parts = [result.queuedCount > 0 ? `Retrying marking for ${count(result.queuedCount, 'submission')}.` : 'No submission was retried.'];
  if (result.refusedNoCreditsCount > 0) parts.push(`${count(result.refusedNoCreditsCount, 'submission')} not retried: not enough credits.`);
  if (result.skippedProcessingCount > 0) parts.push(`${count(result.skippedProcessingCount, 'submission')} already being marked.`);
  return parts.join(' ');
}
