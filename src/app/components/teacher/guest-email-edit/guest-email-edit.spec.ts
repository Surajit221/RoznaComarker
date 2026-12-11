import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { GuestEmailEdit } from './guest-email-edit';
import { isValidGuestEmail } from './guest-email-validation';
import { UnsavedWorkRegistry } from '../../../core/app-update/unsaved-work';
import { environment } from '../../../../environments/environment';

// The teacher corrects a guest's email address (essay and speaking pages): the masked current address, the new one, "send a new link" ticked
// by default, then a confirmation that names what happens. GET/PATCH /api/submissions/:id/guest-email. The result is announced politely.
const ID = 'a'.repeat(24);
const url = (id = ID) => `${environment.apiUrl}/submissions/${id}/guest-email`;
const OLD = 'jane.typo@example.com', NEW = 'jane@example.com';
const STATUS = { editable: true, reason: null, email: OLD, emailMasked: 'j***@example.com', revision: 3 };
const DONE = { changed: true, email: NEW, emailMasked: 'j***@example.com', revision: 4, revoked: { submitLink: true, resultLink: false, recoveryLinks: 1 },
  newLink: 'sent', usedElsewhereInClass: false };

describe('GuestEmailEdit', () => {
  let fixture: ComponentFixture<GuestEmailEdit>;
  let http: HttpTestingController;
  let changes: unknown[];
  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [GuestEmailEdit], providers: [provideHttpClient(), provideHttpClientTesting()] });
    fixture = TestBed.createComponent(GuestEmailEdit);
    fixture.componentRef.setInput('submissionId', ID);
    fixture.componentRef.setInput('email', OLD);
    changes = [];
    fixture.componentInstance.changed.subscribe(change => changes.push(change));
    http = TestBed.inject(HttpTestingController);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
  });
  afterEach(() => { fixture.destroy(); (fixture.nativeElement as HTMLElement).remove(); TestBed.inject(UnsavedWorkRegistry).clear('guest-email-edit'); });
  const root = () => fixture.nativeElement as HTMLElement;
  const el = <T extends HTMLElement = HTMLElement>(selector: string) => root().querySelector<T>(selector)!;
  const text = (node: Element | null) => node?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const dialog = () => el<HTMLDialogElement>('dialog');
  const unsaved = () => TestBed.inject(UnsavedWorkRegistry).has('guest-email-edit');
  const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges(); };
  async function open(status: object = STATUS) {
    el('[data-email-edit]').click(); fixture.detectChanges();
    http.expectOne(r => r.method === 'GET' && r.url === url()).flush({ success: true, data: status });
    await settle();
  }
  function type(value: string) {
    const input = el<HTMLInputElement>('[data-email-input]');
    input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); fixture.detectChanges();
  }
  async function confirm(value = NEW) {
    type(value);
    el('[data-email-next]').click(); await settle();
    el('[data-email-confirm]').click(); fixture.detectChanges();
    return http.expectOne(r => r.method === 'PATCH' && r.url === url());
  }
  const refuse = (req: Awaited<ReturnType<typeof confirm>>, status: number, code: string, data?: object) =>
    req.flush({ success: false, code, message: 'SERVER TEXT', ...(data ? { data } : {}) }, { status, statusText: 'x' });

  it('nothing is loaded until it is opened; then the masked current address only, the box ticked, the consequences', async () => {
    http.expectNone(() => true);
    expect(text(el('[data-email-edit]'))).toBe('Edit email');
    await open();
    expect(dialog().open).toBeTrue();
    expect(text(dialog())).toContain('j***@example.com');
    expect(text(dialog())).not.toContain(OLD);
    expect(el<HTMLInputElement>('[data-email-send]').checked).toBeTrue();
    expect(text(dialog())).toContain('stop working');
    expect(document.activeElement).toBe(el('[data-email-input]'));
    expect(unsaved()).toBeFalse();
  });

  it('"Change email" is off until the address is valid and different; the error is tied to the field', async () => {
    await open();
    const next = el<HTMLButtonElement>('[data-email-next]'), input = el<HTMLInputElement>('[data-email-input]');
    expect(next.disabled).toBeTrue();
    type('jane@'); input.dispatchEvent(new Event('blur')); fixture.detectChanges();
    expect(next.disabled).toBeTrue();
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')!.split(' ').map(id => text(document.getElementById(id))).join(' ')).toContain('Enter a valid email address.');
    type(`  ${OLD.toUpperCase()} `);
    expect(next.disabled).toBeTrue();
    expect(text(dialog())).toContain('This is already the address.');
    type(` ${NEW} `);
    expect(next.disabled).toBeFalse();
    expect(input.getAttribute('aria-invalid')).toBe('false');
    expect(unsaved()).toBeTrue();
  });

  it('the format rules match the server\'s', () => {
    for (const good of ['a@b.co', ' Jane.O+x@School.Example ', "o'neil@example.com", 'a'.repeat(64) + '@example.com']) expect(isValidGuestEmail(good)).withContext(good).toBeTrue();
    for (const bad of ['', 'jane', 'jane@', 'jane@example', '.jane@example.com', 'jane.@example.com', 'ja..ne@example.com', 'jane@-example.com', 'jane doe@example.com',
      'a'.repeat(65) + '@example.com', 'a@' + 'b'.repeat(250) + '.co', 'jane@example.com, x@y.co']) expect(isValidGuestEmail(bad)).withContext(bad).toBeFalse();
  });

  it('a confirmation names what happens before anything is sent; Back keeps the input', async () => {
    await open(); type(NEW);
    el('form').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true })); await settle();   // Enter
    http.expectNone(r => r.method === 'PATCH');
    expect(text(el('[data-email-confirmation]'))).toContain(NEW);
    expect(text(el('[data-email-confirmation]'))).toContain('All private links already sent for this submission stop working');
    expect(text(el('[data-email-confirmation]'))).toContain('A new private link is emailed to the new address.');
    el('[data-email-back]').click(); await settle();
    expect(el<HTMLInputElement>('[data-email-input]').value).toBe(NEW);
    const box = el<HTMLInputElement>('[data-email-send]');
    box.checked = false; box.dispatchEvent(new Event('change', { bubbles: true })); fixture.detectChanges();
    el('[data-email-next]').click(); await settle();
    expect(text(el('[data-email-confirmation]'))).toContain('No link is emailed now.');
    el('[data-email-confirm]').click(); fixture.detectChanges();
    expect(http.expectOne(r => r.method === 'PATCH').request.body.sendLink).toBeFalse();
  });

  it('saved: one PATCH with the trimmed address, revision, request id and sendLink; closed, announced, focus back, the page told', async () => {
    el('[data-email-edit]').focus();
    await open();
    const req = await confirm(`  ${NEW} `);
    expect(req.request.body).toEqual({ email: NEW, revision: 3, requestId: jasmine.stringMatching(/^[A-Za-z0-9._:-]{16,64}$/), sendLink: true });
    void fixture.componentInstance.save();
    http.expectNone(r => r.method === 'PATCH');
    req.flush({ success: true, data: DONE }); await settle();
    expect(dialog().open).toBeFalse();
    expect(changes).toEqual([{ submissionId: ID, email: NEW }]);
    expect(el('[data-email-notice]').getAttribute('aria-live')).toBe('polite');
    expect(text(el('[data-email-notice]'))).toBe('Email address changed. A new link was sent to j***@example.com.');
    expect(document.activeElement).toBe(el('[data-email-edit]'));
    expect(unsaved()).toBeFalse();
  });

  for (const [newLink, message] of [['skipped', 'Email address changed. No link was sent.'],
    ['throttled', 'Email address changed, but the new link was not sent because of the sending limit. Use Send recovery link later.'],
    ['failed', 'Email address changed, but the new link could not be sent. Use Send recovery link to try again.'],
    ['refused', 'Email address changed, but the new link could not be sent. Use Send recovery link to try again.']]) {
    it(`the new link: ${newLink}`, async () => {
      await open();
      (await confirm()).flush({ success: true, data: { ...DONE, newLink } }); await settle();
      expect(text(el('[data-email-notice]'))).toBe(message);
    });
  }
  it('the new link failed because email sending is down (EMAIL_SERVICE_UNAVAILABLE): the note says so and that the work is safe', async () => {
    await open();
    (await confirm()).flush({ success: true, data: { ...DONE, newLink: 'failed', newLinkCode: 'EMAIL_SERVICE_UNAVAILABLE' } }); await settle();
    expect(text(el('[data-email-notice]'))).toBe('Email address changed, but email sending is not working on our side right now, so no new link was sent. '
      + 'The student\'s work is safe. Use Send recovery link later.');
  });
  it('a guest in another assignment of the class uses the address: the note says so', async () => {
    await open();
    (await confirm()).flush({ success: true, data: { ...DONE, usedElsewhereInClass: true } }); await settle();
    expect(text(el('[data-email-notice]'))).toContain('Another guest submission in this class also uses this address.');
  });

  for (const [status, code, message] of [[409, 'ACCOUNT_EMAIL', 'This address belongs to a Rubrilo account, so this guest submission cannot be changed to it.'],
    [409, 'CLASS_MEMBER_EMAIL', 'This address belongs to a student in this class. This work is saved as a guest submission, so it cannot be changed to their address.'],
    [409, 'TEACHER_UPLOAD_BUSY', 'Your other upload or email change is still being saved. Please try again in a moment.'],
    [409, 'EMAIL_IN_USE', 'Another guest submission for this assignment already uses this address.'],
    [409, 'EMAIL_SENDING', 'An email to the current address is being sent right now. Please try again in a minute.'],
    [409, 'GUEST_ACCESS_REVOKED', 'Guest access to this submission was revoked, so its address cannot be changed.'],
    [409, 'REGISTERED_ACCOUNT', 'This student signs in with a Rubrilo account. Their account email cannot be changed here.'],
    [400, 'INVALID_EMAIL', 'Enter a valid email address.'],
    [404, 'NOT_FOUND', 'This submission was not found, or you do not have access to it.'],
    [429, 'GUEST_EMAIL_RATE_LIMITED', 'Too many changes. Please wait a few minutes and try again.']] as const) {
    it(`refused (${code}): its fixed text, the input kept, the next try is a new request`, async () => {
      await open();
      const first = await confirm();
      refuse(first, status, code); await settle();
      expect(text(el('[role=alert]'))).toBe(message);
      expect(text(dialog())).not.toContain('SERVER TEXT');
      expect(el<HTMLInputElement>('[data-email-input]').value).toBe(NEW);
      expect(changes).toEqual([]);
      expect((await confirm()).request.body.requestId).not.toBe(first.request.body.requestId);
    });
  }

  it('a conflict: the new current address and revision are loaded, the page is told, the input is kept', async () => {
    await open();
    refuse(await confirm(), 409, 'REVISION_CONFLICT', { email: 'other@school.example', revision: 7 });
    await settle();
    http.expectOne(r => r.method === 'GET').flush({ success: true, data: { ...STATUS, email: 'other@school.example', emailMasked: 'o***@school.example', revision: 7 } });
    await settle();
    expect(text(el('[role=alert]'))).toBe('This address was changed meanwhile. Check the current address, then try again.');
    expect(text(dialog())).toContain('o***@school.example');
    expect(changes).toEqual([{ submissionId: ID, email: 'other@school.example' }]);
    expect(el<HTMLInputElement>('[data-email-input]').value).toBe(NEW);
    expect((await confirm()).request.body.revision).toBe(7);
  });

  it('the answer was lost: the same change repeats the same request id (no second email); another address is a new request', async () => {
    await open();
    const first = await confirm();
    first.error(new ProgressEvent('error')); await settle();
    expect(text(el('[role=alert]'))).toBe('We could not confirm the change. Check your connection and try again: it will not be made twice.');
    expect(unsaved()).toBeTrue();
    const second = await confirm();
    expect(second.request.body).toEqual(first.request.body);
    second.flush({}, { status: 503, statusText: 'x' }); await settle();
    const third = await confirm();
    expect(third.request.body).toEqual(first.request.body);
    third.flush({}, { status: 503, statusText: 'x' }); await settle();
    expect((await confirm('other@example.com')).request.body.requestId).not.toBe(first.request.body.requestId);
  });

  it('a lost answer, then closed and opened again: a change that did happen is shown on the page', async () => {
    await open();
    (await confirm()).error(new ProgressEvent('error')); await settle();
    el('[data-email-cancel]').click(); await settle();
    expect(unsaved()).toBeFalse();
    await open({ ...STATUS, email: NEW, revision: 4 });
    expect(changes).toEqual([{ submissionId: ID, email: NEW }]);
  });

  it('Enter right after typing works even before the button is drawn as enabled (rendering waits for the next frame); not while composing', async () => {
    await open();
    const input = el<HTMLInputElement>('[data-email-input]');
    const enter = (init: KeyboardEventInit = {}) => { const event = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true, bubbles: true, ...init }); input.dispatchEvent(event); return event; };
    input.value = 'jane@'; input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(enter().defaultPrevented).toBeTrue();
    expect(fixture.componentInstance.step()).toBe('form');
    input.value = NEW; input.dispatchEvent(new Event('input', { bubbles: true }));
    enter({ isComposing: true });
    expect(fixture.componentInstance.step()).toBe('form');
    expect(el<HTMLButtonElement>('[data-email-next]').disabled).toBeTrue();   // not drawn yet
    expect(enter().defaultPrevented).toBeTrue();                              // so the browser does not submit the form as well
    expect(fixture.componentInstance.step()).toBe('confirm');
    http.expectNone(r => r.method === 'PATCH');
    await settle();
  });

  it('save without the confirmation step sends nothing', async () => {
    await open(); type(NEW);
    await fixture.componentInstance.save();
    http.expectNone(r => r.method === 'PATCH');
  });

  it('an older submission\'s answer does not forget the newer lost request', async () => {
    await open();
    const older = await confirm();
    const other = 'b'.repeat(24);
    fixture.componentRef.setInput('submissionId', other); fixture.componentRef.setInput('email', 'bo@example.com'); await settle();
    const at = async () => {
      type('bo.new@example.com'); el('[data-email-next]').click(); await settle();
      el('[data-email-confirm]').click(); fixture.detectChanges();
      return http.expectOne(r => r.method === 'PATCH' && r.url === url(other));
    };
    el('[data-email-edit]').click(); fixture.detectChanges();
    http.expectOne(r => r.method === 'GET' && r.url === url(other)).flush({ success: true, data: { ...STATUS, email: 'bo@example.com' } }); await settle();
    const lost = await at();
    lost.error(new ProgressEvent('error')); await settle();
    older.flush({ success: true, data: DONE }); await settle();
    expect((await at()).request.body).toEqual(lost.request.body);
  });

  it('while saving the dialog stays open on Escape and nothing can be pressed', async () => {
    await open();
    const req = await confirm();
    const cancel = new Event('cancel', { cancelable: true });
    dialog().dispatchEvent(cancel); fixture.detectChanges();
    expect(cancel.defaultPrevented).toBeTrue();
    expect([...root().querySelectorAll<HTMLButtonElement>('dialog button')].every(b => b.disabled)).toBeTrue();
    expect(unsaved()).toBeTrue();
    req.flush({ success: true, data: DONE }); await settle();
  });

  it('closed by the browser while saving: the outcome is still announced, also a refusal', async () => {
    await open();
    const req = await confirm();
    dialog().close(); dialog().dispatchEvent(new Event('close')); await settle();
    expect(text(el('[data-email-notice]'))).toBe('Changing the address…');
    refuse(req, 409, 'EMAIL_IN_USE'); await settle();
    expect(text(el('[data-email-notice]'))).toBe('Another guest submission for this assignment already uses this address.');
    expect(unsaved()).toBeFalse();
  });

  it('Cancel and Escape discard the input: the next opening starts empty with the box ticked', async () => {
    await open(); type(NEW);
    el('[data-email-cancel]').click(); await settle();
    expect(dialog().open).toBeFalse();
    expect(unsaved()).toBeFalse();
    await open();
    expect(el<HTMLInputElement>('[data-email-input]').value).toBe('');
    expect(el<HTMLInputElement>('[data-email-send]').checked).toBeTrue();
  });

  it('closed and opened again at once: the late close event does not empty the new opening', async () => {
    await open();
    el('[data-email-cancel]').click();
    await open(); type(NEW);
    dialog().dispatchEvent(new Event('close')); await settle();
    expect(el<HTMLInputElement>('[data-email-input]').value).toBe(NEW);
  });

  it('not editable (access revoked): why, and no form; a failed load has Retry', async () => {
    await open({ editable: false, reason: 'revoked', email: OLD, emailMasked: 'j***@example.com', revision: 3 });
    expect(text(dialog())).toContain('Guest access to this submission was revoked, so its address cannot be changed.');
    expect(el('[data-email-input]')).toBeNull();
    el('[data-email-cancel]').click(); await settle();
    el('[data-email-edit]').click(); fixture.detectChanges();
    http.expectOne(r => r.method === 'GET').flush({}, { status: 503, statusText: 'x' }); await settle();
    expect(text(el('[role=alert]'))).toContain('could not be loaded');
    el('[data-email-retry]').click(); fixture.detectChanges();
    http.expectOne(r => r.method === 'GET').flush({ success: true, data: STATUS }); await settle();
    expect(el('[data-email-input]')).not.toBeNull();
  });

  it('another submission: closed, the input and the notice gone; a late answer reports only the submission it was for', async () => {
    await open();
    const req = await confirm();
    fixture.componentRef.setInput('submissionId', 'b'.repeat(24));
    fixture.componentRef.setInput('email', 'bo@example.com');
    await settle();
    expect(dialog().open).toBeFalse();
    el('[data-email-edit]').click(); fixture.detectChanges();                 // the new submission's own edit is not blocked by it
    http.expectOne(r => r.method === 'GET' && r.url === url('b'.repeat(24))).flush({ success: true, data: { ...STATUS, email: 'bo@example.com' } }); await settle();
    req.flush({ success: true, data: DONE }); await settle();
    expect(changes).toEqual([{ submissionId: ID, email: NEW }]);
    expect(text(el('[data-email-notice]'))).toBe('');
    expect(dialog().open).toBeTrue();
    expect(el('[data-email-input]')).not.toBeNull();
    expect(unsaved()).toBeFalse();
  });

  it('gone before the answer: nothing is emitted and nothing stays registered', async () => {
    await open();
    const req = await confirm();
    fixture.destroy();
    req.flush({ success: true, data: DONE });
    for (let i = 0; i < 6; i++) await Promise.resolve();
    expect(changes).toEqual([]);
    expect(unsaved()).toBeFalse();
  });
});
