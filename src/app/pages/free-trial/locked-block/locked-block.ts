import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';

/** The one sentence every lock says. Nothing here may say that an account unlocks THIS result: it does not (Terms: not moved into an account). */
export const LOCK_REASON = 'Not part of the free try';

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
