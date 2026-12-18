import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { Subject } from 'rxjs';
import { SubmissionApiService, type BackendSubmission } from '../../../../../api/submission-api.service';
import { AlertService } from '../../../../../services/alert.service';
import { DeviceService } from '../../../../../services/device.service';
import { DialogViewSubmissions } from './dialog-view-submissions';
import { AssignmentApiService, type FailedEvaluationSummary, type SettingsReevaluationSummary } from '../../../../../api/assignment-api.service';
import { TeacherDashboardStateService } from '../../../../../services/teacher-dashboard-state.service';
import { TeacherUploadApiService } from '../../../../../api/teacher-upload-api.service';
import { SpeakingTeacherUploadApiService } from '../../../../../api/speaking-teacher-upload-api.service';

// "Retry failed marking" in the submissions view: one confirmed retry of every essay whose marking failed, with the most credits it may use
// (each is charged only when its marking completes). Speaking assignments keep "open each one to retry".
const settingsSummary = (extra: Partial<SettingsReevaluationSummary> = {}): SettingsReevaluationSummary => ({
  assignmentId: 'a1', kind: 'essay', settingsVersion: 'v1', outdatedCount: 0, eligibleCount: 0, reviewedCount: 0, overriddenCount: 0, notReadyCount: 0,
  creditsNeeded: 0, creditsNeededWithReviewed: 0, availableCredits: 5, outdatedSubmissionIds: [], needsRetrySubmissionIds: ['s2', 's3'], ...extra
});
const failedSummary = (extra: Partial<FailedEvaluationSummary> = {}): FailedEvaluationSummary => ({
  assignmentId: 'a1', eligibleCount: 2, eligibleSubmissionIds: ['s2', 's3'], creditsNeeded: 2, openIndividuallyCount: 0, availableCredits: 5, ...extra
});
const row = (id: string, extra: Partial<BackendSubmission> = {}) =>
  ({ _id: id, student: { _id: `u-${id}`, displayName: `Student ${id}` }, submittedAt: '2026-12-01T10:00:00Z', evaluationStatus: 'completed', ...extra } as BackendSubmission);

for (const speaking of [false, true]) {
  describe(`DialogViewSubmissions retry failed marking (${speaking ? 'speaking' : 'essay'})`, () => {
    let fixture: ComponentFixture<DialogViewSubmissions>;
    let failed: jasmine.Spy, retry: jasmine.Spy, alert: jasmine.SpyObj<AlertService>, submissions: jasmine.Spy;
    const $ = <T extends HTMLElement>(selector: string) => (fixture.nativeElement as HTMLElement).querySelector<T>(selector);

    beforeEach(async () => {
      submissions = jasmine.createSpy('cards').and.resolveTo([row('s1'), row('s2', { evaluationStatus: 'failed' }), row('s3', { evaluationStatus: 'failed' })]);
      failed = jasmine.createSpy('failedSummary').and.resolveTo(failedSummary());
      retry = jasmine.createSpy('retryFailed').and.resolveTo({ assignmentId: 'a1', queuedCount: 2, submissionIds: ['s2', 's3'], refusedNoCreditsCount: 0,
        skippedProcessingCount: 0, openIndividuallyCount: 0, replay: false });
      alert = jasmine.createSpyObj('AlertService', ['showToast', 'showError', 'showSuccess', 'showConfirm', 'showInfo']);
      alert.showConfirm.and.resolveTo(true);
      const uploads = { list: jasmine.createSpy().and.resolveTo({ items: [], credits: { available: 0 } }) };
      await TestBed.configureTestingModule({
        imports: [DialogViewSubmissions],
        providers: [
          { provide: SubmissionApiService, useValue: { getSubmissionsByAssignment: submissions } },
          { provide: AssignmentApiService, useValue: { getStaleEvaluationSummary: jasmine.createSpy().and.resolveTo({ assignmentId: 'a1', eligibleCount: 0 }),
            getSettingsReevaluationSummary: jasmine.createSpy().and.resolveTo(settingsSummary({ kind: speaking ? 'speaking' : 'essay' })),
            startSettingsReevaluation: jasmine.createSpy(), getFailedEvaluationSummary: failed, retryFailedEvaluations: retry } },
          { provide: DeviceService, useValue: { isDesktop: () => true, isMobile: () => false, isTablet: () => false } },
          { provide: AlertService, useValue: alert },
          { provide: Router, useValue: { navigate: jasmine.createSpy() } },
          { provide: TeacherDashboardStateService, useValue: { evaluationFreshnessInvalidated$: new Subject<string>() } },
          { provide: TeacherUploadApiService, useValue: uploads },
          { provide: SpeakingTeacherUploadApiService, useValue: uploads },
        ],
      }).compileComponents();
      fixture = TestBed.createComponent(DialogViewSubmissions);
      fixture.componentInstance.assignmentId = 'a1';
      fixture.componentInstance.speaking = speaking;
      await fixture.componentInstance.load(true);
      fixture.detectChanges();
    });
    afterEach(() => fixture.destroy());

    if (speaking) {
      it('a speaking assignment shows no bulk retry (each recording is retried on its own page)', () => {
        expect($('[data-settings-retry]')).not.toBeNull();
        expect($('[data-retry-failed]')).toBeNull();
      });
      return;
    }

    it('the button sits under the failed count, as a real button with a text label', () => {
      const button = $<HTMLButtonElement>('[data-retry-failed]')!;
      expect(button.tagName).toBe('BUTTON');
      expect(button.type).toBe('button');
      expect(button.textContent!.trim()).toBe('Retry failed marking');
      expect(button.disabled).toBeFalse();
    });

    it('asks first, naming the most credits it may use and that a failed retry uses none; then starts once with a valid request id', async () => {
      await fixture.componentInstance.retryFailedMarking();
      expect(failed).toHaveBeenCalledOnceWith('a1');
      const [title, text, confirm, cancel] = alert.showConfirm.calls.mostRecent().args;
      expect(title).toBe('Retry failed marking');
      expect(text).toBe('Retry marking for 2 submissions? Each one that is marked uses 1 Assessment Credit, so this uses at most 2 credits. '
        + 'A retry that fails uses none.');
      expect(confirm).toBe('Retry 2 submissions');
      expect(cancel).toBe('Cancel');
      expect(retry).toHaveBeenCalledTimes(1);
      expect(retry.calls.mostRecent().args[0]).toBe('a1');
      expect(retry.calls.mostRecent().args[1].requestId).toMatch(/^[A-Za-z0-9]{8,32}$/);
      expect(alert.showToast).toHaveBeenCalledWith('Retrying marking for 2 submissions.', 'success');
      expect(fixture.componentInstance.settingsRunIds).toEqual(['s2', 's3']);
    });

    it('names what it leaves out: too few credits, and failures to retry on their own page', async () => {
      failed.and.resolveTo(failedSummary({ eligibleCount: 3, creditsNeeded: 3, eligibleSubmissionIds: ['s2', 's3', 's4'], availableCredits: 1, openIndividuallyCount: 2 }));
      alert.showConfirm.and.resolveTo(false);
      await fixture.componentInstance.retryFailedMarking();
      expect(alert.showConfirm.calls.mostRecent().args[1]).toBe('Retry marking for 3 submissions? Each one that is marked uses 1 Assessment Credit, '
        + 'so this uses at most 3 credits. A retry that fails uses none. You have 1 credit, so only 1 submission will be retried. '
        + '2 other submissions failed in another way: open each one to retry.');
    });

    it('cancel starts nothing', async () => {
      alert.showConfirm.and.resolveTo(false);
      await fixture.componentInstance.retryFailedMarking();
      expect(retry).not.toHaveBeenCalled();
    });

    it('nothing a bulk retry can do: says so and starts nothing', async () => {
      failed.and.resolveTo(failedSummary({ eligibleCount: 0, creditsNeeded: 0, eligibleSubmissionIds: [], openIndividuallyCount: 2 }));
      await fixture.componentInstance.retryFailedMarking();
      expect(alert.showConfirm).not.toHaveBeenCalled();
      expect(retry).not.toHaveBeenCalled();
      expect(alert.showToast).toHaveBeenCalledWith('These submissions failed in another way: open each one to retry.', 'info');
    });

    it('a refusal (no credits) shows the server message', async () => {
      retry.and.rejectWith({ error: { code: 'INSUFFICIENT_ASSESSMENT_CREDITS', message: 'You have no Assessment Credits left.' } });
      await fixture.componentInstance.retryFailedMarking();
      expect(alert.showError).toHaveBeenCalledWith('Marking not retried', 'You have no Assessment Credits left.');
      expect(fixture.componentInstance.settingsRunIds).toEqual([]);
    });

    it('a second click while it starts does nothing; the button is disabled while starting and while the retries run', async () => {
      const first = fixture.componentInstance.retryFailedMarking();
      fixture.detectChanges();
      expect($<HTMLButtonElement>('[data-retry-failed]')!.disabled).toBeTrue();
      await fixture.componentInstance.retryFailedMarking();
      await first;
      expect(retry).toHaveBeenCalledTimes(1);
      fixture.detectChanges();
      expect($<HTMLButtonElement>('[data-retry-failed]')?.disabled ?? true).toBeTrue();
    });
  });
}
