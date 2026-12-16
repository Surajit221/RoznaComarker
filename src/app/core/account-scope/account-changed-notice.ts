import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { AccountScope } from './account-scope';
import { UnsavedWorkRegistry } from '../app-update/unsaved-work';
import { UPDATE_ENVIRONMENT } from '../app-update/update-environment';
import { SessionEnd } from './session-end';
import { ACCOUNT_CHANGED_MESSAGE, SESSION_EXPIRED_MESSAGE } from '../../auth/auth-error.util';

/**
 * The session of this tab ended while something typed was on screen (SessionEnd): it says so and offers Sign in; the typed text stays
 * until the person agrees to leave.
 * Another tab signed in as another account, or signed out. This tab's data of the previous account is already gone (AccountScope), but
 * its page is still drawn: the notice says so and offers a reload. It never blocks the page, so typed input stays until the person
 * reloads; if a form holds unsaved input, Reload asks first (the same question as leaving the page).
 */
@Component({
  selector: 'app-account-changed-notice',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (scope.ended(); as ended) {
      <div role="alert" data-session-ended-notice
        class="fixed left-1/2 top-4 z-[10001] flex w-max max-w-[calc(100%-2rem)] -translate-x-1/2 flex-wrap items-center gap-3 rounded-lg bg-[#302e2e] px-4 py-3 text-sm text-white shadow-lg">
        <span>{{ ended.reason === 'changed' ? changedText : expiredText }}</span>
        <button type="button" data-session-sign-in class="min-h-[44px] rounded bg-white px-4 py-1 font-medium text-[#302e2e]" (click)="signIn()">Sign in</button>
      </div>
    } @else if (scope.changedInOtherTab()) {
      <div role="alert" data-account-changed-notice
        class="fixed left-1/2 top-4 z-[10001] flex w-max max-w-[calc(100%-2rem)] -translate-x-1/2 flex-wrap items-center gap-3 rounded-lg bg-[#302e2e] px-4 py-3 text-sm text-white shadow-lg">
        <span>The signed-in account changed in another tab. Reload this page to continue; anything you typed stays here until you reload.</span>
        <button type="button" class="min-h-[44px] rounded bg-white px-4 py-1 font-medium text-[#302e2e]" (click)="reload()">Reload</button>
      </div>
    }
  `,
})
export class AccountChangedNotice {
  protected readonly scope = inject(AccountScope);
  private readonly unsavedWork = inject(UnsavedWorkRegistry);
  private readonly environment = inject(UPDATE_ENVIRONMENT);
  private readonly sessionEnd = inject(SessionEnd);
  protected readonly expiredText = SESSION_EXPIRED_MESSAGE;
  protected readonly changedText = ACCOUNT_CHANGED_MESSAGE;

  /** The session ended with typed input on screen: asks first, then opens the login page. */
  signIn(): void { void this.sessionEnd.signIn(); }

  reload(): void {
    if (this.unsavedWork.confirmLeave()) this.environment.reload();
  }
}
