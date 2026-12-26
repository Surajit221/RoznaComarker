import { ChangeDetectionStrategy, Component, ElementRef, Injector, OnDestroy, OnInit, afterNextRender, inject, input, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { readStorage, writeStorage } from '../../auth/safe-browser-storage';
import { FreeTrialApi, hasTrialInBrowser, trialErrorCode } from '../../pages/free-trial/free-trial-api';
import { FREE_TRIAL_KEEP } from '../../pages/free-trial/free-trial-consent';

/** sessionStorage: "Not now" was pressed, so this sign-in session is not asked again. The try itself stays until its 7 days are over. */
export const KEEP_ASKED_KEY = 'comarker:free-trial-keep-asked';

/** What the visitor is told when keeping is refused, and whether this browser's try key is let go (the try can never be kept from here). */
const REFUSED: Record<string, { message: string; forget: boolean }> = {
  TRIAL_ALREADY_KEPT: { message: 'This free try is already kept in another account.', forget: true },
  TRIAL_EXPIRED: { message: 'Your free try is no longer available. Free tries are deleted after 7 days.', forget: true },
  TRIAL_SESSION_INVALID: { message: 'Your free try can no longer be found on this browser.', forget: true },
  TRIAL_FAILED: { message: 'Your free try could not be marked, so there is nothing to keep.', forget: true },
  TRIAL_NOT_READY: { message: 'Your free try is still being marked. We will ask you again later.', forget: false },
};
/** Answers to the status check after which the try can never be kept from this browser. */
const GONE = new Set(['TRIAL_EXPIRED', 'TRIAL_SESSION_INVALID']);

type State = 'closed' | 'asking' | 'keeping' | 'refused';

/**
 * Asks a signed-in teacher or student, once per sign-in session, whether to keep the free try this browser made (from /try) in their
 * account. Shown only when this browser holds a try key and the try is finished. "Keep in my account" is the agreement (FREE_TRIAL_KEEP);
 * the server checks the key, so only this browser can keep its try, once. Kept: the key is let go and the "Your free try" page opens.
 * A native modal <dialog>, as the other dialogs: Escape and "Not now" close it, Tab stays inside, focus returns to the page.
 */
@Component({
  selector: 'app-keep-trial-prompt',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './keep-trial-prompt.html',
  styleUrl: './keep-trial-prompt.css',
})
export class KeepTrialPrompt implements OnInit, OnDestroy {
  /** The signed-in account's role; the prompt only runs for a teacher or a student. */
  readonly role = input<string | null>(null);
  readonly text = FREE_TRIAL_KEEP;
  readonly state = signal<State>('closed');
  readonly message = signal('');
  /** The refusal may pass (no connection, a server fault): "Try again" is offered. */
  readonly canRetry = signal(false);

  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  /** Made only when this browser holds a try: an account without one makes no call and loads nothing of the trial. */
  private api!: FreeTrialApi;
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private returnFocus: HTMLElement | null = null;
  private destroyed = false;

  ngOnInit(): void { void this.check(); }
  ngOnDestroy(): void { this.destroyed = true; }

  /** Asks only for a finished try. A try the server no longer has is forgotten; one still being marked is asked about later. */
  private async check(): Promise<void> {
    const role = this.role();
    if ((role !== 'teacher' && role !== 'student') || !hasTrialInBrowser() || readStorage(KEEP_ASKED_KEY, 'sessionStorage')) return;
    this.api = this.injector.get(FreeTrialApi);
    let ask = false;
    try {
      const state = await this.api.result();
      if (state.status === 'failed') this.api.forgetTry();
      ask = state.status === 'ready';
    } catch (error) {
      const code = trialErrorCode(error);
      if (GONE.has(code)) this.api.forgetTry();
      // TRIAL_NOT_FOUND: the free trial is switched off, but a finished try can still be kept. The server decides.
      ask = code === 'TRIAL_NOT_FOUND';
    }
    if (ask && !this.destroyed) this.open();
  }

  private open(): void {
    this.returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.state.set('asking');
    const dialog = this.dialog().nativeElement;
    if (!dialog.open) { if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', ''); }
    afterNextRender(() => dialog.querySelector<HTMLElement>('[data-keep-trial-yes]')?.focus(), { injector: this.injector });
  }

  async keep(): Promise<void> {
    if (this.state() === 'keeping') return;
    this.state.set('keeping');
    try {
      await this.api.keep();
      this.close();
      await this.router.navigate(['/', this.role(), 'free-try']);
    } catch (error) {
      const refused = REFUSED[trialErrorCode(error)];
      if (refused?.forget) this.api.forgetTry();
      if (refused) writeStorage(KEEP_ASKED_KEY, '1', 'sessionStorage');
      this.message.set(refused?.message ?? 'We could not keep your free try. Please try again.');
      this.canRetry.set(!refused);
      this.state.set('refused');
      afterNextRender(() => this.dialog().nativeElement.querySelector<HTMLElement>('[data-keep-trial-close]')?.focus(), { injector: this.injector });
    }
  }

  /** "Not now", Close or Escape: not asked again in this sign-in session. */
  later(): void {
    if (this.state() === 'keeping') return;
    writeStorage(KEEP_ASKED_KEY, '1', 'sessionStorage');
    this.close();
  }
  /** After a refusal that may pass (no connection): "Try again". */
  retry(): void { this.state.set('asking'); void this.keep(); }

  onCancelEvent(event: Event): void { event.preventDefault(); this.later(); }
  onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Tab') return;
    const stops = [...this.dialog().nativeElement.querySelectorAll<HTMLElement>('button:not([disabled])')];
    const first = stops[0], last = stops[stops.length - 1];
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }

  private close(): void {
    const dialog = this.dialog().nativeElement;
    if (dialog.open) dialog.close();
    this.state.set('closed');
    this.returnFocus?.focus?.();
    this.returnFocus = null;
  }
}
