import { Component, ElementRef, Injector, afterNextRender, computed, effect, inject, input, signal, viewChild } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { AnalysisProgress, type ProcessingProgress } from '../../components/analysis-progress/analysis-progress';
import { CorrectionStatistics } from '../../components/correction-statistics/correction-statistics';
import { TokenizedTranscript } from '../../components/submission-details/tokenized-transcript/tokenized-transcript';
import { assessmentCategoryLabel } from '../../constants/assessment-categories';
import { categoryTone } from '../../constants/category-palette';
import type { CodedCorrection } from '../../utils/canonical-result-state.util';
import type { TrialProgress, TrialResult } from './free-trial-api';
import { FREE_TRIAL_KEEP } from './free-trial-consent';
import { trialMarks } from './free-trial-marks';
import { LOCKED_DASH, PLACEHOLDER_FEEDBACK_CARDS, PLACEHOLDER_RUBRIC, PLACEHOLDER_SENTENCE } from './free-trial-placeholders';
import { trialBarWidths, trialFeedbackAreas, trialLegendItems, trialStatisticsState } from './free-trial-view';
import { rememberKeepIntent } from './keep-intent';
import { LockedBlock } from './locked-block/locked-block';
import { TrialPdfDialog } from './trial-pdf-dialog/trial-pdf-dialog';
import { TrialStudioTeaser } from './trial-studio-teaser/trial-studio-teaser';
import { TrialUploadedView } from './trial-uploaded-view/trial-uploaded-view';
import { KEPT_LOCK_REASON, LOCK_REASON, TRIAL_VIEW_MODE } from './trial-view-mode';

/**
 * A finished free try, in the layout of the student's result page. Real: the marked words, the Correction Statistics and the first two
 * feedback cards, all from the shown corrections, and the Grammar row of the AI-assisted Evaluation (as the server stored it, based on the
 * shown words only). Locked: everything else, as fixed placeholders (free-trial-placeholders.ts) behind a LockedBlock: blurred, aria-hidden
 * and inert. The server never sends the overall score, the other rows, the detailed feedback or the rest of the text.
 */
/** Stands in for the result while it is marked: the computeds below always have one, and the template shows nothing of it. */
const MARKING: TrialResult = { text: '', corrections: [], correctionsAvailable: false, words: { total: 0, shown: 0, locked: 0, label: null } };
const PHOTO_TYPES = /^image\/(jpeg|png|webp)$/u;
/** The rubric row a guest may see (its label as on the real page). */
const GRAMMAR_ROW = assessmentCategoryLabel('GRAMMAR');

@Component({
  selector: 'app-free-trial-result',
  imports: [DecimalPipe, RouterLink, TokenizedTranscript, CorrectionStatistics, LockedBlock, TrialStudioTeaser, TrialPdfDialog, TrialUploadedView, AnalysisProgress],
  templateUrl: './free-trial-result.html',
  styleUrls: [
    '../students/my-class-student-pages/detail-my-class-student-pages/my-submission-page/my-submission-page.css',
    '../../components/canonical-detailed-feedback/canonical-detailed-feedback.css',
    './free-trial-result.css',
  ],
})
export class FreeTrialResult {
  /** Null while it is marked: then the page shows the real progress bar and the visitor's own file, and fills in when the result comes. */
  readonly result = input<TrialResult | null>(null);
  /** The real page's stage from the server while it is marked (null: not known yet). */
  readonly progress = input<TrialProgress | null>(null);
  /** The file that was sent, from this browser's memory (null after the page was opened again). */
  readonly preview = input<File | null>(null);
  readonly offline = input(false);
  /** Kept in an account ("Your free try"): no account offer, no PDF button, no "deleted after 7 days" (trial-view-mode.ts). */
  readonly kept = inject(TRIAL_VIEW_MODE).kept;
  readonly reason = this.kept ? KEPT_LOCK_REASON : LOCK_REASON;
  readonly keepNote = FREE_TRIAL_KEEP.note;
  /** The account button was pressed: the sign-in that follows keeps this result (keep-intent.ts). */
  keepIntent(): void { rememberKeepIntent(); }
  readonly done = computed(() => this.result() ?? MARKING);
  readonly marks = computed(() => trialMarks(this.done()));
  readonly statistics = computed(() => trialStatisticsState(this.done()));
  readonly barWidths = computed(() => trialBarWidths(this.done()));
  /** The issue types of each statistics row, from the shown corrections only. */
  readonly codes = computed((): CodedCorrection[] => this.done().correctionsAvailable
    ? this.done().corrections.map(item => ({ category: categoryTone(item.category)?.key ?? '', symbol: item.symbol ?? '' })) : []);
  readonly areas = computed(() => trialFeedbackAreas(this.done()));
  /** Which words the real parts come from: "the first 100 words" or "all 80 words". */
  readonly scope = computed(() => {
    const { shown, total, locked } = this.done().words;
    return locked > 0 ? `the first ${shown} words` : `all ${total} words`;
  });
  readonly legendItems = trialLegendItems();
  readonly dash = LOCKED_DASH;
  /** The Grammar card, only when the server sent a complete one; otherwise every row stays locked. Shown as sent, never computed here. */
  readonly grammar = computed(() => {
    const card = this.result()?.evaluation, row = card?.grammar;
    if (!card || !row || !Number.isFinite(row.score) || !Number.isFinite(row.maxScore) || !(row.maxScore > 0) || row.score < 0 || row.score > row.maxScore
      || typeof row.comment !== 'string' || !row.comment.trim() || !Number.isInteger(card.words) || card.words < 1) return null;
    return { label: GRAMMAR_ROW, score: row.score, maxScore: row.maxScore, comment: row.comment, words: card.words };
  });
  /** The locked rows: all of them, or all but Grammar while its card is shown. */
  readonly rubric = computed(() => this.grammar() ? PLACEHOLDER_RUBRIC.filter(row => row !== GRAMMAR_ROW) : PLACEHOLDER_RUBRIC);
  readonly lockedCards = PLACEHOLDER_FEEDBACK_CARDS;
  readonly sentence = PLACEHOLDER_SENTENCE;

  /** As on the real page, the result opens on the uploaded file; without a photo from the server, on the transcribed text only. */
  readonly hasPhoto = computed(() => Boolean(this.done().photo));

  /**
   * The real AnalysisProgress, fed as on the real page. A stage it cannot use (no whole sentence, no number) is shown as moving without a
   * percent: the page never makes up a number of its own.
   */
  readonly progressView = computed((): ProcessingProgress => {
    const given = this.progress(), percent = Number(given?.percent);
    const usable = Boolean(given) && typeof given!.message === 'string' && given!.message.trim() !== '' && Number.isFinite(percent);
    return usable
      ? { status: 'processing', stage: String(given!.stage), percent: Math.round(Math.min(100, Math.max(0, percent))), message: given!.message, completed: false, failed: false, active: true }
      : { status: 'processing', stage: 'checking', percent: 0, indeterminate: true, message: 'Checking your writing', completed: false, failed: false, active: true };
  });
  /** The visitor's own picture while it is marked: from memory, let go when the result comes or the page closes. */
  readonly previewUrl = signal<string | null>(null);
  readonly uploaded = signal(true);

  /** The free try has no PDF: the button opens a dialog that says so. Nothing is made and nothing is asked. */
  readonly pdfOpen = signal(false);

  private readonly evaluation = viewChild.required<ElementRef<HTMLElement>>('evaluation');
  private readonly pdfButton = viewChild<ElementRef<HTMLButtonElement>>('pdfButton');
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    effect(onCleanup => {
      const file = this.result() ? null : this.preview();
      if (!file || !PHOTO_TYPES.test(file.type)) { this.previewUrl.set(null); return; }
      const url = URL.createObjectURL(file);
      this.previewUrl.set(url);
      onCleanup(() => URL.revokeObjectURL(url));
    });
  }

  /** The header button goes to the (locked) AI-assisted Evaluation, as on the real page, and moves the focus there. */
  toEvaluation(): void {
    const section = this.evaluation().nativeElement;
    const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    section.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
    section.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
  }

  /** "View Student Transcribed Text" / "View Student Uploaded File": the other card, with the focus on its button. */
  switchView(): void {
    this.uploaded.update(value => !value);
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>('[data-trial-view-toggle]')?.focus(), { injector: this.injector });
  }

  /** Closed by Escape, Close or the backdrop: the focus goes back to the button. */
  closePdf(): void {
    this.pdfOpen.set(false);
    afterNextRender(() => this.pdfButton()?.nativeElement.focus(), { injector: this.injector });
  }
}
