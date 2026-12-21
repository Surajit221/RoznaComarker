import { Component, ElementRef, OnDestroy, OnInit, afterNextRender, inject, Injector, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { UnsavedWorkRegistry } from '../../core/app-update/unsaved-work';
import { FreeTrialStatusService } from '../../services/free-trial-status.service';
import { PublicBrand } from '../../shared/public-brand/public-brand';
import { FreeTrialApi, TRIAL_FILE_TYPES, TRIAL_MAX_MB, TRIAL_MAX_PAGES, TrialResult, TrialState, trialErrorCode } from './free-trial-api';
import { FREE_TRIAL_CONSENT } from './free-trial-consent';
import { FreeTrialResult } from './free-trial-result';

/** The file check, the sending, the marking: what the visitor waits for. */
type Step = 'check' | 'send' | 'mark';
interface Message { title: string; text: string; retry?: boolean; }

export const POLL_MS = 5000;
const SENDING = 'free-trial';
const ACCOUNT = 'Create a free account to continue.';
/** The try cannot go on: a page of its own. */
const ENDINGS: Readonly<Record<string, Message>> = {
  TRIAL_UNAVAILABLE: { title: 'The free try is not available right now', text: 'Please come back later, or create a free account.' },
  TRIAL_FULL: { title: 'No free tries left today', text: "Today's free tries are used up. Try again tomorrow or create a free account." },
  TRIAL_ADDRESS_LIMIT: { title: 'No free tries left for your network today', text: 'Too many free tries came from your network today. Try again tomorrow or create a free account.' },
  TRIAL_ALREADY_USED: { title: 'You have already used your free try', text: ACCOUNT },
  TRIAL_CHECKS_USED: { title: 'Your free try has ended', text: `Both file checks of your free try are used. ${ACCOUNT}` },
  FAILED: { title: 'We could not mark your text', text: `Something went wrong while your text was being marked, and the free try cannot be repeated. We are sorry. ${ACCOUNT}` },
  UNREACHABLE: { title: 'We could not reach Rubrilo', text: 'Check your internet connection and try again.', retry: true },
};
/** The visitor can go on: shown above the form, with the chosen file kept. */
const NOTICES: Readonly<Record<string, string>> = {
  TRIAL_TEXT_TOO_LONG: 'This text is too long for a free try, please upload a shorter one.',
  TRIAL_BUSY: 'Other free tries are being marked right now. Your file is checked. Please press the button again in a few minutes.',
  TRIAL_STARTING: 'Your free try is already starting. Please try again in a minute.',
  TRIAL_SESSION_INVALID: 'Your session has ended. Please press the button to start again.',
  TRIAL_CHECK_FAILED: 'We could not confirm that you are a person. Please try again.',
  TRIAL_CONSENT_NEEDED: 'Please tick the box to agree, then press the button again.',
  TRIAL_FILE_TOO_LARGE: `The file is too large. The limit is ${TRIAL_MAX_MB} MB.`,
  TRIAL_ONE_FILE: 'Choose one file.',
  TRIAL_FILE_INVALID: 'We could not open this file. Choose a PDF, JPG, PNG or WEBP file.',
  TRIAL_TOO_MANY_PAGES: `A free try covers up to ${TRIAL_MAX_PAGES} pages. Choose a shorter file.`,
  RATE_LIMIT: 'Too many requests. Please wait a few minutes and try again.',
  NETWORK: 'We could not reach Rubrilo. Check your internet connection and try again.',
  OTHER: 'Something went wrong. Please try again in a few minutes.',
};

/**
 * /try: one free try without an account. The visitor agrees, chooses a file and presses one button; only then is a try reserved, the file
 * checked and sent. A try that was sent is found again in this browser (see TRIAL_TOKEN_KEY), so the page can be closed while it is marked.
 */
@Component({
  selector: 'app-free-trial',
  imports: [FreeTrialResult, PublicBrand, RouterLink],
  templateUrl: './free-trial.html',
  styleUrl: './free-trial.css',
})
export class FreeTrialPage implements OnInit, OnDestroy {
  private readonly api = inject(FreeTrialApi);
  private readonly status = inject(FreeTrialStatusService);
  private readonly unsaved = inject(UnsavedWorkRegistry);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private timer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  /** Passed the check: sending it again after "busy" needs no second check. */
  private checkedFile: File | null = null;

  readonly consentText = FREE_TRIAL_CONSENT;
  readonly maxMb = TRIAL_MAX_MB;
  readonly maxPages = TRIAL_MAX_PAGES;
  readonly accept = [...TRIAL_FILE_TYPES.keys()].join(',');
  readonly steps: readonly { id: Step; label: string }[] = [
    { id: 'check', label: 'Checking your file' }, { id: 'send', label: 'Sending your text' }, { id: 'mark', label: 'Marking the first 100 words' },
  ];

  readonly view = signal<'loading' | 'form' | 'waiting' | 'result' | 'message'>('loading');
  readonly step = signal<Step>('check');
  readonly message = signal<Message>(ENDINGS['TRIAL_UNAVAILABLE']);
  readonly notice = signal('');
  readonly offline = signal(false);
  readonly agreed = signal(false);
  readonly file = signal<File | null>(null);
  readonly result = signal<TrialResult | null>(null);

  ngOnInit(): void { void this.open(); }
  ngOnDestroy(): void {
    this.closed = true;
    clearTimeout(this.timer);
    this.unsaved.clear(SENDING);
  }

  stepState(id: Step): 'done' | 'now' | 'next' {
    const order = this.steps.map(step => step.id), distance = order.indexOf(id) - order.indexOf(this.step());
    return distance < 0 ? 'done' : distance === 0 ? 'now' : 'next';
  }

  /** An earlier try of this browser first, then whether a new one is possible. */
  async open(): Promise<void> {
    this.view.set('loading');
    try {
      if (this.api.hasTry) {
        const found = await this.earlierTry();
        if (found) return this.follow(found);
      }
      const { enabled, available } = await this.status.read();
      if (available) this.show('form');
      // The status does not say whether the day is full or something else is wrong, so neither does the page.
      else this.end(enabled ? { title: 'No free tries available right now', text: 'Please try again tomorrow or create a free account.' } : ENDINGS['TRIAL_UNAVAILABLE']);
    } catch (error) { this.end(this.ending(error) ?? ENDINGS['UNREACHABLE']); }
  }

  choose(event: Event): void {
    const input = event.target as HTMLInputElement, file = input.files?.[0] ?? null;
    const problem = !file ? '' : !TRIAL_FILE_TYPES.has(file.type) || !file.size ? NOTICES['TRIAL_FILE_INVALID']
      : file.size > TRIAL_MAX_MB * 1024 * 1024 ? NOTICES['TRIAL_FILE_TOO_LARGE'] : '';
    if (problem) input.value = '';
    this.notice.set(problem);
    this.file.set(problem ? null : file);
  }

  async send(): Promise<void> {
    const file = this.file();
    if (!this.agreed() || !file || this.view() !== 'form') return;
    this.notice.set('');
    this.step.set('check');
    this.show('waiting');
    this.unsaved.register(SENDING, 'Your file is still being sent. Leave this page?');
    try {
      if (!this.api.hasTry) await this.api.start(this.agreed());
      if (this.closed) return; // nothing is paid for after the visitor has left
      if (this.checkedFile !== file && !(await this.passes(file))) return;
      if (this.closed) return;
      this.step.set('send');
      this.follow(await this.sent(file));
    } catch (error) { this.refused(error); }
    finally { this.unsaved.clear(SENDING); }
  }

  /** The paid check of the file. When it did not pass, the page already says why. */
  private async passes(file: File): Promise<boolean> {
    const check = await this.api.check(file);
    if (check.status === 'ready') { this.checkedFile = file; return true; }
    if (check.checksLeft > 0) this.back(`${check.message} You have one more file check.`);
    else this.end(ENDINGS['TRIAL_CHECKS_USED']);
    return false;
  }

  /** When the answer is lost, the file may still have arrived: then the try goes on instead of asking for it again. */
  private async sent(file: File): Promise<TrialState> {
    try { return await this.api.submit(file); }
    catch (error) {
      if (trialErrorCode(error) !== 'NETWORK') throw error;
      const state = await this.api.result().catch(() => null);
      if (!state || state.status === 'reserved') throw error;
      return state;
    }
  }

  private async earlierTry(): Promise<TrialState | null> {
    try { return await this.api.result(); }
    catch (error) {
      if (trialErrorCode(error) !== 'TRIAL_SESSION_INVALID') throw error;
      this.api.forgetTry();
      return null;
    }
  }

  private follow(state: TrialState): void {
    if (this.closed) return;
    this.offline.set(false);
    if (state.status === 'reserved') return this.show('form');
    if (state.status === 'failed') return this.end(ENDINGS['FAILED']);
    if (state.status === 'ready' && state.result) { this.result.set(state.result); return this.show('result'); }
    this.step.set('mark');
    if (this.view() !== 'waiting') this.show('waiting');
    this.timer = setTimeout(() => void this.poll(), POLL_MS);
  }

  private async poll(): Promise<void> {
    try { this.follow(await this.api.result()); }
    catch (error) {
      if (this.closed) return;
      const ending = this.ending(error);
      if (ending) return this.end(ending);
      if (trialErrorCode(error) === 'TRIAL_SESSION_INVALID') return this.refused(error);
      // The marking goes on without this page: keep asking.
      this.offline.set(trialErrorCode(error) === 'NETWORK');
      this.timer = setTimeout(() => void this.poll(), POLL_MS * 2);
    }
  }

  private refused(error: unknown): void {
    if (this.closed) return;
    const ending = this.ending(error), code = trialErrorCode(error);
    if (ending) return this.end(ending);
    if (code === 'TRIAL_SESSION_INVALID') this.api.forgetTry();
    if (code === 'TRIAL_CHECK_NEEDED') this.checkedFile = null;
    const checksLeft: unknown = (error as { error?: { data?: { checksLeft?: unknown } } })?.error?.data?.checksLeft;
    if (code === 'TRIAL_TEXT_TOO_LONG' && checksLeft === 0) {
      return this.end({ title: 'This text is too long for a free try', text: `Both file checks of your free try are used. ${ACCOUNT}` });
    }
    this.back(NOTICES[code] ?? NOTICES['OTHER']);
  }

  private ending(error: unknown): Message | null {
    const code = trialErrorCode(error);
    // While the trial is switched off the server does not know its addresses.
    if (code === 'TRIAL_NOT_FOUND') return ENDINGS['TRIAL_UNAVAILABLE'];
    if (code === 'TRIAL_EXPIRED') {
      // Two cases with one code; the server's sentence says which one (nothing sent in time, or the result was deleted).
      const text: unknown = (error as { error?: { message?: unknown } }).error?.message;
      return { title: 'Your free try has ended', text: typeof text === 'string' && text ? text : ACCOUNT };
    }
    return code.startsWith('TRIAL_') ? ENDINGS[code] ?? null : null;
  }

  private back(notice: string): void { if (this.closed) return; this.notice.set(notice); this.show('form'); }
  private end(message: Message): void { if (this.closed) return; this.message.set(message); this.show('message'); }
  /** The new heading gets the focus, so that a keyboard or screen-reader user is told what changed. Not on the first view of the page. */
  private show(view: 'form' | 'waiting' | 'result' | 'message'): void {
    const first = this.view() === 'loading';
    this.view.set(view);
    if (!first) afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>('h1')?.focus(), { injector: this.injector });
  }
}
