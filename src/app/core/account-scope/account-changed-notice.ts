import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { AccountScope } from './account-scope';
import { UnsavedWorkRegistry } from '../app-update/unsaved-work';
import { UPDATE_ENVIRONMENT } from '../app-update/update-environment';

/**
 * Another tab signed in as another account, or signed out. This tab's data of the previous account is already gone (AccountScope), but
 * its page is still drawn: the notice says so and offers a reload. It never blocks the page, so typed input stays until the person
 * reloads; if a form holds unsaved input, Reload asks first (the same question as leaving the page).
 */
@Component({
  selector: 'app-account-changed-notice',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (scope.changedInOtherTab()) {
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

  reload(): void {
    if (this.unsavedWork.confirmLeave()) this.environment.reload();
  }
}
