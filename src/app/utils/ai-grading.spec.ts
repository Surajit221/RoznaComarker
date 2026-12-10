import { aiGradingErrorMessage, aiGradingFormValue, aiGradingLabel, aiGradingPayload, hasAiGrading } from './ai-grading';

describe('ai-grading utils', () => {
  it('form values: stored settings are used; missing or unreadable values fall back to Balanced, grammar on, coherence on', () => {
    expect(aiGradingFormValue(null)).toEqual({ strictness: 'balanced', grammarSpelling: true, coherenceLogic: true });
    expect(aiGradingFormValue({ strictness: 'strict', checks: { grammarSpelling: false, coherenceLogic: false, factChecking: false } }))
      .toEqual({ strictness: 'strict', grammarSpelling: false, coherenceLogic: false });
    expect(aiGradingFormValue({ strictness: 'harsh' as never, checks: { grammarSpelling: 'no' as never, coherenceLogic: false, factChecking: true } }))
      .toEqual({ strictness: 'balanced', grammarSpelling: true, coherenceLogic: false });
  });

  it('payload: fact checking is always sent off', () => {
    expect(aiGradingPayload({ strictness: 'friendly', grammarSpelling: false, coherenceLogic: true }))
      .toEqual({ strictness: 'friendly', checks: { grammarSpelling: false, coherenceLogic: true, factChecking: false } });
    expect(aiGradingPayload({ factChecking: true } as never).checks.factChecking).toBeFalse();
    expect(aiGradingPayload(null)).toEqual({ strictness: 'balanced', checks: { grammarSpelling: true, coherenceLogic: true, factChecking: false } });
  });

  it('only writing and speaking assignments have AI grading and a card label', () => {
    expect(hasAiGrading({})).toBeTrue();
    expect(hasAiGrading({ resourceType: 'essay' })).toBeTrue();
    expect(hasAiGrading({ resourceType: 'speaking' })).toBeTrue();
    expect(hasAiGrading({ resourceType: 'flashcard' })).toBeFalse();
    expect(hasAiGrading({ resourceType: 'worksheet' })).toBeFalse();
    expect(aiGradingLabel({ resourceType: 'essay' })).toBe('AI: Balanced');
    expect(aiGradingLabel({ resourceType: 'speaking', aiGrading: { strictness: 'strict', checks: { grammarSpelling: true, coherenceLogic: true, factChecking: false } } }))
      .toBe('AI: Strict');
    expect(aiGradingLabel({ aiGrading: { strictness: 'friendly', checks: { grammarSpelling: true, coherenceLogic: true, factChecking: false } } })).toBe('AI: Friendly');
    expect(aiGradingLabel({ resourceType: 'worksheet' })).toBeNull();
  });

  it('error message: the server message for AI grading refusals only', () => {
    expect(aiGradingErrorMessage({ error: { code: 'AI_GRADING_PRO_REQUIRED', message: 'Custom AI grading settings need the Pro plan. Upgrade to change them.' } }))
      .toBe('Custom AI grading settings need the Pro plan. Upgrade to change them.');
    expect(aiGradingErrorMessage({ error: { code: 'AI_GRADING_INVALID' } })).toBe('These AI grading settings could not be saved.');
    expect(aiGradingErrorMessage({ error: { code: 'OTHER', message: 'x' } })).toBeNull();
    expect(aiGradingErrorMessage(null)).toBeNull();
  });
});
