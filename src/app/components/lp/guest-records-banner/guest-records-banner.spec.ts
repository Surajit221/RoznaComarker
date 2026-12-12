// Landing page strip: a guest asks for one private link to all their submissions. Shown only while guest submission is on, to visitors
// who are not logged in and did not dismiss it in the last 7 days; the same
// server answer and countdown for every address (never says whether it has submissions); clear messages for an invalid address, a rate
// limit and a network error.
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpHeaders, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { DISMISSED_KEY, GuestRecordsBanner, INVALID_EMAIL_MESSAGE } from './guest-records-banner';
import { GuestSubmissionFeature } from '../../../services/guest-submission-feature.service';
import { readStorage, removeStorage } from '../../../auth/safe-browser-storage';
import { environment } from '../../../../environments/environment';

const STATUS = `${environment.apiUrl}/guest/status`, REQUEST = `${environment.apiUrl}/recovery/request`;
const ANSWER = 'If we found submissions for this email address, we have sent a link. It can take a few minutes to arrive, so please check your spam folder. '
  + 'You can ask again in 2 minutes.';
const DAY = 24 * 60 * 60 * 1000;
const session = (expiresInSeconds: number) =>
  ['h', btoa(JSON.stringify({ id: 'u1', role: 'student', exp: Math.floor(Date.now() / 1000) + expiresInSeconds })), 's'].join('.');
const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

describe('GuestRecordsBanner', () => {
  let fixture: ComponentFixture<GuestRecordsBanner>;
  let http: HttpTestingController;
  const root = () => fixture.nativeElement as HTMLElement;
  const status = () => root().querySelector('#guest-records-status')!;
  const button = () => root().querySelector('button[type="submit"]') as HTMLButtonElement;
  const strip = () => root().querySelector('[data-guest-records-banner]') as HTMLElement | null;
  const dismissButton = () => root().querySelector('[data-dismiss]') as HTMLButtonElement;
  const configure = () => TestBed.configureTestingModule({ imports: [GuestRecordsBanner], providers: [provideHttpClient(), provideHttpClientTesting()] });

  function create() {
    fixture = TestBed.createComponent(GuestRecordsBanner);
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  }
  async function open(enabled: boolean | 'error') {
    configure(); create();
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
  const forget = () => { localStorage.removeItem('backend_jwt'); removeStorage(DISMISSED_KEY); };
  beforeEach(forget);
  afterEach(() => { http.verify(); fixture.componentInstance.ngOnDestroy(); forget(); });

  it('never appears for a logged-in visitor, not even for the first paint, and asks the server nothing', async () => {
    localStorage.setItem('backend_jwt', session(3600));
    configure(); create();
    expect(strip()).toBeNull();
    http.expectNone(STATUS);
    await settle(); fixture.detectChanges();
    expect(strip()).toBeNull();
  });

  it('shows for an expired session', async () => {
    localStorage.setItem('backend_jwt', session(-60));
    await open(true);
    expect(getComputedStyle(strip()!).visibility).toBe('visible');
  });

  it('keeps its place, invisible, until the first status answer; leaves no gap once the feature is off', async () => {
    configure(); create();
    expect(getComputedStyle(strip()!).visibility).toBe('hidden');   // also out of the tab order and unread
    const reserved = strip()!.offsetHeight;
    expect(reserved).toBeGreaterThan(40);
    http.expectOne(STATUS).flush({ success: true, data: { enabled: true } });
    await settle(); fixture.detectChanges();
    expect(getComputedStyle(strip()!).visibility).toBe('visible');
    expect(strip()!.offsetHeight).toBe(reserved);
    TestBed.resetTestingModule();
    await open(false);
    expect(root().offsetHeight).toBe(0);
  });

  it('does not keep a place when the server already said the feature is off', async () => {
    configure();
    TestBed.inject(GuestSubmissionFeature).state.set('disabled');
    create();
    expect(strip()).toBeNull();
    http.expectOne(STATUS).flush({ success: true, data: { enabled: false } });
    await settle();
  });

  it('the X hides it, tells the page, and stores only a date', async () => {
    await open(true);
    const input = root().querySelector('#guest-records-email') as HTMLInputElement;
    input.value = 'student@example.com'; input.dispatchEvent(new Event('input'));
    const told = jasmine.createSpy('dismissed');
    fixture.componentInstance.dismissed.subscribe(told);
    expect(dismissButton().getAttribute('aria-label')).toBe('Dismiss find my submissions');
    expect(dismissButton().type).toBe('button');
    dismissButton().click(); fixture.detectChanges();
    expect(strip()).toBeNull();
    expect(told).toHaveBeenCalledTimes(1);
    const saved = readStorage(DISMISSED_KEY)!;
    expect(new Date(saved).toISOString()).toBe(saved);
    expect(Math.abs(Date.now() - Date.parse(saved))).toBeLessThan(5000);
  });

  it('stays hidden for 7 days without asking the server, then returns', async () => {
    localStorage.setItem(DISMISSED_KEY, new Date(Date.now() - 7 * DAY + 60_000).toISOString());
    configure(); create();
    expect(strip()).toBeNull();
    http.expectNone(STATUS);
    TestBed.resetTestingModule();
    localStorage.setItem(DISMISSED_KEY, new Date(Date.now() - 7 * DAY - 60_000).toISOString());
    await open(true);
    expect(strip()).not.toBeNull();
  });

  it('shows when the stored date is broken or in the future', async () => {
    for (const bad of ['', 'not-a-date', '{}', new Date(Date.now() + 2 * DAY).toISOString()]) {
      TestBed.resetTestingModule();
      localStorage.setItem(DISMISSED_KEY, bad);
      await open(true);
      expect(strip()).withContext(bad).not.toBeNull();
    }
  });

  it('works when the browser blocks storage: shows, and the X still hides it', async () => {
    spyOn(Storage.prototype, 'getItem').and.throwError('blocked');
    spyOn(Storage.prototype, 'setItem').and.throwError('blocked');
    await open(true);
    expect(strip()).not.toBeNull();
    dismissButton().click(); fixture.detectChanges();
    expect(strip()).toBeNull();
  });

  it('is hidden while guest submission is off, and when its status cannot be read', async () => {
    await open(false);
    expect(root().querySelector('[data-guest-records-banner]')).toBeNull();
    TestBed.resetTestingModule();
    await open('error');
    expect(root().querySelector('[data-guest-records-banner]')).toBeNull();
  });

  it('shows a labelled email field, the button, then the X; status messages are announced', async () => {
    await open(true);
    const input = root().querySelector('#guest-records-email') as HTMLInputElement;
    expect(root().querySelector('label[for="guest-records-email"]')!.textContent!.trim())
      .toBe("Enter your email and we'll email you a link to your submissions");
    expect([...strip()!.querySelectorAll('input, button')]).toEqual([input, button(), dismissButton()]);   // the keyboard order
    expect(input.type).toBe('email');
    expect(input.getAttribute('aria-describedby')).toBe('guest-records-status');
    expect(status().getAttribute('role')).toBe('status');
    expect(button().textContent!.trim()).toBe('Send link');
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
      expect(seen[0]).toContain('| Wait 2:00 | true');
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
