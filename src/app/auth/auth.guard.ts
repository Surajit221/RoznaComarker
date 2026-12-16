import { Injectable, inject } from '@angular/core';
import { CanActivate, ActivatedRouteSnapshot, RouterStateSnapshot, Router } from '@angular/router';
import { decodeBackendJwt, readUsableBackendJwt } from './backend-token.util';
import { SessionEnd } from '../core/account-scope/session-end';

@Injectable({ providedIn: 'root' })
export class AuthGuard implements CanActivate {
  private readonly router = inject(Router);
  private readonly sessionEnd = inject(SessionEnd);

  canActivate(route: ActivatedRouteSnapshot, state: RouterStateSnapshot): boolean {
    const token = readUsableBackendJwt();
    if (!token) {
      if (this.sessionEnd.check()) return false;
      this.router.navigate(['/login'], { queryParams: { returnUrl: state.url } });
      return false;
    }
    if (!decodeBackendJwt(token)?.role) {
      this.router.navigate(['/select-role']);
      return false;
    }
    return true;
  }
}
