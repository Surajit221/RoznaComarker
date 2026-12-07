/**
 * AI grading settings of one writing or speaking assignment (backend assignmentAiGrading.service). Fact checking is not available yet:
 * it is always sent as false and the server refuses true.
 */
export type AiGradingStrictness = 'friendly' | 'balanced' | 'strict';

export interface AssignmentAiGrading {
  strictness: AiGradingStrictness;
  checks: { grammarSpelling: boolean; coherenceLogic: boolean; factChecking: boolean };
}

/** The values the form edits (fact checking is locked off and is not a form value). */
export interface AiGradingFormValue {
  strictness: AiGradingStrictness;
  grammarSpelling: boolean;
  coherenceLogic: boolean;
}

export const DEFAULT_AI_GRADING_FORM: Readonly<AiGradingFormValue> = Object.freeze({
  strictness: 'balanced',
  grammarSpelling: true,
  coherenceLogic: true
});

const STRICTNESS_LABELS: Record<AiGradingStrictness, string> = { friendly: 'Friendly', balanced: 'Balanced', strict: 'Strict' };

function isStrictness(value: unknown): value is AiGradingStrictness {
  return value === 'friendly' || value === 'balanced' || value === 'strict';
}

/** The form values for an assignment's stored settings; missing or unreadable values fall back to the defaults. */
export function aiGradingFormValue(settings: AssignmentAiGrading | null | undefined): AiGradingFormValue {
  const checks = settings?.checks;
  return {
    strictness: isStrictness(settings?.strictness) ? settings!.strictness : DEFAULT_AI_GRADING_FORM.strictness,
    grammarSpelling: typeof checks?.grammarSpelling === 'boolean' ? checks.grammarSpelling : DEFAULT_AI_GRADING_FORM.grammarSpelling,
    coherenceLogic: typeof checks?.coherenceLogic === 'boolean' ? checks.coherenceLogic : DEFAULT_AI_GRADING_FORM.coherenceLogic
  };
}

/** The request body field for the form values. */
export function aiGradingPayload(value: Partial<AiGradingFormValue> | null | undefined): AssignmentAiGrading {
  const form = aiGradingFormValue({
    strictness: value?.strictness as AiGradingStrictness,
    checks: { grammarSpelling: value?.grammarSpelling as boolean, coherenceLogic: value?.coherenceLogic as boolean, factChecking: false }
  });
  return { strictness: form.strictness, checks: { grammarSpelling: form.grammarSpelling, coherenceLogic: form.coherenceLogic, factChecking: false } };
}

/** True for the assignment types that are graded by AI (writing and speaking); flashcards and worksheets have no AI grading. */
export function hasAiGrading(assignment: { resourceType?: string | null } | null | undefined): boolean {
  const type = assignment?.resourceType;
  return !type || type === 'essay' || type === 'speaking';
}

/** The short card label, e.g. "AI: Balanced"; null for assignments without AI grading. */
export function aiGradingLabel(assignment: { resourceType?: string | null; aiGrading?: AssignmentAiGrading | null } | null | undefined): string | null {
  if (!hasAiGrading(assignment)) return null;
  return `AI: ${STRICTNESS_LABELS[aiGradingFormValue(assignment?.aiGrading).strictness]}`;
}

/** The message for a refused save: the server's own message for the PRO and validation refusals, otherwise null. */
export function aiGradingErrorMessage(error: unknown): string | null {
  const body = (error as { error?: { code?: unknown; message?: unknown } } | null)?.error;
  const code = typeof body?.code === 'string' ? body.code : '';
  if (!code.startsWith('AI_GRADING_')) return null;
  return typeof body?.message === 'string' && body.message.trim() ? body.message : 'These AI grading settings could not be saved.';
}
