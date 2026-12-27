import { InjectionToken } from '@angular/core';

/**
 * Where a free result is shown. On /try (the default) it belongs to this browser: its photo comes with the browser's try key, and every lock
 * offers a free account to see the full result. In an account ("Your free try", kept-trial-page) it is the same result, kept: its photo comes from the
 * kept try, and the locks only say what this preview does not show (no account offer, no PDF, no "deleted after 7 days").
 */
export interface TrialViewMode {
  readonly kept: boolean;
  /** One page of the photo (a PDF: the picture of one page). Unset: this browser's own try (FreeTrialApi.photo). */
  photo?(page: number): Promise<Blob>;
}
export const TRIAL_VIEW_MODE = new InjectionToken<TrialViewMode>('TRIAL_VIEW_MODE', { factory: () => ({ kept: false }) });

/** What a lock says on /try (the client's wording, 2027-01). */
export const LOCK_REASON = 'Create a free account to see your full result';
/** What a lock says on a kept try's preview: the full result has those parts, once per account (kept-trial-full). */
export const KEPT_LOCK_REASON = 'Not part of this preview';
