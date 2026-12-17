import { ComponentFixture, TestBed, fakeAsync, flush, flushMicrotasks, tick } from '@angular/core/testing';
import { Router } from '@angular/router';
import { SubmissionApiService, type BackendSubmission } from '../../../../../api/submission-api.service';
import { AlertService } from '../../../../../services/alert.service';
import { DeviceService } from '../../../../../services/device.service';
import { DialogViewSubmissions } from './dialog-view-submissions';
import { AssignmentApiService, type SettingsReevaluationSummary } from '../../../../../api/assignment-api.service';
import { TeacherDashboardStateService } from '../../../../../services/teacher-dashboard-state.service';
import { TeacherUploadApiService } from '../../../../../api/teacher-upload-api.service';
import { SpeakingTeacherUploadApiService } from '../../../../../api/speaking-teacher-upload-api.service';
import { SettingsReevaluationDialog } from '../../../../../components/teacher/settings-reevaluation-dialog/settings-reevaluation-dialog';
import { Subject } from 'rxjs';

// The submissions view after an AI settings change: a note with the count and a way to re-evaluate, a chip on each affected row, and the
// submissions whose marking failed listed so the teacher can open each one and retry (the retry itself is the existing one).
const summary = (extra: Partial<SettingsReevaluationSummary> = {}): SettingsReevaluationSummary => ({
  assignmentId: 'a1', kind: 'essay', settingsVersion: 'v1', outdatedCount: 2, eligibleCount: 1, reviewedCount: 1, overriddenCount: 0, notReadyCount: 0,
  creditsNeeded: 1, creditsNeededWithReviewed: 2, availableCredits: 5, outdatedSubmissionIds: ['s1', 's2'], needsRetrySubmissionIds: [], ...extra
});
const row = (id: string, extra: Partial<BackendSubmission> = {}) =>
  ({ _id: id, student: { _id: `u-${id}`, displayName: `Student ${id}` }, submittedAt: '2026-12-01T10:00:00Z', evaluationStatus: 'completed', ...extra } as BackendSubmission);

for (const desktop of [true, false]) for (const speaking of [false, true]) {
  describe(`DialogViewSubmissions older AI settings (${desktop ? 'desktop' : 'phone'}, ${speaking ? 'speaking' : 'essay'})`, () => {
    let fixture: ComponentFixture<DialogViewSubmissions>;
    let submissions: jasmine.Spy, settings: jasmine.Spy;
    const dom = () => fixture.nativeElement as HTMLElement;
    const $ = <T extends HTMLElement>(selector: string) => dom().querySelector<T>(selector);
    const rowOf = (name: string) => Array.from(dom().querySelectorAll<HTMLElement>('[data-submission-row]')).find(el => el.textContent!.includes(name))!;

    beforeEach(async () => {
      submissions = jasmine.createSpy('cards').and.resolveTo([row('s1'), row('s2'), row('s3'), row('s4', { evaluationStatus: 'failed' })]);
      settings = jasmine.createSpy('settings').and.resolveTo(summary({ kind: speaking ? 'speaking' : 'essay', needsRetrySubmissionIds: ['s4'] }));
      const uploads = { list: jasmine.createSpy().and.resolveTo({ items: [], credits: { available: 0 } }) };
      await TestBed.configureTestingModule({
        imports: [DialogViewSubmissions],
        providers: [
          { provide: SubmissionApiService, useValue: { getSubmissionsByAssignment: submissions } },
          { provide: AssignmentApiService, useValue: { getStaleEvaluationSummary: jasmine.createSpy().and.resolveTo({ assignmentId: 'a1', eligibleCount: 0 }),
            getSettingsReevaluationSummary: settings, startSettingsReevaluation: jasmine.createSpy() } },
          { provide: DeviceService, useValue: { isDesktop: () => desktop, isMobile: () => !desktop, isTablet: () => false } },
          { provide: AlertService, useValue: jasmine.createSpyObj('AlertService', ['showToast', 'showError', 'showSuccess', 'showConfirm']) },
          { provide: Router, useValue: { navigate: jasmine.createSpy() } },
          { provide: TeacherDashboardStateService, useValue: { evaluationFreshnessInvalidated$: new Subject<string>() } },
          { provide: TeacherUploadApiService, useValue: uploads },
          { provide: SpeakingTeacherUploadApiService, useValue: uploads },
        ],
      }).compileComponents();
      fixture = TestBed.createComponent(DialogViewSubmissions);
      fixture.componentInstance.assignmentId = 'a1';
      fixture.componentInstance.speaking = speaking;
    });
    const load = async () => { await fixture.componentInstance.load(true); fixture.detectChanges(); };

    it('the note names the count; the affected rows and the failed row carry a text chip', async () => {
      await load();
      expect(settings).toHaveBeenCalledWith('a1');
      const note = $('[data-settings-note]')!;
      expect(note.getAttribute('role')).toBe('status');
      expect($('[data-settings-outdated]')!.textContent).toContain('2 submissions were evaluated with older AI settings.');
      expect($('[data-settings-retry]')!.textContent).toContain('1 submission could not be marked. Open it to retry.');
      expect(rowOf('Student s1').querySelector('[data-older-settings-chip]')!.textContent).toContain('Older AI settings');
      expect(rowOf('Student s2').querySelector('[data-older-settings-chip]')).not.toBeNull();
      expect(rowOf('Student s3').querySelector('[data-older-settings-chip]')).toBeNull();
      expect(rowOf('Student s4').querySelector('[data-marking-failed-chip]')!.textContent).toContain('Marking failed');
      expect(rowOf('Student s1').querySelector('[data-marking-failed-chip]')).toBeNull();
    });

    it('"Re-evaluate…" opens the dialog with the counts the note was made from', async () => {
      await load();
      const dialog = fixture.debugElement.query(el => el.componentInstance instanceof SettingsReevaluationDialog).componentInstance as SettingsReevaluationDialog;
      const show = spyOn(dialog, 'show');
      $<HTMLButtonElement>('[data-settings-reevaluate]')!.click();
      expect(show).toHaveBeenCalledOnceWith(jasmine.objectContaining({ settingsVersion: 'v1', outdatedCount: 2 }));
    });

    it('guest and student rows mixed: guests get the same chips, count and dialog as students', async () => {
      const guest = (id: string, name: string, extra: Partial<BackendSubmission> = {}) => ({ ...row(id, extra), student: null,
        submissionMode: 'guest', guest: { displayName: name } } as unknown as BackendSubmission);
      submissions.and.resolveTo([row('s1'), guest('g1', 'Visitor One'), row('s3'), guest('g2', 'Visitor Two', { evaluationStatus: 'failed' })]);
      settings.and.resolveTo(summary({ kind: speaking ? 'speaking' : 'essay', outdatedSubmissionIds: ['s1', 'g1'], needsRetrySubmissionIds: ['g2'] }));
      await load();
      expect($('[data-settings-outdated]')!.textContent).toContain('2 submissions were evaluated with older AI settings.');
      expect(rowOf('Visitor One (Guest)').querySelector('[data-older-settings-chip]')!.textContent).toContain('Older AI settings');
      expect(rowOf('Student s1').querySelector('[data-older-settings-chip]')).not.toBeNull();
      expect(rowOf('Student s3').querySelector('[data-older-settings-chip]')).toBeNull();
      expect(rowOf('Visitor Two (Guest)').querySelector('[data-marking-failed-chip]')!.textContent).toContain('Marking failed');
      const dialog = fixture.debugElement.query(el => el.componentInstance instanceof SettingsReevaluationDialog).componentInstance as SettingsReevaluationDialog;
      const show = spyOn(dialog, 'show');
      $<HTMLButtonElement>('[data-settings-reevaluate]')!.click();
      expect(show).toHaveBeenCalledOnceWith(jasmine.objectContaining({ outdatedSubmissionIds: ['s1', 'g1'] }));
    });

    it('nothing outdated and nothing failed: no note, no chips', async () => {
      settings.and.resolveTo(summary({ outdatedCount: 0, eligibleCount: 0, reviewedCount: 0, outdatedSubmissionIds: [] }));
      await load();
      expect($('[data-settings-note]')).toBeNull();
      expect($('[data-older-settings-chip]')).toBeNull();
    });

    it('only hand-overridden ones: the chips stay but nothing is offered to run', async () => {
      settings.and.resolveTo(summary({ outdatedCount: 1, eligibleCount: 0, reviewedCount: 0, overriddenCount: 1, outdatedSubmissionIds: [] }));
      await load();
      expect($('[data-settings-reevaluate]')).toBeNull();
    });

    it('the list still loads when the count cannot be read', async () => {
      settings.and.rejectWith(new Error('offline'));
      await load();
      expect(fixture.componentInstance.modalState).toBe('loaded');
      expect($('[data-settings-note]')).toBeNull();
      expect(dom().querySelectorAll('[data-submission-row]').length).toBe(4);
    });

    it('after a start: the started rows read "Re-evaluating", the counts are read again until they finish, then the failed one is listed', fakeAsync(() => {
      void fixture.componentInstance.load(true); flushMicrotasks(); fixture.detectChanges();
      submissions.and.resolveTo([row('s1', { evaluationStatus: 'stale' }), row('s2'), row('s3'), row('s4', { evaluationStatus: 'failed' })]);
      settings.and.resolveTo(summary({ outdatedCount: 1, eligibleCount: 0, outdatedSubmissionIds: ['s2'], needsRetrySubmissionIds: ['s4'] }));
      fixture.componentInstance.onSettingsReevaluationStarted({ assignmentId: 'a1', kind: speaking ? 'speaking' : 'essay', queuedCount: 1, submissionIds: ['s1'],
        skippedReviewedCount: 1, skippedOverrideCount: 0, skippedNotReadyCount: 0, refusedCount: 0, replay: false });
      flushMicrotasks(); fixture.detectChanges();
      expect(rowOf('Student s1').querySelector('[data-reevaluating-chip]')!.textContent).toContain('Re-evaluating');
      expect($('[data-settings-running]')!.textContent).toContain('1 submission is being re-evaluated.');
      expect($<HTMLButtonElement>('[data-settings-reevaluate]')!.disabled).toBeTrue();
      const calls = submissions.calls.count();
      submissions.and.resolveTo([row('s1', { evaluationStatus: 'failed' }), row('s2'), row('s3'), row('s4', { evaluationStatus: 'failed' })]);
      settings.and.resolveTo(summary({ outdatedCount: 1, eligibleCount: 0, outdatedSubmissionIds: ['s2'], needsRetrySubmissionIds: ['s1', 's4'] }));
      tick(5000); flushMicrotasks(); fixture.detectChanges();
      expect(submissions.calls.count()).toBe(calls + 1);
      expect($('[data-settings-running]')).toBeNull();
      expect(rowOf('Student s1').querySelector('[data-marking-failed-chip]')).not.toBeNull();
      expect($('[data-settings-retry]')!.textContent).toContain('2 submissions could not be marked. Open each one to retry.');
      tick(20000);
      expect(submissions.calls.count()).toBe(calls + 1);
      flush();
    }));

    it(speaking ? 'a started recording that reads completed again has finished'
      : 'an essay still waiting for its turn (completed, still graded with the old settings) stays "Re-evaluating"', fakeAsync(() => {
      void fixture.componentInstance.load(true); flushMicrotasks(); fixture.detectChanges();
      fixture.componentInstance.onSettingsReevaluationStarted({ assignmentId: 'a1', kind: speaking ? 'speaking' : 'essay', queuedCount: 1, submissionIds: ['s1'],
        skippedReviewedCount: 0, skippedOverrideCount: 0, skippedNotReadyCount: 0, refusedCount: 0, replay: false });
      flushMicrotasks(); fixture.detectChanges();
      expect(fixture.componentInstance.settingsRunIds).toEqual(speaking ? [] : ['s1']);
      expect(!!rowOf('Student s1').querySelector('[data-reevaluating-chip]')).toBe(!speaking);
      fixture.componentInstance.closeDialog();
      flush();
    }));

    it('a reload of the list during a run keeps following it', fakeAsync(() => {
      void fixture.componentInstance.load(true); flushMicrotasks(); fixture.detectChanges();
      submissions.and.resolveTo([row('s1', { evaluationStatus: 'processing' })]);
      fixture.componentInstance.onSettingsReevaluationStarted({ assignmentId: 'a1', kind: 'essay', queuedCount: 1, submissionIds: ['s1'],
        skippedReviewedCount: 0, skippedOverrideCount: 0, skippedNotReadyCount: 0, refusedCount: 0, replay: false });
      // The reload starts while the first progress read is still on its way.
      void fixture.componentInstance.load(true); flushMicrotasks();
      expect(fixture.componentInstance.settingsRunIds).toEqual(['s1']);
      submissions.and.resolveTo([row('s1')]);
      settings.and.resolveTo(summary({ outdatedCount: 0, eligibleCount: 0, reviewedCount: 0, outdatedSubmissionIds: [] }));
      tick(5000); flushMicrotasks(); fixture.detectChanges();
      expect(fixture.componentInstance.settingsRunIds).toEqual([]);
      expect($('[data-settings-note]')).toBeNull();
      flush();
    }));

    it('closing stops the refresh', fakeAsync(() => {
      void fixture.componentInstance.load(true); flushMicrotasks(); fixture.detectChanges();
      submissions.and.resolveTo([row('s1', { evaluationStatus: 'processing' })]);
      fixture.componentInstance.onSettingsReevaluationStarted({ assignmentId: 'a1', kind: 'essay', queuedCount: 1, submissionIds: ['s1'],
        skippedReviewedCount: 0, skippedOverrideCount: 0, skippedNotReadyCount: 0, refusedCount: 0, replay: false });
      flushMicrotasks();
      const calls = submissions.calls.count();
      fixture.componentInstance.closeDialog();
      tick(30000);
      expect(submissions.calls.count()).toBe(calls);
    }));
  });
}
