import { signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { AssignmentForm } from './assignment-form';
import { GuestSubmissionFeature } from '../../../../../services/guest-submission-feature.service';
import { DraftLimitFeature } from '../../../../../services/draft-limit-feature.service';
import { RubricLibraryStateService } from '../../../../../services/rubric-library-state.service';
import { ReferenceFilesApiService, type ReferenceFileView } from '../../../../../api/reference-files-api.service';
import { AssignmentApiService, type BackendAssignment } from '../../../../../api/assignment-api.service';
import { RubricApiService, type ParsedRubric, type SavedRubric } from '../../../../../api/rubric-api.service';
import { AlertService } from '../../../../../services/alert.service';
import type { MissingRubricOutcome, ReferenceFilesField, RubricStepOutcome } from '../../../../../components/teacher/reference-files-field/reference-files-field';
import type { RubricDesigner } from '../../../../../models/submission-feedback.model';
import { aiGradingAccessProviders, httpTestingProviders, routedComponentProviders, verifyHttpRequestsAfterEach } from '../../../../../../testing/standalone-test-providers';

// The rubric in the assignment form: what is (and is not) saved yet, a rubric from a file that can't be read back, and what happens when
// an uploaded file gave no rubric. The reference files field is tested on its own; here its steps are spied on. Made-up data.
describe('AssignmentForm rubric', () => {
  afterEach(verifyHttpRequestsAfterEach);
  let fixture: ComponentFixture<AssignmentForm>, component: AssignmentForm;
  let refApi: jasmine.SpyObj<ReferenceFilesApiService>;
  let alert: AlertService, api: AssignmentApiService, toast: jasmine.Spy, warning: jasmine.Spy;
  const settle = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };
  const tooMany = () => new HttpErrorResponse({ status: 429, error: { message: 'Too many requests.' } });

  const designer = (first = 'From the file'): RubricDesigner => ({ title: 'Rubric', totalPoints: 100,
    levels: [{ title: 'High', maxPoints: 2 }, { title: 'Low', maxPoints: 1 }],
    criteria: [first, 'Structure', 'Grammar'].map((title, i) => ({ title, weight: [50, 30, 20][i], cells: ['Good', 'Weak'] })) });
  const rubrics = (first: string) => ({ totalPoints: 100, criteria: [first, 'Structure', 'Grammar'].map((name, i) => ({ id: `id-${i}`, name,
    weight: [50, 30, 20][i], levels: [{ title: 'High', score: 2, description: 'Good' }, { title: 'Low', score: 1, description: 'Weak' }] })) });
  const assignment = (value: object) => value as BackendAssignment;
  const form = () => component as unknown as { handleSubmit(): Promise<void>; applyAssignmentToForm(): void };
  const field = () => component.referenceFiles as ReferenceFilesField;
  const names = (value: BackendAssignment) => value.rubrics?.criteria.map((row: { name: string }) => row.name);

  beforeEach(async () => {
    refApi = jasmine.createSpyObj<ReferenceFilesApiService>('ReferenceFilesApiService', ['config', 'list', 'upload', 'draftRubric', 'applyRubric']);
    refApi.config.and.resolveTo({ enabled: true, maxFiles: 5, maxFileBytes: 10 * 1024 * 1024 });
    refApi.list.and.resolveTo({ files: [], classFiles: [], limits: { maxFiles: 5, maxFileBytes: 1 } });
    await TestBed.configureTestingModule({
      imports: [AssignmentForm],
      providers: [{ provide: GuestSubmissionFeature, useValue: { enabled: () => true, state: () => 'enabled', load: () => Promise.resolve(true), settled: () => Promise.resolve('enabled') } },
        { provide: DraftLimitFeature, useValue: { config: signal({ enabled: false, min: 2, max: 10, default: 3 }), load: () => Promise.resolve({ enabled: false, min: 2, max: 10, default: 3 }) } },
        { provide: ReferenceFilesApiService, useValue: refApi }, ...aiGradingAccessProviders(), ...routedComponentProviders(), ...httpTestingProviders]
    }).compileComponents();
    fixture = TestBed.createComponent(AssignmentForm);
    component = fixture.componentInstance;
    component.classId = 'class-1';
    fixture.detectChanges(); await settle(); fixture.detectChanges();
    alert = TestBed.inject(AlertService); api = TestBed.inject(AssignmentApiService);
    toast = spyOn(alert, 'showToast'); warning = spyOn(alert, 'showWarning'); spyOn(alert, 'showError');
  });

  function edit(first: string | null = 'Old criterion') {
    component.assignment = assignment({ _id: 'a1', title: 'River essay', writingType: 'Argumentative', deadline: '2099-08-11',
      instructions: 'Argue for or against the bridge.', ...(first ? { rubrics: rubrics(first) } : {}) });
    form().applyAssignmentToForm(); fixture.detectChanges();
  }

  it('Edit assignment: adding a rubric to the form says it still needs Update, and never that it was saved', async () => {
    edit(null);
    const update = spyOn(api, 'updateAssignment');
    await component.onRubricDesignerSave(designer());
    expect(update).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledOnceWith('Rubric added to this form. Choose Update to save it.', 'info');
    expect(component.hasUnsavedChanges()).toBeTrue();
    expect(component.isRubricDialogOpen).toBeFalse();
  });

  describe('Import file', () => {
    const file = new File(['x'], 'Writing Marking Criteria.docx');
    const parsed = (weights = [34, 33, 33]): ParsedRubric => ({ title: 'Rubric', totalPoints: 100, levels: [5, 4, 3, 2, 1].map(score => ({ name: String(score), score })),
      criteria: ['TASK RESPONSE', 'GRAMMAR', 'VOCABULARY'].map((title, i) => ({ title, weight: weights[i], descriptions: [5, 4, 3, 2, 1].map(mark => `${title} ${mark}`) })) });
    let parse: jasmine.Spy, update: jasmine.Spy;
    beforeEach(() => {
      edit();
      parse = spyOn(TestBed.inject(RubricApiService), 'parseRubricTemplate').and.resolveTo(parsed());
      update = spyOn(api, 'updateAssignment').and.resolveTo(assignment({ _id: 'a1', title: 'River essay' }));
      spyOn(api, 'uploadRubricFile');
    });

    it('fills the editor and saves nothing; the form is unsaved and says the weights are equal', async () => {
      await component.onRubricFileAttach(file);
      expect(parse).toHaveBeenCalledOnceWith(file);
      expect(component.rubricEditor?.rubricLevels).toEqual([5, 4, 3, 2, 1].map(mark => ({ title: String(mark), maxPoints: mark })));
      expect(component.rubricEditor?.rubricCriteriaRows.map(row => [row.title, row.weight, row.cells[0]])).toEqual(
        [['TASK RESPONSE', 34, 'TASK RESPONSE 5'], ['GRAMMAR', 33, 'GRAMMAR 5'], ['VOCABULARY', 33, 'VOCABULARY 5']]);
      expect(api.uploadRubricFile).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
      expect(component.hasUnsavedChanges()).toBeTrue();
      expect(toast).toHaveBeenCalledOnceWith('Rubric imported, not saved yet. All criteria have equal weights. Review it, then choose Update to save it.', 'info');
    });

    it('Update sends the imported rubric with its own marks', async () => {
      await component.onRubricFileAttach(file);
      await form().handleSubmit();
      const sent = (update.calls.mostRecent().args[1] as { rubrics: { totalPoints: number; criteria: { name: string; weight: number; levels: { score: number }[] }[] } }).rubrics;
      expect(sent.totalPoints).toBe(100);
      expect(sent.criteria.map(row => [row.name, row.weight, row.levels.map(level => level.score)])).toEqual(
        [['TASK RESPONSE', 34, [5, 4, 3, 2, 1]], ['GRAMMAR', 33, [5, 4, 3, 2, 1]], ['VOCABULARY', 33, [5, 4, 3, 2, 1]]]);
    });

    it('replaces a bigger rubric completely: nothing of it is left in the editor or in what Update sends', async () => {
      component.assignment = assignment({ _id: 'a1', title: 'River essay', writingType: 'Argumentative', deadline: '2099-08-11', instructions: 'Argue for or against the bridge.', rubrics: { totalPoints: 100,
        criteria: Array.from({ length: 6 }, (_, i) => ({ id: `old-${i}`, name: `OLD criterion ${i}`, weight: [35, 25, 15, 10, 10, 5][i],
        levels: Array.from({ length: 5 }, (_l, j) => ({ title: `OLD level ${j}`, score: 50 - j * 10, description: `OLD text ${i}.${j}` })) })) } });
      form().applyAssignmentToForm(); fixture.detectChanges();
      expect(JSON.stringify(component.rubricDesignerForModal)).toContain('OLD criterion 5');
      const small = parsed(); small.levels = small.levels.slice(0, 3); small.criteria.forEach(row => { row.descriptions = row.descriptions.slice(0, 3); });
      parse.and.resolveTo(small);
      await component.onRubricFileAttach(file);
      const editor = component.rubricEditor!;
      expect([editor.rubricLevels.length, editor.rubricCriteriaRows.map(row => [row.title, row.weight, row.id, row.cells.length])]).toEqual(
        [3, [['TASK RESPONSE', 34, undefined, 3], ['GRAMMAR', 33, undefined, 3], ['VOCABULARY', 33, undefined, 3]]]);
      expect(JSON.stringify([editor.rubricDesignerTitle, editor.rubricLevels, editor.rubricCriteriaRows])).not.toContain('OLD');
      await form().handleSubmit();
      expect(JSON.stringify(update.calls.mostRecent().args[1])).toContain('TASK RESPONSE');
      expect(JSON.stringify(update.calls.mostRecent().args[1])).not.toContain('OLD');
    });

    it('weights from the file are not called equal', async () => {
      parse.and.resolveTo(parsed([50, 30, 20]));
      await component.onRubricFileAttach(file);
      expect(toast).toHaveBeenCalledOnceWith('Rubric imported, not saved yet. Review it, then choose Update to save it.', 'info');
    });

    it('a refused file shows the reason and keeps the current rubric', async () => {
      parse.and.rejectWith(new HttpErrorResponse({ status: 422, error: { message: 'A mark in this Word rubric is a range.' } }));
      await component.onRubricFileAttach(file);
      expect(alert.showError).toHaveBeenCalledOnceWith('Unable to import rubric', 'A mark in this Word rubric is a range.');
      expect(component.rubricDesignerForModal?.criteria[0].title).toBe('Old criterion');
      expect(component.hasUnsavedChanges()).toBeFalse();
    });

    describe('with a PDF', () => {
      const pdf = new File(['x'], 'rubric.pdf', { type: 'application/pdf' });
      it('fills the editor with the teacher\'s marks and names, and saves nothing', async () => {
        await component.onRubricFileAttach(pdf);
        expect(parse).toHaveBeenCalledOnceWith(pdf);
        expect(component.rubricEditor?.rubricLevels.map(level => level.maxPoints)).toEqual([5, 4, 3, 2, 1]);
        expect(component.rubricEditor?.rubricCriteriaRows.map(row => row.title)).toEqual(['TASK RESPONSE', 'GRAMMAR', 'VOCABULARY']);
        expect(update).not.toHaveBeenCalled();
        expect(component.hasUnsavedChanges()).toBeTrue();
        expect(component.isRubricImporting).toBeFalse();
      });

      it('an answer that arrives after Cancel is ignored, and a new import can start', async () => {
        let answer!: (value: ParsedRubric) => void;
        parse.and.returnValue(new Promise<ParsedRubric>(resolve => { answer = resolve; }));
        const pending = component.onRubricFileAttach(pdf);
        expect(component.isRubricImporting).toBeTrue();
        component.closeRubricDesignerDialog();
        expect(component.isRubricImporting).toBeFalse();
        answer(parsed()); await pending;
        expect(component.rubricDesignerForModal?.criteria[0].title).toBe('Old criterion');
        expect(component.hasUnsavedChanges()).toBeFalse();
        expect(toast).not.toHaveBeenCalled();
      });
    });

    it('an answer that arrives after the form moved to another assignment is ignored', async () => {
      let answer!: (value: ParsedRubric) => void;
      parse.and.returnValue(new Promise<ParsedRubric>(resolve => { answer = resolve; }));
      const pending = component.onRubricFileAttach(file);
      component.assignment = assignment({ _id: 'a2', title: 'Other', rubrics: rubrics('Other criterion') });
      form().applyAssignmentToForm();
      answer(parsed()); await pending;
      expect(component.rubricDesignerForModal?.criteria[0].title).toBe('Other criterion');
      expect(toast).not.toHaveBeenCalled();
    });
  });

  describe('a rubric applied from a file, when the assignment cannot be read back (429)', () => {
    function uploads(step: () => Promise<RubricStepOutcome>) {
      spyOn(field(), 'hasStaged').and.returnValue(true);
      spyOn(field(), 'uploadStaged').and.resolveTo({ uploaded: [{ id: 'f1' } as ReferenceFileView], failed: [] });
      spyOn(field(), 'waitUntilRead').and.resolveTo();
      spyOn(field(), 'runRubricStep').and.callFake(step);
    }
    const apply = async (): Promise<RubricStepOutcome> => { field().rubricApplied.emit(designer()); await settle(); return 'done'; };

    it('create: the page gets the assignment with the applied rubric, so it does not ask for one again', async () => {
      component.classForm.patchValue({ className: 'River essay', writingType: 'Argumentative', startDate: '2099-08-11', message: 'Argue for or against the bridge.' });
      uploads(apply);
      spyOn(api, 'createAssignment').and.resolveTo(assignment({ _id: 'new-1', title: 'River essay' }));
      spyOn(api, 'getAssignmentByIdForTeacher').and.rejectWith(tooMany());
      const seen: BackendAssignment[] = []; component.created.subscribe(value => seen.push(value));
      await form().handleSubmit();
      expect(seen.length).toBe(1);
      expect(seen[0]._id).toBe('new-1');
      expect(names(seen[0])).toEqual(['From the file', 'Structure', 'Grammar']);
      expect(seen[0].rubrics.criteria.map((row: { weight: number }) => row.weight)).toEqual([50, 30, 20]);
    });

    it('update: the page gets the applied rubric, not the one from before it', async () => {
      edit();
      uploads(apply);
      spyOn(api, 'updateAssignment').and.resolveTo(assignment({ _id: 'a1', title: 'River essay', rubrics: rubrics('Old criterion') }));
      spyOn(api, 'getAssignmentByIdForTeacher').and.rejectWith(tooMany());
      const seen: BackendAssignment[] = []; component.updated.subscribe(value => seen.push(value));
      await form().handleSubmit();
      expect(names(seen[0])).toEqual(['From the file', 'Structure', 'Grammar']);
    });

    it('update: a rubric changed after it was applied is never replaced by the older one from the file', async () => {
      edit();
      spyOn(api, 'getAssignmentByIdForTeacher').and.rejectWith(tooMany());
      field().rubricApplied.emit(designer()); await settle();
      await component.onRubricDesignerSave(designer('Changed later'));
      spyOn(api, 'updateAssignment').and.resolveTo(assignment({ _id: 'a1', title: 'River essay', rubrics: rubrics('Changed later') }));
      const seen: BackendAssignment[] = []; component.updated.subscribe(value => seen.push(value));
      await form().handleSubmit();
      expect(names(seen[0])).toEqual(['Changed later', 'Structure', 'Grammar']);
    });

    it('edit: the form shows the applied rubric (not "Add Rubric"); Update leaves the saved one alone unless the teacher changes it', async () => {
      edit();
      const read = spyOn(api, 'getAssignmentByIdForTeacher').and.rejectWith(tooMany());
      const update = spyOn(api, 'updateAssignment').and.resolveTo(assignment({ _id: 'a1', rubrics: rubrics('From the file') }));
      const sent = () => (update.calls.mostRecent().args[1] as { rubrics?: { criteria: { name: string }[] } }).rubrics;
      field().rubricApplied.emit(designer()); await settle(); fixture.detectChanges();
      expect(read).toHaveBeenCalledTimes(1);
      expect((fixture.nativeElement as HTMLElement).querySelector('.rubric-action')!.textContent).toContain('Edit Rubric');
      expect(component.rubricDesignerForModal?.criteria[0].title).toBe('From the file');
      expect(component.hasUnsavedChanges()).toBeFalse();
      await form().handleSubmit();
      expect(sent()).toBeUndefined();

      edit();
      field().rubricApplied.emit(designer()); await settle();
      await component.onRubricDesignerSave(designer('Changed later'));
      await form().handleSubmit();
      expect(sent()!.criteria[0].name).toBe('Changed later');
    });

    it('edit: opening another assignment afterwards sends that assignment\'s own rubric as usual', async () => {
      edit();
      spyOn(api, 'getAssignmentByIdForTeacher').and.rejectWith(tooMany());
      field().rubricApplied.emit(designer()); await settle();
      edit('Another assignment');
      const update = spyOn(api, 'updateAssignment').and.resolveTo(assignment({ _id: 'a1' }));
      await form().handleSubmit();
      expect((update.calls.mostRecent().args[1] as { rubrics: { criteria: { name: string }[] } }).rubrics.criteria[0].name).toBe('Another assignment');
    });
  });

  describe('create: a file was uploaded but no rubric was added', () => {
    let order: string[], offer: jasmine.Spy<ReferenceFilesField['offerMissingRubric']>;
    function create(outcome: MissingRubricOutcome, step: RubricStepOutcome = 'done') {
      order = [];
      component.classForm.patchValue({ className: 'River essay', writingType: 'Argumentative', startDate: '2099-08-11', message: 'Argue for or against the bridge.' });
      spyOn(api, 'createAssignment').and.resolveTo(assignment({ _id: 'new-1', title: 'River essay' }));
      spyOn(field(), 'hasStaged').and.returnValue(true);
      spyOn(field(), 'uploadStaged').and.callFake(async () => { order.push(`upload:${field().askAboutRubric}`); return { uploaded: [{ id: 'f1' } as ReferenceFileView], failed: [] }; });
      spyOn(field(), 'waitUntilRead').and.resolveTo();
      spyOn(field(), 'runRubricStep').and.callFake(async () => { order.push('step'); return step; });
      offer = spyOn(field(), 'offerMissingRubric').and.callFake(async () => { order.push('ask'); return outcome; });
      component.created.subscribe(() => order.push(`created:${component.rubricPostponed}`));
    }

    it('asks about the uploaded files after the rubric step; "Not now" tells the page not to open an empty editor', async () => {
      create('later');
      await form().handleSubmit();
      expect(offer).toHaveBeenCalledOnceWith(['f1']);
      expect(order).toEqual(['upload:true', 'step', 'ask', 'created:true']);
      expect(toast).toHaveBeenCalledWith('Assignment created successfully', 'success');
      expect(component.rubricPostponed).toBeFalse();       // the next assignment starts fresh
      expect(field().askAboutRubric).toBeFalse();
    });

    it('when there is nothing to ask about, the page opens its editor as before', async () => {
      create('none');
      await form().handleSubmit();
      expect(order.at(-1)).toBe('created:false');
    });

    it('a rubric applied from the question is handed over', async () => {
      create('applied');
      offer.and.callFake(async () => { field().rubricApplied.emit(designer()); return 'applied'; });
      spyOn(api, 'getAssignmentByIdForTeacher').and.resolveTo(assignment({ _id: 'new-1', rubrics: rubrics('From the file') }));
      const seen: BackendAssignment[] = []; component.created.subscribe(value => seen.push(value));
      await form().handleSubmit();
      expect(names(seen[0])![0]).toBe('From the file');
      expect(order.at(-1)).toBe('created:false');
    });

    it('a draft that ran out of time is explained there, so it is not repeated in another popup', async () => {
      create('later', 'timeout');
      await form().handleSubmit();
      expect(warning).not.toHaveBeenCalled();
      expect(toast).toHaveBeenCalledWith('Assignment created successfully', 'success');
    });

    it('does not ask when the rubric step already applied one', async () => {
      create('later');
      (field().runRubricStep as jasmine.Spy).and.callFake(async () => { field().rubricApplied.emit(designer()); return 'done'; });
      spyOn(api, 'getAssignmentByIdForTeacher').and.resolveTo(assignment({ _id: 'new-1', rubrics: rubrics('From the file') }));
      await form().handleSubmit();
      expect(offer).not.toHaveBeenCalled();
    });

    it('does not ask when a library rubric is waiting for this assignment', async () => {
      spyOn(TestBed.inject(RubricLibraryStateService), 'chosenForAssignment').and.returnValue({ _id: 'r1', name: 'Mine' } as SavedRubric);
      create('later');
      await form().handleSubmit();
      expect(offer).not.toHaveBeenCalled();
      expect(order).toEqual(['upload:false', 'step', 'created:false']);
    });

    it('does not ask when Edit assignment uploads a file', async () => {
      create('later');
      edit();
      spyOn(api, 'updateAssignment').and.resolveTo(assignment({ _id: 'a1' }));
      await form().handleSubmit();
      expect(offer).not.toHaveBeenCalled();
      expect(order).toEqual(['upload:false', 'step']);
    });

    it('an upload that throws leaves nothing switched on', async () => {
      create('later');
      (field().uploadStaged as jasmine.Spy).and.rejectWith(new Error('offline'));
      await form().handleSubmit();
      expect(field().askAboutRubric).toBeFalse();
    });
  });

  describe('create, with the real reference files field (only the API is mocked)', () => {
    const uploaded = { id: 'f1', scope: 'assignment', assignmentId: 'new-1', name: 'Marks.docx', kind: 'docx', sizeBytes: 10, status: 'ready',
      markedAsRubric: false, rubricSuggestion: { looksLikeRubric: false, confidence: 'low' }, rubricAppliedAt: null } as unknown as ReferenceFileView;
    const notice = () => document.querySelector<HTMLElement>('[data-missing-rubric]');
    const draw = async () => { await settle(); fixture.detectChanges(); await settle(); };
    let seen: { created: BackendAssignment; postponed: boolean }[], saving: Promise<void>;

    beforeEach(async () => {
      component.classForm.patchValue({ className: 'River essay', writingType: 'Argumentative', startDate: '2099-08-11', message: 'Argue for or against the bridge.' });
      spyOn(api, 'createAssignment').and.resolveTo(assignment({ _id: 'new-1', title: 'River essay' }));
      refApi.upload.and.returnValue(of({ type: 'done', duplicate: false, file: uploaded }));
      refApi.list.and.resolveTo({ files: [uploaded], classFiles: [], limits: { maxFiles: 5, maxFileBytes: 1 } });
      seen = [];
      component.created.subscribe(created => seen.push({ created, postponed: component.rubricPostponed }));
      field().addFiles([new File(['x'], 'Marks.docx')]);
      saving = form().handleSubmit();
      await draw();
    });

    it('a file that was not recognised as a rubric: the save waits for the answer, and "Not now" finishes it', async () => {
      expect(notice()!.textContent).toContain('Your file was uploaded, but no rubric was added');
      expect(notice()!.textContent).toContain('Marks.docx');
      expect(seen).toEqual([]);
      expect(component.busy()).toBeTrue();               // the dialog behind cannot be closed meanwhile
      notice()!.querySelector<HTMLButtonElement>('[data-missing-later]')!.click();
      await saving; await draw();
      expect(seen.map(item => [item.created._id, item.postponed])).toEqual([['new-1', true]]);
      expect(notice()).toBeNull();
      expect(refApi.draftRubric).not.toHaveBeenCalled();
      expect(component.busy()).toBeFalse();
    });

    it('Review file, then apply: the rubric is handed over, even when the assignment cannot be read back', async () => {
      refApi.draftRubric.and.resolveTo({ rubricDesigner: designer(), notes: [], hasExistingRubric: false });
      refApi.applyRubric.and.resolveTo({ applied: true, replaced: false });
      spyOn(api, 'getAssignmentByIdForTeacher').and.rejectWith(tooMany());
      notice()!.querySelector<HTMLButtonElement>('[data-missing-review]')!.click(); await draw();
      expect(seen).toEqual([]);
      await field().applyReviewed(designer('Checked by the teacher'));
      await saving; await draw();
      expect(refApi.applyRubric).toHaveBeenCalledOnceWith('f1', designer('Checked by the teacher'), false);
      expect(seen.length).toBe(1);
      expect(names(seen[0].created)![0]).toBe('Checked by the teacher');
      expect(seen[0].postponed).toBeFalse();
      expect(notice()).toBeNull();
    });
  });
});
