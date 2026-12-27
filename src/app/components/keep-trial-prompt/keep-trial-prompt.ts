import { ChangeDetectionStrategy, Component, Injector, OnDestroy, OnInit, computed, inject, input, signal } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { backendAccountId } from '../../auth/backend-token.util';
import { FreeTrialApi, TRIAL_TOKEN_KEY, hasTrialInBrowser, trialErrorCode } from '../../pages/free-trial/free-trial-api';
import { FREE_TRIAL_KEEP } from '../../pages/free-trial/free-trial-consent';
import { claimKeepIntent } from '../../pages/free-trial/keep-intent';

/** While it is marked it is asked about again this often; after a failed call each wait is longer. */
export const KEEP_POLL_MS = 10_000;
export const KEEP_RETRY_MS: readonly number[] = [5_000, 15_000, 30_000, 60_000];

/** What the visitor is told when the try can never be kept from this browser: its key is let go. */
const REFUSED: Record<string, string> = {
  TRIAL_ALREADY_KEPT: 'This free try is already kept in another account.',
  TRIAL_EXPIRED: 'Your free try is no longer available. Free tries that are not kept in an account are deleted after 7 days.',
  TRIAL_SESSION_INVALID: 'Your free try can no longer be found on this browser.',
  TRIAL_FAILED: 'Your free try could not be marked, so there is nothing to keep.',
};
/** The pages that show the banner; keeping by itself works on every page of the account. */
const PAGES = /^\/(teacher|student)\/(my-classes|dashboard)$/u;
const pathOf = (url: string) => url.split(/[?#]/u)[0];

/** closed: nothing to say. waiting: still being marked. asking: finished, not kept. refused: it can never be kept, and why. */
type State = 'closed' | 'waiting' | 'asking' | 'keeping' | 'kept' | 'refused';

/**
 * The free try this browser made (on /try) and a signed-in teacher or student. After "Create a free account to see your full result" the try is
 * kept by itself at the sign-in that follows (keep-intent.ts). After any other sign-in nothing is kept without a press: a banner on My Classes
 * and the Dashboard offers it, for as long as this browser holds the try's key. A try still being marked, and a call that failed, are asked
 * about again. The server checks the key, so only this browser can keep its try, once.
 */
@Component({
  selector: 'app-keep-trial-prompt',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './keep-trial-prompt.html',
  styleUrl: './keep-trial-prompt.css',
})
export class KeepTrialPrompt implements OnInit, OnDestroy {
  /** The signed-in account's role; it only runs for a teacher or a student. */
  readonly role = input<string | null>(null);
  readonly text = FREE_TRIAL_KEEP;
  readonly state = signal<State>('closed');
  /** The try is kept without a press (it was agreed to on /try). */
  readonly auto = signal(false);
  readonly message = signal('');
  /** The account used its one full check on another try: this one stays a preview. */
  private readonly previewOnly = signal(false);
  readonly askText = computed(() => (this.previewOnly() ? this.text.textPreview : this.text.text));
  readonly keptText = computed(() => (this.previewOnly() ? this.text.keptPreview : this.text.kept));

  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly path = signal(pathOf(this.router.url));
  readonly visible = computed(() => this.state() !== 'closed' && PAGES.test(this.path()));

  /** Made only when this browser holds a try: an account without one makes no call and loads nothing of the trial. */
  private api!: FreeTrialApi;
  private account: string | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private failures = 0;
  private destroyed = false;
  private navigation: Subscription | null = null;
  /** Another tab kept the try or let its key go: there is nothing left to offer here. */
  private readonly onStorage = (event: StorageEvent): void => {
    if (event.key === TRIAL_TOKEN_KEY && !event.newValue && (this.state() === 'waiting' || this.state() === 'asking')) this.stop();
  };

  ngOnInit(): void {
    const role = this.role();
    if ((role !== 'teacher' && role !== 'student') || !hasTrialInBrowser()) return;
    this.api = this.injector.get(FreeTrialApi);
    this.account = backendAccountId();
    this.auto.set(claimKeepIntent(this.account));
    this.navigation = this.router.events.subscribe(event => {
      if (!(event instanceof NavigationEnd)) return;
      const before = this.path();
      this.path.set(pathOf(event.urlAfterRedirects));
      // Said once: from the next page on, My Classes has its own card for a kept try.
      if ((this.state() === 'kept' || this.state() === 'refused') && PAGES.test(before) && before !== this.path()) this.state.set('closed');
    });
    window.addEventListener('storage', this.onStorage);
    void this.check();
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    clearTimeout(this.timer);
    this.navigation?.unsubscribe();
    window.removeEventListener('storage', this.onStorage);
  }

  private async check(): Promise<void> {
    if (!this.mine()) return this.stop();
    let ready = false;
    try {
      const { status } = await this.api.result();
      this.failures = 0;
      if (this.destroyed) return;
      if (status === 'processing') { this.state.set('waiting'); return this.again(KEEP_POLL_MS); }
      if (status === 'failed') return this.gone('TRIAL_FAILED');
      ready = status === 'ready'; // reserved: nothing was sent yet
    } catch (error) {
      if (this.destroyed) return;
      const code = trialErrorCode(error);
      if (code === 'TRIAL_EXPIRED' || code === 'TRIAL_SESSION_INVALID') return this.gone(code);
      // The free trial is switched off, but a finished try can still be kept: the server decides.
      if (code !== 'TRIAL_NOT_FOUND') return this.retryLater();
      ready = true;
    }
    if (!ready) return this.stop();
    // Asked before anything is offered or kept, so that no full result is promised to an account that used its full check.
    try { this.previewOnly.set(await this.api.accountFullUsed()); }
    catch { return this.retryLater(); }
    if (this.destroyed) return;
    if (this.auto()) return this.keep();
    this.state.set('asking');
  }

  /** "Keep in my account", or by itself after the button on /try. */
  async keep(): Promise<void> {
    if (this.state() === 'keeping' || this.state() === 'kept') return;
    if (!this.mine()) return this.stop();
    const pressed = !this.auto();
    this.message.set('');
    this.state.set('keeping');
    try {
      const { fullUsed } = await this.api.keep(!pressed ? 'account_button_full' : this.previewOnly() ? 'banner_preview' : 'banner_full');
      if (this.destroyed) return;
      this.previewOnly.set(fullUsed === true);
      this.state.set('kept');
      if (pressed) await this.open();
    } catch (error) {
      if (this.destroyed) return;
      const code = trialErrorCode(error);
      if (code === 'TRIAL_NOT_READY') { this.state.set('waiting'); this.again(KEEP_POLL_MS); return; }
      if (REFUSED[code]) { this.api.forgetTry(); this.message.set(REFUSED[code]); this.state.set('refused'); return; }
      this.message.set('We could not keep your free try. Please try again.');
      this.state.set('asking');
      if (!pressed) this.retryLater();
    }
  }

  open(): Promise<boolean> { return this.router.navigate(['/', this.role(), 'free-try']); }
  /** Close, on a message that nothing can be done about. */
  close(): void { this.state.set('closed'); }

  /** The key is still in this browser, and the tab still belongs to the account that this was started for. */
  private mine(): boolean { return hasTrialInBrowser() && backendAccountId() === this.account; }
  private stop(): void { clearTimeout(this.timer); this.state.set('closed'); }
  /** It can never be kept from here. Said only to somebody who asked for it to be kept. */
  private gone(code: string): void {
    this.api.forgetTry();
    this.message.set(REFUSED[code]);
    this.state.set(this.auto() ? 'refused' : 'closed');
  }
  private retryLater(): void { this.again(KEEP_RETRY_MS[Math.min(this.failures++, KEEP_RETRY_MS.length - 1)]); }
  private again(wait: number): void {
    clearTimeout(this.timer);
    if (!this.destroyed) this.timer = setTimeout(() => void this.check(), wait);
  }
}
