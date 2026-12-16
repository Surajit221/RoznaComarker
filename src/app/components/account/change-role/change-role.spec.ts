import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router } from '@angular/router';
import { ChangeRole } from './change-role';
import { AuthService } from '../../../auth/auth.service';
import { environment } from '../../../../environments/environment';

// Client request: a person changes their own role between student and teacher. The dialog asks the server first, explains what
// happens (no promise about data), shows what to fix first when refused (a teacher with a renewing subscription or an institution role),
// and signs out to the login page's notice on success. Classes and submitted work no longer stop the change.
describe('ChangeRole', () => {
  const URL = `${environment.apiUrl}/users/me/role-change`;
  const NONE = { institutionRoles: 0, paidSubscription: false };
  let fixture: ComponentFixture<ChangeRole>;
  let http: HttpTestingController;
  let auth: jasmine.SpyObj<Pick<AuthService, 'logout'>>;
  let router: jasmine.SpyObj<Pick<Router, 'navigate'>>;

  beforeEach(async () => {
    auth = jasmine.createSpyObj('AuthService', ['logout']);
    auth.logout.and.resolveTo();
    router = jasmine.createSpyObj('Router', ['navigate']);
    router.navigate.and.resolveTo(true);
    await TestBed.configureTestingModule({
      imports: [ChangeRole],
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: AuthService, useValue: auth }, { provide: Router, useValue: router }]
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(ChangeRole);
    fixture.detectChanges();
  });
  afterEach(() => http.verify());

  const root = () => fixture.nativeElement as HTMLElement;
  const dialog = () => document.querySelector('[data-change-role-dialog]') as HTMLElement | null;
  const text = (el: Element | null) => (el?.textContent || '').replace(/\s+/g, ' ').trim();
  const settle = async () => { await fixture.whenStable(); fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges(); };
  async function open(answer: object | 'error') {
    (root().querySelector('[data-change-role]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const req = http.expectOne(URL);
    expect(req.request.method).toBe('GET');
    if (answer === 'error') req.flush({ success: false }, { status: 500, statusText: 'Server Error' });
    else req.flush({ success: true, data: answer });
    await settle();
  }
  /** The sentences of the dialog, without the heading and the buttons. */
  const sentences = () => [...dialog()!.querySelectorAll('p, li')].map(text);
  const confirmButton = () => dialog()!.querySelector('[data-change-role-confirm]') as HTMLButtonElement;

  it('student to teacher: explains what happens, posts once (a second click is ignored) and signs out to the notice', async () => {
    await open({ allowed: true, role: 'student', to: 'teacher', blockers: NONE, activeClasses: 0 });
    expect(text(dialog()!.querySelector('h2'))).toBe('Change your role to teacher?');
    expect(sentences()).toEqual([
      'You will see the teacher pages. Classes you joined and your submitted work are not shown while you are a teacher.',
      'You will be signed out. Sign in again to continue as a teacher.']);
    expect(dialog()!.closest('[role="dialog"]')!.getAttribute('aria-labelledby')).toBe('change-role-title');
    expect(confirmButton().textContent!.trim()).toBe('Change to teacher');
    confirmButton().click();
    await settle();
    confirmButton().click();                       // double click while the first request runs
    await settle();
    const post = http.expectOne(URL);
    expect(post.request.method).toBe('POST');
    expect(post.request.body.to).toBe('teacher');
    expect(post.request.body.requestId.length).toBeGreaterThanOrEqual(8);
    expect(Object.keys(post.request.body).sort()).toEqual(['requestId', 'to']);   // never a target account
    expect(confirmButton().textContent!.trim()).toBe('Changing…');
    expect(confirmButton().disabled).toBeTrue();
    post.flush({ success: true, data: { role: 'teacher', signInAgain: true } });
    await settle();
    expect(auth.logout).toHaveBeenCalledTimes(1);
    expect(router.navigate).toHaveBeenCalledOnceWith(['/login'], { queryParams: { account: 'role-changed' } });
  });

  it('teacher to student without active classes: says what cannot be used; nothing is sent when cancelled', async () => {
    await open({ allowed: true, role: 'teacher', to: 'student', blockers: NONE, activeClasses: 0 });
    expect(text(dialog()!.querySelector('h2'))).toBe('Change your role to student?');
    expect(sentences()).toEqual([
      'You will see the student pages. You cannot open your classes or use your plan and credits while you are a student.',
      'You will be signed out. Sign in again to continue as a student.']);
    expect(confirmButton().textContent!.trim()).toBe('Change to student');
    (dialog()!.querySelector('.change-role-secondary') as HTMLButtonElement).click();
    await settle();
    expect(dialog()).toBeNull();
    http.expectNone(URL);
  });

  it('teacher to student with active classes: also says that they will not accept new work or new students', async () => {
    await open({ allowed: true, role: 'teacher', to: 'student', blockers: NONE, activeClasses: 2 });
    expect(sentences()[0]).toBe('You will see the student pages. You cannot open your classes or use your plan and credits while you are a student. '
      + 'Your classes will not accept new work or new students.');
  });

  it('no promise about data: none of the removed sentences is shown, in either direction', async () => {
    for (const [role, to] of [['student', 'teacher'], ['teacher', 'student']]) {
      await open({ allowed: true, role, to, blockers: NONE, activeClasses: 1 });
      expect(text(dialog())).not.toMatch(/data|removed|deleted|kept|free plan|change back later|contact an administrator/i);
      (dialog()!.querySelector('.change-role-secondary') as HTMLButtonElement).click();
      await settle();
    }
  });

  it('refused: a renewing subscription and an institution role, each with how to fix it, and no change button', async () => {
    await open({ allowed: false, role: 'teacher', to: 'student', blockers: { institutionRoles: 1, paidSubscription: true }, activeClasses: 3 });
    expect(text(dialog()!.querySelector('h2'))).toBe('Change your role');
    expect(sentences()).toEqual(['You cannot change your role to student yet:',
      'Your paid subscription still renews. Turn off renewal first on the Account & Plan page.',
      'You have a role in an institution. Ask your institution administrator to remove you first.']);
    expect(dialog()!.querySelector('[data-change-role-confirm]')).toBeNull();
  });

  it('refused by the server after opening (renewal switched on meanwhile): switches to what to fix, and stays signed in', async () => {
    await open({ allowed: true, role: 'teacher', to: 'student', blockers: NONE, activeClasses: 0 });
    confirmButton().click();
    await settle();
    http.expectOne(URL).flush({ success: false, code: 'ROLE_CHANGE_BLOCKED', message: 'Turn off renewal first',
      blockers: { ...NONE, paidSubscription: true } }, { status: 409, statusText: 'Conflict' });
    await settle();
    expect(text(dialog()!.querySelector('[data-blocker="subscription"]'))).toContain('Turn off renewal first');
    expect(dialog()!.querySelector('[data-blocker="institution"]')).toBeNull();
    expect(auth.logout).not.toHaveBeenCalled();
  });

  it('a server error keeps the dialog open with a retry; an admin account is told to use the Accounts tools', async () => {
    await open({ allowed: true, role: 'student', to: 'teacher', blockers: NONE, activeClasses: 0 });
    confirmButton().click();
    await settle();
    http.expectOne(URL).flush({ success: false }, { status: 500, statusText: 'Server Error' });
    await settle();
    expect(text(dialog()!.querySelector('[role="alert"]'))).toBe('Your role could not be changed. Nothing was changed. Please try again.');
    expect(confirmButton().disabled).toBeFalse();
    expect(confirmButton().getAttribute('aria-describedby')).toBe('change-role-error');
    expect(auth.logout).not.toHaveBeenCalled();
    (dialog()!.querySelector('.change-role-secondary') as HTMLButtonElement).click();
    await settle();
    await open({ allowed: false, role: 'admin', to: null, blockers: NONE, activeClasses: 0 });
    expect(text(dialog()!.querySelector('[data-role-blocked]'))).toBe('Admin accounts cannot change their role here.');
  });

  it('the check fails: says so and offers to try again', async () => {
    await open('error');
    expect(text(dialog()!.querySelector('[role="alert"]'))).toBe('Your account could not be checked. Please try again.');
  });
});
