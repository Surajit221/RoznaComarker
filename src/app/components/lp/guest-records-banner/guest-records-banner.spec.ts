// Landing page banner: a guest asks for one private link to all their submissions. Shown only while guest submission is on; the same
// server answer and countdown for every address (never says whether it has submissions); clear messages for an invalid address, a rate
// limit and a network error.
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpHeaders, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { GuestRecordsBanner, INVALID_EMAIL_MESSAGE } from './guest-records-banner';
import { environment } from '../../../../environments/environment';

const STATUS = `${environment.apiUrl}/guest/status`, REQUEST = `${environment.apiUrl}/recovery/request`;
const ANSWER = 'If we found submissions for this email address, we have sent a link. It can take a few minutes to arrive, so please check your spam folder. '
  + 'You can ask again in 2 minutes.';
const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

describe('GuestRecordsBanner', () => {
  let fixture: ComponentFixture<GuestRecordsBanner>;
  let http: HttpTestingController;
  const root = () => fixture.nativeElement as HTMLElement;
  const status = () => root().querySelector('#guest-records-status')!;
  const button = () => root().querySelector('button[type="submit"]') as HTMLButtonElement;

  async function open(enabled: boolean | 'error') {
    TestBed.configureTestingModule({ imports: [GuestRecordsBanner], providers: [provideHttpClient(), provideHttpClientTesting()] });
    fixture = TestBed.createComponent(GuestRecordsBanner);
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    const req = http.expectOne(STATUS);
    if (enabled === 'error') req.flush({}, { status: 500, statusText: 'Server Error' });
    else req.flush({ success: true, data: { enabled } });
    await settle(); fixture.detectChanges();
  }
  async function submit(email: string) {
    const input = root().querySelector('#guest-records-email') as HTMLInputElement;
    input.value = email; input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    (root().querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    await settle(); fixture.detectChanges();
  }
  afterEach(() => { http.verify(); fixture.componentInstance.ngOnDestroy(); });

  it('is hidden while guest submission is off, and when its status cannot be read', async () => {
    await open(false);
    expect(root().querySelector('[data-guest-records-banner]')).toBeNull();
    TestBed.resetTestingModule();
    await open('error');
    expect(root().querySelector('[data-guest-records-banner]')).toBeNull();
  });

  it('shows the heading, a labelled email field and a button; status messages are announced', async () => {
    await open(true);
    expect(root().textContent).toContain('Submitted work without an account?');
    expect(root().textContent).toContain('Get a private link to all your submissions.');
    const input = root().querySelector('#guest-records-email') as HTMLInputElement;
    expect(root().querySelector('label[for="guest-records-email"]')).not.toBeNull();
    expect(input.type).toBe('email');
    expect(input.getAttribute('aria-describedby')).toBe('guest-records-status');
    expect(status().getAttribute('role')).toBe('status');
    expect(button().textContent).toContain('Email me a link');
  });

  it('an invalid address: a clear message, the field marked invalid, and no request', async () => {
    await open(true);
    for (const bad of ['', 'not-an-email', 'a@b', 'two words@example.com']) {
      await submit(bad);
      expect(status().textContent).toContain(INVALID_EMAIL_MESSAGE);
      expect(root().querySelector('#guest-records-email')!.getAttribute('aria-invalid')).toBe('true');
    }
    http.expectNone(REQUEST);
  });

  it('a known and an unknown address get the same server answer and the same countdown; repeats are blocked', async () => {
    jasmine.clock().install();
    try {
      await open(true);
      const seen: string[] = [];
      for (const email of ['known.student@example.com', 'nobody@example.com']) {
        fixture.componentInstance.cooldown.stop();
        await submit(`  ${email} `);
        const req = http.expectOne(REQUEST);
        expect(req.request.body).toEqual({ email });
        req.flush({ success: true, data: { message: ANSWER, retryAfterSeconds: 120 } }, { status: 202, statusText: 'Accepted' });
        await settle(); fixture.detectChanges();
        seen.push(`${status().textContent!.trim()} | ${button().textContent!.trim()} | ${button().disabled}`);
      }
      expect(seen[0]).toBe(seen[1]);
      expect(seen[0]).toContain(ANSWER);
      expect(seen[0]).toContain('You can ask again in 2:00');
      await submit('again@example.com');
      http.expectNone(REQUEST);
    } finally { jasmine.clock().uninstall(); }
  });

  it('a rate limit says to wait and counts down (Retry-After)', async () => {
    await open(true);
    await submit('student@example.com');
    http.expectOne(REQUEST).flush({ success: false }, { status: 429, statusText: 'Too Many Requests', headers: new HttpHeaders({ 'Retry-After': '90' }) });
    await settle(); fixture.detectChanges();
    expect(status().textContent).toContain('Too many requests. Please wait before asking for another link.');
    expect(status().classList).toContain('is-error');
    expect(button().disabled).toBeTrue();
    expect(button().textContent).toContain('1:30');
    expect(root().querySelector('#guest-records-email')!.hasAttribute('aria-invalid')).toBeFalse();   // the address is not the problem
  });

  it('a network error says so honestly and keeps the button usable; a server refusal of the address says it is invalid', async () => {
    await open(true);
    await submit('student@example.com');
    http.expectOne(REQUEST).error(new ProgressEvent('error'), { status: 0 });
    await settle(); fixture.detectChanges();
    expect(status().textContent).toContain('We could not send your request. Please check your connection and try again.');
    expect(button().disabled).toBeFalse();
    expect(root().querySelector('#guest-records-email')!.hasAttribute('aria-invalid')).toBeFalse();
    await submit('student@example.com');
    http.expectOne(REQUEST).flush({ success: false }, { status: 400, statusText: 'Bad Request' });
    await settle(); fixture.detectChanges();
    expect(status().textContent).toContain(INVALID_EMAIL_MESSAGE);
  });

  it('renders the server answer as text only', async () => {
    await open(true);
    await submit('student@example.com');
    http.expectOne(REQUEST).flush({ success: true, data: { message: '<img src=x onerror=alert(1)>', retryAfterSeconds: 120 } });
    await settle(); fixture.detectChanges();
    expect(root().querySelector('img')).toBeNull();
    expect(status().textContent).toContain('<img src=x');
  });
});
