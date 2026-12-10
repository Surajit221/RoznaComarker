import { HttpErrorResponse } from '@angular/common/http';
import { DatePipe, formatDate } from '@angular/common';
import { ChangeDetectionStrategy, Component, ElementRef, Injector, LOCALE_ID, OnChanges, OnDestroy, SimpleChanges, afterNextRender, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { WritingModelApiService, WritingModelSaveBody, WritingModelSnapshot } from '../../../api/writing-model-api.service';
import { UnsavedWorkRegistry } from '../../../core/app-update/unsaved-work';
import { AccountStateService } from '../../../services/account-state.service';
import { newRequestId } from '../annotation-controls/annotation-editor.logic';
import { ConfirmDialog } from '../annotation-controls/confirm-dialog';
import { SubmitStatus, type SubmitStatusLine } from '../submit-status/submit-status';
import { sameComment as sameText } from '../../../utils/teacher-comment-status';

const UNSAVED_KEY = 'writing-model-editor';
const MESSAGES: Record<string, string> = {
  WRITING_MODEL_REVISION_CONFLICT: 'Your change was not saved: the improved writing changed since you opened it (another tab). The latest version is now loaded; your typing is kept. Check it and save again.',
  WRITING_MODEL_IDEMPOTENCY_CONFLICT: 'Your change was not saved because it conflicted with an earlier save. The latest version is now loaded.',
  WRITING_MODEL_DAILY_LIMIT: 'You have used today\'s AI drafts for this student (3 per day). No credit was used. You can still write or edit the text yourself.',
  INSUFFICIENT_ASSESSMENT_CREDITS: 'You have no credits left for an AI draft. No credit was used.',
  WRITING_MODEL_AI_FAILED: 'The AI draft could not be created. No credit was used. Try again later, or write the text yourself.',
  WRITING_MODEL_AI_INSTITUTION_UNSUPPORTED: 'AI drafts are not available for classes funded by an institution yet. No credit was used.',
  WRITING_MODEL_NO_TRANSCRIPT: 'An AI draft needs this student\'s transcript, which is not ready yet. No credit was used.',
  WRITING_MODEL_CLASS_CLOSED: 'This class is closed, so the improved writing is read-only. Nothing was changed.',
  WRITING_MODEL_INVALID_TEXT: 'The text is too long or contains something that cannot be saved (HTML tags or control characters).',
  WRITING_MODEL_EMPTY: 'Write or generate the improved writing before submitting it to the student.',
  WRITING_MODEL_RATE_LIMITED: 'You are saving faster than we can keep up. Wait a few minutes, then try again.',
};
const SECOND_DRAFT_BLOCKED: Record<string, string> = {
  resubmission_off: 'this assignment does not allow another draft',
  guest_submissions_off: 'this assignment does not accept guest submissions',
  deadline_passed: 'the deadline has passed',
};
const RELOAD = new Set(['WRITING_MODEL_REVISION_CONFLICT', 'WRITING_MODEL_IDEMPOTENCY_CONFLICT', 'WRITING_MODEL_CLASS_CLOSED']);

/**
 * "Improved Writing Model" for ONE submission (teacher only; rendered only when the backend answers, i.e. the feature is on and this
 * teacher owns the submission's assignment). An improved version of this student's own writing that only this student sees: write it or
 * draft it with AI from this student's writing, "Save draft" (hidden), "Submit Improved Writing to Student" (published to this student:
 * at once with "Release manually", the default; after their second draft with the other option). Text by interpolation only.
 */
@Component({
  selector: 'app-writing-model-editor',
  imports: [ConfirmDialog, DatePipe, SubmitStatus],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './writing-model-editor.html',
  styleUrl: './writing-model-editor.css',
})
export class WritingModelEditor implements OnChanges, OnDestroy {
  readonly submissionId = input<string | null>(null);
  private readonly api = inject(WritingModelApiService);
  private readonly unsaved = inject(UnsavedWorkRegistry);
  private readonly accountState = inject(AccountStateService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly locale = inject(LOCALE_ID);
  private version = 0;
  /** The last Submit without a certain answer. Trying the same one again uses its request id, so it is submitted only once. */
  private lastSubmit: WritingModelSaveBody | null = null;

  readonly snapshot = signal<WritingModelSnapshot | null>(null);
  readonly text = signal('');
  readonly releaseRule = signal<'manual' | 'afterRevision'>('manual');
  readonly busy = signal<'' | 'saving' | 'submitting' | 'generating'>('');
  readonly notice = signal('');
  readonly error = signal('');
  readonly confirmGenerate = signal(false);
  /** Shown while the snapshot is missing: loading (only once this page knows the feature is on) or the load failed. */
  readonly missing = signal<'' | 'loading' | 'failed'>('');
  private featureOn = false;
  /** A lost answer to Submit (or a conflict), and the server could not be checked either: "Not submitted" may be wrong. */
  readonly unconfirmed = signal(false);

  readonly dirty = computed(() => {
    const s = this.snapshot();
    return Boolean(s) && (this.text() !== s!.text || this.releaseRule() !== s!.releaseRule);
  });
  readonly locked = computed(() => Boolean(this.busy()) || Boolean(this.snapshot()?.readOnly));
  readonly aiBlockedReason = computed(() => {
    const s = this.snapshot();
    if (!s) return '';
    if (s.readOnly) return 'This class is closed.';
    if (!s.aiAvailable) return 'AI drafts are not available for classes funded by an institution yet.';
    if (!s.hasTranscript) return 'An AI draft needs this student\'s transcript, which is not ready yet.';
    if (s.generationsToday >= s.generationsPerDay) return `You have used today's ${s.generationsPerDay} AI drafts for this student.`;
    return '';
  });
  /** The status chip: exactly what this student sees now. */
  readonly status = computed(() => {
    const s = this.snapshot();
    if (!s || s.visibility === 'draft') return { kind: 'draft' as const, label: 'Draft' };
    if (s.visibility === 'waiting') return { kind: 'waiting' as const, label: 'Waiting for second draft' };
    return { kind: 'released' as const, label: 'Released to this student' };
  });
  /** An older server does not send what was submitted: then nothing is said about it, and nothing can be submitted. */
  readonly statusKnown = computed(() => this.snapshot()?.secondDraftBlocked !== undefined);
  private readonly textChanged = computed(() => { const p = this.snapshot()?.published; return Boolean(p) && !sameText(this.text(), p!.text); });
  private readonly ruleChanged = computed(() => { const p = this.snapshot()?.published; return Boolean(p) && this.releaseRule() !== p!.rule; });
  /** What this student has, and whether they can see it. */
  readonly line = computed((): SubmitStatusLine => {
    const s = this.snapshot(), p = s?.published;
    if (!s || !this.statusKnown()) return { kind: 'unknown', before: this.missing() === 'loading' ? 'Checking status…' : 'Status unavailable' };
    if (!p) return this.unconfirmed() ? { kind: 'unknown', before: 'Status not confirmed' } : { kind: 'none', before: 'Not submitted' };
    if (s.visibility === 'waiting') return { kind: 'hidden', before: 'Approved on', at: p.at, after: '. Hidden until the student\'s second draft.' };
    return { kind: 'visible', before: p.rule === 'manual' ? 'Submitted to student on' : 'Approved on', at: p.at, after: '. The student can see it now.' };
  });
  readonly pending = computed(() => {
    const s = this.snapshot();
    if (!s || !this.statusKnown()) return '';
    if (this.unconfirmed()) return 'We couldn\'t confirm your last change. Try again.';
    if (!s.published) return '';
    const sees = s.visibility === 'released' && (this.textChanged() || !sameText(s.text, s.published.text));
    return [this.textChanged() ? 'Changes not submitted yet.' : this.ruleChanged() ? 'Release option not submitted yet.' : '',
      sees ? `The student still sees the version submitted on ${formatDate(s.published.at, 'medium', this.locale)}.` : ''].filter(Boolean).join(' ');
  });
  readonly warnings = computed((): string[] => {
    const s = this.snapshot();
    if (!s || !this.statusKnown()) return [];
    const waits = this.releaseRule() === 'afterRevision', list: string[] = [];
    if (waits && s.visibility === 'released' && s.draftNumber < 2) {
      list.push('Submitting with this option hides the writing this student can see now, until their second draft.');
    }
    if (s.secondDraftBlocked && (waits || s.visibility === 'waiting')) {
      list.push(`A second draft is not possible now (${SECOND_DRAFT_BLOCKED[s.secondDraftBlocked]}), so this student may never see writing that waits for it.`);
    }
    if (s.published?.writingChanged) list.push('The submitted version was based on earlier writing by this student. Their writing has changed since.');
    return list;
  });
  /** Why Submit cannot be used; '' when it can. */
  readonly submitBlocked = computed(() => {
    const s = this.snapshot();
    if (!s || !this.statusKnown()) return 'The status could not be loaded, so nothing can be submitted. Reload the page to try again.';
    if (s.readOnly) return 'This class is closed.';
    if (sameText(this.text(), '')) {
      return s.published ? 'The box is empty. Emptying it does not take back the version that was submitted. Write or generate text to submit a new one.'
        : 'Write or generate the improved writing to submit it.';
    }
    return s.published && !this.textChanged() && !this.ruleChanged() && !this.unconfirmed()
      ? 'This version is already submitted. Change the text or the release option to submit again.' : '';
  });
  readonly ruleHelp = computed(() => this.releaseRule() === 'manual'
    ? 'Submit shows it to this student straight away.'
    : 'Submit approves it; this student sees it after submitting a second draft.');

  constructor() {
    effect(() => { const dirty = this.dirty(); untracked(() => { if (dirty) this.unsaved.register(UNSAVED_KEY); else this.unsaved.clear(UNSAVED_KEY); }); });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (!changes['submissionId']) return;
    this.version++;
    this.lastSubmit = null; this.unconfirmed.set(false); this.missing.set(this.featureOn && this.submissionId() ? 'loading' : '');
    this.snapshot.set(null); this.busy.set(''); this.notice.set(''); this.error.set(''); this.confirmGenerate.set(false);
    void this.load();
  }
  ngOnDestroy(): void { this.version++; this.unsaved.clear(UNSAVED_KEY); }

  private async load(keepForm = false): Promise<void> {
    const version = this.version, id = this.submissionId();
    if (!id) return;
    try {
      const snapshot = await this.api.snapshot(id);
      if (version !== this.version) return;
      this.featureOn = Boolean(snapshot);
      this.missing.set(''); this.unconfirmed.set(false);
      this.snapshot.set(snapshot);
      if (snapshot && !keepForm) this.applyForm(snapshot);
    } catch {
      if (version !== this.version) return;
      this.missing.set('failed'); this.unconfirmed.set(keepForm);
      this.error.set('The Improved Writing Model could not be loaded. Reload the page to try again.');
    }
  }
  private applyForm(s: WritingModelSnapshot): void { this.text.set(s.text); this.releaseRule.set(s.releaseRule); }

  value(event: Event): string { return (event.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).value; }
  setText(event: Event): void { this.text.set(this.value(event)); }
  setRule(event: Event): void { this.releaseRule.set(this.value(event) === 'afterRevision' ? 'afterRevision' : 'manual'); }
  /** The old assignment-wide model as a starting point (put in the box; nothing is saved until the teacher saves or submits). */
  useLegacy(): void { const legacy = this.snapshot()?.legacyAssignmentModel; if (legacy && !this.locked()) this.text.set(legacy.text); }

  /** "Save draft": keeps the working text hidden. */
  saveDraft(): void {
    const s = this.snapshot(), id = this.submissionId();
    if (!s || !id || this.locked()) return;
    const body: WritingModelSaveBody = { requestId: newRequestId(), revision: s.revision, action: 'save', text: this.text(), releaseRule: this.releaseRule() };
    void this.run('saving', () => this.api.save(id, body), 'Saved as a draft. This student does not see it.', body);
  }
  /** "Submit": publishes the text to this student under the chosen release option. The status line says (and announces) the result. */
  async submit(): Promise<void> {
    const s = this.snapshot(), id = this.submissionId(), version = this.version, last = this.lastSubmit;
    if (!s || !id || this.locked() || this.submitBlocked()) return;
    const text = this.text(), releaseRule = this.releaseRule();
    const body: WritingModelSaveBody = last && last.text === text && last.releaseRule === releaseRule && last.revision === s.revision ? last
      : { requestId: newRequestId(), revision: s.revision, action: 'submit', text, releaseRule };
    this.lastSubmit = body;
    this.busy.set('submitting'); this.error.set(''); this.notice.set('Submitting…');
    try {
      const result = await this.api.save(id, body);
      if (version === this.version) this.finishSubmit(body, result.snapshot);
    } catch (failure) {
      const status = failure instanceof HttpErrorResponse ? failure.status : 0;
      if (status >= 400 && status < 500 && status !== 408) { await this.showFailure(failure, version); return; }
      // No certain answer: look at what the server has.
      const latest = await this.api.snapshot(id).catch(() => null);
      if (version !== this.version) return;
      if (latest && (latest.revision !== body.revision || this.isSubmitted(body, latest))) { this.finishSubmit(body, latest); return; }
      this.unconfirmed.set(!latest);
      if (latest) this.snapshot.set(latest);
      this.showError(latest ? 'We couldn\'t confirm this: the connection was interrupted, and the server does not have your change. Nothing you typed was lost. Try again.'
        : 'We couldn\'t confirm this: the connection was interrupted, and we could not check the server. Nothing you typed was lost. Try again: it is submitted only once.');
    } finally {
      if (version === this.version) { this.busy.set(''); this.notice.set(''); }
    }
  }
  private isSubmitted(body: WritingModelSaveBody, s: WritingModelSnapshot): boolean {
    return Boolean(s.published) && sameText(s.published!.text, body.text) && s.published!.rule === body.releaseRule;
  }
  /** What the server has after a Submit. It is this one's only when the text and option are; otherwise a newer change is there. */
  private finishSubmit(body: WritingModelSaveBody, latest: WritingModelSnapshot): void {
    const submitted = this.isSubmitted(body, latest);
    this.lastSubmit = null; this.unconfirmed.set(false);
    this.snapshot.set(latest);
    // Anything typed or chosen since then stays, and is not submitted yet.
    if (submitted && this.text() === body.text && this.releaseRule() === body.releaseRule) this.applyForm(latest);
    if (!submitted) this.showError(MESSAGES['WRITING_MODEL_REVISION_CONFLICT']);
  }

  askGenerate(): void { if (!this.locked() && !this.aiBlockedReason()) this.confirmGenerate.set(true); }
  generate(): void {
    this.confirmGenerate.set(false);
    const s = this.snapshot(), id = this.submissionId();
    if (!s || !id || this.locked()) return;
    // A draft may have used a credit (or found none left): the banner asks the server again once the attempt ends.
    void this.run('generating', () => this.api.generate(id, { requestId: newRequestId(), revision: s.revision }),
      'AI draft ready. 1 credit was used. This student does not see it until you submit it.').finally(() => void this.accountState.refreshCredits());
  }

  /**
   * sent: what a save sent. Text typed and an option chosen since then stay, unsaved. Generate sends neither: the box is read-only meanwhile,
   * and an option that differs from the saved one stays, whenever it was chosen.
   */
  private async run(kind: 'saving' | 'generating', call: () => Promise<{ snapshot: WritingModelSnapshot }>, done: string, sent?: WritingModelSaveBody): Promise<void> {
    const version = this.version, knownRule = sent ? sent.releaseRule : this.snapshot()?.releaseRule;
    this.busy.set(kind); this.error.set(''); this.notice.set(kind === 'generating' ? 'Generating an AI draft…' : 'Saving…');
    try {
      const result = await call();
      if (version !== this.version) return;
      const typed = sent && this.text() !== sent.text ? this.text() : null;
      const chosen = this.releaseRule() !== knownRule ? this.releaseRule() : null;
      this.snapshot.set(result.snapshot); this.applyForm(result.snapshot);
      if (typed !== null) this.text.set(typed);
      if (chosen) this.releaseRule.set(chosen);
      this.unconfirmed.set(false);
      this.notice.set([done, typed !== null && 'What you typed since then is not saved yet.',
        sent && chosen && 'The release option you chose since then is not saved yet.'].filter(Boolean).join(' '));
    } catch (failure) {
      await this.showFailure(failure, version);
    } finally {
      if (version === this.version) this.busy.set('');
    }
  }
  private async showFailure(failure: unknown, version: number): Promise<void> {
    if (version !== this.version) return;
    const code = failure instanceof HttpErrorResponse ? failure.error?.code as string | undefined : undefined;
    this.notice.set('');
    this.error.set((code && MESSAGES[code]) || (failure instanceof HttpErrorResponse && failure.status === 0
      ? 'We could not reach the server. Nothing you typed was lost. Try again.' : 'The change could not be saved. Try again.'));
    if (code && RELOAD.has(code)) { this.lastSubmit = null; await this.load(true); }
    if (version === this.version) this.focusError();
  }
  private showError(message: string): void { this.error.set(message); this.focusError(); }
  private focusError(): void {
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>('[data-wm-error]')?.focus(), { injector: this.injector });
  }
}
