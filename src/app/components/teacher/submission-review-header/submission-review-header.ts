import { Component, EventEmitter, Input, Output, ViewEncapsulation } from '@angular/core';

/**
 * The top of a teacher's "Student Submissions" page, shared by the essay page and the speaking page: the title, the action buttons (projected,
 * so each page keeps its own buttons and handlers), and the bar with Previous, the student's name, email and ID line, and Next.
 * The markup and the rules are exactly the essay page's (moved here unchanged): display: contents, so it adds no box of its own.
 * Not encapsulated: the projected buttons carry the page's own style scope, so the rules are prefixed with this element's name instead.
 * Anything placed with the attribute [identity-extra] goes under the email line (the speaking and essay pages put the email edit there).
 */
@Component({
  selector: 'app-submission-review-header',
  templateUrl: './submission-review-header.html',
  styleUrl: './submission-review-header.css',
  encapsulation: ViewEncapsulation.None
})
export class SubmissionReviewHeader {
  /** The name line (utils/student-identity): the student's name, or "Name not provided" with nameMissing. */
  @Input() studentName = '';
  @Input() nameMissing = false;
  /** Whether the email line is shown (a guest; a registered student without a name), and its text. */
  @Input() showEmail = false;
  @Input() email: string | null | undefined = '';
  /** The text after "ID:" (the student's id; empty for a guest, as the essay page shows it). */
  @Input() studentId = '';
  @Input() canGoPrev = false;
  @Input() canGoNext = false;
  @Output() readonly previous = new EventEmitter<void>();
  @Output() readonly next = new EventEmitter<void>();
}
