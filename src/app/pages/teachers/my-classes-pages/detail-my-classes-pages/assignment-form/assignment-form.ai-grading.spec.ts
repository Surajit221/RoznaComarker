import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { AssignmentForm } from './assignment-form';
import { GuestSubmissionFeature } from '../../../../../services/guest-submission-feature.service';
import { DraftLimitFeature } from '../../../../../services/draft-limit-feature.service';
import {
  aiGradingAccessProviders, httpTestingProviders, referenceFilesOffProviders, routedComponentProviders, verifyHttpRequestsAfterEach
} from '../../../../../../testing/standalone-test-providers';
import type { BackendAssignment } from '../../../../../api/assignment-api.service';

interface FormInternals {
  assignmentApi: { createAssignment: (...args: unknown[]) => Promise<unknown>; updateAssignment: (...args: unknown[]) => Promise<unknown> };
  alert: { showToast: (...args: unknown[]) => void; showError: (...args: unknown[]) => void };
  handleSubmit(): Promise<void>;
}

const STRICT_NO_COHERENCE = { strictness: 'strict' as const, checks: { grammarSpelling: true, coherenceLogic: false, factChecking: false } };
const DEFAULTS = { strictness: 'balanced', checks: { grammarSpelling: true, coherenceLogic: true, factChecking: false } };

describe('AssignmentForm: AI grading', () => {
  afterEach(verifyHttpRequestsAfterEach);
  let fixture: ComponentFixture<AssignmentForm>, component: AssignmentForm;
  const dom = () => fixture.nativeElement as HTMLElement;
  const internals = () => component as unknown as FormInternals;
  async function create(assignment: Partial<BackendAssignment> | null = null, canCustomize = true) {
    const off = { enabled: false, min: 2, max: 10, default: 3 };
    await TestBed.configureTestingModule({ imports: [AssignmentForm], providers: [
      { provide: GuestSubmissionFeature, useValue: { enabled: () => false, state: () => 'disabled', load: () => Promise.resolve(false), settled: () => Promise.resolve('disabled') } },
      { provide: DraftLimitFeature, useValue: { config: signal(off), load: () => Promise.resolve(off) } },
      ...aiGradingAccessProviders(canCustomize),
      ...routedComponentProviders(), ...httpTestingProviders, ...referenceFilesOffProviders] }).compileComponents();
    fixture = TestBed.createComponent(AssignmentForm); component = fixture.componentInstance;
    component.classId = 'class-1';
    if (assignment) component.assignment = assignment as BackendAssignment;
    fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
  }
  const fill = () => component.classForm.patchValue({ className: 'Essay three', writingType: 'Narrative', startDate: '2099-08-11', message: 'Write clearly please.' });
  const essay = (aiGrading?: typeof STRICT_NO_COHERENCE): Partial<BackendAssignment> => ({ _id: 'a1', title: 'Essay three', writingType: 'Narrative',
    instructions: 'Write clearly please.', deadline: '2099-08-11T23:59:59.000Z', resourceType: 'essay', ...(aiGrading ? { aiGrading } : {}) });
  const group = () => component.classForm.get('aiGrading')!;

  it('writing: shows the AI Grading section', async () => {
    await create();
    expect(dom().querySelector('app-ai-grading-settings [data-ai-grading]')).not.toBeNull();
  });

  it('flashcard and worksheet assignments have no AI Grading section and send no settings', async () => {
    for (const resourceType of ['flashcard', 'worksheet'] as const) {
      TestBed.resetTestingModule();
      await create({ _id: 'r1', title: 'Cards', deadline: '2099-08-11T23:59:59.000Z', resourceType, resourceId: 'set-1' });
      expect(dom().querySelector('app-ai-grading-settings')).withContext(resourceType).toBeNull();
      const update = spyOn(internals().assignmentApi, 'updateAssignment').and.resolveTo({ _id: 'r1' });
      spyOn(internals().alert, 'showToast');
      await internals().handleSubmit();
      expect('aiGrading' in (update.calls.mostRecent().args[1] as object)).withContext(resourceType).toBeFalse();
    }
  });

  it('create: sends the default settings when nothing was changed', async () => {
    await create(); fill();
    const createApi = spyOn(internals().assignmentApi, 'createAssignment').and.resolveTo({ _id: 'x', title: 'Essay three' });
    spyOn(internals().alert, 'showToast');
    await internals().handleSubmit();
    expect((createApi.calls.mostRecent().args[0] as { aiGrading: unknown }).aiGrading).toEqual(DEFAULTS);
  });

  it('create: sends the chosen settings, fact checking always off', async () => {
    await create(); fill();
    group().patchValue({ strictness: 'friendly', grammarSpelling: false, coherenceLogic: false });
    const createApi = spyOn(internals().assignmentApi, 'createAssignment').and.resolveTo({ _id: 'x', title: 'Essay three' });
    spyOn(internals().alert, 'showToast');
    await internals().handleSubmit();
    expect((createApi.calls.mostRecent().args[0] as { aiGrading: unknown }).aiGrading)
      .toEqual({ strictness: 'friendly', checks: { grammarSpelling: false, coherenceLogic: false, factChecking: false } });
  });

  it('edit: opens with the assignment settings; unchanged settings are not sent', async () => {
    await create(essay(STRICT_NO_COHERENCE));
    expect(group().getRawValue()).toEqual({ strictness: 'strict', grammarSpelling: true, coherenceLogic: false });
    expect(dom().querySelector<HTMLInputElement>('input[data-strictness="strict"]')!.checked).toBeTrue();
    const update = spyOn(internals().assignmentApi, 'updateAssignment').and.resolveTo({ _id: 'a1' });
    spyOn(internals().alert, 'showToast');
    await internals().handleSubmit();
    expect('aiGrading' in (update.calls.mostRecent().args[1] as object)).toBeFalse();
  });

  it('edit: a change is unsaved work and is sent', async () => {
    await create(essay());
    expect(component.hasUnsavedChanges()).toBeFalse();
    dom().querySelector<HTMLInputElement>('input[data-strictness="strict"]')!.click();
    expect(component.hasUnsavedChanges()).toBeTrue();
    const update = spyOn(internals().assignmentApi, 'updateAssignment').and.resolveTo({ _id: 'a1' });
    spyOn(internals().alert, 'showToast');
    await internals().handleSubmit();
    expect((update.calls.mostRecent().args[1] as { aiGrading: unknown }).aiGrading)
      .toEqual({ strictness: 'strict', checks: { grammarSpelling: true, coherenceLogic: true, factChecking: false } });
  });

  it('create and edit both show the settings text about re-evaluating marks already given', async () => {
    await create();
    expect(dom().querySelector('[data-ai-grading-intro]')!.textContent).toContain('you can choose to re-evaluate submissions already graded');
    TestBed.resetTestingModule();
    await create(essay(STRICT_NO_COHERENCE));
    expect(dom().querySelector('[data-ai-grading-intro]')!.textContent).toContain('you can choose to re-evaluate submissions already graded');
    expect(dom().textContent).not.toContain('A change applies to new grading');
  });

  it('edit: saving a changed setting emits aiGradingSaved for this assignment, on that save', async () => {
    await create(essay());
    const saved = jasmine.createSpy('aiGradingSaved');
    component.aiGradingSaved.subscribe(saved);
    dom().querySelector<HTMLInputElement>('input[data-strictness="strict"]')!.click();
    spyOn(internals().assignmentApi, 'updateAssignment').and.resolveTo({ _id: 'a1' });
    spyOn(internals().alert, 'showToast');
    expect(saved).not.toHaveBeenCalled();
    await internals().handleSubmit();
    expect(saved).toHaveBeenCalledOnceWith('a1');
  });

  it('edit: saving without a settings change (or a change made and undone) emits nothing; create emits nothing', async () => {
    await create(essay());
    const saved = jasmine.createSpy('aiGradingSaved');
    component.aiGradingSaved.subscribe(saved);
    dom().querySelector<HTMLInputElement>('input[data-strictness="strict"]')!.click();
    dom().querySelector<HTMLInputElement>('input[data-strictness="balanced"]')!.click();
    spyOn(internals().assignmentApi, 'updateAssignment').and.resolveTo({ _id: 'a1' });
    spyOn(internals().alert, 'showToast');
    await internals().handleSubmit();
    expect(saved).not.toHaveBeenCalled();
    TestBed.resetTestingModule();
    await create();
    component.aiGradingSaved.subscribe(saved);
    fill();
    dom().querySelector<HTMLInputElement>('input[data-strictness="strict"]')!.click();
    spyOn(internals().assignmentApi, 'createAssignment').and.resolveTo({ _id: 'new' });
    spyOn(internals().alert, 'showToast');
    await internals().handleSubmit();
    expect(saved).not.toHaveBeenCalled();
  });

  it('not Pro: locked, the form stays valid and other changes save without the settings', async () => {
    await create(essay(STRICT_NO_COHERENCE), false);
    expect(group().disabled).toBeTrue();
    expect(dom().querySelector<HTMLInputElement>('input[data-strictness="friendly"]')!.disabled).toBeTrue();
    expect(dom().querySelector('[data-ai-grading-status]')!.textContent).toContain('needs the Pro plan');
    component.classForm.patchValue({ className: 'Essay four' });
    expect(component.classForm.valid).toBeTrue();
    const update = spyOn(internals().assignmentApi, 'updateAssignment').and.resolveTo({ _id: 'a1' });
    spyOn(internals().alert, 'showToast');
    await internals().handleSubmit();
    const sent = update.calls.mostRecent().args[1] as Record<string, unknown>;
    expect(sent['title']).toBe('Essay four');
    expect('aiGrading' in sent).toBeFalse();
  });

  it('the server refusing a change shows its message', async () => {
    await create(essay());
    group().patchValue({ strictness: 'friendly' });
    spyOn(internals().assignmentApi, 'updateAssignment').and.rejectWith(new HttpErrorResponse({ status: 403,
      error: { success: false, code: 'AI_GRADING_PRO_REQUIRED', message: 'Custom AI grading settings need the Pro plan. Upgrade to change them.' } }));
    const showError = spyOn(internals().alert, 'showError');
    await internals().handleSubmit();
    expect(showError).toHaveBeenCalledWith('Failed to update assignment', 'Custom AI grading settings need the Pro plan. Upgrade to change them.');
  });

  // The page offers "Re-evaluate with the new AI settings?" only after an edit that sent a changed setting (aiGradingSaved).
  it('edit: a saved change to the AI settings announces aiGradingSaved with the assignment id, after updated', async () => {
    await create(essay());
    const order: string[] = [];
    component.updated.subscribe(() => order.push('updated'));
    component.aiGradingSaved.subscribe((id: string) => order.push(`aiGradingSaved:${id}`));
    group().patchValue({ strictness: 'strict' });
    spyOn(internals().assignmentApi, 'updateAssignment').and.resolveTo({ _id: 'a1' });
    spyOn(internals().alert, 'showToast');
    await internals().handleSubmit();
    expect(order).toEqual(['updated', 'aiGradingSaved:a1']);
  });

  it('no aiGradingSaved for an edit without a settings change, a create, or a failed save', async () => {
    await create(essay());
    const saved = jasmine.createSpy('aiGradingSaved');
    component.aiGradingSaved.subscribe(saved);
    component.classForm.patchValue({ className: 'Essay renamed' });
    const update = spyOn(internals().assignmentApi, 'updateAssignment').and.resolveTo({ _id: 'a1' });
    spyOn(internals().alert, 'showToast'); spyOn(internals().alert, 'showError');
    await internals().handleSubmit();
    group().patchValue({ strictness: 'strict' });
    update.and.rejectWith(new HttpErrorResponse({ status: 500 }));
    await internals().handleSubmit();
    TestBed.resetTestingModule();
    await create(); fill();
    component.aiGradingSaved.subscribe(saved);
    group().patchValue({ strictness: 'strict' });
    spyOn(internals().assignmentApi, 'createAssignment').and.resolveTo({ _id: 'x', title: 'Essay three' });
    spyOn(internals().alert, 'showToast');
    await internals().handleSubmit();
    expect(saved).not.toHaveBeenCalled();
  });
});
