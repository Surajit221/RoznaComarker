import type { PreviousEvaluation } from '../models/submission-feedback.model';
import type { CanonicalResultViewState } from './canonical-result-state.util';

export type EvaluationUiState =
  | 'current'
  | 'stale'
  | 'processing'
  | 'evaluation_failed'
  | 'feedback_failed';

export interface EvaluationStatusPresentation {
  state: EvaluationUiState;
  title: string;
  message: string;
  actionLabel: string | null;
  showPanel: boolean;
  showAction: boolean;
  showPreviousScore: boolean;
  role: 'status' | 'alert';
}

const NO_CREDIT = 'This attempt used no Assessment Credit.';
const SERVICE_CODES = new Set(['AI_PROVIDER_NOT_CONFIGURED', 'AI_PROVIDER_AUTH_ERROR', 'AI_PROVIDER_PAYMENT_REQUIRED',
  'AI_ASSESSMENT_AUTHORITY_INVALID']);

/** Teacher text for a failed or blocked evaluation, by its error code. A credit is charged only when marking completes. */
function teacherFailureMessage(code: string | null | undefined): string {
  const value = String(code || '');
  if (value === 'INVALID_ASSIGNMENT_RUBRIC') return `This assignment's rubric cannot be used for marking. Fix the rubric, then try again. ${NO_CREDIT}`;
  if (value === 'INSUFFICIENT_ASSESSMENT_CREDITS') return `You have no Assessment Credits left. Add credits, then try again. ${NO_CREDIT}`;
  if (value === 'OCR_SOURCE_REVIEW_REQUIRED') return `The transcription needs your review before marking. Review it, then try again. ${NO_CREDIT}`;
  if (SERVICE_CODES.has(value)) return `Marking is unavailable because of a problem on our side. ${NO_CREDIT} Please try again later.`;
  if (/^(SEMANTIC_RUBRIC_|CUSTOM_RUBRIC_|PREPARED_RUBRIC_)/.test(value)
    || ['AI_CHAIN_EXHAUSTED', 'AI_TOTAL_BUDGET_EXHAUSTED', 'EVALUATION_INTERRUPTED'].includes(value)) {
    return `Marking could not finish this time. ${NO_CREDIT} Try again: a second try usually works.`;
  }
  return `The evaluation service could not complete this result. ${NO_CREDIT}`;
}

export function buildEvaluationStatusPresentation({
  canonical,
  previousEvaluation,
  teacher
}: {
  canonical: CanonicalResultViewState | null | undefined;
  previousEvaluation?: PreviousEvaluation | null;
  teacher: boolean;
}): EvaluationStatusPresentation {
  const hasPrevious = Number.isFinite(Number(previousEvaluation?.overallScore));
  const evaluationStatus = canonical?.evaluationStatus || 'pending';
  const detailedStatus = canonical?.detailedFeedbackStatus || 'pending';
  if (canonical?.teacherOverride || canonical?.evaluationFreshness === 'overridden') return {
    state: 'current',
    title: 'Up to date',
    message: '',
    actionLabel: null,
    showPanel: false,
    showAction: false,
    showPreviousScore: false,
    role: 'status'
  };

  if (canonical?.evaluationFreshness === 'processing'
    || ['pending', 'processing'].includes(evaluationStatus)
    || Boolean(canonical?.processingActive && evaluationStatus !== 'completed')) return {
    state: 'processing',
    title: teacher ? 'Re-evaluating with current rubric…' : '',
    message: teacher
      ? 'Applying the current rubric and grading settings.'
      : 'The updated score and feedback will appear when the evaluation is ready.',
    actionLabel: null,
    showPanel: true,
    showAction: false,
    showPreviousScore: hasPrevious,
    role: 'status'
  };

  if (['failed', 'blocked'].includes(evaluationStatus)) return {
    state: 'evaluation_failed',
    title: teacher ? 'Re-evaluation could not be completed.' : 'Evaluation unavailable',
    message: teacher
      ? teacherFailureMessage(canonical?.evaluationErrorCode) + (hasPrevious ? ' The previous completed score is kept.' : '')
      : 'Your teacher can retry the evaluation. No updated score is available yet.',
    actionLabel: teacher ? 'Try re-evaluation again' : null,
    showPanel: true,
    showAction: teacher && !canonical?.teacherOverride && Boolean(canonical?.manualRetryAllowed),
    showPreviousScore: hasPrevious,
    role: 'alert'
  };

  if (canonical?.requiresCanonicalReevaluation || evaluationStatus === 'stale') {
    const rubricStale = (canonical?.reevaluationReason || canonical?.evaluationStaleReason) === 'rubric';
    const policyStale = (canonical?.reevaluationReason || canonical?.evaluationStaleReason) === 'policy';
    return {
      state: 'stale',
      title: teacher ? 'Re-evaluation required' : 'Feedback is being updated by your teacher',
      message: teacher
        ? rubricStale
          ? 'This score and feedback were generated using a previous rubric. Re-evaluate to apply the current rubric. Re-evaluation uses Assessment Credits.'
          : policyStale
            ? 'This score and feedback were generated using previous grading settings. Re-evaluate to apply the current settings. Re-evaluation uses Assessment Credits.'
            : 'This evaluation is outdated. Re-evaluate to apply the current settings. Re-evaluation uses Assessment Credits.'
        : 'The previous evaluation is outdated. An updated result will appear after your teacher re-evaluates it.',
      actionLabel: teacher
        ? rubricStale ? 'Re-evaluate with current rubric'
          : 'Re-evaluate with current settings'
        : null,
      showPanel: true,
      showAction: teacher && !canonical?.teacherOverride
        && Boolean(canonical?.manualRetryAllowed || evaluationStatus === 'stale'),
      showPreviousScore: hasPrevious,
      role: 'status'
    };
  }

  if (evaluationStatus === 'completed' && ['failed', 'blocked', 'stale'].includes(detailedStatus)) return {
    state: 'feedback_failed',
    title: 'Score completed',
    message: teacher
      ? 'The score is current, but detailed feedback could not be generated.'
      : 'Your score is available. Detailed feedback is not available yet.',
    actionLabel: null,
    showPanel: true,
    showAction: false,
    showPreviousScore: false,
    role: 'status'
  };

  return {
    state: 'current',
    title: 'Up to date',
    message: '',
    actionLabel: null,
    showPanel: false,
    showAction: false,
    showPreviousScore: false,
    role: 'status'
  };
}
