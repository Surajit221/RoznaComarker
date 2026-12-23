import type { AnnotationImageGeometry } from '../../../components/correction-overlay/annotation-image-geometry';
import { DEFAULT_CORRECTION_LEGEND } from '../../../constants/correction-legend.default';
import type { FeedbackAnnotation } from '../../../models/feedback-annotation.model';
import type { OcrBBox, OcrWord } from '../../../models/ocr-token.model';
import { applyLegendToAnnotations } from '../../../utils/correction-legend-mapping.util';
import type { TrialPhotoWord, TrialResult } from '../free-trial-api';

/** The id the overlay compares between the picture's geometry and the marks: a free try has one file. */
export const TRIAL_FILE_ID = 'trial';

/** A rectangle in percent of the picture. */
export interface PhotoArea { left: number; top: number; width: number; height: number; }
/**
 * What is blurred on one page: the rest of the line after the last checked word and everything below it, or the whole page (a page after
 * the checked part). Null: nothing (every word was checked, or the words could not be placed on the picture).
 */
export interface PhotoLock { areas: PhotoArea[]; whole: boolean; }
export interface TrialPhotoPageView {
  page: number;
  words: OcrWord[];
  annotations: FeedbackAnnotation[];
  /** The picture's size as the server read it; the overlay draws marks only on a picture of exactly this size. */
  geometry: AnnotationImageGeometry | null;
  lock: PhotoLock | null;
}

const clamp = (value: number) => Math.min(100, Math.max(0, value));
const separator = (text: string): OcrWord['separatorBefore'] => /\n[^\S\n]*\n/u.test(text) ? '\n\n' : text.includes('\n') ? '\n' : text ? ' ' : '';

/**
 * The words after the last placed word are not checked: blur the rest of its line (a little higher and lower than the word) and all below.
 * Never a checked word: handwriting boxes can be taller than the line spacing, so the rest of the line starts under every checked word of
 * an earlier line that reaches over it.
 */
function lockAfter(word: TrialPhotoWord, last: boolean, shown: readonly TrialPhotoWord[]): PhotoLock | null {
  const box = word.bbox;
  if (!box) return null;
  const left = clamp(box.x + box.w + 0.3), lineBottom = clamp(box.y + box.h * 1.35);
  const above = shown.flatMap(item => item.bbox && item !== word && item.bbox.y + item.bbox.h / 2 < box.y && item.bbox.x + item.bbox.w > left ? [item.bbox.y + item.bbox.h] : []);
  const lineTop = clamp(Math.max(box.y - box.h * 0.35, ...above));
  const areas: PhotoArea[] = [];
  // When the last checked word has no position, the blur starts below the line of the last word that has one: nothing checked is hidden.
  if (last && left < 100 && lineTop < lineBottom) areas.push({ left, top: lineTop, width: 100 - left, height: lineBottom - lineTop });
  if (lineBottom < 100) areas.push({ left: 0, top: lineBottom, width: 100, height: 100 - lineBottom });
  return areas.length ? { areas, whole: false } : null;
}

/** The marks on the photo, page by page, from the shown words and the corrections that name them. Nothing else is read. */
export function trialPhotoPages(result: TrialResult): TrialPhotoPageView[] {
  const photo = result.photo;
  if (!photo) return [];
  const placed = photo.status === 'ready', moreWords = result.words.locked > 0;
  const lastWord = photo.words.at(-1);
  const corrections = result.correctionsAvailable ? result.corrections : [];
  return photo.pages.map(({ page, width, height, locked }) => {
    if (locked) return { page, words: [], annotations: [], geometry: null, lock: { areas: [{ left: 0, top: 0, width: 100, height: 100 }], whole: true } };
    const own = photo.words.filter(word => word.page === page);
    const ids = new Set(own.map(word => word.id));
    const words: OcrWord[] = own.map(word => ({ id: word.id, text: word.text, bbox: word.bbox as OcrBBox | null, separatorBefore: separator(word.separatorBefore) }));
    const annotations = applyLegendToAnnotations(corrections.flatMap((item, index): FeedbackAnnotation[] => {
      const wordIds = (item.wordIds ?? []).filter(id => ids.has(id));
      return placed && wordIds.length ? [{ _id: `c${index}`, submissionId: '', fileId: TRIAL_FILE_ID, page, wordIds, source: 'AI', editable: false,
        symbol: item.symbol ?? '', category: item.category, group: item.category ?? '', color: '#FF0000', message: item.message || item.symbolLabel || '',
        suggestedText: item.suggestedText ?? '', quotedText: item.quotedText, startChar: item.startChar, endChar: item.endChar }] : [];
    }), DEFAULT_CORRECTION_LEGEND);
    let lock: PhotoLock | null = null;
    if (placed && moreWords && lastWord?.page === page) {
      const anchor = [...own].reverse().find(word => word.bbox);
      lock = anchor ? lockAfter(anchor, anchor === lastWord, own) : null;
    }
    const geometry: AnnotationImageGeometry | null = width && height ? { version: 1, fileId: TRIAL_FILE_ID, pageNumber: page, width, height,
      orientation: 1, coordinateSpace: 'display-image', ambiguous: false } : null;
    return { page, words, annotations, geometry, lock };
  });
}
