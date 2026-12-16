import { Injectable, signal } from '@angular/core';
import { backendAccountId } from '../../auth/backend-token.util';

/**
 * Whose data the root services of this tab hold. Signing out or in does not reload the app, so whatever a service loaded for one
 * account would otherwise still be shown to the next one. Each service with user data registers its reset() here; AuthService (and
 * only AuthService) calls sync() whenever the session may have changed: sign-out, a new session (sign-in, Google, sign-up, role
 * choice, QR), a cleared session, or another tab changing the stored token. A token refresh for the same account changes nothing.
 * Nothing is written to browser storage.
 */
@Injectable({ providedIn: 'root' })
export class AccountScope {
  private owner: string | null = backendAccountId();
  private readonly resets = new Set<() => void>();
  /** Another tab switched or ended the account while this tab showed the previous account's pages: the notice offers a reload. */
  readonly changedInOtherTab = signal(false);

  onReset(reset: () => void): void { this.resets.add(reset); }

  /** Resets every registered service when the account differs from the one their data belongs to. */
  sync(options: { fromOtherTab?: boolean } = {}): void {
    const account = backendAccountId();
    if (account === this.owner) return;
    const previous = this.owner;
    this.owner = account;
    for (const reset of this.resets) {
      try { reset(); } catch { /* one service must never keep the others holding the previous account's data */ }
    }
    if (options.fromOtherTab && previous) this.changedInOtherTab.set(true);
  }
}
