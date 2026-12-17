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
  /** The session ended while this tab showed its pages (SessionEnd, or another tab dropped the expired token): the notice offers Sign in. */
  readonly ended = signal<{ reason: 'expired' | 'changed'; account: string | null } | null>(null);

  onReset(reset: () => void): void { this.resets.add(reset); }

  /** The account this tab's data belongs to (null: none). Unlike the stored token, it changes only through sync(). */
  currentAccount(): string | null { return this.owner; }

  /** Resets every registered service when the account differs from the one their data belongs to. */
  sync(options: { fromOtherTab?: boolean; expired?: boolean } = {}): void {
    const account = backendAccountId();
    if (account === this.owner) return;
    const previous = this.owner;
    this.owner = account;
    if (account) this.ended.set(null);
    for (const reset of this.resets) {
      try { reset(); } catch { /* one service must never keep the others holding the previous account's data */ }
    }
    // Another tab removed a token that had run out: the same session expired here too, so say that rather than "account changed".
    if (options.fromOtherTab && previous && options.expired && !account) this.ended.set({ reason: 'expired', account: previous });
    else if (options.fromOtherTab && previous) this.changedInOtherTab.set(true);
  }
}
