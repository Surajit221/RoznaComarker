import { bulkReEvaluationConfirmText, bulkReEvaluationResultText } from './bulk-reevaluation-text';

const summary = { assignmentId: 'a', eligibleCount: 0, skippedOverrideCount: 0, skippedProcessingCount: 0, skippedNotReadyCount: 0 };

describe('bulk re-evaluation texts', () => {
  it('names both reasons for a full re-analysis and uses singular words for one essay', () => {
    const text = bulkReEvaluationConfirmText({ ...summary, eligibleCount: 1, rescoreCount: 0, fullCount: 1,
      fullReasons: { settings: 1, context: 1 }, creditsNeeded: 1 });
    expect(text).toBe('Re-evaluate 1 submission with the current rubric and grading settings? This uses up to 1 Assessment Credit, 1 per submission.'
      + ' 1 needs a full re-analysis because the AI grading settings or the title or instructions changed; its error marks may change.'
      + ' Submissions whose score you changed by hand are skipped.');
  });

  it('a title or instructions change alone is named as such', () => {
    expect(bulkReEvaluationConfirmText({ ...summary, eligibleCount: 2, fullCount: 2, fullReasons: { settings: 0, context: 2 } }))
      .toContain('2 need a full re-analysis because the title or instructions changed; their error marks may change.');
  });

  it('an older server without the split counts is treated as re-scores', () => {
    expect(bulkReEvaluationConfirmText({ ...summary, eligibleCount: 3 }))
      .toContain('This uses up to 3 Assessment Credits, 1 per submission. 3 will be re-scored on their existing corrections');
    expect(bulkReEvaluationResultText({ ...summary, eligibleCount: 3, startedCount: 3, submissionIds: [] }))
      .toEqual({ text: '3 submissions queued.', icon: 'success' });
  });

  it('unconfirmed full re-analyses and an empty start are warnings', () => {
    expect(bulkReEvaluationResultText({ ...summary, startedCount: 0, rescoreQueuedCount: 0, fullQueuedCount: 0,
      needsConfirmationCount: 2, submissionIds: [] }))
      .toEqual({ text: '2 not started: full re-analysis was not confirmed.', icon: 'warning' });
    expect(bulkReEvaluationResultText({ ...summary, startedCount: 0, submissionIds: [] }))
      .toEqual({ text: 'No submissions were re-evaluated.', icon: 'warning' });
  });
});
