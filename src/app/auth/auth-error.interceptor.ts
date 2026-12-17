import { Injectable, inject } from '@angular/core';
import { HttpErrorResponse, HttpEvent, HttpHandler, HttpInterceptor, HttpRequest } from '@angular/common/http';
import { Observable, catchError, throwError } from 'rxjs';
import { classifyBackendRequest } from './backend-request.util';
import { isBackendJwtUsable } from './backend-token.util';
import { QR_JOIN_AUTH_RECOVERY } from './qr-join-context';
import { readStorage } from './safe-browser-storage';
import { AccountScope } from '../core/account-scope/account-scope';
import { SessionEnd, SessionEndReason } from '../core/account-scope/session-end';

/** Calls whose refusal is not about this tab's session: the sign-in exchange and the sign-up email check (the login page explains
 *  those), and the recovery portal (its own session header). Guest calls are public and never carry the session. */
const NOT_THE_SESSION = ['/api/auth/login', '/api/auth/signup-email-status', '/api/recovery'];
const notTheSession = (pathname: string | null) =>
  !!pathname && NOT_THE_SESSION.some((root) => pathname === root || pathname.startsWith(`${root}/`));

/**
 * Why a refused call ends this tab's session, or null. With a token sent, only the one still stored counts (a later session replaced an
 * older one). With none sent, the stored token had run out and jwt.interceptor dropped it before the call (AUTH_REQUIRED): that ends
 * the session only when this tab had an account, so a page shown without signing in never signs anyone out.
 */
export function sessionEndReason(status: number, code: unknown, sent: string | null, stored: string | null, hadAccount: boolean): SessionEndReason | null {
  if (sent) {
    if (sent !== stored) return null;
    if (status === 403 && code === 'ACCOUNT_INACTIVE') return 'blocked';
    if (status === 401 && code === 'AUTH_EXPIRED') return isBackendJwtUsable(sent) ? 'changed' : 'expired';
    if (status === 401 && code === 'AUTH_INVALID') return 'expired';
    return null;
  }
  return status === 401 && code === 'AUTH_REQUIRED' && hadAccount && !isBackendJwtUsable(stored) ? 'expired' : null;
}

@Injectable()
export class AuthErrorInterceptor implements HttpInterceptor {
  private readonly scope = inject(AccountScope);
  private readonly sessionEnd = inject(SessionEnd);
  intercept(req: HttpRequest<unknown>, next: HttpHandler): Observable<HttpEvent<unknown>> {
    return next.handle(req).pipe(catchError((err: unknown) => {
      if (req.context.get(QR_JOIN_AUTH_RECOVERY) || !(err instanceof HttpErrorResponse)) return throwError(() => err);
      const backend = classifyBackendRequest(req.url);
      if (backend.access !== 'authenticated' || notTheSession(backend.pathname)) return throwError(() => err);
      const sent = req.headers.get('Authorization')?.replace(/^Bearer /, '') || null;
      const reason = sessionEndReason(err.status, err.error?.code, sent, readStorage('backend_jwt'), !!this.scope.currentAccount());
      if (reason) this.sessionEnd.end(reason);
      return throwError(() => err);
    }));
  }
}
