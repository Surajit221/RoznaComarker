// The comment box on the essay page: what the teacher types is never lost without a question, never replaced by a marking update, and never
// shown (or reported as saved) for another student. The real page and its real Next button; the API answers are controlled here.
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpTestingController } from '@angular/common/http/testing';
import { DatePipe } from '@angular/common';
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
  const AT = '2026-12-01T10:00:00.000Z';
  const statusOf = (text: string, patch: Record<string, unknown>) => ({ state: text ? 'submitted' : 'none', text, at: text ? AT : null, draftNumber: text ? 1 : null,
    currentDraftNumber: 1, revision: 4, onStudentPage: Boolean(text), ...patch });
  /** The status the server answers with the comment: undefined = the usual one, null = none (an older server). Nothing can be submitted without one. */
  let status: Record<string, unknown> | null | undefined;
  const feedback = (id: string, teacherComments: string, given = status) => ({ submissionId: id, overallScore: 72, evaluationStatus: 'completed', detailedFeedbackStatus: 'completed',
    correctionStatus: 'completed', semanticStatus: 'completed', processingActive: false, automaticPollingAllowed: false, terminal: true, teacherComments,
    ...(given === null ? {} : { teacherCommentStatus: given ?? statusOf(teacherComments, {}) }) });
  const answer = (id: string, teacherComments: string, patch: Record<string, unknown> = {}) => ({ submissionId: id, teacherComments, teacherCommentsUpdatedAt: AT,
    teacherCommentsUpdatedBy: 't1', teacherCommentStatus: statusOf(teacherComments, { revision: 5, ...patch }) }) as never;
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
    status = undefined;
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

  // "Submit Comment to Student": the status, when it can be used, and "Remove Comment from Student". The rendered page and its real buttons.
  describe('status and buttons', () => {
    const dom = () => fixture.nativeElement as HTMLElement;
    const one = (selector: string) => dom().querySelector<HTMLElement>(`.teacher-comments-editor ${selector}`);
    const words = (selector: string) => (one(selector)?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const submit = () => one('button')!;
    const remove = () => one('[data-comment-remove]');
    const disabled = (button: HTMLElement) => button.getAttribute('aria-disabled') === 'true';
    const date = () => new DatePipe('en-US').transform(AT, 'medium')!.replace(/\s+/g, ' ');
    const render = async () => { await settle(); fixture.changeDetectorRef.markForCheck(); fixture.detectChanges(); await settle(); };
    const click = async (element: HTMLElement) => { element.click(); await render(); await render(); };
    let save: jasmine.Spy;
    const sent = (call = save.calls.mostRecent()) => ({ text: call.args[1] as string, ...(call.args[2] as { revision: number; requestId: string }) });
    /** Opens A again with this comment and status. */
    async function open(text: string, given?: Record<string, unknown> | null) {
      saved['A'] = text; status = given;
      void page().applyCurrentSubmission(component.submissions[0], false);
      await render();
    }
    beforeEach(async () => { save = spyOn(api, 'updateTeacherComments'); await render(); });

    it('nothing submitted: "Not submitted", and Submit says why it cannot be used, also to a screen reader', async () => {
      await open('');
      expect(words('[data-submit-state]')).toBe('Not submitted');
      expect(disabled(submit())).toBeTrue();
      expect(submit().hasAttribute('disabled')).toBeFalse();                                // it can still be focused
      const reason = dom().querySelector(`#${submit().getAttribute('aria-describedby')}`)!;
      expect(reason.textContent!.trim()).toBe('Write a comment, or generate one, to submit it.');
      await click(submit());
      expect(save).not.toHaveBeenCalled();
      expect(remove()).toBeNull();
      expect(one('[data-submit-status]')!.getAttribute('role')).toBe('status');
    });
    it('typed text enables it; spaces alone do not', async () => {
      await open('');
      type('  \n '); await render();
      expect(disabled(submit())).toBeTrue();
      type('Typed.'); await render();
      expect(disabled(submit())).toBeFalse();
      expect(submit().hasAttribute('aria-describedby')).toBeFalse();
      expect(words('[data-submit-pending]')).toContain('Changes not submitted yet');
    });
    it('an AI draft enables it', async () => {
      await open('');
      spyOn(api, 'generateTeacherCommentDraft').and.resolveTo({ comment: 'AI draft.' });
      await component.generateTeacherCommentDraft(); await render();
      expect(disabled(submit())).toBeFalse();
      expect(words('[data-submit-pending]')).toContain('Changes not submitted yet');
    });
    it('submitted: the date and draft, disabled until something changes, and disabled again when it is changed back', async () => {
      expect(words('[data-submit-state]')).toBe(`✓ Submitted to student on ${date()} for draft 1`);
      expect(one('time')!.getAttribute('datetime')).toBe(AT);
      expect(disabled(submit())).toBeTrue();
      expect(words('[data-submit-reason]')).toBe('This comment is already submitted. Change it to submit again.');
      type('Saved for A, and more'); await render();
      expect(disabled(submit())).toBeFalse();
      expect(words('[data-submit-pending]')).toContain('Changes not submitted yet');
      expect(words('[data-submit-state]')).toContain('Submitted to student on');
      type(' Saved for A\r\n'); await render();
      expect(disabled(submit())).toBeTrue();
      expect(one('[data-submit-pending]')).toBeNull();
    });
    it('no draft number is shown when none was recorded', async () => {
      await open('Old.', statusOf('Old.', { draftNumber: null }));
      expect(words('[data-submit-state]')).toBe(`✓ Submitted to student on ${date()}`);
    });
    it('submitted, but the student\'s page is not showing it', async () => {
      await open('Text.', statusOf('Text.', { onStudentPage: false }));
      expect(words('[data-submit-state]')).toBe(`Submitted on ${date()} for draft 1. The student's page is not showing it yet.`);
    });
    it('an old comment without a date is available to the student and can be submitted unchanged', async () => {
      await open('Old.', statusOf('Old.', { state: 'undated', at: null, draftNumber: null, revision: 0 }));
      expect(words('[data-submit-state]')).toBe('✓ Available to student. Submission date not recorded.');
      expect(disabled(submit())).toBeFalse();
      expect(one('[data-submit-pending]')).toBeNull();
      save.and.resolveTo(answer('A', 'Old.', { revision: 1 }));
      await click(submit());
      expect(sent()).toEqual(jasmine.objectContaining({ text: 'Old.', revision: 0 }));
      expect(words('[data-submit-state]')).toContain('Submitted to student on');
      expect(disabled(submit())).toBeTrue();
    });
    it('an old comment without a date that the page is not showing is not called available', async () => {
      await open('Old.', statusOf('Old.', { state: 'undated', at: null, draftNumber: null, onStudentPage: false }));
      expect(words('[data-submit-state]')).toBe('Submission date not recorded. The student\'s page is not showing it yet.');
    });
    it('a comment saved empty says so, never that one was removed', async () => {
      await open('', statusOf('', { state: 'cleared', at: AT }));
      expect(words('[data-submit-state]')).toBe(`Last saved empty on ${date()}`);
      expect(disabled(submit())).toBeTrue();
      expect(remove()).toBeNull();
    });

    it('while loading: "Checking status…"; never "Not submitted", and Submit is off', async () => {
      const pending = deferred<never>();
      (api.getSubmissionFeedback as jasmine.Spy).and.returnValue(pending.promise);
      void page().applyCurrentSubmission(component.submissions[1], false); await render();
      expect(words('[data-submit-state]')).toBe('Checking status…');
      type('Typed.'); await render();
      expect(disabled(submit())).toBeTrue();
      await component.submitFeedback();
      expect(save).not.toHaveBeenCalled();
      pending.resolve(feedback('B', 'Saved for B') as never); await render();
      expect(words('[data-submit-state]')).toContain('Submitted to student on');
    });
    it('a failed load or a server without a status: "Status unavailable", and Submit is off', async () => {
      await open('Old server.', null);
      expect(words('[data-submit-state]')).toBe('Status unavailable');
      expect(box().value).toBe('Old server.');
      (api.getSubmissionFeedback as jasmine.Spy).and.rejectWith(new HttpErrorResponse({ status: 500 }));
      void page().applyCurrentSubmission(component.submissions[0], false); await render();
      component.teacherCommentState = 'error';                       // what the page sets once the rest of it has loaded
      component.feedbackForm.enable({ emitEvent: false });
      type('Typed.'); await render();
      expect(words('[data-submit-state]')).toBe('Status unavailable');
      expect(words('[data-submit-reason]')).toBe('The status could not be loaded, so nothing can be submitted. Reload the page to try again.');
      expect(disabled(submit())).toBeTrue();
      expect(one('[data-submit-pending]')).toBeNull();
      await click(submit());
      expect(save).not.toHaveBeenCalled();
    });

    it('submitting sends the revision and a request id, then shows the new status; a double click sends one request', async () => {
      const pending = deferred<never>();
      save.and.returnValue(pending.promise);
      type('New text'); await render();
      submit().click(); submit().click(); await render();
      expect(save).toHaveBeenCalledTimes(1);
      expect(save.calls.mostRecent().args[0]).toBe('A');
      expect(sent()).toEqual({ text: 'New text', revision: 4, requestId: jasmine.stringMatching(/^[A-Za-z0-9._:-]{1,64}$/) as never });
      expect(submit().textContent!.trim()).toBe('Saving…');
      expect(disabled(submit())).toBeTrue();
      pending.resolve(answer('A', 'New text', { at: '2026-12-01T12:00:00.000Z' }) as never); await render();
      expect(one('time')!.getAttribute('datetime')).toBe('2026-12-01T12:00:00.000Z');
      expect(one('[data-submit-pending]')).toBeNull();
      expect(disabled(submit())).toBeTrue();
      expect(component.currentFeedback!.teacherComments).toBe('New text');
      expect(toast).toHaveBeenCalledOnceWith('Teacher comment saved', 'success');
      save.and.resolveTo(answer('A', 'Newer', { revision: 6 }));
      type('Newer'); await render(); await click(submit());
      expect(sent().revision).toBe(5);
      expect(sent().requestId).not.toBe(sent(save.calls.first()).requestId);
    });
    it('text typed while saving is submitted from the version that was just saved', async () => {
      const pending = deferred<never>();
      save.and.returnValue(pending.promise);
      type('First'); await render(); submit().click();
      type('First, and more');
      pending.resolve(answer('A', 'First') as never); await render();
      expect(words('[data-submit-pending]')).toContain('Changes not submitted yet');
      save.and.resolveTo(answer('A', 'First, and more', { revision: 6 }));
      await click(submit());
      expect(sent()).toEqual(jasmine.objectContaining({ text: 'First, and more', revision: 5 }));
    });
    it('a refused submit shows the error and no new status; the text stays', async () => {
      await open('');
      type('Typed.'); await render();
      save.and.rejectWith(new HttpErrorResponse({ status: 429, error: { message: 'Too many saves' } }));
      await click(submit());
      expect(showError).toHaveBeenCalledOnceWith('Failed to save feedback', 'Too many saves');
      expect(words('[data-submit-state]')).toBe('Not submitted');
      expect(box().value).toBe('Typed.');
      expect(disabled(submit())).toBeFalse();
      expect(toast).not.toHaveBeenCalled();
    });
    it('a rubric save, which answers with a comment but no status, does not change the comment shown', async () => {
      const put = spyOn(api, 'upsertSubmissionFeedback').and.resolveTo(feedback('A', 'Other text', null) as never);
      await component.saveRubricOverrides(); await render();
      expect(put).toHaveBeenCalled();
      expect(box().value).toBe('Saved for A');
      expect(disabled(submit())).toBeTrue();
    });

    describe('a newer version on the server', () => {
      const conflict = (latest?: Record<string, unknown>) => new HttpErrorResponse({ status: 409,
        error: { code: 'TEACHER_COMMENTS_REVISION_CONFLICT', ...(latest ? { data: { teacherCommentStatus: latest } } : {}) } });
      it('keeps the typed text, shows the latest status, and the next submit is based on it', async () => {
        type('Mine'); await render();
        save.and.rejectWith(conflict(statusOf('Theirs', { revision: 9, at: '2026-12-02T08:00:00.000Z' })));
        await click(submit());
        expect(showError).toHaveBeenCalledTimes(1);
        expect(showError.calls.mostRecent().args[0]).toBe('The comment has changed');
        expect(box().value).toBe('Mine');
        expect(one('time')!.getAttribute('datetime')).toBe('2026-12-02T08:00:00.000Z');
        expect(words('[data-submit-pending]')).toContain('Changes not submitted yet');
        expect(toast).not.toHaveBeenCalled();
        const first = sent().requestId;
        save.and.resolveTo(answer('A', 'Mine', { revision: 10 }));
        await click(submit());
        expect(sent().revision).toBe(9);
        expect(sent().requestId).not.toBe(first);
      });
      it('a conflict without the status reads it again; if that fails it is unavailable', async () => {
        type('Mine'); await render();
        save.and.rejectWith(conflict());
        (api.getSubmissionFeedback as jasmine.Spy).and.rejectWith(new HttpErrorResponse({ status: 0 }));
        await click(submit());
        expect(words('[data-submit-state]')).toBe('Status unavailable');
        expect(box().value).toBe('Mine');
      });
      it('a request id used for another comment: the next try is a new request', async () => {
        type('Mine'); await render();
        save.and.rejectWith(new HttpErrorResponse({ status: 409, error: { code: 'TEACHER_COMMENTS_REQUEST_REUSED',
          data: { teacherCommentStatus: statusOf('Saved for A', {}) } } }));
        await click(submit());
        const first = sent().requestId;
        await click(submit());
        expect(sent().requestId).not.toBe(first);
        expect(box().value).toBe('Mine');
      });
      it('one that arrives with a marking update while there is unsaved text is not overwritten silently', async () => {
        type('Mine'); await render();
        saved['A'] = 'Theirs'; status = statusOf('Theirs', { revision: 9 });
        await page().refreshRetriedAnalysis('A'); await render();
        save.and.rejectWith(conflict(status));
        await click(submit());
        expect(sent().revision).toBe(4);              // what the text was based on, not the version that arrived since
      });
      it('a marking update that answers late never brings an older status back', async () => {
        save.and.resolveTo(answer('A', 'New text'));
        type('New text'); await render(); await click(submit());
        saved['A'] = 'Saved for A';                    // revision 4: read before the submit
        await page().refreshRetriedAnalysis('A'); await render();
        expect(box().value).toBe('New text');
        expect(disabled(submit())).toBeTrue();
      });
      it('a marking update shows when the student\'s page stops showing the comment, also when marking failed', async () => {
        (api.getSubmissionFeedback as jasmine.Spy).and.resolveTo({ ...feedback('A', 'Saved for A'), evaluationStatus: 'failed', overallScore: null,
          teacherCommentStatus: statusOf('Saved for A', { onStudentPage: false }) });
        await page().refreshRetriedAnalysis('A'); await render();
        expect(words('[data-submit-state]')).toContain('The student\'s page is not showing it yet.');
      });
    });

    describe('a lost answer', () => {
      const lost = new HttpErrorResponse({ status: 0 });
      const readFails = () => (api.getSubmissionFeedback as jasmine.Spy).and.rejectWith(lost);
      it('that was saved: the check finds it and shows it as submitted', async () => {
        type('New text'); await render();
        save.and.callFake(() => { saved['A'] = 'New text'; status = statusOf('New text', { revision: 5 }); return Promise.reject(lost); });
        await click(submit());
        expect(words('[data-submit-state]')).toContain('Submitted to student on');
        expect(one('[data-submit-pending]')).toBeNull();
        expect(toast).toHaveBeenCalledOnceWith('Teacher comment saved', 'success');
        expect(showError).not.toHaveBeenCalled();
      });
      for (const code of [0, 408, 500, 502, 504]) {
        it(`that was not saved (${code}): says so, keeps the text, and the next try is the same request`, async () => {
          await open('');
          type('New text'); await render();
          save.and.rejectWith(new HttpErrorResponse({ status: code }));
          await click(submit());
          expect(showError.calls.mostRecent().args[0]).toBe('We couldn\'t confirm this');
          expect(words('[data-submit-state]')).toBe('Not submitted');
          expect(box().value).toBe('New text');
          const first = sent();
          save.and.resolveTo(answer('A', 'New text'));
          await click(submit());
          expect(sent()).toEqual(first);
          expect(words('[data-submit-state]')).toContain('Submitted to student on');
        });
      }
      it('when the server cannot be checked: never "Not submitted"; the next try is the same request, other text is another one', async () => {
        await open('');
        type('New text'); await render();
        save.and.rejectWith(lost); readFails();
        await click(submit());
        expect(words('[data-submit-state]')).toBe('Status not confirmed');
        expect(words('[data-submit-pending]')).toContain('We couldn\'t confirm your last change. Try again.');
        expect(disabled(submit())).toBeFalse();
        const first = sent();
        await click(submit());
        expect(sent()).toEqual(first);
        save.and.rejectWith(new HttpErrorResponse({ status: 429 }));       // a refusal says nothing about the first try
        await click(submit());
        expect(sent()).toEqual(first);
        expect(words('[data-submit-state]')).toBe('Status not confirmed');
        type('Other text'); await render();
        await click(submit());
        expect(sent().requestId).not.toBe(first.requestId);
      });
      it('with an earlier submitted comment: its status stays, and Submit can be used even with the old text', async () => {
        type('New text'); await render();
        save.and.rejectWith(lost); readFails();
        await click(submit());
        expect(words('[data-submit-state]')).toContain('Submitted to student on');
        expect(words('[data-submit-pending]')).toContain('We couldn\'t confirm');
        type('Saved for A'); await render();
        expect(disabled(submit())).toBeFalse();
        // An update with the version from before says nothing; one with a newer version does.
        (api.getSubmissionFeedback as jasmine.Spy).and.callFake((id: string) => Promise.resolve(feedback(id, saved[id])) as never);
        await page().refreshRetriedAnalysis('A'); await render();
        expect(words('[data-submit-pending]')).toContain('We couldn\'t confirm');
        saved['A'] = 'New text'; status = statusOf('New text', { revision: 5 });
        await page().refreshRetriedAnalysis('A'); await render();
        expect(words('[data-submit-pending]')).not.toContain('confirm');
      });
      it('a retry answered after someone else\'s newer comment keeps the typed text and does not say it was saved', async () => {
        type('Mine'); await render();
        save.and.resolveTo(answer('A', 'Theirs', { revision: 7 }));
        await click(submit());
        expect(box().value).toBe('Mine');
        expect(toast).not.toHaveBeenCalled();
        expect(showError.calls.mostRecent().args[0]).toBe('The comment has changed');
      });
      it('the same text without a recorded date is not a submission', async () => {
        await open('Old.', statusOf('Old.', { state: 'undated', at: null, revision: 3 }));
        save.and.rejectWith(lost);
        status = statusOf('Old.', { state: 'undated', at: null, revision: 0 });
        await click(submit());
        expect(toast).not.toHaveBeenCalled();
        expect(words('[data-submit-state]')).toContain('Submission date not recorded.');
      });
      it('the check\'s answer is ignored after Next', async () => {
        const check = deferred<never>();
        spyOn(window, 'confirm').and.returnValue(true);
        type('For A'); await render();
        save.and.rejectWith(lost);
        (api.getSubmissionFeedback as jasmine.Spy).and.callFake((id: string) => (id === 'A' ? check.promise : Promise.resolve(feedback(id, saved[id]))) as never);
        await click(submit());
        await next(); await render();
        check.resolve(feedback('A', 'For A', statusOf('For A', { revision: 5 })) as never); await render();
        expect(box().value).toBe('Saved for B');
        expect(words('[data-submit-pending]')).toBe('');
        expect(toast).not.toHaveBeenCalled();
        expect(showError.calls.mostRecent().args[0]).toBe('Comment not confirmed');
      });
    });

    describe('Remove Comment from Student', () => {
      const ok = () => one('[data-confirm-ok]')!;
      const dialogOpen = () => one('dialog')?.hasAttribute('open') ?? false;
      it('asks first; Cancel changes nothing', async () => {
        expect(remove()!.textContent!.trim()).toBe('Remove Comment from Student');
        await click(remove()!);
        expect(dialogOpen()).toBeTrue();
        expect(save).not.toHaveBeenCalled();
        await click(one('[data-confirm-cancel]')!);
        expect(dialogOpen()).toBeFalse();
        expect(save).not.toHaveBeenCalled();
      });
      it('saves an empty text; then it is gone from the box, with the date, and the focus is in the box', async () => {
        save.and.resolveTo(answer('A', '', { state: 'cleared', at: AT }));
        remove()!.focus();
        await click(remove()!); await click(ok());
        await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve)));
        expect(sent()).toEqual(jasmine.objectContaining({ text: '', revision: 4 }));
        expect(box().value).toBe('');
        expect(words('[data-submit-state]')).toBe(`Last saved empty on ${date()}`);
        expect(remove()).toBeNull();
        expect(disabled(submit())).toBeTrue();
        expect(toast).toHaveBeenCalledOnceWith('Comment removed from student', 'success');
        expect(document.activeElement).toBe(one('textarea'));
      });
      it('keeps unsaved text in the box', async () => {
        type('Unsaved'); await render();
        save.and.resolveTo(answer('A', '', { state: 'cleared', at: AT }));
        await click(remove()!); await click(ok());
        expect(box().value).toBe('Unsaved');
        expect(words('[data-submit-pending]')).toContain('Changes not submitted yet');
        expect(disabled(submit())).toBeFalse();
      });
      it('an emptied box is no removal: Submit is off and points to it', async () => {
        type(''); await render();
        expect(disabled(submit())).toBeTrue();
        expect(words('[data-submit-reason]')).toBe('The box is empty. To take the comment back, use "Remove Comment from Student".');
      });
      it('removes only the version it asked about', async () => {
        await click(remove()!);
        saved['A'] = 'Theirs'; status = statusOf('Theirs', { revision: 9 });
        await page().refreshRetriedAnalysis('A'); await render();
        save.and.rejectWith(new HttpErrorResponse({ status: 409, error: { code: 'TEACHER_COMMENTS_REVISION_CONFLICT', data: { teacherCommentStatus: status } } }));
        await click(ok());
        expect(sent().revision).toBe(4);
        expect(box().value).toBe('Theirs');
        expect(words('[data-submit-state]')).toContain('Submitted to student on');
      });
      it('after a lost answer, the next try is the same request', async () => {
        save.and.rejectWith(new HttpErrorResponse({ status: 0 }));
        await click(remove()!); await click(ok());
        const first = sent();
        expect(words('[data-submit-state]')).toContain('Submitted to student on');
        save.and.resolveTo(answer('A', '', { state: 'cleared', at: AT }));
        await click(remove()!); await click(ok());
        expect(sent()).toEqual(first);
      });
      it('does nothing while a comment is being saved, and the question closes with the student', async () => {
        save.and.returnValue(deferred<never>().promise);
        type('New text'); await render(); submit().click(); await render();
        expect(disabled(remove()!)).toBeTrue();
        await click(remove()!);
        expect(dialogOpen()).toBeFalse();
        await open('Saved for A');
        await click(remove()!);
        expect(dialogOpen()).toBeTrue();
        void page().applyCurrentSubmission(component.submissions[1], false); await render();
        expect(dialogOpen()).toBeFalse();
        expect(save).toHaveBeenCalledTimes(1);
      });
    });

    it('Previous and Next: each student has their own status', async () => {
      saved['B'] = '';
      await next(); await render();
      expect(words('[data-submit-state]')).toBe('Not submitted');
      expect(remove()).toBeNull();
      component.isLoading = false; void component.onPrevSubmission(); await render();
      expect(words('[data-submit-state]')).toContain('Submitted to student on');
    });
  });
});
