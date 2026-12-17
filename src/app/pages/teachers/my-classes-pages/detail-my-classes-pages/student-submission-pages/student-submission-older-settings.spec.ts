// After an AI settings change: the essay page says when this essay was evaluated with older AI settings (read only; nothing is written)
// and how to re-evaluate it. The note goes away while a re-evaluation runs and after one has started.
import { ComponentFixture, TestBed, fakeAsync, flush, flushMicrotasks } from '@angular/core/testing';
import { HttpTestingController } from '@angular/common/http/testing';

import { StudentSubmissionPages } from './student-submission-pages';
import { authenticatedUserProviders, httpTestingProviders, routedComponentProviders, verifyHttpRequestsAfterEach } from '../../../../../../testing/standalone-test-providers';
import { normalizeCanonicalResult } from '../../../../../utils/canonical-result-state.util';
import { CanonicalSubmissionResultCoordinator } from '../../../../../services/canonical-submission-result-coordinator.service';
import { AlertService } from '../../../../../services/alert.service';
import { AssignmentApiService, type SettingsReevaluationSummary } from '../../../../../api/assignment-api.service';
import { OLDER_SETTINGS_ESSAY_NOTE } from '../../../../../components/teacher/settings-reevaluation-dialog/settings-reevaluation-text';

interface PageInternals {
  submissionApi: { regenerateCanonicalCorrections(id: string): Promise<void>; retryCanonicalEvaluation(id: string): Promise<void> };
  applyCurrentSubmission(submission: unknown, updateUrl: boolean): Promise<void>;
}
const summary = (ids: string[]): SettingsReevaluationSummary => ({ assignmentId: 'assignment-1', kind: 'essay', settingsVersion: 'v1', outdatedCount: ids.length,
  eligibleCount: ids.length, reviewedCount: 0, overriddenCount: 0, notReadyCount: 0, creditsNeeded: ids.length, creditsNeededWithReviewed: ids.length,
  availableCredits: 5, outdatedSubmissionIds: ids, needsRetrySubmissionIds: [] });

describe('StudentSubmissionPages: evaluated with older AI settings', () => {
  let fixture: ComponentFixture<StudentSubmissionPages>;
  let component: StudentSubmissionPages;
  let read: jasmine.Spy;
  const note = () => (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('[data-older-settings-note]');
  const internals = () => component as unknown as PageInternals;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [StudentSubmissionPages], providers: [
        ...routedComponentProviders({ classId: 'class-1', assignmentId: 'assignment-1', submissionId: 'submission-1' }),
        ...httpTestingProviders, ...authenticatedUserProviders('teacher')
      ]
    }).compileComponents();
    read = spyOn(TestBed.inject(AssignmentApiService), 'getSettingsReevaluationSummary').and.resolveTo(summary(['submission-1']));
    fixture = TestBed.createComponent(StudentSubmissionPages);
    component = fixture.componentInstance;
    fixture.detectChanges();
    component.currentSubmission = { _id: 'submission-1', assignment: { _id: 'assignment-1' } } as unknown as NonNullable<typeof component.currentSubmission>;
  });
  afterEach(() => {
    TestBed.inject(HttpTestingController).match(() => true).forEach(req => req.flush({}, { status: 404, statusText: 'Not Found' }));
    verifyHttpRequestsAfterEach();
  });

  it('an essay graded with other settings shows the note, as status text', async () => {
    await component.loadOlderSettings(component.currentSubmission);
    fixture.detectChanges();
    expect(read).toHaveBeenCalledWith('assignment-1');
    expect(note()!.textContent).toContain(OLDER_SETTINGS_ESSAY_NOTE);
    expect(note()!.getAttribute('role')).toBe('status');
  });

  it('no note for an essay graded with the current settings, or when the count cannot be read', async () => {
    read.and.resolveTo(summary(['submission-2']));
    await component.loadOlderSettings(component.currentSubmission);
    fixture.detectChanges();
    expect(note()).toBeNull();
    read.and.rejectWith(new Error('offline'));
    await component.loadOlderSettings(component.currentSubmission);
    fixture.detectChanges();
    expect(note()).toBeNull();
  });

  it('an older answer for the essay the teacher left is dropped', async () => {
    let answer!: (value: SettingsReevaluationSummary) => void;
    read.and.returnValue(new Promise(resolve => { answer = resolve; }));
    const first = component.loadOlderSettings(component.currentSubmission);
    read.and.resolveTo(summary([]));
    await component.loadOlderSettings({ _id: 'submission-2', assignment: 'assignment-1' } as unknown as NonNullable<typeof component.currentSubmission>);
    answer(summary(['submission-1', 'submission-2']));
    await first;
    fixture.detectChanges();
    expect(note()).toBeNull();
  });

  it('hidden while the essay is being re-evaluated', async () => {
    await component.loadOlderSettings(component.currentSubmission);
    component.canonicalResultState = normalizeCanonicalResult({ evaluationStatus: 'processing', correctionStatus: 'completed', semanticStatus: 'completed' });
    fixture.detectChanges();
    expect(note()).toBeNull();
  });

  it('opening an essay reads its note', fakeAsync(() => {
    const load = spyOn(component, 'loadOlderSettings').and.resolveTo();
    const essay = { _id: 'submission-3', assignment: 'assignment-1' };
    void internals().applyCurrentSubmission(essay, false);
    flushMicrotasks();
    TestBed.inject(HttpTestingController).match(() => true).forEach(req => req.flush({}, { status: 404, statusText: 'Not Found' }));
    flush();
    expect(load).toHaveBeenCalledWith(jasmine.objectContaining({ _id: 'submission-3' }));
  }));

  it('cleared once a full re-analysis has started; kept when the teacher cancels it', async () => {
    await component.loadOlderSettings(component.currentSubmission);
    const api = internals().submissionApi;
    spyOn(api, 'retryCanonicalEvaluation').and.rejectWith({ error: { code: 'FULL_REANALYSIS_REQUIRED', message: 'Settings changed.' } });
    spyOn(api, 'regenerateCanonicalCorrections').and.resolveTo();
    spyOn(TestBed.inject(CanonicalSubmissionResultCoordinator), 'start');
    const alert = TestBed.inject(AlertService);
    const confirm = spyOn(alert, 'showConfirm').and.resolveTo(false);
    spyOn(alert, 'showToast');
    component.canonicalResultState = normalizeCanonicalResult({ evaluationStatus: 'completed', correctionStatus: 'completed', semanticStatus: 'completed',
      terminal: true, overallScore: 80 });
    await component.reEvaluateCurrentSubmission();
    fixture.detectChanges();
    expect(note()).not.toBeNull();
    confirm.and.resolveTo(true);
    component.canonicalResultState = normalizeCanonicalResult({ evaluationStatus: 'completed', correctionStatus: 'completed', semanticStatus: 'completed',
      terminal: true, overallScore: 80 });
    await component.reEvaluateCurrentSubmission();
    fixture.detectChanges();
    expect(api.regenerateCanonicalCorrections).toHaveBeenCalledOnceWith('submission-1');
    expect(component.olderSettingsNote).toBeNull();
  });
});
