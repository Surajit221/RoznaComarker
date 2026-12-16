import { DOCUMENT } from '@angular/common';
import { DestroyRef, Injectable, Injector, NgZone, inject } from '@angular/core';
import { Router } from '@angular/router';
import { AccountScope } from './account-scope';
import { UnsavedWorkRegistry } from '../app-update/unsaved-work';
import { AuthService } from '../../auth/auth.service';
import { decodeBackendJwt, isBackendJwtUsable } from '../../auth/backend-token.util';
import { readStorage, writeStorage } from '../../auth/safe-browser-storage';

/** expired: the time ran out or the token is no longer valid; changed: refused while still in its time (an admin changed the role or
 *  ended the sessions); blocked: the account is suspended or removed. */
export type SessionEndReason = 'expired' | 'changed' | 'blocked';
/** Where this tab was when its session ended, and whose session it was: only that account is brought back there (this tab only). */
export const SESSION_RETURN_KEY = 'session_return';
export const SIGN_IN_AGAIN_QUESTION = 'Signing in again leaves this page. What you typed here is not saved, so copy anything you need first. Continue?';
const MAX_TIMER_MS = 2_147_483_647;

function accountOf(token: string | null): string | null {
  const payload = decodeBackendJwt(token);
  const id = payload?.sub || payload?.id;
  return typeof id === 'string' && id ? id : null;
}

/**
 * Ends a session that is no longer valid, once: signs out through AuthService (so the one account reset runs), then sends the person to
 * the login page that says why. With unsaved input the page stays (typed text on screen) and the notice offers Sign in instead.
 * Triggers: the auth error interceptor (a refused call), the route guards (a page change after the expiry), one timer at the token's
 * expiry and a check when the tab is seen again. Every later trigger finds no account or no matching token and does nothing.
 */
@Injectable({ providedIn: 'root' })
export class SessionEnd {
  private readonly injector = inject(Injector);
  private readonly router = inject(Router);
  private readonly scope = inject(AccountScope);
  private readonly unsavedWork = inject(UnsavedWorkRegistry);
  private readonly zone = inject(NgZone);
  private readonly document = inject(DOCUMENT);
  private ending = false;
  private started = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly wake = () => { if (this.document.visibilityState !== 'hidden') this.zone.run(() => this.check()); };

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.stopTimer();
      this.document.defaultView?.removeEventListener('focus', this.wake);
      this.document.removeEventListener('visibilitychange', this.wake);
    });
  }

  /** Once, from the app shell: one timer for the current token (outside Angular), and a check whenever the tab is seen again. */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.zone.runOutsideAngular(() => {
      this.document.defaultView?.addEventListener('focus', this.wake);
      this.document.addEventListener('visibilitychange', this.wake);
    });
    this.scope.onReset(() => this.arm()); // another account (or none): its own expiry
    this.arm();
  }

  /** This tab has an account but its token ran out (or was dropped for running out): end the session. True when it did. */
  check(): boolean {
    if (this.ending || !this.scope.currentAccount() || isBackendJwtUsable(readStorage('backend_jwt'))) return false;
    this.end('expired');
    return true;
  }

  end(reason: SessionEndReason): void {
    if (this.ending) return;
    this.ending = true;
    const account = this.scope.currentAccount() ?? accountOf(readStorage('backend_jwt'));
    const url = this.router.url;
    const guarded = this.isGuarded();
    const keepPage = reason !== 'blocked' && this.unsavedWork.hasWork();
    if (reason !== 'blocked' && guarded) this.remember(account, url);
    void this.injector.get(AuthService).logout().catch(() => undefined).then(async () => {
      if (reason === 'blocked') await this.router.navigate(['/login'], { queryParams: { account: 'blocked' } });
      else if (keepPage) this.scope.ended.set({ reason, account });
      else if (guarded) await this.router.navigate(['/login'], { queryParams: { session: reason, redirect: url } });
    }).finally(() => { this.ending = false; });
  }

  /** The notice's Sign in: asks first when something typed would be lost, then opens the login page that says why. */
  async signIn(): Promise<void> {
    const ended = this.scope.ended();
    if (!this.unsavedWork.confirmLeave(SIGN_IN_AGAIN_QUESTION)) return;
    const url = this.router.url;
    if (this.isGuarded()) this.remember(ended?.account ?? null, url);
    this.scope.ended.set(null);
    await this.router.navigate(['/login'], { queryParams: { session: ended?.reason ?? 'expired', redirect: url } });
  }

  private remember(account: string | null, url: string): void {
    if (account) writeStorage(SESSION_RETURN_KEY, JSON.stringify({ account, url }), 'sessionStorage');
  }

  private isGuarded(): boolean {
    let route = this.router.routerState.snapshot.root; let guarded = false;
    while (route) {
      guarded ||= Boolean(route.routeConfig?.canActivate?.length || route.routeConfig?.canActivateChild?.length);
      if (!route.firstChild) break;
      route = route.firstChild;
    }
    return guarded;
  }

  private arm(): void {
    this.stopTimer();
    const exp = decodeBackendJwt(readStorage('backend_jwt'))?.exp;
    if (!this.started || typeof exp !== 'number' || !this.scope.currentAccount()) return;
    // One second after the expiry, so the token is certainly past it; a refreshed token of the same account is armed again.
    const delay = Math.min(Math.max(exp * 1000 - Date.now(), 0) + 1000, MAX_TIMER_MS);
    this.zone.runOutsideAngular(() => {
      this.timer = setTimeout(() => { this.timer = null; this.zone.run(() => { if (!this.check()) this.arm(); }); }, delay);
    });
  }

  private stopTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
