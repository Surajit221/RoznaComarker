import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HTTP_INTERCEPTORS, HttpClient, provideHttpClient, withInterceptorsFromDi } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { NavigationEnd, Router, provideRouter } from '@angular/router';
import { Auth } from '@angular/fire/auth';
import { firstValueFrom } from 'rxjs';
import { App } from '../app';
import { JwtInterceptor } from './jwt.interceptor';
import { AuthErrorInterceptor } from './auth-error.interceptor';
import { AuthService } from './auth.service';
import { TeacherGuard } from './teacher.guard';
import { StudentGuard } from './student.guard';
import { AuthGuard } from './auth.guard';
import { AdminGuard } from './admin.guard';
import { PostAuthNavigationService } from './post-auth-navigation.service';
import { AccountScope } from '../core/account-scope/account-scope';
import { AccountChangedNotice } from '../core/account-scope/account-changed-notice';
import { SessionEnd } from '../core/account-scope/session-end';
import { UnsavedWorkRegistry } from '../core/app-update/unsaved-work';
import { UPDATE_ENVIRONMENT } from '../core/app-update/update-environment';
import { ChangeRole } from '../components/account/change-role/change-role';
import { DeleteAccount } from '../components/account/delete-account/delete-account';
import { environment } from '../../environments/environment';

// Client report: when the sign-in expired while a teacher or student page was open, API calls answered 401 and the page only showed
// errors; nobody was sent to sign in again. An ended session must end once (the account reset runs, one message, one trip to the login
// page), keep typed input on screen, and bring the same account (only) back to its page. Made-up accounts A and B only.
@Component({ template: '' }) class Blank {}

const API = environment.apiUrl;
const seconds = () => Math.floor(Date.now() / 1000);
const tokenFor = (account: string, role = 'teacher', exp = seconds() + 3600) =>
  'e30.' + btoa(JSON.stringify({ sub: account, id: account, role, exp, iat: seconds() - 60 })) + '.sig';
const expiredTokenFor = (account: string, role = 'teacher') => tokenFor(account, role, seconds() - 30);
const EXPIRED_TEXT = 'Your session has expired. Please sign in again.';
const CHANGED_TEXT = 'Your account was changed. Please sign in again.';
const SIGN_IN_QUESTION = 'Signing in again leaves this page. What you typed here is not saved, so copy anything you need first. Continue?';
const RECORD = 'session_return';
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((resolve) => setTimeout(resolve, 0)); };

describe('An expired or ended session', () => {
  let http: HttpTestingController;
  let router: Router;
  let signOut: jasmine.Spy;
  let resets: jasmine.Spy;
  let toLogin: string[];
  let notice: ComponentFixture<AccountChangedNotice>;

  async function open(url: string, token: string | null, imports: unknown[] = []) {
    sessionStorage.removeItem(RECORD); localStorage.removeItem(RECORD); localStorage.removeItem('post_login_redirect');
    if (token) localStorage.setItem('backend_jwt', token); else localStorage.removeItem('backend_jwt');
    signOut = jasmine.createSpy('firebase signOut').and.resolveTo();
    TestBed.configureTestingModule({ imports: [AccountChangedNotice, ...imports as never[]], providers: [
      provideRouter([
        { path: 'teacher/page', canActivate: [TeacherGuard], component: Blank },
        { path: 'teacher/other', canActivate: [TeacherGuard], component: Blank },
        { path: 'teacher/my-classes', canActivate: [TeacherGuard], component: Blank },
        { path: 'student/page', canActivate: [StudentGuard], component: Blank },
        { path: 'student/my-classes', canActivate: [StudentGuard], component: Blank },
        { path: 'any/page', canActivate: [AuthGuard], component: Blank },
        { path: 'any/other', canActivate: [AuthGuard], component: Blank },
        { path: 'admin/page', canActivate: [AdminGuard], component: Blank },
        { path: 'admin/other', canActivate: [AdminGuard], component: Blank },
        { path: 'pricing', component: Blank },
        { path: 'login', component: Blank },
      ]),
      provideHttpClient(withInterceptorsFromDi()), provideHttpClientTesting(),
      { provide: HTTP_INTERCEPTORS, useClass: JwtInterceptor, multi: true },
      { provide: HTTP_INTERCEPTORS, useClass: AuthErrorInterceptor, multi: true },
      { provide: Auth, useValue: { signOut, currentUser: null, authStateReady: jasmine.createSpy().and.resolveTo() } },
      { provide: UPDATE_ENVIRONMENT, useValue: { reload: jasmine.createSpy('reload') } },
    ] });
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(AuthService);
    resets = jasmine.createSpy('account reset');
    TestBed.inject(AccountScope).onReset(resets);
    router = TestBed.inject(Router);
    toLogin = [];
    router.events.subscribe((event) => { if (event instanceof NavigationEnd && event.urlAfterRedirects.startsWith('/login')) toLogin.push(event.urlAfterRedirects); });
    await router.navigateByUrl(url);
    notice = TestBed.createComponent(AccountChangedNotice);
    notice.detectChanges();
  }
  afterEach(() => {
    http.verify();
    for (const key of ['backend_jwt', 'post_login_redirect', RECORD]) localStorage.removeItem(key);
    sessionStorage.removeItem(RECORD);
    TestBed.inject(UnsavedWorkRegistry).clear('typed');
  });

  /** The time ran out while the page was open (the same account's token, now past its exp; no storage event in this tab). */
  const timeRunsOut = (account = 'A', role = 'teacher') => localStorage.setItem('backend_jwt', expiredTokenFor(account, role));
  function call(path = '/classes/mine'): Promise<unknown> {
    return firstValueFrom(TestBed.inject(HttpClient).get(`${API}${path}`)).catch((error: unknown) => error);
  }
  const refuse = (req: TestRequest, code: string, status = 401) => req.flush({ success: false, code }, { status, statusText: 'Refused' });
  const notices = () => { notice.detectChanges(); return [...(notice.nativeElement as HTMLElement).querySelectorAll('[data-session-ended-notice]')] as HTMLElement[]; };
  const record = () => JSON.parse(sessionStorage.getItem(RECORD) || 'null');

  describe('ends once and sends the person to sign in', () => {
    it('teacher page: the call that finds the expiry goes without a token (AUTH_REQUIRED), and the session ends', async () => {
      await open('/teacher/page', tokenFor('A'));
      timeRunsOut();
      void call();
      const req = http.expectOne(`${API}/classes/mine`);
      expect(req.request.headers.has('Authorization')).toBeFalse();
      refuse(req, 'AUTH_REQUIRED');
      await settle();
      expect(signOut).toHaveBeenCalledTimes(1);
      expect(resets).toHaveBeenCalledTimes(1);
      expect(router.url).toBe('/login?session=expired&redirect=%2Fteacher%2Fpage');
      expect(record()).toEqual({ account: 'A', url: '/teacher/page' });
      expect(localStorage.getItem(RECORD)).toBeNull(); // this tab only
      expect(localStorage.getItem('backend_jwt')).toBeNull();
    });

    it('student page: the same', async () => {
      await open('/student/page', tokenFor('S', 'student'));
      timeRunsOut('S', 'student');
      void call('/submissions/mine');
      refuse(http.expectOne(`${API}/submissions/mine`), 'AUTH_REQUIRED');
      await settle();
      expect(signOut).toHaveBeenCalledTimes(1);
      expect(router.url).toBe('/login?session=expired&redirect=%2Fstudent%2Fpage');
      expect(record()).toEqual({ account: 'S', url: '/student/page' });
    });

    it('20 calls failing together: exactly 1 sign-out, 1 account reset and 1 trip to the login page', async () => {
      await open('/teacher/page', tokenFor('A'));
      timeRunsOut();
      for (let i = 0; i < 20; i++) void call(`/classes/mine?n=${i}`);
      const requests = http.match(() => true);
      expect(requests.length).toBe(20);
      requests.forEach((req) => refuse(req, 'AUTH_REQUIRED'));
      await settle();
      expect(signOut).toHaveBeenCalledTimes(1);
      expect(resets).toHaveBeenCalledTimes(1);
      expect(toLogin).toEqual(['/login?session=expired&redirect=%2Fteacher%2Fpage']);
      expect(notices().length).toBe(0); // nothing typed: the login page says why, not a notice
    });

    it('20 calls refused with the session token itself (AUTH_EXPIRED): also exactly once', async () => {
      await open('/teacher/page', tokenFor('A', 'teacher', seconds() + 5));
      for (let i = 0; i < 20; i++) void call(`/classes/mine?n=${i}`);
      const requests = http.match(() => true);
      expect(requests.every((req) => req.request.headers.has('Authorization'))).toBeTrue();
      requests.forEach((req) => refuse(req, 'AUTH_EXPIRED'));
      await settle();
      expect(signOut).toHaveBeenCalledTimes(1);
      expect(resets).toHaveBeenCalledTimes(1);
      expect(toLogin.length).toBe(1);
    });

    it('an admin changed the role or ended the sessions (AUTH_EXPIRED for a token still in its time): "Your account was changed"', async () => {
      await open('/teacher/page', tokenFor('A'));
      void call();
      refuse(http.expectOne(`${API}/classes/mine`), 'AUTH_EXPIRED');
      await settle();
      expect(signOut).toHaveBeenCalledTimes(1);
      expect(router.url).toBe('/login?session=changed&redirect=%2Fteacher%2Fpage');
    });

    it('a page change after the expiry (no API call) also ends the session, and returns to the page the person was on', async () => {
      await open('/teacher/page', tokenFor('A'));
      timeRunsOut();
      await router.navigateByUrl('/teacher/other');
      await settle();
      expect(signOut).toHaveBeenCalledTimes(1);
      expect(router.url).toBe('/login?session=expired&redirect=%2Fteacher%2Fpage');
      expect(localStorage.getItem('post_login_redirect')).toBeNull();
    });

    it('the same on a student page change', async () => {
      await open('/student/page', tokenFor('S', 'student'));
      timeRunsOut('S', 'student');
      await router.navigateByUrl('/student/my-classes');
      await settle();
      expect(signOut).toHaveBeenCalledTimes(1);
      expect(router.url).toBe('/login?session=expired&redirect=%2Fstudent%2Fpage');
    });

    it('the same on a page that only needs a signed-in account (AuthGuard)', async () => {
      await open('/any/page', tokenFor('A'));
      timeRunsOut();
      await router.navigateByUrl('/any/other');
      await settle();
      expect(signOut).toHaveBeenCalledTimes(1);
      expect(router.url).toBe('/login?session=expired&redirect=%2Fany%2Fpage');
    });

    it('the same on an admin page change', async () => {
      await open('/admin/page', tokenFor('M', 'admin'));
      timeRunsOut('M', 'admin');
      await router.navigateByUrl('/admin/other');
      await settle();
      expect(signOut).toHaveBeenCalledTimes(1);
      expect(router.url).toBe('/login?session=expired&redirect=%2Fadmin%2Fpage');
    });
  });

  describe('with unsaved input', () => {
    async function expiredWhileTyping() {
      await open('/teacher/page', tokenFor('A'));
      TestBed.inject(UnsavedWorkRegistry).register('typed', 'You have an unsaved comment. Leave and discard it?');
      timeRunsOut();
      for (let i = 0; i < 20; i++) void call(`/classes/mine?n=${i}`);
      http.match(() => true).forEach((req) => refuse(req, 'AUTH_REQUIRED'));
      await settle();
    }

    it('signs out but stays on the page: one notice with Sign in, typed input kept', async () => {
      await expiredWhileTyping();
      expect(signOut).toHaveBeenCalledTimes(1);
      expect(resets).toHaveBeenCalledTimes(1);
      expect(router.url).toBe('/teacher/page');
      expect(toLogin).toEqual([]);
      expect(notices().length).toBe(1);
      expect(notices()[0].getAttribute('role')).toBe('alert');
      expect(notices()[0].textContent).toContain(EXPIRED_TEXT);
      expect(notices()[0].textContent).not.toContain('another tab');
      expect(TestBed.inject(UnsavedWorkRegistry).has('typed')).toBeTrue();
    });

    it('Sign in asks first with the approved words; No keeps the page and the input', async () => {
      await expiredWhileTyping();
      const confirm = spyOn(window, 'confirm').and.returnValue(false);
      (notices()[0].querySelector('[data-session-sign-in]') as HTMLButtonElement).click();
      await settle();
      expect(confirm).toHaveBeenCalledOnceWith(SIGN_IN_QUESTION);
      expect(router.url).toBe('/teacher/page');
      expect(TestBed.inject(UnsavedWorkRegistry).has('typed')).toBeTrue();
      expect(notices().length).toBe(1);
    });

    it('Sign in, then OK: goes to the login page once, and the same account can come back to this page', async () => {
      await expiredWhileTyping();
      const confirm = spyOn(window, 'confirm').and.returnValue(true);
      (notices()[0].querySelector('[data-session-sign-in]') as HTMLButtonElement).click();
      await settle();
      expect(confirm).toHaveBeenCalledTimes(1); // the page's own leave question is not asked a second time
      expect(toLogin).toEqual(['/login?session=expired&redirect=%2Fteacher%2Fpage']);
      expect(record()).toEqual({ account: 'A', url: '/teacher/page' });
      expect(notices().length).toBe(0);
    });

    it('an admin changed the role while something was typed: the notice says the account was changed', async () => {
      await open('/teacher/page', tokenFor('A'));
      TestBed.inject(UnsavedWorkRegistry).register('typed', 'You have an unsaved comment. Leave and discard it?');
      void call();
      refuse(http.expectOne(`${API}/classes/mine`), 'AUTH_EXPIRED');
      await settle();
      expect(router.url).toBe('/teacher/page');
      expect(notices().length).toBe(1);
      expect(notices()[0].textContent).toContain(CHANGED_TEXT);
    });

    it('the notice goes away once an account signs in again in this tab', async () => {
      await expiredWhileTyping();
      const done = TestBed.inject(AuthService).setMyRole('teacher');
      http.expectOne(`${API}/users/me/role`).flush({ success: true, token: tokenFor('A') });
      await done;
      expect(notices().length).toBe(0);
    });
  });

  describe('without any request (one timer, plus a check when the tab is seen again)', () => {
    afterEach(() => jasmine.clock().uninstall());

    it('the timer ends the session when the token runs out', async () => {
      await open('/teacher/page', tokenFor('A', 'teacher', seconds() + 5));
      jasmine.clock().install(); jasmine.clock().mockDate(new Date());
      TestBed.inject(SessionEnd).start();
      jasmine.clock().tick(4000);
      expect(signOut).not.toHaveBeenCalled();
      jasmine.clock().tick(3000);
      jasmine.clock().uninstall();
      await settle();
      expect(signOut).toHaveBeenCalledTimes(1);
      expect(router.url).toBe('/login?session=expired&redirect=%2Fteacher%2Fpage');
      http.expectNone(() => true);
    });

    it('the same account\'s refreshed token keeps the session (the timer looks again and waits for the new time)', async () => {
      await open('/teacher/page', tokenFor('A', 'teacher', seconds() + 5));
      jasmine.clock().install(); jasmine.clock().mockDate(new Date());
      TestBed.inject(SessionEnd).start();
      localStorage.setItem('backend_jwt', tokenFor('A', 'teacher', seconds() + 3600));
      jasmine.clock().tick(10_000);
      jasmine.clock().uninstall();
      await settle();
      expect(signOut).not.toHaveBeenCalled();
      expect(router.url).toBe('/teacher/page');
    });

    it('the tab gets focus after the expiry (a sleeping laptop): ends the session', async () => {
      await open('/teacher/page', tokenFor('A'));
      TestBed.inject(SessionEnd).start();
      timeRunsOut();
      window.dispatchEvent(new Event('focus'));
      await settle();
      expect(signOut).toHaveBeenCalledTimes(1);
      expect(router.url).toBe('/login?session=expired&redirect=%2Fteacher%2Fpage');
    });

    it('the tab becomes visible after the expiry: ends the session', async () => {
      await open('/teacher/page', tokenFor('A'));
      TestBed.inject(SessionEnd).start();
      spyOnProperty(document, 'visibilityState').and.returnValue('visible');
      timeRunsOut();
      document.dispatchEvent(new Event('visibilitychange'));
      await settle();
      expect(signOut).toHaveBeenCalledTimes(1);
    });
  });

  it('another tab dropped the expired token: this tab says the session expired (not "account changed") and stays put', async () => {
    await open('/teacher/page', tokenFor('A'));
    const old = expiredTokenFor('A');
    localStorage.removeItem('backend_jwt');
    window.dispatchEvent(new StorageEvent('storage', { key: 'backend_jwt', oldValue: old, newValue: null }));
    await settle();
    expect(notices().length).toBe(1);
    expect(notices()[0].textContent).toContain(EXPIRED_TEXT);
    expect((notice.nativeElement as HTMLElement).querySelector('[data-account-changed-notice]')).toBeNull();
    expect(router.url).toBe('/teacher/page');
  });

  describe('never signs out', () => {
    it('a page shown without signing in, with no account in this tab: a 401 with no token changes nothing', async () => {
      await open('/pricing', null);
      void call('/plans/current');
      refuse(http.expectOne(`${API}/plans/current`), 'AUTH_REQUIRED');
      await settle();
      expect(signOut).not.toHaveBeenCalled();
      expect(resets).not.toHaveBeenCalled();
      expect(router.url).toBe('/pricing');
      expect(notices().length).toBe(0);
    });

    it('self role change: the dialog\'s own sign-out wins; late 401s of the old token show no expired message', async () => {
      await open('/student/page', tokenFor('S', 'student'), [ChangeRole]);
      const dialog = TestBed.createComponent(ChangeRole); dialog.detectChanges();
      ((dialog.nativeElement as HTMLElement).querySelector('[data-change-role]') as HTMLButtonElement).click();
      http.expectOne(`${API}/users/me/role-change`).flush({ success: true,
        data: { allowed: true, role: 'student', to: 'teacher', blockers: { institutionRoles: 0, paidSubscription: false }, activeClasses: 0 } });
      await settle(); dialog.detectChanges();
      void call('/classes/mine');                                    // a page call still on its way with the old token
      (document.querySelector('[data-change-role-confirm]') as HTMLButtonElement).click();
      await settle();
      http.expectOne((req) => req.method === 'POST' && req.url === `${API}/users/me/role-change`).flush({ success: true, data: { role: 'teacher', signInAgain: true } });
      await settle();
      refuse(http.expectOne(`${API}/classes/mine`), 'AUTH_EXPIRED'); // the server already refuses the old token
      void call('/notifications');
      refuse(http.expectOne(`${API}/notifications`), 'AUTH_REQUIRED');
      await settle();
      expect(router.url).toBe('/login?account=role-changed');
      expect(toLogin).toEqual(['/login?account=role-changed']);
      expect(signOut).toHaveBeenCalledTimes(1);
      expect(notices().length).toBe(0);
      expect(TestBed.inject(SessionEnd).check()).toBeFalse();
    });

    it('self delete: the same, with the "deleted" notice', async () => {
      await open('/student/page', tokenFor('S', 'student'), [DeleteAccount]);
      const dialog = TestBed.createComponent(DeleteAccount); dialog.detectChanges();
      ((dialog.nativeElement as HTMLElement).querySelector('[data-delete-account]') as HTMLButtonElement).click();
      http.expectOne(`${API}/users/me/deletion`).flush({ success: true,
        data: { allowed: true, role: 'student', blockers: { activeClasses: 0, paidSubscription: false }, confirmWord: 'DELETE' } });
      await settle(); dialog.detectChanges();
      const input = document.querySelector('#delete-account-confirm') as HTMLInputElement;
      input.value = 'DELETE'; input.dispatchEvent(new Event('input'));
      await settle(); dialog.detectChanges();
      void call('/classes/mine');
      (document.querySelector('[data-delete-confirm]') as HTMLButtonElement).click();
      await settle();
      http.expectOne((req) => req.method === 'POST' && req.url === `${API}/users/me/deletion`).flush({ success: true, data: {} });
      await settle();
      refuse(http.expectOne(`${API}/classes/mine`), 'AUTH_INVALID');
      void call('/notifications');
      refuse(http.expectOne(`${API}/notifications`), 'AUTH_REQUIRED');
      await settle();
      expect(router.url).toBe('/login?account=deleted');
      expect(toLogin).toEqual(['/login?account=deleted']);
      expect(signOut).toHaveBeenCalledTimes(1);
      expect(notices().length).toBe(0);
    });
  });

  describe('after signing in again (the record is kept in this tab only)', () => {
    async function signIn(account: string, role: 'teacher' | 'student', returnUrl: string | null) {
      await open('/login', null);
      sessionStorage.setItem(RECORD, JSON.stringify({ account: 'A', url: '/teacher/page' }));
      localStorage.setItem('backend_jwt', tokenFor(account, role));
      const go = spyOn(router, 'navigateByUrl').and.resolveTo(true);
      await TestBed.inject(PostAuthNavigationService).navigate({ role }, returnUrl);
      return go;
    }

    it('the same account goes back to the page it was on', async () => {
      const go = await signIn('A', 'teacher', '/teacher/page');
      expect(go).toHaveBeenCalledOnceWith('/teacher/page', { replaceUrl: true });
      expect(sessionStorage.getItem(RECORD)).toBeNull();
    });

    it('the same account goes back even when the address lost the page (Google redirect)', async () => {
      const go = await signIn('A', 'teacher', null);
      expect(go).toHaveBeenCalledOnceWith('/teacher/page', { replaceUrl: true });
    });

    it('another account of the same role goes to its own start page, and the record is cleared', async () => {
      const go = await signIn('B', 'teacher', '/teacher/page');
      expect(go).toHaveBeenCalledOnceWith('/teacher/my-classes', { replaceUrl: true });
      expect(sessionStorage.getItem(RECORD)).toBeNull();
    });

    it('another account with no page in the address: its start page too', async () => {
      const go = await signIn('B', 'teacher', null);
      expect(go).toHaveBeenCalledOnceWith('/teacher/my-classes', { replaceUrl: true });
    });
  });
});

describe('App', () => {
  it('starts the session expiry watch once', () => {
    const start = spyOn(SessionEnd.prototype, 'start');
    TestBed.configureTestingModule({ imports: [App], providers: [provideRouter([])] });
    TestBed.createComponent(App);
    expect(start).toHaveBeenCalledTimes(1);
  });
});
