import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { GuestSubmissionFeature } from '../../../services/guest-submission-feature.service';
import { RecoveryPortalService } from '../../../services/recovery-portal.service';
import { RecoveryCooldown, recoveryRequestError } from '../../../services/recovery-cooldown';

export const INVALID_EMAIL_MESSAGE = 'Enter a valid email address, for example name@example.com.';
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Landing page banner: a guest (no account) asks for one private link to all of their submissions. It uses the recovery portal's
 * request (POST /api/recovery/request): the server gives the same answer and countdown for every address, so nothing here says whether
 * an email has submissions. The list itself opens only from the emailed link. Hidden while guest submission is off or unknown.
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

  email = '';
  requesting = false;
  message = '';
  error = '';

  ngOnInit(): void { void this.feature.load(); }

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
    return this.requesting ? 'Sending…' : this.cooldown.active ? `You can ask again in ${this.cooldown.label}` : 'Email me a link';
  }
}
