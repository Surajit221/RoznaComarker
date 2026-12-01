import { ComponentFixture, TestBed, fakeAsync, flushMicrotasks } from '@angular/core/testing';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideHttpClient } from '@angular/common/http';
import { ActivatedRoute, Router, convertToParamMap, provideRouter, type ParamMap } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { TeacherSpeakingSubmissionPage } from './teacher-speaking-submission-page';
import { AuthService } from '../../../../../auth/auth.service';
import { WritingCorrectionsApiService } from '../../../../../api/writing-corrections-api.service';
import { GuestEmailEdit } from '../../../../../components/teacher/guest-email-edit/guest-email-edit';
import { SubmissionReviewHeader } from '../../../../../components/teacher/submission-review-header/submission-review-header';

// The speaking page uses the essay page's shared header: "Student Submissions", the action row (View All Submission, Back to class), the bar
// with Previous / the student / Next over the same list the essay page uses (same assignment, same order), and the assignment title with
// "Recording by <name> · date" as the heading of the recording card. Previous / Next and a choice in View All open that recording's page.
const API = 'http://localhost:5000/api';
const job = (id: string, over: Record<string, unknown> = {}) => ({ id, assignmentId: 'a1', studentId: 'u-' + id, studentName: 'Ana Lima', studentDisplayName: 'Ana Lima',
  studentEmail: 'ana@example.com', submissionMode: 'registered', status: 'submitted', submittedAt: '2026-11-01T10:00:00Z', isLate: false,
  recording: { status: 'ready', attempts: 1, lastErrorCode: null, durationSeconds: 64, sizeBytes: 1000, contentType: 'audio/mpeg', audioAvailable: true }, ...over });
const result = { submissionId: 's2', state: 'transcribing', reason: null, message: null, marksVisible: true, assessedText: null, fluency: null, fillers: [], result: null,
  corrections: [], errorCode: null, canRetryAssessment: false, offTopicCap: null };
// newest first, as GET /submissions/assignment/:id?view=cards answers; an essay card in the list is never stepped to
const CARDS = [{ _id: 's3', sourceKind: 'audio' }, { _id: 'e9' }, { _id: 's2', sourceKind: 'audio' }, { _id: 's1', sourceKind: 'audio' }];

describe('TeacherSpeakingSubmissionPage: the shared header, Previous / Next, View All', () => {
  let fixture: ComponentFixture<TeacherSpeakingSubmissionPage>;
  let http: HttpTestingController;
  let params: BehaviorSubject<ParamMap>;
  let navigate: jasmine.Spy;
  beforeEach(() => {
    params = new BehaviorSubject(convertToParamMap({ submissionId: 's2' }));
    const route = { paramMap: params.asObservable(), snapshot: { paramMap: convertToParamMap({ submissionId: 's2' }), queryParamMap: convertToParamMap({ classId: 'c1' }) } };
    TestBed.configureTestingModule({ imports: [TeacherSpeakingSubmissionPage], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
      { provide: ActivatedRoute, useValue: route }, { provide: AuthService, useValue: { getBackendJwt: () => null } },
      { provide: WritingCorrectionsApiService, useValue: { getLegend: () => Promise.resolve({ version: 'v', groups: [] }) } }] });
    navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    fixture = TestBed.createComponent(TeacherSpeakingSubmissionPage);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => fixture.destroy());
  const root = () => fixture.nativeElement as HTMLElement;
  const header = () => fixture.debugElement.query(el => el.componentInstance instanceof SubmissionReviewHeader)?.componentInstance as SubmissionReviewHeader | undefined;
  const bar = (label: string) => [...root().querySelectorAll<HTMLButtonElement>('.submission-navigation > button')].find(b => b.textContent!.trim() === label)!;
  function load(id: string, data = job(id), list: unknown[] | null = CARDS) {
    fixture.detectChanges();
    http.expectOne(`${API}/speaking/submissions/${id}`).flush({ success: true, data });
    flushMicrotasks();
    http.match(`${API}/assignments/teacher/a1`).forEach(r => r.flush({ success: true, data: { _id: 'a1', title: 'Describe your town' } }));
    if (list) http.expectOne(r => r.url === `${API}/submissions/assignment/a1` && r.params.get('view') === 'cards').flush({ success: true, data: list });
    http.match(`${API}/speaking/submissions/${id}/result`).forEach(r => r.flush({ success: true, data: { ...result, submissionId: id } }));
    flushMicrotasks();
    fixture.detectChanges();
    http.match(r => r.url.includes('/audio/submissions/')).forEach(r => r.flush(new Blob(['ID3'], { type: 'audio/mpeg' })));
  }

  it('"Student Submissions" in the shared header at every width; the assignment title and "Recording by" head the recording card', fakeAsync(() => {
    load('s2');
    expect(root().querySelector('h1')!.textContent!.trim()).toBe('Student Submissions');
    expect(root().querySelector('app-submission-review-header')).not.toBeNull();
    expect(root().querySelector('.submission-review-page')!.contains(root().querySelector('app-submission-review-header'))).toBeTrue();
    expect(root().querySelector('app-app-bar-back-button')).toBeNull();
    const heading = root().querySelector('[data-recording-heading]')!;
    expect(heading.querySelector('h2')!.textContent!.trim()).toBe('Describe your town');
    expect(heading.textContent!.replace(/\s+/g, ' ')).toContain('Recording by Ana Lima · Nov 1, 2026');
  }));

  it('the actions: View All Submission and Back to class (the essay page\'s styles)', fakeAsync(() => {
    load('s2');
    // Intentional change (F3): Student preview joins the row, in the essay page's order (before View All Submission).
    const actions = [...root().querySelectorAll('.submission-page-actions > *')].map(el => el.tagName.toLowerCase() === 'button'
      ? [el.textContent!.trim(), el.className] : [el.tagName.toLowerCase(), '']);
    expect(actions).toEqual([['app-speaking-student-preview', ''], ['View All Submission', 'btn-primary'], ['Back to class', 'btn-danger']]);
    expect(root().querySelector('app-speaking-student-preview [data-preview-open]')!.textContent!.trim()).toBe('Student preview');
    expect(root().querySelector('app-guest-recovery-link-action')).toBeNull();   // registered student: no recovery link
    (root().querySelector('.submission-page-actions > .btn-danger') as HTMLButtonElement).click();
    expect(navigate).toHaveBeenCalledWith(['/teacher/my-classes/detail', 'c1']);
  }));

  it('a guest: Send recovery link first (for this submission), then Student preview, View All Submission, Back to class', fakeAsync(() => {
    load('s2', job('s2', { submissionMode: 'guest', studentId: null, studentEmail: 'gia@example.com' }));
    http.match(r => r.url.includes('/recovery')).forEach(r => r.flush({ data: { available: true, emailMasked: 'g***@example.com' } }));
    flushMicrotasks(); fixture.detectChanges();
    const tags = [...root().querySelectorAll('.submission-page-actions > *')].map(el => el.tagName.toLowerCase() === 'button' ? el.textContent!.trim() : el.tagName.toLowerCase());
    expect(tags).toEqual(['app-guest-recovery-link-action', 'app-speaking-student-preview', 'View All Submission', 'Back to class']);
    const recovery = fixture.debugElement.query(el => el.name === 'app-guest-recovery-link-action');
    expect(recovery.componentInstance.submissionId()).toBe('s2');
  }));

  it('a registered student: the display name (else the email), no email line, the ID line', fakeAsync(() => {
    load('s2');
    expect(header()).toEqual(jasmine.objectContaining({ studentName: 'Ana Lima', showEmail: false, studentId: 'u-s2' }));
    fixture.destroy();
  }));
  // Changed on purpose (approved): an email address is never shown as the name; it moves to its own line.
  it('a registered student without a name: "Name not provided", the email on its own line, "Recording by Student"', fakeAsync(() => {
    load('s2', job('s2', { studentDisplayName: null, studentName: 'Student', teacherStudentName: null }));
    expect(header()).toEqual(jasmine.objectContaining({ studentName: 'Name not provided', nameMissing: true, showEmail: true, email: 'ana@example.com' }));
    expect(root().textContent).toContain('Recording by Student');
  }));
  it('the server\'s name is shown, in the bar and in "Recording by" (a teacher upload for a student without an account name)', fakeAsync(() => {
    load('s2', job('s2', { studentDisplayName: null, studentName: 'Student', teacherStudentName: 'Sam Lee' }));
    expect(header()).toEqual(jasmine.objectContaining({ studentName: 'Sam Lee', nameMissing: false, showEmail: false }));
    expect(root().textContent).toContain('Recording by Sam Lee');
  }));
  it('a server without the name yet: the display name it already sent, never an email address', fakeAsync(() => {
    load('s2', job('s2', { studentDisplayName: 'ana@example.com', studentName: 'ana@example.com' }));
    expect(header()!.studentName).toBe('Name not provided');
    expect(root().textContent).not.toContain('Recording by ana@example.com');
    fixture.destroy();
  }));
  // Changed on purpose (approved): a guest's name is shown; the email and ID lines stay as they were.
  it('a guest: the name, the email line, "ID:" with nothing after it', fakeAsync(() => {
    load('s2', job('s2', { submissionMode: 'guest', studentId: null, studentName: 'Gia Guest', studentDisplayName: 'Gia Guest', studentEmail: 'gia@example.com' }));
    expect(header()).toEqual(jasmine.objectContaining({ studentName: 'Gia Guest', nameMissing: false, showEmail: true, email: 'gia@example.com', studentId: '' }));
    // Intentional change (F5): Edit email sits between these lines; the lines themselves stay the essay page's.
    expect([...root().querySelectorAll('.submission-student-identity > p')].map(p => p.textContent!.trim())).toEqual(['Gia Guest', 'gia@example.com', 'ID:']);
    expect(root().textContent).toContain('Recording by Gia Guest');
  }));

  it('a guest: Edit email under the address; a change shows at once and reloads the recovery link; a late one of another recording is ignored', fakeAsync(() => {
    load('s2', job('s2', { submissionMode: 'guest', studentId: null, studentEmail: 'gia@example.com' }));
    const recovery = () => http.match(r => r.url.includes('/recovery-link'));
    expect(recovery().length).toBe(1);
    const edit = fixture.debugElement.query(el => el.componentInstance instanceof GuestEmailEdit).componentInstance as GuestEmailEdit;
    expect(root().querySelector('.submission-student-identity app-guest-email-edit')).not.toBeNull();
    expect([edit.submissionId(), edit.email()]).toEqual(['s2', 'gia@example.com']);
    edit.changed.emit({ submissionId: 's1', email: 'late@example.com' });
    fixture.detectChanges();
    expect(header()!.email).toBe('gia@example.com');
    expect(recovery().length).toBe(0);
    edit.changed.emit({ submissionId: 's2', email: 'fixed@example.com' });
    fixture.detectChanges();
    expect(header()!.email).toBe('fixed@example.com');
    expect(edit.email()).toBe('fixed@example.com');
    expect(recovery().length).toBe(1);
  }));
  it('a registered student: no Edit email', fakeAsync(() => {
    load('s2');
    expect(root().querySelector('app-guest-email-edit')).toBeNull();
  }));

  it('Previous / Next step through the recordings of this assignment in the essay page\'s order (newest first), never to an essay', fakeAsync(() => {
    load('s2');
    expect(bar('Previous').disabled).toBeFalse();
    expect(bar('Next').disabled).toBeFalse();
    bar('Next').click();
    expect(navigate).toHaveBeenCalledWith(['/teacher/my-classes/detail/speaking-submission', 's1'], { queryParams: { classId: 'c1' } });
    bar('Previous').click();
    expect(navigate).toHaveBeenCalledWith(['/teacher/my-classes/detail/speaking-submission', 's3'], { queryParams: { classId: 'c1' } });
  }));
  it('disabled at both ends', fakeAsync(() => {
    params.next(convertToParamMap({ submissionId: 's3' }));
    load('s3');
    expect(bar('Previous').disabled).toBeTrue();
    expect(bar('Next').disabled).toBeFalse();
    fixture.destroy();
  }));
  it('the last one: Next disabled', fakeAsync(() => {
    params.next(convertToParamMap({ submissionId: 's1' }));
    load('s1');
    expect(bar('Previous').disabled).toBeFalse();
    expect(bar('Next').disabled).toBeTrue();
  }));
  it('a list that could not be read: both disabled (the page still works)', fakeAsync(() => {
    fixture.detectChanges();
    http.expectOne(`${API}/speaking/submissions/s2`).flush({ success: true, data: job('s2') });
    flushMicrotasks();
    http.match(`${API}/assignments/teacher/a1`).forEach(r => r.flush({ success: true, data: { _id: 'a1', title: 'T' } }));
    http.expectOne(r => r.url === `${API}/submissions/assignment/a1`).flush({ message: 'x' }, { status: 500, statusText: 'Server Error' });
    http.match(`${API}/speaking/submissions/s2/result`).forEach(r => r.flush({ success: true, data: result }));
    flushMicrotasks(); fixture.detectChanges();
    expect(bar('Previous').disabled).toBeTrue();
    expect(bar('Next').disabled).toBeTrue();
    expect(root().querySelector('[role=alert]')).toBeNull();
  }));

  it('the route opening another recording reloads the page for it, and the list is not read again for the same assignment', fakeAsync(() => {
    load('s2');
    params.next(convertToParamMap({ submissionId: 's1' }));
    load('s1', job('s1', { studentName: 'Ben Ode', studentDisplayName: 'Ben Ode' }), null);
    http.expectNone(r => r.url === `${API}/submissions/assignment/a1`);
    expect(header()!.studentName).toBe('Ben Ode');
    expect(bar('Next').disabled).toBeTrue();
  }));
  it('a late answer for the recording left behind is ignored', fakeAsync(() => {
    fixture.detectChanges();
    const first = http.expectOne(`${API}/speaking/submissions/s2`);
    params.next(convertToParamMap({ submissionId: 's1' }));
    fixture.detectChanges();
    http.expectOne(`${API}/speaking/submissions/s1`).flush({ success: true, data: job('s1', { studentDisplayName: 'Ben Ode', studentName: 'Ben Ode' }) });
    flushMicrotasks();
    first.flush({ success: true, data: job('s2') });
    flushMicrotasks();
    http.match(() => true).forEach(r => r.flush({ success: true, data: r.request.url.includes('/result') ? result : r.request.url.includes('/assignment/') ? CARDS : { _id: 'a1', title: 'T' } }));
    flushMicrotasks(); fixture.detectChanges();
    expect(header()!.studentName).toBe('Ben Ode');
  }));

  it('View All Submission: the speaking list in a dialog; choosing a recording opens it here; choosing this one only closes it', fakeAsync(() => {
    load('s2');
    (root().querySelector('.submission-page-actions > .btn-primary') as HTMLButtonElement).click();
    fixture.detectChanges();
    const dialog = fixture.debugElement.query(el => el.name === 'app-dialog-view-submissions');
    expect(dialog.componentInstance.speaking).toBeTrue();
    expect(dialog.componentInstance.navigateOnSelect).toBeFalse();
    http.match(() => true).forEach(r => r.flush({ success: true, data: [] }));
    dialog.componentInstance.selected.emit('s2');
    fixture.detectChanges();
    expect(fixture.componentInstance.openSheetSubmission).toBeFalse();
    expect(navigate).not.toHaveBeenCalledWith(['/teacher/my-classes/detail/speaking-submission', 's2'], jasmine.anything());
    expect(fixture.debugElement.query(el => el.name === 'app-dialog-view-submissions')).toBeNull();   // closed: gone
    fixture.componentInstance.openSheetSubmission = true;
    fixture.detectChanges();
    http.match(() => true).forEach(r => r.flush({ success: true, data: [] }));
    fixture.debugElement.query(el => el.name === 'app-dialog-view-submissions').componentInstance.selected.emit('s3');
    expect(navigate).toHaveBeenCalledWith(['/teacher/my-classes/detail/speaking-submission', 's3'], { queryParams: { classId: 'c1' } });
    expect(fixture.componentInstance.openSheetSubmission).toBeFalse();
  }));
});
