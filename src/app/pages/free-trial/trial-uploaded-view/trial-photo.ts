import type { AnnotationImageGeometry } from '../../../components/correction-overlay/annotation-image-geometry';
import { DEFAULT_CORRECTION_LEGEND } from '../../../constants/correction-legend.default';
import type { FeedbackAnnotation } from '../../../models/feedback-annotation.model';
import type { OcrBBox, OcrWord } from '../../../models/ocr-token.model';
import { applyLegendToAnnotations } from '../../../utils/correction-legend-mapping.util';
import type { TrialPhotoWord, TrialResult } from '../free-trial-api';

/** The id the overlay compares between the picture's geometry and the marks: a free try has one file. */
export const TRIAL_FILE_ID = 'trial';

/**
 * What is blurred on one page: the full width of the picture from `top` (percent of its height, under every checked word) to the bottom,
 * fading in over `fade` percent (the usual gap between two lines), or the whole page (a page after the checked part). `marked`: a word of
 * the lowest checked line has a mark, whose underline needs room under the word. Null: nothing (every word was checked, or the words could
 * not be placed on the picture).
 */
export interface PhotoLock { top: number; fade: number; marked: boolean; whole: boolean; }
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

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b), middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/**
 * The usual white gap between two lines of the writing, in percent of the picture's height: boxes whose middles are close are one row.
 * 0 when there is none (one row, or handwriting boxes that reach into the next line). Never more than one and a half words' height.
 */
function lineGap(boxes: readonly OcrBBox[]): number {
  const height = median(boxes.map(box => box.h));
  const rows: { top: number; bottom: number; middle: number }[] = [];
  for (const box of [...boxes].sort((a, b) => (a.y + a.h / 2) - (b.y + b.h / 2))) {
    const middle = box.y + box.h / 2, row = rows.at(-1);
    if (row && middle - row.middle <= height * 0.6) { row.top = Math.min(row.top, box.y); row.bottom = Math.max(row.bottom, box.y + box.h); }
    else rows.push({ top: box.y, bottom: box.y + box.h, middle });
  }
  const gaps = rows.slice(1).map((row, index) => row.top - rows[index].bottom).filter(gap => gap > 0);
  return gaps.length ? Math.min(height * 1.5, median(gaps)) : 0;
}

/**
 * The words after the last placed word are not checked: blur the full width under the lowest checked word of the page, so no checked
 * word (a tilted line, a note in the margin, a box taller than the line spacing), and none of its underlines or badges, is ever under
 * the blur. The rest of the last checked line stays clear. One straight edge; the blur fades in over the gap to the next line.
 */
function lockBelow(shown: readonly TrialPhotoWord[], marks: readonly FeedbackAnnotation[]): PhotoLock | null {
  const boxes = shown.flatMap(word => (word.bbox ? [word.bbox] : []));
  if (!boxes.length) return null;
  const top = clamp(Math.max(...boxes.map(box => box.y + box.h)));
  if (top >= 100) return null;
  // A mark on the lowest line (a word ending less than half a word's height above the edge) draws its underline under the edge.
  const marked = new Set(marks.flatMap(mark => mark.wordIds ?? [])), height = median(boxes.map(box => box.h));
  const low = shown.some(word => word.bbox && marked.has(word.id) && word.bbox.y + word.bbox.h >= top - height / 2);
  return { top, fade: Math.min(lineGap(boxes), 100 - top), marked: low, whole: false };
}

/** The marks on the photo, page by page, from the shown words and the corrections that name them. Nothing else is read. */
export function trialPhotoPages(result: TrialResult): TrialPhotoPageView[] {
  const photo = result.photo;
  if (!photo) return [];
  const placed = photo.status === 'ready', moreWords = result.words.locked > 0;
  const lastWord = photo.words.at(-1);
  const corrections = result.correctionsAvailable ? result.corrections : [];
  return photo.pages.map(({ page, width, height, locked }) => {
    if (locked) return { page, words: [], annotations: [], geometry: null, lock: { top: 0, fade: 0, marked: false, whole: true } };
    const own = photo.words.filter(word => word.page === page);
    const ids = new Set(own.map(word => word.id));
    const words: OcrWord[] = own.map(word => ({ id: word.id, text: word.text, bbox: word.bbox as OcrBBox | null, separatorBefore: separator(word.separatorBefore) }));
    const annotations = applyLegendToAnnotations(corrections.flatMap((item, index): FeedbackAnnotation[] => {
      const wordIds = (item.wordIds ?? []).filter(id => ids.has(id));
      return placed && wordIds.length ? [{ _id: `c${index}`, submissionId: '', fileId: TRIAL_FILE_ID, page, wordIds, source: 'AI', editable: false,
        symbol: item.symbol ?? '', category: item.category, group: item.category ?? '', color: '#FF0000', message: item.message || item.symbolLabel || '',
        suggestedText: item.suggestedText ?? '', quotedText: item.quotedText, startChar: item.startChar, endChar: item.endChar }] : [];
    }), DEFAULT_CORRECTION_LEGEND);
    const lock = placed && moreWords && lastWord?.page === page ? lockBelow(own, annotations) : null;
    const geometry: AnnotationImageGeometry | null = width && height ? { version: 1, fileId: TRIAL_FILE_ID, pageNumber: page, width, height,
      orientation: 1, coordinateSpace: 'display-image', ambiguous: false } : null;
    return { page, words, annotations, geometry, lock };
  });
}
