import { ChangeDetectionStrategy, Component, ElementRef, Injector, OnDestroy, OnInit, afterNextRender, inject, computed, signal, viewChild } from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AnalysisProgress, type ProcessingProgress } from '../../../components/analysis-progress/analysis-progress';
import { FreeTrialApi, trialErrorCode, type FullCheck, type KeptTrial, type TrialResult } from '../free-trial-api';
import { FREE_TRIAL_FULL } from '../free-trial-consent';
import { FreeTrialResult } from '../free-trial-result';
import { TRIAL_VIEW_MODE, type TrialViewMode } from '../trial-view-mode';
import { KeptTrialFull } from './kept-trial-full';

/** The kept try whose photo the result view shows (set before the view is made, one view per try). */
class KeptView implements TrialViewMode {
  readonly kept = true;
  id = '';
  constructor(private readonly api: FreeTrialApi) {}
  photo(page: number): Promise<Blob> { return this.api.keptPhoto(this.id, page); }
}

type Load = 'loading' | 'ready' | 'none' | 'failed';

/** While the whole text is checked it is asked about this often; after a failed call, or while other texts take every place, less often. */
export const FULL_POLL_MS = 5_000;
export const FULL_WAIT_MS = 45_000;
/** Why a full check did not start. */
const REFUSED: Record<string, string> = {
  TRIAL_BUSY: 'Other texts are being checked right now. Please try again in a few minutes.',
  TRIAL_FULL_DAY: "Today's full checks are used up. Please try again tomorrow.",
  TRIAL_FULL_OFF: FREE_TRIAL_FULL.off,
  TRIAL_FULL_NO_FILE: 'The picture of this free try is no longer available, so your whole text cannot be checked.',
  RATE_LIMIT: 'You have tried several times. Please wait a few minutes and try again.',
};

/**
 * "Your free try" (/teacher/free-try, /student/free-try): the free try the account kept. Its whole text is checked once per account; when that
 * is done the student's real result page is shown (kept-trial-full). Until then, or when there is no full check for it, the result as it was
 * on /try is shown (the first part of the writing), without the account offers (TRIAL_VIEW_MODE), with what is going on above it. A try kept
 * before the whole text was checked needs a press on the button first. Its owner can delete it.
 * An account that kept tries from more than one browser picks one; the newest opens first.
 */
@Component({
  selector: 'app-kept-trial-page',
  imports: [AnalysisProgress, DatePipe, NgTemplateOutlet, RouterLink, FreeTrialResult, KeptTrialFull],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './kept-trial-page.html',
  styleUrl: './kept-trial-page.css',
  providers: [{ provide: TRIAL_VIEW_MODE, useFactory: () => new KeptView(inject(FreeTrialApi)) }],
})
export class KeptTrialPage implements OnInit, OnDestroy {
  private readonly api = inject(FreeTrialApi);
  private readonly view = inject(TRIAL_VIEW_MODE) as KeptView;
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('confirm');
  /** "teacher" or "student", from the route's data: where My Classes is. */
  readonly role = inject(ActivatedRoute).snapshot.data['role'] === 'student' ? 'student' : 'teacher';

  readonly load = signal<Load>('loading');
  readonly kept = signal<KeptTrial[]>([]);
  readonly current = signal<{ id: string; submittedAt: string | null; result: TrialResult } | null>(null);
  readonly deleting = signal(false);
  readonly confirming = signal(false);
  readonly notice = signal('');
  readonly deleteError = signal('');
  readonly text = FREE_TRIAL_FULL;
  /** How the full check of the shown try stands; null when that could not be asked (then only the preview is shown). */
  readonly full = signal<FullCheck | null>(null);
  readonly starting = signal(false);
  readonly fullError = signal('');
  /** The button for the full check: a try kept earlier, one that did not start by itself, or a failed one. */
  readonly canStart = computed(() => { const full = this.full(); return Boolean(full?.available) && (full?.state === 'none' || Boolean(full?.canRetry)); });
  readonly progress = computed((): ProcessingProgress => {
    const given = this.full()?.progress;
    return { status: 'processing', stage: given?.stage ?? 'checking', percent: given?.percent ?? 0, indeterminate: !given, message: given?.message ?? 'Checking your whole text',
      completed: false, failed: false, active: true };
  });
  private timer: ReturnType<typeof setTimeout> | undefined;
  private request = 0;
  private destroyed = false;

  ngOnInit(): void { void this.refresh(); }
  ngOnDestroy(): void { this.destroyed = true; clearTimeout(this.timer); }

  async refresh(open?: string): Promise<void> {
    this.load.set('loading');
    try {
      const kept = await this.api.kept();
      if (this.destroyed) return;
      this.kept.set(kept);
      if (!kept.length) { this.current.set(null); this.load.set('none'); return; }
      await this.show(kept.find(item => item.id === open)?.id ?? kept[0].id);
    } catch {
      if (!this.destroyed) this.load.set('failed');
    }
  }

  async show(id: string): Promise<void> {
    const request = ++this.request;
    clearTimeout(this.timer);
    this.load.set('loading');
    this.starting.set(false); this.fullError.set('');
    try {
      const [kept, full] = await Promise.all([this.api.keptResult(id), this.api.fullCheck(id).catch(() => null)]);
      if (request !== this.request || this.destroyed) return;
      this.full.set(full);
      this.view.id = kept.id;
      this.current.set(kept);
      this.load.set('ready');
      if (full?.state === 'checking' || !full) this.askLater(id, request, full ? FULL_POLL_MS : FULL_WAIT_MS);
      else if (full.state === 'none' && full.automatic && full.available) void this.start(id, request, false);
    } catch {
      if (request === this.request && !this.destroyed) this.load.set('failed');
    }
  }

  /** "Check my whole text" and "Try again". */
  startFull(): void { const current = this.current(); if (current) void this.start(current.id, this.request, true); }

  /** `pressed` false: agreed to when it was kept. The server starts one check however often this is asked. */
  private async start(id: string, request: number, pressed: boolean): Promise<void> {
    if (this.starting()) return;
    clearTimeout(this.timer);
    this.starting.set(true); this.fullError.set('');
    try {
      const full = await this.api.startFullCheck(id, pressed);
      if (request !== this.request || this.destroyed) return;
      this.starting.set(false);
      this.apply(id, request, full);
    } catch (error) {
      if (request !== this.request || this.destroyed) return;
      this.starting.set(false);
      const code = trialErrorCode(error);
      // The answer was lost, or the check cannot start any more: the server says how it stands.
      if (code === 'NETWORK' || code === 'TRIAL_FULL_USED' || code === 'TRIAL_FULL_FAILED') this.askLater(id, request, FULL_POLL_MS);
      if (!pressed && code === 'TRIAL_BUSY') this.timer = setTimeout(() => void this.start(id, request, false), FULL_WAIT_MS);
      this.fullError.set(REFUSED[code] ?? 'We could not start the full check. Please try again.');
    }
  }

  private askLater(id: string, request: number, wait: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.api.fullCheck(id).then(full => { if (request === this.request && !this.destroyed) this.apply(id, request, full); },
        () => { if (request === this.request && !this.destroyed) this.askLater(id, request, FULL_WAIT_MS); });
    }, wait);
  }

  private apply(id: string, request: number, full: FullCheck): void {
    const before = this.full()?.state;
    this.full.set(full);
    this.fullError.set('');
    if (full.state === 'checking') return this.askLater(id, request, FULL_POLL_MS);
    if (full.state !== 'ready' || before === 'ready') return;
    this.notice.set('Your full result is ready.');
    // The preview is replaced: a focus that was in it goes to the note above the full result instead of getting lost.
    afterNextRender(() => {
      if (!document.activeElement || document.activeElement === document.body) this.host.nativeElement.querySelector<HTMLElement>('[data-kept-intro]')?.focus();
    }, { injector: this.injector });
  }

  askDelete(): void {
    this.deleteError.set('');
    this.confirming.set(true);
    afterNextRender(() => {
      const dialog = this.dialog()?.nativeElement;
      if (dialog && !dialog.open) { if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', ''); }
      dialog?.querySelector<HTMLElement>('[data-kept-cancel]')?.focus();
    }, { injector: this.injector });
  }
  cancelDelete(): void {
    if (this.deleting()) return;
    this.closeConfirm();
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>('[data-kept-delete]')?.focus(), { injector: this.injector });
  }
  onCancelEvent(event: Event): void { event.preventDefault(); this.cancelDelete(); }

  async confirmDelete(): Promise<void> {
    const current = this.current();
    if (!current || this.deleting()) return;
    this.deleting.set(true); this.deleteError.set('');
    try {
      await this.api.deleteKept(current.id);
      this.closeConfirm();
      this.notice.set('Your free try was deleted.');
      await this.refresh();
      afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>('[data-kept-heading], #trial-title')?.focus(), { injector: this.injector });
    } catch {
      this.deleteError.set('We could not delete your free try. Please try again.');
    } finally {
      this.deleting.set(false);
    }
  }

  private closeConfirm(): void {
    const dialog = this.dialog()?.nativeElement;
    if (dialog?.open) dialog.close();
    this.confirming.set(false);
  }
}
