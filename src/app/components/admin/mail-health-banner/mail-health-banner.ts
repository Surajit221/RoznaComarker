import { DatePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, NgZone, type OnDestroy, type OnInit, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../../environments/environment';

/** GET /api/admin/mail-health: codes, counts and times only (the server never sends an address or a setting). */
export interface MailHealth {
  status: 'ok' | 'failing' | 'unknown';
  failing: boolean;
  setupFailure: { code: string; since: string } | null;
  resultEmailsPaused: boolean;
  consecutiveFailures: number;
  failingSince: string | null;
  lastFailureAt: string | null;
  lastFailureCode: string | null;
  lastSuccessAt: string | null;
  failuresByCode: Record<string, number>;
  failuresByEmail: Record<string, number>;
  startupCheck: { ok: boolean; code: string | null; at: string } | null;
}

const MEANING: Readonly<Record<string, string>> = Object.freeze({
  SMTP_AUTH_FAILED: 'The mail server refused the login (username or password).',
  EMAIL_PROVIDER_NOT_CONFIGURED: 'The mail settings on the server are missing or not valid.',
  INVALID_FROM_ADDRESS: 'The sender address in the mail settings is not valid.',
  TIMEOUT: 'The mail server did not answer in time.',
  SMTP_CONNECTION_FAILED: 'The mail server could not be reached.',
  PROVIDER_REJECTED: 'The mail server refused the messages.',
  NO_ACCEPTED_RECIPIENT: 'The mail server accepted no recipient.',
  SMTP_NOT_ACCEPTED: 'The mail server did not accept the messages.'
});
const EMAIL_NAMES: Readonly<Record<string, string>> = Object.freeze({
  guest_confirmation_email: 'Guest submission confirmations',
  guest_result_email: '"Feedback ready" emails to guests',
  teacher_submission_email: 'Teacher notifications of guest submissions',
  teacher_recovery_email: 'Teacher recovery links',
  guest_recovery_email: 'Student "lost my link" emails',
  recovery_portal_email: 'Recovery portal links',
  teacher_upload_feedback_email: '"Save and send" feedback emails',
  class_invitation_email: 'Class invitations',
  mail_startup_check: 'Startup mail check',
  mail_login_check: 'Mail login checks'
});
const REFRESH_MS = 5 * 60 * 1000;

/**
 * The admin warning when this server cannot send email (all admin pages, from the admin layout). Shown only while mail is failing; a failed
 * check of the status shows nothing. Codes and counts only. Text by interpolation.
 */
@Component({
  selector: 'app-mail-health-banner',
  standalone: true,
  imports: [DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (health(); as h) {
      @if (h.failing) {
        <section class="mail-health" data-mail-health role="status" aria-live="polite" aria-labelledby="mail-health-title">
          <i class="bx bxs-error" aria-hidden="true"></i>
          <div class="mail-health-body">
            <h2 id="mail-health-title">Email sending is failing</h2>
            <p><strong>Code: {{ code() }}.</strong> {{ meaning() }}</p>
            <p>{{ h.consecutiveFailures }} email{{ h.consecutiveFailures === 1 ? '' : 's' }} could not be sent{{
              h.failingSince ? ' since ' + (h.failingSince | date: 'd MMM, HH:mm') : '' }}.</p>
            @if (counts().length) {
              <ul>
                @for (item of counts(); track item.name) { <li>{{ item.name }}: {{ item.count }}</li> }
              </ul>
            }
            @if (h.resultEmailsPaused) {
              <p>"Feedback ready" emails to guests are paused. They stay queued and go out by themselves when mail works again.</p>
            }
            <p>
              @if (h.lastSuccessAt) { Last email sent: {{ h.lastSuccessAt | date: 'd MMM, HH:mm' }}. }
              @else { No email has been sent since the server started. }
            </p>
            <p class="mail-health-hint">To see which emails teachers need to send again, run <code>npm run report:unsent-emails</code> on the server.</p>
          </div>
        </section>
      }
    }
  `,
  styles: [`
    .mail-health { display: flex; gap: 12px; align-items: flex-start; margin: 0 0 16px; padding: 14px 16px; border: 2px solid #b42318;
      border-radius: 12px; background: #fef3f2; color: #55160c; }
    .mail-health > i { font-size: 24px; color: #b42318; flex: none; margin-top: 2px; }
    .mail-health-body { min-width: 0; }
    .mail-health h2 { margin: 0 0 6px; font-size: 16px; font-weight: 700; }
    .mail-health p { margin: 0 0 6px; font-size: 14px; line-height: 20px; overflow-wrap: anywhere; }
    .mail-health ul { margin: 0 0 6px; padding-left: 18px; font-size: 14px; line-height: 20px; }
    .mail-health code { font-size: 13px; background: #fff; padding: 1px 4px; border-radius: 4px; overflow-wrap: anywhere; }
    .mail-health-hint { margin-bottom: 0; }
  `]
})
export class MailHealthBanner implements OnInit, OnDestroy {
  private readonly http = inject(HttpClient);
  private readonly zone = inject(NgZone);
  readonly health = signal<MailHealth | null>(null);
  readonly code = computed(() => this.health()?.setupFailure?.code || this.health()?.lastFailureCode || 'UNKNOWN');
  readonly meaning = computed(() => MEANING[this.code()] || 'Sending failed.');
  readonly counts = computed(() => Object.entries(this.health()?.failuresByEmail || {})
    .map(([key, count]) => ({ name: EMAIL_NAMES[key] || key, count })).sort((a, b) => b.count - a.count));
  private timer: ReturnType<typeof setInterval> | null = null;

  ngOnInit(): void {
    void this.load();
    // Outside the zone: a repeating timer inside it would keep the page from ever being "stable" (tests, hydration). The signal still redraws.
    this.zone.runOutsideAngular(() => { this.timer = setInterval(() => void this.load(), REFRESH_MS); });
  }

  ngOnDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async load(): Promise<void> {
    try {
      const response = await firstValueFrom(this.http.get<{ success: boolean; data: MailHealth }>(`${environment.apiUrl}/admin/mail-health`));
      this.health.set(response?.data || null);
    } catch {
      this.health.set(null);
    }
  }
}
