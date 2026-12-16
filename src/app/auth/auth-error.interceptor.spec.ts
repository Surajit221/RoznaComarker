import { HttpErrorResponse, HttpHandler, HttpHeaders, HttpRequest } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { throwError } from 'rxjs';
import { environment } from '../../environments/environment';
import { AuthService } from './auth.service';
import { AuthErrorInterceptor } from './auth-error.interceptor';

describe('AuthErrorInterceptor backend boundary', () => {
  let interceptor: AuthErrorInterceptor;
  let logout: jasmine.Spy;
  let navigate: jasmine.Spy;
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('backend_jwt', 'current-token');
    logout = jasmine.createSpy().and.resolveTo();
    navigate = jasmine.createSpy().and.resolveTo(true);
    TestBed.configureTestingModule({ providers: [AuthErrorInterceptor,
      { provide: AuthService, useValue: { logout } },
      { provide: Router, useValue: { url: '/student/submission', navigate,
        routerState: { snapshot: { root: { routeConfig: { canActivate: [{}] } } } } } }
    ] });
    interceptor = TestBed.inject(AuthErrorInterceptor);
  });

  async function reject(url: string, status: number, code: string | null, token: string | null = 'current-token'): Promise<void> {
    const request = new HttpRequest('GET', url, { headers: token ? new HttpHeaders({ Authorization: `Bearer ${token}` }) : new HttpHeaders() });
    const response = new HttpErrorResponse({ status, error: code ? { code } : null, url });
    const handler: HttpHandler = { handle: () => throwError(() => response) };
    interceptor.intercept(request, handler).subscribe({ error: () => undefined });
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  }

  it('logs out once for AUTH_EXPIRED from a private file request', async () => {
    await reject(`${environment.backendUrl}/files/submissions/a.jpg`, 401, 'AUTH_EXPIRED');
    expect(logout).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith(['/login'], { queryParams: { session: 'expired', redirect: '/student/submission' } });
  });

  it('handles AUTH_INVALID from an API request', async () => {
    await reject(`${environment.backendUrl}/api/users/me`, 401, 'AUTH_INVALID');
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('a suspended or removed account (403 ACCOUNT_INACTIVE on the current session): signs out and opens the login page that says why', async () => {
    await reject(`${environment.backendUrl}/api/users/me`, 403, 'ACCOUNT_INACTIVE');
    expect(logout).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledOnceWith(['/login'], { queryParams: { account: 'blocked' } });
  });

  it('403 ACCOUNT_INACTIVE from the sign-in endpoint itself is left to the login page', async () => {
    await reject(`${environment.backendUrl}/api/auth/login`, 403, 'ACCOUNT_INACTIVE');
    expect(logout).not.toHaveBeenCalled();
  });

  it('ignores non-auth failures, external 401s, public assets, and AUTH_REQUIRED', async () => {
    for (const [url, status, code] of [
      [`${environment.backendUrl}/api/users/me`, 403, 'FORBIDDEN'],
      [`${environment.backendUrl}/api/users/me`, 404, 'NOT_FOUND'],
      [`${environment.backendUrl}/api/users/me`, 503, 'AUTH_UNAVAILABLE'],
      ['https://example.com/api/users/me', 401, 'AUTH_EXPIRED'],
      [`${environment.backendUrl}/uploads/avatars/a.jpg`, 401, 'AUTH_EXPIRED'],
      [`${environment.backendUrl}/api/auth/login`, 401, 'AUTH_INVALID'],
      [`${environment.backendUrl}/api/users/me`, 401, 'AUTH_REQUIRED']
    ] as const) await reject(url, status, code);
    expect(logout).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('prevents simultaneous invalid responses from creating a logout storm', async () => {
    const first = reject(`${environment.backendUrl}/files/submissions/a.jpg`, 401, 'AUTH_EXPIRED');
    const second = reject(`${environment.backendUrl}/api/users/me`, 401, 'AUTH_INVALID');
    await Promise.all([first, second]);
    expect(logout).toHaveBeenCalledTimes(1);
  });

  // Session expiry fix: only the two sign-in calls are left to the login page; the rest of /api/auth uses the session's own token.
  it('a session call under /api/auth (the live-notification token) refused with AUTH_EXPIRED signs out', async () => {
    await reject(`${environment.backendUrl}/api/auth/sse-token`, 401, 'AUTH_EXPIRED');
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('/api/auth/me refused with AUTH_INVALID signs out', async () => {
    await reject(`${environment.backendUrl}/api/auth/me`, 401, 'AUTH_INVALID');
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('AUTH_EXPIRED for a token still in its time (an admin changed the role or ended the sessions) says the account was changed', async () => {
    const token = 'e30.' + btoa(JSON.stringify({ sub: 'A', role: 'teacher', exp: Math.floor(Date.now() / 1000) + 3600 })) + '.sig';
    localStorage.setItem('backend_jwt', token);
    await reject(`${environment.backendUrl}/api/users/me`, 401, 'AUTH_EXPIRED', token);
    expect(logout).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledOnceWith(['/login'], { queryParams: { session: 'changed', redirect: '/student/submission' } });
  });

  describe('never signs out', () => {
    afterEach(() => { expect(logout).not.toHaveBeenCalled(); expect(navigate).not.toHaveBeenCalled(); });

    it('a 403 (a permission problem, not an ended session)', async () => {
      await reject(`${environment.backendUrl}/api/classes/c1`, 403, 'NOT_CLASS_MEMBER');
      await reject(`${environment.backendUrl}/api/classes/c1`, 403, 'FORBIDDEN');
    });

    it('a network error (status 0)', async () => {
      await reject(`${environment.backendUrl}/api/users/me`, 0, null);
    });

    it('a 503 (the sign-in check could not run)', async () => {
      await reject(`${environment.backendUrl}/api/users/me`, 503, 'AUTH_UNAVAILABLE');
    });

    it("another site's 401", async () => {
      await reject('https://example.com/api/users/me', 401, 'AUTH_INVALID');
    });

    it('a guest call (its own link token)', async () => {
      await reject(`${environment.backendUrl}/api/guest/submissions/s1`, 401, 'AUTH_EXPIRED');
    });

    it('a recovery portal call (its own session header), whatever it answers', async () => {
      await reject(`${environment.backendUrl}/api/recovery/assignments`, 410, 'RECOVERY_LINK_INVALID');
      await reject(`${environment.backendUrl}/api/recovery/assignments`, 401, 'AUTH_INVALID');
    });

    it('a wrong password: the sign-in exchange answers 401', async () => {
      await reject(`${environment.backendUrl}/api/auth/login`, 401, 'AUTH_INVALID');
      await reject(`${environment.backendUrl}/api/auth/login`, 401, 'AUTH_EXPIRED');
    });

    it('the sign-up email check answers 401', async () => {
      await reject(`${environment.backendUrl}/api/auth/signup-email-status`, 401, 'AUTH_REQUIRED', null);
      await reject(`${environment.backendUrl}/api/auth/signup-email-status`, 401, 'AUTH_INVALID');
    });

    it('a 401 with no token on a page shown without signing in (no account in this tab)', async () => {
      localStorage.removeItem('backend_jwt');
      await reject(`${environment.backendUrl}/api/plans/current`, 401, 'AUTH_REQUIRED', null);
    });
  });
});
