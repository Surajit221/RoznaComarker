import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router } from '@angular/router';
import { ChangeRole } from './change-role';
import { AuthService } from '../../../auth/auth.service';
import { environment } from '../../../../environments/environment';

// Client request: a person changes their own role between student and teacher. The dialog asks the server first, explains what
// happens, shows the counts and "contact an administrator" when refused, and signs out to the login page's notice on success.
describe('ChangeRole', () => {
  const URL = `${environment.apiUrl}/users/me/role-change`;
  const NONE = { ownedClasses: 0, joinedClasses: 0, submissions: 0, institutionRoles: 0, paidSubscription: false };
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
  const confirmButton = () => dialog()!.querySelector('[data-change-role-confirm]') as HTMLButtonElement;

  it('student to teacher: explains what happens, posts once (a second click is ignored) and signs out to the notice', async () => {
    await open({ allowed: true, role: 'student', to: 'teacher', blockers: NONE });
    const content = text(dialog());
    expect(text(dialog()!.querySelector('h2'))).toBe('Change your role to teacher?');
    expect(content).toContain('You keep the same account: the same email, sign-in and profile.');
    expect(content).toContain('starts on the free plan, as when signing up as a teacher');
    expect(content).toContain('You are signed out now and sign in again to continue as a teacher.');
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

  it('teacher to student: says teacher tools go away and the plan and credits are kept', async () => {
    await open({ allowed: true, role: 'teacher', to: 'student', blockers: NONE });
    expect(text(dialog())).toContain('Teacher tools are no longer available; your plan and credits are kept.');
    expect(confirmButton().textContent!.trim()).toBe('Change to student');
    (dialog()!.querySelector('.change-role-secondary') as HTMLButtonElement).click();
    await settle();
    expect(dialog()).toBeNull();
    http.expectNone(URL);
  });

  it('refused: shows each count and asks to contact an administrator, with no change button', async () => {
    await open({ allowed: false, role: 'student', to: 'teacher',
      blockers: { ownedClasses: 0, joinedClasses: 2, submissions: 1, institutionRoles: 1, paidSubscription: true } });
    const content = text(dialog());
    expect(text(dialog()!.querySelector('[data-blocker="joined"]'))).toBe('2 classes you joined (classes you left count too)');
    expect(text(dialog()!.querySelector('[data-blocker="submissions"]'))).toBe('1 submission');
    expect(text(dialog()!.querySelector('[data-blocker="institution"]'))).toBe('1 institution role');
    expect(text(dialog()!.querySelector('[data-blocker="subscription"]'))).toBe('a paid subscription that still renews');
    expect(dialog()!.querySelector('[data-blocker="owned"]')).toBeNull();
    expect(content).toContain('please contact an administrator');
    expect(text(dialog()!.querySelector('h2'))).toBe('Change your role');
    expect(dialog()!.querySelector('[data-change-role-confirm]')).toBeNull();
  });

  it('refused by the server after opening (data added meanwhile): switches to the counts', async () => {
    await open({ allowed: true, role: 'teacher', to: 'student', blockers: NONE });
    confirmButton().click();
    await settle();
    http.expectOne(URL).flush({ success: false, code: 'ROLE_CHANGE_BLOCKED', message: 'contact an administrator',
      blockers: { ...NONE, ownedClasses: 1 } }, { status: 409, statusText: 'Conflict' });
    await settle();
    expect(text(dialog()!.querySelector('[data-blocker="owned"]'))).toBe('1 class you created (archived classes count too)');
    expect(auth.logout).not.toHaveBeenCalled();
  });

  it('a server error keeps the dialog open with a retry; an admin account is told to use the Accounts tools', async () => {
    await open({ allowed: true, role: 'student', to: 'teacher', blockers: NONE });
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
    await open({ allowed: false, role: 'admin', to: null, blockers: NONE });
    expect(text(dialog()!.querySelector('[data-role-blocked]'))).toBe('Admin accounts cannot change their role here.');
  });

  it('the check fails: says so and offers to try again', async () => {
    await open('error');
    expect(text(dialog()!.querySelector('[role="alert"]'))).toBe('Your account could not be checked. Please try again.');
  });
});
