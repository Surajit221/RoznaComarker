import { Injectable, inject } from '@angular/core';
import { CanActivate, Router, RouterStateSnapshot, UrlTree } from '@angular/router';
import { decodeBackendJwt, readUsableBackendJwt } from './backend-token.util';
import { SessionEnd } from '../core/account-scope/session-end';

@Injectable({ providedIn: 'root' })
export class AdminGuard implements CanActivate {
  private readonly sessionEnd = inject(SessionEnd);
  constructor(private readonly router: Router) {}
  canActivate(_route: unknown, state: RouterStateSnapshot): boolean | UrlTree {
    const token = readUsableBackendJwt();
    if (!token && this.sessionEnd.check()) return false;
    if (!token) return this.router.createUrlTree(['/login'], { queryParams: { redirect: state.url } });
    return decodeBackendJwt(token)?.role === 'admin' ? true : this.router.createUrlTree(['/']);
  }
}
