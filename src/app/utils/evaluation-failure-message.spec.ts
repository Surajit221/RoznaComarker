import { normalizeCanonicalResult } from './canonical-result-state.util';
import { buildEvaluationStatusPresentation } from './evaluation-status-presentation.util';
import type { PreviousEvaluation } from '../models/submission-feedback.model';

/**
 * A failed or blocked evaluation tells the teacher why, in plain words, and that the attempt used no Assessment Credit (a credit is charged only
 * when marking completes). Students keep their own neutral text: no codes, no credits.
 */
describe('evaluation failure message (teacher)', () => {
  const failedWith = (evaluationErrorCode: string | null, evaluationStatus = 'failed', teacher = true, previous = false) =>
    buildEvaluationStatusPresentation({
      canonical: normalizeCanonicalResult({ correctionStatus: 'completed', semanticStatus: 'completed', evaluationStatus,
        detailedFeedbackStatus: 'blocked', manualRetryAllowed: true, evaluationErrorCode }),
      previousEvaluation: previous ? ({ overallScore: 70 } as unknown as PreviousEvaluation) : null,
      teacher
    });

  it('a temporary failure (the AI answer was rejected, a timeout, an interrupted run): try again, no credit used', () => {
    for (const code of ['SEMANTIC_RUBRIC_CONCLUSION_EVIDENCE_INVALID', 'CUSTOM_RUBRIC_LEVEL_INVALID', 'AI_CHAIN_EXHAUSTED', 'AI_TOTAL_BUDGET_EXHAUSTED',
      'EVALUATION_INTERRUPTED', 'PREPARED_RUBRIC_MISSING']) {
      const p = failedWith(code);
      expect(p.message).withContext(code).toBe('Marking could not finish this time. This attempt used no Assessment Credit. Try again: a second try usually works.');
      expect(p.showAction).withContext(code).toBeTrue();
    }
  });

  it('a problem on our side (provider not configured or refused): try later, no credit used', () => {
    for (const code of ['AI_PROVIDER_NOT_CONFIGURED', 'AI_PROVIDER_AUTH_ERROR', 'AI_PROVIDER_PAYMENT_REQUIRED', 'AI_ASSESSMENT_AUTHORITY_INVALID']) {
      expect(failedWith(code).message).withContext(code)
        .toBe('Marking is unavailable because of a problem on our side. This attempt used no Assessment Credit. Please try again later.');
    }
  });

  it('an invalid assignment rubric: fix the rubric first', () => {
    expect(failedWith('INVALID_ASSIGNMENT_RUBRIC').message)
      .toBe("This assignment's rubric cannot be used for marking. Fix the rubric, then try again. This attempt used no Assessment Credit.");
  });

  it('no credits left: add credits first', () => {
    expect(failedWith('INSUFFICIENT_ASSESSMENT_CREDITS', 'blocked').message)
      .toBe('You have no Assessment Credits left. Add credits, then try again. This attempt used no Assessment Credit.');
  });

  it('the transcription needs review first', () => {
    expect(failedWith('OCR_SOURCE_REVIEW_REQUIRED', 'blocked').message)
      .toBe('The transcription needs your review before marking. Review it, then try again. This attempt used no Assessment Credit.');
  });

  it('an unknown or missing code keeps the general text and says no credit was used', () => {
    for (const code of [null, 'SOMETHING_NEW']) {
      expect(failedWith(code).message).withContext(String(code))
        .toBe('The evaluation service could not complete this result. This attempt used no Assessment Credit.');
    }
  });

  it('says the previous score is kept when there is one', () => {
    expect(failedWith('AI_CHAIN_EXHAUSTED', 'failed', true, true).message)
      .toBe('Marking could not finish this time. This attempt used no Assessment Credit. Try again: a second try usually works. The previous completed score is kept.');
  });

  it('students never see codes or credits', () => {
    for (const code of ['SEMANTIC_RUBRIC_CONCLUSION_EVIDENCE_INVALID', 'INSUFFICIENT_ASSESSMENT_CREDITS', 'INVALID_ASSIGNMENT_RUBRIC', null]) {
      const p = failedWith(code, 'failed', false);
      expect(p.message).withContext(String(code)).toBe('Your teacher can retry the evaluation. No updated score is available yet.');
      expect(p.showAction).toBeFalse();
    }
  });

  it('the title and the action are unchanged', () => {
    const p = failedWith('AI_CHAIN_EXHAUSTED');
    expect(p.title).toBe('Re-evaluation could not be completed.');
    expect(p.actionLabel).toBe('Try re-evaluation again');
    expect(p.role).toBe('alert');
  });
});
