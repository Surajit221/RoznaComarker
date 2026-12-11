// Task 20: the teacher's retry after a failed correction stage retries the correction stage alone (no credit, no re-score, works under a
// teacher override); while it runs the score and an unsent comment are left alone; the corrections reload once when they arrive.
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { StudentSubmissionPages } from './student-submission-pages';
import { authenticatedUserProviders, httpTestingProviders, routedComponentProviders, verifyHttpRequestsAfterEach } from '../../../../../../testing/standalone-test-providers';
import { normalizeCanonicalResult } from '../../../../../utils/canonical-result-state.util';
import { CanonicalSubmissionResultCoordinator } from '../../../../../services/canonical-submission-result-coordinator.service';
import { AlertService } from '../../../../../services/alert.service';

/** The private members these tests drive. */
interface PageInternals {
  submissionApi: { retryCorrectionStage(id: string): Promise<void>; regenerateCanonicalCorrections(id: string): Promise<void>; retryCanonicalEvaluation(id: string): Promise<void> };
  feedbackApi: { getSubmissionFeedback(id: string): Promise<unknown> };
  refreshRetriedAnalysis(id: string, sequence?: number): Promise<unknown>;
  refreshAssessmentResult(id: string, sequence?: number): Promise<void>;
}
type Page = PageInternals;

describe('StudentSubmissionPages: correction-stage retry (Task 20)', () => {
  afterEach(verifyHttpRequestsAfterEach);
  let component: StudentSubmissionPages;
  let fixture: ComponentFixture<StudentSubmissionPages>;
  const failed = { submissionId: 'submission-1', overallScore: 72, evaluationStatus: 'completed', detailedFeedbackStatus: 'completed',
    correctionStatus: 'partial', semanticStatus: 'failed', processingActive: false, automaticPollingAllowed: false, terminal: true,
    manualRetryAllowed: true, teacherComments: 'Saved comment' };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [StudentSubmissionPages], providers: [
        ...routedComponentProviders({ classId: 'class-1', assignmentId: 'assignment-1', submissionId: 'submission-1' }),
        ...httpTestingProviders, ...authenticatedUserProviders('teacher')
      ]
    }).compileComponents();
    fixture = TestBed.createComponent(StudentSubmissionPages);
    component = fixture.componentInstance;
    fixture.detectChanges();
    component.currentSubmission = { _id: 'submission-1', ocrStatus: 'completed' } as unknown as NonNullable<typeof component.currentSubmission>;
  });

  it('retry after a failed correction stage calls the correction-only endpoint, never the full regenerate, even under a teacher override', async () => {
    const api = (component as unknown as Page).submissionApi;
    const only = spyOn(api, 'retryCorrectionStage').and.resolveTo();
    const regenerate = spyOn(api, 'regenerateCanonicalCorrections').and.resolveTo();
    const evaluationOnly = spyOn(api, 'retryCanonicalEvaluation').and.resolveTo();
    const start = spyOn(TestBed.inject(CanonicalSubmissionResultCoordinator), 'start');
    component.currentFeedback = { overriddenByTeacher: true, overallScore: 72 } as unknown as NonNullable<typeof component.currentFeedback>;
    component.canonicalResultState = normalizeCanonicalResult({ ...failed, correctionRetryAllowed: true, teacherOverride: true });
    await component.reEvaluateCurrentSubmission();
    expect(only).toHaveBeenCalledOnceWith('submission-1');
    expect(regenerate).not.toHaveBeenCalled(); expect(evaluationOnly).not.toHaveBeenCalled();
    expect(component.canonicalResultState?.correctionRetryActive).toBeTrue();
    expect(component.canonicalResultState?.score).toBe(72);
    expect(start).toHaveBeenCalledTimes(1);
    expect(component.correctionRetryNotice).toContain('score does not change');
  });

  it('without the correction-only retry the existing full retry is unchanged', async () => {
    const api = (component as unknown as Page).submissionApi;
    const only = spyOn(api, 'retryCorrectionStage').and.resolveTo();
    const regenerate = spyOn(api, 'regenerateCanonicalCorrections').and.resolveTo();
    spyOn(TestBed.inject(CanonicalSubmissionResultCoordinator), 'start');
    component.canonicalResultState = normalizeCanonicalResult({ ...failed, correctionRetryAllowed: false });
    await component.reEvaluateCurrentSubmission();
    expect(only).not.toHaveBeenCalled();
    expect(regenerate).toHaveBeenCalledTimes(1);
  });

  describe('Re-evaluate when a full re-analysis is required (FULL_REANALYSIS_REQUIRED)', () => {
    const current = { submissionId: 'submission-1', overallScore: 72, evaluationStatus: 'stale', detailedFeedbackStatus: 'completed',
      correctionStatus: 'completed', semanticStatus: 'completed', processingActive: false, automaticPollingAllowed: false, terminal: true,
      manualRetryAllowed: true };
    const required = { status: 409, error: { success: false, code: 'FULL_REANALYSIS_REQUIRED', data: { reason: 'settings' },
      message: 'The AI grading settings changed after this essay was marked, so its corrections must be made again. A full re-analysis uses 1 Assessment Credit, and its error marks may change.' } };
    let alert: AlertService;

    beforeEach(() => {
      alert = (component as unknown as { alert: AlertService }).alert;
      spyOn(alert, 'showToast'); spyOn(alert, 'showError');
      component.canonicalResultState = normalizeCanonicalResult(current);
    });

    it('a plain re-score says the error marks stay the same', async () => {
      const api = (component as unknown as Page).submissionApi;
      const evaluationOnly = spyOn(api, 'retryCanonicalEvaluation').and.resolveTo();
      const regenerate = spyOn(api, 'regenerateCanonicalCorrections').and.resolveTo();
      spyOn(TestBed.inject(CanonicalSubmissionResultCoordinator), 'start');
      await component.reEvaluateCurrentSubmission();
      expect(evaluationOnly).toHaveBeenCalledOnceWith('submission-1');
      expect(regenerate).not.toHaveBeenCalled();
      expect(alert.showToast).toHaveBeenCalledOnceWith('Re-scoring started. Error marks stay the same.', 'success');
    });

    it('asks first, with the credit and error-mark warning, then starts the full re-analysis', async () => {
      const api = (component as unknown as Page).submissionApi;
      spyOn(api, 'retryCanonicalEvaluation').and.rejectWith(required);
      const regenerate = spyOn(api, 'regenerateCanonicalCorrections').and.resolveTo();
      const confirm = spyOn(alert, 'showConfirm').and.resolveTo(true);
      const start = spyOn(TestBed.inject(CanonicalSubmissionResultCoordinator), 'start');
      await component.reEvaluateCurrentSubmission();
      expect(confirm).toHaveBeenCalledOnceWith('Full re-analysis needed', required.error.message, 'Start full re-analysis', 'Cancel');
      expect(regenerate).toHaveBeenCalledOnceWith('submission-1');
      expect(start).toHaveBeenCalledTimes(1);
      expect(component.canonicalResultState?.correctionStatus).toBe('processing');
      expect(alert.showToast).toHaveBeenCalledOnceWith('Full re-analysis started. Error marks may change.', 'success');
      expect(alert.showError).not.toHaveBeenCalled();
    });

    it('cancelling starts nothing and shows no success or error', async () => {
      const api = (component as unknown as Page).submissionApi;
      spyOn(api, 'retryCanonicalEvaluation').and.rejectWith(required);
      const regenerate = spyOn(api, 'regenerateCanonicalCorrections').and.resolveTo();
      spyOn(alert, 'showConfirm').and.resolveTo(false);
      await component.reEvaluateCurrentSubmission();
      expect(regenerate).not.toHaveBeenCalled();
      expect(alert.showToast).not.toHaveBeenCalled();
      expect(alert.showError).not.toHaveBeenCalled();
      expect(component.isRetryingAnalysis).toBeFalse();
    });

    it('other refusals are still shown as errors, without a full re-analysis', async () => {
      const api = (component as unknown as Page).submissionApi;
      spyOn(api, 'retryCanonicalEvaluation').and.rejectWith({ status: 409, error: { message: 'Teacher-overridden evaluations cannot be re-evaluated' } });
      const regenerate = spyOn(api, 'regenerateCanonicalCorrections').and.resolveTo();
      await component.reEvaluateCurrentSubmission();
      expect(regenerate).not.toHaveBeenCalled();
      expect(alert.showError).toHaveBeenCalledOnceWith('Re-evaluation failed', 'Teacher-overridden evaluations cannot be re-evaluated');
    });
  });

  it("Task 22: one message for a failed correction stage, and the draft's own date", () => {
    component.canonicalResultState = normalizeCanonicalResult({ ...failed, correctionRetryAllowed: true, statisticsCompleteness: 'language_only' });
    expect(component.partialStatisticsMessage).toBeNull();
    expect(component.correctionRetryNotice).toContain('could not be prepared');
    component.currentSubmission = { _id: 'submission-2', submittedAt: '2026-11-05T10:00:00.000Z',
      assignment: { _id: 'assignment-1', createdAt: '2026-11-01T10:00:00.000Z' } } as unknown as NonNullable<typeof component.currentSubmission>;
    expect(component.submissionDateText).toBe(new Date('2026-11-05T10:00:00.000Z').toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }));
  });

  it('while the corrections are retried an unsent comment is kept; the corrections reload once when they arrive', async () => {
    const page = component as unknown as Page;
    const reload = spyOn(page, 'refreshAssessmentResult').and.resolveTo();
    const feedback = spyOn(page.feedbackApi, 'getSubmissionFeedback');
    component.feedbackForm.patchValue({ message: 'Unsent teacher comment' });
    feedback.and.resolveTo({ ...failed, terminal: false, processingActive: true, automaticPollingAllowed: true, correctionRetryActive: true });
    await page.refreshRetriedAnalysis('submission-1');
    await page.refreshRetriedAnalysis('submission-1');
    expect(reload).not.toHaveBeenCalled();
    expect(component.feedbackForm.value.message).toBe('Unsent teacher comment');
    feedback.and.resolveTo({ ...failed, correctionStatus: 'completed', semanticStatus: 'completed', manualRetryAllowed: false });
    await page.refreshRetriedAnalysis('submission-1');
    expect(reload).toHaveBeenCalledTimes(1);
    expect(component.feedbackForm.value.message).toBe('Unsent teacher comment');
    expect(component.correctionRetryNotice).toBeNull();
  });
});
