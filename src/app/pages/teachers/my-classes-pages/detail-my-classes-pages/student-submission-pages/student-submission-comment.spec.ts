// The comment box on the essay page: what the teacher types is never lost without a question, never replaced by a marking update, and never
// shown (or reported as saved) for another student. The real page and its real Next button; the API answers are controlled here.
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpTestingController } from '@angular/common/http/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { StudentSubmissionPages } from './student-submission-pages';
import { FeedbackApiService } from '../../../../../api/feedback-api.service';
import { TeacherEvaluationApiService } from '../../../../../api/teacher-evaluation-api.service';
import { UnsavedWorkRegistry } from '../../../../../core/app-update/unsaved-work';
import { AlertService } from '../../../../../services/alert.service';
import { authenticatedUserProviders, httpTestingProviders, routedComponentProviders } from '../../../../../../testing/standalone-test-providers';

type Current = NonNullable<StudentSubmissionPages['currentSubmission']>;
interface Internals { refreshRetriedAnalysis(id: string): Promise<unknown>; refreshAssessmentResult(id: string): Promise<void>; applyCurrentSubmission(s: Current, url: boolean): Promise<void> }

describe('StudentSubmissionPages: the comment box', () => {
  let component: StudentSubmissionPages;
  let fixture: ComponentFixture<StudentSubmissionPages>;
  let api: FeedbackApiService;
  let unsaved: UnsavedWorkRegistry;
  let toast: jasmine.Spy, showError: jasmine.Spy;
  const KEY = 'teacher-comment';
  const page = () => component as unknown as Internals;
  const submission = (id: string) => ({ _id: id, ocrStatus: 'completed', student: { _id: `student-${id}`, displayName: id } }) as unknown as Current;
  const feedback = (id: string, teacherComments: string) => ({ submissionId: id, overallScore: 72, evaluationStatus: 'completed', detailedFeedbackStatus: 'completed',
    correctionStatus: 'completed', semanticStatus: 'completed', processingActive: false, automaticPollingAllowed: false, terminal: true, teacherComments });
  const answer = (id: string, teacherComments: string) => ({ submissionId: id, teacherComments, teacherCommentsUpdatedAt: '2026-12-01T10:00:00.000Z', teacherCommentsUpdatedBy: 't1' });
  const box = () => component.feedbackForm.controls['message'];
  const type = (text: string) => { box().setValue(text); };
  const deferred = <T>() => { let resolve!: (value: T) => void, reject!: (error: unknown) => void;
    const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
  const settle = async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); };
  let saved: Record<string, string>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [StudentSubmissionPages], providers: [
      ...routedComponentProviders({ classId: 'class-1', assignmentId: 'assignment-1', submissionId: 'A' }),
      ...httpTestingProviders, ...authenticatedUserProviders('teacher'),
      { provide: TeacherEvaluationApiService, useValue: { snapshot: async () => null, save: async () => { throw new Error('not used'); } } }] }).compileComponents();
    fixture = TestBed.createComponent(StudentSubmissionPages);
    component = fixture.componentInstance;
    api = TestBed.inject(FeedbackApiService);
    unsaved = TestBed.inject(UnsavedWorkRegistry);
    toast = spyOn(TestBed.inject(AlertService), 'showToast');
    showError = spyOn(TestBed.inject(AlertService), 'showError');
    saved = { A: 'Saved for A', B: 'Saved for B' };
    spyOn(api, 'getSubmissionFeedback').and.callFake((id: string) => Promise.resolve(feedback(id, saved[id])) as never);
    spyOn(page(), 'refreshAssessmentResult').and.resolveTo();
    component.submissions = [submission('A'), submission('B')];
    void page().applyCurrentSubmission(component.submissions[0], false);
    await settle();
  });
  afterEach(() => {
    fixture.destroy();
    expect(unsaved.has(KEY)).toBeFalse();
    TestBed.inject(HttpTestingController).match(() => true);
  });
  /** The real Next button's handler, as far as the new student's comment (the rest of the page keeps loading). */
  async function next() { component.isLoading = false; void component.onNextSubmission(); await settle(); }

  it('opens with the saved comment, and nothing is unsaved', () => {
    expect(box().value).toBe('Saved for A');
    expect(unsaved.has(KEY)).toBeFalse();
  });

  describe('unsaved text', () => {
    it('is registered while it differs from the saved comment (spaces around it and line endings do not count)', () => {
      type('Typed.');
      expect(unsaved.has(KEY)).toBeTrue();
      type('  Saved for A\n');
      expect(unsaved.has(KEY)).toBeFalse();
      type('');
      expect(unsaved.has(KEY)).toBeTrue();
      type('Saved for A');
      expect(unsaved.has(KEY)).toBeFalse();
    });
    it('an AI draft is unsaved until it is submitted', async () => {
      type('');
      spyOn(api, 'generateTeacherCommentDraft').and.resolveTo({ comment: 'AI draft.' });
      box().enable();
      await component.generateTeacherCommentDraft();
      expect(box().value).toBe('AI draft.');
      expect(unsaved.has(KEY)).toBeTrue();
    });
    it('Next asks first, in words about the comment: Cancel stays with the text, OK discards it and opens the next student', async () => {
      type('Typed.');
      const confirm = spyOn(window, 'confirm').and.returnValue(false);
      await next();
      expect(confirm).toHaveBeenCalledOnceWith('Your comment has changes that were not submitted. Leave and discard them?');
      expect(component.currentSubmission!._id).toBe('A');
      expect(box().value).toBe('Typed.');
      expect(unsaved.has(KEY)).toBeTrue();
      confirm.and.returnValue(true);
      await next();
      expect(component.currentSubmission!._id).toBe('B');
      expect(box().value).toBe('Saved for B');
      expect(unsaved.has(KEY)).toBeFalse();
    });
    it('is cleared by a successful submit, and kept by a failed one', async () => {
      type('Typed.');
      const save = spyOn(api, 'updateTeacherComments').and.rejectWith(new HttpErrorResponse({ status: 500 }));
      await component.submitFeedback();
      expect(box().value).toBe('Typed.');
      expect(unsaved.has(KEY)).toBeTrue();
      expect(toast).not.toHaveBeenCalled();
      save.and.resolveTo(answer('A', 'Typed.') as never);
      await component.submitFeedback();
      expect(unsaved.has(KEY)).toBeFalse();
      expect(component.isTeacherCommentSaving).toBeFalse();
    });
  });

  describe('a marking update', () => {
    it('never replaces unsaved text; a page without any gets the saved comment', async () => {
      type('Typed.');
      saved['A'] = 'Changed in another tab';
      await page().refreshRetriedAnalysis('A');
      expect(box().value).toBe('Typed.');
      expect(unsaved.has(KEY)).toBeTrue();
      type('Changed in another tab');                 // the same as what is saved now
      expect(unsaved.has(KEY)).toBeFalse();
      saved['A'] = 'Changed again';
      await page().refreshRetriedAnalysis('A');
      expect(box().value).toBe('Changed again');
    });
    it('keeps a box the teacher emptied', async () => {
      type('');
      await page().refreshRetriedAnalysis('A');
      expect(box().value).toBe('');
    });
  });

  describe('saving while the teacher goes on', () => {
    it('an answer for the student left behind changes nothing on the next one', async () => {
      const pending = deferred<never>();
      spyOn(api, 'updateTeacherComments').and.returnValue(pending.promise);
      spyOn(window, 'confirm').and.returnValue(true);
      type('For A only');
      const submitting = component.submitFeedback();
      expect(component.isTeacherCommentSaving).toBeTrue();
      await next();
      expect(component.isTeacherCommentSaving).toBeFalse();      // the next student's button is not busy
      type('Typing for B');
      const before = component.currentFeedback;
      pending.resolve(answer('A', 'For A only') as never);
      await submitting; await settle();
      expect(box().value).toBe('Typing for B');
      expect(component.currentFeedback).toBe(before);
      expect(toast).not.toHaveBeenCalled();
      expect(unsaved.has(KEY)).toBeTrue();
    });
    it('a failure for the student left behind is said about that student, and the next one stays as it is', async () => {
      const pending = deferred<never>();
      spyOn(api, 'updateTeacherComments').and.returnValue(pending.promise);
      spyOn(window, 'confirm').and.returnValue(true);
      type('For A only');
      const submitting = component.submitFeedback();
      await next();
      pending.reject(new HttpErrorResponse({ status: 500 }));
      await submitting; await settle();
      expect(showError).toHaveBeenCalledOnceWith('Comment not confirmed', 'We could not confirm the comment for the student you were on before. Go back to that student to check it.');
      expect(box().value).toBe('Saved for B');
    });
    it('an answer does not disturb a save that was started for the next student', async () => {
      const first = deferred<never>(), second = deferred<never>();
      spyOn(api, 'updateTeacherComments').and.returnValues(first.promise, second.promise);
      spyOn(window, 'confirm').and.returnValue(true);
      type('For A'); const a = component.submitFeedback();
      await next();
      type('For B'); const b = component.submitFeedback();
      first.resolve(answer('A', 'For A') as never); await a; await settle();
      expect(component.isTeacherCommentSaving).toBeTrue();
      expect(box().value).toBe('For B');
      second.resolve(answer('B', 'For B') as never); await b;
      expect(component.isTeacherCommentSaving).toBeFalse();
      expect(unsaved.has(KEY)).toBeFalse();
    });
    it('text typed while saving is kept, and is unsaved', async () => {
      const pending = deferred<never>();
      spyOn(api, 'updateTeacherComments').and.returnValue(pending.promise);
      type('First version');
      const submitting = component.submitFeedback();
      type('First version, and more');
      pending.resolve(answer('A', 'First version') as never);
      await submitting;
      expect(box().value).toBe('First version, and more');
      expect(unsaved.has(KEY)).toBeTrue();
    });
    it('an answer after the page was closed does nothing', async () => {
      const pending = deferred<never>();
      spyOn(api, 'updateTeacherComments').and.returnValue(pending.promise);
      type('Typed.');
      const submitting = component.submitFeedback();
      fixture.destroy();
      pending.reject(new HttpErrorResponse({ status: 500 }));
      await submitting;
      expect(showError).not.toHaveBeenCalled();
      expect(unsaved.has(KEY)).toBeFalse();
    });
  });
});
