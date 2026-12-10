import { Component, inject, input } from '@angular/core';
import { Router } from '@angular/router';
import { RecoveryPortalService } from '../../services/recovery-portal.service';

/**
 * "Back to my submissions" on a guest result page (essay or speaking) that was opened from the recovery portal list. Shown only for
 * such a submission (remembered in this tab, so it survives a refresh). The target is decided when it is used: the list while the
 * portal session is valid, otherwise /recover to ask for a new link.
 */
@Component({
  selector: 'app-back-to-submissions',
  standalone: true,
  template: `@if (shown()) {
    <a class="back-to-submissions" [href]="portal.backTarget()" (click)="go($event)" data-back-to-submissions>
      <span aria-hidden="true">←</span> Back to my submissions</a>
  }`,
  styles: [`
    :host { display: block; }
    .back-to-submissions { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; padding: 8px 4px; font-weight: 600;
      color: var(--color-primary-dark, #1f5f5f); text-decoration: underline; text-underline-offset: 3px; border-radius: 6px; }
    .back-to-submissions:hover { text-decoration-thickness: 2px; }
    .back-to-submissions:focus-visible { outline: 3px solid var(--color-primary, #2f7d7d); outline-offset: 2px; }
  `],
})
export class BackToSubmissions {
  readonly portal = inject(RecoveryPortalService);
  private readonly router = inject(Router);
  readonly submissionId = input('');

  shown(): boolean { return this.portal.openedFromPortal(this.submissionId()); }

  go(event: MouseEvent): void {
    // Let the browser handle a new tab or window; otherwise navigate in the app to the target as it is now.
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    void this.router.navigateByUrl(this.portal.backTarget());
  }
}
