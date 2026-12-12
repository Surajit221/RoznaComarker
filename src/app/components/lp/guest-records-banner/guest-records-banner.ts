import { Component, OnDestroy, OnInit, inject, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { GuestSubmissionFeature } from '../../../services/guest-submission-feature.service';
import { RecoveryPortalService } from '../../../services/recovery-portal.service';
import { RecoveryCooldown, recoveryRequestError } from '../../../services/recovery-cooldown';
import { readUsableBackendJwt } from '../../../auth/backend-token.util';
import { readStorage, writeStorage } from '../../../auth/safe-browser-storage';

export const INVALID_EMAIL_MESSAGE = 'Enter a valid email address, for example name@example.com.';
/** When the strip was dismissed (an ISO date, nothing else). */
export const DISMISSED_KEY = 'comarker:guest-strip-dismissed';
const DISMISSED_FOR_MS = 7 * 24 * 60 * 60 * 1000;
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Landing page strip under the nav: a guest (no account) asks for one private link to all of their submissions. It uses the recovery portal's
 * request (POST /api/recovery/request): the server gives the same answer and countdown for every address, so nothing here says whether
 * an email has submissions. The list itself opens only from the emailed link. Hidden while guest submission is off or unknown, for
 * logged-in visitors, and for 7 days after the X.
 */
@Component({
  selector: 'app-guest-records-banner',
  imports: [FormsModule],
  templateUrl: './guest-records-banner.html',
  styleUrl: './guest-records-banner.css',
})
export class GuestRecordsBanner implements OnInit, OnDestroy {
  private readonly portal = inject(RecoveryPortalService);
  readonly feature = inject(GuestSubmissionFeature);
  readonly cooldown = new RecoveryCooldown();
  /** Only this error marks the field invalid; a rate limit or a network error is not about the address. */
  readonly invalidMessage = INVALID_EMAIL_MESSAGE;

  /** The X was used: the page moves the focus, because the focused button is gone. */
  readonly dismissed = output<void>();

  // Read once, before the first paint. A usable stored session is what the whole app treats as logged in; an expired one is not.
  private hidden = Boolean(readUsableBackendJwt()) || recentlyDismissed();
  /** The first status answer is pending: the strip keeps its place, invisible. Not when the server already said the feature is off. */
  private checking = this.feature.state() === 'unknown';

  email = '';
  requesting = false;
  message = '';
  error = '';

  get visible(): boolean { return !this.hidden && (this.checking || this.feature.enabled()); }

  ngOnInit(): void {
    if (!this.hidden) void this.feature.load().then(() => { this.checking = false; });
  }

  dismiss(): void {
    writeStorage(DISMISSED_KEY, new Date().toISOString());
    this.hidden = true;
    this.cooldown.stop();
    this.dismissed.emit();
  }

  ngOnDestroy(): void { this.cooldown.stop(); }

  async requestLink(): Promise<void> {
    const email = this.email.trim();
    this.error = ''; this.message = '';
    if (!email || email.length > 254 || !EMAIL_SHAPE.test(email)) { this.error = INVALID_EMAIL_MESSAGE; return; }
    if (this.requesting || this.cooldown.active) return;
    this.requesting = true;
    try {
      // The same answer and countdown for every address.
      const answer = await this.portal.requestLink(email);
      this.message = answer.message;
      this.cooldown.start(answer.retryAfterSeconds);
    } catch (error) {
      // 429: wait (countdown); 400: the server refused the address's shape; anything else: connection or server trouble.
      this.error = (error as HttpErrorResponse)?.status === 400 ? INVALID_EMAIL_MESSAGE : recoveryRequestError(error, this.cooldown);
    } finally { this.requesting = false; }
  }

  get buttonLabel(): string {
    return this.requesting ? 'Sending…' : this.cooldown.active ? `Wait ${this.cooldown.label}` : 'Send link';
  }
}

/** A missing, broken or future date does not hide the strip. */
function recentlyDismissed(): boolean {
  const age = Date.now() - Date.parse(readStorage(DISMISSED_KEY) ?? '');
  return age >= 0 && age < DISMISSED_FOR_MS;
}
