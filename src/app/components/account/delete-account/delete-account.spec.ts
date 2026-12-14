import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router } from '@angular/router';
import { DeleteAccount } from './delete-account';
import { AuthService } from '../../../auth/auth.service';
import { environment } from '../../../../environments/environment';

// Bug 2: "Delete Account" had no action. The dialog asks the server what stops the deletion, shows the counts, asks for the typed DELETE,
// and signs out to the login page's "deleted" notice on success.
describe('DeleteAccount', () => {
  const URL = `${environment.apiUrl}/users/me/deletion`;
  let fixture: ComponentFixture<DeleteAccount>;
  let http: HttpTestingController;
  let auth: jasmine.SpyObj<Pick<AuthService, 'logout'>>;
  let router: jasmine.SpyObj<Pick<Router, 'navigate'>>;

  beforeEach(async () => {
    auth = jasmine.createSpyObj('AuthService', ['logout']);
    auth.logout.and.resolveTo();
    router = jasmine.createSpyObj('Router', ['navigate']);
    router.navigate.and.resolveTo(true);
    await TestBed.configureTestingModule({
      imports: [DeleteAccount],
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: AuthService, useValue: auth }, { provide: Router, useValue: router }]
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(DeleteAccount);
    fixture.detectChanges();
  });
  afterEach(() => http.verify());

  const root = () => fixture.nativeElement as HTMLElement;
  const dialog = () => document.querySelector('[data-delete-account-dialog]') as HTMLElement | null;
  const text = (el: Element | null) => (el?.textContent || '').replace(/\s+/g, ' ').trim();
  const settle = async () => { await fixture.whenStable(); fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges(); };
  async function open(answer: object | 'error') {
    (root().querySelector('[data-delete-account]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const req = http.expectOne(URL);
    expect(req.request.method).toBe('GET');
    if (answer === 'error') req.flush({ success: false }, { status: 500, statusText: 'Server Error' });
    else req.flush({ success: true, data: answer });
    await settle();
  }
  const type = async (value: string) => {
    const input = dialog()!.querySelector('#delete-account-confirm') as HTMLInputElement;
    input.value = value; input.dispatchEvent(new Event('input'));
    await settle();
  };
  const confirmButton = () => dialog()!.querySelector('[data-delete-confirm]') as HTMLButtonElement;
  const ALLOWED_STUDENT = { allowed: true, role: 'student', blockers: { activeClasses: 0, paidSubscription: false }, confirmWord: 'DELETE' };

  it('explains what happens, enables Delete only for the typed DELETE, posts once and signs out to the "deleted" notice', async () => {
    await open(ALLOWED_STUDENT);
    const content = text(dialog());
    expect(content).toContain('It is turned off and you are signed out on every device.');
    expect(content).toContain("Your submissions and grades are kept for your teacher's records.");
    expect(content).toContain('An administrator can restore it');
    expect(dialog()!.closest('[role="dialog"]')!.getAttribute('aria-labelledby')).toBe('delete-account-title');
    expect(confirmButton().disabled).toBeTrue();
    await type('delete');
    expect(confirmButton().disabled).toBeTrue();
    await type('DELETE');
    expect(confirmButton().disabled).toBeFalse();
    confirmButton().click();
    await settle();
    const post = http.expectOne(URL);
    expect(post.request.method).toBe('POST');
    expect(post.request.body.confirm).toBe('DELETE');
    expect(typeof post.request.body.requestId).toBe('string');
    expect(post.request.body.requestId.length).toBeGreaterThanOrEqual(8);
    expect(confirmButton().textContent!.trim()).toBe('Deleting…');
    post.flush({ success: true, data: { removed: true } });
    await settle();
    expect(auth.logout).toHaveBeenCalledTimes(1);
    expect(router.navigate).toHaveBeenCalledOnceWith(['/login'], { queryParams: { account: 'deleted' } });
  });

  it('a teacher sees that the classes and student work are kept', async () => {
    await open({ ...ALLOWED_STUDENT, role: 'teacher' });
    expect(text(dialog())).toContain("Your classes, assignments and your students' work and grades are kept.");
  });

  it('blocked: shows the counts and what to do, with no way to delete', async () => {
    await open({ allowed: false, role: 'teacher', blockers: { activeClasses: 2, paidSubscription: true }, confirmWord: 'DELETE' });
    expect(text(dialog()!.querySelector('[data-blocker="classes"]'))).toBe('You have 2 active classes. Archive them on My Classes first.');
    expect(text(dialog()!.querySelector('[data-blocker="subscription"]'))).toContain('Your subscription still renews. Cancel it first');
    expect(dialog()!.querySelector('#delete-account-confirm')).toBeNull();
    expect(dialog()!.querySelector('[data-delete-confirm]')).toBeNull();
  });

  it('a former teacher who is a student now: says to change the role back first (My Classes is a teacher page)', async () => {
    await open({ allowed: false, role: 'student', blockers: { activeClasses: 2, paidSubscription: false }, confirmWord: 'DELETE' });
    expect(text(dialog()!.querySelector('[data-blocker="classes"]'))).toBe('You have 2 active classes. Change your role back to teacher and archive them on My Classes first.');
  });

  it('one active class uses singular words', async () => {
    await open({ allowed: false, role: 'teacher', blockers: { activeClasses: 1, paidSubscription: false }, confirmWord: 'DELETE' });
    expect(text(dialog()!.querySelector('[data-blocker="classes"]'))).toBe('You have 1 active class. Archive it on My Classes first.');
    expect(dialog()!.querySelector('[data-blocker="subscription"]')).toBeNull();
  });

  it('refused by the server after typing (a class was created meanwhile): shows the counts instead', async () => {
    await open(ALLOWED_STUDENT);
    await type('DELETE');
    confirmButton().click();
    http.expectOne(URL).flush({ success: false, code: 'ACCOUNT_DELETE_BLOCKED', message: 'Archive your 1 active class before deleting your account.',
      blockers: { activeClasses: 1, paidSubscription: false } }, { status: 409, statusText: 'Conflict' });
    await settle();
    expect(text(dialog()!.querySelector('[data-blocker="classes"]'))).toContain('You have 1 active class.');
    expect(auth.logout).not.toHaveBeenCalled();
  });

  it('a server error says nothing changed, keeps the dialog open and does not sign out', async () => {
    await open(ALLOWED_STUDENT);
    await type('DELETE');
    confirmButton().click();
    http.expectOne(URL).flush({ success: false, code: 'ACCOUNT_DELETE_FAILED', message: 'internal' }, { status: 500, statusText: 'Server Error' });
    await settle();
    const alert = dialog()!.querySelector('#delete-account-error')!;
    expect(alert.getAttribute('role')).toBe('alert');
    expect(text(alert)).toBe('Your account could not be deleted. Nothing was changed. Please try again.');
    expect(dialog()!.querySelector('#delete-account-confirm')!.getAttribute('aria-describedby')).toBe('delete-account-error');
    expect(confirmButton().disabled).toBeFalse();
    expect(auth.logout).not.toHaveBeenCalled();
  });

  it('the account is already inactive (an earlier attempt whose answer was lost): signs out to the blocked notice', async () => {
    await open(ALLOWED_STUDENT);
    await type('DELETE');
    confirmButton().click();
    http.expectOne(URL).flush({ success: false, code: 'ACCOUNT_INACTIVE', message: 'This account is suspended or removed. Contact your administrator.' },
      { status: 403, statusText: 'Forbidden' });
    await settle();
    expect(auth.logout).toHaveBeenCalledTimes(1);
    expect(router.navigate).toHaveBeenCalledOnceWith(['/login'], { queryParams: { account: 'blocked' } });
  });

  it('the check fails: says so and offers Try again', async () => {
    await open('error');
    expect(text(dialog()!.querySelector('[role="alert"]'))).toBe('Your account could not be checked. Please try again.');
    const retry = [...dialog()!.querySelectorAll('button')].find(b => b.textContent!.trim() === 'Try again') as HTMLButtonElement;
    retry.click();
    fixture.detectChanges();
    http.expectOne(URL).flush({ success: true, data: ALLOWED_STUDENT });
    await settle();
    expect(dialog()!.querySelector('#delete-account-confirm')).not.toBeNull();
  });

  it('Cancel closes without a request and returns focus to the Delete Account button', async () => {
    await open(ALLOWED_STUDENT);
    const cancel = [...dialog()!.querySelectorAll('button')].find(b => b.textContent!.trim() === 'Cancel') as HTMLButtonElement;
    cancel.click();
    await settle();
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(root().querySelector('[data-delete-account]'));
  });
});
