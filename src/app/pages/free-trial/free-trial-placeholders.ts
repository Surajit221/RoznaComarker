import { assessmentCategoryLabel } from '../../constants/assessment-categories';

/**
 * The fixed content behind the locks of the free result. It is the same for every visitor and is never built from a result: the server
 * sends no score, no feedback and no hidden words, and nothing here may look as if it came from this text. No digits in the score or the
 * rubric: they show "–".
 */
export const LOCKED_DASH = '–';

/** The rubric rows of the AI-assisted Evaluation, in the app's category order. */
export const PLACEHOLDER_RUBRIC: readonly string[] = ['GRAMMAR', 'VOCABULARY', 'ORGANIZATION', 'CONTENT', 'MECHANICS'].map(assessmentCategoryLabel);

/** The locked cards after the real feedback cards: one per other area, always three, without a category name. */
export const PLACEHOLDER_FEEDBACK_CARDS: readonly string[] = ['locked-area-1', 'locked-area-2', 'locked-area-3'];

export const PLACEHOLDER_SENTENCE = 'Feedback on this part of the writing is shown here.';
