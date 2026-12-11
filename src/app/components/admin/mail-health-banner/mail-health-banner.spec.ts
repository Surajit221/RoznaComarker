import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../../../environments/environment';
import { MailHealthBanner, type MailHealth } from './mail-health-banner';

const URL = `${environment.apiUrl}/admin/mail-health`;
const FAILING: MailHealth = {
  status: 'failing', failing: true, setupFailure: { code: 'SMTP_AUTH_FAILED', since: '2026-12-11T09:14:00.000Z' }, resultEmailsPaused: true,
  consecutiveFailures: 5, failingSince: '2026-12-11T09:14:00.000Z', lastFailureAt: '2026-12-11T10:02:00.000Z', lastFailureCode: 'SMTP_AUTH_FAILED',
  lastSuccessAt: null, failuresByCode: { SMTP_AUTH_FAILED: 5 },
  failuresByEmail: { guest_confirmation_email: 3, teacher_recovery_email: 1, teacher_submission_email: 1 },
  startupCheck: { ok: false, code: 'SMTP_AUTH_FAILED', at: '2026-12-11T09:14:00.000Z' }
};

describe('MailHealthBanner', () => {
  let http: HttpTestingController;
  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [MailHealthBanner], providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  async function render(answer: MailHealth | 'error') {
    const fixture = TestBed.createComponent(MailHealthBanner);
    fixture.detectChanges();
    const req = http.expectOne(URL);
    expect(req.request.method).toBe('GET');
    if (answer === 'error') req.flush({ success: false }, { status: 500, statusText: 'Server Error' });
    else req.flush({ success: true, data: answer });
    await fixture.whenStable(); fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }
  const text = (el: Element | null) => (el?.textContent || '').replace(/\s+/g, ' ').trim();

  it('mail failing for a setup reason: the code, what it means, the counts, the paused queue and how to list unsent emails', async () => {
    const root = await render(FAILING);
    const banner = root.querySelector('[data-mail-health]');
    expect(banner).not.toBeNull();
    expect(banner!.getAttribute('role')).toBe('status');
    expect(banner!.getAttribute('aria-live')).toBe('polite');
    expect(text(banner!.querySelector('h2'))).toBe('Email sending is failing');
    expect(text(banner)).toContain('SMTP_AUTH_FAILED');
    expect(text(banner)).toContain('The mail server refused the login (username or password).');
    expect(text(banner)).toContain('5 emails could not be sent');
    // The sentence ends right after the date (no space before the full stop).
    expect(text(banner)).toMatch(/5 emails could not be sent since \d{1,2} Dec, \d{2}:\d{2}\./);
    expect(text(banner)).toContain('Guest submission confirmations: 3');
    expect(text(banner)).toContain('Teacher recovery links: 1');
    expect(text(banner)).toContain('Teacher notifications of guest submissions: 1');
    expect(text(banner)).toContain('"Feedback ready" emails to guests are paused');
    expect(text(banner)).toContain('npm run report:unsent-emails');
    expect(text(banner)).toContain('No email has been sent since the server started.');
    expect(banner!.querySelector('i[aria-hidden="true"]')).not.toBeNull();   // an icon as well as the colour
  });

  it('passing failures only: no paused line, and the last successful send is named', async () => {
    const root = await render({ ...FAILING, setupFailure: null, resultEmailsPaused: false, lastFailureCode: 'TIMEOUT', failuresByCode: { TIMEOUT: 3 },
      failuresByEmail: { guest_result_email: 3 }, consecutiveFailures: 3, lastSuccessAt: '2026-12-11T08:00:00.000Z' });
    const banner = root.querySelector('[data-mail-health]')!;
    expect(text(banner)).toContain('TIMEOUT');
    expect(text(banner)).toContain('The mail server did not answer in time.');
    expect(text(banner)).toContain('"Feedback ready" emails to guests: 3');
    expect(text(banner)).not.toContain('are paused');
    expect(text(banner)).toContain('Last email sent:');
  });

  for (const status of ['ok', 'unknown'] as const) {
    it(`mail ${status}: nothing is shown`, async () => {
      const root = await render({ ...FAILING, status, failing: false, setupFailure: null, resultEmailsPaused: false });
      expect(root.querySelector('[data-mail-health]')).toBeNull();
    });
  }

  it('the check itself fails: nothing is shown (no false alarm)', async () => {
    const root = await render('error');
    expect(root.querySelector('[data-mail-health]')).toBeNull();
  });
});
