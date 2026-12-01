import type { SubmitStatusLine } from '../components/teacher/submit-status/submit-status';
import type { TeacherCommentStatus } from '../models/submission-feedback.model';

/** Whether two comments are the same for the student: spaces around them and line endings do not count (the server's rule). */
export function sameComment(a: unknown, b: unknown): boolean {
  const plain = (text: unknown) => String(text ?? '').replace(/\r\n?/g, '\n').trim();
  return plain(a) === plain(b);
}

/** unconfirmed: the last save's answer was lost and the server could not be checked, so "Not submitted" may be wrong. */
export function commentStatusLine({ status, loading, unconfirmed }:
  { status: TeacherCommentStatus | null; loading: boolean; unconfirmed: boolean }): SubmitStatusLine {
  if (!status) return { kind: 'unknown', before: loading ? 'Checking status…' : 'Status unavailable' };
  if (unconfirmed && !status.text) return { kind: 'unknown', before: 'Status not confirmed' };
  const draft = status.draftNumber ? ` for draft ${status.draftNumber}` : '';
  const hidden = 'The student\'s page is not showing it yet.';
  switch (status.state) {
    case 'submitted': return status.onStudentPage ? { kind: 'visible', before: 'Submitted to student on', at: status.at, after: draft }
      : { kind: 'hidden', before: 'Submitted on', at: status.at, after: `${draft}. ${hidden}` };
    case 'undated': return status.onStudentPage ? { kind: 'visible', before: 'Available to student. Submission date not recorded.' }
      : { kind: 'hidden', before: `Submission date not recorded. ${hidden}` };
    case 'cleared': return { kind: 'none', before: 'Last saved empty on', at: status.at };
    default: return { kind: 'none', before: 'Not submitted' };
  }
}

/** Why "Submit Comment to Student" cannot be used; '' when it can. */
export function commentSubmitBlocked({ status, loading, unconfirmed, text }:
  { status: TeacherCommentStatus | null; loading: boolean; unconfirmed: boolean; text: unknown }): string {
  if (!status) return loading ? 'Wait until the status has been checked.' : 'The status could not be loaded, so nothing can be submitted. Reload the page to try again.';
  if (sameComment(text, '')) {
    return status.text ? 'The box is empty. To take the comment back, use "Remove Comment from Student".' : 'Write a comment, or generate one, to submit it.';
  }
  return status.state === 'submitted' && !unconfirmed && sameComment(text, status.text) ? 'This comment is already submitted. Change it to submit again.' : '';
}
