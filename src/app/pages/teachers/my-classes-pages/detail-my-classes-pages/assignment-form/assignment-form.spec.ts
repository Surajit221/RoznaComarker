import { GuestSubmissionFeature } from '../../../../../services/guest-submission-feature.service';
import { DraftLimitFeature } from '../../../../../services/draft-limit-feature.service';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpTestingController } from '@angular/common/http/testing';

import { AssignmentForm } from './assignment-form';
import { aiGradingAccessProviders, httpTestingProviders, routedComponentProviders, verifyHttpRequestsAfterEach, referenceFilesOffProviders } from '../../../../../../testing/standalone-test-providers';
import { environment } from '../../../../../../environments/environment';
import { AssignmentApiService, type BackendAssignment } from '../../../../../api/assignment-api.service';
import { AlertService } from '../../../../../services/alert.service';

describe('AssignmentForm', () => {
  afterEach(verifyHttpRequestsAfterEach);
  let component: AssignmentForm;
  let fixture: ComponentFixture<AssignmentForm>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AssignmentForm], providers: [{ provide: GuestSubmissionFeature, useValue: { enabled: () => true, state: () => 'enabled',
        load: () => Promise.resolve(true), settled: () => Promise.resolve('enabled') } },
        // Draft limit off (as with the backend flag off): the form must stay exactly as before.
        { provide: DraftLimitFeature, useValue: { config: signal({ enabled: false, min: 2, max: 10, default: 3 }), load: () => Promise.resolve({ enabled: false, min: 2, max: 10, default: 3 }) } },
        ...aiGradingAccessProviders(), ...routedComponentProviders(), ...httpTestingProviders, ...referenceFilesOffProviders]
    })
    .compileComponents();

    fixture = TestBed.createComponent(AssignmentForm);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
  it('keeps guest submission disabled by default and explains the opt-in', () => {
    expect(component.classForm.get('allowGuestSubmission')?.value).toBeFalse();
    expect(fixture.nativeElement.textContent).toContain('Allow submission without login');
  });

  it('places the guest control first inside Student access with the existing right-hand controls', () => {
    const form: HTMLFormElement = fixture.nativeElement.querySelector('form');
    const card = form.querySelector('fieldset.assignment-settings')!;
    expect(card.querySelector('legend')?.textContent).toBe('Student access');
    const rows = Array.from(card.querySelectorAll('label.assignment-setting'));
    expect(rows.map(row => row.querySelector('strong')?.textContent)).toEqual([
      'Allow submission without login', 'Show marks to students', 'Hide error suggestions from students', 'Allow another draft'
    ]);
    expect(form.querySelectorAll('[formControlName="allowGuestSubmission"]').length).toBe(1);
    expect(rows[0].lastElementChild?.getAttribute('formControlName')).toBe('allowGuestSubmission');
    expect(rows[0].querySelector('small')?.textContent).toBe(
      'Students with the assignment link or QR code can submit using their name and email without creating an account.');
  });

  it('saves the guest opt-in on creation without changing the other student access settings', async () => {
    component.classId = 'class-1';
    component.classForm.patchValue({ className: 'Guest essay', writingType: 'Narrative', startDate: '2099-08-11',
      message: 'Write clearly.', allowGuestSubmission: true, showMarksToStudent: false,
      allowResubmission: true, requireAdaptiveBeforeResubmission: true });
    const create = spyOn((component as any).assignmentApi, 'createAssignment').and.resolveTo({ _id: 'created', title: 'Guest essay' });
    spyOn((component as any).alert, 'showToast');
    await (component as any).handleSubmit();
    expect(create).toHaveBeenCalledOnceWith(jasmine.objectContaining({ allowGuestSubmission: true,
      showMarksToStudent: false, allowResubmission: true, requireAdaptiveBeforeResubmission: true }));
  });

  // The list the client approved (2026-12-19). The text is stored as it is, so an existing entry must never change: "Problem\u2013Solution" has an en dash.
  const GENRES = ['Personal', 'Future Plan', 'Descriptive', 'Narrative', 'Opinion', 'Persuasive', 'Advantages and Disadvantages',
    'Problem\u2013Solution', 'Cause and Effect', 'Compare and Contrast', 'Classification', 'Argumentative', 'For-and-Against', 'Discursive',
    'Report', 'Review', 'Informal Letter/Email', 'Formal Letter/Email', 'Message/Note', 'Postcard', 'Instructional / Process (How-to)'];
  const NEW_GENRES = ['Future Plan', 'Persuasive', 'Cause and Effect', 'Compare and Contrast', 'Classification'];
  const genreSelect = (): HTMLSelectElement => fixture.nativeElement.querySelector('select[formControlName="writingType"]');

  it('lists every genre in the approved order, each stored as its label', () => {
    const options = Array.from(genreSelect().options);
    expect(options[0].value).toBe('');
    expect(options[0].disabled).toBeTrue();
    expect(options.slice(1).map(o => o.value)).toEqual(GENRES);
    expect(options.slice(1).map(o => o.text)).toEqual(GENRES);
  });

  it('creates an assignment with each new genre picked in the dropdown', async () => {
    component.classId = 'class-1';
    const create = spyOn(TestBed.inject(AssignmentApiService), 'createAssignment')
      .and.resolveTo({ _id: 'created', title: 'Genre essay' } as BackendAssignment);
    spyOn(TestBed.inject(AlertService), 'showToast');
    for (const genre of NEW_GENRES) {
      component.classForm.patchValue({ className: 'Genre essay', writingType: '', startDate: '2099-08-11', message: 'Write clearly.' });
      genreSelect().value = genre;
      genreSelect().dispatchEvent(new Event('change'));
      expect(component.classForm.valid).withContext(genre).toBeTrue();
      await component['handleSubmit']();
      expect(create.calls.mostRecent()?.args[0].writingType).withContext(genre).toBe(genre);
    }
    expect(create).toHaveBeenCalledTimes(NEW_GENRES.length);
  });

  it('shows a new genre when its assignment is opened, and keeps it on save', async () => {
    const update = spyOn(TestBed.inject(AssignmentApiService), 'updateAssignment')
      .and.callFake(async (id, body) => ({ ...body, _id: id }) as BackendAssignment);
    spyOn(TestBed.inject(AlertService), 'showToast');
    for (const genre of NEW_GENRES) {
      component.assignment = { _id: 'assignment-1', title: 'Genre essay', writingType: genre, deadline: '2099-08-11', instructions: 'Write clearly.' } as BackendAssignment;
      component['applyAssignmentToForm'](); fixture.detectChanges();
      expect(genreSelect().selectedOptions[0]?.text).withContext(genre).toBe(genre);
      component.classForm.patchValue({ className: 'Genre essay, new title' });
      await component['handleSubmit']();
      const saved = update.calls.mostRecent().args[1];
      expect(saved).withContext(genre).toEqual(jasmine.objectContaining({ title: 'Genre essay, new title', writingType: genre }));
      component.assignment = { _id: 'assignment-1', ...saved } as BackendAssignment;
      component['applyAssignmentToForm'](); fixture.detectChanges();
      expect(genreSelect().value).withContext(`${genre}, reopened`).toBe(genre);
    }
  });

  it('preserves enabled guest access on edit and saves an explicit disable', async () => {
    component.assignment = { _id: 'assignment-1', title: 'Guest essay', writingType: 'Narrative',
      deadline: '2099-08-11', instructions: 'Write clearly.', allowGuestSubmission: true } as any;
    (component as any).applyAssignmentToForm(); fixture.detectChanges();
    expect(component.classForm.value.allowGuestSubmission).toBeTrue();
    component.classForm.patchValue({ allowGuestSubmission: false });
    const update = spyOn((component as any).assignmentApi, 'updateAssignment').and.resolveTo(component.assignment);
    spyOn((component as any).alert, 'showToast');
    await (component as any).handleSubmit();
    expect(update).toHaveBeenCalledOnceWith('assignment-1', jasmine.objectContaining({ allowGuestSubmission: false,
      showMarksToStudent: true, allowResubmission: false, requireAdaptiveBeforeResubmission: false }));
  });

  it('hides the guest option and omits its payload while preserving historical opt-in', async () => {
    spyOn(component.guestFeature, 'enabled').and.returnValue(false);
    spyOn(component.guestFeature, 'state').and.returnValue('disabled');
    spyOn(component.guestFeature, 'settled').and.resolveTo('disabled');
    component.assignment = { _id: 'assignment-1', title: 'Existing essay', writingType: 'Narrative',
      deadline: '2099-08-11', instructions: 'Write clearly.', allowGuestSubmission: true } as any;
    (component as any).applyAssignmentToForm(); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[formControlName="allowGuestSubmission"]')).toBeNull();
    expect(fixture.nativeElement.textContent).not.toContain('Allow submission without login');
    expect(component.classForm.value.allowGuestSubmission).toBeTrue();
    const update = spyOn((component as any).assignmentApi, 'updateAssignment').and.resolveTo(component.assignment);
    spyOn((component as any).alert, 'showToast'); await (component as any).handleSubmit();
    expect(update).toHaveBeenCalled(); expect((update.calls.mostRecent().args[1] as Record<string, unknown>)['allowGuestSubmission']).toBeUndefined();
  });

  it('does not expose a rubric action while creating a writing assignment', () => {
    component.assignment = null;
    (component as any).applyAssignmentToForm();
    fixture.detectChanges();
    const formText = (fixture.nativeElement.querySelector('form') as HTMLElement).textContent || '';
    expect(formText).not.toContain('Add Rubric');
    expect(formText).not.toContain('Edit Rubric');
    expect(fixture.nativeElement.querySelector('app-rubric-designer-modal')).toBeNull();
  });

  it('keeps one rubric entry point when editing a persisted writing assignment', () => {
    component.assignment = { _id: 'writing', title: 'Essay', resourceType: 'essay' } as any;
    (component as any).applyAssignmentToForm();
    fixture.detectChanges();
    const formText = (fixture.nativeElement.querySelector('form') as HTMLElement).textContent || '';
    expect(formText).toContain('Add Rubric');
    expect(formText).not.toContain('Create Rubric');
    expect(formText).not.toContain('Use Existing');

    component.openRubricDesignerDialog();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Use Existing');
    expect(fixture.nativeElement.textContent).toContain('Save to Library');
  });

  it('generates an unsaved assignment rubric once and applies it to the editor', async () => {
    const generated: any = { title: 'AI Rubric', totalPoints: 100,
      levels: [{ title: 'Strong', maxPoints: 100 }, { title: 'Good', maxPoints: 70 }, { title: 'Basic', maxPoints: 40 }],
      criteria: [{ title: 'A', weight: 34, cells: ['a', 'b', 'c'] },
        { title: 'B', weight: 33, cells: ['a', 'b', 'c'] }, { title: 'C', weight: 33, cells: ['a', 'b', 'c'] }] };
    const api = (component as any).assignmentApi;
    const call = spyOn(api, 'generateDraftRubricDesignerFromPrompt').and.resolveTo(generated);
    component.classForm.patchValue({ className: 'Essay', writingType: 'Argumentative', message: 'Write an argument.' });

    await Promise.all([component.onRubricGenerateAi('Assess evidence'), component.onRubricGenerateAi('Assess evidence')]);

    expect(call).toHaveBeenCalledTimes(1);
    expect(component.rubricDesignerForModal?.title).toBe('AI Rubric');
  });

  it('uses safe defaults for new and historical assignments', () => {
    expect(component.classForm.value.showMarksToStudent).toBeTrue();
    expect(component.classForm.value.allowGuestSubmission).toBeFalse();
    expect(component.classForm.value.allowResubmission).toBeFalse();
    expect(component.classForm.value.requireAdaptiveBeforeResubmission).toBeFalse();

    component.assignment = { _id: 'assignment-1', title: 'Historical assignment' } as any;
    (component as any).applyAssignmentToForm();

    expect(component.classForm.value.showMarksToStudent).toBeTrue();
    expect(component.classForm.value.allowGuestSubmission).toBeFalse();
    expect(component.classForm.value.allowResubmission).toBeFalse();
    expect(component.classForm.value.requireAdaptiveBeforeResubmission).toBeFalse();
  });

  it('normalizes the dependent adaptive requirement when another draft is disabled', () => {
    component.classForm.patchValue({ allowResubmission: true, requireAdaptiveBeforeResubmission: true });
    component.classForm.patchValue({ allowResubmission: false });
    component.onAllowResubmissionChange();
    fixture.detectChanges();

    expect(component.classForm.value.requireAdaptiveBeforeResubmission).toBeFalse();
    expect(fixture.nativeElement.textContent).not.toContain('Require Adaptive Learning first');
  });

  it('persists the adaptive requirement only when another draft is enabled', async () => {
    component.assignment = { _id: 'assignment-1', title: 'Essay' } as any;
    component.classForm.patchValue({ className: 'Essay', writingType: 'essay', startDate: '2099-08-11',
      message: 'Write clearly.', allowResubmission: true, requireAdaptiveBeforeResubmission: true });
    const api = (component as any).assignmentApi;
    spyOn(api, 'updateAssignment').and.resolveTo({ _id: 'assignment-1', title: 'Essay' });
    spyOn((component as any).alert, 'showToast');

    await (component as any).handleSubmit();

    expect(api.updateAssignment).toHaveBeenCalledWith('assignment-1', jasmine.objectContaining({
      allowResubmission: true, requireAdaptiveBeforeResubmission: true
    }));
  });

  it('shows update success only after the API resolves successfully', async () => {
    component.assignment = { _id: 'assignment-1', title: 'Essay' } as any;
    component.classForm.patchValue({ className: 'Essay', writingType: 'essay',
      startDate: '2099-08-11', message: 'Write clearly.' });
    const api = (component as any).assignmentApi;
    const alert = (component as any).alert;
    spyOn(api, 'updateAssignment').and.resolveTo({ _id: 'assignment-1', title: 'Essay' });
    const toast = spyOn(alert, 'showToast');

    await (component as any).handleSubmit();

    expect(api.updateAssignment).toHaveBeenCalled();
    expect(toast).toHaveBeenCalledOnceWith('Assignment updated successfully', 'success');
  });

  it('updates a resource assignment deadline through the Assignment API without requiring writing fields', async () => {
    component.assignment = { _id: 'copied-flashcard', title: 'Solar System', resourceType: 'flashcard',
      resourceId: 'set-1', deadline: null } as any;
    (component as any).applyAssignmentToForm();
    component.classForm.patchValue({ className: 'Solar System', startDate: '2099-09-18', message: '' });
    const api = (component as any).assignmentApi;
    spyOn(api, 'updateAssignment').and.resolveTo({ ...component.assignment, deadline: '2099-09-18T23:59:59.999Z' });
    spyOn((component as any).alert, 'showToast');

    await (component as any).handleSubmit();

    expect(api.updateAssignment).toHaveBeenCalledOnceWith('copied-flashcard', jasmine.objectContaining({
      deadline: new Date('2099-09-18T23:59:59.999').toISOString()
    }));
    expect(api.updateAssignment.calls.mostRecent().args[1].resourceId).toBeUndefined();
    expect(api.updateAssignment.calls.mostRecent().args[1].writingType).toBeUndefined();
    expect(api.updateAssignment.calls.mostRecent().args[1].allowResubmission).toBeUndefined();
  });

  // The form's private members these tests drive (the older tests above use 'as any').
  const internals = () => component as unknown as { assignmentApi: AssignmentApiService; alert: AlertService; applyAssignmentToForm(): void; handleSubmit(): Promise<void> };

  it('"Hide error suggestions from students" is off by default for new and historical assignments', () => {
    expect(component.classForm.value.hideSuggestionsFromStudents).toBeFalse();
    const box: HTMLInputElement = fixture.nativeElement.querySelector('fieldset.assignment-settings input[formControlName="hideSuggestionsFromStudents"]');
    expect(box.checked).toBeFalse();
    expect(box.closest('label')!.querySelector('small')!.textContent).toContain('You always see everything.');
    component.assignment = { _id: 'assignment-1', title: 'Historical assignment' } as never;
    internals().applyAssignmentToForm();
    expect(component.classForm.value.hideSuggestionsFromStudents).toBeFalse();
  });

  it('sends the setting on create and on edit, and loads it on edit', async () => {
    component.classId = 'class-1';
    component.classForm.patchValue({ className: 'Essay', writingType: 'Narrative', startDate: '2099-08-11', message: 'Write clearly.', hideSuggestionsFromStudents: true });
    const api = internals().assignmentApi;
    const create = spyOn(api, 'createAssignment').and.resolveTo({ _id: 'created', title: 'Essay' } as BackendAssignment);
    spyOn(internals().alert, 'showToast');
    await internals().handleSubmit();
    expect(create).toHaveBeenCalledOnceWith(jasmine.objectContaining({ hideSuggestionsFromStudents: true }));
    component.assignment = { _id: 'assignment-1', title: 'Essay', writingType: 'Narrative', deadline: '2099-08-11', instructions: 'Write clearly.',
      hideSuggestionsFromStudents: true } as never;
    internals().applyAssignmentToForm(); fixture.detectChanges();
    expect(component.classForm.value.hideSuggestionsFromStudents).toBeTrue();
    expect(component.hasUnsavedChanges()).toBeFalse();
    component.classForm.patchValue({ hideSuggestionsFromStudents: false });
    expect(component.hasUnsavedChanges()).toBeTrue();
    const update = spyOn(api, 'updateAssignment').and.resolveTo(component.assignment);
    await internals().handleSubmit();
    expect(update).toHaveBeenCalledOnceWith('assignment-1', jasmine.objectContaining({ hideSuggestionsFromStudents: false }));
  });

  it('flashcard and worksheet assignments neither show nor send the setting', async () => {
    for (const resourceType of ['flashcard', 'worksheet']) {
      component.assignment = { _id: resourceType, title: 'Resource', resourceType, resourceId: 'r1', deadline: null } as never;
      internals().applyAssignmentToForm(); fixture.detectChanges();
      expect(fixture.nativeElement.textContent).not.toContain('Hide error suggestions');
    }
    component.classForm.patchValue({ className: 'Resource', startDate: '2099-09-18', message: '' });
    const api = internals().assignmentApi;
    const update = spyOn(api, 'updateAssignment').and.resolveTo(component.assignment as unknown as BackendAssignment);
    spyOn(internals().alert, 'showToast');
    await internals().handleSubmit();
    expect('hideSuggestionsFromStudents' in update.calls.mostRecent().args[1]).toBeFalse();
  });

  it('renders writing-only controls only for writing assignments', () => {
    component.assignment={_id:'writing',title:'Essay',resourceType:'essay',deadline:'2099-01-01'} as any;(component as any).applyAssignmentToForm();fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Allow another draft');
    component.classForm.patchValue({allowResubmission:true});fixture.detectChanges();expect(fixture.nativeElement.textContent).toContain('Require Adaptive Learning first');
    for(const resourceType of ['flashcard','worksheet']){component.assignment={_id:resourceType,title:'Resource',resourceType,deadline:null} as any;(component as any).applyAssignmentToForm();fixture.detectChanges();const text=fixture.nativeElement.textContent;expect(text).not.toContain('Allow another draft');expect(text).not.toContain('Adaptive Learning');expect(text).not.toContain('Rubric');expect(text).toContain('Deadline');}
  });

  it('does not show create success when the API rejects', async () => {
    component.classId = 'class-1';
    component.assignment = null;
    component.classForm.patchValue({ className: 'Essay', writingType: 'essay',
      startDate: '2099-08-11', message: 'Write clearly.' });
    const api = (component as any).assignmentApi;
    const alert = (component as any).alert;
    spyOn(api, 'createAssignment').and.rejectWith(new Error('Save failed'));
    const toast = spyOn(alert, 'showToast');
    spyOn(alert, 'showError');

    await (component as any).handleSubmit();

    expect(toast).not.toHaveBeenCalled();
  });

  it('shows create success after the API resolves successfully', async () => {
    component.classId = 'class-1';
    component.assignment = null;
    component.classForm.patchValue({ className: 'Essay', writingType: 'essay',
      startDate: '2099-08-11', message: 'Write clearly.' });
    const api = (component as any).assignmentApi;
    const alert = (component as any).alert;
    const create = spyOn(api, 'createAssignment').and.resolveTo({ _id: 'assignment-2', title: 'Essay' });
    const toast = spyOn(alert, 'showToast');

    await (component as any).handleSubmit();

    expect(toast).toHaveBeenCalledOnceWith('Assignment created successfully', 'success');
    expect((create.calls.mostRecent().args[0] as any).rubrics).toBeUndefined();
  });

  it('copies a selected saved rubric into the assignment without retaining nested references', async () => {
    const saved: any = { _id: 'saved-1', name: 'Argument Rubric', rubricData: { totalPoints: 100, criteria: [
      { name: 'Evidence', weight: 33, levels: [{ title: 'Strong', score: 4, description: 'Strong evidence' }, { title: 'Developing', score: 2, description: 'Developing evidence' }] },
      { name: 'Organization', weight: 33, levels: [{ title: 'Strong', score: 4, description: 'Strong organization' }, { title: 'Developing', score: 2, description: 'Developing organization' }] },
      { name: 'Language', weight: 34, levels: [{ title: 'Strong', score: 4, description: 'Strong language' }, { title: 'Developing', score: 2, description: 'Developing language' }] }
    ] } };

    await component.useExistingRubric(saved);
    component.rubricDesignerForModal!.criteria[0].cells[0] = 'Assignment-only edit';

    expect(saved.rubricData.criteria[0].levels[0].description).toBe('Strong evidence');
    expect(component.isRubricSelectorOpen).toBeFalse();
  });

  it('requires confirmation before replacing an assignment rubric', async () => {
    component.rubricDesignerForModal = { title: 'Current', totalPoints: 100, levels: [], criteria: [] };
    const confirm = spyOn((component as any).alert, 'showConfirm').and.resolveTo(false);
    const saved: any = { _id: 'saved-1', name: 'Replacement', rubricData: { totalPoints: 100, criteria: [] } };

    await component.useExistingRubric(saved);

    expect(confirm).toHaveBeenCalled();
    expect(component.rubricDesignerForModal.title).toBe('Current');
  });

  it('saves an unsaved assignment rubric through the reusable library endpoint once', async () => {
    component.assignment = null;
    component.classForm.patchValue({ writingType: 'Argumentative' });
    component.libraryName = 'Reusable';
    component.rubricDesignerForModal = { title: 'Rubric', totalPoints: 100,
      levels: [{ title: 'Strong', maxPoints: 4 }, { title: 'Developing', maxPoints: 2 }],
      criteria: ['Evidence', 'Organization', 'Language'].map((title, i) => ({ title, weight: i === 2 ? 34 : 33, cells: ['Strong', 'Developing'] })) };
    const api = (component as any).rubricApi;
    const create = spyOn(api, 'createSavedRubric').and.resolveTo({ _id: 'saved-1', name: 'Reusable', rubricData: {} });

    await component.saveCurrentRubricToLibrary();

    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(jasmine.objectContaining({ name: 'Reusable', writingType: 'Argumentative' }));
  });

  it('saves the current Rubric B editor state for an existing assignment while persisted Rubric A remains unchanged', async () => {
    const persistedRubricA: any = { totalPoints: 100, criteria: [
      { name: 'Persisted A', weight: 33, levels: [{ title: 'Strong', score: 4, description: 'Persisted A strong' }, { title: 'Developing', score: 2, description: 'Persisted A developing' }] },
      { name: 'Organization A', weight: 33, levels: [{ title: 'Strong', score: 4, description: 'A' }, { title: 'Developing', score: 2, description: 'A' }] },
      { name: 'Language A', weight: 34, levels: [{ title: 'Strong', score: 4, description: 'A' }, { title: 'Developing', score: 2, description: 'A' }] }
    ] };
    component.assignment = { _id: 'assignment-1', title: 'Existing', writingType: 'Argumentative', rubrics: persistedRubricA } as any;
    component.libraryName = 'Current editor copy';
    component.rubricDesignerForModal = { title: 'Rubric B', totalPoints: 100,
      levels: [{ title: 'Excellent B', maxPoints: 5 }, { title: 'Developing B', maxPoints: 2 }],
      criteria: [
        { title: 'Current B', weight: 33, cells: ['Current B strong', 'Current B developing'] },
        { title: 'Organization B', weight: 33, cells: ['B', 'B'] },
        { title: 'Language B', weight: 34, cells: ['B', 'B'] }
      ] };
    const api = (component as any).rubricApi;
    const create = spyOn(api, 'createSavedRubric').and.callFake(async (payload: any) => ({ _id: 'saved-b', name: payload.name, rubricData: payload.rubricData }));
    const fromAssignment = spyOn(api, 'saveFromAssignment');

    await component.saveCurrentRubricToLibrary();

    const libraryPayload: any = create.calls.mostRecent().args[0];
    expect(create).toHaveBeenCalledTimes(1);
    expect(fromAssignment).not.toHaveBeenCalled();
    expect(libraryPayload.rubricData.criteria[0]).toEqual(jasmine.objectContaining({ name: 'Current B' }));
    expect(libraryPayload.rubricData.criteria[0].levels[0]).toEqual(jasmine.objectContaining({ title: 'Excellent B', description: 'Current B strong' }));
    expect((component.assignment as any).rubrics).toBe(persistedRubricA);
    expect((component.assignment as any).rubrics.criteria[0].name).toBe('Persisted A');

    component.rubricDesignerForModal.criteria[0].cells[0] = 'Later editor mutation';
    expect(libraryPayload.rubricData.criteria[0].levels[0].description).toBe('Current B strong');
  });

  it('saves a selected rubric after editor modifications rather than the original saved template', async () => {
    const selected: any = { _id: 'saved-a', name: 'Saved A', rubricData: { totalPoints: 100, criteria: [
      { name: 'Selected A', weight: 33, levels: [{ title: 'Strong', score: 4, description: 'Original selected text' }, { title: 'Developing', score: 2, description: 'Original' }] },
      { name: 'Organization', weight: 33, levels: [{ title: 'Strong', score: 4, description: 'Original' }, { title: 'Developing', score: 2, description: 'Original' }] },
      { name: 'Language', weight: 34, levels: [{ title: 'Strong', score: 4, description: 'Original' }, { title: 'Developing', score: 2, description: 'Original' }] }
    ] } };
    await component.useExistingRubric(selected);
    component.rubricDesignerForModal!.criteria[0].title = 'Modified selected B';
    component.rubricDesignerForModal!.criteria[0].cells[0] = 'Modified editor text';
    component.libraryName = 'Modified copy';
    const api = (component as any).rubricApi;
    const create = spyOn(api, 'createSavedRubric').and.callFake(async (payload: any) => ({ _id: 'saved-b', name: payload.name, rubricData: payload.rubricData }));

    await component.saveCurrentRubricToLibrary();

    const payload: any = create.calls.mostRecent().args[0];
    expect(payload.rubricData.criteria[0].name).toBe('Modified selected B');
    expect(payload.rubricData.criteria[0].levels[0].description).toBe('Modified editor text');
    expect(selected.rubricData.criteria[0].name).toBe('Selected A');
    expect(selected.rubricData.criteria[0].levels[0].description).toBe('Original selected text');
  });
});

describe('AssignmentForm guest flag with the real availability service', () => {
  const status = `${environment.apiUrl}/guest/status`;
  let fixture: ComponentFixture<AssignmentForm>, form: AssignmentForm, http: HttpTestingController;
  let create: jasmine.Spy, update: jasmine.Spy, alerts: { toast: jasmine.Spy; error: jasmine.Spy; warning: jasmine.Spy };

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [AssignmentForm], providers: [...aiGradingAccessProviders(), ...routedComponentProviders(), ...httpTestingProviders, ...referenceFilesOffProviders,
      // These tests drive the guest availability request by hand; the draft limit is off here (no request of its own).
      { provide: DraftLimitFeature, useValue: { config: signal({ enabled: false, min: 2, max: 10, default: 3 }), load: () => Promise.resolve({ enabled: false, min: 2, max: 10, default: 3 }) } }] }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AssignmentForm); form = fixture.componentInstance;
    const api = TestBed.inject(AssignmentApiService), alert = TestBed.inject(AlertService);
    create = spyOn(api, 'createAssignment').and.resolveTo({ _id: 'created', title: 'Essay' } as BackendAssignment);
    update = spyOn(api, 'updateAssignment').and.callFake(async (id: string) => ({ _id: id, title: 'Essay' } as BackendAssignment));
    alerts = { toast: spyOn(alert, 'showToast'), error: spyOn(alert, 'showError'), warning: spyOn(alert, 'showWarning') };
    // Closing resets the form and refreshes availability; stub it so only status requests made by the save are counted.
    spyOn(form, 'closeDialog');
  });
  afterEach(() => { http.verify(); fixture.destroy(); });

  /** Answers the status check made when the form opens. */
  const submit = () => (form as unknown as { handleSubmit(): Promise<void> }).handleSubmit();
  async function open(answer: { data: { enabled: boolean } } | 'fail', assignment: BackendAssignment | null = null) {
    form.classId = 'class-1'; form.assignment = assignment; fixture.detectChanges();
    const request = http.expectOne(status);
    if (answer === 'fail') request.flush({}, { status: 503, statusText: 'Unavailable' }); else request.flush(answer);
    await fixture.whenStable(); fixture.detectChanges();
    form.classForm.patchValue({ className: 'Guest essay', writingType: 'Narrative', startDate: '2099-08-11', message: 'Write clearly.' });
  }
  /** Saves, answering any status retry made at save time; returns how many retries there were. */
  async function save(retry?: { data: { enabled: boolean } } | 'fail') {
    const saving = submit();
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    const retries = http.match(status);
    retries.forEach(request => retry === 'fail' || !retry ? request.flush({}, { status: 503, statusText: 'Unavailable' }) : request.flush(retry));
    await saving;
    return retries.length;
  }
  const sent = (spy: jasmine.Spy) => spy.calls.mostRecent().args.at(-1) as Record<string, unknown>;
  const existing = (allowGuestSubmission: boolean) => ({ _id: 'assignment-1', title: 'Guest essay', writingType: 'Narrative',
    deadline: '2099-08-11', instructions: 'Write clearly.', allowGuestSubmission } as BackendAssignment);

  it('keeps the ticked option when another form instance refresh fails, retrying at save (the reported bug)', async () => {
    await open({ data: { enabled: true } });
    form.classForm.patchValue({ allowGuestSubmission: true });
    const refresh = TestBed.inject(GuestSubmissionFeature).load(); // the other assignment form on the page resets
    http.expectOne(status).flush({}, { status: 503, statusText: 'Unavailable' }); await refresh;
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[formControlName="allowGuestSubmission"]')).toBeTruthy(); // still shown
    expect(await save({ data: { enabled: true } })).toBe(1);
    expect(create).toHaveBeenCalledOnceWith(jasmine.objectContaining({ allowGuestSubmission: true }));
    expect(alerts.error).not.toHaveBeenCalled();
  });

  it('blocks the save instead of silently saving false when enabling cannot be confirmed', async () => {
    await open({ data: { enabled: true } });
    form.classForm.patchValue({ allowGuestSubmission: true });
    const refresh = TestBed.inject(GuestSubmissionFeature).load();
    http.expectOne(status).flush({}, { status: 503, statusText: 'Unavailable' }); await refresh;
    expect(await save('fail')).toBe(1);
    expect(create).not.toHaveBeenCalled();
    expect(alerts.error).toHaveBeenCalledOnceWith('Guest setting not saved',
      "Couldn't confirm whether submission without login is available. Check your connection and try again.");
    expect(form.isSubmitting).toBeFalse(); expect(alerts.toast).not.toHaveBeenCalled();
  });

  it('always sends a teacher switching guest access off, even while availability is unavailable', async () => {
    await open('fail', existing(true));
    form.classForm.patchValue({ allowGuestSubmission: false });
    await save('fail');
    expect(update).toHaveBeenCalledTimes(1); expect(sent(update)['allowGuestSubmission']).toBe(false);
  });

  it('saves unrelated edits while unavailable and leaves the stored guest setting untouched', async () => {
    await open('fail', existing(true));
    form.classForm.patchValue({ className: 'Renamed essay' });
    await save('fail');
    expect(update).toHaveBeenCalledTimes(1); expect(sent(update)['allowGuestSubmission']).toBeUndefined();
    expect(alerts.error).not.toHaveBeenCalled();
  });

  it('shows the one-line hint instead of the checkbox when the setting could not be loaded', async () => {
    await open('fail', existing(true));
    const host: HTMLElement = fixture.nativeElement;
    expect(host.querySelector('[formControlName="allowGuestSubmission"]')).toBeNull();
    expect(host.textContent).toContain("Couldn't load the 'submission without login' setting. It will be left as it is.");
  });

  it('saves without the flag and warns when the option was ticked but is now explicitly turned off', async () => {
    await open({ data: { enabled: true } });
    form.classForm.patchValue({ allowGuestSubmission: true });
    const refresh = TestBed.inject(GuestSubmissionFeature).load();
    http.expectOne(status).flush({ data: { enabled: false } }); await refresh;
    expect(await save()).toBe(0); // explicit answer is known: no retry
    expect(create).toHaveBeenCalledTimes(1); expect(sent(create)['allowGuestSubmission']).toBeUndefined();
    expect(alerts.warning).toHaveBeenCalledOnceWith('Assignment saved without guest access',
      "Saved without 'submission without login': it's currently turned off.");
    expect(alerts.toast).not.toHaveBeenCalled();
  });

  it('waits for a still-pending opening check before building the request', async () => {
    form.classId = 'class-1'; fixture.detectChanges();
    form.classForm.patchValue({ className: 'Guest essay', writingType: 'Narrative', startDate: '2099-08-11',
      message: 'Write clearly.', allowGuestSubmission: true });
    const saving = submit();
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    expect(create).not.toHaveBeenCalled(); // nothing is sent while availability is unknown
    http.expectOne(status).flush({ data: { enabled: true } }); await saving;
    expect(create).toHaveBeenCalledOnceWith(jasmine.objectContaining({ allowGuestSubmission: true }));
  });

  it('makes no extra status request on a normal save', async () => {
    await open({ data: { enabled: true } });
    form.classForm.patchValue({ allowGuestSubmission: false });
    expect(await save()).toBe(0);
    expect(sent(create)['allowGuestSubmission']).toBe(false); expect(alerts.toast).toHaveBeenCalledOnceWith('Assignment created successfully', 'success');
  });
});
