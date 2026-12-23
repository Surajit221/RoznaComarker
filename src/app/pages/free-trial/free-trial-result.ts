import { Component, ElementRef, Injector, afterNextRender, computed, effect, inject, input, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AnalysisProgress, type ProcessingProgress } from '../../components/analysis-progress/analysis-progress';
import { CorrectionStatistics } from '../../components/correction-statistics/correction-statistics';
import { TokenizedTranscript } from '../../components/submission-details/tokenized-transcript/tokenized-transcript';
import { categoryTone } from '../../constants/category-palette';
import type { CodedCorrection } from '../../utils/canonical-result-state.util';
import type { TrialProgress, TrialResult } from './free-trial-api';
import { trialMarks } from './free-trial-marks';
import { LOCKED_DASH, PLACEHOLDER_FEEDBACK_CARDS, PLACEHOLDER_RUBRIC, PLACEHOLDER_SENTENCE } from './free-trial-placeholders';
import { trialBarWidths, trialFeedbackAreas, trialLegendItems, trialStatisticsState } from './free-trial-view';
import { LockedBlock } from './locked-block/locked-block';
import { TrialPdfDialog } from './trial-pdf-dialog/trial-pdf-dialog';
import { TrialStudioTeaser } from './trial-studio-teaser/trial-studio-teaser';
import { TrialUploadedView } from './trial-uploaded-view/trial-uploaded-view';

/**
 * A finished free try, in the layout of the student's result page. Real: the marked words, the Correction Statistics and the first two
 * feedback cards, all from the shown corrections. Locked: everything else, as fixed placeholders (free-trial-placeholders.ts) behind a
 * LockedBlock: blurred, aria-hidden and inert. The server never sends the score, the feedback or the rest of the text, and nothing here may
 * say that an account or a purchase unlocks THIS result: it does not.
 */
/** Stands in for the result while it is marked: the computeds below always have one, and the template shows nothing of it. */
const MARKING: TrialResult = { text: '', corrections: [], correctionsAvailable: false, words: { total: 0, shown: 0, locked: 0, label: null } };
const PHOTO_TYPES = /^image\/(jpeg|png|webp)$/u;

@Component({
  selector: 'app-free-trial-result',
  imports: [RouterLink, TokenizedTranscript, CorrectionStatistics, LockedBlock, TrialStudioTeaser, TrialPdfDialog, TrialUploadedView, AnalysisProgress],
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
  readonly rubric = PLACEHOLDER_RUBRIC;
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
  private readonly pdfButton = viewChild.required<ElementRef<HTMLButtonElement>>('pdfButton');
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
    afterNextRender(() => this.pdfButton().nativeElement.focus(), { injector: this.injector });
  }
}
