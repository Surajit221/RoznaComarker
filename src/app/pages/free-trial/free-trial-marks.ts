import type { FeedbackAnnotation } from '../../models/feedback-annotation.model';
import type { OcrWord } from '../../models/ocr-token.model';
import type { TrialResult } from './free-trial-api';

/** The trial's text and corrections (character positions) in the form the shared transcript component draws: words, and corrections by word. */
export function trialMarks(result: TrialResult): { words: OcrWord[]; annotations: FeedbackAnnotation[] } {
  const places: { id: string; start: number; end: number }[] = [];
  const words: OcrWord[] = [];
  let end = 0;
  for (const match of result.text.matchAll(/\S+/gu)) {
    const id = `w${words.length}`, start = match.index;
    words.push({ id, text: match[0], bbox: null, separatorBefore: /\n\s*\n/u.test(result.text.slice(end, start)) ? '\n\n' : ' ' });
    end = start + match[0].length;
    places.push({ id, start, end });
  }
  const annotations = result.corrections.map((item, index): FeedbackAnnotation => ({
    _id: `c${index}`, submissionId: '', source: 'AI', editable: false, symbol: item.symbol, category: item.category,
    message: item.message || item.symbolLabel, quotedText: item.quotedText, suggestedText: item.suggestedText,
    wordIds: places.filter(place => place.start < item.endChar && place.end > item.startChar).map(place => place.id),
  }));
  return { words, annotations };
}
