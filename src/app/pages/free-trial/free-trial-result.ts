import { Component, ElementRef, Injector, afterNextRender, computed, inject, input, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CorrectionStatistics } from '../../components/correction-statistics/correction-statistics';
import { TokenizedTranscript } from '../../components/submission-details/tokenized-transcript/tokenized-transcript';
import { categoryTone } from '../../constants/category-palette';
import type { CodedCorrection } from '../../utils/canonical-result-state.util';
import type { TrialResult } from './free-trial-api';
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
@Component({
  selector: 'app-free-trial-result',
  imports: [RouterLink, TokenizedTranscript, CorrectionStatistics, LockedBlock, TrialStudioTeaser, TrialPdfDialog, TrialUploadedView],
  templateUrl: './free-trial-result.html',
  styleUrls: [
    '../students/my-class-student-pages/detail-my-class-student-pages/my-submission-page/my-submission-page.css',
    '../../components/canonical-detailed-feedback/canonical-detailed-feedback.css',
    './free-trial-result.css',
  ],
})
export class FreeTrialResult {
  readonly result = input.required<TrialResult>();
  readonly marks = computed(() => trialMarks(this.result()));
  readonly statistics = computed(() => trialStatisticsState(this.result()));
  readonly barWidths = computed(() => trialBarWidths(this.result()));
  /** The issue types of each statistics row, from the shown corrections only. */
  readonly codes = computed((): CodedCorrection[] => this.result().correctionsAvailable
    ? this.result().corrections.map(item => ({ category: categoryTone(item.category)?.key ?? '', symbol: item.symbol ?? '' })) : []);
  readonly areas = computed(() => trialFeedbackAreas(this.result()));
  /** Which words the real parts come from: "the first 100 words" or "all 80 words". */
  readonly scope = computed(() => {
    const { shown, total, locked } = this.result().words;
    return locked > 0 ? `the first ${shown} words` : `all ${total} words`;
  });
  readonly legendItems = trialLegendItems();
  readonly dash = LOCKED_DASH;
  readonly rubric = PLACEHOLDER_RUBRIC;
  readonly lockedCards = PLACEHOLDER_FEEDBACK_CARDS;
  readonly sentence = PLACEHOLDER_SENTENCE;

  /** As on the real page, the result opens on the uploaded file; without a photo from the server, on the transcribed text only. */
  readonly hasPhoto = computed(() => Boolean(this.result().photo));
  readonly uploaded = signal(true);

  /** The free try has no PDF: the button opens a dialog that says so. Nothing is made and nothing is asked. */
  readonly pdfOpen = signal(false);

  private readonly evaluation = viewChild.required<ElementRef<HTMLElement>>('evaluation');
  private readonly pdfButton = viewChild.required<ElementRef<HTMLButtonElement>>('pdfButton');
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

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
