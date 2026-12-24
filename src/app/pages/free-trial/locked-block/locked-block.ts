import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';

/**
 * The one sentence every lock says, visible and in each lock's screen-reader label (the client's wording, 2026-12). The Terms (tnc-page)
 * still say that a free try's result is not moved into an account: the two must agree before this is released.
 */
export const LOCK_REASON = 'Create an account to view the full feedback';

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
  /** What is locked, in a few words ("Score", "+64 more words locked"). */
  readonly label = input.required<string>();
  /** The reason and the "Create a free account" link; off for a small lock such as the locked words line. */
  readonly action = input(true);
  readonly reason = LOCK_REASON;
}
