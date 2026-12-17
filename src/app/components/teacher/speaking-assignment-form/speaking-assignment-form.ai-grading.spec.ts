import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { SpeakingAssignmentForm } from './speaking-assignment-form';
import { SpeakingApiService } from '../../../api/speaking-api.service';
import type { BackendAssignment } from '../../../api/assignment-api.service';
import { RubricApiService } from '../../../api/rubric-api.service';
import { AudioConfigService } from '../../../services/audio-config.service';
import { UnsavedWorkRegistry } from '../../../core/app-update/unsaved-work';
import { AlertService } from '../../../services/alert.service';
import { GuestSubmissionFeature } from '../../../services/guest-submission-feature.service';
import { aiGradingAccessProviders, httpTestingProviders, routedComponentProviders, verifyHttpRequestsAfterEach } from '../../../../testing/standalone-test-providers';

const STRICT_NO_GRAMMAR = { strictness: 'strict' as const, checks: { grammarSpelling: false, coherenceLogic: true, factChecking: false } };
const DEFAULTS = { strictness: 'balanced', checks: { grammarSpelling: true, coherenceLogic: true, factChecking: false } };

describe('SpeakingAssignmentForm: AI grading', () => {
  afterEach(verifyHttpRequestsAfterEach);
  let fixture: ComponentFixture<SpeakingAssignmentForm>, component: SpeakingAssignmentForm;
  let api: jasmine.SpyObj<SpeakingApiService>, unsaved: jasmine.SpyObj<UnsavedWorkRegistry>;
  const dom = () => fixture.nativeElement as HTMLElement;

  async function create(assignment: Partial<BackendAssignment> | null = null, canCustomize = true) {
    api = jasmine.createSpyObj('SpeakingApiService', ['createSpeakingAssignment', 'updateSpeakingAssignment']);
    unsaved = jasmine.createSpyObj('UnsavedWorkRegistry', ['register', 'clear', 'hasWork', 'confirmLeave']);
    await TestBed.configureTestingModule({ imports: [SpeakingAssignmentForm], providers: [
      { provide: SpeakingApiService, useValue: api },
      ...aiGradingAccessProviders(canCustomize),
      { provide: RubricApiService, useValue: jasmine.createSpyObj('RubricApiService', ['getSavedRubric', 'listSavedRubrics']) },
      { provide: AudioConfigService, useValue: { enabled: signal(true), maxMinutes: signal(5), load: () => Promise.resolve() } },
      { provide: UnsavedWorkRegistry, useValue: unsaved },
      { provide: AlertService, useValue: jasmine.createSpyObj('AlertService', ['showToast', 'showError', 'showWarning']) },
      { provide: GuestSubmissionFeature, useValue: { enabled: () => false, state: () => 'disabled', load: () => Promise.resolve(false), settled: () => Promise.resolve('disabled') } },
      ...routedComponentProviders(), ...httpTestingProviders] }).compileComponents();
    fixture = TestBed.createComponent(SpeakingAssignmentForm); component = fixture.componentInstance;
    component.classId = 'class-1';
    if (assignment) component.assignment = assignment as BackendAssignment;
    fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
  }
  const fill = () => component.form.patchValue({ title: 'Describe your town', deadline: '2099-08-11', description: 'Speak about your town for two minutes.' });
  const existing = (aiGrading?: typeof STRICT_NO_GRAMMAR): Partial<BackendAssignment> => ({ _id: 'a1', title: 'Describe your town', instructions: 'Speak about your town for two minutes.',
    deadline: '2099-08-11', resourceType: 'speaking', speaking: { maxRecordingSeconds: 120, rubricRef: null }, ...(aiGrading ? { aiGrading } : {}) });

  it('shows the AI Grading section', async () => {
    await create();
    expect(dom().querySelector('app-ai-grading-settings [data-ai-grading]')).not.toBeNull();
  });

  it('create: sends the default settings when nothing was changed', async () => {
    await create(); fill();
    api.createSpeakingAssignment.and.resolveTo({ _id: 'a1' } as BackendAssignment);
    await component.submit();
    expect(api.createSpeakingAssignment.calls.mostRecent().args[0].aiGrading).toEqual(DEFAULTS as never);
  });

  it('create: sends the chosen settings, fact checking always off', async () => {
    await create(); fill();
    component.form.controls.aiGrading.patchValue({ strictness: 'strict', grammarSpelling: false });
    api.createSpeakingAssignment.and.resolveTo({ _id: 'a1' } as BackendAssignment);
    await component.submit();
    expect(api.createSpeakingAssignment.calls.mostRecent().args[0].aiGrading).toEqual(STRICT_NO_GRAMMAR);
  });

  it('edit: opens with the assignment settings; unchanged settings are not sent', async () => {
    await create(existing(STRICT_NO_GRAMMAR));
    expect(component.form.controls.aiGrading.getRawValue()).toEqual({ strictness: 'strict', grammarSpelling: false, coherenceLogic: true });
    api.updateSpeakingAssignment.and.resolveTo({ _id: 'a1' } as BackendAssignment);
    await component.submit();
    expect('aiGrading' in api.updateSpeakingAssignment.calls.mostRecent().args[1]).toBeFalse();
  });

  it('edit: a change is sent and counts as unsaved work until saved', async () => {
    await create(existing());
    unsaved.register.calls.reset();
    component.form.controls.aiGrading.patchValue({ coherenceLogic: false });
    expect(component.hasUnsavedChanges()).toBeTrue();
    expect(unsaved.register).toHaveBeenCalled();
    api.updateSpeakingAssignment.and.resolveTo({ _id: 'a1' } as BackendAssignment);
    await component.submit();
    expect(api.updateSpeakingAssignment.calls.mostRecent().args[1].aiGrading)
      .toEqual({ strictness: 'balanced', checks: { grammarSpelling: true, coherenceLogic: false, factChecking: false } });
  });

  it('shows the settings text about re-evaluating marks already given', async () => {
    await create(existing());
    expect(dom().querySelector('[data-ai-grading-intro]')!.textContent).toContain('you can choose to re-evaluate submissions already graded');
    expect(dom().textContent).not.toContain('A change applies to new grading');
  });

  it('edit: saving a changed setting emits aiGradingSaved for this assignment, on that save; an unchanged save emits nothing', async () => {
    await create(existing());
    const saved = jasmine.createSpy('aiGradingSaved');
    component.aiGradingSaved.subscribe(saved);
    api.updateSpeakingAssignment.and.resolveTo({ _id: 'a1' } as BackendAssignment);
    await component.submit();
    expect(saved).not.toHaveBeenCalled();
    component.form.controls.aiGrading.patchValue({ strictness: 'strict' });
    await component.submit();
    expect(saved).toHaveBeenCalledOnceWith('a1');
  });

  it('changing a setting back counts as clean', async () => {
    await create(existing());
    component.form.controls.aiGrading.patchValue({ strictness: 'friendly' });
    component.form.controls.aiGrading.patchValue({ strictness: 'balanced' });
    expect(component.hasUnsavedChanges()).toBeFalse();
  });

  it('not Pro: the section is locked; an edit of other fields still saves', async () => {
    await create(existing(STRICT_NO_GRAMMAR), false);
    expect(component.form.controls.aiGrading.disabled).toBeTrue();
    expect(component.form.valid).toBeTrue();
    component.form.patchValue({ title: 'Describe your city' });
    api.updateSpeakingAssignment.and.resolveTo({ _id: 'a1' } as BackendAssignment);
    await component.submit();
    const sent = api.updateSpeakingAssignment.calls.mostRecent().args[1];
    expect(sent.title).toBe('Describe your city');
    expect('aiGrading' in sent).toBeFalse();
  });

  it('the server refusing a change shows its message', async () => {
    await create(existing());
    component.form.controls.aiGrading.patchValue({ strictness: 'strict' });
    api.updateSpeakingAssignment.and.rejectWith(new HttpErrorResponse({ status: 403,
      error: { success: false, code: 'AI_GRADING_PRO_REQUIRED', message: 'Custom AI grading settings need the Pro plan. Upgrade to change them.' } }));
    await component.submit();
    fixture.detectChanges();
    expect(dom().querySelector('[role="alert"]')!.textContent).toContain('Custom AI grading settings need the Pro plan.');
  });

  // The page offers "Re-evaluate with the new AI settings?" only after an edit that sent a changed setting (aiGradingSaved).
  it('edit: a saved change to the AI settings announces aiGradingSaved with the assignment id, after updated', async () => {
    await create(existing());
    const order: string[] = [];
    component.updated.subscribe(() => order.push('updated'));
    component.aiGradingSaved.subscribe((id: string) => order.push(`aiGradingSaved:${id}`));
    component.form.controls.aiGrading.patchValue({ strictness: 'strict' });
    api.updateSpeakingAssignment.and.resolveTo({ _id: 'a1' } as BackendAssignment);
    await component.submit();
    expect(order).toEqual(['updated', 'aiGradingSaved:a1']);
  });

  it('no aiGradingSaved for an edit without a settings change, a create, or a failed save', async () => {
    await create(existing());
    const saved = jasmine.createSpy('aiGradingSaved');
    component.aiGradingSaved.subscribe(saved);
    component.form.patchValue({ title: 'Describe your city' });
    api.updateSpeakingAssignment.and.resolveTo({ _id: 'a1' } as BackendAssignment);
    await component.submit();
    component.form.controls.aiGrading.patchValue({ strictness: 'strict' });
    api.updateSpeakingAssignment.and.rejectWith(new HttpErrorResponse({ status: 500 }));
    await component.submit();
    TestBed.resetTestingModule();
    await create(); fill();
    component.aiGradingSaved.subscribe(saved);
    component.form.controls.aiGrading.patchValue({ strictness: 'strict' });
    api.createSpeakingAssignment.and.resolveTo({ _id: 'a2' } as BackendAssignment);
    await component.submit();
    expect(saved).not.toHaveBeenCalled();
  });
});
