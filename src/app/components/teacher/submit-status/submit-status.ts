import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** One sentence around an optional date. visible: the student can see it now; hidden: submitted, but not shown yet. */
export interface SubmitStatusLine {
  kind: 'none' | 'visible' | 'hidden' | 'unknown';
  before: string;
  at?: string | null;
  after?: string;
}

/**
 * The status beside a "Submit … to Student" button (teacher only): what the student has, what is not submitted yet, and why the button
 * cannot be used. Changes of the status are announced politely. The button points to the reason (`reasonId`) with aria-describedby.
 * In words, never by colour alone. Plain values, so a page may compute them in getters.
 */
@Component({
  selector: 'app-submit-status',
  imports: [DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './submit-status.html',
  styleUrl: './submit-status.css',
})
export class SubmitStatus {
  readonly kind = input<SubmitStatusLine['kind']>('unknown');
  readonly before = input('');
  readonly at = input<string | null | undefined>(null);
  readonly after = input<string | undefined>('');
  readonly pending = input('');
  readonly warnings = input<readonly string[]>([]);
  readonly reason = input('');
  readonly reasonId = input.required<string>();
}
