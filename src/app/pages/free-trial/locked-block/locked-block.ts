import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { rememberKeepIntent } from '../keep-intent';
import { KEPT_LOCK_REASON, LOCK_REASON, TRIAL_VIEW_MODE } from '../trial-view-mode';

/** The one sentence every lock says, visible and in each lock's screen-reader label (trial-view-mode.ts). */
export { LOCK_REASON };

/**
 * A part of the free result that is not part of the free try. The projected content is a FIXED placeholder (the same for every visitor,
 * never built from the visitor's text): it is blurred, hidden from screen readers and inert, so nothing in it can be focused, selected or
 * clicked. On top: what is locked, the reason and the way to a free account.
 */
@Component({
  selector: 'app-locked-block',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './locked-block.html',
  styleUrl: './locked-block.css',
})
export class LockedBlock {
  /** What is locked, in a few words ("Score", "+64 more words not marked in the free try"). */
  readonly label = input.required<string>();
  /** The reason and the "Create a free account" link; off for a small lock such as the locked words line. */
  readonly action = input(true);
  private readonly mode = inject(TRIAL_VIEW_MODE);
  /** A kept try (in an account) offers no account: its locks only say that the part was not in the free try. */
  readonly reason = this.mode.kept ? KEPT_LOCK_REASON : LOCK_REASON;
  readonly offer = computed(() => this.action() && !this.mode.kept);
  /** The sentence above the link says "to keep this result": the sign-in that follows keeps it (keep-intent.ts). */
  keepIntent(): void { rememberKeepIntent(); }
}
