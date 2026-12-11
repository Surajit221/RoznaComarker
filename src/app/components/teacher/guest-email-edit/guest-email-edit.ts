import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, ElementRef, Injector, type OnDestroy, afterNextRender, computed, effect, inject, input, output, signal, untracked,
  viewChild } from '@angular/core';
import { UnsavedWorkRegistry } from '../../../core/app-update/unsaved-work';
import { type GuestEmailChange, type GuestEmailResult, GuestEmailService, type GuestEmailStatus } from './guest-email.service';
import { isValidGuestEmail, normalizeGuestEmail } from './guest-email-validation';

export type GuestEmailStep = 'closed' | 'loading' | 'load_error' | 'unavailable' | 'form' | 'confirm' | 'saving';

const UNSAVED_KEY = 'guest-email-edit';
const REVOKED = 'Guest access to this submission was revoked, so its address cannot be changed.';
const REGISTERED = 'This student signs in with a Rubrilo account. Their account email cannot be changed here.';
const NOT_FOUND = 'This submission was not found, or you do not have access to it.';
const CONFLICT = 'This address was changed meanwhile. Check the current address, then try again.';
/** Fixed texts: the server's own text is never shown. */
const BY_CODE: Readonly<Record<string, string>> = Object.freeze({
  ACCOUNT_EMAIL: 'This address belongs to a Rubrilo account, so this guest submission cannot be changed to it.',
  CLASS_MEMBER_EMAIL: 'This address belongs to a student in this class. This work is saved as a guest submission, so it cannot be changed to their address.',
  TEACHER_UPLOAD_BUSY: 'Your other upload or email change is still being saved. Please try again in a moment.',
  EMAIL_IN_USE: 'Another guest submission for this assignment already uses this address.',
  EMAIL_SENDING: 'An email to the current address is being sent right now. Please try again in a minute.',
  GUEST_ACCESS_REVOKED: REVOKED,
  REGISTERED_ACCOUNT: REGISTERED,
  INVALID_EMAIL: 'Enter a valid email address.'
});
const NEW_LINK: Readonly<Record<string, string>> = Object.freeze({
  skipped: 'Email address changed. No link was sent.',
  throttled: 'Email address changed, but the new link was not sent because of the sending limit. Use Send recovery link later.'
});
const LINK_FAILED = 'Email address changed, but the new link could not be sent. Use Send recovery link to try again.';
/** The new link failed because the server cannot send email at all (a mail setup problem): trying again at once would not help. */
const MAIL_DOWN = 'Email address changed, but email sending is not working on our side right now, so no new link was sent. '
  + 'The student\'s work is safe. Use Send recovery link later.';
const newRequestId = () => `email-${crypto.randomUUID()}`;
let sequence = 0;

function resultText(result: GuestEmailResult): string {
  if (!result.changed) return 'This is already the address. Nothing was changed.';
  const text = result.newLink === 'sent' ? `Email address changed. A new link was sent to ${result.emailMasked ?? 'the new address'}.`
    : result.newLinkCode === 'EMAIL_SERVICE_UNAVAILABLE' ? MAIL_DOWN : NEW_LINK[result.newLink ?? ''] ?? LINK_FAILED;
  return result.usedElsewhereInClass ? `${text} Another guest submission in this class also uses this address.` : text;
}

/**
 * "Edit email" for a guest submission, shared by the essay and the speaking page (the pages show it for guests only: a registered student's
 * account email never changes here). A native modal: the masked current address, the new one and "send a new link" (ticked), then a
 * confirmation that names what happens. No undo: it would bring a possibly wrong address back; the teacher can change it again.
 * A lost answer is repeated with the same request id, so a change is never made, or emailed, twice. Unsaved input is registered.
 */
@Component({
  selector: 'app-guest-email-edit',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './guest-email-edit.html',
  styleUrl: './guest-email-edit.css',
})
export class GuestEmailEdit implements OnDestroy {
  readonly submissionId = input.required<string>();
  /** The address the page shows now (the page is told when the server's differs). */
  readonly email = input<string | null | undefined>('');
  /** The stored address of that submission is now this one. */
  readonly changed = output<{ submissionId: string; email: string }>();

  private readonly api = inject(GuestEmailService);
  private readonly unsaved = inject(UnsavedWorkRegistry);
  private readonly injector = inject(Injector);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  readonly ids = { title: `guest-email-title-${++sequence}`, input: `guest-email-input-${sequence}`, hint: `guest-email-hint-${sequence}`, error: `guest-email-error-${sequence}` };
  readonly step = signal<GuestEmailStep>('closed');
  readonly status = signal<GuestEmailStatus | null>(null);
  readonly value = signal('');
  readonly sendLink = signal(true);
  readonly touched = signal(false);
  /** A refusal of the last try (assertive), and the outcome after closing (polite). */
  readonly error = signal('');
  readonly notice = signal('');

  readonly next = computed(() => normalizeGuestEmail(this.value()));
  readonly same = computed(() => !!this.next() && this.next() === this.status()?.email);
  readonly valid = computed(() => isValidGuestEmail(this.value()) && !this.same());
  readonly fieldError = computed(() => this.same() ? 'This is already the address.'
    : this.touched() && this.value().trim() && !this.valid() ? 'Enter a valid email address.' : '');
  readonly unavailableText = computed(() => this.status()?.reason === 'registered' ? REGISTERED : REVOKED);

  private request = 0;
  /** The save being sent (0: none); another submission starts free. */
  private saving = 0;
  private destroyed = false;
  /** The last change whose answer was lost: the same change again must be the same request. */
  private lost: { submissionId: string; change: GuestEmailChange } | null = null;

  constructor() {
    let first = true;
    effect(() => {
      this.submissionId();
      if (first) { first = false; return; }
      untracked(() => { this.saving = 0; this.reset(); this.notice.set(''); this.closeDialog(); });
    });
    effect(() => {
      const step = this.step();
      const dirty = step === 'saving' || ((step === 'form' || step === 'confirm') && !!this.value().trim());
      untracked(() => { if (dirty) this.unsaved.register(UNSAVED_KEY, 'You have an email address change that is not saved. Leave without saving it?'); else this.unsaved.clear(UNSAVED_KEY); });
    });
  }

  ngOnDestroy(): void { this.destroyed = true; this.request++; this.unsaved.clear(UNSAVED_KEY); }

  open(): void {
    const dialog = this.dialog().nativeElement;
    if (dialog.open || this.saving) return;
    this.reset(); this.notice.set('');
    dialog.showModal();
    void this.load();
  }

  async load(): Promise<void> {
    const request = ++this.request, id = this.submissionId();
    this.step.set('loading'); this.error.set('');
    try {
      const status = await this.api.status(id);
      if (request !== this.request) return;
      this.useStatus(id, status);
      this.step.set(status.editable ? 'form' : 'unavailable');
      if (status.editable) this.focus('[data-email-input]');
    } catch (failure) {
      if (request !== this.request) return;
      this.error.set((failure as HttpErrorResponse)?.status === 404 ? NOT_FOUND : 'The address could not be loaded. Check your connection and try again.');
      this.step.set('load_error');
    }
  }

  onInput(event: Event): void { this.value.set((event.target as HTMLInputElement).value); this.error.set(''); }
  onSendLink(event: Event): void { this.sendLink.set((event.target as HTMLInputElement).checked); }

  /**
   * Enter in the field. Handled here because the browser ignores Enter while the form's button is disabled, and the button is drawn as
   * enabled only on the next frame after typing: a quick Enter was lost.
   */
  onEnter(event: Event): void { if (!(event as KeyboardEvent).isComposing) this.review(event); }

  /** "Change email" (or Enter): asks first. */
  review(event: Event): void {
    event.preventDefault();
    if (this.step() !== 'form' || !this.valid()) { this.touched.set(true); return; }
    this.error.set(''); this.step.set('confirm');
    this.focus('[data-email-confirmation]');
  }
  backToForm(): void { this.step.set('form'); this.focus('[data-email-input]'); }

  async save(): Promise<void> {
    const status = this.status();
    if (this.saving || this.step() !== 'confirm' || !status) return;
    const id = this.submissionId(), email = this.next(), sendLink = this.sendLink(), lost = this.lost;
    const change = lost?.submissionId === id && lost.change.email === email && lost.change.sendLink === sendLink ? lost.change
      : { email, revision: status.revision, requestId: newRequestId(), sendLink };
    this.lost = { submissionId: id, change };
    const request = ++this.request;
    this.saving = request; this.error.set(''); this.step.set('saving');
    try {
      const result = await this.api.change(id, change);
      this.answered(change);
      if (this.destroyed) return;
      this.changed.emit({ submissionId: id, email: result.email });
      if (id !== this.submissionId()) return;
      this.reset(); this.closeDialog();
      this.notice.set(resultText(result));
    } catch (failure) {
      if (!this.destroyed) await this.refused(failure, id, request, change);
    } finally {
      if (this.saving === request) this.saving = 0;
    }
  }

  private answered(change: GuestEmailChange): void { if (this.lost?.change === change) this.lost = null; }

  private async refused(failure: unknown, id: string, request: number, change: GuestEmailChange): Promise<void> {
    const response = failure instanceof HttpErrorResponse ? failure : null;
    const lost = !response || response.status === 0 || response.status === 408 || response.status >= 500;
    if (!lost) this.answered(change);
    if (id !== this.submissionId()) return;
    const code = response?.error?.code;
    const text = lost ? 'We could not confirm the change. Check your connection and try again: it will not be made twice.'
      : code === 'REVISION_CONFLICT' ? CONFLICT
        : response.status === 404 ? NOT_FOUND
          : response.status === 429 ? 'Too many changes. Please wait a few minutes and try again.'
            : (typeof code === 'string' && BY_CODE[code]) || 'The address could not be changed. Please try again.';
    if (request !== this.request || !this.dialog().nativeElement.open) { this.notice.set(text); this.reset(); return; }   // closed by the browser meanwhile
    this.step.set('form');
    this.error.set(text);
    this.focus('[data-email-input]');
    if (code !== 'REVISION_CONFLICT') return;
    try {
      const status = await this.api.status(id);
      if (request === this.request) this.useStatus(id, status);
    } catch {
      if (request === this.request) { this.error.set('The address could not be loaded. Check your connection and try again.'); this.step.set('load_error'); }
    }
  }

  private useStatus(id: string, status: GuestEmailStatus): void {
    this.status.set(status);
    if (status.email && status.email !== this.email()) this.changed.emit({ submissionId: id, email: status.email });
  }

  cancel(): void { if (this.step() !== 'saving') { this.closeDialog(); this.reset(); } }
  /** Escape: not while saving. */
  onCancelEvent(event: Event): void { if (this.step() === 'saving') event.preventDefault(); }
  /**
   * Closed (the browser can insist on it, even while saving: the answer is then announced under the button). The event comes a little
   * after the closing: when the dialog is open again by then, it is not about that opening.
   */
  onClosed(): void {
    if (this.dialog().nativeElement.open) return;
    if (this.saving) this.notice.set('Changing the address…'); else this.reset();
  }
  private closeDialog(): void { const dialog = this.dialog().nativeElement; if (dialog.open) dialog.close(); }

  private reset(): void {
    this.request++;
    this.step.set('closed'); this.status.set(null); this.value.set(''); this.sendLink.set(true); this.touched.set(false); this.error.set('');
  }
  private focus(selector: string): void {
    afterNextRender(() => this.dialog().nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.injector });
  }
}
